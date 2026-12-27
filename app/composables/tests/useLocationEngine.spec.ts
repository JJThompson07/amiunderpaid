import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildEngineContext } from '~~/shared/utils/engineContext';
import type { PercentileData } from '~~/shared/utils/types';
import { useLocationEngine } from '../useLocationEngine';
import { getIndustryByTag } from '~~/shared/utils/industries';

vi.mock('firebase/firestore', () => ({
  doc: vi.fn(),
  collection: vi.fn(),
  getFirestore: vi.fn(),
  Timestamp: { now: vi.fn() }
}));
vi.mock('firebase/auth', () => ({ getAuth: vi.fn() }));

// ---- the saved profile (openspec jobs-and-salary-pages) ----
const authUser: { value: { uid: string } | null } = { value: null };
const authReady = vi.fn(async () => undefined);
vi.mock('vuefire', () => ({
  useCurrentUser: (): typeof authUser => authUser,
  useFirebaseAuth: (): { authStateReady: typeof authReady } => ({ authStateReady: authReady })
}));
const loadMoneyAndPlace = vi.fn();
vi.stubGlobal('useMoneyAndPlace', () => ({ loadMoneyAndPlace }));
let accountsEnabled = true;
let usAccountsEnabled = false;
vi.stubGlobal('useRuntimeConfig', () => ({
  public: { consumerAccountsEnabled: accountsEnabled, usAccountsEnabled }
}));
// the account (what they're paid) and today's rate, for a saved salary on the other country's page
const accountProfile = { value: null as Record<string, unknown> | null };
const loadProfile = vi.fn();
vi.stubGlobal('useConsumerAccount', () => ({ loadProfile, profile: accountProfile }));
const loadRate = vi.fn();
vi.stubGlobal('useExchangeRate', () => ({ loadRate }));
const mountedCallbacks: (() => void)[] = [];
vi.stubGlobal('onMounted', (cb: () => void) => {
  mountedCallbacks.push(cb);
});
const mount = async (): Promise<void> => {
  mountedCallbacks.forEach((cb) => cb());
  // the load awaits sign-in, then the reading
  await new Promise((resolve) => setTimeout(resolve, 0));
};
const SAVED = {
  status: 'ready',
  country: 'uk',
  currency: 'GBP',
  salary: 58000,
  place: {
    work: { gss: 'E12000007', name: 'London' },
    living: { gss: 'E12000008', name: 'South East' },
    placeMode: 'both'
  }
};

const mockRoute: { query: Record<string, string>; params: Record<string, string> } = {
  query: {},
  params: {}
};
vi.stubGlobal('useRoute', () => mockRoute);
vi.stubGlobal('useI18n', (): { t: (k: string) => string } => ({ t: (k: string) => k }));

const mockAnalytics = { trackAmbiguousSearch: vi.fn() };
vi.stubGlobal('useAnalytics', () => mockAnalytics);

type MockJobListing = { category?: { label: string }; salary_max?: number };
type MockJobsData = { results?: MockJobListing[] } | null;

const mockMarket = {
  fetchJobs: vi.fn(),
  distributionData: { value: null as unknown },
  cachedGovIdCode: { value: null as string | null },
  jobsData: { value: null as MockJobsData },
  histogramTotalCount: { value: 0 },
  histogramBuckets: { value: [] as { value: number; count: number }[] },
  histogramRange: { value: {} },
  histogramMaxCount: { value: 0 },
  meanSalary: { value: 0 },
  jobsCount: { value: 0 },
  loading: { value: false },
  isUnderpaid: { value: false },
  hasJobsData: { value: false }
};
vi.stubGlobal('useJobs', () => mockMarket);

const mockMarketData = {
  matchedTitle: { value: '' },
  matchedIdCode: { value: undefined as string | undefined },
  ambiguousMatches: { value: [] as unknown[] },
  isGenericFallback: { value: false },
  resolving: { value: false }
};
vi.stubGlobal('useMarketData', () => mockMarketData);

vi.stubGlobal('useDevProviderOverride', () => ({ value: 'auto' }));
vi.stubGlobal('useSiteFetchHeaders', (): Record<string, string> => ({
  'x-site-request': 'tok'
}));

let lastAsyncDataKey = '';
vi.stubGlobal('useAsyncData', async (key: string, fetcher: () => Promise<unknown>) => {
  lastAsyncDataKey = key;
  const data = await fetcher();
  return {
    data: { value: data },
    pending: { value: false },
    refresh: vi.fn()
  };
});

vi.stubGlobal('ref', <T>(val: T) => {
  return {
    get value(): T {
      return val;
    },
    set value(v: T) {
      val = v;
    }
  };
});
vi.stubGlobal('computed', <T>(fn: () => T) => ({
  get value(): T {
    return fn();
  }
}));
type WatchCallback = (value: unknown) => void;
const watchCallbacks: WatchCallback[] = [];
vi.stubGlobal('watch', (source: unknown, cb: WatchCallback) => {
  watchCallbacks.push(cb);
});
const mockNavigateTo = vi.fn();
vi.stubGlobal('navigateTo', mockNavigateTo);
vi.stubGlobal(
  'sanitizeMarketData',
  vi.fn(<T>(data: T): T => data)
);
// The real builder: the page and the server engine share it
vi.stubGlobal('buildEngineContext', buildEngineContext);

const mockCalculateUKBenchmarkScore = vi.fn(() => ({ score: 'uk-result' }));
const mockCalculateUSABenchmarkScore = vi.fn(() => ({ score: 'usa-result' }));
const mockFormatMcaScoreForUi = vi.fn(() => ({ formatted: true }));
vi.stubGlobal('calculateUKBenchmarkScore', mockCalculateUKBenchmarkScore);
vi.stubGlobal('calculateUSABenchmarkScore', mockCalculateUSABenchmarkScore);
vi.stubGlobal('formatMcaScoreForUi', mockFormatMcaScoreForUi);

