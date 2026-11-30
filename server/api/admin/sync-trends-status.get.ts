// Each country's industry-trends sync status for the admin page. industry_trends_meta is
// server-only in firestore.rules, so the page reads it through here.
import { TRENDS_META_COLLECTION } from '../../utils/industryTrendsCache';

export type TrendsSourceStatus = {
  country: 'gb' | 'us';
  source: string | null;
  seasonallyAdjusted: boolean | null;
  /** The newest month held. */
  latestMonth: string | null;
  industryCount: number | null;
  lastSyncedAt: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
};

type Timestamp = { toDate: () => Date };

type MetaDoc = {
  source?: string;
  seasonallyAdjusted?: boolean;
  latestMonth?: string;
  industryCount?: number;
  lastSyncedAt?: Timestamp;
  lastCheckedAt?: Timestamp;
  lastError?: string | null;
};

const COUNTRIES = ['gb', 'us'] as const;

const iso = (value?: Timestamp): string | null => (value ? value.toDate().toISOString() : null);

export default defineEventHandler(async (event): Promise<TrendsSourceStatus[]> => {
  await verifyAdmin(event);
  const db = useAdminFirestore();
  try {
    const snaps = await db.getAll(
      ...COUNTRIES.map((country) => db.collection(TRENDS_META_COLLECTION).doc(country))
    );
    return COUNTRIES.map((country, i) => {
      const data = (snaps[i]?.exists ? snaps[i].data() : {}) as MetaDoc;
      return {
        country,
        source: data.source ?? null,
        seasonallyAdjusted: data.seasonallyAdjusted ?? null,
        latestMonth: data.latestMonth ?? null,
        industryCount: data.industryCount ?? null,
        lastSyncedAt: iso(data.lastSyncedAt),
        lastCheckedAt: iso(data.lastCheckedAt),
        lastError: data.lastError ?? null
      };
    });
  } catch {
    throw createError({ statusCode: 500, statusMessage: 'Failed to load sync status.' });
  }
});
