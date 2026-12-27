// The `economics` block for amiunderpaid result pages (openspec amiunderpaid-seo-funnel, design
// D2): CPIH, area rent and house price, and the ratios at the role's typical pay for the area. US
// state pages get their own block (openspec us-take-home-living): division CPI, Census rent and
// home value, and take-home under the state's taxes.
// Every input is the role, the location or stored data, never the visitor's salary, so the block
// is identical for every visitor to a path and safe in ISR-cached HTML.
import { calculateTakeHome } from '~~/shared/utils/takeHomePay';
import { calculateUsTakeHome, type UsTaxYear } from '~~/shared/utils/usTakeHomePay';
import { ukRegionByGss } from '~~/shared/utils/gbRegions';
import type { TaxRegion } from '~~/shared/utils/takeHomePay';
import { usStateByName } from '~~/shared/utils/usStates';
import { getGeoEconomics } from '../economics';
import type { GeoEconomics } from '../economics';
import { getUsGeoEconomics } from '../usEconomics';
import { getMicroBaselines, getRegionalOccupationPay } from './baselines';
import type { MicroBaselines, RegionalBasis } from './types';

export const SCOTLAND_GSS = 'S92000003';

type Area = Pick<NonNullable<GeoEconomics['rent']>, 'month' | 'average' | 'gss' | 'name' | 'level'>;

export type UkEngineEconomics = {
  country: 'UK';
  /**
   * The UK region the location is in (openspec money-and-place), so "Now what?" can pre-fill
   * "Where you work". From the path's location only, so safe in cached HTML. Null for a place
   * spanning several regions.
   */
  regionGss: string | null;
  regionName: string | null;
  /** The tax region the location implies: Scottish bands for Scotland, otherwise rUK. */
  taxRegion: TaxRegion;
  cpih: { month: string; annualChangePct: number | null } | null;
  /** Average monthly private rent in the most specific area that has one. */
  rent: Area | null;
  /** Average house price in the most specific area that has one. */
  housePrice: Area | null;
  /** Null when the role has no official pay figure. */
  atRoleMedian: {
    annualPay: number;
    /** Where `annualPay` came from: the regional cascade's basis, or `national`. */
    basis: RegionalBasis;
    takeHomeMonthly: number;
    /** Average monthly rent ÷ monthly take-home at `annualPay`. */
    rentShareOfTakeHome: number | null;
    /** Average house price ÷ `annualPay`. */
    housePriceToEarnings: number | null;
  } | null;
  /** % change in the role's median from the previous ASHE year, like for like (regional or national). */
  payChangeYoY: number | null;
  /** The ASHE year `atRoleMedian` and `payChangeYoY` come from. */
  payYear: number | null;
};

/** A US state page's block: no UK field (tax region, GSS, CPIH, lender multiple) appears here. */
export type UsEngineEconomics = {
  country: 'USA';
  /** `US-` + USPS code, from the path's state only, so safe in cached HTML. */
  stateCode: string;
  stateName: string;
  taxYear: UsTaxYear;
  /** Cities or counties there levy income tax, which take-home leaves out. */
  hasLocalIncomeTax: boolean;
  /** The state taxes 401(k) pay (Pennsylvania). */
  taxes401k: boolean;
  /** The state's Census division CPI-U, 12-month change. */
  cpi: {
    divisionName: string;
    states: string[];
    month: string;
    annualChangePct: number | null;
  } | null;
  /** Census ACS median gross rent, a month. */
  rent: { year: number; average: number; stateName: string } | null;
  /** Census ACS median home value (owner-estimated). */
  homeValue: { year: number; average: number; stateName: string } | null;
  /** Take-home assumes single with no 401(k): the path carries no settings. */
  atRoleMedian: {
    annualPay: number;
    basis: 'regional' | 'national';
    takeHomeMonthly: number;
    rentShareOfTakeHome: number | null;
    homeValueToEarnings: number | null;
  } | null;
  /** % change in the role's BLS median from the previous year, like for like. */
  payChangeYoY: number | null;
  /** The BLS year `atRoleMedian` and `payChangeYoY` come from. */
  payYear: number | null;
};

export type EngineEconomics = UkEngineEconomics | UsEngineEconomics;

const round = (value: number, places: number): number => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

const toArea = (area: GeoEconomics['rent'] | GeoEconomics['housePrice']): Area | null =>
  area
    ? {
        month: area.month,
        average: area.average,
        gss: area.gss,
        name: area.name,
        level: area.level
      }
    : null;

// The regional figure whenever the cascade produced one, else the national median
const rolePay = (micro: MicroBaselines): { pay: number; basis: RegionalBasis } | null => {
  const basis = micro.regionalBasis ?? 'national';
  if (basis !== 'national' && micro.microRegional?.p50) {
    return { pay: micro.microRegional.p50, basis };
  }
  return micro.microNational?.p50 ? { pay: micro.microNational.p50, basis: 'national' } : null;
};

// Like for like: regional to regional when both years have a regional figure, else national
const payChange = (current: MicroBaselines, previous: MicroBaselines): number | null => {
  const pick = (micro: MicroBaselines, regional: boolean): number | null =>
    (regional ? micro.microRegional?.p50 : micro.microNational?.p50) || null;
  const regional = Boolean(current.microRegional?.p50 && previous.microRegional?.p50);
  const now = pick(current, regional);
  const before = pick(previous, regional);
  return now && before ? round((now / before - 1) * 100, 1) : null;
};

