// Job adverts compared with a signed-in user (openspec jobs-and-salary-pages, Phase 9b; US and
// other-country adverts in us-job-comparisons, 10d). Pure, no I/O: the server resolves each
// advert's place and gathers the rents and typical pay, then calls `computeAdvertComparison`; the
// /jobs page filters, sorts and sums the results with the helpers below. Nothing here is
// user-facing text: the card turns reasons into words through i18n.
//
// Like 9a (shared/utils/moneyAndPlace.ts), every figure is exact; rounding happens only for display.
// Money comes out in the user's home currency (where they live). An advert in the other country
// counts as a move there, with that country's take-home, and is converted at the ECB rate.
import type { ConsumerCountry } from './consumerAccount';
import { convertCurrency, type Currency } from './exchangeRate';
import type { SalaryPeriod } from './market-data';
import {
  type PlaceContext,
  type Region,
  taxRegionForGss,
  type UkTakeHomeSettings,
  type UsTakeHomeSettings
} from './moneyAndPlace';
import { calculateTakeHome } from './takeHomePay';
import { calculateUsTakeHome } from './usTakeHomePay';
import { isUsStateCode } from './usStates';

/** Hours in a full-time year (40 a week): an hourly advert is compared as full-time pay (Josh). */
export const FULL_TIME_HOURS_A_YEAR = 2080;

/**
 * How a free-text salary is quoted: `$25 per hour`, `£500 a week`, `$5,000 per month`, or a yearly
 * figure. Null when the text has no figure at all.
 */
export const detectSalaryPeriod = (rawSalary: unknown): SalaryPeriod | null => {
  const text = typeof rawSalary === 'string' ? rawSalary.toLowerCase() : '';
  if (!/\d/.test(text)) {
    return null;
  }
  if (text.includes('month') || /\bmos?\b/.test(text)) {
    return 'month';
  }
  if (text.includes('week') || /\bwks?\b/.test(text)) {
    return 'week';
  }
  if (text.includes('hour') || /\bhr(?:s)?\b/.test(text)) {
    return 'hour';
  }
  return 'year';
};

/** Where an advert is: a UK region or US state, remote (says remote, no place), or unplaced. */
export type AdvertPlace =
  { kind: 'region'; region: Region } | { kind: 'remote' } | { kind: 'unresolved' };

export type AdvertPlaceKind = AdvertPlace['kind'];

/**
 * Why a figure shows "–": the advert can't be placed, a move place has no rent figure, the
 * searched title matched no job, or the official data has no figure for the job at all.
 */
export type ComparisonReason = 'unplaced' | 'no_rent' | 'no_match' | 'no_figure';

/** Typical (median) pay for the searched job; `national` when it's the country-wide figure. */
export type TypicalPayFigure = { annualPay: number; national: boolean };

export type AdvertComparison = {
  placeKind: AdvertPlaceKind;
  /** The country the advert is in. */
  advertCountry: ConsumerCountry;
  /** The currency every money figure below is in: where the user lives. */
  homeCurrency: Currency;
  /** The currency the advert pays in. */
  advertCurrency: Currency;
  /** The advert's region or state, for `region` adverts only. */
  regionGss: string | null;
  regionName: string | null;
  /** True when the advert means moving (elsewhere, or the other country); null when unplaced. */
  isMove: boolean | null;
  /** The figure compared: the top of the advert's range, in the home currency. */
  advertPay: number;
  /** For an hourly advert, its full-time hourly rate in the advert's currency; null otherwise. */
  hourlyRate: number | null;
  /** Advert take-home minus their take-home, a month, or null with `takeHomeReason`. */
  takeHomeDiffMonthly: number | null;
  takeHomeReason: ComparisonReason | null;
  /** Top of the range minus their salary, a year. */
  payDiffAnnual: number;
  /** The difference left after rent, a month, or null with `afterRentReason`. */
  afterRentDiffMonthly: number | null;
  afterRentReason: ComparisonReason | null;
  /** Typical pay the advert is set against, in the home currency, or null with `typicalReason`. */
  typicalAnnual: number | null;
  /** True when `typicalAnnual` is the country-wide figure ("Typical in the UK" / "in the US"). */
  typicalNational: boolean;
  /** Where the regional typical figure is from: the advert's place, or where they work (remote). */
  typicalRegionName: string | null;
  typicalDiffAnnual: number | null;
  typicalReason: ComparisonReason | null;
};

/** The signed-in user's side of every comparison. */
export type ComparisonBaseline = {
  /** Their saved salary, or a figure typed for one visit, in the home currency. */
  salary: number;
  place: PlaceContext;
  /** Where they live, and its currency. */
  homeCountry: ConsumerCountry;
  homeCurrency: Currency;
  /** Take-home settings for each country (`takeHomeSettingsFor`). */
  takeHome: { uk: UkTakeHomeSettings; usa: UsTakeHomeSettings };
};

