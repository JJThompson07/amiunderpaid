// "Where your job goes furthest" (openspec regions-ranking, Phase 9c): the Great Britain regions
// ranked by what typical pay for the user's saved job group leaves after average rent there.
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
  country: string;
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

export type RegionsRankingResponse =
  | { status: 'unsupported_country' }
  | { status: 'missing_salary' }
  | { status: 'missing_place' }
  | { status: 'missing_job_group' }
  | RegionsRankingReady;

const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const regionIndex = (gss: string): number => RANKED_REGIONS.findIndex((r) => r.gss === gss);

/** Best first; ties fall back to higher pay, lower rent, then ONS order, so the order never wobbles. */
const compareRanked = (a: RegionsRankingRow, b: RegionsRankingRow): number =>
  b.leftAfterRent! - a.leftAfterRent! ||
  b.typicalPay! - a.typicalPay! ||
  a.rentMonthly! - b.rentMonthly! ||
  regionIndex(a.region.gss) - regionIndex(b.region.gss);

/** Unranked rows: those with a rent (so "Your pay there") first, then ONS order. */
const compareUnranked = (a: RegionsRankingRow, b: RegionsRankingRow): number =>
  Number(a.rentMonthly === null) - Number(b.rentMonthly === null) ||
  regionIndex(a.region.gss) - regionIndex(b.region.gss);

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
    return { status: 'missing_job_group' };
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

  const ranked = rows.filter((row) => row.leftAfterRent !== null).sort(compareRanked);
  // standard competition ranking: an exact tie shares a rank and the next rank is skipped
  ranked.forEach((row, index) => {
    const previous = ranked[index - 1];
    row.rank = previous && previous.leftAfterRent === row.leftAfterRent ? previous.rank : index + 1;
  });
  const unranked = rows.filter((row) => row.leftAfterRent === null).sort(compareUnranked);

  const currentLeftAfterRent = isPositive(inputs.livingRent)
    ? monthlyTakeHome(salary, taxRegionForGss(place.living.gss)) - inputs.livingRent
    : null;
  const inNorthernIreland =
    place.living.gss === NORTHERN_IRELAND_GSS || place.work.gss === NORTHERN_IRELAND_GSS;
  const best = ranked[0] ?? null;
  const moreCount =
    currentLeftAfterRent === null
      ? 0
      : ranked.filter((row) => Math.round(row.leftAfterRent!) > Math.round(currentLeftAfterRent))
          .length;
  const kind: RegionsRankingSummaryKind =
    currentLeftAfterRent === null
      ? best
        ? 'no_current_rent'
        : 'no_figures_no_rent'
      : !best
        ? 'no_figures'
        : moreCount > 0
          ? 'some_more'
          : 'none_more';

  return {
    status: 'ready',
    country: inputs.country,
    place,
    jobTitle: profile.jobTitle,
    socCode: profile.socCode,
    matchedRole: profile.matchedRole,
    salary,
    currentLeftAfterRent,
    inNorthernIreland,
    rows: [...ranked, ...unranked],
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
