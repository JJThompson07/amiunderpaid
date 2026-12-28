// Where a job advert is (openspec jobs-and-salary-pages, design 3), from its free-text place name.
// SERVER-ONLY: it uses the UK geography lookup in ukGeo.ts.
//
// A place that resolves wins, even when the advert also says remote or hybrid ("London (hybrid,
// remote)" means going into London). Only an advert with no place we can find and a remote word
// counts as remote. Country-wide names ("England", "United Kingdom", "United States") have no
// region, so they and anything unrecognised can't be placed.
//
// US adverts (openspec us-job-comparisons) are placed in one of the 50 states or DC: Jooble names
// most as "City, ST". US territories aren't places (10a), so "San Juan, PR" can't be placed.
import type { AdvertPlace } from '../../../shared/utils/jobComparison';
import { ukRegionByGss } from '../../../shared/utils/gbRegions';
import { resolveUkLocation } from '../../../shared/utils/ukGeo';
import {
  type UsState,
  usStateByAbbr,
  usStateByCode,
  usStateByName
} from '../../../shared/utils/usStates';

const REMOTE = /\b(remote|work(ing)? from home|wfh|home[- ]?based)\b/i;
// "Reading, Berkshire", "Bristol (Hybrid)", "Hybrid - Manchester", "Leeds / Remote"
const SEPARATORS = /[,/()|;]|\s[-–—]\s/;

const ukRegionOf = (candidate: string): AdvertPlace | null => {
  const region = ukRegionByGss(resolveUkLocation(candidate)?.regionGss);
  return region ? { kind: 'region', region: { gss: region.gss, name: region.name } } : null;
};

// "Washington, DC", "Washington DC", "Washington, D.C." or a bare "DC": never Washington state
const DC = /\bwashington[,\s]+d\.?\s?c\b|^d\.?\s?c\.?$/i;
// "TX" or "TX 78701": a USPS code, with or without a ZIP code after it
const ABBR_WITH_ZIP = /^([A-Z]{2})(?:\s+\d{5}(?:-\d{4})?)?$/;

const usStateOf = (candidate: string): UsState | null => {
  const abbr = ABBR_WITH_ZIP.exec(candidate)?.[1];
  return (abbr ? usStateByAbbr(abbr) : null) ?? usStateByName(candidate);
};

const asRegion = (state: UsState | null): AdvertPlace | null =>
  state ? { kind: 'region', region: { gss: state.code, name: state.name } } : null;

/** A US advert's state: right to left, so "Kansas City, MO" is Missouri, not Kansas. */
const usPlaceOf = (whole: string, parts: string[]): AdvertPlace | null => {
  if (DC.test(whole)) {
    return asRegion(usStateByCode('US-DC'));
  }
  for (const candidate of [...parts].reverse()) {
    const place = candidate ? asRegion(usStateOf(candidate)) : null;
    if (place) {
      return place;
    }
  }
  return null;
};

const ukPlaceOf = (whole: string, parts: string[]): AdvertPlace | null => {
  for (const candidate of [whole, ...parts]) {
    const place = candidate ? ukRegionOf(candidate) : null;
    if (place) {
      return place;
    }
  }
  return null;
};

/** An advert's place name → its UK region or US state, remote, or unresolved. */
export const resolveAdvertPlace = (
  locationName: string | null | undefined,
  country: 'UK' | 'USA' = 'UK'
): AdvertPlace => {
  const whole = locationName?.trim() ?? '';
  if (!whole) {
    return { kind: 'unresolved' };
  }
  const parts = whole.split(SEPARATORS).map((part) => part.trim());
  const place = country === 'USA' ? usPlaceOf(whole, [whole, ...parts]) : ukPlaceOf(whole, parts);
  if (place) {
    return place;
  }
  return REMOTE.test(whole) ? { kind: 'remote' } : { kind: 'unresolved' };
};
