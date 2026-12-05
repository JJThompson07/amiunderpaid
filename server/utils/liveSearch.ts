// One live job-board search, shared by /api/market-data/jobs, /api/market-data/salary, the
// engine's live cascade and the nightly pre-warm (openspec reed-percentiles-and-geo-cascade):
// - the search is normalised and keyed in one place, so every caller reads and writes the same
//   market_jobs_cache / market_distribution_cache document;
// - concurrent callers on one instance share one provider search (design D1);
// - a UK search reserves its Reed calls first and fails with LiveQuotaExhaustedError when the
//   budget is low (design D3), or when the visitor who asked for it has used their own daily
//   share of fresh searches;
// - a fresh result is written to both caches by one function, so whichever endpoint fetched it,
//   the other one reuses it.
import { FieldValue } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import { fetchRegionalMarketData } from './fallback';
import { fetchJoobleData } from './jooble';
import { generateCacheKey } from './marketCacheKey';
import {
  isServableMarketCacheDoc,
  MARKET_DISTRIBUTION_CACHE,
  MARKET_JOBS_CACHE,
  marketCacheExpiry
} from './marketCachePolicy';
import type { MarketCacheDoc } from './marketCachePolicy';
import { reserveReedCalls, reserveVisitorSearch } from './providerQuota';
import { fetchReedData } from './reed';
import { singleFlight } from './singleFlight';
import { liveSearchTitle } from '~~/shared/utils/liveSearchTitle';
import type { SalaryPercentiles } from '~~/shared/utils/math';
import type { JobSearchResponse, MarketDataProvider } from '~~/shared/utils/market-data';

export type LiveCountry = 'gb' | 'us';

export type LiveSearch = {
  country: LiveCountry;
  title: string;
  location: string;
  jobType: string;
  contract: string;
  category: string;
};

/** What the benchmark needs from a live search: the distribution and the sample behind it. */
export type LiveStats = {
  histogram: Record<string, number>;
  mean: number;
  count: number;
  provider: MarketDataProvider;
  percentiles: SalaryPercentiles | null;
  sampleSize: number | null;
};

/** Every Reed search is two calls: the exact-phrase tier and the broad tier (reed.ts). */
export const REED_CALLS_PER_SEARCH = 2;

export class LiveQuotaExhaustedError extends Error {
  constructor() {
    super('Live provider call budget reached');
    this.name = 'LiveQuotaExhaustedError';
  }
}

const COUNTRY_ALIASES: Record<LiveCountry, string[]> = {
  us: ['us', 'usa', 'united states', 'america'],
  gb: ['uk', 'gb', 'united kingdom', 'britain']
};

const text = (value: unknown): string =>
  value === undefined || value === null ? '' : String(value);

/** Normalises a jobs/salary query; a location that only names the country means national. */
// The only schedule and contract values the providers understand (`reed.ts`, `jooble.ts`) or the
// search form sends. Anything else becomes the default before it reaches a provider call or the
// cache key, so it can't put a `/` in a Firestore path or vary the key to skip the cache and spend
// provider quota (audit C6)
const JOB_TYPES: readonly string[] = ['full-time', 'part-time', 'all'];
const CONTRACT_TYPES: readonly string[] = ['permanent', 'contract', 'temp', 'all'];

const allowed = (value: unknown, values: readonly string[], fallback: string): string => {
  const lowered = text(value).toLowerCase();
  return values.includes(lowered) ? lowered : fallback;
};

export const parseLiveSearch = (query: {
  title?: unknown;
  location?: unknown;
  country?: unknown;
  jobType?: unknown;
  contractType?: unknown;
  category?: unknown;
}): LiveSearch => {
  const countryParam = (text(query.country) || 'gb').toLowerCase();
  const country: LiveCountry = countryParam === 'usa' || countryParam === 'us' ? 'us' : 'gb';
  const location = text(query.location);
  return {
    country,
    // Cleaned the one way every caller shares, so the jobs call, the engine's salary call and the
    // pre-warm reach the same cache entry; lowercased so the key matches after URL unslugifying
    title: liveSearchTitle(text(query.title)).toLowerCase(),
    location: COUNTRY_ALIASES[country].includes(location.toLowerCase().trim()) ? '' : location,
    jobType: allowed(query.jobType, JOB_TYPES, 'full-time'),
    contract: allowed(query.contractType, CONTRACT_TYPES, 'permanent'),
    category: text(query.category).toLowerCase().trim()
  };
};

/** The document id both caches use for a search. */
export const liveCacheKey = (search: LiveSearch): string =>
  `${generateCacheKey(search.title, search.location, search.country, search.category)}-${search.jobType}-${search.contract}`;

export const toLiveStats = (data: {
  histogram?: Record<number | string, number>;
  mean?: number;
  count?: number;
  provider: MarketDataProvider;
  percentiles?: SalaryPercentiles | null;
  sampleSize?: number | null;
}): LiveStats => ({
  histogram: (data.histogram ?? {}) as Record<string, number>,
  mean: data.mean ?? 0,
  count: data.count ?? 0,
  provider: data.provider,
  // Docs written before percentiles existed read as unknown and refresh on expiry
  percentiles: data.percentiles ?? null,
  sampleSize: data.sampleSize ?? null
});

