import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import type { JobSearchResponse } from '~~/shared/utils/market-data';

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: vi.fn(() => 'server-timestamp') }
}));
vi.mock('../reed', () => ({ fetchReedData: vi.fn() }));
vi.mock('../jooble', () => ({ fetchJoobleData: vi.fn() }));
vi.mock('../providerQuota', () => ({ reserveReedCalls: vi.fn(), reserveVisitorSearch: vi.fn() }));
vi.stubGlobal('useRuntimeConfig', () => ({}));

const { fetchReedData } = await import('../reed');
const { fetchJoobleData } = await import('../jooble');
const { reserveReedCalls, reserveVisitorSearch } = await import('../providerQuota');
const {
  fetchLiveSearch,
  liveCacheKey,
  LiveQuotaExhaustedError: quotaExhaustedError,
  parseLiveSearch,
  readLiveCacheEntry,
  refreshLiveEntry,
  toLiveStats
} = await import('../liveSearch');

const response = (provider: 'reed' | 'jooble', count = 5): JobSearchResponse => ({
  mean: 50000,
  count,
  histogram: { 50000: count },
  results: [],
  provider,
  percentiles: null,
  sampleSize: count
});

const NOW = Date.UTC(2026, 10, 30);
const at = (ms: number): { toMillis: () => number } => ({ toMillis: () => ms });

type Doc = Record<string, unknown> | undefined;
const fakeDb = (
  docs: Record<string, Doc | Error>,
  writes: { collection: string; data: unknown; options?: unknown }[] = [],
  failWrites = false
): Firestore =>
  ({
    collection: (collection: string) => ({
      doc: () => ({
        get: async (): Promise<unknown> => {
          const doc = docs[collection];
          if (doc instanceof Error) {
            throw doc;
          }
          return { exists: doc !== undefined, data: () => doc };
        },
        set: async (data: unknown, options?: unknown): Promise<void> => {
          if (failWrites) {
            throw new Error('write failed');
          }
          writes.push({ collection, data, options });
        }
      })
    })
  }) as unknown as Firestore;

const search = parseLiveSearch({ title: ' Actuary ', location: 'Leamington Spa', country: 'uk' });

