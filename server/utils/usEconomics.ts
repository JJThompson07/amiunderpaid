// US geo-economics read models (openspec us-take-home-living, design Decision 2): a state's
// newest Census rent and home value, and its Census division's CPI, from the docs
// usEconomicsSync.ts writes. Each read is one equality query, cached for 6 hours in a bounded
// FIFO cache like the UK reads in economics.ts; a Firestore failure throws (the caller decides
// what to show) and isn't cached.
import { divisionForState } from '../../shared/utils/usDivisions';
import type { UsDivision } from '../../shared/utils/usDivisions';
import { usStateByCode } from '../../shared/utils/usStates';
import { useAdminFirestore } from './firebase';
import { US_CPI_COLLECTION, US_HOUSING_COLLECTION } from './usEconomicsSync';
import type { CpiMonth } from './usEconomicsSync';

export const US_ECONOMICS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
// 51 states + 9 divisions + the all-states rents read: everything fits, so nothing is evicted
// in normal use; the cap only bounds memory against unexpected keys
export const US_ECONOMICS_CACHE_MAX_ENTRIES = 64;

export type UsStateFigure = { year: number; average: number };

export type UsDivisionCpi = {
  divisionId: string;
  divisionName: string;
  seriesId: string;
  states: string[];
  series: CpiMonth[];
  latest: CpiMonth | null;
};

export type UsGeoEconomics = {
  stateCode: string;
  stateName: string;
  rent: UsStateFigure | null;
  homeValue: UsStateFigure | null;
  cpi: {
    divisionId: string;
    divisionName: string;
    states: string[];
    month: string;
    index: number;
    /** % change from the same month a year earlier, or null when that month is missing. */
    annualChangePct: number | null;
  } | null;
  sources: string[];
};

const SOURCES = [
  'Census Bureau American Community Survey 1-year (B25064, B25077)',
  'BLS Consumer Price Index for All Urban Consumers (CPI-U), Census divisions'
];

const cache = new Map<string, { value: unknown; expiresAt: number }>();

/** Test hook. */
export const clearUsEconomicsCache = (): void => {
  cache.clear();
};

/** Test hook. */
export const usEconomicsCacheSize = (): number => cache.size;

const cached = async <T>(key: string, load: () => Promise<T>): Promise<T> => {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.expiresAt > now) {
    return hit.value as T;
  }
  const value = await load();
  for (const [entryKey, entry] of cache) {
    if (entry.expiresAt <= now) {
      cache.delete(entryKey);
    }
  }
  cache.delete(key);
  // FIFO: Maps iterate in insertion order, so the first key is the oldest write
  while (cache.size >= US_ECONOMICS_CACHE_MAX_ENTRIES) {
    cache.delete(cache.keys().next().value as string);
  }
  cache.set(key, { value, expiresAt: now + US_ECONOMICS_CACHE_TTL_MS });
  return value;
};

const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

type HousingDoc = {
  stateCode?: unknown;
  year?: unknown;
  medianGrossRent?: unknown;
  medianHomeValue?: unknown;
};

/** The newest year with a usable figure, per field, so one damaged doc doesn't hide both. */
const newestFigure = (
  docs: HousingDoc[],
  field: 'medianGrossRent' | 'medianHomeValue'
): UsStateFigure | null =>
  docs.reduce<UsStateFigure | null>((best, doc) => {
    const value = doc[field];
    if (!Number.isInteger(doc.year) || !isPositive(value)) {
      return best;
    }
    const year = doc.year as number;
    return !best || year > best.year ? { year, average: value } : best;
  }, null);

const isCpiMonth = (value: unknown): value is CpiMonth => {
  const point = value as Partial<CpiMonth> | null;
  return (
    typeof point?.month === 'string' &&
    /^\d{4}-(0[1-9]|1[0-2])$/.test(point.month) &&
    isPositive(point.index)
  );
};

