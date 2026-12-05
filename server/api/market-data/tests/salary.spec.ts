import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Error, H3Event } from 'h3';
import type { JobSearchResponse } from '~~/shared/utils/market-data';

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: vi.fn(() => 'server-timestamp') }
}));

let mockConfig: { liveCachePrimaryTtlDays?: number; liveCacheFallbackTtlHours?: number };
vi.stubGlobal('useRuntimeConfig', () => mockConfig);
vi.stubGlobal('defineEventHandler', <T>(fn: T): T => fn);
const useAdminFirestoreMock = vi.fn();
vi.stubGlobal('useAdminFirestore', useAdminFirestoreMock);
vi.stubGlobal('createError', (err: Partial<H3Error>) => {
  const e = new Error(err.statusMessage) as Error & { statusCode?: number };
  e.statusCode = err.statusCode;
  return e;
});
const getQueryMock = vi.fn();
vi.stubGlobal('getQuery', getQueryMock);
const response = (provider: 'reed' | 'jooble', count = 10): JobSearchResponse => ({
  mean: provider === 'reed' ? 50000 : 100000,
  count,
  histogram: count ? { 50000: count } : {},
  results: [],
  similarResults: [],
  provider
});

vi.mock('../../../utils/reed', () => ({ fetchReedData: vi.fn() }));
vi.mock('../../../utils/jooble', () => ({ fetchJoobleData: vi.fn() }));
vi.mock('../../../utils/providerQuota', () => ({
  reserveReedCalls: vi.fn(),
  reserveVisitorSearch: vi.fn()
}));
vi.mock('../../../utils/clientIp', () => ({ liveSearchVisitor: vi.fn(() => '1.2.3.4') }));
// the site-request check has its own tests (server/utils/tests/siteRequest.spec.ts)
const requireSiteRequest = vi.hoisted(() => vi.fn());
vi.mock('../../../utils/siteRequest', () => ({ requireSiteRequest }));

const { fetchReedData } = await import('../../../utils/reed');
const { fetchJoobleData } = await import('../../../utils/jooble');
const { reserveReedCalls, reserveVisitorSearch } = await import('../../../utils/providerQuota');
type SalaryResult = {
  histogram: Record<string, number>;
  mean: number;
  count: number;
  provider: string;
  percentiles: Record<string, number> | null;
  sampleSize: number | null;
  stale?: boolean;
};
const salaryHandler = (await import('../salary')).default as unknown as (
  event: H3Event
) => Promise<SalaryResult>;
const jobsHandler = (await import('../jobs')).default as unknown as (
  event: H3Event
) => Promise<{ count: number; provider: string }>;
const NO_STATS = { percentiles: null, sampleSize: null };
const PERCENTILES = { p10: 40000, p25: 45000, p50: 50000, p75: 55000, p90: 60000 };

const NOW = Date.now();
const DAY = 86_400_000;
const future = { toMillis: (): number => NOW + DAY };
const past = { toMillis: (): number => NOW - 1 };

type MockDoc = { get: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> };

