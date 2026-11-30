/**
 * Market Data Endpoint (Salary)
 *
 * The live salary distribution behind the benchmark engine's live tier: `{ histogram, mean,
 * count, provider }` from Reed (UK) or Jooble (US) (openspec remove-adzuna-official-industry-trends,
 * design D1). It reuses the jobs cache for the same search before calling a provider, so one
 * cold search costs one provider call (Jooble allows 100 a day). A provider failure is a 503 and
 * the engine scores from official baselines alone.
 */
import { FieldValue } from 'firebase-admin/firestore';
import { fetchRegionalMarketData, getMockFallbackHistogram } from '../../utils/fallback';
import { generateCacheKey } from '../../utils/marketCacheKey';
import {
  isServableMarketCacheDoc,
  MARKET_DISTRIBUTION_CACHE,
  MARKET_JOBS_CACHE,
  marketCacheExpiry
} from '../../utils/marketCachePolicy';
import { fetchJoobleData } from '../../utils/jooble';
import { fetchReedData } from '../../utils/reed';
import type { MarketCacheDoc } from '../../utils/marketCachePolicy';
import type {
  JobSearchResponse,
  MarketDataProvider,
  SalaryDistributionResponse
} from '~~/shared/utils/market-data';
import { redactCredentials } from '~~/shared/utils/sanitize';

type MarketSalaryResult = Required<Omit<SalaryDistributionResponse, 'histogram'>> & {
  histogram: Record<string, number>;
};

const toSalaryResult = (jobs: JobSearchResponse): MarketSalaryResult => ({
  histogram: jobs.histogram ?? {},
  mean: jobs.mean ?? 0,
  count: jobs.count ?? 0,
  provider: jobs.provider
});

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
  ): Promise<MarketSalaryResult> => {
    // Dev/e2e provider pin. E2E returns a static fixture so assertions never depend on a live
    // third-party call; the local-dev toggle calls the pinned provider for real.
    if (isDevOrE2e && devProviderOverride && devProviderOverride !== 'auto') {
      if (process.env.E2E === 'true') {
        return getMockFallbackHistogram(
          devProviderOverride as MarketDataProvider
        ) as MarketSalaryResult;
      }
      return toSalaryResult(
        devProviderOverride === 'jooble'
          ? await fetchJoobleData(titleStr, locationStr, typeStr, contractStr, categoryStr)
          : await fetchReedData(titleStr, locationStr, typeStr, contractStr, categoryStr)
      );
    }

    return toSalaryResult(
      await fetchRegionalMarketData(
        titleStr,
        locationStr,
        countryCode,
        typeStr,
        contractStr,
        categoryStr
      )
    );
  },
  {
    maxAge: 60 * 60,
    name: 'marketSalaryProviderFetch',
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

// jobs.ts writes the same search under the same key one request earlier, with the histogram,
// mean and count already derived from its listings: reuse that instead of calling the provider
// again. A zero-listing entry is reused too: asking again would only spend quota.
const tryReuseJobsCache = async (
  db: FirebaseFirestore.Firestore,
  cacheKey: string,
  countryCode: string
): Promise<MarketSalaryResult | null> => {
  try {
    const snap = await db.collection(MARKET_JOBS_CACHE).doc(cacheKey).get();
    const doc = snap.exists ? (snap.data() as MarketCacheDoc & { data?: JobSearchResponse }) : null;
    if (!doc?.data || !isServableMarketCacheDoc(doc, countryCode, { requireStats: true })) {
      return null;
    }
    return toSalaryResult(doc.data);
  } catch {
    return null;
  }
};

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const { title, location, country, jobType, contractType, category } = query;

  if (!title) {
    throw createError({ statusCode: 400, statusMessage: 'Job title is required' });
  }

  // Normalised exactly as jobs.ts does, so the shared cache key matches
  const titleStr = String(title).toLowerCase().trim();
  const typeStr = String(jobType || 'full-time').toLowerCase();
  const contractStr = String(contractType || 'permanent').toLowerCase();
  const categoryStr = category ? String(category).toLowerCase().trim() : '';

  const countryParam = String(country || 'gb').toLowerCase();
  const countryCode = countryParam === 'usa' || countryParam === 'us' ? 'us' : 'gb';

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
  const cacheRef = db.collection(MARKET_DISTRIBUTION_CACHE).doc(cacheKey);

  const isDevOrE2e = import.meta.dev || process.env.E2E === 'true';
  const devProviderOverride = isDevOrE2e ? (query.devProvider as string) : undefined;
  const skipCache = isDevOrE2e && !!devProviderOverride;

  if (!skipCache) {
    try {
      const snap = await cacheRef.get();
      if (snap.exists) {
        const cached = snap.data() as MarketCacheDoc & {
          data?: MarketSalaryResult;
          gov_id_code?: string;
        };
        // requireStats: a { histogram, provider }-only doc would leave the engine without a mean
        if (isServableMarketCacheDoc(cached, countryCode, { requireStats: true }) && cached.data) {
          return { ...cached.data, gov_id_code: cached.gov_id_code || null };
        }
      }
    } catch {
      // A cache read failure falls through to a live fetch
    }
  }

  let cleanData: MarketSalaryResult;
  try {
    cleanData =
      (skipCache ? null : await tryReuseJobsCache(db, cacheKey, countryCode)) ??
      (await fetchFromProviders(
        countryCode,
        titleStr,
        locationStr,
        typeStr,
        contractStr,
        isDevOrE2e,
        devProviderOverride,
        categoryStr
      ));
  } catch (e) {
    // eslint-disable-next-line no-console -- surfaces provider failures in the function logs; no dedicated server-side error-logging utility exists
    console.error(
      'Salary Endpoint Error:',
      redactCredentials(e instanceof Error ? e.message : String(e))
    );
    throw createError({
      statusCode: 503,
      statusMessage: 'Salary data temporarily unavailable. Please try again later.'
    });
  }

  // A dev/E2E provider-override response is pinned or a fixture: never persist it
  if (!skipCache) {
    try {
      await cacheRef.set({
        categoryTag: categoryStr || 'unknown',
        data: cleanData,
        timestamp: FieldValue.serverTimestamp(),
        expiresAt: marketCacheExpiry(cleanData.count, useRuntimeConfig()),
        searchParams: {
          title: titleStr,
          location: locationStr,
          country: countryCode,
          category: categoryStr || null
        }
      });
    } catch {
      // A failed cache write must not fail a request that already has its data
    }
  }

  return cleanData;
});