// ---- the engine endpoint ----
const percentiles = (p50: number, extra: Partial<PercentileData> = {}): PercentileData => ({
  mean: p50,
  p10: null,
  p25: null,
  p50,
  p75: null,
  p90: null,
  ...extra
});

type EngineResponse = {
  resolution: {
    soc: string | null;
    title: string;
    method: string;
    confidence: number;
    alternatives: { soc: string; title: string; group: string | null }[];
  };
  baselines: {
    macroNational: PercentileData | null;
    macroRegional: PercentileData | null;
    microNational: PercentileData | null;
    microRegional: PercentileData | null;
    officialTitle: string | null;
    dataYear: number | null;
  };
  basis?: string;
  live: {
    histogram: Record<number, number>;
    provider: string;
    mean?: number | null;
    count?: number;
    percentiles?: Record<string, number> | null;
    sampleSize?: number | null;
    basis?: string;
    stale?: boolean;
  } | null;
  score: null;
};

let engineResponse: EngineResponse;
const engineFails = { value: false };
const resolveEngine = (overrides: {
  resolution?: Partial<EngineResponse['resolution']>;
  baselines?: Partial<EngineResponse['baselines']>;
  live?: EngineResponse['live'];
  basis?: string;
  economics?: Record<string, unknown>;
}): void => {
  engineResponse = {
    ...engineResponse,
    ...(overrides.basis !== undefined ? { basis: overrides.basis } : {}),
    ...(overrides.economics !== undefined ? { economics: overrides.economics } : {}),
    resolution: { ...engineResponse.resolution, ...overrides.resolution },
    baselines: { ...engineResponse.baselines, ...overrides.baselines },
    ...(overrides.live !== undefined ? { live: overrides.live } : {})
  };
};

const $fetch = vi.fn(async (url: string) => {
  if (url === '/api/engine/benchmark') {
    if (engineFails.value) {
      throw new Error('503');
    }
    return engineResponse;
  }
  return {};
});
vi.stubGlobal('$fetch', $fetch);

const engineCall = (): Record<string, unknown> =>
  (
    $fetch.mock.calls.find(([url]) => url === '/api/engine/benchmark') as unknown as [
      string,
      { params: Record<string, unknown> }
    ]
  )[1].params;

