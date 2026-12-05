import type { ComputedRef, Ref } from 'vue';
import { sanitizeMarketData } from '~~/shared/utils/sanitize';
import { liveSearchTitle } from '~~/shared/utils/liveSearchTitle';
import type {
  JobCategoryEntry,
  JobListing,
  JobSearchResponse,
  MarketDataProvider,
  SalaryDistributionResponse
} from '~~/shared/utils/market-data';

export type HistogramData = Record<number, number>;

// Re-export so consumers don't need two import paths
export type {
  JobCategoryEntry,
  JobListing,
  JobSearchResponse,
  MarketDataProvider,
  SalaryDistributionResponse
} from '~~/shared/utils/market-data';

/**
 * useJobs Composable
 *
 * Fetches market data (jobs, salaries, categories) from our Nuxt API endpoints.
 * Note: Our backend acts as an API gateway: Reed serves UK searches and Jooble US
 * ones, and the response says which. The client never calls a provider directly.
 */
export type UseJobsReturn = {
  distributionData: Ref<SalaryDistributionResponse | null>;
  jobsData: Ref<JobSearchResponse | null>;
  categories: Ref<JobCategoryEntry[]>;
  /** Tier 2 (similar roles) listings, deduplicated against `jobsData.value.results`. */
  similarJobsData: ComputedRef<JobListing[]>;
  hasJobsData: ComputedRef<boolean>;
  hasSimilarJobsData: ComputedRef<boolean>;
  hasDistributionData: ComputedRef<boolean>;
  loading: ComputedRef<boolean>;
  meanSalary: ComputedRef<number>;
  jobsCount: ComputedRef<number>;
  histogramBuckets: ComputedRef<HistogramBucket[]>;
  histogramRange: ComputedRef<number>;
  histogramMaxCount: ComputedRef<number>;
  histogramTotalCount: ComputedRef<number>;
  cachedGovIdCode: Ref<string | undefined>;
  dataProvider: ComputedRef<MarketDataProvider>;
  fetchJobs: (
    title: string,
    location: string,
    country: string,
    jobType?: string,
    contractType?: string,
    devProviderOverride?: string,
    category?: string,
    resultsPerPage?: number
  ) => Promise<void>;
  fetchCategories: (country: string) => Promise<void>;
  isUnderpaid: (salary: number) => boolean;
};

