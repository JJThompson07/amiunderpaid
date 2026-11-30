// Widening a thin UK live sample (openspec reed-percentiles-and-geo-cascade, design D4). When the
// exact location's live search has fewer than MIN_LIVE_SAMPLE salaries, use a fresh cached entry
// for the same search at the location's region, else the fresh cached national entry scaled by
// the region's ONS all-roles median over the national one. Cache reads only: it never calls a
// provider, so the exact-location search the page already makes stays the only live call.
import type { Firestore } from 'firebase-admin/firestore';
import { readLiveCacheEntry } from './liveSearch';
import type { LiveSearch, LiveStats } from './liveSearch';
import { GB_REGIONS } from '~~/shared/utils/gbRegions';
import { resolveUkLocation } from '~~/shared/utils/ukGeo';

export const MIN_LIVE_SAMPLE = 10;

export type LiveBasis = 'exact' | 'regional-cache' | 'national-scaled';

/** A live sample as the engine holds it; `mean` is null for a doc written before it was stored. */
export type LiveSample = Omit<LiveStats, 'mean'> & { mean: number | null; stale?: boolean };

export type WidenedLive = LiveSample & { basis: LiveBasis };

export type CascadeDeps = {
  db: Firestore;
  /** The UK all-roles median for an ONS region name as the baselines store it, and nationally. */
  allRolesMedians: (regionKey: string) => Promise<{ regional: number; national: number } | null>;
};

// The baselines store a region under its ASHE name ("East", not "East of England");
// Northern Ireland, absent from Table 15, is stored under its own name
const ASHE_REGION_NAMES = new Map(
  Object.entries(GB_REGIONS).map(([asheName, region]) => [region.gss, asheName])
);

const sampleOf = (live: LiveSample | null): number => (live ? (live.sampleSize ?? live.count) : 0);

const scale = (value: number, ratio: number): number => Math.round(value * ratio);

/** Mean, percentiles and bucket values times `ratio`; bucket counts and the sample unchanged. */
export const scaleLive = (live: LiveStats, ratio: number): LiveStats => ({
  ...live,
  mean: scale(live.mean, ratio),
  histogram: Object.fromEntries(
    Object.entries(live.histogram).map(([value, count]) => [
      String(scale(Number(value), ratio)),
      count
    ])
  ),
  percentiles: live.percentiles
    ? {
        p10: scale(live.percentiles.p10, ratio),
        p25: scale(live.percentiles.p25, ratio),
        p50: scale(live.percentiles.p50, ratio),
        p75: scale(live.percentiles.p75, ratio),
        p90: scale(live.percentiles.p90, ratio)
      }
    : null
});

const withoutExpiry = ({ expiresAt: _, ...stats }: LiveStats & { expiresAt: number }): LiveStats =>
  stats;

/**
 * The live tier to score with, and which tier it came from. `exact` is the exact-location result
 * (null when there was none); the search must be UK with a location for anything to widen.
 */
export const widenLive = async (
  exact: LiveSample | null,
  search: LiveSearch,
  deps: CascadeDeps
): Promise<WidenedLive | null> => {
  const asExact = exact ? { ...exact, basis: 'exact' as const } : null;
  if (search.country !== 'gb' || !search.location || sampleOf(exact) >= MIN_LIVE_SAMPLE) {
    return asExact;
  }
  const region = resolveUkLocation(search.location);
  if (!region?.regionGss || !region.regionName) {
    return asExact;
  }

  if (region.regionName.toLowerCase() !== search.location.toLowerCase().trim()) {
    const regional = await readLiveCacheEntry(deps.db, { ...search, location: region.regionName });
    if (regional && sampleOf(regional) >= MIN_LIVE_SAMPLE) {
      return { ...withoutExpiry(regional), basis: 'regional-cache' };
    }
  }

  const national = await readLiveCacheEntry(deps.db, { ...search, location: '' });
  if (national && sampleOf(national) >= MIN_LIVE_SAMPLE) {
    const medians = await deps.allRolesMedians(
      ASHE_REGION_NAMES.get(region.regionGss) ?? region.regionName
    );
    if (medians && medians.regional > 0 && medians.national > 0) {
      return {
        ...scaleLive(withoutExpiry(national), medians.regional / medians.national),
        basis: 'national-scaled'
      };
    }
  }
  return asExact;
};
