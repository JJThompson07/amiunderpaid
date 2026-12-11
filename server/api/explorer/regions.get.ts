// GET /api/explorer/regions: the public regional explorer's data (openspec
// recruiter-deprecation-and-regional-explorer, design D4). With ?soc=, one occupation's pay in each
// GB region through the engine's Table 15 cascade, each with its basis; without it, all-roles
// median pay for every county and unitary authority. The data changes annually, so each soc is
// cached for 24 hours.
import { GB_REGIONS, NORTHERN_IRELAND_GSS } from '~~/shared/utils/gbRegions';
import { isExplorerSoc } from '~~/shared/utils/explorer';
import type {
  ExplorerAllRolesResponse,
  ExplorerRegion,
  ExplorerResponse,
  ExplorerRoleResponse
} from '~~/shared/utils/explorer';
import { UK_CTYUA_CODES } from '~~/shared/utils/ukGeo';
import {
  getAllRolesByArea,
  getMacroBaselines,
  getRegionalOccupationPay
} from '../../utils/engine/baselines';

const REGIONS = Object.values(GB_REGIONS);

const roleRegions = async (soc: string): Promise<ExplorerRoleResponse | null> => {
  const results = await Promise.all(
    REGIONS.map((region) => getRegionalOccupationPay(soc, region.gss))
  );
  const national = results[0]?.microNational;
  if (!national?.p50) {
    return null;
  }

  const regions: ExplorerRegion[] = REGIONS.map((region, index) => {
    const { microRegional, regionalBasis = 'national' } = results[index]!;
    // basis 'national' has no regional figure of its own, so the map shows it as no data
    const figure = regionalBasis === 'national' ? null : microRegional;
    return {
      gss: region.gss,
      name: region.name,
      median: figure?.p50 ?? null,
      p25: figure?.p25 ?? null,
      p75: figure?.p75 ?? null,
      basis: regionalBasis
    };
  });
  // Table 15 doesn't cover Northern Ireland: listed so the map can say so
  regions.push({
    gss: NORTHERN_IRELAND_GSS,
    name: 'Northern Ireland',
    median: null,
    p25: null,
    p75: null,
    basis: 'national'
  });

  return {
    mode: 'role',
    soc,
    title: results[0]?.officialTitle ?? soc,
    dataYear: results[0]?.dataYear ?? null,
    national: { median: national.p50, p25: national.p25, p75: national.p75 },
    regions
  };
};

const allRolesAreas = async (): Promise<ExplorerAllRolesResponse> => {
  const [{ areas, dataYear }, macro] = await Promise.all([
    getAllRolesByArea(),
    getMacroBaselines('UK')
  ]);
  const ctyuaAreas = Object.fromEntries(
    Object.entries(areas).filter(([gss]) => UK_CTYUA_CODES.has(gss))
  );
  return {
    mode: 'all',
    dataYear,
    nationalMedian: macro.macroNational?.p50 || null,
    areas: ctyuaAreas
  };
};

const socOf = (soc: unknown): string | null =>
  soc === undefined || soc === '' ? null : String(soc);

export default defineCachedEventHandler(
  async (event): Promise<ExplorerResponse> => {
    const soc = socOf(getQuery(event).soc);
    // Opaque on purpose (CODE_STANDARDS §9.3): no collection or source names
    if (soc !== null && !isExplorerSoc(soc)) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid explorer request.' });
    }

    let result: ExplorerResponse | null;
    try {
      result = soc ? await roleRegions(soc) : await allRolesAreas();
    } catch {
      throw createError({ statusCode: 503, statusMessage: 'Pay data temporarily unavailable.' });
    }
    if (!result) {
      throw createError({ statusCode: 404, statusMessage: 'No pay data for this role.' });
    }
    return result;
  },
  {
    name: 'explorer-regions',
    maxAge: 60 * 60 * 24,
    // Namespaced, and an invalid soc never reaches the cache, so ?soc=all can't be served the
    // cached all-roles response instead of its 400
    getKey: (event) => {
      const soc = socOf(getQuery(event).soc);
      return soc === null ? 'all' : `soc-${soc}`;
    },
    shouldBypassCache: (event) => {
      const soc = socOf(getQuery(event).soc);
      return soc !== null && !isExplorerSoc(soc);
    }
  }
);