describe('useLocationEngine', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    watchCallbacks.length = 0;
    mountedCallbacks.length = 0;
    authUser.value = null;
    accountsEnabled = true;
    usAccountsEnabled = false;
    accountProfile.value = null;
    loadProfile.mockResolvedValue({ payCurrency: 'GBP', paidSalary: 58000 });
    loadRate.mockResolvedValue({ usdPerGbp: 1.25, date: '2026-12-24' });
    loadMoneyAndPlace.mockResolvedValue(SAVED);
    mockRoute.query = {};
    mockRoute.params = { title: 'software-engineer', country: 'uk' };
    engineFails.value = false;

    mockMarketData.matchedTitle.value = '';
    mockMarketData.matchedIdCode.value = undefined;
    mockMarketData.ambiguousMatches.value = [];
    mockMarketData.isGenericFallback.value = false;
    mockMarketData.resolving.value = false;

    mockMarket.distributionData.value = null;
    mockMarket.cachedGovIdCode.value = null;
    mockMarket.jobsData.value = null;
    mockMarket.histogramTotalCount.value = 0;
    mockMarket.histogramBuckets.value = [];

    engineResponse = {
      resolution: {
        soc: '2134',
        title: 'Programmers and software development professionals',
        method: 'synonym',
        confidence: 0.95,
        alternatives: []
      },
      baselines: {
        macroNational: null,
        macroRegional: null,
        microNational: null,
        microRegional: null,
        officialTitle: null,
        dataYear: 2026
      },
      live: null,
      score: null
    };
  });

  describe('fetching', () => {
    it('fetches listings, then one engine call, for the UK', async () => {
      const engine = await useLocationEngine();

      expect(engine.displayTitle.value).toBe('Software Engineer');
      expect(engine.country.value).toBe('UK');
      expect(engine.currencySymbol.value).toBe('£');
      expect(mockMarket.fetchJobs).toHaveBeenCalled();
      expect(engineCall()).toEqual({
        title: 'Software Engineer',
        soc: undefined,
        country: 'UK',
        location: undefined,
        schedule: 'full-time',
        contract: 'permanent',
        category: undefined,
        devProvider: undefined
      });
    });

    it('asks the engine for the USA', async () => {
      mockRoute.params = { title: 'teacher', country: 'usa' };
      const engine = await useLocationEngine();
      expect(engine.country.value).toBe('USA');
      expect(engine.currencySymbol.value).toBe('$');
      expect(engineCall()).toMatchObject({ country: 'USA', title: 'Teacher' });
    });

    it('passes the location and filters', async () => {
      mockRoute.params = { title: 'software-engineer', country: 'uk', location: 'london' };
      mockRoute.query = { schedule: 'part-time', contract: 'contract', category: 'it-jobs' };
      await useLocationEngine();
      expect(engineCall()).toMatchObject({
        location: 'London',
        schedule: 'part-time',
        contract: 'contract',
        category: 'it-jobs'
      });
    });

    it('uses an admin-verified code from the listings cache', async () => {
      mockMarket.fetchJobs.mockImplementationOnce(async () => {
        mockMarket.cachedGovIdCode.value = '2136';
      });
      await useLocationEngine();
      expect(engineCall()).toMatchObject({ soc: '2136' });
    });

    it("prefers the user's own selection from the route", async () => {
      mockRoute.query = { gov_id: '2139' };
      mockMarket.cachedGovIdCode.value = '2136';
      await useLocationEngine();
      expect(engineCall()).toMatchObject({ soc: '2139' });
    });

    it('forwards a non-auto dev provider override', async () => {
      vi.stubGlobal('useDevProviderOverride', () => ({ value: 'jooble' }));
      await useLocationEngine();
      expect(engineCall()).toMatchObject({ devProvider: 'jooble' });
      vi.stubGlobal('useDevProviderOverride', () => ({ value: 'auto' }));
    });

    it('forwards the category to fetchJobs', async () => {
      mockRoute.query = { category: 'it-jobs' };
      await useLocationEngine();
      expect(mockMarket.fetchJobs).toHaveBeenCalledWith(
        'Software Engineer',
        '',
        'UK',
        'full-time',
        'permanent',
        'auto',
        'it-jobs'
      );
    });

    it('includes the category in the useAsyncData key', async () => {
      mockRoute.query = { category: 'it-jobs' };
      await useLocationEngine();
      const keyWithCategory = lastAsyncDataKey;

      mockRoute.query = {};
      await useLocationEngine();
      expect(keyWithCategory).not.toBe(lastAsyncDataKey);
    });

    it('handles empty titles and slugged locations', async () => {
      mockRoute.params = { title: '', country: 'uk', location: 'london-city' };
      const engine = await useLocationEngine();
      expect(engine.displayTitle.value).toBe('Professional');
      expect(engine.location.value).toBe('London City');
    });
  });

  describe('engine response', () => {
    it('fills the histogram state from the live tier', async () => {
      resolveEngine({
        live: { histogram: { 40000: 6 }, mean: 41000, count: 6, provider: 'reed' }
      });
      await useLocationEngine();
      expect(mockMarket.distributionData.value).toEqual({
        histogram: { 40000: 6 },
        mean: 41000,
        count: 6,
        provider: 'reed'
      });
    });

    it('leaves mean unset when the live tier has none', async () => {
      resolveEngine({
        live: { histogram: { 40000: 6 }, mean: null, count: 6, provider: 'jooble' }
      });
      await useLocationEngine();
      expect(mockMarket.distributionData.value).toEqual({
        histogram: { 40000: 6 },
        count: 6,
        provider: 'jooble'
      });
      expect(mockMarket.distributionData.value).not.toHaveProperty('mean', null);
    });

    it('clears the histogram state when the live tier is unavailable', async () => {
      mockMarket.distributionData.value = { histogram: { 1: 1 }, provider: 'reed' };
      await useLocationEngine();
      expect(mockMarket.distributionData.value).toBeNull();
    });

    it('fills the identity state, preferring the official occupation title', async () => {
      resolveEngine({ baselines: { officialTitle: 'Official Title' } });
      const engine = await useLocationEngine();
      expect(mockMarketData.matchedIdCode.value).toBe('2134');
      expect(engine.matchedIdCode.value).toBe('2134');
      expect(engine.isGenericFallback.value).toBe(false);
      expect(mockMarketData.matchedTitle.value).toBe('Official Title');
      expect(mockMarketData.isGenericFallback.value).toBe(false);
      expect(mockMarketData.ambiguousMatches.value).toEqual([]);
      expect(mockMarketData.resolving.value).toBe(false);
    });

    it('falls back to the resolution title', async () => {
      await useLocationEngine();
      expect(mockMarketData.matchedTitle.value).toBe(
        'Programmers and software development professionals'
      );
    });

    it('marks a generic resolution', async () => {
      resolveEngine({
        resolution: { soc: null, title: 'Professional (Generic)', method: 'generic' }
      });
      await useLocationEngine();
      expect(mockMarketData.matchedIdCode.value).toBeUndefined();
      expect(mockMarketData.isGenericFallback.value).toBe(true);
    });

    it('turns alternatives into ambiguous matches, the matched group first', async () => {
      resolveEngine({
        resolution: {
          method: 'fuzzy',
          title: 'Software',
          alternatives: [
            { soc: '2', title: 'Engineer', group: 'Civil' },
            { soc: '3', title: 'Engineer', group: null }
          ]
        }
      });
      await useLocationEngine();
      expect(mockMarketData.ambiguousMatches.value).toEqual([
        { title: 'Software', soc: '2134', group: 'Software' },
        { title: 'Engineer', soc: '2', group: 'Civil' },
        { title: 'Engineer', soc: '3', group: undefined }
      ]);
    });

    it('lists a generic best match without a code when there are alternatives', async () => {
      resolveEngine({
        resolution: { soc: null, alternatives: [{ soc: '2', title: 'X', group: 'G' }] }
      });
      await useLocationEngine();
      expect(mockMarketData.ambiguousMatches.value[0]).toMatchObject({ soc: undefined });
    });

    it('resets to a no-data state when the engine call fails', async () => {
      engineFails.value = true;
      mockMarketData.matchedTitle.value = 'stale';
      mockMarketData.matchedIdCode.value = 'stale';
      mockMarketData.isGenericFallback.value = true;
      mockMarketData.ambiguousMatches.value = [{}];
      mockMarket.distributionData.value = { histogram: { 1: 1 }, provider: 'reed' };

      const engine = await useLocationEngine();

      expect(mockMarket.distributionData.value).toBeNull();
      expect(mockMarketData.matchedTitle.value).toBe('');
      expect(mockMarketData.matchedIdCode.value).toBeUndefined();
      expect(mockMarketData.isGenericFallback.value).toBe(false);
      expect(mockMarketData.ambiguousMatches.value).toEqual([]);
      expect(mockMarketData.resolving.value).toBe(false);
      expect(engine.mcaScore.value).toBeNull();
      expect(engine.hasGovernmentData.value).toBe(false);
      expect(engine.regionalData.value).toBeNull();
    });
  });

  describe('market figures', () => {
    it('uses the occupation mean, then the median, then 0', async () => {
      resolveEngine({ baselines: { microNational: percentiles(50000, { mean: 60000 }) } });
      let engine = await useLocationEngine();
      expect(engine.marketAverage.value).toBe(60000);

      resolveEngine({ baselines: { microNational: percentiles(50000, { mean: 0 }) } });
      engine = await useLocationEngine();
      expect(engine.marketAverage.value).toBe(50000);

      resolveEngine({ baselines: { microNational: null } });
      engine = await useLocationEngine();
      expect(engine.marketAverage.value).toBe(0);
      expect(engine.marketLow.value).toBe(0);
      expect(engine.marketHigh.value).toBe(0);
    });

    it('exposes the occupation quartiles', async () => {
      resolveEngine({
        baselines: { microNational: percentiles(50000, { p25: 40000, p75: 65000 }) }
      });
      const engine = await useLocationEngine();
      expect(engine.marketLow.value).toBe(40000);
      expect(engine.marketHigh.value).toBe(65000);
    });

    it('computes isUnderpaid', async () => {
      resolveEngine({ baselines: { microNational: percentiles(50000) } });
      mockRoute.query = { compare: '40000' };
      expect((await useLocationEngine()).isUnderpaid.value).toBe(true);

      mockRoute.query = { compare: '60000' };
      expect((await useLocationEngine()).isUnderpaid.value).toBe(false);
    });

    it('maps regional occupation data, with 0 for missing percentiles', async () => {
      mockRoute.params = { title: 'software-engineer', country: 'uk', location: 'london-city' };
      resolveEngine({ baselines: { microRegional: percentiles(100, { mean: 120, p10: 10 }) } });

      const engine = await useLocationEngine();

      expect(engine.matchedLocation.value).toBe('London City');
      expect(engine.regionalData.value).toEqual({
        title: 'Programmers and software development professionals',
        location: 'London City',
        salary: 100,
        avg_salary: 120,
        salary_10_pt: 10,
        salary_25_pt: 0,
        salary_75_pt: 0,
        salary_90_pt: 0
      });
    });

    it('reports National without regional occupation data', async () => {
      mockRoute.params = { title: 'software-engineer', country: 'uk', location: 'london' };
      const engine = await useLocationEngine();
      expect(engine.matchedLocation.value).toBe('National');
      expect(engine.regionalData.value).toBeNull();
      // the engine sends no basis (e.g. the USA)
      expect(engine.regionalBasis.value).toBeNull();
    });

    it("passes the engine's regional basis through", async () => {
      resolveEngine({ baselines: { microRegional: percentiles(100) }, basis: 'regional-parent' });
      const engine = await useLocationEngine();
      expect(engine.regionalBasis.value).toBe('regional-parent');
    });

    it('has no regional basis when the engine call fails', async () => {
      engineFails.value = true;
      const engine = await useLocationEngine();
      expect(engine.regionalBasis.value).toBeNull();
      expect(engine.economics.value).toBeNull();
    });

    it("exposes the engine's economics block and its tax region", async () => {
      const economics = {
        country: 'UK',
        taxRegion: 'scotland',
        cpih: null,
        rent: null,
        housePrice: null
      };
      resolveEngine({ economics });
      const engine = await useLocationEngine();
      expect(engine.economics.value).toEqual(economics);
      expect(engine.taxRegion.value).toBe('scotland');
    });

    it('leaves a US block out until the US cards land (openspec us-take-home-living)', async () => {
      resolveEngine({ economics: { country: 'USA', stateCode: 'US-TX' } });
      const engine = await useLocationEngine();
      expect(engine.economics.value).toBeNull();
      expect(engine.taxRegion.value).toBe('rUK');
    });

    it('has no economics, and rUK bands, when the engine sends none', async () => {
      const engine = await useLocationEngine();
      expect(engine.economics.value).toBeNull();
      expect(engine.taxRegion.value).toBe('rUK');
    });

    it("exposes the live tier's percentiles, sample size, basis and staleness", async () => {
      const p = { p10: 1, p25: 2, p50: 3, p75: 4, p90: 5 };
      resolveEngine({
        live: {
          histogram: { 40000: 38 },
          provider: 'reed',
          count: 38,
          percentiles: p,
          sampleSize: 38,
          basis: 'regional-cache',
          stale: true
        }
      });
      const engine = await useLocationEngine();
      expect(engine.livePercentiles.value).toEqual(p);
      expect(engine.liveSampleSize.value).toBe(38);
      expect(engine.liveBasis.value).toBe('regional-cache');
      expect(engine.liveStale.value).toBe(true);
    });

    it('defaults the live fields for an older engine response', async () => {
      resolveEngine({ live: { histogram: { 40000: 6 }, provider: 'reed', count: 6 } });
      const engine = await useLocationEngine();
      expect(engine.livePercentiles.value).toBeNull();
      expect(engine.liveSampleSize.value).toBeNull();
      expect(engine.liveBasis.value).toBe('exact');
      expect(engine.liveStale.value).toBe(false);
    });

    it('has no live fields without a live tier or when the engine fails', async () => {
      resolveEngine({ live: null });
      let engine = await useLocationEngine();
      expect([engine.liveBasis.value, engine.liveSampleSize.value]).toEqual([null, null]);
      expect(engine.liveStale.value).toBe(false);

      engineFails.value = true;
      engine = await useLocationEngine();
      expect(engine.livePercentiles.value).toBeNull();
    });

    it('uses the display title for regional data without a matched title', async () => {
      resolveEngine({ resolution: { title: '' }, baselines: { microRegional: percentiles(1) } });
      const engine = await useLocationEngine();
      expect(engine.regionalData.value?.title).toBe('Software Engineer');
    });

    it('hides government data for a generic fallback on a specific title', async () => {
      mockRoute.params = { title: 'teacher', country: 'uk' };
      resolveEngine({
        resolution: { soc: null, method: 'generic' },
        baselines: { microNational: percentiles(50000) }
      });
      const engine = await useLocationEngine();
      expect(engine.hasGovernmentData.value).toBe(false);
    });

    it('keeps government data for the generic "professional" title', async () => {
      mockRoute.params = { title: 'professional', country: 'uk' };
      resolveEngine({
        resolution: { soc: null, method: 'generic' },
        baselines: { microNational: percentiles(50000) }
      });
      const engine = await useLocationEngine();
      expect(engine.hasGovernmentData.value).toBe(true);
    });

    it('computes isAdminVerified', async () => {
      mockMarket.cachedGovIdCode.value = 'abc';
      const engine = await useLocationEngine();
      expect(engine.isAdminVerified.value).toBe(true);
    });

    it.each([
      ['uk', '2136', 'it-jobs'],
      ['usa', '29-1141', 'healthcare-nursing-jobs']
    ])(
      'takes the industry from the matched %s SOC code, not the listings',
      async (country, soc, tag) => {
        mockRoute.params = { title: 'role', country };
        mockMarket.jobsData.value = { results: [{ category: { label: 'Listing Label' } }] };
        resolveEngine({ resolution: { soc, method: 'synonym' } });
        const engine = await useLocationEngine();
        expect(engine.industry.value).toBe(getIndustryByTag(tag)?.label);
      }
    );

    it('has no industry without a matched SOC code', async () => {
      resolveEngine({ resolution: { soc: null, method: 'generic' } });
      const engine = await useLocationEngine();
      expect(engine.industry.value).toBeUndefined();
    });

    it('sorts listings by salary_max descending', async () => {
      mockMarket.jobsData.value = { results: [{ salary_max: 100 }, { salary_max: 200 }] };
      const engine = await useLocationEngine();
      expect(engine.jobListings.value[0]?.salary_max).toBe(200);
    });

    it('defaults diffPercent and listings with no salary or listings', async () => {
      const engine = await useLocationEngine();
      expect(engine.diffPercent.value).toBe(0);
      expect(engine.jobListings.value).toEqual([]);
    });
  });

  describe('mcaScore', () => {
    it('is null without the national all-roles baseline', async () => {
      resolveEngine({ baselines: { microNational: percentiles(50000) } });
      const engine = await useLocationEngine();
      expect(engine.mcaScore.value).toBeNull();
    });

    it('is null with neither occupation data nor a live histogram', async () => {
      resolveEngine({ baselines: { macroNational: percentiles(40911) } });
      const engine = await useLocationEngine();
      expect(engine.mcaScore.value).toBeNull();
    });

    it.each(['Infinity', '-50000', 'lots', ''])(
      'ignores a ?compare of %j instead of using it as the salary',
      async (compare) => {
        mockRoute.params = { title: 'software-engineer', country: 'uk', location: 'london' };
        mockRoute.query = { compare };
        const engine = await useLocationEngine();
        expect(engine.userSalary.value).toBe(0);
      }
    );

    it('scores the UK with the regional all-roles median from the engine', async () => {
      mockRoute.params = { title: 'software-engineer', country: 'uk', location: 'london' };
      mockRoute.query = { compare: '45000' };
      mockMarket.jobsCount.value = 140;
      mockMarket.meanSalary.value = 52000;
      mockMarket.histogramBuckets.value = [{ value: 40000, count: 6 }];
      mockMarket.histogramTotalCount.value = 6;
      resolveEngine({
        baselines: {
          macroNational: percentiles(40911),
          macroRegional: percentiles(53132),
          microNational: percentiles(59863),
          officialTitle: 'Programmers'
        }
      });

      const engine = await useLocationEngine();

      expect(engine.mcaScore.value).toEqual({ formatted: true });
      expect(mockCalculateUKBenchmarkScore).toHaveBeenCalledWith(
        expect.objectContaining({
          userSalary: 45000,
          regionalMedianAllRoles: 53132,
          nationalMedianAllRoles: 40911,
          microNationalOfficialTitle: 'Programmers',
          liveBuckets: [{ value: 40000, count: 6 }],
          // the 6 priced listings, not all 140 (audit C8b)
          totalLiveJobs: 6,
          meanLiveSalary: 52000
        })
      );
      expect(mockFormatMcaScoreForUi).toHaveBeenCalledWith(
        { score: 'uk-result' },
        'Programmers',
        'London',
        expect.any(Function)
      );
      mockMarket.jobsCount.value = 0;
      mockMarket.meanSalary.value = 0;
    });

    it("scores with the engine's priced, trimmed sample size when it has one", async () => {
      mockRoute.params = { title: 'software-engineer', country: 'uk', location: 'london' };
      mockMarket.jobsCount.value = 160;
      mockMarket.histogramBuckets.value = [{ value: 40000, count: 5 }];
      mockMarket.histogramTotalCount.value = 5;
      resolveEngine({
        baselines: { macroNational: percentiles(40911) },
        live: { histogram: { 40000: 5 }, provider: 'reed', count: 160, sampleSize: 4 }
      });
      const engine = await useLocationEngine();
      expect(engine.mcaScore.value).toEqual({ formatted: true });
      expect(mockCalculateUKBenchmarkScore).toHaveBeenCalledWith(
        expect.objectContaining({ totalLiveJobs: 4 })
      );
      mockMarket.jobsCount.value = 0;
    });

    it('scores from the live histogram alone', async () => {
      mockMarket.histogramBuckets.value = [{ value: 40000, count: 6 }];
      resolveEngine({ baselines: { macroNational: percentiles(40911) } });
      const engine = await useLocationEngine();
      expect(engine.mcaScore.value).toEqual({ formatted: true });
    });

    it('uses the USA scorer for the USA', async () => {
      mockRoute.params = { title: 'teacher', country: 'usa' };
      resolveEngine({
        baselines: { macroNational: percentiles(50980), microNational: percentiles(60000) }
      });
      const engine = await useLocationEngine();
      expect(engine.mcaScore.value).toEqual({ formatted: true });
      expect(mockCalculateUSABenchmarkScore).toHaveBeenCalled();
      expect(mockCalculateUKBenchmarkScore).not.toHaveBeenCalled();
    });

    it('falls back to the UK scorer and the search title for an unknown country', async () => {
      mockRoute.params = { title: 'teacher', country: 'fr' };
      resolveEngine({
        resolution: { title: '' },
        baselines: { macroNational: percentiles(1), microNational: percentiles(1) }
      });
      const engine = await useLocationEngine();
      expect(engine.mcaScore.value).toEqual({ formatted: true });
      expect(mockCalculateUKBenchmarkScore).toHaveBeenCalled();
      expect(mockFormatMcaScoreForUi).toHaveBeenCalledWith(
        expect.anything(),
        'Teacher',
        '',
        expect.any(Function)
      );
    });
  });

  describe('ambiguity selection', () => {
    it('records the selection and refreshes', async () => {
      const engine = await useLocationEngine();
      await engine.handleAmbiguitySelect({
        id_code: '123',
        title: 'Test Title',
        group: 'Test Group'
      });

      expect(mockAnalytics.trackAmbiguousSearch).toHaveBeenCalledWith('Test Title', 'Test Group');
      expect(engine.showUserSelection.value).toBe(false);
      expect(engine.isAdminVerified.value).toBe(true);
      expect($fetch).toHaveBeenLastCalledWith(
        '/api/market-data/update-match',
        expect.objectContaining({
          body: expect.objectContaining({
            gov_id_code: '123',
            gov_title: 'Test Title',
            country: 'UK'
          })
        })
      );
    });

    it('supports a second selection', async () => {
      const engine = await useLocationEngine();
      await engine.handleAmbiguitySelect({ id_code: '111', title: 'First Match' });
      engine.showUserSelection.value = true;
      await engine.handleAmbiguitySelect({ soc: '222', title: 'Second Match' });

      expect(engine.showUserSelection.value).toBe(false);
      expect($fetch).toHaveBeenLastCalledWith(
        '/api/market-data/update-match',
        expect.objectContaining({ body: expect.objectContaining({ gov_id_code: '222' }) })
      );
    });

    it('sends the USA country code from a USA page', async () => {
      mockRoute.params = { title: 'teacher', country: 'usa' };
      const engine = await useLocationEngine();
      await engine.handleAmbiguitySelect({ objectID: '456', title: 'Teacher' });
      expect($fetch).toHaveBeenLastCalledWith(
        '/api/market-data/update-match',
        expect.objectContaining({
          body: expect.objectContaining({ country: 'USA', gov_id_code: '456' })
        })
      );
    });

    it('still completes when recording the selection fails', async () => {
      const engine = await useLocationEngine();
      $fetch.mockRejectedValueOnce(new Error('offline'));
      await engine.handleAmbiguitySelect({ id_code: '1', title: 'T' });
      expect(engine.showUserSelection.value).toBe(false);
    });
  });

  describe('watchers', () => {
    it('writes a positive salary to the compare query', async () => {
      await useLocationEngine();
      watchCallbacks.forEach((cb) => cb(50000));
      expect(mockNavigateTo).toHaveBeenCalledWith(
        { query: expect.objectContaining({ compare: '50000' }) },
        { replace: true }
      );
    });

    it('never writes the salary to the URL while signed in', async () => {
      authUser.value = { uid: 'u1' };
      await useLocationEngine();
      await mount();
      mockNavigateTo.mockClear();
      watchCallbacks.forEach((cb) => cb(50000));
      expect(mockNavigateTo).not.toHaveBeenCalledWith(
        { query: expect.objectContaining({ compare: expect.anything() }) },
        expect.anything()
      );
    });

    it('clears the compare query when the salary goes back to zero', async () => {
      await useLocationEngine();
      watchCallbacks.forEach((cb) => cb(0));
      expect(mockNavigateTo).toHaveBeenCalledWith(
        { query: expect.not.objectContaining({ compare: expect.anything() }) },
        { replace: true }
      );
    });

    it('does not redirect a located search that has national data only', async () => {
      // The National redirect only fires when the matched location equals the country itself
      mockRoute.params = { title: 'software-engineer', country: 'uk', location: 'london' };
      resolveEngine({ baselines: { microNational: percentiles(50000) } });
      await useLocationEngine();

      watchCallbacks.forEach((cb) => cb(false));

      expect(mockNavigateTo).not.toHaveBeenCalledWith(
        expect.objectContaining({ path: '/salary/software-engineer/uk' }),
        expect.anything()
      );
    });

    it('redirects to the national page when the matched location is the country', async () => {
      mockRoute.params = { title: 'software-engineer', country: 'uk', location: 'uk' };
      resolveEngine({ baselines: { microNational: percentiles(50000) } });
      vi.stubGlobal('history', { state: {} });
      await useLocationEngine();
      // matchedLocation is 'National' unless regional data matched; make the country "match"
      mockRoute.params.country = 'national';

      watchCallbacks.forEach((cb) => cb(false));

      expect(mockNavigateTo).toHaveBeenCalledWith(
        expect.objectContaining({ path: '/salary/software-engineer/national' }),
        { replace: true }
      );
    });
  });

  describe('saved profile', () => {
    it('applies the saved salary after mount, not in the server render', async () => {
      authUser.value = { uid: 'u1' };
      mockRoute.query = { compare: '40000' };
      const engine = await useLocationEngine();
      expect(engine.userSalary.value).toBe(40000);
      expect(engine.savedProfileState.value).toBe('off');
      await mount();
      expect(authReady).toHaveBeenCalled();
      expect(engine.savedProfileState.value).toBe('ready');
      expect(engine.savedProfile.value).toEqual(SAVED);
      expect(engine.userSalary.value).toBe(58000);
    });

    it('shows no placeholder while sign-in is still being checked', async () => {
      const engine = await useLocationEngine();
      let whileChecking: string | undefined;
      authReady.mockImplementationOnce(async () => {
        whileChecking = engine.savedProfileState.value;
      });
      await mount();
      expect(whileChecking).toBe('off');
      expect(engine.savedProfileState.value).toBe('off');
    });

    it('keeps ?compare for anyone signed out', async () => {
      mockRoute.query = { compare: '40000' };
      const engine = await useLocationEngine();
      await mount();
      expect(engine.savedProfileState.value).toBe('off');
      expect(engine.userSalary.value).toBe(40000);
      expect(loadMoneyAndPlace).not.toHaveBeenCalled();
    });

    it('stays off with the switch off, or on a US page while US accounts are off', async () => {
      authUser.value = { uid: 'u1' };
      accountsEnabled = false;
      await useLocationEngine();
      await mount();
      mountedCallbacks.length = 0;
      accountsEnabled = true;
      mockRoute.params = { title: 'software-engineer', country: 'usa' };
      const usa = await useLocationEngine();
      await mount();
      expect(usa.savedProfileState.value).toBe('off');
      expect(loadMoneyAndPlace).not.toHaveBeenCalled();
    });

    it('stays off without a saved salary, or when the reading fails', async () => {
      authUser.value = { uid: 'u1' };
      loadMoneyAndPlace.mockResolvedValueOnce({ status: 'missing_salary' });
      const missing = await useLocationEngine();
      await mount();
      expect(missing.savedProfileState.value).toBe('off');
      mountedCallbacks.length = 0;
      loadMoneyAndPlace.mockRejectedValueOnce(new Error('503'));
      const failed = await useLocationEngine();
      await mount();
      expect(failed.savedProfileState.value).toBe('off');
      expect(failed.userSalary.value).toBe(0);
    });

    describe('US pages and the other country (openspec us-take-home-living)', () => {
      const MAYA = {
        ...SAVED,
        country: 'usa',
        currency: 'USD',
        salary: 142000,
        takeHome: { filingStatus: 'single', retirement401kPct: 5 }
      };
      const usPage = (): void => {
        usAccountsEnabled = true;
        mockRoute.params = { title: 'software-engineer', country: 'usa', location: 'california' };
      };

      it('uses the saved dollars on a US page for someone living in the US', async () => {
        authUser.value = { uid: 'u1' };
        usPage();
        loadMoneyAndPlace.mockResolvedValueOnce(MAYA);
        const engine = await useLocationEngine();
        await mount();
        expect(engine.savedProfileState.value).toBe('ready');
        expect(engine.savedSalary.value).toBe(142000);
        expect(engine.savedSalaryRate.value).toBeNull();
        expect(engine.userSalary.value).toBe(142000);
        expect(loadRate).not.toHaveBeenCalled();
        expect(mockNavigateTo).not.toHaveBeenCalled();
      });

      it("uses what they're paid when it's in the page's currency", async () => {
        authUser.value = { uid: 'u1' };
        usPage();
        // Sam: lives in the UK, paid $100,000 in California
        accountProfile.value = { payCurrency: 'USD', paidSalary: 100000 };
        const engine = await useLocationEngine();
        await mount();
        expect(engine.savedSalary.value).toBe(100000);
        expect(engine.savedSalaryRate.value).toBeNull();
        expect(loadProfile).not.toHaveBeenCalled();
      });

      it("converts the saved gross at today's rate otherwise, loading the account first", async () => {
        authUser.value = { uid: 'u1' };
        usPage();
        const engine = await useLocationEngine();
        await mount();
        expect(loadProfile).toHaveBeenCalled();
        expect(engine.savedSalary.value).toBe(72500);
        expect(engine.savedSalaryRate.value).toEqual({ usdPerGbp: 1.25, date: '2026-12-24' });
        expect(engine.userSalary.value).toBe(72500);
      });

      it('converts dollars to pounds on a UK page for someone living in the US', async () => {
        authUser.value = { uid: 'u1' };
        usAccountsEnabled = true;
        accountProfile.value = { payCurrency: 'USD', paidSalary: 142000 };
        loadMoneyAndPlace.mockResolvedValueOnce(MAYA);
        const engine = await useLocationEngine();
        await mount();
        expect(engine.savedSalary.value).toBe(113600);
      });

      it('stays off when no rate can be had, or the account read fails', async () => {
        authUser.value = { uid: 'u1' };
        usPage();
        loadRate.mockResolvedValueOnce(null);
        loadProfile.mockRejectedValueOnce(new Error('503'));
        const engine = await useLocationEngine();
        await mount();
        expect(engine.savedProfileState.value).toBe('off');
        expect(engine.savedSalary.value).toBe(0);
      });

      it('clears the converted figure on sign-out', async () => {
        authUser.value = { uid: 'u1' };
        usPage();
        const engine = await useLocationEngine();
        await mount();
        expect(engine.savedSalaryRate.value).not.toBeNull();
        authUser.value = null;
        for (const cb of watchCallbacks) {
          cb(null);
        }
        expect(engine.savedSalary.value).toBe(0);
        expect(engine.savedSalaryRate.value).toBeNull();
      });

      it('gives the US block on a US page and leaves the UK one empty', async () => {
        usPage();
        resolveEngine({ economics: { country: 'USA', stateCode: 'US-CA' } });
        const engine = await useLocationEngine();
        expect(engine.usEconomics.value).toEqual({ country: 'USA', stateCode: 'US-CA' });
        expect(engine.economics.value).toBeNull();
      });
    });

    it('stays off for someone living in the US (openspec us-accounts-profile)', async () => {
      authUser.value = { uid: 'u1' };
      loadMoneyAndPlace.mockResolvedValueOnce({ status: 'coming_soon', place: {} });
      const engine = await useLocationEngine();
      await mount();
      expect(engine.savedProfileState.value).toBe('off');
      expect(engine.userSalary.value).toBe(0);
    });

    it('tries another figure for the visit and goes back to the saved one', async () => {
      authUser.value = { uid: 'u1' };
      const engine = await useLocationEngine();
      engine.tryAnotherFigure(70000);
      expect(engine.overrideSalary.value).toBeNull(); // nothing to override before it loads
      await mount();
      engine.tryAnotherFigure(70000);
      expect(engine.overrideSalary.value).toBe(70000);
      expect(engine.userSalary.value).toBe(70000);
      engine.tryAnotherFigure(-5);
      expect(engine.userSalary.value).toBe(70000);
      engine.useSavedSalary();
      expect(engine.overrideSalary.value).toBeNull();
      expect(engine.userSalary.value).toBe(58000);
    });

    it('goes back to the signed-out page on sign-out, and loads again on sign-in', async () => {
      authUser.value = { uid: 'u1' };
      mockRoute.query = { compare: '40000' };
      const engine = await useLocationEngine();
      await mount();
      engine.tryAnotherFigure(70000);
      // the same user: nothing to do
      watchCallbacks.forEach((cb) => cb('u1'));
      expect(engine.userSalary.value).toBe(70000);

      authUser.value = null;
      watchCallbacks.forEach((cb) => cb(null));
      expect(engine.savedProfileState.value).toBe('off');
      expect(engine.savedProfile.value).toBeNull();
      expect(engine.overrideSalary.value).toBeNull();
      expect(engine.userSalary.value).toBe(40000);

      authUser.value = { uid: 'u2' };
      watchCallbacks.forEach((cb) => cb('u2'));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(engine.savedProfileState.value).toBe('ready');
      expect(engine.userSalary.value).toBe(58000);
    });

    it('makes one profile call when sign-in arrives during a cold load', async () => {
      const engine = await useLocationEngine();
      // Firebase fills the user in while the first load waits, and the watcher sees it
      authReady.mockImplementationOnce(async () => {
        authUser.value = { uid: 'u1' };
        watchCallbacks.forEach((cb) => cb('u1'));
      });
      await mount();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(loadMoneyAndPlace).toHaveBeenCalledTimes(1);
      expect(engine.savedProfileState.value).toBe('ready');
    });

    it('drops an answer for someone who signed out or failed while it was coming', async () => {
      authUser.value = { uid: 'u1' };
      let answer: (value: unknown) => void = () => undefined;
      loadMoneyAndPlace.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
      const engine = await useLocationEngine();
      mountedCallbacks.forEach((cb) => cb());
      await vi.waitFor(() => expect(loadMoneyAndPlace).toHaveBeenCalled());
      authUser.value = null;
      watchCallbacks.forEach((cb) => cb(null));
      answer(SAVED);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(engine.savedProfileState.value).toBe('off');
      expect(engine.savedProfile.value).toBeNull();

      // a failure that arrives after a newer load leaves that load alone
      mountedCallbacks.length = 0;
      authUser.value = { uid: 'u1' };
      let fail: (error: unknown) => void = () => undefined;
      loadMoneyAndPlace.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
      const second = await useLocationEngine();
      mountedCallbacks.forEach((cb) => cb());
      await vi.waitFor(() => expect(loadMoneyAndPlace).toHaveBeenCalledTimes(2));
      watchCallbacks.forEach((cb) => cb('u2'));
      authUser.value = { uid: 'u2' };
      await new Promise((resolve) => setTimeout(resolve, 0));
      fail(new Error('late'));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(second.savedProfileState.value).toBe('ready');
    });

    it('ignores sign-in changes before the page has mounted', async () => {
      authUser.value = { uid: 'u1' };
      await useLocationEngine();
      watchCallbacks.forEach((cb) => cb('u1'));
      expect(loadMoneyAndPlace).not.toHaveBeenCalled();
    });

    it('resets nothing when there is no saved profile', async () => {
      mockRoute.query = { compare: '40000' };
      const engine = await useLocationEngine();
      engine.useSavedSalary();
      expect(engine.userSalary.value).toBe(40000);
    });
  });
});
