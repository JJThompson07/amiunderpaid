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
const getKeySpy = vi.fn();
vi.stubGlobal(
  'defineCachedFunction',
  <T, O extends { getKey?: (...args: never[]) => string }>(fn: T, options?: O): T => {
    getKeySpy(options?.getKey);
    return fn;
  }
);

const reedResponse = (count = 10): JobSearchResponse => ({
  mean: 50000,
  count,
  histogram: count ? { 50000: count } : {},
  results: Array.from({ length: count }, (_, i) => ({ id: i }) as never),
  similarResults: [],
  provider: 'reed'
});
const joobleResponse = (count = 20): JobSearchResponse => ({
  ...reedResponse(count),
  mean: 100000,
  provider: 'jooble'
});

vi.mock('../../../utils/reed', () => ({ fetchReedData: vi.fn() }));
vi.mock('../../../utils/jooble', () => ({ fetchJoobleData: vi.fn() }));

const { fetchReedData } = await import('../../../utils/reed');
const { fetchJoobleData } = await import('../../../utils/jooble');
const jobsHandler = (await import('../jobs')).default as unknown as (
  event: H3Event
) => Promise<JobSearchResponse & { gov_id_code?: string; is_admin_verified?: boolean }>;
const getKey = getKeySpy.mock.calls[0]![0] as (...args: unknown[]) => string;

const NOW = Date.now();
const DAY = 86_400_000;
const future = { toMillis: (): number => NOW + DAY };
const past = { toMillis: (): number => NOW - 1 };

