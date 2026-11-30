// When a `market_jobs_cache` / `market_distribution_cache` document may be served, and how long a
// fresh one lives (openspec remove-adzuna-official-industry-trends, design D1).

export const MARKET_JOBS_CACHE = 'market_jobs_cache';
export const MARKET_DISTRIBUTION_CACHE = 'market_distribution_cache';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export type MarketCacheTtls = {
  liveCachePrimaryTtlDays?: number | string;
  liveCacheFallbackTtlHours?: number | string;
};

type TimestampLike = { toMillis: () => number };

/** The stored fields this policy reads; everything else on the document is ignored. */
export type MarketCacheDoc = {
  expiresAt?: TimestampLike | null;
  data?: { provider?: string; mean?: unknown; count?: unknown } | null;
};

const positive = (value: number | string | undefined, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/**
 * Responses with listings live `liveCachePrimaryTtlDays` (default 7); an empty response lives only
 * `liveCacheFallbackTtlHours` (default 24) so a niche search is retried the next day.
 */
export const marketCacheExpiry = (
  count: number | undefined,
  ttls: MarketCacheTtls,
  now: number = Date.now()
): Date =>
  new Date(
    (count ?? 0) > 0
      ? now + positive(ttls.liveCachePrimaryTtlDays, 7) * DAY_MS
      : now + positive(ttls.liveCacheFallbackTtlHours, 24) * HOUR_MS
  );

/**
 * A cached document is served only when it has an unexpired `expiresAt` and came from the
 * provider that serves its country today: never Adzuna, and only Reed for the UK.
 * `requireStats` (salary.ts) also rejects documents without a numeric `mean` and `count`, which
 * the benchmark engine's live percentile needs. `allowExpired` skips only the expiry check, for
 * serving stale data when the provider quota is low (reed-percentiles-and-geo-cascade, design D3).
 */
export const isServableMarketCacheDoc = (
  doc: MarketCacheDoc | undefined,
  countryCode: string,
  options: { requireStats?: boolean; now?: number; allowExpired?: boolean } = {}
): boolean => {
  const provider = doc?.data?.provider;
  if (!doc?.expiresAt || !provider || provider === 'adzuna') {
    return false;
  }
  if (countryCode === 'gb' && provider !== 'reed') {
    return false;
  }
  if (!options.allowExpired && (options.now ?? Date.now()) >= doc.expiresAt.toMillis()) {
    return false;
  }
  if (options.requireStats) {
    return typeof doc.data?.mean === 'number' && typeof doc.data?.count === 'number';
  }
  return true;
};