const loadDivision = async (division: UsDivision): Promise<UsDivisionCpi> => {
  const snap = await useAdminFirestore()
    .collection(US_CPI_COLLECTION)
    .where('divisionId', '==', division.id)
    .get();
  const byMonth = new Map<string, CpiMonth>();
  for (const doc of snap.docs) {
    const months = (doc.data() as { months?: unknown }).months;
    for (const point of Array.isArray(months) ? months : []) {
      if (isCpiMonth(point)) {
        byMonth.set(point.month, { month: point.month, index: point.index });
      }
    }
  }
  const series = [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
  return {
    divisionId: division.id,
    divisionName: division.name,
    seriesId: division.id,
    states: [...division.states],
    series,
    latest: series.at(-1) ?? null
  };
};

/**
 * The state's Census division and its monthly CPI, oldest first (from December 2017), for "Your
 * pay vs prices". Null for anything but one of the 51 state codes; an empty series when nothing
 * is stored yet.
 */
export const getUsDivisionCpiSeries = async (stateCode: string): Promise<UsDivisionCpi | null> => {
  const division = divisionForState(stateCode);
  return division ? cached(`cpi|${division.id}`, () => loadDivision(division)) : null;
};

const annualChange = (series: CpiMonth[], latest: CpiMonth): number | null => {
  const [year, month] = latest.month.split('-');
  const yearAgo = series.find((point) => point.month === `${Number(year) - 1}-${month}`);
  return yearAgo ? Math.round((latest.index / yearAgo.index - 1) * 1000) / 10 : null;
};

const loadHousing = async (stateCode: string): Promise<HousingDoc[]> => {
  const snap = await useAdminFirestore()
    .collection(US_HOUSING_COLLECTION)
    .where('stateCode', '==', stateCode)
    .get();
  return snap.docs.map((doc) => doc.data() as HousingDoc);
};

const housingFor = (stateCode: string): Promise<HousingDoc[]> =>
  cached(`housing|${stateCode}`, () => loadHousing(stateCode));

/**
 * A `US-` state code → its newest stored median gross rent, or null (none stored, or not one of
 * the 51 codes). Reads only that state's housing docs, cached (openspec us-job-comparisons).
 */
export const getUsStateRent = async (stateCode: string): Promise<UsStateFigure | null> => {
  const state = usStateByCode(stateCode);
  return state ? newestFigure(await housingFor(state.code), 'medianGrossRent') : null;
};

/**
 * A `US-` state code → its newest stored rent and home value and its division's latest CPI, each
 * null when not stored. Null for anything but one of the 51 codes.
 */
export const getUsGeoEconomics = async (stateCode: string): Promise<UsGeoEconomics | null> => {
  const state = usStateByCode(stateCode);
  if (!state) {
    return null;
  }
  const [housing, division] = await Promise.all([
    housingFor(state.code),
    getUsDivisionCpiSeries(state.code)
  ]);
  const latest = division?.latest ?? null;
  return {
    stateCode: state.code,
    stateName: state.name,
    rent: newestFigure(housing, 'medianGrossRent'),
    homeValue: newestFigure(housing, 'medianHomeValue'),
    cpi:
      division && latest
        ? {
            divisionId: division.divisionId,
            divisionName: division.divisionName,
            states: division.states,
            month: latest.month,
            index: latest.index,
            annualChangePct: annualChange(division.series, latest)
          }
        : null,
    sources: SOURCES
  };
};

/**
 * Every state's newest stored rent, by state code, in one query (the regions ranking, design
 * Decision 2). A state with no usable figure is left out.
 */
export const getAllUsStateRents = async (): Promise<ReadonlyMap<string, UsStateFigure>> =>
  cached('rents|all', async () => {
    const snap = await useAdminFirestore().collection(US_HOUSING_COLLECTION).get();
    const byState = new Map<string, HousingDoc[]>();
    for (const doc of snap.docs) {
      const data = doc.data() as HousingDoc;
      if (typeof data.stateCode === 'string' && usStateByCode(data.stateCode)) {
        byState.set(data.stateCode, [...(byState.get(data.stateCode) ?? []), data]);
      }
    }
    const rents = new Map<string, UsStateFigure>();
    for (const [code, docs] of byState) {
      const rent = newestFigure(docs, 'medianGrossRent');
      if (rent) {
        rents.set(code, rent);
      }
    }
    return rents;
  });
