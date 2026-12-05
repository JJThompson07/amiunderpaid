/**
 * Market Data Endpoint (Jobs)
 *
 * One live provider per region (openspec remove-adzuna-official-industry-trends, design D1):
 * Reed for the UK, Jooble for the US. A provider failure is a 503, so the page and the benchmark
 * engine fall back to official ONS/BLS figures; a search with no listings is an empty 200. A
 * live fetch fills both live caches (server/utils/liveSearch.ts). When the Reed budget is low
 * (reed-percentiles-and-geo-cascade, design D3) the newest cached listings are served even if
 * expired, marked `stale: true`, and with none cached the response is empty.
 */
import { liveSearchVisitor } from '../../utils/clientIp';
import { getMockFallbackJobs } from '../../utils/fallback';
import {
  fetchLiveSearch,
  liveCacheKey,
  LiveQuotaExhaustedError,
  parseLiveSearch,
  refreshLiveEntry
} from '../../utils/liveSearch';
import { isServableMarketCacheDoc, MARKET_JOBS_CACHE } from '../../utils/marketCachePolicy';
import type { MarketCacheDoc } from '../../utils/marketCachePolicy';
import type { JobSearchResponse, MarketDataProvider } from '~~/shared/utils/market-data';
import { redactCredentials } from '~~/shared/utils/sanitize';
import { requireSiteRequest } from '../../utils/siteRequest';

// `market_jobs_cache` always persists the full (up to ~100-listing) dual-tier
// payload so /jobs and /salary share one warmed document, but a caller that
// never passed a higher `resultsPerPage` (e.g. useLocationEngine.ts, which powers
// /salary and /benchmark) keeps receiving exactly `limit` results/similarResults.
const sliceJobsForResponse = (data: JobSearchResponse, limit: number): JobSearchResponse => ({
  ...data,
  results: data.results.slice(0, limit),
  similarResults: data.similarResults ? data.similarResults.slice(0, limit) : undefined
});

type JobsCacheDoc = MarketCacheDoc & {
  data?: JobSearchResponse;
  gov_id_code?: string;
  is_admin_verified?: boolean;
};

const failUnavailable = (error: unknown): never => {
  // eslint-disable-next-line no-console -- surfaces provider failures in the function logs; no dedicated server-side error-logging utility exists
  console.error(
    'Jobs Endpoint Error:',
    redactCredentials(error instanceof Error ? error.message : String(error))
  );
  throw createError({
    statusCode: 503,
    statusMessage: 'Market data temporarily unavailable. Please try again later.'
  });
};

// Old cache docs lack percentiles/sampleSize: they read as unknown and refresh on expiry
const withStats = (data: JobSearchResponse): JobSearchResponse => ({
  ...data,
  percentiles: data.percentiles ?? null,
  sampleSize: data.sampleSize ?? null
});

// No live data at all: the quota guard refused and nothing was ever cached for this search
const emptyResponse = (provider: MarketDataProvider): JobSearchResponse => ({
  mean: 0,
  count: 0,
  histogram: {},
  results: [],
  similarResults: [],
  provider,
  percentiles: null,
  sampleSize: 0
});

export default defineEventHandler(async (event) => {
  // Reed's terms allow its data only in the website's own job and search results
  requireSiteRequest(event);
  const query = getQuery(event);
  const search = parseLiveSearch(query);
  // checked after parsing, so a blank or whitespace-only title never spends a provider call
  if (!search.title) {
    throw createError({ statusCode: 400, statusMessage: 'Job title is required' });
  }
  const requested = Math.trunc(Number(query.resultsPerPage));
  // 1-100: a negative count would slice from the end (slice(0, -1))
  const limit = requested > 0 ? Math.min(requested, 100) : 10;

  // Dev/e2e provider pin: e2e gets a static fixture so assertions never depend on a live call; the
  // local-dev toggle calls the pinned provider for real. A pinned response is not a real regional
  // outcome, so it never touches the cache.
  const isDevOrE2e = import.meta.dev || process.env.E2E === 'true';
  const devProviderOverride = isDevOrE2e ? (query.devProvider as string | undefined) : undefined;
  if (devProviderOverride) {
    let pinned: JobSearchResponse;
    try {
      pinned =
        process.env.E2E === 'true' && devProviderOverride !== 'auto'
          ? getMockFallbackJobs(devProviderOverride as MarketDataProvider)
          : await fetchLiveSearch(search, devProviderOverride);
    } catch (e) {
      return failUnavailable(e);
    }
    return { ...sliceJobsForResponse(withStats(pinned), limit), is_admin_verified: false };
  }

  const db = useAdminFirestore();
  const cacheRef = db.collection(MARKET_JOBS_CACHE).doc(liveCacheKey(search));

  // Returned with every response so an admin's title → SOC match shows on the page
  let cached: JobsCacheDoc | undefined;
  try {
    const docSnap = await cacheRef.get();
    cached = docSnap.exists ? (docSnap.data() as JobsCacheDoc) : undefined;
  } catch {
    // A cache read failure falls through to a live fetch
  }
  const adminMatch = {
    gov_id_code: cached?.gov_id_code,
    is_admin_verified: cached?.is_admin_verified || false
  };

  if (cached?.data && isServableMarketCacheDoc(cached, search.country)) {
    return { ...sliceJobsForResponse(withStats(cached.data), limit), ...adminMatch };
  }

  try {
    const fresh = await refreshLiveEntry(db, search, { visitor: liveSearchVisitor(event) });
    return { ...sliceJobsForResponse(withStats(fresh), limit), ...adminMatch };
  } catch (e) {
    if (!(e instanceof LiveQuotaExhaustedError)) {
      return failUnavailable(e);
    }
    // Over budget: the newest cached listings even if expired (expiry untouched), else none
    if (cached?.data && isServableMarketCacheDoc(cached, search.country, { allowExpired: true })) {
      return {
        ...sliceJobsForResponse(withStats(cached.data), limit),
        stale: true,
        ...adminMatch
      };
    }
    return { ...emptyResponse('reed'), ...adminMatch };
  }
});
