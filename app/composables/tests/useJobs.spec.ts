import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useJobs } from '../useJobs';

vi.mock('firebase/firestore', () => ({
  doc: vi.fn(),
  collection: vi.fn(),
  getFirestore: vi.fn(),
  Timestamp: { now: vi.fn() }
}));
vi.mock('firebase/auth', () => ({ getAuth: vi.fn() }));

const stateCache = new Map<string, { value: unknown }>();
vi.stubGlobal('useState', (key: string, init?: () => unknown) => {
  if (!stateCache.has(key)) {
    stateCache.set(key, { value: init ? init() : null });
  }
  return stateCache.get(key);
});

vi.stubGlobal('computed', (fn: () => unknown) => {
  return {
    get value(): unknown {
      return fn();
    }
  };
});

const mock$fetch = vi.fn();
vi.stubGlobal('$fetch', mock$fetch);
vi.stubGlobal('useSiteFetchHeaders', (): Record<string, string> => ({
  'x-amiu-site-request': 'tok'
}));

describe('useJobs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stateCache.clear();
  });

  it('fetchJobs success populates jobsData', async () => {
    mock$fetch.mockResolvedValueOnce({
      mean: 50000,
      count: 10,
      results: [{ title: 'Developer' }]
    });

    const composable = useJobs();
    await composable.fetchJobs('Developer', 'London', 'gb');

    expect(mock$fetch).toHaveBeenCalledWith('/api/market-data/jobs', {
      headers: { 'x-amiu-site-request': 'tok' },
      params: {
        title: 'Developer',
        location: 'London',
        country: 'gb',
        jobType: 'full-time',
        contractType: 'permanent',
        devProvider: undefined
      }
    });
    expect(composable.jobsData.value).toEqual({
      mean: 50000,
      count: 10,
      results: [{ title: 'Developer' }],
      provider: 'reed'
    });
    expect(composable.hasJobsData.value).toBe(true);
    expect(composable.meanSalary.value).toBe(50000);
  });

  it('fetchJobs success populates similarJobsData from similarResults', async () => {
    mock$fetch.mockResolvedValueOnce({
      mean: 50000,
      count: 15,
      results: [{ title: 'Developer' }],
      similarResults: [{ title: 'Junior Developer' }, { title: 'Software Engineer' }]
    });

    const composable = useJobs();
    await composable.fetchJobs('Developer', 'London', 'gb');

    expect(composable.similarJobsData.value).toEqual([
      { title: 'Junior Developer' },
      { title: 'Software Engineer' }
    ]);
    expect(composable.hasSimilarJobsData.value).toBe(true);
  });

  it('similarJobsData defaults to an empty array when the response has no similarResults', async () => {
    mock$fetch.mockResolvedValueOnce({ mean: 50000, count: 10, results: [{ title: 'Developer' }] });

    const composable = useJobs();
    await composable.fetchJobs('Developer', 'London', 'gb');

    expect(composable.similarJobsData.value).toEqual([]);
    expect(composable.hasSimilarJobsData.value).toBe(false);
  });

  it('fetchJobs error clears jobsData', async () => {
    mock$fetch.mockRejectedValueOnce(new Error('Failed'));

    const composable = useJobs();
    await composable.fetchJobs('Developer', 'London', 'gb');

    expect(composable.jobsData.value).toBe(null);
    expect(composable.hasJobsData.value).toBe(false);
  });

  it('fetchJobs passes devProviderOverride when provided', async () => {
    mock$fetch.mockResolvedValueOnce({ mean: 10, count: 1, results: [] });
    const composable = useJobs();
    await composable.fetchJobs('Developer', 'London', 'gb', 'full-time', 'permanent', 'reed');

    expect(mock$fetch).toHaveBeenCalledWith('/api/market-data/jobs', {
      headers: { 'x-amiu-site-request': 'tok' },
      params: {
        title: 'Developer',
        location: 'London',
        country: 'gb',
        jobType: 'full-time',
        contractType: 'permanent',
        devProvider: 'reed'
      }
    });
  });

  it('fetchJobs coerces devProviderOverride "auto" to undefined in params', async () => {
    mock$fetch.mockResolvedValueOnce({ mean: 10, count: 1, results: [] });
    const composable = useJobs();
    await composable.fetchJobs('Developer', 'London', 'gb', 'full-time', 'permanent', 'auto');

    expect(mock$fetch).toHaveBeenCalledWith('/api/market-data/jobs', {
      headers: { 'x-amiu-site-request': 'tok' },
      params: {
        title: 'Developer',
        location: 'London',
        country: 'gb',
        jobType: 'full-time',
        contractType: 'permanent',
        devProvider: undefined
      }
    });
  });

  it('fetchJobs passes an explicit category when provided', async () => {
    mock$fetch.mockResolvedValueOnce({ mean: 10, count: 1, results: [] });
    const composable = useJobs();
    await composable.fetchJobs(
      'Developer',
      'London',
      'gb',
      'full-time',
      'permanent',
      undefined,
      'it-jobs'
    );

    expect(mock$fetch).toHaveBeenCalledWith('/api/market-data/jobs', {
      headers: { 'x-amiu-site-request': 'tok' },
      params: {
        title: 'Developer',
        location: 'London',
        country: 'gb',
        jobType: 'full-time',
        contractType: 'permanent',
        devProvider: undefined,
        category: 'it-jobs'
      }
    });
  });

  it('fetchJobs handles gov_id_code correctly when admin verified', async () => {
    mock$fetch.mockResolvedValueOnce({
      mean: 50000,
      count: 10,
      results: [],
      gov_id_code: ' GOV-123 ',
      is_admin_verified: true
    });

    const composable = useJobs();
    await composable.fetchJobs('Developer', 'London', 'gb');

    expect(composable.cachedGovIdCode.value).toBe('GOV-123');
  });

  it('fetchJobs ignores gov_id_code if not admin verified', async () => {
    mock$fetch.mockResolvedValueOnce({
      mean: 50000,
      count: 10,
      results: [],
      gov_id_code: ' GOV-123 ',
      is_admin_verified: false
    });

    const composable = useJobs();
    await composable.fetchJobs('Developer', 'London', 'gb');

    expect(composable.cachedGovIdCode.value).toBe(undefined);
  });

  // distributionData is filled by useLocationEngine from the benchmark engine's live tier
  it('derives histogram figures from distributionData', () => {
    const composable = useJobs();
    composable.distributionData.value = {
      histogram: { 20000: 10, 10000: 5 },
      provider: 'reed'
    };

    expect(composable.hasDistributionData.value).toBe(true);
    expect(composable.histogramBuckets.value).toEqual([
      { value: 10000, count: 5 },
      { value: 20000, count: 10 }
    ]);
    expect(composable.histogramRange.value).toBe(10000); // 20000 - 10000
    expect(composable.histogramMaxCount.value).toBe(10);
    expect(composable.histogramTotalCount.value).toBe(15);
  });

  it("prefers the engine live tier's mean and count, so a widened tier stays consistent", () => {
    const composable = useJobs();
    composable.jobsData.value = { mean: 24000, count: 2, results: [], provider: 'reed' };
    composable.distributionData.value = {
      histogram: { 50000: 38 },
      mean: 50000,
      count: 38,
      provider: 'reed'
    };

    expect(composable.meanSalary.value).toBe(50000);
    expect(composable.jobsCount.value).toBe(38);
    expect(composable.hasJobsData.value).toBe(true);
  });

  it('shows a widened live tier even when the town itself has no listings', () => {
    const composable = useJobs();
    composable.jobsData.value = { mean: 0, count: 0, results: [], provider: 'reed' };
    composable.distributionData.value = {
      histogram: { 50000: 38 },
      mean: 50000,
      count: 38,
      provider: 'reed'
    };

    expect(composable.hasJobsData.value).toBe(true);
  });

  it('falls back to the listings when the live tier has no mean or count', () => {
    const composable = useJobs();
    composable.jobsData.value = { mean: 41000, count: 6, results: [], provider: 'reed' };
    composable.distributionData.value = { histogram: { 40000: 6 }, provider: 'reed' };

    expect(composable.meanSalary.value).toBe(41000);
    expect(composable.jobsCount.value).toBe(6);
  });

  it('has empty histogram figures without distributionData', () => {
    const composable = useJobs();
    composable.distributionData.value = null;

    expect(composable.hasDistributionData.value).toBe(false);
    expect(composable.histogramRange.value).toBe(0);
    expect(composable.histogramMaxCount.value).toBe(1);
    expect(composable.histogramTotalCount.value).toBe(0);
  });

  it('fetchCategories success populates categories', async () => {
    mock$fetch.mockResolvedValueOnce({
      results: [{ label: 'IT', tag: 'it-jobs' }]
    });

    const composable = useJobs();
    await composable.fetchCategories('usa'); // usa maps to us

    expect(mock$fetch).toHaveBeenCalledWith('/api/market-data/categories', {
      params: { country: 'us' }
    });
    expect(composable.categories.value).toEqual([{ label: 'IT', tag: 'it-jobs' }]);
  });

  it('fetchCategories error clears categories instead of throwing', async () => {
    mock$fetch.mockRejectedValueOnce(new Error('Failed'));

    const composable = useJobs();
    composable.categories.value = [{ label: 'Stale', tag: 'stale-jobs' }];

    await expect(composable.fetchCategories('gb')).resolves.toBeUndefined();
    expect(composable.categories.value).toEqual([]);
  });

  it('fetchCategories success applies sanitizeMarketData correctly', async () => {
    mock$fetch.mockResolvedValueOnce({
      results: [
        {
          label: 'IT',
          tag: 'it-jobs',
          __hidden__: 'secret',
          nested: { __internal__: 1, valid: true }
        },
        null,
        'string'
      ],
      __proto__: 'hacked'
    });

    const composable = useJobs();
    await composable.fetchCategories('gb');

    // Should remove keys starting and ending with __
    expect(composable.categories.value).toEqual([
      { label: 'IT', tag: 'it-jobs', nested: { valid: true } },
      null,
      'string'
    ]);
  });

  it('isUnderpaid returns true if salary is less than mean', () => {
    stateCache.set('market_data_jobs', { value: { mean: 60000, count: 5 } });
    const composable = useJobs();
    expect(composable.hasJobsData.value).toBe(true);
    expect(composable.isUnderpaid(50000)).toBe(true);
    expect(composable.isUnderpaid(70000)).toBe(false);
  });

  it('isUnderpaid returns false if no jobs data', () => {
    const composable = useJobs();
    expect(composable.isUnderpaid(50000)).toBe(false);
  });

  it('dataProvider returns provider from jobsData when available', () => {
    stateCache.set('market_data_jobs', { value: { mean: 50000, count: 5, provider: 'reed' } });
    const composable = useJobs();
    expect(composable.dataProvider.value).toBe('reed');
  });

  it('dataProvider falls back to distributionData provider when jobsData has none', () => {
    stateCache.set('market_data_jobs', { value: null });
    stateCache.set('market_data_distribution', { value: { histogram: {}, provider: 'reed' } });
    const composable = useJobs();
    expect(composable.dataProvider.value).toBe('reed');
  });

  it('dataProvider defaults to reed before any search', () => {
    stateCache.set('market_data_jobs', { value: null });
    stateCache.set('market_data_distribution', { value: null });
    const composable = useJobs();
    expect(composable.dataProvider.value).toBe('reed');
  });

  it.each([
    ['usa', 'jooble'],
    ['us', 'jooble'],
    ['gb', 'reed']
  ])('defaults a provider-less %s response to %s', async (country, provider) => {
    mock$fetch.mockResolvedValueOnce({ mean: 1, count: 1, results: [{ title: 'Nurse' }] });

    const composable = useJobs();
    await composable.fetchJobs('Nurse', '', country);

    expect(composable.jobsData.value?.provider).toBe(provider);
    expect(composable.dataProvider.value).toBe(provider);
  });
});