export type AdvertComparisonInput = {
  salaryMin: number | null | undefined;
  salaryMax: number | null | undefined;
  place: AdvertPlace;
  /** The country the adverts were searched in, and its currency. */
  advertCountry: ConsumerCountry;
  advertCurrency: Currency;
  /** Dollars per pound, needed when the advert's currency isn't the home one. */
  usdPerGbp?: number | null;
  /** True when the advert quoted an hourly rate (already turned into full-time yearly pay). */
  isHourly?: boolean;
  /** Monthly rent by place code, each in its own country's currency; missing or null has none. */
  rentByRegion: Readonly<Record<string, number | null | undefined>>;
  /**
   * Typical pay for the searched job by place code, in the advert's currency (the country-wide
   * fallback already applied). A remote advert reads `remoteTypicalKey`.
   */
  typicalByRegion: Readonly<Record<string, TypicalPayFigure | null | undefined>>;
  /** Where a remote advert's typical pay comes from; the work place when unset. */
  remoteTypicalKey?: string;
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

const countryOfPlace = (gss: string): ConsumerCountry => (isUsStateCode(gss) ? 'usa' : 'uk');
const currencyOfCountry = (country: ConsumerCountry): Currency =>
  country === 'usa' ? 'USD' : 'GBP';

/**
 * One advert set against the user. Null when the advert has no salary: it gets no comparison and
 * sorts last. Tax follows where they'd live (9a): where they live now unless the advert means a
 * move, then the advert's place (Scottish bands for a move to Scotland, that state's taxes for a
 * move to a US state). An advert in the other country always means a move; one there that can't
 * be placed has no take-home, since we don't know whose taxes it would be.
 */
export const computeAdvertComparison = (
  baseline: ComparisonBaseline,
  input: AdvertComparisonInput
): AdvertComparison | null => {
  const advertPayNative = advertPayOf(input.salaryMin, input.salaryMax);
  if (advertPayNative === null) {
    return null;
  }
  const { homeCountry, homeCurrency } = baseline;
  const { advertCountry, advertCurrency } = input;
  const toHome = (amount: number, from: Currency): number => {
    if (from === homeCurrency) {
      return amount;
    }
    if (!isPositive(input.usdPerGbp)) {
      throw new Error('An exchange rate is needed to compare an advert in another currency.');
    }
    return convertCurrency(amount, from, homeCurrency, input.usdPerGbp);
  };
  const advertPay = toHome(advertPayNative, advertCurrency);

  // take-home a month in the home currency, for gross pay in `currency`, living at `gss`
  const netMonthlyAt = (gross: number, currency: Currency, gss: string): number => {
    if (countryOfPlace(gss) === 'usa') {
      const settings = baseline.takeHome.usa;
      const net = calculateUsTakeHome({
        gross,
        state: gss,
        filingStatus: settings.filingStatus,
        retirement401kPct: settings.retirement401kPct
      }).netMonthly;
      return toHome(net, currency);
    }
    const settings = baseline.takeHome.uk;
    const net = calculateTakeHome({
      gross,
      taxRegion: taxRegionForGss(gss),
      studentLoans: settings.studentLoan ? [settings.studentLoan] : [],
      pensionPct: settings.pensionPct,
      pensionMethod: settings.pensionMethod
    }).netMonthly;
    return toHome(net, currency);
  };

  const { work, living } = baseline.place;
  const otherCountry = advertCountry !== homeCountry;
  const advertRegion = input.place.kind === 'region' ? input.place.region : null;
  const isMove =
    input.place.kind === 'unresolved'
      ? null
      : advertRegion !== null &&
        (otherCountry || (advertRegion.gss !== work.gss && advertRegion.gss !== living.gss));

  const currentNet = netMonthlyAt(baseline.salary, homeCurrency, living.gss);
  let takeHomeDiffMonthly: number | null = null;
  let takeHomeReason: ComparisonReason | null = null;
  let advertNet: number | null = null;
  if (isMove && advertRegion) {
    advertNet = netMonthlyAt(advertPayNative, advertCurrency, advertRegion.gss);
  } else if (isMove === false || !otherCountry) {
    // no move (or a same-country advert we can't place): their own taxes, where they live now
    advertNet = netMonthlyAt(advertPay, homeCurrency, living.gss);
  } else {
    takeHomeReason = 'unplaced';
  }
  if (advertNet !== null) {
    takeHomeDiffMonthly = advertNet - currentNet;
  }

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
    if (isPositive(advertRent) && isPositive(currentRent) && advertNet !== null) {
      const advertRentHome = toHome(advertRent, advertCurrency);
      const currentRentHome = toHome(currentRent, currencyOfCountry(countryOfPlace(living.gss)));
      afterRentDiffMonthly = advertNet - advertRentHome - (currentNet - currentRentHome);
    } else {
      afterRentReason = 'no_rent';
    }
  }

  // remote: typical pay where they work, since that's the job market they're in
  const typicalKey =
    input.place.kind === 'remote' ? (input.remoteTypicalKey ?? work.gss) : advertRegion?.gss;
  const typicalPlaceName =
    input.place.kind === 'remote'
      ? typicalKey === work.gss
        ? work.name
        : typicalKey === living.gss
          ? living.name
          : null
      : (advertRegion?.name ?? null);
  let typical: TypicalPayFigure | null = null;
  let typicalReason: ComparisonReason | null = null;
  if (!typicalKey) {
    typicalReason = 'unplaced';
  } else if (!input.socMatched) {
    typicalReason = 'no_match';
  } else {
    const figure = input.typicalByRegion[typicalKey];
    if (figure && isPositive(figure.annualPay)) {
      typical = figure;
    } else {
      typicalReason = 'no_figure';
    }
  }
  const typicalAnnual = typical ? toHome(typical.annualPay, advertCurrency) : null;

  return {
    placeKind: input.place.kind,
    advertCountry,
    homeCurrency,
    advertCurrency,
    regionGss: advertRegion?.gss ?? null,
    regionName: advertRegion?.name ?? null,
    isMove,
    advertPay,
    hourlyRate: input.isHourly ? advertPayNative / FULL_TIME_HOURS_A_YEAR : null,
    takeHomeDiffMonthly,
    takeHomeReason,
    payDiffAnnual: advertPay - baseline.salary,
    afterRentDiffMonthly,
    afterRentReason,
    typicalAnnual,
    typicalNational: typical?.national ?? false,
    typicalRegionName: typical && !typical.national ? typicalPlaceName : null,
    typicalDiffAnnual: typicalAnnual !== null ? advertPay - typicalAnnual : null,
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