const previousYear = async (
  soc: string,
  regionGss: string | null,
  year: number
): Promise<MicroBaselines | null> => {
  try {
    const previous = await getRegionalOccupationPay(soc, regionGss, year - 1);
    // records without a year aren't pinned, so they'd compare a year with itself
    return previous.dataYear === year - 1 ? previous : null;
  } catch (error) {
    // eslint-disable-next-line no-console -- a missing comparison year only drops one figure
    console.warn(
      '[engine] previous-year pay read failed:',
      error instanceof Error ? error.message : 'unknown error'
    );
    return null;
  }
};

/**
 * The economics block for a UK location, or null when the location isn't recognised or the
 * geo-economics read fails (the rest of the benchmark is still returned).
 */
export const computeEconomics = async (
  location: string,
  soc: string | null,
  micro: MicroBaselines
): Promise<UkEngineEconomics | null> => {
  let geo: GeoEconomics | null;
  try {
    geo = await getGeoEconomics(location);
  } catch (error) {
    // eslint-disable-next-line no-console -- the Living costs section is optional; the page still renders
    console.warn(
      '[engine] geo-economics read failed:',
      error instanceof Error ? error.message : 'unknown error'
    );
    return null;
  }
  if (!geo) {
    return null;
  }

  const taxRegion: TaxRegion = geo.location.regionGss === SCOTLAND_GSS ? 'scotland' : 'rUK';
  const rent = toArea(geo.rent);
  const housePrice = toArea(geo.housePrice);
  const role = rolePay(micro);

  let atRoleMedian: UkEngineEconomics['atRoleMedian'] = null;
  if (role) {
    const takeHomeMonthly = calculateTakeHome({ gross: role.pay, taxRegion }).netMonthly;
    atRoleMedian = {
      annualPay: role.pay,
      basis: role.basis,
      takeHomeMonthly,
      rentShareOfTakeHome:
        rent && takeHomeMonthly > 0 ? round(rent.average / takeHomeMonthly, 3) : null,
      housePriceToEarnings: housePrice ? round(housePrice.average / role.pay, 2) : null
    };
  }

  const previous =
    soc && micro.dataYear ? await previousYear(soc, geo.location.regionGss, micro.dataYear) : null;

  const region = ukRegionByGss(geo.location.regionGss);
  return {
    country: 'UK',
    regionGss: region?.gss ?? null,
    regionName: region?.name ?? null,
    taxRegion,
    cpih: geo.cpih ? { month: geo.cpih.month, annualChangePct: geo.cpih.annualChangePct } : null,
    rent,
    housePrice,
    atRoleMedian,
    payChangeYoY: previous ? payChange(micro, previous) : null,
    payYear: role ? micro.dataYear : null
  };
};

const readFailed = (what: string, error: unknown): null => {
  // eslint-disable-next-line no-console -- the Living costs section is optional; the page still renders
  console.warn(
    `[engine] ${what} read failed:`,
    error instanceof Error ? error.message : 'unknown error'
  );
  return null;
};

// the state's figure whenever there is one, else the US median
const usRolePay = (
  micro: MicroBaselines
): { pay: number; basis: 'regional' | 'national' } | null => {
  if (micro.microRegional?.p50) {
    return { pay: micro.microRegional.p50, basis: 'regional' };
  }
  return micro.microNational?.p50 ? { pay: micro.microNational.p50, basis: 'national' } : null;
};

/**
 * The economics block for a US state page, or null when the location isn't a state, the read
 * fails, or nothing is stored for the state yet (no rent, home value or division CPI, as before
 * the first US sync), so cached pages never hold a section of empty cards.
 */
export const computeUsEconomics = async (
  location: string,
  soc: string | null,
  micro: MicroBaselines
): Promise<UsEngineEconomics | null> => {
  const state = usStateByName(location);
  if (!state) {
    return null;
  }
  const geo = await getUsGeoEconomics(state.code).catch((error: unknown) =>
    readFailed('US geo-economics', error)
  );
  if (!geo || (!geo.rent && !geo.homeValue && !geo.cpi)) {
    return null;
  }

  const role = usRolePay(micro);
  const takeHome = calculateUsTakeHome({ gross: role?.pay ?? 0, state: state.code });
  const atRoleMedian: UsEngineEconomics['atRoleMedian'] = role
    ? {
        annualPay: role.pay,
        basis: role.basis,
        takeHomeMonthly: takeHome.netMonthly,
        rentShareOfTakeHome:
          geo.rent && takeHome.netMonthly > 0
            ? round(geo.rent.average / takeHome.netMonthly, 3)
            : null,
        homeValueToEarnings: geo.homeValue ? round(geo.homeValue.average / role.pay, 2) : null
      }
    : null;

  // getMicroBaselines answers a failure with no figures, so a missing year only drops this one
  const previous =
    soc && micro.dataYear
      ? await getMicroBaselines('USA', soc, state.name, micro.dataYear - 1)
      : null;

  return {
    country: 'USA',
    stateCode: state.code,
    stateName: state.name,
    taxYear: takeHome.taxYear,
    hasLocalIncomeTax: takeHome.hasLocalIncomeTax,
    taxes401k: takeHome.taxes401k,
    cpi: geo.cpi
      ? {
          divisionName: geo.cpi.divisionName,
          states: geo.cpi.states,
          month: geo.cpi.month,
          annualChangePct: geo.cpi.annualChangePct
        }
      : null,
    rent: geo.rent ? { ...geo.rent, stateName: state.name } : null,
    homeValue: geo.homeValue ? { ...geo.homeValue, stateName: state.name } : null,
    atRoleMedian,
    payChangeYoY:
      previous && previous.dataYear === micro.dataYear! - 1 ? payChange(micro, previous) : null,
    payYear: role ? micro.dataYear : null
  };
};
