// Geo-economics read model (openspec uk-geo-economics-ingestion, design D5): a UK location's
// region, CPIH inflation, average private rent and (amiunderpaid-seo-funnel) average house price,
// from the docs economicsSync.ts writes. Used by
// the BenchmarkMyRole /v1/geo endpoint and the amiunderpaid SEO pages.
import { resolveUkLocation } from '~~/shared/utils/ukGeo';
import type { UkLocation } from '~~/shared/utils/ukGeo';
import { useAdminFirestore } from './firebase';
import { HOUSE_PRICES_COLLECTION, INDICATORS_COLLECTION, RENTS_COLLECTION } from './economicsSync';
import type { CpihPoint, HousePriceRecord, RentRecord } from './economicsSync';

export type AreaLevel = 'lad' | 'ctyua' | 'region' | 'country';
export type RentLevel = AreaLevel;

export type GeoEconomics = {
  location: UkLocation;
  cpih: (CpihPoint & { annualChangePct: number | null }) | null;
  /** The most specific area with a published rent, saying which area that is. */
  rent: {
    month: string;
    average: number;
    annualChangePct: number | null;
    gss: string;
    name: string;
    level: RentLevel;
  } | null;
  /** The most specific area with a UK HPI average price, saying which area that is. */
  housePrice: {
    month: string;
    average: number;
    gss: string;
    name: string;
    level: AreaLevel;
  } | null;
  sources: string[];
};

export const ECONOMICS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
// The UK has ~410 distinct place/district keys in all, so a cap below that is what bounds memory
export const ECONOMICS_CACHE_MAX_ENTRIES = 300;

const SOURCES = [
  'ONS CPIH index (L522, MM23)',
  'ONS Price Index of Private Rents (PIPR)',
  'HM Land Registry UK House Price Index',
  'Contains National Statistics data © Crown copyright and database right',
  'Contains HM Land Registry data © Crown copyright and database right'
];

const cache = new Map<string, { value: GeoEconomics; expiresAt: number }>();

/** Test hook. */
export const clearEconomicsCache = (): void => {
  cache.clear();
};

/** Test hook. */
export const economicsCacheSize = (): number => cache.size;

const writeCache = (key: string, value: GeoEconomics, now: number): void => {
  for (const [entryKey, entry] of cache) {
    if (entry.expiresAt <= now) {
      cache.delete(entryKey);
    }
  }
  cache.delete(key);
  // FIFO: Maps iterate in insertion order, so the first key is the oldest write
  while (cache.size >= ECONOMICS_CACHE_MAX_ENTRIES) {
    cache.delete(cache.keys().next().value as string);
  }
  cache.set(key, { value, expiresAt: now + ECONOMICS_CACHE_TTL_MS });
};

// Most specific first: the place itself, its upper-tier area, then its region. PIPR publishes no
// English counties or Scottish council areas, so those resolve to the region (Scotland). UK HPI
// does publish counties, so the same list finds a county's own house price
const areaCandidates = (location: UkLocation): { gss: string; level: AreaLevel }[] => {
  const own: AreaLevel =
    location.level === 'lad' || location.level === 'ctyua' || location.level === 'country'
      ? location.level
      : 'region';
  const candidates = [
    { gss: location.gss, level: own },
    ...(location.ctyuaGss ? [{ gss: location.ctyuaGss, level: 'ctyua' as const }] : []),
    ...(location.regionGss ? [{ gss: location.regionGss, level: 'region' as const }] : [])
  ];
  return candidates.filter(
    (candidate, i) => candidates.findIndex((other) => other.gss === candidate.gss) === i
  );
};

type CpihDoc = { latest?: CpihPoint; annualChangePct?: number | null };

