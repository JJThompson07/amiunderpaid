// Job adverts compared with a signed-in user (openspec jobs-and-salary-pages, Phase 9b). Pure, no
// I/O: the server resolves each advert's place and gathers the region rents and typical pay, then
// calls `computeAdvertComparison`; the /jobs page filters, sorts and sums the results with the
// helpers below. Nothing here is user-facing text: the card turns reasons into words through i18n.
//
// Like 9a (shared/utils/moneyAndPlace.ts), every figure is exact; rounding happens only for display.
import { type PlaceContext, type Region, taxRegionForGss } from './moneyAndPlace';
import type { PensionMethod, StudentLoanPlan, TaxRegion } from './takeHomePay';
import { calculateTakeHome } from './takeHomePay';

/** Where an advert is: a UK region, remote (no place, but says remote), or somewhere we can't place. */
export type AdvertPlace =
  { kind: 'region'; region: Region } | { kind: 'remote' } | { kind: 'unresolved' };

export type AdvertPlaceKind = AdvertPlace['kind'];

/**
 * Why a figure shows "–": the advert can't be placed in a region, a move region has no rent
 * figure, the searched title matched no job, or ONS has no figure for the job at all.
 */
export type ComparisonReason = 'unplaced' | 'no_rent' | 'no_match' | 'no_figure';

/** Typical (median) pay for the searched job; `national` when it's the UK-wide figure (9a's fallback). */
export type TypicalPayFigure = { annualPay: number; national: boolean };

export type AdvertComparison = {
  placeKind: AdvertPlaceKind;
  /** The advert's region, for `region` adverts only. */
  regionGss: string | null;
  regionName: string | null;
  /** True when the advert is neither where they live nor where they work; null when unplaced. */
  isMove: boolean | null;
  /** The figure compared: the top of the advert's range. */
  advertPay: number;
  /** Advert take-home minus their take-home, a month. */
  takeHomeDiffMonthly: number;
  /** Top of the range minus their salary, a year. */
  payDiffAnnual: number;
  /** The difference left after rent, a month, or null with `afterRentReason`. */
  afterRentDiffMonthly: number | null;
  afterRentReason: ComparisonReason | null;
  /** Typical pay the advert is set against, or null with `typicalReason`. */
  typicalAnnual: number | null;
  /** True when `typicalAnnual` is the UK-wide figure ("Typical in the UK"). */
  typicalNational: boolean;
  /** Where the regional typical figure is from: the advert's region, or where they work (remote). */
  typicalRegionName: string | null;
  typicalDiffAnnual: number | null;
  typicalReason: ComparisonReason | null;
};

/** The signed-in user's side of every comparison. */
export type ComparisonBaseline = {
  /** Their saved salary, or a figure typed for one visit. */
  salary: number;
  place: PlaceContext;
  studentLoan: StudentLoanPlan | null;
  pensionPct: number | null;
  pensionMethod: PensionMethod | null;
};

export type AdvertComparisonInput = {
  salaryMin: number | null | undefined;
  salaryMax: number | null | undefined;
  place: AdvertPlace;
  /** Average monthly rent by region GSS; a region missing or null has no figure. */
  rentByRegion: Readonly<Record<string, number | null | undefined>>;
  /** Typical pay for the searched job by region GSS (UK-wide fallback already applied). */
  typicalByRegion: Readonly<Record<string, TypicalPayFigure | null | undefined>>;
  /** False when the searched title matched no job, so there's no typical pay anywhere. */
  socMatched: boolean;
};

const isPositive = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

/** The figure an advert is compared on: the top of its range, or its one figure. Null with none. */
export const advertPayOf = (
  salaryMin: number | null | undefined,
  salaryMax: number | null | undefined
): number | null => {
  const top = Math.max(
    isPositive(salaryMin) ? salaryMin : 0,
    isPositive(salaryMax) ? salaryMax : 0
  );
  return top > 0 ? top : null;
};

/**
 * One advert set against the user. Null when the advert has no salary: it gets no comparison and
 * sorts last. Tax follows where they'd live (9a): where they live now unless the advert means a
 * move, then the advert's region (Scottish bands for a move to Scotland).
 */
