// Each economics source's last successful sync and last error, for the admin actions page. Its
// metadata docs are server-only in firestore.rules, so the page reads them through here.
import { INDICATORS_COLLECTION } from '../../utils/economicsSync';

export type EconomicsSourceStatus = {
  source: 'cpih' | 'rents';
  /** The newest month held. */
  month: string | null;
  updatedAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
};

type MetaDoc = {
  latest?: { month?: string };
  month?: string;
  updatedAt?: { toDate: () => Date };
  lastError?: string | null;
  lastErrorAt?: { toDate: () => Date };
};

const SOURCES = ['cpih', 'rents'] as const;

const iso = (value?: { toDate: () => Date }): string | null =>
  value ? value.toDate().toISOString() : null;

export default defineEventHandler(async (event): Promise<EconomicsSourceStatus[]> => {
  await verifyAdmin(event);
  const db = useAdminFirestore();
  try {
    const snaps = await db.getAll(
      ...SOURCES.map((source) => db.collection(INDICATORS_COLLECTION).doc(source))
    );
    return SOURCES.map((source, i) => {
      const data = (snaps[i]?.exists ? snaps[i].data() : {}) as MetaDoc;
      return {
        source,
        month: data.latest?.month ?? data.month ?? null,
        updatedAt: iso(data.updatedAt),
        lastError: data.lastError ?? null,
        lastErrorAt: iso(data.lastErrorAt)
      };
    });
  } catch {
    throw createError({ statusCode: 500, statusMessage: 'Failed to load sync status.' });
  }
});