describe('market-data salary endpoint', () => {
  let distributionDoc: MockDoc;
  let jobsDoc: MockDoc;
  let collectionSpy: ReturnType<typeof vi.fn>;
  const event = {} as H3Event;

  const hit = (doc: MockDoc, value: Record<string, unknown>): void => {
    doc.get.mockResolvedValue({ exists: true, data: () => value });
  };
  const savedExpiry = (): number =>
    (distributionDoc.set.mock.calls[0]![0].expiresAt as Date).getTime();

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.E2E;
    mockConfig = {};
    vi.mocked(fetchReedData).mockResolvedValue(response('reed'));
    vi.mocked(fetchJoobleData).mockResolvedValue(response('jooble'));
    vi.mocked(reserveReedCalls).mockResolvedValue(true);
    vi.mocked(reserveVisitorSearch).mockResolvedValue(true);
    const emptyDoc = (): MockDoc => ({
      get: vi.fn().mockResolvedValue({ exists: false }),
      set: vi.fn().mockResolvedValue(undefined)
    });
    distributionDoc = emptyDoc();
    jobsDoc = emptyDoc();
    collectionSpy = vi.fn((name: string) => ({
      doc: (): MockDoc => (name === 'market_jobs_cache' ? jobsDoc : distributionDoc)
    }));
    useAdminFirestoreMock.mockReturnValue({ collection: collectionSpy });
    getQueryMock.mockReturnValue({ title: 'Engineer', country: 'gb' });
  });

  it('answers only the website: a refused request reads no cache and calls no provider', async () => {
    requireSiteRequest.mockImplementationOnce(() => {
      throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
    });
    await expect(salaryHandler(event)).rejects.toMatchObject({ statusCode: 403 });
    expect(requireSiteRequest).toHaveBeenCalledWith(event);
    expect(collectionSpy).not.toHaveBeenCalled();
    expect(fetchReedData).not.toHaveBeenCalled();
  });

  it.each([{}, { title: '   ' }])(
    '400s a missing or blank title (%o) without a provider call',
    async (q) => {
      getQueryMock.mockReturnValue(q);
      await expect(salaryHandler(event)).rejects.toMatchObject({ statusCode: 400 });
      expect(fetchReedData).not.toHaveBeenCalled();
    }
  );

  it('uses only the market_* collections', async () => {
    await salaryHandler(event);

    expect([...new Set(collectionSpy.mock.calls.map(([name]) => name))].sort()).toEqual([
      'market_distribution_cache',
      'market_jobs_cache'
    ]);
  });

  it('returns { histogram, mean, count, provider } from a live Reed call', async () => {
    getQueryMock.mockReturnValue({ title: 'Engineer', country: 'uk', location: 'UK' });

    const res = await salaryHandler(event);

    expect(res).toEqual({
      histogram: { 50000: 10 },
      mean: 50000,
      count: 10,
      provider: 'reed',
      ...NO_STATS
    });
    expect(fetchReedData).toHaveBeenCalledWith('engineer', '', 'full-time', 'permanent', '');
    expect(reserveReedCalls).toHaveBeenCalledWith(2);
    expect(savedExpiry()).toBeGreaterThan(NOW + 6 * DAY);
  });

  it('returns and caches percentiles and sampleSize in both live caches', async () => {
    vi.mocked(fetchReedData).mockResolvedValue({
      ...response('reed'),
      percentiles: PERCENTILES,
      sampleSize: 40
    });

    const res = await salaryHandler(event);

    expect(res).toMatchObject({ percentiles: PERCENTILES, sampleSize: 40 });
    expect(distributionDoc.set.mock.calls[0]![0].data).toMatchObject({
      percentiles: PERCENTILES,
      sampleSize: 40
    });
    expect(jobsDoc.set.mock.calls[0]![0].data).toMatchObject({ sampleSize: 40 });
    // data is replaced whole (not deep-merged), so an old histogram's buckets can't survive
    expect(jobsDoc.set.mock.calls[0]![1].mergeFields).toContain('data');
  });

  it('fills a missing histogram, mean or count with empty values', async () => {
    vi.mocked(fetchReedData).mockResolvedValue({ results: [], provider: 'reed' } as never);

    await expect(salaryHandler(event)).resolves.toEqual({
      histogram: {},
      mean: 0,
      count: 0,
      provider: 'reed',
      ...NO_STATS
    });
  });

  describe('distribution cache', () => {
    it('serves a fresh doc that has mean and count, legacy stats reading as null', async () => {
      hit(distributionDoc, {
        data: { histogram: { 1: 1 }, mean: 1, count: 1, provider: 'reed' },
        expiresAt: future
      });

      const res = await salaryHandler(event);

      expect(res).toEqual({
        histogram: { 1: 1 },
        mean: 1,
        count: 1,
        provider: 'reed',
        ...NO_STATS
      });
      expect(fetchReedData).not.toHaveBeenCalled();
      expect(reserveReedCalls).not.toHaveBeenCalled();
    });

    it.each([
      ['a { histogram, provider }-only doc', { histogram: { 1: 1 }, provider: 'reed' }, future],
      ['an Adzuna doc', { histogram: {}, mean: 1, count: 1, provider: 'adzuna' }, future],
      ['an expired doc', { histogram: {}, mean: 1, count: 1, provider: 'reed' }, past]
    ])('treats %s as a miss', async (_, data, expiresAt) => {
      hit(distributionDoc, { data, expiresAt });

      await salaryHandler(event);

      expect(fetchReedData).toHaveBeenCalled();
    });

    it('falls through when the cache read fails', async () => {
      distributionDoc.get.mockRejectedValue(new Error('down'));

      await expect(salaryHandler(event)).resolves.toMatchObject({ provider: 'reed' });
    });
  });

  describe('reuse of the jobs cache', () => {
    it.each([
      ['gb', 'reed'],
      ['us', 'jooble']
    ] as const)(
      'reuses a fresh %s %s jobs entry without a provider call',
      async (country, provider) => {
        getQueryMock.mockReturnValue({ title: 'Engineer', country });
        hit(jobsDoc, { data: response(provider, 4), expiresAt: future });

        const res = await salaryHandler(event);

        expect(res).toEqual({
          histogram: { 50000: 4 },
          mean: response(provider).mean,
          count: 4,
          provider,
          ...NO_STATS
        });
        expect(fetchReedData).not.toHaveBeenCalled();
        expect(fetchJoobleData).not.toHaveBeenCalled();
      }
    );

    it('reuses a zero-listing jobs entry for the fallback TTL instead of spending quota', async () => {
      getQueryMock.mockReturnValue({ title: 'Engineer', country: 'us' });
      hit(jobsDoc, { data: response('jooble', 0), expiresAt: future });

      const res = await salaryHandler(event);

      expect(res.count).toBe(0);
      expect(fetchJoobleData).not.toHaveBeenCalled();
    });

    it('serves whichever fresh doc expires later', async () => {
      hit(distributionDoc, {
        data: { histogram: {}, mean: 1, count: 1, provider: 'reed' },
        expiresAt: future
      });
      hit(jobsDoc, {
        data: response('reed', 3),
        expiresAt: { toMillis: (): number => NOW + 2 * DAY }
      });

      await expect(salaryHandler(event)).resolves.toMatchObject({ count: 3 });
    });

    it.each([
      ['a UK entry from Jooble', 'gb', { data: response('jooble'), expiresAt: future }],
      ['an expired entry', 'us', { data: response('jooble'), expiresAt: past }],
      [
        'an Adzuna entry',
        'us',
        { data: { ...response('jooble'), provider: 'adzuna' }, expiresAt: future }
      ],
      ['an entry without data', 'us', { expiresAt: future }]
    ])('does not reuse %s', async (_, country, doc) => {
      getQueryMock.mockReturnValue({ title: 'Engineer', country });
      hit(jobsDoc, doc);

      await salaryHandler(event);

      expect(country === 'gb' ? fetchReedData : fetchJoobleData).toHaveBeenCalled();
    });

    it('falls through to a live fetch when the jobs cache read fails', async () => {
      jobsDoc.get.mockRejectedValue(new Error('down'));

      await expect(salaryHandler(event)).resolves.toMatchObject({ provider: 'reed' });
    });
  });

  describe('US: Jooble only', () => {
    beforeEach(() => {
      getQueryMock.mockReturnValue({ title: 'Engineer', country: 'usa', category: 'it-jobs' });
    });

    it('fetches Jooble with the category and never Reed', async () => {
      const res = await salaryHandler(event);

      expect(res.provider).toBe('jooble');
      expect(fetchJoobleData).toHaveBeenCalledWith(
        'engineer',
        '',
        'full-time',
        'permanent',
        'it-jobs'
      );
      expect(fetchReedData).not.toHaveBeenCalled();
      expect(distributionDoc.set.mock.calls[0]![0]).toMatchObject({ categoryTag: 'it-jobs' });
    });

    it('caches a zero-listing answer for the configured fallback TTL', async () => {
      mockConfig = { liveCacheFallbackTtlHours: 2 };
      vi.mocked(fetchJoobleData).mockResolvedValue(response('jooble', 0));

      await expect(salaryHandler(event)).resolves.toMatchObject({ count: 0 });
      expect(savedExpiry()).toBeLessThan(NOW + 2 * 3_600_000 + 60_000);
    });

    it('503s with an opaque message and redacted log when Jooble throws', async () => {
      vi.mocked(fetchJoobleData).mockRejectedValue(new Error('https://jooble.org/api/k3y 429'));
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      const err = await salaryHandler(event).catch((e: Error & { statusCode?: number }) => e);

      expect(err).toMatchObject({ statusCode: 503 });
      expect((err as Error).message).not.toMatch(/reed|jooble|adzuna/i);
      expect(distributionDoc.set).not.toHaveBeenCalled();
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('k3y');
      errorSpy.mockRestore();
    });

    it('503s when a non-Error value is thrown', async () => {
      vi.mocked(fetchJoobleData).mockRejectedValue('boom');
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      await expect(salaryHandler(event)).rejects.toMatchObject({ statusCode: 503 });
      errorSpy.mockRestore();
    });
  });

  it('still answers when the cache write fails', async () => {
    distributionDoc.set.mockRejectedValue(new Error('quota'));

    await expect(salaryHandler(event)).resolves.toMatchObject({ provider: 'reed' });
  });

  describe('E2E provider override', () => {
    beforeEach(() => {
      process.env.E2E = 'true';
    });

    it.each(['reed', 'jooble'])(
      'returns the %s fixture with mean and count, touching no cache',
      async (provider) => {
        getQueryMock.mockReturnValue({ title: 'Engineer', devProvider: provider });

        const res = await salaryHandler(event);

        expect(res).toMatchObject({ provider, mean: 60000, count: 10 });
        expect(distributionDoc.get).not.toHaveBeenCalled();
        expect(jobsDoc.get).not.toHaveBeenCalled();
        expect(distributionDoc.set).not.toHaveBeenCalled();
      }
    );

    it('uses the regional provider for an auto override', async () => {
      getQueryMock.mockReturnValue({ title: 'Engineer', country: 'us', devProvider: 'auto' });

      await expect(salaryHandler(event)).resolves.toMatchObject({ provider: 'jooble' });
    });
  });

  describe("a visitor's daily share", () => {
    it('counts a fresh UK search against the visitor before reserving Reed calls', async () => {
      await salaryHandler(event);

      expect(reserveVisitorSearch).toHaveBeenCalledWith('1.2.3.4');
      expect(reserveReedCalls).toHaveBeenCalled();
    });

    it('serves stale data to a visitor over their share, spending none of the Reed budget', async () => {
      vi.mocked(reserveVisitorSearch).mockResolvedValue(false);
      hit(distributionDoc, {
        data: { histogram: { 1: 1 }, mean: 1, count: 1, provider: 'reed' },
        expiresAt: past
      });

      await expect(salaryHandler(event)).resolves.toMatchObject({ count: 1, stale: true });
      expect(reserveReedCalls).not.toHaveBeenCalled();
      expect(fetchReedData).not.toHaveBeenCalled();
    });

    it('is not consulted on a cache hit', async () => {
      hit(distributionDoc, {
        data: { histogram: { 1: 1 }, mean: 1, count: 1, provider: 'reed' },
        expiresAt: future
      });

      await salaryHandler(event);

      expect(reserveVisitorSearch).not.toHaveBeenCalled();
    });
  });

  describe('Reed quota guard', () => {
    beforeEach(() => {
      vi.mocked(reserveReedCalls).mockResolvedValue(false);
    });

    it('serves the newest expired doc as stale without calling Reed or touching expiry', async () => {
      hit(distributionDoc, {
        data: { histogram: { 1: 1 }, mean: 1, count: 1, provider: 'reed' },
        expiresAt: past
      });
      hit(jobsDoc, {
        data: response('reed', 7),
        expiresAt: { toMillis: (): number => NOW - DAY }
      });

      const res = await salaryHandler(event);

      expect(res).toMatchObject({ count: 1, stale: true });
      expect(fetchReedData).not.toHaveBeenCalled();
      expect(distributionDoc.set).not.toHaveBeenCalled();
      expect(jobsDoc.set).not.toHaveBeenCalled();
    });

    it('503s with no cache at all, so the engine scores from ONS baselines', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      await expect(salaryHandler(event)).rejects.toMatchObject({ statusCode: 503 });
      expect(fetchReedData).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('is never consulted for the US', async () => {
      getQueryMock.mockReturnValue({ title: 'Engineer', country: 'us' });

      await expect(salaryHandler(event)).resolves.toMatchObject({ provider: 'jooble' });
      expect(reserveReedCalls).not.toHaveBeenCalled();
    });
  });

  it('shares one Reed search between concurrent cold jobs and salary requests', async () => {
    let release!: () => void;
    vi.mocked(fetchReedData).mockImplementation(
      () =>
        new Promise((resolve) => {
          release = (): void => resolve(response('reed', 5));
        })
    );

    const both = Promise.all([jobsHandler(event), salaryHandler(event)]);
    await vi.waitFor(() => expect(fetchReedData).toHaveBeenCalled());
    release();
    const [jobs, salary] = await both;

    expect(fetchReedData).toHaveBeenCalledTimes(1);
    expect(reserveReedCalls).toHaveBeenCalledTimes(1);
    expect([jobs.count, salary.count]).toEqual([5, 5]);
  });
});
