import type { SocIndustry } from '~~/shared/utils/socIndustryMap';
// Types for the server-side benchmark engine (openspec server-side-mca-engine). The engine assembles
// the scorers' EngineContext in one place so the results page and the API can't drift apart.
import type { BenchmarkResult, HistogramBucket, PercentileData } from '~~/shared/utils/types';
import type { MarketDataProvider } from '~~/shared/utils/market-data';
import type { LiveBasis } from '../liveCascade';
import type { EngineEconomics } from './economics';
import type { SalaryPercentiles } from '~~/shared/utils/math';

export type EngineCountry = 'UK' | 'USA';

/** How a role was resolved to an occupation code, cheapest first (design D2). */
export type ResolutionMethod = 'soc' | 'synonym' | 'fuzzy' | 'generic';

// Fixed signals for the API and the ambiguity modal, not probabilities (design D2)
export const RESOLUTION_CONFIDENCE = {
  soc: 1,
  synonym: 0.95,
  fuzzyGroupMatch: 0.8,
  fuzzy: 0.6,
  generic: 0
} as const;

export const MAX_ALTERNATIVES = 5;

export type RoleAlternative = {
  soc: string;
  /** The matched job title (or occupation group name when no title is known). */
  title: string;
  /** The occupation group's name. */
  group: string | null;
};

export type RoleResolution = {
  soc: string | null;
  title: string;
  method: ResolutionMethod;
  confidence: number;
  alternatives: RoleAlternative[];
  /** The industry most of the occupation's workers are in (openspec remove-adzuna-official-industry-trends, design D4). */
  industry: SocIndustry | null;
};

/** A resolution tier's match, before its industry is looked up. */
export type RoleMatch = Omit<RoleResolution, 'industry'>;

export type ResolveRoleInput = {
  country: EngineCountry;
  title?: string | null;
  soc?: string | null;
};

export type MacroBaselines = {
  macroNational: PercentileData | null;
  macroRegional: PercentileData | null;
  dataYear: number | null;
};

/**
 * How a UK regional occupation figure was derived (openspec uk-geo-economics-ingestion, design D2):
 * published, estimated from the regional mean, from the parent 3-digit group, or none (national).
 */
export type RegionalBasis = 'regional' | 'regional-estimated' | 'regional-parent' | 'national';

export type MicroBaselines = {
  microNational: PercentileData | null;
  microRegional: PercentileData | null;
  /** UK only. */
  regionalBasis?: RegionalBasis;
  /** The national record's official occupation title, e.g. "Programmers and software development professionals". */
  officialTitle: string | null;
  dataYear: number | null;
};

export type Baselines = {
  macroNational: PercentileData | null;
  macroRegional: PercentileData | null;
  microNational: PercentileData | null;
  microRegional: PercentileData | null;
  officialTitle: string | null;
  dataYear: number | null;
};

export type LiveTier = {
  histogram: Record<number, number>;
  buckets: HistogramBucket[];
  provider: MarketDataProvider;
  count: number;
  /** Null when `/api/market-data/salary` returned no mean (e.g. a cached doc written before it did). */
  mean: number | null;
  /** p10–p90 of the live sample; null below 5 salaries or for a doc written before they were stored. */
  percentiles: SalaryPercentiles | null;
  /** How many trimmed salaries the tier comes from; null for a doc written before it was stored. */
  sampleSize: number | null;
  /** True when served from an expired cache entry because the Reed budget was low. */
  stale: boolean;
  /**
   * Which search the tier comes from (openspec reed-percentiles-and-geo-cascade, design D4): the
   * exact location, a cached search for its region, or the cached national search scaled by the
   * region's all-roles pay. Only UK searches with a location ever widen.
   */
  basis: LiveBasis;
};

export type EngineInput = ResolveRoleInput & {
  location?: string | null;
  salary?: number | null;
  jobType?: string | null;
  contractType?: string | null;
  category?: string | null;
  /** Dev/e2e-only provider override, forwarded to the live tier exactly as the page sends it. */
  devProvider?: string | null;
  /**
   * False skips the live tier entirely: no provider call, and a score from official baselines
   * alone. The public API passes its `apiLiveDataEnabled` flag (openspec
   * api-keys-metering-billing), so withheld live data neither spends the Reed budget nor shapes
   * the score. Defaults to true.
   */
  includeLive?: boolean;
  /**
   * True adds the UK `economics` block for a location (openspec amiunderpaid-seo-funnel). Only the
   * amiunderpaid results endpoint asks for it; the public API reads geo-economics itself.
   */
  includeEconomics?: boolean;
};

export type EngineOutput = {
  resolution: RoleResolution;
  baselines: Baselines;
  /** UK only: how the regional occupation figure was derived. */
  basis?: RegionalBasis;
  /** UK with a recognised location, when asked for: living-costs figures at the role's typical pay. */
  economics?: EngineEconomics;
  live: LiveTier | null;
  score: BenchmarkResult | null;
};
