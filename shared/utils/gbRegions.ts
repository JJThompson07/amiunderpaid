// The GB regions ASHE Table 15 publishes occupation pay for, and the shape of the static UK
// location lookup (openspec uk-geo-economics-ingestion, design D1/D3). Kept apart from ukGeo.ts so
// the browser-side Table 15 parser can use the region table without bundling the lookup JSON.

export type GbRegion = { gss: string; name: string };

// Table 15's region names → GSS code and display name. Wales and Scotland are published as
// regions in their own right. Northern Ireland isn't in Table 15 at all.
export const GB_REGIONS: Record<string, GbRegion> = {
  'North East': { gss: 'E12000001', name: 'North East' },
  'North West': { gss: 'E12000002', name: 'North West' },
  'Yorkshire and The Humber': { gss: 'E12000003', name: 'Yorkshire and The Humber' },
  'East Midlands': { gss: 'E12000004', name: 'East Midlands' },
  'West Midlands': { gss: 'E12000005', name: 'West Midlands' },
  East: { gss: 'E12000006', name: 'East of England' },
  London: { gss: 'E12000007', name: 'London' },
  'South East': { gss: 'E12000008', name: 'South East' },
  'South West': { gss: 'E12000009', name: 'South West' },
  Wales: { gss: 'W92000004', name: 'Wales' },
  Scotland: { gss: 'S92000003', name: 'Scotland' }
};

export const NORTHERN_IRELAND_GSS = 'N92000002';

const normaliseRegionKey = (name: string): string => name.toLowerCase().replace(/\s+/g, ' ').trim();

const ASHE_REGION_NAMES = new Map(
  Object.entries(GB_REGIONS).map(([asheName, region]) => [region.gss, asheName])
);

/**
 * The 12 UK regions and nations a consumer picks "Where you work" and "Where you live" from
 * (openspec money-and-place, design 1): the 11 GB regions plus Northern Ireland, in ONS order,
 * with their display names ("East of England", not ASHE's "East"). Browser-safe, unlike ukGeo.ts.
 */
export const UK_REGIONS = [
  ...Object.values(GB_REGIONS),
  { gss: NORTHERN_IRELAND_GSS, name: 'Northern Ireland' }
] as const satisfies readonly GbRegion[];

export type UkRegion = (typeof UK_REGIONS)[number];
export type UkRegionGss = UkRegion['gss'];

export const UK_REGION_BY_GSS: ReadonlyMap<string, GbRegion> = new Map(
  UK_REGIONS.map((region) => [region.gss, region])
);

const UK_REGION_BY_KEY: ReadonlyMap<string, GbRegion> = new Map(
  UK_REGIONS.map((region) => [normaliseRegionKey(region.name), region])
);

/** True when the value is one of the 12 region GSS codes. */
export const isUkRegionGss = (value: unknown): value is string =>
  typeof value === 'string' && UK_REGION_BY_GSS.has(value);

/** The region for a GSS code, or null when it isn't one of the 12. */
export const ukRegionByGss = (gss: string | null | undefined): GbRegion | null =>
  (gss && UK_REGION_BY_GSS.get(gss)) || null;

/** The region for its display name, case and spacing ignored ("south east"), or null. */
export const ukRegionByName = (name: string | null | undefined): GbRegion | null =>
  (typeof name === 'string' && UK_REGION_BY_KEY.get(normaliseRegionKey(name))) || null;

/** A GB region's name as ASHE publishes it ("East", not "East of England"), or null. */
export const asheRegionName = (regionGss: string | null | undefined): string | null =>
  (regionGss && ASHE_REGION_NAMES.get(regionGss)) || null;

/**
 * ASHE Table 15 (occupation × region) lives in its own collection, one doc per year, region and
 * SOC code, id `uk-<region GSS>-<SOC>-<year>-year`: a new year adds docs, re-uploading a year
 * (provisional → revised) overwrites it, and each year deletes on its own.
 */
export const REGIONAL_OCCUPATION_COLLECTION = 'uk_regional_occupation_benchmarks';

/** The deterministic Table 15 doc id. */
export const regionalOccupationDocId = (record: {
  geo_code?: string;
  id_code?: string;
  year: number;
  period: string;
}): string =>
  `uk-${record.geo_code}-${record.id_code}-${record.year}-${record.period}`.toLowerCase();

export type UkGeoLevel = 'country' | 'region' | 'area' | 'ctyua' | 'lad';

export type UkGeoPlace = {
  name: string;
  gss: string;
  level: UkGeoLevel;
  /** Null for the UK, GB, England and "England and Wales", which span several regions. */
  rgn: string | null;
};

export type UkGeoLad = { name: string; ctyua: string; rgn: string };

export type UkGeoData = {
  version: string;
  regions: Record<string, string>;
  lads: Record<string, UkGeoLad>;
  places: Record<string, UkGeoPlace>;
  /** Outcode → its majority local authority district. */
  outcodes: Record<string, string>;
};

/**
 * The lookup key for a place name: case, "&", hyphens, punctuation, a trailing "UA" and extra
 * spaces don't matter, so "Stockton-on-Tees UA" and "stockton on tees" share a key.
 */
export const normalisePlaceKey = (input: string): string =>
  input
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[-‐–—]/g, ' ')
    .replace(/[.,'’()]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/ ua$/, '');
