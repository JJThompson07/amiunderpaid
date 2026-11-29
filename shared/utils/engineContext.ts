// ==========================================
// 🧮 ENGINE CONTEXT
// ==========================================
// The one place the scorers' EngineContext is built from engine baselines. The server engine
// (server/utils/engine/computeBenchmark.ts) and the results page (useLocationEngine, which
// re-scores client-side as the salary slider moves) both call this, so they can't drift apart.
import type { EngineContext, HistogramBucket, PercentileData } from './types';

export type ContextBaselines = {
  macroNational: PercentileData | null;
  macroRegional: PercentileData | null;
  microNational: PercentileData | null;
  microRegional: PercentileData | null;
  officialTitle: string | null;
};

export type LiveInputs = {
  buckets: HistogramBucket[];
  count: number;
  mean: number;
};

/**
 * The scorer input for a salary, or null when there's nothing to score: no national all-roles
 * baseline, or neither occupation data nor a live histogram. Live presence is judged from the
 * histogram, not `count`, exactly as the results page always has.
 */
export const buildEngineContext = (
  salary: number,
  baselines: ContextBaselines,
  live: LiveInputs
): EngineContext | null => {
  const { macroNational } = baselines;
  const hasLive = live.buckets.some((bucket) => bucket.count > 0);
  if (!macroNational || (!baselines.microNational && !hasLive)) {
    return null;
  }

  return {
    userSalary: salary,
    macroNationalData: macroNational,
    macroRegionalData: baselines.macroRegional,
    microNationalData: baselines.microNational,
    microRegionalData: baselines.microRegional,
    microNationalOfficialTitle: baselines.officialTitle ?? '',
    regionalMedianAllRoles: baselines.macroRegional?.p50 || null,
    nationalMedianAllRoles: macroNational.p50 || null,
    liveBuckets: live.buckets,
    totalLiveJobs: live.count,
    meanLiveSalary: live.mean
  };
};
