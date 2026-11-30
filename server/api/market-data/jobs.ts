/**
 * Market Data Endpoint (Jobs)
 *
 * One live provider per region (openspec remove-adzuna-official-industry-trends, design D1):
 * Reed for the UK, Jooble for the US. A provider failure is a 503, so the page and the benchmark
 * engine fall back to official ONS/BLS figures; a search with no listings is an empty 200.
 */
import { FieldValue } from 'firebase-admin/firestore';
import { fetchRegionalMarketData, getMockFallbackJobs } from '../../utils/fallback';
import { generateCacheKey } from '../../utils/marketCacheKey';
import {
  isServableMarketCacheDoc,
  MARKET_JOBS_CACHE,
  marketCacheExpiry
} from '../../utils/marketCachePolicy';
import { fetchJoobleData } from '../../utils/jooble';
import { fetchReedData } from '../../utils/reed';
import type { MarketCacheDoc } from '../../utils/marketCachePolicy';
import type { JobSearchResponse, MarketDataProvider } from '~~/shared/utils/market-data';
import { redactCredentials } from '~~/shared/utils/sanitize';

// `market_jobs_cache` always persists the full (up to ~100-listing) dual-tier
// payload so /jobs and /salary share one warmed document, but a caller that
// never passed a higher `resultsPerPage` (e.g. useLocationEngine.ts, which powers
// /salary and /benchmark) keeps receiving exactly `limit` results/similarResults.
const sliceJobsForResponse = (data: JobSearchResponse, limit: number): JobSearchResponse => ({
  ...data,
  results: data.results.slice(0, limit),
  similarResults: data.similarResults ? data.similarResults.slice(0, limit) : undefined
});

// Cached in memory for an hour so concurrent identical searches share one provider call. Always
// returns the FULL (unsliced) result; sliceJobsForResponse caps it per caller.
const fetchFromProviders = defineCachedFunction(
  async (
    countryCode: string,
    titleStr: string,
    locationStr: string,
    typeStr: string,
    contractStr: string,
    isDevOrE2e: boolean,
    devProviderOverride?: string,
    categoryStr?: string
  ): Promise<JobSearchResponse> => {
    // Dev/e2e provider pin. E2E returns a static fixture so assertions never depend on a live
    // third-party call; the local-dev toggle calls the pinned provider for real.
    if (isDevOrE2e && devProviderOverride && devProviderOverride !== 'auto') {
      if (process.env.E2E === 'true') {
        return getMockFallbackJobs(devProviderOverride as MarketDataProvider);
      }
      return devProviderOverride === 'jooble'
        ? fetchJoobleData(titleStr, locationStr, typeStr, contractStr, categoryStr)
        : fetchReedData(titleStr, locationStr, typeStr, contractStr, categoryStr);
    }

    return fetchRegionalMarketData(
      titleStr,
      locationStr,
      countryCode,
      typeStr,
      contractStr,
      categoryStr
    );
  },
  {
    maxAge: 60 * 60,
    name: 'marketJobsProviderFetch',
    getKey: (
      countryCode,
      titleStr,
      locationStr,
      typeStr,
      contractStr,
      isDevOrE2e,
      devProviderOverride,
      categoryStr
    ) =>
      `${titleStr}-${locationStr}-${countryCode}-${typeStr}-${contractStr}-${devProviderOverride || 'none'}-${categoryStr || 'none'}`
  }
);

type JobsCacheDoc = MarketCacheDoc & {
  data?: JobSearchResponse;
  gov_id_code?: string;
  is_admin_verified?: boolean;
};

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const { title, location, country, resultsPerPage, jobType, contractType, category } = query;

  if (!title) {
    throw createError({ statusCode: 400, statusMessage: 'Job title is required' });
  }

  // Lowercased so the cache key matches after URL unslugifying
  const titleStr = String(title).toLowerCase().trim();
  const typeStr = String(jobType || 'full-time').toLowerCase();
  const contractStr = String(contractType || 'permanent').toLowerCase();
  const categoryStr = category ? String(category).toLowerCase().trim() : '';

  const countryParam = String(country || 'gb').toLowerCase();
  const countryCode = countryParam === 'usa' || countryParam === 'us' ? 'us' : 'gb';
  const limit = Number(resultsPerPage) || 10;

  let locationStr = location ? String(location) : '';
  const countryAliases =
    countryCode === 'us'
      ? ['us', 'usa', 'united states', 'america']
      : ['uk', 'gb', 'united kingdom', 'britain'];
  if (countryAliases.includes(locationStr.toLowerCase().trim())) {
    locationStr = '';
  }

  const db = useAdminFirestore();
  const cacheKey = `${generateCacheKey(titleStr, locationStr, countryCode, categoryStr)}-${typeStr}-${contractStr}`;
  const cacheRef = db.collection(MARKET_JOBS_CACHE).doc(cacheKey);

  // Kept across a refresh so an admin's title → SOC match isn't wiped
  let existingGovIdCode: string | undefined = undefined;
  let isAdminVerified = false;

  const isDevOrE2e = import.meta.dev || process.env.E2E === 'true';
  const devProviderOverride = isDevOrE2e ? (query.devProvider as string) : undefined;
  const skipCache = isDevOrE2e && !!devProviderOverride;

  if (!skipCache) {
    try {
      const docSnap = await cacheRef.get();
      if (docSnap.exists) {
        const cached = docSnap.data() as JobsCacheDoc;
        existingGovIdCode = cached.gov_id_code;
        isAdminVerified = cached.is_admin_verified || false;
        if (isServableMarketCacheDoc(cached, countryCode) && cached.data) {
          return {
            ...sliceJobsForResponse(cached.data, limit),
            gov_id_code: existingGovIdCode,
            is_admin_verified: isAdminVerified
          };
        }
      }
    } catch {
      // A cache read failure falls through to a live fetch
    }
  }

  let cleanData: JobSearchResponse;
  try {
    cleanData = await fetchFromProviders(
      countryCode,
      titleStr,
      locationStr,
      typeStr,
      contractStr,
      isDevOrE2e,
      devProviderOverride,
      categoryStr
    );
  } catch (e) {
    // eslint-disable-next-line no-console -- surfaces provider failures in the function logs; no dedicated server-side error-logging utility exists
    console.error(
      'Jobs Endpoint Error:',
      redactCredentials(e instanceof Error ? e.message : String(e))
    );
    throw createError({
      statusCode: 503,
      statusMessage: 'Market data temporarily unavailable. Please try again later.'
    });
  }

  // A dev/E2E provider-override response is pinned or a fixture, not a real regional outcome:
  // persisting it would overwrite real cached data for an organic search with the same key.
  if (!skipCache) {
    try {
      await cacheRef.set(
        {
          categoryTag: categoryStr || 'unknown',
          data: cleanData,
          timestamp: FieldValue.serverTimestamp(),
          expiresAt: marketCacheExpiry(cleanData.count, useRuntimeConfig()),
          searchParams: {
            title: titleStr,
            location: locationStr,
            country: countryCode,
            category: categoryStr || null
          },
          gov_id_code: existingGovIdCode || null,
          is_admin_verified: isAdminVerified,
          job_type: typeStr,
          contract_type: contractStr
        },
        { merge: true }
      );
    } catch {
      // A failed cache write must not fail a request that already has its data
    }
  }

  return {
    ...sliceJobsForResponse(cleanData, limit),
    gov_id_code: existingGovIdCode,
    is_admin_verified: isAdminVerified
  };
});
