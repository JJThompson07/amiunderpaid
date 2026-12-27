// The benchmark engine (openspec server-side-mca-engine): resolve the role, then read baselines and
// the live histogram in parallel, then score with the shared scorers. One place assembles the
// scorers' inputs, for the results page and the API alike.
import type { H3Event } from 'h3';
import { buildEngineContext } from '~~/shared/utils/engineContext';
import { calculateUKBenchmarkScore } from '~~/shared/utils/uk';
import { calculateUSABenchmarkScore } from '~~/shared/utils/usa';
import type { BenchmarkResult, EngineContext, HistogramBucket } from '~~/shared/utils/types';
import type { MarketDataProvider } from '~~/shared/utils/market-data';
import type { SalaryPercentiles } from '~~/shared/utils/math';
import { widenLive } from '../liveCascade';
import type { LiveSample } from '../liveCascade';
import { parseLiveSearch } from '../liveSearch';
import { getMacroBaselines, getMicroBaselines } from './baselines';
import { computeEconomics, computeUsEconomics } from './economics';
import { resolveRole } from './resolveRole';
import type {
  Baselines,
  EngineCountry,
  EngineInput,
  EngineOutput,
  LiveTier,
  MicroBaselines
} from './types';

// `/api/market-data/salary`'s response: the histogram plus the mean and count of the listings
// behind it, which the live percentile needs. Older cached docs may lack them (count then comes
// from the histogram and the mean is unknown).
type SalaryResponse = {
  histogram?: Record<number, number>;
  provider?: MarketDataProvider;
  mean?: number;
  count?: number;
  percentiles?: SalaryPercentiles | null;
  sampleSize?: number | null;
  stale?: boolean;
};

const EMPTY_MICRO: MicroBaselines = {
  microNational: null,
  microRegional: null,
  officialTitle: null,
  dataYear: null
};

const SCORERS: Record<EngineCountry, (ctx: EngineContext) => BenchmarkResult> = {
  UK: calculateUKBenchmarkScore,
  USA: calculateUSABenchmarkScore
};

const toBuckets = (histogram: Record<number, number>): HistogramBucket[] =>
  Object.entries(histogram)
    .map(([value, count]) => ({ value: Number(value), count: Number(count) }))
    .sort((a, b) => a.value - b.value);

// In-process call to the existing handler (design D4): keeps its provider routing and caching.
// A failure (the provider is down or out of quota) is reported as no live tier, never as a
// failed benchmark
const fetchLive = async (
  event: H3Event,
  input: EngineInput,
  title: string
): Promise<LiveSample | null> => {
  try {
    const response = await event.$fetch<SalaryResponse>('/api/market-data/salary', {
      query: {
        title,
        location: input.location || undefined,
        country: input.country,
        jobType: input.jobType || undefined,
        contractType: input.contractType || undefined,
        category: input.category || undefined,
        devProvider: input.devProvider || undefined
      }
    });

    const histogram = response?.histogram ?? {};
    return {
      histogram,
      // the region's only live provider, as in useJobs' dataProvider
      provider: response?.provider ?? (input.country === 'USA' ? 'jooble' : 'reed'),
      count: response?.count ?? toBuckets(histogram).reduce((sum, bucket) => sum + bucket.count, 0),
      mean: response?.mean ?? null,
      percentiles: response?.percentiles ?? null,
      sampleSize: response?.sampleSize ?? null,
      stale: response?.stale === true
    };
  } catch (error) {
    // eslint-disable-next-line no-console -- an unavailable live tier is expected sometimes, but worth seeing
    console.warn(
      '[engine] live tier unavailable:',
      error instanceof Error ? error.message : 'unknown error'
    );
    return null;
  }
};

// The UK all-roles medians for a region and nationally, which scale a cached national live sample
const allRolesMedians = async (
  regionKey: string
): Promise<{ regional: number; national: number } | null> => {
  const { macroRegional, macroNational } = await getMacroBaselines('UK', regionKey);
  return macroRegional && macroNational
    ? { regional: macroRegional.p50, national: macroNational.p50 }
    : null;
};

// A thin UK exact-location sample widens to cached regional or national data (design D4). Cache
// reads only, never a provider call. A pinned dev/e2e provider is never widened.
const chooseLive = async (
  exact: LiveSample | null,
  input: EngineInput,
  title: string
): Promise<LiveTier | null> => {
  const live =
    input.country === 'UK' && input.location && !input.devProvider
      ? await widenLive(
          exact,
          parseLiveSearch({
            title,
            location: input.location,
            country: 'gb',
            jobType: input.jobType,
            contractType: input.contractType,
            category: input.category
          }),
          { db: useAdminFirestore(), allRolesMedians }
        )
      : exact && { ...exact, basis: 'exact' as const };
  return live
    ? {
        ...live,
        buckets: toBuckets(live.histogram),
        stale: live.stale === true
      }
    : null;
};

/** The raw score, or null under the same no-data conditions the results page uses. */
export const scoreBenchmark = (
  country: EngineCountry,
  salary: number | null | undefined,
  baselines: Baselines,
  live: LiveTier | null
): BenchmarkResult | null => {
  if (!salary || salary <= 0) {
    return null;
  }
  const buckets = live?.buckets ?? [];
  const context = buildEngineContext(salary, baselines, {
    buckets,
    // the salaries the live percentile is scored from, not every listing: 4 priced ads among 160
    // are a 4-listing sample for the weights and the confidence (audit C8b). `live.count` stays
    // the listing total wherever it's shown
    count: live?.sampleSize ?? buckets.reduce((sum, bucket) => sum + bucket.count, 0),
    mean: live?.mean ?? 0
  });
  return context ? SCORERS[country](context) : null;
};

export const computeBenchmark = async (
  event: H3Event,
  input: EngineInput
): Promise<EngineOutput> => {
  const resolution = await resolveRole(input);
  const liveTitle = input.title?.trim() || resolution.title;

  const [macro, micro, live] = await Promise.all([
    getMacroBaselines(input.country, input.location),
    resolution.soc
      ? getMicroBaselines(input.country, resolution.soc, input.location)
      : Promise.resolve(EMPTY_MICRO),
    input.includeLive === false
      ? Promise.resolve(null)
      : fetchLive(event, input, liveTitle).then((exact) => chooseLive(exact, input, liveTitle))
  ]);

  const baselines: Baselines = {
    macroNational: macro.macroNational,
    macroRegional: macro.macroRegional,
    microNational: micro.microNational,
    microRegional: micro.microRegional,
    officialTitle: micro.officialTitle,
    dataYear: micro.dataYear ?? macro.dataYear
  };

  // with a location only (openspec amiunderpaid-seo-funnel, design D2; US states in
  // us-take-home-living); never reads the salary
  const location = input.location?.trim();
  const economics =
    input.includeEconomics && location
      ? input.country === 'UK'
        ? await computeEconomics(location, resolution.soc, micro)
        : input.country === 'USA'
          ? await computeUsEconomics(location, resolution.soc, micro)
          : null
      : null;

  return {
    resolution,
    baselines,
    // UK only; an unresolved role has no regional occupation figure either
    ...(input.country === 'UK' ? { basis: micro.regionalBasis ?? 'national' } : {}),
    ...(economics ? { economics } : {}),
    live,
    score: scoreBenchmark(input.country, input.salary, baselines, live)
  };
};
