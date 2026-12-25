// Where a job advert is (openspec jobs-and-salary-pages, design 3), from its free-text place name.
// SERVER-ONLY: it uses the UK geography lookup in ukGeo.ts.
//
// A place that resolves wins, even when the advert also says remote or hybrid ("London (hybrid,
// remote)" means going into London). Only an advert with no place we can find and a remote word
// counts as remote. Country-wide names ("England", "United Kingdom") have no region, so they and
// anything unrecognised can't be placed.
import type { AdvertPlace } from '../../../shared/utils/jobComparison';
import { ukRegionByGss } from '../../../shared/utils/gbRegions';
import { resolveUkLocation } from '../../../shared/utils/ukGeo';

const REMOTE = /\b(remote|work(ing)? from home|wfh|home[- ]?based)\b/i;
// "Reading, Berkshire", "Bristol (Hybrid)", "Hybrid - Manchester", "Leeds / Remote"
const SEPARATORS = /[,/()|;]|\s[-–—]\s/;

const regionOf = (candidate: string): AdvertPlace | null => {
  const region = ukRegionByGss(resolveUkLocation(candidate)?.regionGss);
  return region ? { kind: 'region', region: { gss: region.gss, name: region.name } } : null;
};

/** An advert's place name → its UK region, remote, or unresolved. */
export const resolveAdvertPlace = (locationName: string | null | undefined): AdvertPlace => {
  const whole = locationName?.trim() ?? '';
  if (!whole) {
    return { kind: 'unresolved' };
  }
  const candidates = [whole, ...whole.split(SEPARATORS).map((part) => part.trim())];
  for (const candidate of candidates) {
    const place = candidate ? regionOf(candidate) : null;
    if (place) {
      return place;
    }
  }
  return REMOTE.test(whole) ? { kind: 'remote' } : { kind: 'unresolved' };
};
