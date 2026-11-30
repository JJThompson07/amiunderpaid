import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import type { LiveSample } from '../liveCascade';

vi.mock('../reed', () => ({ fetchReedData: vi.fn() }));
vi.mock('../jooble', () => ({ fetchJoobleData: vi.fn() }));
vi.mock('../providerQuota', () => ({ reserveReedCalls: vi.fn() }));

const { fetchReedData } = await import('../reed');
const { fetchJoobleData } = await import('../jooble');
const { liveCacheKey, parseLiveSearch } = await import('../liveSearch');
const { MIN_LIVE_SAMPLE, scaleLive, widenLive } = await import('../liveCascade');

const future = { toMillis: (): number => Date.now() + 86_400_000 };

let docs: Map<string, Record<string, unknown>>;
const db = {
  collection: (collection: string): unknown => ({
    doc: (key: string): unknown => ({
      get: async (): Promise<unknown> => {
        const data = docs.get(`${collection}/${key}`);
        return { exists: data !== undefined, data: () => data };
      }
    })
  })
} as unknown as Firestore;

const stats = (sampleSize: number, mean = 50000): Record<string, unknown> => ({
  histogram: { [mean]: sampleSize },
  mean,
  count: sampleSize,
  provider: 'reed',
  percentiles: { p10: 40000, p25: 45000, p50: 50000, p75: 55000, p90: 60000 },
  sampleSize
});

const cacheAt = (location: string, data: Record<string, unknown>): void => {
  const key = liveCacheKey(parseLiveSearch({ title: 'actuary', location, country: 'gb' }));
  docs.set(`market_jobs_cache/${key}`, { data, expiresAt: future });
};

const exact = (sampleSize: number): LiveSample => ({
  ...(stats(sampleSize, 30000) as unknown as LiveSample),
  mean: 30000
});

const allRolesMedians = vi.fn();
const deps = { db, allRolesMedians };
const searchAt = (location: string): ReturnType<typeof parseLiveSearch> =>
  parseLiveSearch({ title: 'actuary', location, country: 'gb' });

describe('widenLive', () => {
  beforeEach(() => {
    docs = new Map();
    vi.clearAllMocks();
    allRolesMedians.mockResolvedValue({ regional: 39561, national: 39039 });
  });

  it(`keeps a sufficient exact sample (≥ ${MIN_LIVE_SAMPLE})`, async () => {
    cacheAt('West Midlands', stats(38));

    await expect(widenLive(exact(10), searchAt('Warwick'), deps)).resolves.toMatchObject({
      basis: 'exact',
      sampleSize: 10
    });
  });

  it('uses a fresh regional entry for a thin town', async () => {
    cacheAt('West Midlands', stats(38));

    const live = await widenLive(exact(4), searchAt('Warwick'), deps);

    expect(live).toMatchObject({ basis: 'regional-cache', sampleSize: 38, mean: 50000 });
    expect(allRolesMedians).not.toHaveBeenCalled();
  });

  it('scales a fresh national entry by the regional all-roles ratio', async () => {
    cacheAt('', stats(80));
    allRolesMedians.mockResolvedValue({ regional: 60000, national: 50000 });

    const live = await widenLive(exact(4), searchAt('Warwick'), deps);

    expect(allRolesMedians).toHaveBeenCalledWith('West Midlands');
    expect(live).toMatchObject({
      basis: 'national-scaled',
      sampleSize: 80,
      mean: 60000,
      histogram: { 60000: 80 },
      percentiles: { p10: 48000, p25: 54000, p50: 60000, p75: 66000, p90: 72000 }
    });
  });

  it('looks up East of England under its ASHE name', async () => {
    cacheAt('', stats(80));

    await widenLive(exact(2), searchAt('Cambridge'), deps);

    expect(allRolesMedians).toHaveBeenCalledWith('East');
  });

  it('skips a thin regional entry and goes national', async () => {
    cacheAt('West Midlands', stats(5));
    cacheAt('', stats(80));

    await expect(widenLive(exact(4), searchAt('Warwick'), deps)).resolves.toMatchObject({
      basis: 'national-scaled'
    });
  });

  it.each([
    ['nothing wider is cached', (): void => undefined, { regional: 1, national: 1 }],
    ['the national entry is thin', (): void => cacheAt('', stats(3)), { regional: 1, national: 1 }],
    ['no all-roles medians exist', (): void => cacheAt('', stats(80)), null],
    ['a median is zero', (): void => cacheAt('', stats(80)), { regional: 0, national: 1 }]
  ])('keeps the thin exact sample when %s', async (_, seed, medians) => {
    seed();
    allRolesMedians.mockResolvedValue(medians);

    await expect(widenLive(exact(4), searchAt('Warwick'), deps)).resolves.toMatchObject({
      basis: 'exact',
      sampleSize: 4
    });
  });

  it('widens when the exact search returned nothing at all', async () => {
    cacheAt('West Midlands', stats(38));

    await expect(widenLive(null, searchAt('Warwick'), deps)).resolves.toMatchObject({
      basis: 'regional-cache'
    });
    docs.clear();
    await expect(widenLive(null, searchAt('Warwick'), deps)).resolves.toBeNull();
  });

  it('widens Northern Ireland through its region', async () => {
    cacheAt('Northern Ireland', stats(20));

    await expect(widenLive(exact(3), searchAt('Belfast'), deps)).resolves.toMatchObject({
      basis: 'regional-cache',
      sampleSize: 20
    });
  });

  it('goes straight to national when the location is itself a region', async () => {
    cacheAt('', stats(50));

    await expect(widenLive(exact(3), searchAt('London'), deps)).resolves.toMatchObject({
      basis: 'national-scaled'
    });
    expect(allRolesMedians).toHaveBeenCalledWith('London');
  });

  it.each([
    ['a US search', parseLiveSearch({ title: 'actuary', location: 'Boston', country: 'us' })],
    ['a national search', searchAt('')],
    ['an unknown place', searchAt('Nowhereville')]
  ])('does not widen %s', async (_, search) => {
    cacheAt('', stats(80));

    await expect(widenLive(exact(2), search, deps)).resolves.toMatchObject({ basis: 'exact' });
  });

  it('counts a legacy sample without sampleSize by its listing count', async () => {
    cacheAt('West Midlands', stats(38));

    await expect(
      widenLive({ ...exact(4), sampleSize: null, count: 12 }, searchAt('Warwick'), deps)
    ).resolves.toMatchObject({ basis: 'exact' });
  });

  it('never calls a provider', async () => {
    cacheAt('', stats(80));
    await widenLive(exact(1), searchAt('Warwick'), deps);
    await widenLive(null, searchAt('Belfast'), deps);

    expect(fetchReedData).not.toHaveBeenCalled();
    expect(fetchJoobleData).not.toHaveBeenCalled();
  });
});

describe('scaleLive', () => {
  it('keeps null percentiles null', () => {
    expect(
      scaleLive(
        {
          histogram: {},
          mean: 100,
          count: 1,
          provider: 'reed',
          percentiles: null,
          sampleSize: 1
        },
        1.5
      )
    ).toMatchObject({ mean: 150, percentiles: null });
  });
});
