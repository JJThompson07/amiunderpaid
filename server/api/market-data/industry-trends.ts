import { INDUSTRY_TRENDS_CACHE_NAME, TRENDS_COLLECTION } from '../../utils/industryTrendsCache';
import { normalizeIndustryCountry } from '~~/shared/utils/industries';
import type { HistoryPoint, IndustryTrendEntry } from '~~/shared/utils/market-data';

type IndustryTrendDoc = {
  categoryTag: string;
  label?: string;
  history?: HistoryPoint[];
  lookupCount?: number;
};

const fetchIndustryTrends = defineCachedFunction(
  async (countryCode: 'gb' | 'us'): Promise<IndustryTrendEntry[]> => {
    const db = useAdminFirestore();
    const snap = await db.collection(TRENDS_COLLECTION).where('country', '==', countryCode).get();

    return snap.docs.map((doc) => {
      const data = doc.data() as IndustryTrendDoc;
      return {
        categoryTag: data.categoryTag,
        label: data.label || data.categoryTag,
        history: data.history || [],
        // Stored by runIndustryTrendsSync from its market_jobs_cache read, rather than
        // re-querying the whole cache collection on every cache miss here.
        lookupCount: data.lookupCount ?? 0
      };
    });
  },
  {
    // A sync that writes new data invalidates this cache (invalidateIndustryTrendsCache), so
    // the day-scale maxAge only bounds how long a missed invalidation can serve stale data.
    maxAge: 60 * 60 * 24,
    name: INDUSTRY_TRENDS_CACHE_NAME,
    getKey: (countryCode: string) => countryCode
  }
);

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  // Anything other than a US spelling is the UK, as before
  const countryCode = normalizeIndustryCountry(String(query.country ?? '')) ?? 'gb';

  const industries = await fetchIndustryTrends(countryCode);

  return { country: countryCode, industries };
});
