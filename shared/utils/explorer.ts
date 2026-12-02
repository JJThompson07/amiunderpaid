// The regional explorer's data (openspec recruiter-deprecation-and-regional-explorer, design D4),
// shared by GET /api/explorer/regions and the explorer page.

// The engine's RegionalBasis (server/utils/engine/types.ts), restated because shared/ can't import
// server code; server/api/explorer/regions.get.ts assigns one to the other, so they can't drift
export type ExplorerBasis = 'regional' | 'regional-estimated' | 'regional-parent' | 'national';

export type ExplorerRegion = {
  gss: string;
  name: string;
  /** Null when there is no regional figure (Northern Ireland, or basis `national`). */
  median: number | null;
  p25: number | null;
  p75: number | null;
  basis: ExplorerBasis;
};

export type ExplorerRoleResponse = {
  mode: 'role';
  soc: string;
  /** The occupation's official ONS title. */
  title: string;
  dataYear: number | null;
  national: { median: number; p25: number | null; p75: number | null };
  regions: ExplorerRegion[];
};

export type ExplorerAllRolesResponse = {
  mode: 'all';
  dataYear: number | null;
  /** UK all-employees median, for the legend. */
  nationalMedian: number | null;
  /** All-roles median by county/unitary authority GSS code; areas without a figure are absent. */
  areas: Record<string, number>;
};

export type ExplorerResponse = ExplorerRoleResponse | ExplorerAllRolesResponse;

/** A 4-digit SOC 2020 unit group, the only code the explorer accepts. */
export const isExplorerSoc = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}$/.test(value);

/** One map area's value. `estimated` marks a figure not published for that region itself. */
export type ExplorerMapItem = { gss: string; value: number | null; estimated: boolean };

export const explorerMapItems = (response: ExplorerResponse): ExplorerMapItem[] =>
  response.mode === 'role'
    ? response.regions.map((region) => ({
        gss: region.gss,
        value: region.median,
        estimated: region.median !== null && region.basis !== 'regional'
      }))
    : Object.entries(response.areas).map(([gss, value]) => ({ gss, value, estimated: false }));

/** The lowest and highest value on the map, or null when no area has one. */
export const explorerValueRange = (
  items: ExplorerMapItem[]
): { min: number; max: number } | null => {
  const values = items.map((item) => item.value).filter((value): value is number => value !== null);
  return values.length ? { min: Math.min(...values), max: Math.max(...values) } : null;
};

const API_ORIGIN = 'https://api.benchmarkmyrole.com';

export type BenchmarkSample = { url: string; body: unknown };

/**
 * An illustrative /v1/benchmark request and response for a role in one region, built from the
 * explorer's own data: the same field names as the real API, but only the fields the explorer
 * has. No API call is made. Null when the region isn't in the response.
 */
export const buildBenchmarkSample = (
  response: ExplorerRoleResponse,
  regionGss: string
): BenchmarkSample | null => {
  const region = response.regions.find((candidate) => candidate.gss === regionGss);
  if (!region) {
    return null;
  }
  const query = new URLSearchParams({ soc: response.soc, location: region.name });
  return {
    url: `${API_ORIGIN}/v1/benchmark?${query}`,
    body: {
      data: {
        role: { soc: response.soc, title: response.title },
        location: { name: region.name, gss: region.gss, region: region.name },
        pay: {
          national: response.national,
          regional:
            region.median === null
              ? null
              : { p25: region.p25, median: region.median, p75: region.p75 },
          regionalBasis: region.basis
        }
      },
      meta: { dataYear: response.dataYear }
    }
  };
};

/** The region the sample starts on: London when it has a figure, else the first that does. */
export const defaultSampleRegion = (response: ExplorerRoleResponse): string | null =>
  (
    response.regions.find((region) => region.gss === 'E12000007' && region.median !== null) ??
    response.regions.find((region) => region.median !== null) ??
    response.regions[0]
  )?.gss ?? null;

/** How a region's median for a role compares with the role's UK median, in whole percent. */
export type NationalComparison = { direction: 'above' | 'below' | 'same'; percent: number };

export const compareToNational = (regional: number, national: number): NationalComparison => {
  const percent = Math.round((Math.abs(regional - national) / national) * 100);
  if (percent === 0) {
    return { direction: 'same', percent: 0 };
  }
  return { direction: regional > national ? 'above' : 'below', percent };
};
