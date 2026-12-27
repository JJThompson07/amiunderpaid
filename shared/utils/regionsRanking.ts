// "Where your job goes furthest" (openspec regions-ranking, Phase 9c): the Great Britain regions
// ranked by what typical pay for the user's saved job group leaves after average rent there; for
// someone living in the US, the 50 states and DC (openspec us-take-home-living).
// Pure, no I/O: the server gathers each region's figures and calls `computeRegionsRanking`; the
// page turns the structured result into words through i18n, so nothing here is user-facing text.
//
// Every figure is exact, as in 9a and 9b: rounding happens only on screen. The one exception is
// the summary count, which compares whole pounds so it never disagrees with the figures shown.
import type { ConsumerAccountProfile } from './consumerAccount';
import type { ExplorerBasis } from './explorer';
import { GB_REGIONS, type GbRegion, NORTHERN_IRELAND_GSS } from './gbRegions';
import { type PlaceContext, placeContextOf, taxRegionForGss } from './moneyAndPlace';
import { calculateTakeHome, type TaxRegion } from './takeHomePay';
import { calculateUsTakeHome } from './usTakeHomePay';
import { isUsStateCode, US_STATES, type UsState } from './usStates';

/** The 11 GB regions in ONS order. Northern Ireland isn't one: ASHE Table 15 covers GB only. */
export const RANKED_REGIONS: readonly GbRegion[] = Object.values(GB_REGIONS);

export type RegionsRankingProfile = Pick<
  ConsumerAccountProfile,
  | 'salary'
  | 'location'
  | 'locationGss'
  | 'homeLocation'
  | 'homeLocationGss'
  | 'liveWhereYouWork'
  | 'studentLoan'
  | 'pensionPct'
  | 'pensionMethod'
  | 'jobTitle'
  | 'socCode'
  | 'matchedRole'
>;

/** One region's stored figures, as the server read them. */
export type RegionFigures = {
  gss: string;
  /** The job group's regional median (published or estimated); null for none. */
  typicalPay: number | null;
  basis: ExplorerBasis;
  /** Average monthly private rent. */
  rent: number | null;
};

export type RegionsRankingInputs = {
  /** The account's country. Only the UK has regions today (Phase 10 brings US states). */
  country: string;
  profile: RegionsRankingProfile;
  regions: RegionFigures[];
  /** Average monthly rent where they live, for their own figure (Northern Ireland included). */
  livingRent: number | null;
};

export type RegionsRankingRow = {
  /** 1 for the most left after rent; null for a row that can't be ranked. */
  rank: number | null;
  region: GbRegion;
  /** Null: no figure for the job there, not even an estimate. Never the UK-wide figure. */
  typicalPay: number | null;
  basis: ExplorerBasis;
  estimated: boolean;
  typicalTakeHomeMonthly: number | null;
  rentMonthly: number | null;
  leftAfterRent: number | null;
  /** Their own take-home there minus the region's rent. Shown, never ranked. */
  yourPayThere: number | null;
  taxRegion: TaxRegion;
  isLiveRegion: boolean;
  isWorkRegion: boolean;
};

export type RegionsRankingSummaryKind =
  'some_more' | 'none_more' | 'no_figures' | 'no_current_rent' | 'no_figures_no_rent';

export type RegionsRankingSummary = {
  kind: RegionsRankingSummaryKind;
  /** Ranked regions whose typical pay leaves more than they have now, in whole pounds. */
  moreCount: number;
  bestRegion: GbRegion | null;
  bestLeftAfterRent: number | null;
  currentLeftAfterRent: number | null;
  inNorthernIreland: boolean;
};

export type RegionsRankingReady = {
  status: 'ready';
  country: 'uk';
  currency: 'GBP';
  place: PlaceContext;
  jobTitle: string | null;
  socCode: string;
  matchedRole: string | null;
  salary: number;
  currentLeftAfterRent: number | null;
  inNorthernIreland: boolean;
  rows: RegionsRankingRow[];
  summary: RegionsRankingSummary;
};