describe('liveSearch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchReedData).mockResolvedValue(response('reed'));
    vi.mocked(fetchJoobleData).mockResolvedValue(response('jooble'));
    vi.mocked(reserveReedCalls).mockResolvedValue(true);
    vi.mocked(reserveVisitorSearch).mockResolvedValue(true);
  });

  describe('parseLiveSearch and liveCacheKey', () => {
    it('normalises the query exactly as the endpoints key their caches', () => {
      expect(search).toEqual({
        country: 'gb',
        title: 'actuary',
        location: 'Leamington Spa',
        jobType: 'full-time',
        contract: 'permanent',
        category: ''
      });
      expect(liveCacheKey(search)).toBe('v2-gb-leamington-spa-actuary-full-time-permanent');
    });

    it('treats a country-name location as national and maps usa to us', () => {
      const us = parseLiveSearch({
        title: 'Nurse',
        location: 'United States',
        country: 'USA',
        jobType: 'Part-Time',
        contractType: 'Contract',
        category: ' IT-Jobs '
      });

      expect(us).toMatchObject({
        country: 'us',
        location: '',
        jobType: 'part-time',
        contract: 'contract',
        category: 'it-jobs'
      });
      expect(parseLiveSearch({ title: 'x', location: 'UK' }).location).toBe('');
      expect(parseLiveSearch({}).title).toBe('');
    });

    // audit C6: only allowlisted values reach a provider call or a cache key
    it.each([
      ['a/b/c', 'x/y', 'full-time', 'permanent'],
      ['xyz', 'forever', 'full-time', 'permanent'],
      ['', '', 'full-time', 'permanent'],
      ['ALL', 'Temp', 'all', 'temp'],
      ['part-time', 'contract', 'part-time', 'contract']
    ])('maps jobType %j and contractType %j to %s / %s', (jobType, contractType, job, contract) => {
      const parsed = parseLiveSearch({ title: 'Actuary', jobType, contractType });
      expect(parsed).toMatchObject({ jobType: job, contract });
      expect(liveCacheKey(parsed)).not.toContain('/');
    });

    it('keeps the cache key for allowed values', () => {
      const parsed = parseLiveSearch({
        title: ' Actuary ',
        location: 'Leamington Spa',
        country: 'uk',
        jobType: 'part-time',
        contractType: 'contract'
      });
      expect(liveCacheKey(parsed)).toBe('v2-gb-leamington-spa-actuary-part-time-contract');
    });
  });

  describe('fetchLiveSearch', () => {
    it('reserves 2 Reed calls before a UK search', async () => {
      await fetchLiveSearch(search);

      expect(reserveReedCalls).toHaveBeenCalledWith(2);
      expect(fetchReedData).toHaveBeenCalledWith(
        'actuary',
        'Leamington Spa',
        'full-time',
        'permanent',
        ''
      );
    });

    it('throws LiveQuotaExhaustedError without calling Reed when refused', async () => {
      vi.mocked(reserveReedCalls).mockResolvedValue(false);

      await expect(fetchLiveSearch(search)).rejects.toBeInstanceOf(quotaExhaustedError);
      expect(fetchReedData).not.toHaveBeenCalled();
    });

    it("counts a UK search against the visitor's share, then reserves Reed calls", async () => {
      await fetchLiveSearch(search, undefined, { visitor: '1.2.3.4' });

      expect(reserveVisitorSearch).toHaveBeenCalledWith('1.2.3.4');
      expect(reserveReedCalls).toHaveBeenCalledWith(2);
      expect(fetchReedData).toHaveBeenCalled();
    });

    it('refuses a visitor over their share without reserving Reed calls', async () => {
      vi.mocked(reserveVisitorSearch).mockResolvedValue(false);

      await expect(
        fetchLiveSearch(search, undefined, { visitor: '1.2.3.4' })
      ).rejects.toBeInstanceOf(quotaExhaustedError);
      expect(reserveReedCalls).not.toHaveBeenCalled();
      expect(fetchReedData).not.toHaveBeenCalled();
    });

    it('refuses only the visitor over their share, not one sharing the same search', async () => {
      let release!: () => void;
      vi.mocked(fetchReedData).mockImplementation(
        () =>
          new Promise((resolve) => {
            release = (): void => resolve(response('reed'));
          })
      );
      vi.mocked(reserveVisitorSearch).mockImplementation(async (visitor) => visitor === 'ok');

      const allowed = fetchLiveSearch(search, undefined, { visitor: 'ok' });
      const refused = fetchLiveSearch(search, undefined, { visitor: 'over' });
      await expect(refused).rejects.toBeInstanceOf(quotaExhaustedError);
      await vi.waitFor(() => expect(fetchReedData).toHaveBeenCalled());
      release();

      await expect(allowed).resolves.toMatchObject({ provider: 'reed' });
    });

    it('never counts a pinned dev provider against the visitor', async () => {
      await fetchLiveSearch(search, 'reed', { visitor: '1.2.3.4' });

      expect(reserveVisitorSearch).not.toHaveBeenCalled();
    });

    it("has no visitor share for the server's own searches (no visitor)", async () => {
      await fetchLiveSearch(search);

      expect(reserveVisitorSearch).not.toHaveBeenCalled();
      expect(reserveReedCalls).toHaveBeenCalledWith(2);
    });

    it('never counts a US (Jooble) search', async () => {
      await fetchLiveSearch(parseLiveSearch({ title: 'nurse', country: 'us' }), undefined, {
        visitor: '1.2.3.4'
      });

      expect(fetchJoobleData).toHaveBeenCalled();
      expect(reserveVisitorSearch).not.toHaveBeenCalled();
      expect(reserveReedCalls).not.toHaveBeenCalled();
    });

    it.each([
      ['reed', fetchReedData],
      ['jooble', fetchJoobleData]
    ] as const)('calls a pinned %s provider uncounted', async (provider, fetcher) => {
      await fetchLiveSearch(search, provider);

      expect(fetcher).toHaveBeenCalled();
      expect(reserveReedCalls).not.toHaveBeenCalled();
    });
  });

  describe('refreshLiveEntry', () => {
    it("passes the visitor on to the live search's share check", async () => {
      await refreshLiveEntry(fakeDb({}, []), search, { visitor: '1.2.3.4' });

      expect(reserveVisitorSearch).toHaveBeenCalledWith('1.2.3.4');
    });

    it('replaces the jobs doc fields it owns (not a deep merge) and writes the distribution doc as stats', async () => {
      const writes: { collection: string; data: unknown; options?: unknown }[] = [];

      await refreshLiveEntry(fakeDb({}, writes), search);

      expect(writes.map((w) => w.collection).sort()).toEqual([
        'market_distribution_cache',
        'market_jobs_cache'
      ]);
      const jobs = writes.find((w) => w.collection === 'market_jobs_cache')!;
      // mergeFields replaces `data` whole, so a refreshed histogram never keeps old buckets,
      // while fields it doesn't list (an admin's gov_id_code match) survive
      expect(jobs.options).toEqual({
        mergeFields: [
          'categoryTag',
          'timestamp',
          'expiresAt',
          'searchParams',
          'data',
          'job_type',
          'contract_type'
        ]
      });
      expect(jobs.data).toMatchObject({ job_type: 'full-time', contract_type: 'permanent' });
      const distribution = writes.find((w) => w.collection === 'market_distribution_cache')!;
      expect(distribution.data).toMatchObject({
        categoryTag: 'unknown',
        data: { mean: 50000, count: 5, provider: 'reed', sampleSize: 5 },
        searchParams: { title: 'actuary', country: 'gb', category: null }
      });
    });

    it('still returns the data when both writes fail', async () => {
      await expect(refreshLiveEntry(fakeDb({}, [], true), search)).resolves.toMatchObject({
        count: 5
      });
    });

    it('writes nothing when the provider fails', async () => {
      const writes: unknown[] = [];
      vi.mocked(fetchReedData).mockRejectedValue(new Error('down'));

      await expect(refreshLiveEntry(fakeDb({}, writes as never), search)).rejects.toThrow('down');
      expect(writes).toEqual([]);
    });
  });

  describe('readLiveCacheEntry', () => {
    const stats = { histogram: { 1: 1 }, mean: 1, count: 1, provider: 'reed' };

    it('returns the later-expiring servable doc of the two caches', async () => {
      const db = fakeDb({
        market_distribution_cache: { data: stats, expiresAt: at(NOW + 1000) },
        market_jobs_cache: { data: { ...stats, count: 9 }, expiresAt: at(NOW + 5000) }
      });

      await expect(readLiveCacheEntry(db, search, { now: NOW })).resolves.toEqual({
        ...toLiveStats(stats as never),
        count: 9,
        expiresAt: NOW + 5000
      });
    });

    it('treats expired, stat-free, unreadable or missing docs as misses', async () => {
      const db = fakeDb({
        market_distribution_cache: {
          data: { histogram: {}, provider: 'reed' },
          expiresAt: at(NOW + 1)
        },
        market_jobs_cache: { data: stats, expiresAt: at(NOW - 1) }
      });

      await expect(readLiveCacheEntry(db, search, { now: NOW })).resolves.toBeNull();
      await expect(
        readLiveCacheEntry(fakeDb({ market_jobs_cache: new Error('down') }), search)
      ).resolves.toBeNull();
      await expect(
        readLiveCacheEntry(fakeDb({ market_jobs_cache: { expiresAt: at(NOW + 1) } }), search)
      ).resolves.toBeNull();
    });

    it('accepts an expired doc with allowExpired', async () => {
      const db = fakeDb({ market_jobs_cache: { data: stats, expiresAt: at(NOW - 1) } });

      await expect(
        readLiveCacheEntry(db, search, { now: NOW, allowExpired: true })
      ).resolves.toMatchObject({ count: 1, expiresAt: NOW - 1 });
    });
  });

  it('toLiveStats fills missing fields', () => {
    expect(toLiveStats({ provider: 'jooble' })).toEqual({
      histogram: {},
      mean: 0,
      count: 0,
      provider: 'jooble',
      percentiles: null,
      sampleSize: null
    });
  });
});
