// Benchmark baselines for the engine (openspec server-side-mca-engine, design D3). Read from
// Firestore, the source of truth (Algolia's regional index only keeps the newest year), with
// equality-only filters so no composite index is needed, pinned to one data year, and cached
// in a bounded in-memory map. UK regional occupation pay comes from ASHE Table 15 through a
// cascade with a stated basis (openspec uk-geo-economics-ingestion, design D2).
import {
  asheRegionName,
  GB_REGIONS,
  REGIONAL_OCCUPATION_COLLECTION
} from '~~/shared/utils/gbRegions';
import { resolveUkLocation } from '~~/shared/utils/ukGeo';
import { usStateByName } from '~~/shared/utils/usStates';
import { pinToSingleYear } from '~~/shared/utils/benchmarkYear';
import type { PercentileData } from '~~/shared/utils/types';
import { useAdminFirestore } from '../firebase';
import { singleFlight } from '../singleFlight';
import type { EngineCountry, MacroBaselines, MicroBaselines, RegionalBasis } from './types';

type BenchmarkDoc = {
  id_code?: string;
  title?: string;
  /** Regional docs: the place, lower-cased (a US state's name, e.g. `california`). */
  searchLocation?: string;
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
/**
 * Room for every UK job in every region at once (openspec paths-unlock: a whole Define Your Path
 * tree is priced in one go): 412 jobs × 12 places is 4,944 results, plus their shared reads (412
 * national and about 104 × 12 parent-group ones), with the rest for US jobs and states.
 */
export const BASELINE_CACHE_MAX_ENTRIES = 10_000;

const cache = new Map<string, { value: unknown; expiresAt: number }>();

/** Test hook. */
export const clearBaselineCache = (): void => {
  cache.clear();
};

/** Test hook. */
export const baselineCacheSize = (): number => cache.size;

/** Test hook: cached results, leaving out the shared raw reads behind them. */
export const baselineResultCount = (): number =>
  [...cache.keys()].filter((key) => !key.startsWith('docs|')).length;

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

/**
 * One read shared by every caller: cached once it lands, and joined while in flight, so sibling
 * jobs priced in the same wave read their parent group once (openspec paths-unlock).
 */
const sharedRead = <T>(key: string, load: () => Promise<T>): Promise<T> =>
  cached(key, () => singleFlight(`baseline|${key}`, load));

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
      const regionalAt = (name: string): Promise<BenchmarkDoc[]> =>
        queryDocs(REGIONAL, country, [...regional, ['searchLocation', name]]);
      const [nationalDocs, exactDocs] = await Promise.all([
        queryDocs(NATIONAL, country, national),
        region ? regionalAt(region) : Promise.resolve([])
      ]);
      // A UK postcode, outcode, district or "East of England" has no record under its own name:
      // fall back to its GB region under the name ASHE publishes it as ("east"). Northern
      // Ireland isn't a GB region, so a BT postcode falls back to "northern ireland", the name
      // its record is stored under (as in liveCascade.ts)
      const resolved =
        country === 'UK' && region && !exactDocs.length ? resolveUkLocation(region) : null;
      const ukRegion = (asheRegionName(resolved?.regionGss) ?? resolved?.regionName)?.toLowerCase();
      const regionalDocs = ukRegion && ukRegion !== region ? await regionalAt(ukRegion) : exactDocs;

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

// Table 15 publishes occupation pay for these 11 regions only (not Northern Ireland)
const TABLE_15_REGIONS = new Set(Object.values(GB_REGIONS).map((region) => region.gss));

const hasPublishedSpread = (doc: BenchmarkDoc): boolean =>
  [doc.salary_10_pt, doc.salary_25_pt, doc.salary_75_pt, doc.salary_90_pt].filter(Boolean).length >=
  2;

// The national occupation distribution moved to a regional median. Table 15 publishes no
// percentiles at 4-digit SOC, and a median alone would score every salary at the 50th
// percentile, so the spread comes from the national record and the level from the region
const scaleNational = (
  national: PercentileData,
  median: number,
  mean: number | null
): PercentileData => {
  const ratio = median / national.p50;
  const scale = (value: number | null): number | null => (value ? Math.round(value * ratio) : null);
  return {
    mean: mean ?? Math.round(national.mean * ratio),
    p10: scale(national.p10),
    p25: scale(national.p25),
    p50: median,
    p75: scale(national.p75),
    p90: scale(national.p90)
  };
};

type UkRegionalDocs = {
  national: BenchmarkDoc;
  regional: BenchmarkDoc | null;
  parentRegional: BenchmarkDoc | null;
  parentNational: BenchmarkDoc | null;
};

type UkRegional = { microRegional: PercentileData | null; regionalBasis: RegionalBasis };

const NO_REGIONAL: UkRegional = { microRegional: null, regionalBasis: 'national' };

// Design D2's cascade, first match wins. Every doc is already pinned to the national year
const ukRegionalCascade = ({
  national,
  regional,
  parentRegional,
  parentNational
}: UkRegionalDocs): UkRegional => {
  const nationalData = toPercentiles(national);
  const nationalMedian = national.salary;

  // 1. published regional median
  if (regional?.salary) {
    const microRegional =
      hasPublishedSpread(regional) || !nationalMedian
        ? toPercentiles(regional)
        : scaleNational(nationalData, regional.salary, regional.avg_salary ?? null);
    return { microRegional, regionalBasis: 'regional' };
  }
  // 2. regional mean × the occupation's national median/mean ratio
  if (regional?.avg_salary && nationalMedian && national.avg_salary) {
    const median = Math.round(regional.avg_salary * (nationalMedian / national.avg_salary));
    return {
      microRegional: scaleNational(nationalData, median, regional.avg_salary),
      regionalBasis: 'regional-estimated'
    };
  }
  // 3. the parent 3-digit group's regional median × the national 4-digit/3-digit ratio
  if (parentRegional?.salary && parentNational?.salary && nationalMedian) {
    const median = Math.round(parentRegional.salary * (nationalMedian / parentNational.salary));
    return {
      microRegional: scaleNational(nationalData, median, null),
      regionalBasis: 'regional-parent'
    };
  }
  // 4. none: the scorer uses national ÷ the all-roles regional modifier
  return NO_REGIONAL;
};

/**
 * One UK occupation's pay in one GB region through the Table 15 cascade, with its basis. A region
 * Table 15 doesn't publish (Northern Ireland, or no region) reads no regional records and reports
 * `basis: 'national'`. `year` pins every record to that ASHE year instead of the newest (the
 * Living costs pay change compares with the previous year). Throws on a Firestore failure;
 * getMicroBaselines turns that into nulls.
 */
export const getRegionalOccupationPay = async (
  soc: string,
  regionGss: string | null,
  year?: number
): Promise<MicroBaselines> => {
  const code = String(soc).trim();
  const region = regionGss && TABLE_15_REGIONS.has(regionGss) ? regionGss : null;
  // SOC 2020 is strictly hierarchical: a 4-digit code's first 3 digits are its parent group
  const parent = code.length === 4 ? code.slice(0, 3) : null;
  // each query is shared: a parent group's records serve all its jobs, and a job's national
  // records every region
  const atRegion = (occupation: string): Promise<BenchmarkDoc[]> =>
    sharedRead(`docs|UK|regional-occupation|${occupation}|${region!}`, () =>
      queryDocs(REGIONAL_OCCUPATION_COLLECTION, 'UK', [
        ['id_code', occupation],
        ['geo_code', region!]
      ])
    );
  const national = (occupation: string): Promise<BenchmarkDoc[]> =>
    sharedRead(`docs|UK|national|${occupation}`, () =>
      queryDocs(NATIONAL, 'UK', [['id_code', occupation]])
    );

  return cached(
    `micro|UK|${code}|${region ?? ''}|${year ?? ''}`,
    async (): Promise<MicroBaselines> => {
      const [nationalDocs, regionalDocs, parentRegionalDocs, parentNationalDocs] =
        await Promise.all([
          national(code),
          region ? atRegion(code) : Promise.resolve([]),
          region && parent ? atRegion(parent) : Promise.resolve([]),
          region && parent ? national(parent) : Promise.resolve([])
        ]);

      const nationalDoc = pickYear(nationalDocs, year);
      const dataYear = nationalDoc?.year;
      // one data year per result: a step whose record is from another year falls through
      const { microRegional, regionalBasis } = nationalDoc
        ? ukRegionalCascade({
            national: nationalDoc,
            regional: pickYear(regionalDocs, dataYear),
            parentRegional: pickYear(parentRegionalDocs, dataYear),
            parentNational: pickYear(parentNationalDocs, dataYear)
          })
        : NO_REGIONAL;

      return {
        microNational: nationalDoc ? toPercentiles(nationalDoc) : null,
        microRegional,
        regionalBasis,
        officialTitle: nationalDoc?.title ?? null,
        dataYear: dataYear ?? null
      };
    }
  );
};

export type AllRolesByArea = {
  /** All-roles median annual pay by area GSS code (local authority, county, region or country). */
  areas: Record<string, number>;
  dataYear: number | null;
};

/**
 * UK all-roles median pay for every area ASHE Table 7.7a publishes, from the newest data year
 * only. Throws on a Firestore failure.
 */
export const getAllRolesByArea = (): Promise<AllRolesByArea> =>
  cached('all-roles-by-area|UK', async (): Promise<AllRolesByArea> => {
    const docs = pinToSingleYear(await queryDocs(REGIONAL, 'UK', ALL_ROLES.UK.regional));
    const areas: Record<string, number> = {};
    for (const doc of docs) {
      if (doc.id_code && doc.salary) {
        areas[doc.id_code] = doc.salary;
      }
    }
    return { areas, dataYear: docs.find((doc) => doc.year)?.year ?? null };
  });

/**
 * One occupation's baselines: national, plus the location's regional record when given. Null on
 * failure. `year` asks for one data year instead of the newest (the US living-costs pay change,
 * openspec us-take-home-living); the UK reads it through `getRegionalOccupationPay`.
 */
export const getMicroBaselines = async (
  country: EngineCountry,
  soc: string,
  location?: string | null,
  year?: number
): Promise<MicroBaselines> => {
  const region = normaliseLocation(location);
  const code = String(soc).trim();
  try {
    if (country === 'UK') {
      return await getRegionalOccupationPay(
        code,
        resolveUkLocation(location)?.regionGss ?? null,
        year
      );
    }
    const key = `micro|${country}|${code}|${region}${year === undefined ? '' : `|${year}`}`;
    return await cached(key, async (): Promise<MicroBaselines> => {
      const [nationalDocs, regionalDocs] = await Promise.all([
        queryDocs(NATIONAL, country, [['id_code', code]]),
        region
          ? queryDocs(REGIONAL, country, [
              ['id_code', code],
              ['searchLocation', region]
            ])
          : Promise.resolve([])
      ]);

      const nationalDoc = pickYear(nationalDocs, year);
      const regionalDoc = pickYear(regionalDocs, nationalDoc?.year ?? year);
      return {
        microNational: nationalDoc ? toPercentiles(nationalDoc) : null,
        microRegional: regionalDoc ? toPercentiles(regionalDoc) : null,
        officialTitle: nationalDoc?.title ?? null,
        dataYear: nationalDoc?.year ?? null
      };
    });
  } catch (error) {
    logFailure('micro', error);
    return {
      microNational: null,
      microRegional: null,
      ...(country === 'UK' ? { regionalBasis: 'national' as const } : {}),
      officialTitle: null,
      dataYear: null
    };
  }
};

/**
 * BLS median pay for one US job group in every state and DC, by `US-` state code, for the US
 * regions ranking (openspec us-take-home-living, design Decision 2): one query on each
 * collection instead of two per state, cached like the other baselines. Each state uses the
 * national figure's data year, so every row is the same year; a state with no figure for that
 * year (or none above zero) is left out, and the US-wide figure never stands in. Puerto Rico and
 * the other territories are left out. Throws on a Firestore failure.
 */
export const getUsOccupationPayByState = (soc: string): Promise<ReadonlyMap<string, number>> => {
  const code = String(soc).trim();
  return cached(`us-pay-by-state|${code}`, async (): Promise<ReadonlyMap<string, number>> => {
    const [nationalDocs, regionalDocs] = await Promise.all([
      queryDocs(NATIONAL, 'USA', [['id_code', code]]),
      queryDocs(REGIONAL, 'USA', [['id_code', code]])
    ]);
    const year = pickYear(nationalDocs)?.year;
    const byState = new Map<string, BenchmarkDoc[]>();
    for (const doc of regionalDocs) {
      const state = usStateByName(doc.searchLocation);
      if (state) {
        byState.set(state.code, [...(byState.get(state.code) ?? []), doc]);
      }
    }
    const pay = new Map<string, number>();
    for (const [stateCode, docs] of byState) {
      const p50 = pickYear(docs, year)?.salary ?? 0;
      if (Number.isFinite(p50) && p50 > 0) {
        pay.set(stateCode, p50);
      }
    }
    return pay;
  });
};
