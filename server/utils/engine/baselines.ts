// Benchmark baselines for the engine (openspec server-side-mca-engine, design D3). Read from
// Firestore, the source of truth (Algolia's regional index only keeps the newest year), with
// equality-only filters so no composite index is needed, pinned to one data year, and cached
// in a bounded in-memory map.
import { pinToSingleYear } from '~~/shared/utils/benchmarkYear';
import type { PercentileData } from '~~/shared/utils/types';
import { useAdminFirestore } from '../firebase';
import type { EngineCountry, MacroBaselines, MicroBaselines } from './types';

type BenchmarkDoc = {
  title?: string;
  year?: number;
  salary?: number;
  avg_salary?: number;
  salary_10_pt?: number;
  salary_25_pt?: number;
  salary_75_pt?: number;
  salary_90_pt?: number;
};

type Filter = [field: string, value: string];

const NATIONAL = 'salary_benchmarks';
const REGIONAL = 'regional_salary_benchmarks';
// The all-occupations record: UK national is titled "All Employees", while UK regional records
// (ASHE Table 7.7a) are titled "All" (the source of the always-1.0 regional modifier bug);
// the USA uses SOC 00-0000 in both collections
const ALL_ROLES: Record<EngineCountry, { national: Filter[]; regional: Filter[] }> = {
  UK: {
    national: [
      ['searchTitle', 'all employees'],
      ['searchLocation', 'united kingdom']
    ],
    regional: [['searchTitle', 'all']]
  },
  USA: { national: [['id_code', '00-0000']], regional: [['id_code', '00-0000']] }
};

export const BASELINE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export const BASELINE_CACHE_MAX_ENTRIES = 2000;

const cache = new Map<string, { value: unknown; expiresAt: number }>();

/** Test hook. */
export const clearBaselineCache = (): void => {
  cache.clear();
};

/** Test hook. */
export const baselineCacheSize = (): number => cache.size;

const writeCache = (key: string, value: unknown, now: number): void => {
  for (const [entryKey, entry] of cache) {
    if (entry.expiresAt <= now) {
      cache.delete(entryKey);
    }
  }
  cache.delete(key);
  // FIFO: Maps iterate in insertion order, so the first key is the oldest write
  while (cache.size >= BASELINE_CACHE_MAX_ENTRIES) {
    cache.delete(cache.keys().next().value as string);
  }
  cache.set(key, { value, expiresAt: now + BASELINE_CACHE_TTL_MS });
};

// Only successful loads are cached, so a transient Firestore error isn't remembered for 6h
const cached = async <T>(key: string, load: () => Promise<T>): Promise<T> => {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.expiresAt > now) {
    return hit.value as T;
  }
  const value = await load();
  writeCache(key, value, Date.now());
  return value;
};

const toPercentiles = (doc: BenchmarkDoc): PercentileData => ({
  mean: doc.avg_salary || doc.salary || 0,
  p10: doc.salary_10_pt || null,
  p25: doc.salary_25_pt || null,
  p50: doc.salary || 0,
  p75: doc.salary_75_pt || null,
  p90: doc.salary_90_pt || null
});

const queryDocs = async (
  collectionName: string,
  country: EngineCountry,
  filters: Filter[]
): Promise<BenchmarkDoc[]> => {
  let query: FirebaseFirestore.Query = useAdminFirestore()
    .collection(collectionName)
    .where('country', '==', country);
  for (const [field, value] of filters) {
    query = query.where(field, '==', value);
  }
  const snapshot = await query.get();
  return snapshot.docs.map((doc) => doc.data() as BenchmarkDoc);
};

// Newest year when no year is preferred; otherwise only that year (one data year per result)
const pickYear = (docs: BenchmarkDoc[], year?: number): BenchmarkDoc | null =>
  pinToSingleYear(docs, year)[0] ?? null;

const normaliseLocation = (location?: string | null): string =>
  location?.toLowerCase().trim() ?? '';

const logFailure = (kind: string, error: unknown): void => {
  // eslint-disable-next-line no-console -- a failed baseline read is recoverable but should stay visible
  console.warn(
    `[engine] ${kind} baseline read failed:`,
    error instanceof Error ? error.message : 'unknown error'
  );
};

/** The all-occupations baselines: national, plus the location's regional record when given. Null on failure. */
export const getMacroBaselines = async (
  country: EngineCountry,
  location?: string | null
): Promise<MacroBaselines> => {
  const region = normaliseLocation(location);
  try {
    return await cached(`macro|${country}|${region}`, async (): Promise<MacroBaselines> => {
      const { national, regional } = ALL_ROLES[country];
      const [nationalDocs, regionalDocs] = await Promise.all([
        queryDocs(NATIONAL, country, national),
        region
          ? queryDocs(REGIONAL, country, [...regional, ['searchLocation', region]])
          : Promise.resolve([])
      ]);

      const nationalDoc = pickYear(nationalDocs);
      // the regional figure is pinned to the national record's year so a score never mixes years
      const regionalDoc = pickYear(regionalDocs, nationalDoc?.year);
      return {
        macroNational: nationalDoc ? toPercentiles(nationalDoc) : null,
        macroRegional: regionalDoc ? toPercentiles(regionalDoc) : null,
        dataYear: nationalDoc?.year ?? null
      };
    });
  } catch (error) {
    // No hard-coded national median: without a real baseline the engine reports no score
    logFailure('macro', error);
    return { macroNational: null, macroRegional: null, dataYear: null };
  }
};

/** One occupation's baselines: national, plus the location's regional record when given. Null on failure. */
export const getMicroBaselines = async (
  country: EngineCountry,
  soc: string,
  location?: string | null
): Promise<MicroBaselines> => {
  const region = normaliseLocation(location);
  const code = String(soc).trim();
  try {
    return await cached(`micro|${country}|${code}|${region}`, async (): Promise<MicroBaselines> => {
      const [nationalDocs, regionalDocs] = await Promise.all([
        queryDocs(NATIONAL, country, [['id_code', code]]),
        region
          ? queryDocs(REGIONAL, country, [
              ['id_code', code],
              ['searchLocation', region]
            ])
          : Promise.resolve([])
      ]);

      const nationalDoc = pickYear(nationalDocs);
      const regionalDoc = pickYear(regionalDocs, nationalDoc?.year);
      return {
        microNational: nationalDoc ? toPercentiles(nationalDoc) : null,
        microRegional: regionalDoc ? toPercentiles(regionalDoc) : null,
        officialTitle: nationalDoc?.title ?? null,
        dataYear: nationalDoc?.year ?? null
      };
    });
  } catch (error) {
    logFailure('micro', error);
    return { microNational: null, microRegional: null, officialTitle: null, dataYear: null };
  }
};
