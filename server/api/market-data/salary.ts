/**
 * Market Data Endpoint (Salary)
 *
 * The live salary distribution behind the benchmark engine's live tier: `{ histogram, mean,
 * count, provider, percentiles, sampleSize }` from Reed (UK) or Jooble (US) (openspec
 * remove-adzuna-official-industry-trends, design D1; reed-percentiles-and-geo-cascade, D2).
 *
 * - A fresh doc in either live cache answers it, so a search the jobs page already fetched costs
 *   no provider call (Jooble allows 100 a day).
 * - Otherwise one live search fills both caches (server/utils/liveSearch.ts).
 * - When the Reed budget is low, the newest cached doc is served even if expired, marked
 *   `stale: true`; with none, and on a provider failure, it's a 503 and the engine scores from
 *   official baselines alone.
 */
import { getMockFallbackHistogram } from '../../utils/fallback';
import {
  fetchLiveSearch,
  LiveQuotaExhaustedError,
  parseLiveSearch,
  readLiveCacheEntry,
  refreshLiveEntry,
  toLiveStats
} from '../../utils/liveSearch';
import type { LiveStats } from '../../utils/liveSearch';
import type { MarketDataProvider } from '~~/shared/utils/market-data';
import { redactCredentials } from '~~/shared/utils/sanitize';
import { liveSearchVisitor } from '../../utils/clientIp';
import { requireSiteRequest } from '../../utils/siteRequest';

type SalaryResult = LiveStats & { stale?: boolean };

const failUnavailable = (error?: unknown): never => {
  if (error !== undefined) {
    // eslint-disable-next-line no-console -- surfaces provider failures in the function logs; no dedicated server-side error-logging utility exists
    console.error(
      'Salary Endpoint Error:',
      redactCredentials(error instanceof Error ? error.message : String(error))
    );
  }
  throw createError({
    statusCode: 503,
    statusMessage: 'Salary data temporarily unavailable. Please try again later.'
  });
};

const withoutExpiry = ({ expiresAt: _, ...stats }: LiveStats & { expiresAt: number }): LiveStats =>
  stats;

export default defineEventHandler(async (event): Promise<SalaryResult> => {
  // Reed's terms allow its data only in the website's own job and search results
  requireSiteRequest(event);
  const query = getQuery(event);
  const search = parseLiveSearch(query);
  // checked after parsing, so a blank or whitespace-only title never spends a provider call
  if (!search.title) {
    throw createError({ statusCode: 400, statusMessage: 'Job title is required' });
  }

  // Dev/e2e provider pin: e2e gets a static fixture so assertions never depend on a live call; the
  // local-dev toggle calls the pinned provider for real. Neither touches the caches.
  const isDevOrE2e = import.meta.dev || process.env.E2E === 'true';
  const devProviderOverride = isDevOrE2e ? (query.devProvider as string | undefined) : undefined;
  if (devProviderOverride) {
    if (process.env.E2E === 'true' && devProviderOverride !== 'auto') {
      return toLiveStats(getMockFallbackHistogram(devProviderOverride as MarketDataProvider));
    }
    try {
      return toLiveStats(await fetchLiveSearch(search, devProviderOverride));
    } catch (error) {
      return failUnavailable(error);
    }
  }

  const db = useAdminFirestore();
  const fresh = await readLiveCacheEntry(db, search);
  if (fresh) {
    return withoutExpiry(fresh);
  }

  try {
    return toLiveStats(await refreshLiveEntry(db, search, { visitor: liveSearchVisitor(event) }));
  } catch (error) {
    if (!(error instanceof LiveQuotaExhaustedError)) {
      return failUnavailable(error);
    }
    const stale = await readLiveCacheEntry(db, search, { allowExpired: true });
    if (stale) {
      return { ...withoutExpiry(stale), stale: true };
    }
    return failUnavailable();
  }
});