// ---------- US states (openspec us-take-home-living) ----------

export type UsRegionsRankingProfile = Pick<
  ConsumerAccountProfile,
  | 'salary'
  | 'location'
  | 'locationGss'
  | 'homeLocation'
  | 'homeLocationGss'
  | 'liveWhereYouWork'
  | 'filingStatus'
  | 'retirement401kPct'
  | 'jobTitle'
  | 'socCode'
  | 'matchedRole'
>;

/** One state's stored figures, as the server read them. */
export type StateFigures = {
  code: string;
  /** BLS median for the job there; null for none. Never the US-wide figure. */
  typicalPay: number | null;
  /** Census median gross rent, a month. */
  rent: number | null;
};

export type UsRegionsRankingInputs = {
  profile: UsRegionsRankingProfile;
  states: StateFigures[];
};

/** A US row: no UK field (tax region, basis, estimate) appears here. */
export type UsRegionsRankingRow = {
  rank: number | null;
  region: UsState;
  typicalPay: number | null;
  typicalTakeHomeMonthly: number | null;
  rentMonthly: number | null;
  leftAfterRent: number | null;
  yourPayThere: number | null;
  /** Cities or counties there levy income tax, which isn't included. */
  hasLocalIncomeTax: boolean;
  isLiveRegion: boolean;
  isWorkRegion: boolean;
};

export type UsRegionsRankingSummary = {
  kind: RegionsRankingSummaryKind;
  moreCount: number;
  bestRegion: UsState | null;
  bestLeftAfterRent: number | null;
  currentLeftAfterRent: number | null;
};

export type UsRegionsRankingReady = {
  status: 'ready';
  country: 'usa';
  currency: 'USD';
  place: PlaceContext;
  jobTitle: string | null;
  socCode: string;
  matchedRole: string | null;
  salary: number;
  currentLeftAfterRent: number | null;
  rows: UsRegionsRankingRow[];
  summary: UsRegionsRankingSummary;
};

export type RegionsRankingResponse =
  | { status: 'unsupported_country' }
  | { status: 'missing_salary' }
  | { status: 'missing_place' }
  /** The country says which job group to ask for: the wording names Great Britain or the US. */
  | { status: 'missing_job_group'; country: 'uk' | 'usa' }
  | RegionsRankingReady
  | UsRegionsRankingReady;

const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const regionIndex = (gss: string): number => RANKED_REGIONS.findIndex((r) => r.gss === gss);

type RowToRank = {
  rank: number | null;
  leftAfterRent: number | null;
  typicalPay: number | null;
  rentMonthly: number | null;
};

/**
 * Ranked rows best first, then the unranked ones. Ties fall back to higher pay, lower rent, then
 * the canonical order, so the order never wobbles; an exact tie shares a rank and the next rank is
 * skipped (standard competition ranking).
 */
const rankRows = <T extends RowToRank>(rows: T[], order: (row: T) => number): T[] => {
  const ranked = rows
    .filter((row) => row.leftAfterRent !== null)
    .sort(
      (a, b) =>
        b.leftAfterRent! - a.leftAfterRent! ||
        b.typicalPay! - a.typicalPay! ||
        a.rentMonthly! - b.rentMonthly! ||
        order(a) - order(b)
    );
  ranked.forEach((row, index) => {
    const previous = ranked[index - 1];
    row.rank = previous && previous.leftAfterRent === row.leftAfterRent ? previous.rank : index + 1;
  });
  // unranked: those with a rent (so "Your pay there") first, then the canonical order
  const unranked = rows
    .filter((row) => row.leftAfterRent === null)
    .sort(
      (a, b) =>
        Number(a.rentMonthly === null) - Number(b.rentMonthly === null) || order(a) - order(b)
    );
  return [...ranked, ...unranked];
};