export const computeAdvertComparison = (
  baseline: ComparisonBaseline,
  input: AdvertComparisonInput
): AdvertComparison | null => {
  const advertPay = advertPayOf(input.salaryMin, input.salaryMax);
  if (advertPay === null) {
    return null;
  }
  const { work, living } = baseline.place;
  const netMonthly = (gross: number, taxRegion: TaxRegion): number =>
    calculateTakeHome({
      gross,
      taxRegion,
      studentLoans: baseline.studentLoan ? [baseline.studentLoan] : [],
      pensionPct: baseline.pensionPct ?? 0,
      pensionMethod: baseline.pensionMethod ?? 'salary_sacrifice'
    }).netMonthly;

  const currentTax = taxRegionForGss(living.gss);
  const currentNet = netMonthly(baseline.salary, currentTax);
  const advertRegion = input.place.kind === 'region' ? input.place.region : null;
  const isMove =
    input.place.kind === 'unresolved'
      ? null
      : advertRegion !== null && advertRegion.gss !== work.gss && advertRegion.gss !== living.gss;
  const advertTax = isMove && advertRegion ? taxRegionForGss(advertRegion.gss) : currentTax;
  const advertNet = netMonthly(advertPay, advertTax);
  const takeHomeDiffMonthly = advertNet - currentNet;

  let afterRentDiffMonthly: number | null = null;
  let afterRentReason: ComparisonReason | null = null;
  if (isMove === null) {
    afterRentReason = 'unplaced';
  } else if (!isMove) {
    // same home, same rent: the rent cancels out
    afterRentDiffMonthly = takeHomeDiffMonthly;
  } else {
    const advertRent = input.rentByRegion[advertRegion!.gss];
    const currentRent = input.rentByRegion[living.gss];
    if (isPositive(advertRent) && isPositive(currentRent)) {
      afterRentDiffMonthly = advertNet - advertRent - (currentNet - currentRent);
    } else {
      afterRentReason = 'no_rent';
    }
  }

  // remote: typical pay where they work, since that's the job market they're in
  const typicalRegion = input.place.kind === 'remote' ? work : advertRegion;
  let typical: TypicalPayFigure | null = null;
  let typicalReason: ComparisonReason | null = null;
  if (!typicalRegion) {
    typicalReason = 'unplaced';
  } else if (!input.socMatched) {
    typicalReason = 'no_match';
  } else {
    const figure = input.typicalByRegion[typicalRegion.gss];
    if (figure && isPositive(figure.annualPay)) {
      typical = figure;
    } else {
      typicalReason = 'no_figure';
    }
  }

  return {
    placeKind: input.place.kind,
    regionGss: advertRegion?.gss ?? null,
    regionName: advertRegion?.name ?? null,
    isMove,
    advertPay,
    takeHomeDiffMonthly,
    payDiffAnnual: advertPay - baseline.salary,
    afterRentDiffMonthly,
    afterRentReason,
    typicalAnnual: typical?.annualPay ?? null,
    typicalNational: typical?.national ?? false,
    typicalRegionName: typical && !typical.national ? (typicalRegion?.name ?? null) : null,
    typicalDiffAnnual: typical ? advertPay - typical.annualPay : null,
    typicalReason
  };
};

// ---------------------------------------------------------------------------------------------
// Filters, sorts and the summary on /jobs (design 5). Each works on one tier at a time, so the
// Exact matches and Similar jobs groups stay apart; the summary is given both tiers together.

export type SignedInJobFilter = 'all' | 'pays_more' | 'no_move' | 'worth_move';
export type SignedInJobSortMode = 'relevance' | 'after_rent' | 'biggest_rise' | 'newest';

export const SIGNED_IN_JOB_FILTERS: readonly SignedInJobFilter[] = [
  'all',
  'pays_more',
  'no_move',
  'worth_move'
];
export const SIGNED_IN_JOB_SORTS: readonly SignedInJobSortMode[] = [
  'relevance',
  'after_rent',
  'biggest_rise',
  'newest'
];

export const isSignedInJobSortMode = (value: unknown): value is SignedInJobSortMode =>
  typeof value === 'string' && (SIGNED_IN_JOB_SORTS as readonly string[]).includes(value);

/** A listing with its comparison (null when the advert has no salary). */
export type ComparedListing<T> = {
  listing: T;
  comparison: AdvertComparison | null;
  /** `YYYY-MM-DD`, for Newest; undefined for cached listings stored before the date existed. */
  postedAt?: string;
};

