import type { ComputedRef, Ref } from 'vue';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import { getRawDiffPercentage } from '~/helpers/utility';
import type { MoneyAndPlaceReady } from '~~/shared/utils/moneyAndPlace';
import { convertCurrency, type RateUsed } from '~~/shared/utils/exchangeRate';
import { usAccountsActive } from '~~/shared/utils/usAccounts';
import type { SalaryBenchmark } from '~/composables/useMarketData';
import type { JobListing } from '~~/shared/utils/market-data';
import type { BenchmarkResult, EngineContext } from '~~/shared/utils/types';
import type { McaUiData } from '~~/shared/utils/formatter';
import type { LiveTier, RegionalBasis } from '~~/server/utils/engine/types';
import type { UkEngineEconomics, UsEngineEconomics } from '~~/server/utils/engine/economics';
import type { TaxRegion } from '~~/shared/utils/takeHomePay';
import type { LiveBasis } from '~~/server/utils/liveCascade';
import type { SalaryPercentiles } from '~~/shared/utils/math';
import { resolveIndustryFromSoc } from '~~/shared/utils/socIndustryMap';

// The shape of an ambiguity-modal selection: an Algolia job-title hit resolved
// to a specific government occupation group. `group` mirrors the source hit
// types (GovBenchmarkHit/SalaryBenchmarkHit) where it's optional, since Algolia
// data doesn't always carry it.
export type AmbiguityMatch = {
  id_code?: string;
  soc?: string;
  objectID?: string;
  title: string;
  group?: string;
};

/** `off`: signed out, switched off, or nothing saved; the page works from `?compare`. */
export type SavedProfileState = 'off' | 'loading' | 'ready';

export type UseLocationEngineReturn = {
  /**
   * The signed-in user's saved salary, take-home settings, places and their own rent and house
   * price (9a's reading), applied after hydration (openspec jobs-and-salary-pages). Null otherwise.
   */
  savedProfile: Ref<MoneyAndPlaceReady | null>;
  savedProfileState: Ref<SavedProfileState>;
  /**
   * The saved salary in the page's currency (openspec us-take-home-living): their confirmed gross
   * on a page for the country they live in; otherwise what they're paid when that's in the page's
   * currency, or their gross converted at today's ECB-derived rate (`savedSalaryRate`).
   */
  savedSalary: Ref<number>;
  /** The rate the saved salary was converted at; null when it wasn't. */
  savedSalaryRate: Ref<RateUsed | null>;
  /** A figure typed with "Try another figure": this visit only, never saved or put in the URL. */
  overrideSalary: Ref<number | null>;
  tryAnotherFigure: (salary: number) => void;
  useSavedSalary: () => void;
  pending: Ref<boolean>;
  marketLoading: ReturnType<typeof useJobs>['loading'];
  resolving: ReturnType<typeof useMarketData>['resolving'];
  showUserSelection: Ref<boolean>;
  userSalary: Ref<number>;
  displayTitle: ComputedRef<string>;
  country: ComputedRef<string>;
  location: ComputedRef<string>;
  searchTitle: Ref<string>;
  jobType: Ref<string>;
  contractType: Ref<string>;
  currencySymbol: ComputedRef<string>;
  matchedTitle: ReturnType<typeof useMarketData>['matchedTitle'];
  /** The resolved SOC (UK) or OCC (USA) code; carried into account onboarding from "Now what?". */
  matchedIdCode: ReturnType<typeof useMarketData>['matchedIdCode'];
  /** True when no role matched and the page fell back to the generic "Professional" figures. */
  isGenericFallback: ReturnType<typeof useMarketData>['isGenericFallback'];
  matchedLocation: ComputedRef<string>;
  marketDataYear: Ref<number>;
  industry: ComputedRef<string | undefined>;
  hasGovernmentData: ComputedRef<boolean>;
  hasJobsData: ReturnType<typeof useJobs>['hasJobsData'];
  mcaScore: ComputedRef<McaUiData | null>;
  diffPercent: ComputedRef<number>;
  isUnderpaid: ComputedRef<boolean>;
  marketAverage: ComputedRef<number>;
  marketLow: ComputedRef<number>;
  marketHigh: ComputedRef<number>;
  regionalData: ComputedRef<SalaryBenchmark | null>;
  /** UK only: how the regional occupation figure was derived; null for the USA or no data. */
  regionalBasis: ComputedRef<RegionalBasis | null>;
  /** The live tier's p10–p90, or null when it has fewer than 5 salaries or there's no live tier. */
  livePercentiles: ComputedRef<SalaryPercentiles | null>;
  /** How many salaries the live tier comes from; null when unknown or no live tier. */
  liveSampleSize: ComputedRef<number | null>;
  /** Which search the live tier comes from (UK can widen to its region or nationally). */
  liveBasis: ComputedRef<LiveBasis | null>;
  /** True when the live tier is older cached data served because the Reed budget was low. */
  liveStale: ComputedRef<boolean>;
  /**
   * UK with a recognised location: area living costs at the role's typical pay (openspec
   * amiunderpaid-seo-funnel). Path-only, so safe in the cached HTML; null otherwise.
   */
  economics: ComputedRef<UkEngineEconomics | null>;
  /**
   * A US state page's living costs (openspec us-take-home-living), path-only like `economics`;
   * null until US figures are stored for the state.
   */
  usEconomics: ComputedRef<UsEngineEconomics | null>;
  /** The tax region the location implies (Scotland or the rest of the UK). */
  taxRegion: ComputedRef<TaxRegion>;
  jobListings: ComputedRef<JobListing[]>;
  isAdminVerified: ComputedRef<boolean>;
  histogramBuckets: ReturnType<typeof useJobs>['histogramBuckets'];
  histogramRange: ReturnType<typeof useJobs>['histogramRange'];
  histogramMaxCount: ReturnType<typeof useJobs>['histogramMaxCount'];
  histogramTotalCount: ReturnType<typeof useJobs>['histogramTotalCount'];
  meanSalary: ReturnType<typeof useJobs>['meanSalary'];
  jobsCount: ReturnType<typeof useJobs>['jobsCount'];
  dataProvider: ReturnType<typeof useJobs>['dataProvider'];
  handleAmbiguitySelect: (match: AmbiguityMatch) => Promise<void>;
  isUnderpaidMarket: ReturnType<typeof useJobs>['isUnderpaid'];
};