describe('market-data jobs endpoint', () => {
  let cacheDoc: { get: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> };
  let collectionSpy: ReturnType<typeof vi.fn>;
  let docSpy: ReturnType<typeof vi.fn>;
  const event = {} as H3Event;

  const cached = (data: unknown, extra: Record<string, unknown> = {}): void => {
    cacheDoc.get.mockResolvedValue({ exists: true, data: () => ({ data, ...extra }) });
  };
  const savedExpiry = (): number => (cacheDoc.set.mock.calls[0]![0].expiresAt as Date).getTime();

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.E2E;
    mockConfig = {};
    vi.mocked(fetchReedData).mockResolvedValue(reedResponse());
    vi.mocked(fetchJoobleData).mockResolvedValue(joobleResponse());
    cacheDoc = {
      get: vi.fn().mockResolvedValue({ exists: false }),
      set: vi.fn().mockResolvedValue(undefined)
    };
    docSpy = vi.fn(() => cacheDoc);
    collectionSpy = vi.fn(() => ({ doc: docSpy }));
    useAdminFirestoreMock.mockReturnValue({ collection: collectionSpy });
    getQueryMock.mockReturnValue({ title: 'Engineer', country: 'gb' });
  });

  it('400s when the title query param is missing', async () => {
    getQueryMock.mockReturnValue({});
    await expect(jobsHandler(event)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('reads and writes market_jobs_cache under the shared cache key', async () => {
    getQueryMock.mockReturnValue({ title: 'Engineer', country: 'gb', location: 'Leeds' });

    await jobsHandler(event);

    expect(collectionSpy).toHaveBeenCalledWith('market_jobs_cache');
    expect(collectionSpy).not.toHaveBeenCalledWith(expect.stringContaining('adzuna'));
    expect(docSpy).toHaveBeenCalledWith('v2-gb-leeds-engineer-full-time-permanent');
  });

  it('keys the in-memory cache on the search parameters only', () => {
    expect(getKey('us', 'nurse', 'ny', 'full-time', 'permanent', false, undefined, 'it-jobs')).toBe(
      'nurse-ny-us-full-time-permanent-none-it-jobs'
    );
    expect(getKey('gb', 'nurse', '', 'full-time', 'permanent', false, 'reed', undefined)).toBe(
      'nurse--gb-full-time-permanent-reed-none'
    );
  });

  it('clears a location that is just the country name', async () => {
    getQueryMock.mockReturnValue({ title: 'Engineer', country: 'usa', location: 'United States' });

    await jobsHandler(event);

    expect(fetchJoobleData).toHaveBeenCalledWith('engineer', '', 'full-time', 'permanent', '');
  });

  describe('cache reads', () => {
    it('serves a fresh Reed entry for the UK, sliced to the default limit', async () => {
      cached(reedResponse(15), { expiresAt: future, gov_id_code: '2134', is_admin_verified: true });

      const res = await jobsHandler(event);

      expect(res.results).toHaveLength(10);
      expect(res.gov_id_code).toBe('2134');
      expect(res.is_admin_verified).toBe(true);
      expect(fetchReedData).not.toHaveBeenCalled();
    });

    it('serves a fresh Jooble entry for the US', async () => {
      getQueryMock.mockReturnValue({ title: 'Engineer', country: 'us' });
      cached(joobleResponse(3), { expiresAt: future });

      const res = await jobsHandler(event);

      expect(res.provider).toBe('jooble');
      expect(fetchJoobleData).not.toHaveBeenCalled();
    });

    it.each([
      ['an Adzuna entry', { ...reedResponse(), provider: 'adzuna' }, { expiresAt: future }],
      ['a UK entry from Jooble', joobleResponse(), { expiresAt: future }],
      ['an entry with no expiresAt', reedResponse(), {}],
      ['an expired entry', reedResponse(), { expiresAt: past }]
    ])('treats %s as a miss and refetches, keeping the admin match', async (_, data, extra) => {
      cached(data, { ...extra, gov_id_code: '2134', is_admin_verified: true });

      await jobsHandler(event);

      expect(fetchReedData).toHaveBeenCalled();
      expect(cacheDoc.set.mock.calls[0]![0]).toMatchObject({
        gov_id_code: '2134',
        is_admin_verified: true
      });
    });

    it('falls through to a live fetch when the cache read fails', async () => {
      cacheDoc.get.mockRejectedValue(new Error('firestore down'));

      await expect(jobsHandler(event)).resolves.toMatchObject({ provider: 'reed' });
    });
  });

  describe('UK: Reed only', () => {
    it('caches listings for the primary TTL (default 7 days)', async () => {
      await jobsHandler(event);

      expect(fetchJoobleData).not.toHaveBeenCalled();
      expect(savedExpiry()).toBeGreaterThanOrEqual(NOW + 7 * DAY - 1000);
      expect(savedExpiry()).toBeLessThan(NOW + 7 * DAY + 60_000);
    });

    it('returns and caches an empty Reed response for 24 hours on zero results', async () => {
      vi.mocked(fetchReedData).mockResolvedValue(reedResponse(0));

      const res = await jobsHandler(event);

      expect(res).toMatchObject({ count: 0, results: [], provider: 'reed' });
      expect(fetchJoobleData).not.toHaveBeenCalled();
      expect(savedExpiry()).toBeLessThan(NOW + DAY + 60_000);
    });

    it('503s without naming the provider when Reed throws, caching nothing', async () => {
      vi.mocked(fetchReedData).mockRejectedValue(
        new Error('[GET] "https://www.reed.co.uk/api?api_key=s3cr3t": 500')
      );
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      const err = await jobsHandler(event).catch((e: Error & { statusCode?: number }) => e);

      expect(err).toMatchObject({ statusCode: 503 });
      expect((err as Error).message).not.toMatch(/reed|jooble|adzuna/i);
      expect(cacheDoc.set).not.toHaveBeenCalled();
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('s3cr3t');
      errorSpy.mockRestore();
    });

    it('503s when a non-Error value is thrown', async () => {
      vi.mocked(fetchReedData).mockRejectedValue('boom');
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      await expect(jobsHandler(event)).rejects.toMatchObject({ statusCode: 503 });
      errorSpy.mockRestore();
    });
  });

  describe('US: Jooble only', () => {
    beforeEach(() => {
      getQueryMock.mockReturnValue({ title: 'Engineer', country: 'usa', category: 'IT-Jobs' });
    });

    it('serves Jooble listings, cached for the configured primary TTL', async () => {
      mockConfig = { liveCachePrimaryTtlDays: 2 };

      const res = await jobsHandler(event);

      expect(res.provider).toBe('jooble');
      expect(fetchReedData).not.toHaveBeenCalled();
      expect(fetchJoobleData).toHaveBeenCalledWith(
        'engineer',
        '',
        'full-time',
        'permanent',
        'it-jobs'
      );
      expect(savedExpiry()).toBeLessThan(NOW + 2 * DAY + 60_000);
      expect(cacheDoc.set.mock.calls[0]![0]).toMatchObject({
        categoryTag: 'it-jobs',
        searchParams: { country: 'us', category: 'it-jobs' }
      });
    });

    it('returns 200 with an empty response cached for the fallback TTL when Jooble finds nothing', async () => {
      mockConfig = { liveCacheFallbackTtlHours: 6 };
      vi.mocked(fetchJoobleData).mockResolvedValue(joobleResponse(0));

      const res = await jobsHandler(event);

      expect(res).toMatchObject({ count: 0, provider: 'jooble' });
      expect(savedExpiry()).toBeLessThan(NOW + 6 * 3_600_000 + 60_000);
    });

    it('503s when Jooble throws (e.g. its daily limit is spent)', async () => {
      vi.mocked(fetchJoobleData).mockRejectedValue(
        new Error('[POST] "https://jooble.org/api/key": 403')
      );
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      await expect(jobsHandler(event)).rejects.toMatchObject({ statusCode: 503 });
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('api/key');
      errorSpy.mockRestore();
    });
  });

  it('stores a null category and an unknown categoryTag when no filter is given', async () => {
    await jobsHandler(event);

    expect(cacheDoc.set.mock.calls[0]![0]).toMatchObject({
      categoryTag: 'unknown',
      searchParams: { category: null }
    });
  });

  it('still answers when the cache write fails', async () => {
    cacheDoc.set.mockRejectedValue(new Error('quota'));

    await expect(jobsHandler(event)).resolves.toMatchObject({ provider: 'reed' });
  });

  it('honours resultsPerPage while persisting the full payload', async () => {
    vi.mocked(fetchReedData).mockResolvedValue(reedResponse(30));
    getQueryMock.mockReturnValue({ title: 'Engineer', resultsPerPage: '25' });

    const res = await jobsHandler(event);

    expect(res.results).toHaveLength(25);
    expect(cacheDoc.set.mock.calls[0]![0].data.results).toHaveLength(30);
  });

  describe('dev/E2E provider override', () => {
    beforeEach(() => {
      process.env.E2E = 'true';
    });

    it.each(['reed', 'jooble'])(
      'returns the %s fixture without a provider call or cache write',
      async (provider) => {
        getQueryMock.mockReturnValue({ title: 'Engineer', devProvider: provider });

        const res = await jobsHandler(event);

        expect(res.provider).toBe(provider);
        expect(fetchReedData).not.toHaveBeenCalled();
        expect(fetchJoobleData).not.toHaveBeenCalled();
        expect(cacheDoc.get).not.toHaveBeenCalled();
        expect(cacheDoc.set).not.toHaveBeenCalled();
      }
    );

    it('ignores an auto override and uses the regional provider', async () => {
      getQueryMock.mockReturnValue({ title: 'Engineer', country: 'us', devProvider: 'auto' });

      const res = await jobsHandler(event);

      expect(res.provider).toBe('jooble');
      expect(fetchJoobleData).toHaveBeenCalled();
    });
  });
});