/**
 * Who asked for a live search: the visitor's IP for a website request, absent for the server's
 * own work (the nightly pre-warm), which has its own budget.
 */
export type LiveSearchOptions = { visitor?: string };

/**
 * The provider search for `search`. `devProviderOverride` (dev/e2e only, checked by the caller)
 * pins a provider and is never counted against the Reed budget. A UK search for a `visitor`
 * counts against their daily share first, so a refused visitor reserves no Reed calls.
 */
export const fetchLiveSearch = async (
  search: LiveSearch,
  devProviderOverride?: string,
  { visitor }: LiveSearchOptions = {}
): Promise<JobSearchResponse> => {
  // Checked before joining a shared search, so a visitor over their share is refused alone,
  // never another visitor who asked for the same search at the same moment
  const pinned = !!devProviderOverride && devProviderOverride !== 'auto';
  if (search.country === 'gb' && visitor && !pinned && !(await reserveVisitorSearch(visitor))) {
    throw new LiveQuotaExhaustedError();
  }
  return singleFlight(`${liveCacheKey(search)}|${devProviderOverride || 'auto'}`, async () => {
    const { country, title, location, jobType, contract, category } = search;
    if (devProviderOverride && devProviderOverride !== 'auto') {
      return devProviderOverride === 'jooble'
        ? fetchJoobleData(title, location, jobType, contract, category)
        : fetchReedData(title, location, jobType, contract, category);
    }
    if (country === 'gb' && !(await reserveReedCalls(REED_CALLS_PER_SEARCH))) {
      throw new LiveQuotaExhaustedError();
    }
    return fetchRegionalMarketData(title, location, country, jobType, contract, category);
  });
};

/**
 * Fetches `search` live and writes it to both caches. The jobs doc replaces only the fields this
 * write owns, so an admin's title → SOC match on it survives. Not `merge: true`: that deep-merges
 * the `data.histogram` map, and bucket boundaries move between fetches, so old buckets would pile
 * up on every pre-warm refresh. A failed write never fails the caller, which already has its
 * data; a failed fetch writes nothing, so an existing entry is left as it was.
 */
export const refreshLiveEntry = async (
  db: Firestore,
  search: LiveSearch,
  options: LiveSearchOptions = {}
): Promise<JobSearchResponse> => {
  const data = await fetchLiveSearch(search, undefined, options);
  const key = liveCacheKey(search);
  const common = {
    categoryTag: search.category || 'unknown',
    timestamp: FieldValue.serverTimestamp(),
    expiresAt: marketCacheExpiry(data.count, useRuntimeConfig()),
    searchParams: {
      title: search.title,
      location: search.location,
      country: search.country,
      category: search.category || null
    }
  };
  const jobsDoc = { ...common, data, job_type: search.jobType, contract_type: search.contract };
  await Promise.all([
    db
      .collection(MARKET_JOBS_CACHE)
      .doc(key)
      .set(jobsDoc, { mergeFields: Object.keys(jobsDoc) })
      .catch(() => undefined),
    db
      .collection(MARKET_DISTRIBUTION_CACHE)
      .doc(key)
      .set({ ...common, data: toLiveStats(data) })
      .catch(() => undefined)
  ]);
  return data;
};

type StoredDoc = MarketCacheDoc & { data?: Parameters<typeof toLiveStats>[0] };

const readDoc = async (
  db: Firestore,
  collection: string,
  key: string
): Promise<StoredDoc | undefined> => {
  try {
    const snap = await db.collection(collection).doc(key).get();
    return snap.exists ? (snap.data() as StoredDoc) : undefined;
  } catch {
    // An unreadable cache is a miss
    return undefined;
  }
};

/**
 * The cached stats for `search` from whichever cache holds the later-expiring servable doc, or
 * null. Reads only; never calls a provider. `allowExpired` also accepts expired docs (stale
 * serving when the budget is low).
 */
export const readLiveCacheEntry = async (
  db: Firestore,
  search: LiveSearch,
  options: { allowExpired?: boolean; now?: number } = {}
): Promise<(LiveStats & { expiresAt: number }) | null> => {
  const key = liveCacheKey(search);
  const docs = await Promise.all([
    readDoc(db, MARKET_DISTRIBUTION_CACHE, key),
    readDoc(db, MARKET_JOBS_CACHE, key)
  ]);
  const servable = docs.flatMap((doc) =>
    doc?.data &&
    doc.expiresAt &&
    isServableMarketCacheDoc(doc, search.country, { ...options, requireStats: true })
      ? [{ ...toLiveStats(doc.data), expiresAt: doc.expiresAt.toMillis() }]
      : []
  );
  return servable.reduce<(LiveStats & { expiresAt: number }) | null>(
    (newest, entry) => (!newest || entry.expiresAt > newest.expiresAt ? entry : newest),
    null
  );
};
