// SERVER-ONLY: imports the ~120 KB generated lookup (shared/data/uk-geo.json). Never import this
// from app/** code; the browser-side seeder uses gbRegions.ts instead.
//
// Resolves a UK place name, postcode outcode or full postcode to its GSS code, upper-tier area
// and region with no network call (openspec uk-geo-economics-ingestion, design D3).
import geoData from '../data/uk-geo.json';
import { normalisePlaceKey, NORTHERN_IRELAND_GSS } from './gbRegions';
import type { UkGeoData, UkGeoLevel } from './gbRegions';

const geo = geoData as UkGeoData;

export type UkLocation = {
  name: string;
  gss: string;
  level: UkGeoLevel;
  /** The upper-tier area (county or unitary) a district belongs to, for rent fallback. */
  ctyuaGss: string | null;
  regionGss: string | null;
  regionName: string | null;
};

const OUTCODE = /^[A-Z]{1,2}\d[A-Z\d]?$/;
const FULL_POSTCODE = /^([A-Z]{1,2}\d[A-Z\d]?)\s*\d[A-Z]{2}$/;

const NORTHERN_IRELAND: UkLocation = {
  name: 'Northern Ireland',
  gss: NORTHERN_IRELAND_GSS,
  level: 'region',
  ctyuaGss: null,
  regionGss: NORTHERN_IRELAND_GSS,
  regionName: 'Northern Ireland'
};

const regionName = (gss: string | null): string | null => (gss ? (geo.regions[gss] ?? null) : null);

// "CV34 4AB", "cv344ab" and "CV34" all give "CV34"
const toOutcode = (input: string): string | null => {
  const compact = input.toUpperCase().replace(/\s+/g, ' ').trim();
  if (OUTCODE.test(compact)) {
    return compact;
  }
  return FULL_POSTCODE.exec(compact)?.[1] ?? null;
};

const fromOutcode = (outcode: string): UkLocation | null => {
  // Northern Ireland postcodes aren't in the (GB-only, OGL) source, but every BT outcode is NI
  if (outcode.startsWith('BT')) {
    return NORTHERN_IRELAND;
  }
  const ladGss = geo.outcodes[outcode];
  const lad = ladGss ? geo.lads[ladGss] : undefined;
  if (!ladGss || !lad) {
    return null;
  }
  return {
    name: lad.name,
    gss: ladGss,
    level: 'lad',
    ctyuaGss: lad.ctyua,
    regionGss: lad.rgn,
    regionName: regionName(lad.rgn)
  };
};

const fromPlace = (input: string): UkLocation | null => {
  const key = normalisePlaceKey(input);
  // own keys only: "constructor" or "toString" must not resolve through Object.prototype
  const place = Object.hasOwn(geo.places, key) ? geo.places[key] : undefined;
  if (!place) {
    return null;
  }
  const lad = place.level === 'lad' ? geo.lads[place.gss] : undefined;
  return {
    name: place.name,
    gss: place.gss,
    level: place.level,
    ctyuaGss: lad?.ctyua ?? (place.level === 'ctyua' ? place.gss : null),
    regionGss: place.rgn,
    regionName: regionName(place.rgn)
  };
};

/** A UK place name, outcode or postcode → its geography, or null when it isn't recognised. */
export const resolveUkLocation = (input: string | null | undefined): UkLocation | null => {
  const trimmed = input?.trim();
  if (!trimmed) {
    return null;
  }
  const outcode = toOutcode(trimmed);
  return (outcode ? fromOutcode(outcode) : null) ?? fromPlace(trimmed);
};

/** Every county and unitary authority GSS code in the lookup (the explorer's area map). */
export const UK_CTYUA_CODES: ReadonlySet<string> = new Set(
  Object.values(geo.lads).map((lad) => lad.ctyua)
);