/**
 * Pays more: more than their salary. No move: where they live or work, or remote. Worth a move:
 * somewhere else, and more left after rent than now. An advert with no salary matches only All.
 */
export const matchesJobFilter = (
  comparison: AdvertComparison | null,
  filter: SignedInJobFilter
): boolean => {
  if (filter === 'all') {
    return true;
  }
  if (!comparison) {
    return false;
  }
  if (filter === 'pays_more') {
    return comparison.payDiffAnnual > 0;
  }
  if (filter === 'no_move') {
    return comparison.isMove === false;
  }
  return (
    comparison.isMove === true &&
    comparison.afterRentDiffMonthly !== null &&
    comparison.afterRentDiffMonthly > 0
  );
};

/** Descending by a key, with items that have no key after those that do; ties keep their order. */
const byDescending =
  <T>(key: (item: T) => number | null) =>
  (a: T, b: T): number => {
    const ka = key(a);
    const kb = key(b);
    if (ka === null || kb === null) {
      return (ka === null ? 1 : 0) - (kb === null ? 1 : 0);
    }
    return kb - ka;
  };

const postedTime = (postedAt: string | undefined): number | null => {
  const time = postedAt ? Date.parse(postedAt) : Number.NaN;
  return Number.isNaN(time) ? null : time;
};

/**
 * One tier in the chosen order. Adverts with no salary always go last, under every sort, keeping
 * their relevance order (Josh, 25 Dec 2026). Relevance keeps the provider's order; the others
 * are descending, with a missing figure or date after those that have one. Array.sort is stable.
 */
export const sortComparedListings = <T>(
  items: readonly ComparedListing<T>[],
  mode: SignedInJobSortMode
): ComparedListing<T>[] => {
  const priced = items.filter((item) => item.comparison !== null);
  const unpriced = items.filter((item) => item.comparison === null);
  const ordered = [...priced];
  if (mode === 'after_rent') {
    ordered.sort(byDescending((item) => item.comparison!.afterRentDiffMonthly));
  } else if (mode === 'biggest_rise') {
    ordered.sort(byDescending((item) => item.comparison!.payDiffAnnual));
  } else if (mode === 'newest') {
    ordered.sort(byDescending((item) => postedTime(item.postedAt)));
  }
  return [...ordered, ...unpriced];
};

export type JobComparisonSummary<T> = {
  /** Every advert across both tiers ("of 24 adverts"). */
  total: number;
  paysMoreCount: number;
  /** The biggest yearly pay rise (top of the range over their salary), or null when none pays more. */
  biggestPayRise: number | null;
  /** The advert leaving the most extra money after rent, or null when none leaves more. */
  mostAfterRent: { listing: T; comparison: AdvertComparison } | null;
  /** How many adverts each filter keeps, for the filter pills. */
  filterCounts: Record<SignedInJobFilter, number>;
};

/** The "Compared with you" summary, over both tiers together. */
export const summariseJobComparisons = <T>(
  items: readonly ComparedListing<T>[]
): JobComparisonSummary<T> => {
  let biggestPayRise: number | null = null;
  let mostAfterRent: JobComparisonSummary<T>['mostAfterRent'] = null;
  for (const { listing, comparison } of items) {
    if (!comparison) {
      continue;
    }
    if (comparison.payDiffAnnual > 0 && comparison.payDiffAnnual > (biggestPayRise ?? 0)) {
      biggestPayRise = comparison.payDiffAnnual;
    }
    const left = comparison.afterRentDiffMonthly;
    // a gain that shows as £0 isn't a winner: the tile is read rounded to the pound
    if (
      left !== null &&
      Math.round(left) > 0 &&
      left > (mostAfterRent?.comparison.afterRentDiffMonthly ?? 0)
    ) {
      mostAfterRent = { listing, comparison };
    }
  }
  const filterCounts = Object.fromEntries(
    SIGNED_IN_JOB_FILTERS.map((filter) => [
      filter,
      items.filter((item) => matchesJobFilter(item.comparison, filter)).length
    ])
  ) as Record<SignedInJobFilter, number>;
  return {
    total: items.length,
    paysMoreCount: filterCounts.pays_more,
    biggestPayRise,
    mostAfterRent,
    filterCounts
  };
};
