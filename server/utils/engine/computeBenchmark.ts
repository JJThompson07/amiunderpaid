// The benchmark engine (openspec server-side-mca-engine): resolve the role, then read baselines and
// the live histogram in parallel, then score with the shared scorers. One place assembles the
// scorers' inputs, for the results page and the API alike.
import type { H3Event } from 'h3';
import { calculateUKBenchmarkScore } from '~~/shared/utils/uk';
import { calculateUSABenchmarkScore } from '~~/shared/utils/usa';
import type { BenchmarkResult, EngineContext, HistogramBucket } from '~~/shared/utils/types';
import type { MarketDataProvider } from '~~/shared/utils/market-data';
import { getMacroBaselines, getMicroBaselines } from './baselines';
import { resolveRole } from './resolveRole';
import type {
  Baselines,
  EngineCountry,
  EngineInput,
  EngineOutput,
  LiveTier,
  MicroBaselines
} from './types';

// `/api/market-data/salary`'s response. `mean`/`count` arrive with
// remove-adzuna-official-industry-trends; until then the count comes from the histogram and the
// mean is unknown, so a server-side score has no live percentile (the results page still scores
// client-side with the jobs endpoint's mean and count, design D6)
type SalaryResponse = {
  histogram?: Record<number, number>;
  provider?: MarketDataProvider;
  mean?: number;
  count?: number;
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

// In-process call to the existing handler (design D4): keeps its provider fallback and caching.
// A failure (every provider down) is reported as no live tier, never as a failed benchmark
const fetchLive = async (
  event: H3Event,
  input: EngineInput,
  title: string
): Promise<LiveTier | null> => {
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
    const buckets = toBuckets(histogram);
    return {
      histogram,
      buckets,
      // same default as useJobs' dataProvider
      provider: response?.provider ?? 'adzuna',
      count: response?.count ?? buckets.reduce((sum, bucket) => sum + bucket.count, 0),
      mean: response?.mean ?? null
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

/** The raw score, or null under the same no-data conditions the results page uses. */
export const scoreBenchmark = (
  country: EngineCountry,
  salary: number | null | undefined,
  baselines: Baselines,
  live: LiveTier | null
): BenchmarkResult | null => {
  const hasLive = (live?.count ?? 0) > 0;
  if (!salary || salary <= 0 || !baselines.macroNational) {
    return null;
  }
  if (!baselines.microNational && !hasLive) {
    return null;
  }

  return SCORERS[country]({
    userSalary: salary,
    macroNationalData: baselines.macroNational,
    macroRegionalData: baselines.macroRegional,
    microNationalData: baselines.microNational,
    microRegionalData: baselines.microRegional,
    microNationalOfficialTitle: baselines.officialTitle ?? '',
    regionalMedianAllRoles: baselines.macroRegional?.p50 || null,
    nationalMedianAllRoles: baselines.macroNational.p50 || null,
    liveBuckets: live?.buckets ?? [],
    totalLiveJobs: live?.count ?? 0,
    meanLiveSalary: live?.mean ?? 0
  });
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
    fetchLive(event, input, liveTitle)
  ]);

  const baselines: Baselines = {
    macroNational: macro.macroNational,
    macroRegional: macro.macroRegional,
    microNational: micro.microNational,
    microRegional: micro.microRegional,
    officialTitle: micro.officialTitle,
    dataYear: micro.dataYear ?? macro.dataYear
  };

  return {
    resolution,
    baselines,
    live,
    score: scoreBenchmark(input.country, input.salary, baselines, live)
  };
};
