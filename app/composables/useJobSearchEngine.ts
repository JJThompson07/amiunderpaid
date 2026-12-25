import type { ComputedRef, Ref } from 'vue';
import type { JobListing } from '~~/shared/utils/market-data';

/** Number of listings requested per tier from the API for the dedicated /jobs experience. */
const JOBS_RESULTS_PER_PAGE = 100;

export type JobSortMode = 'relevance' | 'salary_max' | 'salary_min';

export type UseJobSearchEngineReturn = {
  pending: Ref<boolean>;
  loading: ReturnType<typeof useJobs>['loading'];
  displayTitle: ComputedRef<string>;
  country: ComputedRef<string>;
  location: ComputedRef<string>;
  searchTitle: Ref<string>;
  jobType: Ref<string>;
  contractType: Ref<string>;
  category: Ref<string | undefined>;
  sortMode: Ref<JobSortMode>;
  /** The listings in the order the search returned them (the signed-in view sorts its own). */
  exactListings: ComputedRef<JobListing[]>;
  similarListings: ComputedRef<JobListing[]>;
  /** The search's SOC code, when the jobs response carried one. */
  govIdCode: ReturnType<typeof useJobs>['cachedGovIdCode'];
  sortedExactListings: ComputedRef<JobListing[]>;
  sortedSimilarListings: ComputedRef<JobListing[]>;
  hasJobsData: ReturnType<typeof useJobs>['hasJobsData'];
  hasSimilarJobsData: ReturnType<typeof useJobs>['hasSimilarJobsData'];
  jobsCount: ComputedRef<number>;
  meanSalary: ReturnType<typeof useJobs>['meanSalary'];
  dataProvider: ReturnType<typeof useJobs>['dataProvider'];
};

const unslugify = (slug: string): string => {
  if (!slug) {
    return '';
  }
  return slug
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
};

const hasSalaryData = (job: JobListing): boolean =>
  Boolean(job.salary_min) || Boolean(job.salary_max);

const salaryComparators: Record<
  Exclude<JobSortMode, 'relevance'>,
  (a: JobListing, b: JobListing) => number
> = {
  salary_max: (a, b) => (b.salary_max || b.salary_min || 0) - (a.salary_max || a.salary_min || 0),
  salary_min: (a, b) => (a.salary_min || a.salary_max || 0) - (b.salary_min || b.salary_max || 0)
};

/**
 * Sorts a tier's listings by the active sort mode. `'relevance'` keeps the
 * server's ranked order. Listings without salary data always sort to the
 * bottom regardless of direction -- otherwise an ascending ('salary_min')
 * sort would put them first, since a missing salary defaults to 0 -- see
 * design.md's Risks/Trade-offs table.
 */
const sortListings = (jobs: JobListing[], mode: JobSortMode): JobListing[] => {
  if (mode === 'relevance') {
    return jobs;
  }

  const comparator = salaryComparators[mode];
  return [...jobs].sort((a, b) => {
    const aHasSalary = hasSalaryData(a);
    const bHasSalary = hasSalaryData(b);
    if (aHasSalary !== bHasSalary) {
      return aHasSalary ? -1 : 1;
    }
    return comparator(a, b);
  });
};

/**
 * Encapsulates `/jobs` page logic: route param parsing, fetching the
 * dual-tier listing set, and multi-criteria sorting. Mirrors
 * useLocationEngine.ts's route/fetch patterns but stripped of
 * salary-comparison-specific logic (no MCA scoring, no government-data
 * resolution) -- see openspec/changes/live-job-search-and-tier-split
 * design.md Decision 4.
 */
export const useJobSearchEngine = async (): Promise<UseJobSearchEngineReturn> => {
  const route = useRoute();
  const jobs = useJobs();
  const devProviderOverride = useDevProviderOverride();

  const jobType = ref<string>((route.query.schedule as string) || 'full-time');
  const contractType = ref<string>((route.query.contract as string) || 'permanent');
  const category = ref<string | undefined>((route.query.category as string) || undefined);
  const sortMode = ref<JobSortMode>((route.query.sort as JobSortMode) || 'relevance');

  const displayTitle = computed<string>(() => unslugify((route.params.title as string) || ''));
  const country = computed<string>(() => (route.params.country as string)?.toUpperCase() || 'UK');
  const location = computed<string>(() =>
    route.params.location ? unslugify(route.params.location as string) : ''
  );
  const searchTitle = ref<string>((route.query.q as string) || displayTitle.value);

  const asyncDataKey = computed<string>(
    () =>
      `jobs-${country.value}-${location.value}-${searchTitle.value}-${devProviderOverride.value}-${category.value || 'none'}-${jobType.value}-${contractType.value}`
  );

  const { pending } = await useAsyncData(
    asyncDataKey.value,
    async () => {
      await jobs.fetchJobs(
        searchTitle.value,
        location.value,
        country.value,
        jobType.value,
        contractType.value,
        devProviderOverride.value,
        category.value,
        JOBS_RESULTS_PER_PAGE
      );
      return true;
    },
    { watch: [asyncDataKey], dedupe: 'defer', server: true }
  );

  const exactListings = computed<JobListing[]>(() => jobs.jobsData.value?.results || []);
  const similarListings = computed<JobListing[]>(() => jobs.similarJobsData.value || []);
  const sortedExactListings = computed<JobListing[]>(() =>
    sortListings(exactListings.value, sortMode.value)
  );
  const sortedSimilarListings = computed<JobListing[]>(() =>
    sortListings(similarListings.value, sortMode.value)
  );

  const jobsCount = computed<number>(
    () => sortedExactListings.value.length + sortedSimilarListings.value.length
  );

  watch(sortMode, (newMode) => {
    navigateTo({ query: { ...route.query, sort: newMode } }, { replace: true });
  });

  return {
    pending,
    loading: jobs.loading,
    displayTitle,
    country,
    location,
    searchTitle,
    jobType,
    contractType,
    category,
    sortMode,
    exactListings,
    similarListings,
    govIdCode: jobs.cachedGovIdCode,
    sortedExactListings,
    sortedSimilarListings,
    hasJobsData: jobs.hasJobsData,
    hasSimilarJobsData: jobs.hasSimilarJobsData,
    jobsCount,
    meanSalary: jobs.meanSalary,
    dataProvider: jobs.dataProvider
  };
};