export const useLocationEngine = async (): Promise<UseLocationEngineReturn> => {
  const route = useRoute();
  const { t } = useI18n();
  const { trackAmbiguousSearch } = useAnalytics();

  // 1. Core Route State
  const govId = ref<string | undefined>(route.query.gov_id as string | undefined);
  const jobType = ref<string>((route.query.schedule as string) || 'full-time');
  const contractType = ref<string>((route.query.contract as string) || 'permanent');
  const category = ref<string | undefined>((route.query.category as string) || undefined);
  const searchConfirmed = ref<boolean>(
    (import.meta.client ? history.state?.confirmed : false) || !!govId.value
  );
  const showUserSelection = ref<boolean>(false);
  const userSelected = ref<boolean>(false);

  // 2. Formatting Helpers
  const unslugify = (slug: string): string => {
    if (!slug) {
      return '';
    }
    return slug
      .split('-')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  };

  const displayTitle = computed<string>(() =>
    unslugify((route.params.title as string) || 'Professional')
  );
  const country = computed<string>(() => (route.params.country as string)?.toUpperCase() || 'UK');
  const location = computed<string>(() =>
    route.params.location ? unslugify(route.params.location as string) : ''
  );
  // ?compare is visitor input: Infinity, a negative or a non-number would reach every salary card
  const compare = Number(route.query.compare);
  const userSalary = ref<number>(Number.isFinite(compare) && compare > 0 ? compare : 0);
  const searchTitle = ref<string>((route.query.q as string) || displayTitle.value);

  // The saved profile (openspec jobs-and-salary-pages, design 5). Loaded after mount only: the
  // page is ISR-cached, so nothing personal may reach the server render (CODE_STANDARDS §2).
  const savedProfile = ref<MoneyAndPlaceReady | null>(null);
  const savedProfileState = ref<SavedProfileState>('off');
  const savedSalary = ref(0);
  const savedSalaryRate = ref<RateUsed | null>(null);
  const { loadProfile, profile: accountProfile } = useConsumerAccount();
  const { loadRate } = useExchangeRate();
  const overrideSalary = ref<number | null>(null);
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  const { loadMoneyAndPlace } = useMoneyAndPlace();
  // registered before the first await below: after it, Vue no longer knows the component
  let mounted = false;
  // whose saved profile is applied, so a sign-out or another account (in any tab) is noticed
  let loadedUid: string | null = null;
  onMounted(() => {
    mounted = true;
    void loadSavedProfile();
  });
  watch(
    () => user.value?.uid ?? null,
    (uid) => {
      if (!mounted) {
        return;
      }
      if (!uid) {
        // signed out, even mid-load: nothing of theirs stays, placeholder included
        if (savedProfileState.value !== 'off') {
          clearSavedProfile();
        }
        return;
      }
      if (uid !== loadedUid) {
        void loadSavedProfile();
      }
    }
  );
  const currencySymbol = computed<string>(() => (country.value === 'USA' ? '$' : '£'));

  // 3. Import Data Composables
  const market = useJobs();
  const marketData = useMarketData();

  const devProviderOverride = useDevProviderOverride();
  // the server render's own calls need the site-request header (useSiteFetchHeaders)
  const siteHeaders = useSiteFetchHeaders();

  // 4. The Orchestrator
  const asyncDataKey = computed<string>(
    () =>
      `salary-${country.value}-${location.value}-${searchTitle.value}-${devProviderOverride.value}-${category.value || 'none'}`
  );

  const {
    data: pageData,
    pending,
    refresh
  } = await useAsyncData(
    asyncDataKey.value,
    async () => {
      // Listings are display-only and stay a separate call; they also carry an admin-verified
      // title→code match, which the engine then uses
      await market.fetchJobs(
        searchTitle.value,
        location.value,
        country.value,
        jobType.value,
        contractType.value,
        devProviderOverride.value,
        category.value
      );

      marketData.resolving.value = true;
      try {
        // One call for resolution, baselines and the live histogram (openspec
        // server-side-mca-engine): the browser no longer queries the search index for them
        const engine = await $fetch('/api/engine/benchmark', {
          headers: siteHeaders,
          params: {
            title: searchTitle.value,
            soc: govId.value || market.cachedGovIdCode.value || undefined,
            country: country.value,
            location: location.value || undefined,
            schedule: jobType.value,
            contract: contractType.value,
            category: category.value,
            devProvider:
              devProviderOverride.value === 'auto' ? undefined : devProviderOverride.value
          }
        });

        market.distributionData.value = engine.live
          ? sanitizeMarketData({
              histogram: engine.live.histogram,
              mean: engine.live.mean ?? undefined,
              count: engine.live.count,
              provider: engine.live.provider
            })
          : null;

        const { resolution } = engine;
        marketData.matchedIdCode.value = resolution.soc ?? undefined;
        marketData.matchedTitle.value = engine.baselines.officialTitle || resolution.title;
        marketData.isGenericFallback.value = resolution.method === 'generic';
        // the matched group first, then the other groups the title also matched
        marketData.ambiguousMatches.value = resolution.alternatives.length
          ? [
              {
                title: resolution.title,
                soc: resolution.soc ?? undefined,
                group: resolution.title
              },
              ...resolution.alternatives.map((alt) => ({
                title: alt.title,
                soc: alt.soc,
                group: alt.group ?? undefined
              }))
            ]
          : [];

        const live: LiveTier | null = engine.live;
        return {
          baselines: engine.baselines,
          basis: engine.basis ?? null,
          economics: engine.economics ?? null,
          live: live
            ? {
                percentiles: live.percentiles ?? null,
                sampleSize: live.sampleSize ?? null,
                basis: live.basis ?? 'exact',
                stale: live.stale === true
              }
            : null
        };
      } catch {
        market.distributionData.value = null;
        marketData.matchedIdCode.value = undefined;
        marketData.matchedTitle.value = '';
        marketData.isGenericFallback.value = false;
        marketData.ambiguousMatches.value = [];
        return { baselines: null, basis: null, economics: null, live: null };
      } finally {
        marketData.resolving.value = false;
      }
    },
    { watch: [asyncDataKey], dedupe: 'defer', server: true }
  );

  // 5. The Bridge Computeds
  const baselines = computed(() => pageData.value?.baselines ?? null);
  const regionalBasis = computed<RegionalBasis | null>(() => pageData.value?.basis ?? null);
  const livePercentiles = computed(() => pageData.value?.live?.percentiles ?? null);
  const liveSampleSize = computed(() => pageData.value?.live?.sampleSize ?? null);
  const liveBasis = computed(() => pageData.value?.live?.basis ?? null);
  const liveStale = computed(() => pageData.value?.live?.stale ?? false);
  const economics = computed<UkEngineEconomics | null>(() => {
    const block = pageData.value?.economics;
    return block?.country === 'UK' ? block : null;
  });
  const usEconomics = computed<UsEngineEconomics | null>(() => {
    const block = pageData.value?.economics;
    return block?.country === 'USA' ? block : null;
  });
  const taxRegion = computed<TaxRegion>(() => economics.value?.taxRegion ?? 'rUK');
  const marketAverage = computed<number>(
    () => baselines.value?.microNational?.mean || baselines.value?.microNational?.p50 || 0
  );
  const marketLow = computed<number>(() => baselines.value?.microNational?.p25 || 0);
  const marketHigh = computed<number>(() => baselines.value?.microNational?.p75 || 0);
  const marketDataYear = ref<number>(new Date().getFullYear());
  const matchedLocation = computed<string>(() =>
    baselines.value?.microRegional ? location.value : 'National'
  );

  const regionalData = computed<SalaryBenchmark | null>(() => {
    const data = baselines.value?.microRegional;
    if (!data) {
      return null;
    }
    return {
      title: marketData.matchedTitle.value || displayTitle.value,
      location: location.value,
      salary: data.p50,
      avg_salary: data.mean,
      salary_10_pt: data.p10 || 0,
      salary_25_pt: data.p25 || 0,
      salary_75_pt: data.p75 || 0,
      salary_90_pt: data.p90 || 0
    };
  });

  const hasGovernmentData = computed<boolean>(() => {
    if (marketAverage.value === 0) {
      return false;
    }
    if (marketData.isGenericFallback.value && displayTitle.value.toLowerCase() !== 'professional') {
      return false;
    }
    return true;
  });

  const isUnderpaid = computed<boolean>(
    () => userSalary.value > 0 && userSalary.value < marketAverage.value && diffPercent.value < -2.5
  );
  const diffPercent = computed<number>(() =>
    userSalary.value === 0 || marketAverage.value === 0
      ? 0
      : getRawDiffPercentage(userSalary.value, marketAverage.value)
  );
  const jobListings = computed(() =>
    (market.jobsData.value?.results || []).sort(
      (a: JobListing, b: JobListing) => b.salary_max - a.salary_max
    )
  );
  const isAdminVerified = computed<boolean>(() =>
    Boolean(userSelected.value || govId.value || !!market.cachedGovIdCode.value)
  );
  // The matched occupation's main industry (industry taxonomy, design D4)
  const industry = computed<string | undefined>(
    () => resolveIndustryFromSoc(country.value, marketData.matchedIdCode.value)?.label
  );

  // Scored client-side so the salary slider re-scores without a refetch (design D6), from the
  // same context builder the server engine uses
  const mcaScore = computed(() => {
    if (!baselines.value) {
      return null;
    }
    const context = buildEngineContext(userSalary.value, baselines.value, {
      buckets: market.histogramBuckets.value,
      // the priced listings, as the server engine scores them (audit C8b): the weight tier and live
      // confidence follow listings with a salary, not every listing found
      count: liveSampleSize.value ?? market.histogramTotalCount.value,
      mean: market.meanSalary.value || 0
    });
    if (!context) {
      return null;
    }

    const scorers: Record<string, (ctx: EngineContext) => BenchmarkResult> = {
      UK: calculateUKBenchmarkScore,
      USA: calculateUSABenchmarkScore
    };

    const scorer = scorers[country.value] || calculateUKBenchmarkScore;
    const rawResult = scorer(context);

    return formatMcaScoreForUi(
      rawResult,
      marketData.matchedTitle.value || searchTitle.value,
      location.value,
      t
    );
  });

  // 6. Shared Methods
  const handleAmbiguitySelect = async (match: AmbiguityMatch): Promise<void> => {
    const exactId = match.id_code || match.soc || match.objectID;
    govId.value = exactId;
    trackAmbiguousSearch(match.title, match.group || '');

    try {
      await $fetch('/api/market-data/update-match', {
        method: 'POST',
        body: {
          title: searchTitle.value,
          location: location.value,
          country: country.value === 'USA' ? 'USA' : 'UK',
          gov_id_code: exactId,
          gov_title: match.title,
          is_automatic: false,
          job_type: jobType.value,
          contract_type: contractType.value
        }
      });
    } catch {
      /* Silent fail */
    }

    showUserSelection.value = false;
    userSelected.value = true;
    searchConfirmed.value = true;

    await refresh();
  };

  // 7. Shared Watchers
  watch(marketData.resolving, (newLoading) => {
    if (newLoading === false) {
      if (
        import.meta.client &&
        hasGovernmentData.value &&
        !marketData.isGenericFallback.value &&
        marketData.matchedIdCode.value &&
        !govId.value
      ) {
        $fetch('/api/market-data/update-match', {
          method: 'POST',
          body: {
            title: searchTitle.value,
            location: location.value,
            country: country.value === 'USA' ? 'us' : 'uk',
            gov_id_code: marketData.matchedIdCode.value,
            gov_title: marketData.matchedTitle.value,
            is_automatic: true,
            job_type: jobType.value,
            contract_type: contractType.value
          }
        }).catch(() => undefined);
      }

      if (
        location.value &&
        hasGovernmentData.value &&
        matchedLocation.value.toLowerCase() !== location.value.toLowerCase()
      ) {
        if (matchedLocation.value.toLowerCase() === country.value.toLowerCase()) {
          navigateTo(
            {
              path: `/salary/${route.params.title}/${route.params.country}`,
              query: route.query,
              state: { ...history.state }
            },
            { replace: true }
          );
        }
      }
    }
  });

  // Each load has a number; only the newest one applies. On a cold load sign-in arrives while
  // the first load waits for it, the watcher starts a second, and the first stops before it fetches:
  // one call. A sign-out or switch of account mid-fetch also drops the older answer.
  let profileLoad = 0;
  const loadSavedProfile = async (): Promise<void> => {
    const config = useRuntimeConfig().public;
    // US pages once US accounts are on (openspec us-take-home-living)
    const pageOn = country.value === 'UK' || (country.value === 'USA' && usAccountsActive(config));
    if (config.consumerAccountsEnabled !== true || !pageOn) {
      return;
    }
    const load = ++profileLoad;
    try {
      await auth?.authStateReady();
      const uid = user.value?.uid ?? null;
      // signed out: stay off, so no placeholder flashes above the figures and goes again
      if (load !== profileLoad || !uid) {
        return;
      }
      savedProfileState.value = 'loading';
      const data = await loadMoneyAndPlace();
      if (load !== profileLoad || user.value?.uid !== uid) {
        return;
      }
      const inPageCurrency = data.status === 'ready' ? await salaryForPage(data) : null;
      if (load !== profileLoad || user.value?.uid !== uid) {
        return;
      }
      if (data.status !== 'ready' || !inPageCurrency) {
        savedProfileState.value = 'off';
        return;
      }
      // one update: the state first, so the URL watcher below sees it and leaves ?compare alone
      loadedUid = uid;
      savedProfile.value = data;
      savedSalary.value = inPageCurrency.salary;
      savedSalaryRate.value = inPageCurrency.rate;
      savedProfileState.value = 'ready';
      userSalary.value = overrideSalary.value ?? inPageCurrency.salary;
    } catch {
      // the page carries on as it does signed out
      if (load === profileLoad) {
        savedProfileState.value = 'off';
      }
    }
  };
  // The saved salary in the page's currency (10a's rules): the confirmed gross where they live;
  // on the other country's page, what they're paid when that's in its currency, else the gross
  // converted at today's rate. Null when it can't be had (no rate): the bar stays off then.
  const salaryForPage = async (
    data: MoneyAndPlaceReady
  ): Promise<{ salary: number; rate: RateUsed | null } | null> => {
    const pageCurrency = country.value === 'USA' ? 'USD' : 'GBP';
    if (data.currency === pageCurrency) {
      return { salary: data.salary, rate: null };
    }
    const account = accountProfile.value ?? (await loadProfile().catch(() => null));
    if (account?.payCurrency === pageCurrency && account.paidSalary && account.paidSalary > 0) {
      return { salary: account.paidSalary, rate: null };
    }
    const rate = await loadRate();
    return rate
      ? {
          salary: Math.round(
            convertCurrency(data.salary, data.currency, pageCurrency, rate.usdPerGbp)
          ),
          rate
        }
      : null;
  };

  // signed out while the page is open: back to what a signed-out visitor sees
  const clearSavedProfile = (): void => {
    // any load still running is for the user who just left
    profileLoad++;
    loadedUid = null;
    savedProfile.value = null;
    savedSalary.value = 0;
    savedSalaryRate.value = null;
    savedProfileState.value = 'off';
    overrideSalary.value = null;
    userSalary.value = Number.isFinite(compare) && compare > 0 ? compare : 0;
  };

  const tryAnotherFigure = (salary: number): void => {
    if (savedProfileState.value !== 'ready' || !Number.isFinite(salary) || salary <= 0) {
      return;
    }
    overrideSalary.value = salary;
    userSalary.value = salary;
  };

  const useSavedSalary = (): void => {
    overrideSalary.value = null;
    if (savedProfile.value) {
      userSalary.value = savedSalary.value;
    }
  };

  watch(userSalary, (newSalary) => {
    // signed in, the salary is theirs (or a figure for this visit): it never goes in the URL
    if (savedProfileState.value !== 'off') {
      return;
    }
    if (newSalary > 0) {
      navigateTo({ query: { ...route.query, compare: newSalary.toString() } }, { replace: true });
    } else {
      const { compare: _, ...rest } = route.query;
      navigateTo({ query: rest }, { replace: true });
    }
  });

  // Return everything the template needs
  return {
    savedProfile,
    savedProfileState,
    savedSalary,
    savedSalaryRate,
    overrideSalary,
    tryAnotherFigure,
    useSavedSalary,
    // State
    pending,
    marketLoading: market.loading,
    resolving: marketData.resolving,
    showUserSelection,
    userSalary,
    // Data
    displayTitle,
    country,
    location,
    searchTitle,
    jobType,
    contractType,
    currencySymbol,
    matchedTitle: marketData.matchedTitle,
    matchedIdCode: marketData.matchedIdCode,
    isGenericFallback: marketData.isGenericFallback,
    matchedLocation,
    marketDataYear,
    industry,
    // Computeds
    hasGovernmentData,
    hasJobsData: market.hasJobsData,
    mcaScore,
    diffPercent,
    isUnderpaid,
    marketAverage,
    marketLow,
    marketHigh,
    regionalData,
    regionalBasis,
    livePercentiles,
    liveSampleSize,
    liveBasis,
    liveStale,
    economics,
    usEconomics,
    taxRegion,
    jobListings,
    isAdminVerified,
    histogramBuckets: market.histogramBuckets,
    histogramRange: market.histogramRange,
    histogramMaxCount: market.histogramMaxCount,
    histogramTotalCount: market.histogramTotalCount,
    meanSalary: market.meanSalary,
    jobsCount: market.jobsCount,
    dataProvider: market.dataProvider,
    // Methods
    handleAmbiguitySelect,
    isUnderpaidMarket: market.isUnderpaid
  };
};