/** The summary's kind and count; the count compares whole money so it agrees with the figures. */
const summaryKind = (
  rows: RowToRank[],
  currentLeftAfterRent: number | null
): { kind: RegionsRankingSummaryKind; moreCount: number } => {
  const ranked = rows.filter((row) => row.rank !== null);
  const moreCount =
    currentLeftAfterRent === null
      ? 0
      : ranked.filter((row) => Math.round(row.leftAfterRent!) > Math.round(currentLeftAfterRent))
          .length;
  const kind: RegionsRankingSummaryKind =
    currentLeftAfterRent === null
      ? ranked.length > 0
        ? 'no_current_rent'
        : 'no_figures_no_rent'
      : ranked.length === 0
        ? 'no_figures'
        : moreCount > 0
          ? 'some_more'
          : 'none_more';
  return { kind, moreCount };
};

export const computeRegionsRanking = (inputs: RegionsRankingInputs): RegionsRankingResponse => {
  const { profile } = inputs;
  if (inputs.country.toLowerCase() !== 'uk') {
    return { status: 'unsupported_country' };
  }
  const salary = profile.salary;
  if (!isPositive(salary)) {
    return { status: 'missing_salary' };
  }
  const place = placeContextOf(profile);
  if (!place) {
    return { status: 'missing_place' };
  }
  if (!profile.socCode) {
    return { status: 'missing_job_group', country: 'uk' };
  }

  const pensionPct = profile.pensionPct ?? 0;
  const pensionMethod = profile.pensionMethod ?? 'salary_sacrifice';
  const studentLoans = profile.studentLoan ? [profile.studentLoan] : [];
  const monthlyTakeHome = (gross: number, taxRegion: TaxRegion): number =>
    calculateTakeHome({ gross, taxRegion, studentLoans, pensionPct, pensionMethod }).netMonthly;

  const figuresByGss = new Map(inputs.regions.map((figures) => [figures.gss, figures]));
  const rows: RegionsRankingRow[] = RANKED_REGIONS.map((region) => {
    const figures = figuresByGss.get(region.gss);
    const basis: ExplorerBasis = figures?.basis ?? 'national';
    // a "national" basis means the region has no figure of its own: never stand the UK one in
    const typicalPay =
      basis !== 'national' && isPositive(figures?.typicalPay) ? figures.typicalPay : null;
    const rentMonthly = isPositive(figures?.rent) ? figures.rent : null;
    const taxRegion = taxRegionForGss(region.gss);
    const typicalTakeHomeMonthly =
      typicalPay === null ? null : monthlyTakeHome(typicalPay, taxRegion);
    return {
      rank: null,
      region,
      typicalPay,
      basis,
      estimated:
        typicalPay !== null && (basis === 'regional-estimated' || basis === 'regional-parent'),
      typicalTakeHomeMonthly,
      rentMonthly,
      leftAfterRent:
        typicalTakeHomeMonthly !== null && rentMonthly !== null
          ? typicalTakeHomeMonthly - rentMonthly
          : null,
      yourPayThere: rentMonthly === null ? null : monthlyTakeHome(salary, taxRegion) - rentMonthly,
      taxRegion,
      isLiveRegion: region.gss === place.living.gss,
      isWorkRegion: region.gss === place.work.gss
    };
  });

  const ordered = rankRows(rows, (row) => regionIndex(row.region.gss));

  const currentLeftAfterRent = isPositive(inputs.livingRent)
    ? monthlyTakeHome(salary, taxRegionForGss(place.living.gss)) - inputs.livingRent
    : null;
  const inNorthernIreland =
    place.living.gss === NORTHERN_IRELAND_GSS || place.work.gss === NORTHERN_IRELAND_GSS;
  const best = ordered[0]?.rank === null ? null : (ordered[0] ?? null);
  const { kind, moreCount } = summaryKind(ordered, currentLeftAfterRent);

  return {
    status: 'ready',
    country: 'uk',
    currency: 'GBP',
    place,
    jobTitle: profile.jobTitle,
    socCode: profile.socCode,
    matchedRole: profile.matchedRole,
    salary,
    currentLeftAfterRent,
    inNorthernIreland,
    rows: ordered,
    summary: {
      kind,
      moreCount,
      bestRegion: best?.region ?? null,
      bestLeftAfterRent: best?.leftAfterRent ?? null,
      currentLeftAfterRent,
      inNorthernIreland
    }
  };
};