const load = async (location: UkLocation): Promise<GeoEconomics> => {
  const db = useAdminFirestore();
  const candidates = areaCandidates(location);
  const [cpihSnap, ...areaSnaps] = await db.getAll(
    db.collection(INDICATORS_COLLECTION).doc('cpih'),
    ...candidates.map((candidate) => db.collection(RENTS_COLLECTION).doc(candidate.gss)),
    ...candidates.map((candidate) => db.collection(HOUSE_PRICES_COLLECTION).doc(candidate.gss))
  );
  const rentSnaps = areaSnaps.slice(0, candidates.length);
  const priceSnaps = areaSnaps.slice(candidates.length);

  const cpihDoc = cpihSnap?.exists ? (cpihSnap.data() as CpihDoc) : null;
  const found = rentSnaps.findIndex((snap) => snap.exists);
  const rentDoc = found === -1 ? null : (rentSnaps[found]!.data() as RentRecord);
  const priceFound = priceSnaps.findIndex((snap) => snap.exists);
  const priceDoc = priceFound === -1 ? null : (priceSnaps[priceFound]!.data() as HousePriceRecord);

  return {
    location,
    cpih: cpihDoc?.latest
      ? { ...cpihDoc.latest, annualChangePct: cpihDoc.annualChangePct ?? null }
      : null,
    rent: rentDoc
      ? {
          month: rentDoc.month,
          average: rentDoc.average,
          annualChangePct: rentDoc.annualChangePct ?? null,
          gss: rentDoc.gss,
          name: rentDoc.name,
          level: candidates[found]!.level
        }
      : null,
    housePrice: priceDoc
      ? {
          month: priceDoc.month,
          average: priceDoc.averagePrice,
          gss: priceDoc.gss,
          name: priceDoc.name,
          level: candidates[priceFound]!.level
        }
      : null,
    sources: SOURCES
  };
};

/**
 * A UK place name, outcode or postcode → its geo-economics, or null when it isn't recognised.
 * A Firestore failure throws (the caller answers 503) and isn't cached.
 */
export const getGeoEconomics = async (input: string): Promise<GeoEconomics | null> => {
  const location = resolveUkLocation(input);
  if (!location) {
    return null;
  }
  // keyed by name too: "Warwick" and "CV34" share a GSS code but report their own name
  const key = `${location.gss}|${location.name}`;
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.value;
  }
  const value = await load(location);
  writeCache(key, value, Date.now());
  return value;
};

export type CpihSeries = { series: CpihPoint[]; latest: CpihPoint | null };

let cpihSeriesCache: { value: CpihSeries; expiresAt: number } | null = null;

/** Test hook. */
export const clearCpihSeriesCache = (): void => {
  cpihSeriesCache = null;
};

const isCpihPoint = (value: unknown): value is CpihPoint => {
  const point = value as Partial<CpihPoint> | null;
  return (
    typeof point?.month === 'string' &&
    /^\d{4}-(0[1-9]|1[0-2])$/.test(point.month) &&
    typeof point.index === 'number' &&
    Number.isFinite(point.index) &&
    point.index > 0
  );
};

/**
 * The stored monthly CPIH series and its latest point (openspec money-and-place), for "Your pay vs
 * prices". Malformed points are left out; a missing doc gives an empty series. Cached like the
 * other economics reads; a Firestore failure throws and isn't cached.
 */
export const getCpihSeries = async (): Promise<CpihSeries> => {
  const now = Date.now();
  if (cpihSeriesCache && cpihSeriesCache.expiresAt > now) {
    return cpihSeriesCache.value;
  }
  const snap = await useAdminFirestore().collection(INDICATORS_COLLECTION).doc('cpih').get();
  const data = snap.exists ? (snap.data() as { series?: unknown; latest?: unknown }) : {};
  const value: CpihSeries = {
    series: (Array.isArray(data.series) ? data.series : [])
      .filter(isCpihPoint)
      .map((point) => ({ month: point.month, index: point.index }))
      .sort((a, b) => a.month.localeCompare(b.month)),
    latest: isCpihPoint(data.latest) ? { month: data.latest.month, index: data.latest.index } : null
  };
  cpihSeriesCache = { value, expiresAt: now + ECONOMICS_CACHE_TTL_MS };
  return value;
};