export const useJobs = (): UseJobsReturn => {
  const distributionData = useState<SalaryDistributionResponse | null>(
    'market_data_distribution',
    () => null
  );
  const jobsData = useState<JobSearchResponse | null>('market_data_jobs', () => null);
  // the server render's own calls need the site-request header (useSiteFetchHeaders)
  const siteHeaders = useSiteFetchHeaders();
  const categories = useState<JobCategoryEntry[]>('market_data_categories', () => []);
  const activeRequests = useState<number>('market_data_loading_count', () => 0);
  const loading = computed(() => activeRequests.value > 0);
  const cachedGovIdCode = useState<string | undefined>(
    'market_data_cached_gov_id',
    () => undefined
  );
  // The provider a response from the last searched country would carry, for
  // when the response itself doesn't say (or there's no response yet).
  const defaultProvider = useState<MarketDataProvider>(
    'market_data_default_provider',
    () => 'reed'
  );

  // On the salary page distributionData is the benchmark engine's live tier, which can be widened
  // to a region's or the national listings when the town has too few (reed-percentiles-and-geo-
  // cascade, design D4). Its mean and count then describe the histogram the page shows and scores
  // with, so they win over the town's own listings. The jobs page clears it, so it uses jobsData.
  const meanSalary = computed<number>(
    () => distributionData.value?.mean ?? jobsData.value?.mean ?? 0
  );
  const jobsCount = computed<number>(
    () => distributionData.value?.count ?? jobsData.value?.count ?? 0
  );
  const histogramData = computed<HistogramData>(() => distributionData.value?.histogram || {});

  const histogramBuckets = computed<HistogramBucket[]>(() =>
    Object.entries(histogramData.value)
      .map(([value, count]) => ({
        value: Number(value),
        count: Number(count)
      }))
      .sort((a, b) => a.value - b.value)
  );

  const histogramRange = computed<number>(() => {
    const buckets = histogramBuckets.value;
    if (!buckets || buckets.length === 0) {
      return 0;
    }
    const min = buckets[0]?.value || 0;
    const max = buckets[buckets.length - 1]?.value || 0;
    return max - min;
  });

  const histogramMaxCount = computed(() => {
    return Math.max(...histogramBuckets.value.map((b) => b.count), 1);
  });

  const histogramTotalCount = computed(() => {
    return histogramBuckets.value.reduce((sum, b) => sum + b.count, 0);
  });

  const hasDistributionData = computed<boolean>(
    () => histogramBuckets.value.length > 0 && histogramTotalCount.value > 0
  );
  const hasJobsData = computed<boolean>(
    () => (!!jobsData.value || !!distributionData.value) && jobsCount.value > 0
  );
  const similarJobsData = computed<JobListing[]>(() => jobsData.value?.similarResults || []);
  const hasSimilarJobsData = computed<boolean>(() => similarJobsData.value.length > 0);

  const fetchJobs = async (
    title: string,
    location: string,
    country: string,
    jobType: string = 'full-time',
    contractType: string = 'permanent',
    devProviderOverride?: string,
    category?: string,
    resultsPerPage?: number
  ): Promise<void> => {
    activeRequests.value++;
    cachedGovIdCode.value = undefined;
    defaultProvider.value = ['usa', 'us'].includes(country.toLowerCase()) ? 'jooble' : 'reed';

    // Wipe the underlying distribution state so computed properties reset
    distributionData.value = null;

    // the server cleans it the same way (parseLiveSearch); cleaned here too so the request is tidy
    const cleanTitle = liveSearchTitle(title);

    try {
      const rawData = await $fetch<
        JobSearchResponse & { gov_id_code?: string; is_admin_verified?: boolean }
      >('/api/market-data/jobs', {
        headers: siteHeaders,
        params: {
          title: cleanTitle,
          location,
          country,
          jobType,
          contractType,
          devProvider: devProviderOverride === 'auto' ? undefined : devProviderOverride,
          category,
          resultsPerPage
        }
      });

      // ONLY use the cached ID if an admin has explicitly verified it
      if (rawData.gov_id_code && rawData.is_admin_verified) {
        cachedGovIdCode.value = String(rawData.gov_id_code).trim();
      }

      jobsData.value = sanitizeMarketData({
        mean: rawData.mean,
        count: rawData.count,
        results: rawData.results,
        similarResults: rawData.similarResults,
        provider: rawData.provider || defaultProvider.value
      });
    } catch {
      jobsData.value = null;
    } finally {
      activeRequests.value = Math.max(0, activeRequests.value - 1);
    }
  };

  const fetchCategories = async (country: string): Promise<void> => {
    const countryCode = country.toLowerCase() === 'usa' ? 'us' : 'gb';

    try {
      const response = await $fetch<{ results?: JobCategoryEntry[] }>(
        '/api/market-data/categories',
        { params: { country: countryCode } }
      );

      const sanitized = sanitizeMarketData(response);
      categories.value = sanitized.results || [];
    } catch {
      categories.value = [];
    }
  };

  const isUnderpaid = (salary: number): boolean => {
    if (!hasJobsData.value) {
      return false;
    }
    return salary < meanSalary.value;
  };

  const dataProvider = computed<MarketDataProvider>(
    () => jobsData.value?.provider || distributionData.value?.provider || defaultProvider.value
  );

  return {
    distributionData,
    jobsData,
    categories,
    similarJobsData,
    hasJobsData,
    hasSimilarJobsData,
    hasDistributionData,
    loading,
    meanSalary,
    jobsCount,
    histogramBuckets,
    histogramRange,
    histogramMaxCount,
    histogramTotalCount,
    cachedGovIdCode,
    dataProvider,
    fetchJobs,
    fetchCategories,
    isUnderpaid
  };
};