const stateIndex = (code: string): number => US_STATES.findIndex((state) => state.code === code);

/**
 * The 50 states and DC ranked by what typical pay for the job leaves after typical rent there,
 * each under its own taxes with the user's filing status and 401(k). A state without a BLS figure
 * for the job or a Census rent sits unranked at the bottom; the US-wide figure never stands in.
 */
export const computeUsRegionsRanking = (inputs: UsRegionsRankingInputs): RegionsRankingResponse => {
  const { profile } = inputs;
  const salary = profile.salary;
  if (!isPositive(salary)) {
    return { status: 'missing_salary' };
  }
  const place = placeContextOf(profile);
  if (!place || !isUsStateCode(place.living.gss)) {
    return { status: 'missing_place' };
  }
  if (!profile.socCode) {
    return { status: 'missing_job_group', country: 'usa' };
  }

  const filingStatus = profile.filingStatus ?? 'single';
  const retirement401kPct = profile.retirement401kPct ?? 0;
  const monthlyTakeHome = (gross: number, state: string): number =>
    calculateUsTakeHome({ gross, state, filingStatus, retirement401kPct }).netMonthly;

  const figuresByCode = new Map(inputs.states.map((figures) => [figures.code, figures]));
  const rows: UsRegionsRankingRow[] = US_STATES.map((region) => {
    const figures = figuresByCode.get(region.code);
    const typicalPay = isPositive(figures?.typicalPay) ? figures.typicalPay : null;
    const rentMonthly = isPositive(figures?.rent) ? figures.rent : null;
    const typicalTakeHomeMonthly =
      typicalPay === null ? null : monthlyTakeHome(typicalPay, region.code);
    return {
      rank: null,
      region,
      typicalPay,
      typicalTakeHomeMonthly,
      rentMonthly,
      leftAfterRent:
        typicalTakeHomeMonthly !== null && rentMonthly !== null
          ? typicalTakeHomeMonthly - rentMonthly
          : null,
      yourPayThere:
        rentMonthly === null ? null : monthlyTakeHome(salary, region.code) - rentMonthly,
      hasLocalIncomeTax: calculateUsTakeHome({ gross: 0, state: region.code }).hasLocalIncomeTax,
      isLiveRegion: region.code === place.living.gss,
      // working in the UK: no state is where they work
      isWorkRegion: region.code === place.work.gss
    };
  });
  const ordered = rankRows(rows, (row) => stateIndex(row.region.code));

  const livingRent = figuresByCode.get(place.living.gss)?.rent;
  const currentLeftAfterRent = isPositive(livingRent)
    ? monthlyTakeHome(salary, place.living.gss) - livingRent
    : null;
  const best = ordered[0]?.rank === null ? null : (ordered[0] ?? null);
  const { kind, moreCount } = summaryKind(ordered, currentLeftAfterRent);
  return {
    status: 'ready',
    country: 'usa',
    currency: 'USD',
    place,
    jobTitle: profile.jobTitle,
    socCode: profile.socCode,
    matchedRole: profile.matchedRole,
    salary,
    currentLeftAfterRent,
    rows: ordered,
    summary: {
      kind,
      moreCount,
      bestRegion: best?.region ?? null,
      bestLeftAfterRent: best?.leftAfterRent ?? null,
      currentLeftAfterRent
    }
  };
};
