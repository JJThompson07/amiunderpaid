// Each economics source's last successful sync and last error, for the admin actions page. Its
// metadata docs are server-only in firestore.rules, so the page reads them through here.
import { INDICATORS_COLLECTION } from '../../utils/economicsSync';
import { US_INDICATORS_COLLECTION } from '../../utils/usEconomicsSync';
import type { EconomicsSource } from '../../utils/economicsSync';

export type EconomicsSourceStatus = {
  source: EconomicsSource;
  /** The newest month held (the year, for US housing). */
  month: string | null;
  updatedAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
};

type MetaDoc = {
  latest?: { month?: string };
  month?: string;
  /** US housing: the ACS year. */
  year?: number;
  /** US CPI. */
  latestMonth?: string;
  updatedAt?: { toDate: () => Date };
  lastError?: string | null;
  lastErrorAt?: { toDate: () => Date };
};

// Each source's metadata doc; the US ones live in their own collection under their own ids
const SOURCES: { source: EconomicsSource; collection: string; doc: string }[] = [
  { source: 'cpih', collection: INDICATORS_COLLECTION, doc: 'cpih' },
  { source: 'rents', collection: INDICATORS_COLLECTION, doc: 'rents' },
  { source: 'house-prices', collection: INDICATORS_COLLECTION, doc: 'house-prices' },
  { source: 'us-housing', collection: US_INDICATORS_COLLECTION, doc: 'acs-housing' },
  { source: 'us-cpi', collection: US_INDICATORS_COLLECTION, doc: 'bls-cpi' }
];

const iso = (value?: { toDate: () => Date }): string | null =>
  value ? value.toDate().toISOString() : null;

export default defineEventHandler(async (event): Promise<EconomicsSourceStatus[]> => {
  await verifyAdmin(event);
  const db = useAdminFirestore();
  try {
    const snaps = await db.getAll(
      ...SOURCES.map(({ collection, doc }) => db.collection(collection).doc(doc))
    );
    return SOURCES.map(({ source }, i) => {
      const data = (snaps[i]?.exists ? snaps[i].data() : {}) as MetaDoc;
      return {
        source,
        month:
          data.latest?.month ??
          data.month ??
          data.latestMonth ??
          (data.year === undefined ? null : String(data.year)),
        updatedAt: iso(data.updatedAt),
        lastError: data.lastError ?? null,
        lastErrorAt: iso(data.lastErrorAt)
      };
    });
  } catch {
    throw createError({ statusCode: 500, statusMessage: 'Failed to load sync status.' });
  }
});
