// "How far your pay goes" (openspec money-and-place, Phase 9a; US in us-take-home-living, 10b):
// what a signed-in user's pay is worth where they live. Pure, no I/O: the server gathers the stored figures and calls
// `computeMoneyAndPlace`; the card and page turn the structured result into words through i18n,
// so nothing here is user-facing text.
//
// Every figure is exact (Josh, 24 Dec 2026): nothing is rounded here, and every comparison uses
// the exact values. Rounding happens only for display, through `displayPct` and `displayPounds`.
import { calculateTakeHome } from './takeHomePay';
import type { PensionMethod, StudentLoanPlan, TakeHome, TaxRegion } from './takeHomePay';
import { calculateUsTakeHome } from './usTakeHomePay';
import type { UsFilingStatus, UsTakeHome, UsTaxYear } from './usTakeHomePay';
import type { ConsumerAccountProfile, ConsumerCountry } from './consumerAccount';
import { homeCountryOf } from './consumerAccount';
import { isUsStateCode } from './usStates';
import type { SalaryHistoryEntry } from './salaryHistory';
import { sortSalaryEntries } from './salaryHistory';

/** The rent guide: rent at or under 30% of take-home. */
export const RENT_GUIDE_SHARE = 0.3;
/** Lenders' usual mortgage ceiling: about 4.5× salary. */
export const MORTGAGE_SALARY_MULTIPLE = 4.5;
export const SCOTLAND_REGION_GSS = 'S92000003';

export type Region = { gss: string; name: string };

/**
 * Which place living costs use: `both` (a separate home region), `same` ("I live where I work")
 * or `fallback` (no home region saved, so the work region, and the card says so).
 */
export type PlaceMode = 'both' | 'same' | 'fallback';

export type PlaceContext = {
  work: Region;
  living: Region;
  placeMode: PlaceMode;
};

export type CpihPointLike = { month: string; index: number };

export type MoneyAndPlaceProfile = Pick<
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
>;

export type MoneyAndPlaceInputs = {
  profile: MoneyAndPlaceProfile;
  /** Typical (median) pay for the job where they work; `national` when no regional figure exists. */
  typicalPay: { annualPay: number; national: boolean } | null;
  /** Average monthly private rent where they live. */
  rent: { average: number; month: string } | null;
  /** Average house price where they live. */
  housePrice: { average: number; month: string } | null;
  cpih: { series: CpihPointLike[]; latest: CpihPointLike | null };
  entries: SalaryHistoryEntry[];
};

export type UkTakeHomeSummary = {
  monthly: number;
  taxRegion: TaxRegion;
  studentLoan: StudentLoanPlan | null;
  pensionPct: number;
  pensionMethod: PensionMethod;
  /** No loan and no pension saved: the page says it assumed none. */
  assumedNone: boolean;
  /** Relief at source: yearly relief above 20% claimable through Self Assessment. */
  pensionReliefClaimable: number;
  /** Take-home on typical pay for the job, with the same settings; null without typical pay. */
  atTypicalMonthly: number | null;
};

/** The UK take-home summary's older name. */
export type TakeHomeSummary = UkTakeHomeSummary;

/** US take-home (us-take-home-living): no UK field appears here. */
export type UsTakeHomeSummary = {
  monthly: number;
  taxYear: UsTaxYear;
  stateCode: string;
  stateName: string;
  filingStatus: UsFilingStatus;
  retirement401kPct: number;
  /** No filing status and no 401(k) saved: the page says it assumed single and none. */
  assumedDefaults: boolean;
  /** The state taxes 401(k) contributions (Pennsylvania). */
  taxes401k: boolean;
  /** Cities or counties there levy income tax, which isn't included. */
  hasLocalIncomeTax: boolean;
  /** State income tax takes something from their pay (none in Texas, or on very low pay). */
  hasStateIncomeTax: boolean;
  /** Ids of the state's employee payroll taxes (`caSdi`), worded by the page. */
  payrollTaxes: string[];
  atTypicalMonthly: number | null;
};

export type RentSummary = {
  average: number;
  month: string;
  /** Rent ÷ take-home, as a fraction (0.44 is 44%). */
  share: number;
  withinGuide: boolean;
  leftAfterRent: number;
  atTypicalShare: number | null;
};

/** US rent: the Census figure is yearly, so it carries a year rather than a month. */
export type UsRentSummary = {
  average: number;
  year: number;
  share: number;
  withinGuide: boolean;
  leftAfterRent: number;
  atTypicalShare: number | null;
};

/**
 * US home value ÷ salary. Owners' own estimate of their home's worth, so there is no lender
 * multiple and no guide.
 */
export type UsHomeValueSummary = {
  average: number;
  year: number;
  ratio: number;
  atTypicalRatio: number | null;
};

/** Which prices "Your pay vs prices" uses in the US: the state's Census division. */
export type CpiScope = { divisionId: string; divisionName: string; states: string[] };

export type HousePriceSummary = {
  average: number;
  month: string;
  /** House price ÷ salary. */
  ratio: number;
  withinGuide: boolean;
  /** What lenders would go to on the salary alone (4.5×). */
  lenderMax: number;
  atTypicalRatio: number | null;
};

export type InflationVerdict = 'beat' | 'in_line' | 'behind';

export type PayVsPrices =
  | { status: 'needs_previous' }
  | { status: 'same_month' }
  | { status: 'too_old'; seriesStart: string | null }
  | { status: 'not_published_yet' }
  | { status: 'unavailable' }
  | {
      status: 'ready';
      previous: { amount: number; month: string };
      latest: { amount: number; month: string };
      cpihStartMonth: string;
      cpihEndMonth: string;
      /** The latest salary's month isn't published yet, so prices run to the latest CPIH month. */
      endMonthLag: boolean;
      /**
       * A salary month inside the series has no published index (US division CPI for October
       * 2025), so the nearest published month is used; `cpihStartMonth`/`cpihEndMonth` say which.
       */
      startMonthSubstituted: boolean;
      endMonthSubstituted: boolean;
      nominalChangePct: number;
      cpihChangePct: number;
      realChangePct: number;
      /** Today's salary in the previous salary's money. */
      latestInPreviousMoney: number;
      verdict: InflationVerdict;
    }
  | {
      /** The newest salaries share an amount (Josh, 24 Dec 2026): no rise since `sinceMonth`. */
      status: 'no_rise';
      amount: number;
      sinceMonth: string;
      /** The index month used for `sinceMonth`: another one when that month wasn't published. */
      cpihStartMonth: string;
      sinceMonthSubstituted: boolean;
      cpihEndMonth: string;
      cpihChangePct: number;
      /** How much less the pay buys, as a (negative) %. */
      realChangePct: number;
      verdict: InflationVerdict;
    };

export type SummaryTone = 'positive' | 'warning' | 'neutral';

/** The one-line summary as parts; the client words it. No overall score or label. */
export type MoneyAndPlaceSummary = {
  pay: { comparison: 'above' | 'in_line' | 'below'; national: boolean; workRegion: string } | null;
  /** `share` is rent ÷ take-home as a fraction. */
  rent: { share: number; withinGuide: boolean } | null;
  /** `and` when pay and rent point the same way, `though` when they differ. */
  connector: 'and' | 'though' | null;
  trailing:
    | { kind: 'inflation'; verdict: InflationVerdict }
    | { kind: 'no_rise'; sinceMonth: string; cpihChangePct: number }
    /** `withinGuide` is null in the US, where there is no lender guide to measure against. */
    | { kind: 'house'; ratio: number; withinGuide: boolean | null }
    | null;
  tone: SummaryTone;
};

export type UkMoneyAndPlaceReady = {
  status: 'ready';
  country: 'uk';
  currency: 'GBP';
  place: PlaceContext;
  salary: number;
  typicalPay: { annualPay: number; national: boolean } | null;
  takeHome: UkTakeHomeSummary;
  /**
   * Their settings for take-home in the US (`takeHomeSettingsFor`), so a US salary page carries
   * their pension % across (us-job-comparisons). Added by the server from the whole profile.
   */
  abroadTakeHome?: UsTakeHomeSettings;
  rent: RentSummary | null;
  housePrice: HousePriceSummary | null;
  payVsPrices: PayVsPrices;
  summary: MoneyAndPlaceSummary;
};

/** Living in the US (us-take-home-living): dollars, and none of the UK-only fields. */
export type UsMoneyAndPlaceReady = {
  status: 'ready';
  country: 'usa';
  currency: 'USD';
  place: PlaceContext;
  salary: number;
  typicalPay: { annualPay: number; national: boolean } | null;
  takeHome: UsTakeHomeSummary;
  /** Their settings for take-home in the UK, as `abroadTakeHome` on the UK reading. */
  abroadTakeHome?: UkTakeHomeSettings;
  rent: UsRentSummary | null;
  homeValue: UsHomeValueSummary | null;
  payVsPrices: PayVsPrices;
  /** Null when no division CPI is stored yet. */
  cpiScope: CpiScope | null;
  summary: MoneyAndPlaceSummary;
};

export type MoneyAndPlaceReady = UkMoneyAndPlaceReady | UsMoneyAndPlaceReady;
/** The design's name for the union. */
export type CountryMoneyAndPlaceReady = MoneyAndPlaceReady;

/** What `GET /api/account/money-and-place` returns. */
export type MoneyAndPlaceResponse =
  | MoneyAndPlaceReady
  | { status: 'missing_place' }
  | { status: 'missing_salary' }
  /** Living in the US while US accounts are off (openspec us-accounts-profile). */
  | { status: 'coming_soon'; place: PlaceContext };

/** A number rounded for display only, to `decimals` places (a house price ratio: 6.7). Never -0. */
export const displayNumber = (value: number, decimals = 0): number => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor + 0;
};

/**
 * A fraction as a percentage, rounded for display only: `0.4418` → 44 (44.2 with one decimal).
 * Never -0, so a tiny fall never reads as "-0.0%".
 */
export const displayPct = (fraction: number, decimals = 0): number =>
  displayNumber(fraction * 100, decimals);

/** Pounds rounded for display only, to the nearest `step` (1, 100, 1,000). Never -0. */
export const displayPounds = (value: number, step = 1): number =>
  Math.round(value / step) * step + 0;

// Floating-point noise, not rounding: 1.1 / 1.1 can come out a hair off 1, which mustn't read
// as beating or falling behind inflation
const EPSILON = 1e-9;

const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const YEAR_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

// Stored figures are checked once here, so a damaged index, amount or date drops out as "no
// figure" instead of dividing by zero or comparing a malformed month
const validPoint = (point: CpihPointLike | null | undefined): point is CpihPointLike =>
  Boolean(point) && YEAR_MONTH.test(String(point?.month)) && isPositive(point?.index);

const validEntry = (entry: SalaryHistoryEntry): boolean =>
  isPositive(entry.amount) &&
  typeof entry.date === 'string' &&
  YEAR_MONTH.test(entry.date.slice(0, 7));

/** The work region, and where living costs come from. Null with no work region. */
/** The fields a place comes from, shared by the UK and US profiles. */
export type PlaceFields = Pick<
  ConsumerAccountProfile,
  'location' | 'locationGss' | 'homeLocation' | 'homeLocationGss' | 'liveWhereYouWork'
>;

export const placeContextOf = (profile: PlaceFields): PlaceContext | null => {
  if (!profile.location || !profile.locationGss) {
    return null;
  }
  const work = { gss: profile.locationGss, name: profile.location };
  if (profile.liveWhereYouWork) {
    return { work, living: work, placeMode: 'same' };
  }
  if (profile.homeLocation && profile.homeLocationGss) {
    return {
      work,
      living: { gss: profile.homeLocationGss, name: profile.homeLocation },
      placeMode: 'both'
    };
  }
  return { work, living: work, placeMode: 'fallback' };
};

/** Scottish income tax follows where someone lives (gov.uk/scottish-income-tax). */
export const taxRegionForGss = (regionGss: string | null | undefined): TaxRegion =>
  regionGss === SCOTLAND_REGION_GSS ? 'scotland' : 'rUK';

const yearMonth = (iso: string): string => iso.slice(0, 7);

const changePct = (ratio: number): number => (ratio - 1) * 100;

const verdictOf = (realChangePct: number): InflationVerdict =>
  realChangePct > EPSILON ? 'beat' : realChangePct < -EPSILON ? 'behind' : 'in_line';

const monthNumber = (month: string): number =>
  Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7));

type ResolvedPoint = { month: string; index: number; substituted: boolean };

/**
 * The index for `month`. A month missing strictly inside the series (US division CPI has no
 * October 2025: the federal funding lapse) uses the nearest published month either side, the
 * earlier on a tie, and never `exclude` (the other end of the comparison). Null otherwise.
 */
const resolvePoint = (
  month: string,
  points: CpihPointLike[],
  months: Map<string, number>,
  bounds: { start: string; end: string },
  exclude?: string
): ResolvedPoint | null => {
  const index = months.get(month);
  if (index !== undefined) {
    return { month, index, substituted: false };
  }
  if (month <= bounds.start || month >= bounds.end) {
    return null;
  }
  const distance = (point: CpihPointLike): number =>
    Math.abs(monthNumber(point.month) - monthNumber(month));
  const nearest = points
    .filter((point) => point.month !== exclude)
    .reduce<CpihPointLike | null>((best, point) => {
      if (!best) {
        return point;
      }
      const closer = distance(point) - distance(best);
      return closer < 0 || (closer === 0 && point.month < best.month) ? point : best;
    }, null);
  return nearest ? { month: nearest.month, index: nearest.index, substituted: true } : null;
};

/**
 * Whether the last change in pay beat inflation (CPIH), from the two newest salary entries.
 * When those share an amount, it says how long since the salary last changed and how far prices
 * have risen since, up to the latest published month, rather than a 0% "rise".
 */
export const computePayVsPrices = (
  entries: SalaryHistoryEntry[],
  series: CpihPointLike[],
  latestPoint: CpihPointLike | null
): PayVsPrices => {
  const sorted = sortSalaryEntries(entries.filter(validEntry));
  if (sorted.length < 2) {
    return { status: 'needs_previous' };
  }
  const points = series.filter(validPoint);
  const months = new Map(points.map((point) => [point.month, point.index]));
  const seriesStart = points.reduce<string | null>(
    (first, point) => (first === null || point.month < first ? point.month : first),
    null
  );
  const seriesEnd = points.reduce((last, point) => (point.month > last ? point.month : last), '');
  const latest = sorted[0]!;
  const previous = sorted[1]!;
  const cpihLatest = validPoint(latestPoint) ? latestPoint : null;
  const bounds = { start: seriesStart ?? '', end: cpihLatest?.month ?? seriesEnd };

  if (latest.amount === previous.amount) {
    let since = previous;
    for (const entry of sorted.slice(2)) {
      if (entry.amount !== latest.amount) {
        break;
      }
      since = entry;
    }
    const sinceMonth = yearMonth(since.date);
    if (seriesStart === null || sinceMonth < seriesStart) {
      return { status: 'too_old', seriesStart };
    }
    if (!cpihLatest || sinceMonth >= cpihLatest.month) {
      return { status: 'not_published_yet' };
    }
    const start = resolvePoint(sinceMonth, points, months, bounds, cpihLatest.month);
    if (!start) {
      return { status: 'unavailable' };
    }
    const prices = cpihLatest.index / start.index;
    const realChangePct = changePct(1 / prices);
    return {
      status: 'no_rise',
      amount: latest.amount,
      sinceMonth,
      cpihStartMonth: start.month,
      sinceMonthSubstituted: start.substituted,
      cpihEndMonth: cpihLatest.month,
      cpihChangePct: changePct(prices),
      realChangePct,
      verdict: verdictOf(realChangePct)
    };
  }

  const latestMonth = yearMonth(latest.date);
  const previousMonth = yearMonth(previous.date);
  if (latestMonth === previousMonth) {
    return { status: 'same_month' };
  }
  if (seriesStart === null || previousMonth < seriesStart) {
    return { status: 'too_old', seriesStart };
  }
  const start = resolvePoint(previousMonth, points, months, bounds, latestMonth);
  if (!start) {
    return { status: 'unavailable' };
  }
  let end = resolvePoint(latestMonth, points, months, bounds, start.month);
  let endMonthLag = false;
  if (!end) {
    if (!cpihLatest || latestMonth < cpihLatest.month) {
      return { status: 'unavailable' };
    }
    if (previousMonth >= cpihLatest.month) {
      return { status: 'not_published_yet' };
    }
    end = { month: cpihLatest.month, index: cpihLatest.index, substituted: false };
    endMonthLag = true;
  }
  const prices = end.index / start.index;
  const pay = latest.amount / previous.amount;
  const realChangePct = changePct(pay / prices);
  return {
    status: 'ready',
    previous: { amount: previous.amount, month: previousMonth },
    latest: { amount: latest.amount, month: latestMonth },
    cpihStartMonth: start.month,
    cpihEndMonth: end.month,
    endMonthLag,
    startMonthSubstituted: start.substituted,
    endMonthSubstituted: end.substituted,
    nominalChangePct: changePct(pay),
    cpihChangePct: changePct(prices),
    realChangePct,
    latestInPreviousMoney: latest.amount / prices,
    verdict: verdictOf(realChangePct)
  };
};

/** The summary line's parts, from the figures and the yardsticks only. */
export const buildMoneyAndPlaceSummary = ({
  salary,
  typicalPay,
  workRegion,
  rent,
  housePrice,
  payVsPrices
}: {
  salary: number;
  typicalPay: { annualPay: number; national: boolean } | null;
  workRegion: string;
  rent: { share: number; withinGuide: boolean } | null;
  /** The UK house price, or the US home value with `withinGuide: null` (no lender guide). */
  housePrice: { ratio: number; withinGuide: boolean | null } | null;
  payVsPrices: PayVsPrices;
}): MoneyAndPlaceSummary => {
  const pay = typicalPay
    ? {
        comparison:
          salary > typicalPay.annualPay
            ? ('above' as const)
            : salary === typicalPay.annualPay
              ? ('in_line' as const)
              : ('below' as const),
        national: typicalPay.national,
        workRegion
      }
    : null;
  const payOk = pay ? pay.comparison !== 'below' : null;
  const rentPart = rent ? { share: rent.share, withinGuide: rent.withinGuide } : null;
  const rentOk = rentPart ? rentPart.withinGuide : null;
  const connector = pay && rentPart ? (payOk === rentOk ? 'and' : 'though') : null;

  let trailing: MoneyAndPlaceSummary['trailing'] = null;
  let inflation: InflationVerdict | null = null;
  if (payVsPrices.status === 'ready') {
    inflation = payVsPrices.verdict;
    trailing = { kind: 'inflation', verdict: inflation };
  } else if (payVsPrices.status === 'no_rise' && payVsPrices.verdict === 'behind') {
    inflation = 'behind';
    trailing = {
      kind: 'no_rise',
      sinceMonth: payVsPrices.sinceMonth,
      cpihChangePct: payVsPrices.cpihChangePct
    };
  } else if (housePrice) {
    trailing = { kind: 'house', ratio: housePrice.ratio, withinGuide: housePrice.withinGuide };
  }

  const stretched = payOk === false || rentOk === false || inflation === 'behind';
  const anySignal = pay !== null || rentPart !== null || inflation !== null;
  const tone: SummaryTone = stretched
    ? 'warning'
    : anySignal || (housePrice && housePrice.withinGuide)
      ? 'positive'
      : 'neutral';
  return { pay, rent: rentPart, connector, trailing, tone };
};

/** Everything "How far your pay goes" shows, from the stored figures. */
export const computeMoneyAndPlace = (inputs: MoneyAndPlaceInputs): MoneyAndPlaceResponse => {
  const { profile, cpih, entries } = inputs;
  const typicalPay =
    inputs.typicalPay && isPositive(inputs.typicalPay.annualPay) ? inputs.typicalPay : null;
  const rentIn = inputs.rent && isPositive(inputs.rent.average) ? inputs.rent : null;
  const houseIn =
    inputs.housePrice && isPositive(inputs.housePrice.average) ? inputs.housePrice : null;
  const salary = profile.salary;
  if (!isPositive(salary)) {
    return { status: 'missing_salary' };
  }
  const place = placeContextOf(profile);
  if (!place) {
    return { status: 'missing_place' };
  }

  const taxRegion = taxRegionForGss(place.living.gss);
  const pensionPct = profile.pensionPct ?? 0;
  const pensionMethod = profile.pensionMethod ?? 'salary_sacrifice';
  const takeHomeAt = (gross: number): TakeHome =>
    calculateTakeHome({
      gross,
      taxRegion,
      studentLoans: profile.studentLoan ? [profile.studentLoan] : [],
      pensionPct,
      pensionMethod
    });
  const own = takeHomeAt(salary);
  const monthly = own.netMonthly;
  const atTypicalMonthly = typicalPay ? takeHomeAt(typicalPay.annualPay).netMonthly : null;
  const takeHome: TakeHomeSummary = {
    monthly,
    taxRegion,
    studentLoan: profile.studentLoan,
    pensionPct,
    pensionMethod,
    assumedNone: !profile.studentLoan && pensionPct === 0,
    pensionReliefClaimable: own.pensionReliefClaimable,
    atTypicalMonthly
  };

  const rent: RentSummary | null =
    rentIn && monthly > 0
      ? {
          average: rentIn.average,
          month: rentIn.month,
          share: rentIn.average / monthly,
          withinGuide: rentIn.average / monthly <= RENT_GUIDE_SHARE,
          leftAfterRent: monthly - rentIn.average,
          atTypicalShare:
            atTypicalMonthly !== null && atTypicalMonthly > 0
              ? rentIn.average / atTypicalMonthly
              : null
        }
      : null;

  const housePrice: HousePriceSummary | null = houseIn
    ? {
        average: houseIn.average,
        month: houseIn.month,
        ratio: houseIn.average / salary,
        withinGuide: houseIn.average / salary <= MORTGAGE_SALARY_MULTIPLE,
        lenderMax: salary * MORTGAGE_SALARY_MULTIPLE,
        atTypicalRatio: typicalPay ? houseIn.average / typicalPay.annualPay : null
      }
    : null;

  const payVsPrices = computePayVsPrices(entries, cpih.series, cpih.latest);
  return {
    status: 'ready',
    country: 'uk',
    currency: 'GBP',
    place,
    salary,
    typicalPay,
    takeHome,
    rent,
    housePrice,
    payVsPrices,
    summary: buildMoneyAndPlaceSummary({
      salary,
      typicalPay,
      workRegion: place.work.name,
      rent,
      housePrice,
      payVsPrices
    })
  };
};

// ---------- Living in the US (openspec us-take-home-living) ----------

export type UsMoneyAndPlaceProfile = Pick<
  ConsumerAccountProfile,
  | 'salary'
  | 'location'
  | 'locationGss'
  | 'homeLocation'
  | 'homeLocationGss'
  | 'liveWhereYouWork'
  | 'filingStatus'
  | 'retirement401kPct'
>;

export type UsMoneyAndPlaceInputs = {
  profile: UsMoneyAndPlaceProfile;
  /** BLS typical pay where they work, in dollars; null when they work in the UK. */
  typicalPay: { annualPay: number; national: boolean } | null;
  /** Census median gross rent where they live, a month. */
  rent: { average: number; year: number } | null;
  /** Census median home value where they live. */
  homeValue: { average: number; year: number } | null;
  /** The living state's division CPI. */
  cpi: { series: CpihPointLike[]; latest: CpihPointLike | null };
  cpiScope: CpiScope | null;
  /** Salary history in dollars. */
  entries: SalaryHistoryEntry[];
};

/**
 * Everything "How far your pay goes" shows for someone living in the US, in dollars: take-home
 * under the living state's taxes with their filing status and 401(k), Census rent against the
 * 30% guide, home value ÷ salary with no lender line, and pay against division CPI.
 */
export const computeUsMoneyAndPlace = (inputs: UsMoneyAndPlaceInputs): MoneyAndPlaceResponse => {
  const { profile, cpi, entries } = inputs;
  const typicalPay =
    inputs.typicalPay && isPositive(inputs.typicalPay.annualPay) ? inputs.typicalPay : null;
  const rentIn = inputs.rent && isPositive(inputs.rent.average) ? inputs.rent : null;
  const homeIn = inputs.homeValue && isPositive(inputs.homeValue.average) ? inputs.homeValue : null;
  const salary = profile.salary;
  if (!isPositive(salary)) {
    return { status: 'missing_salary' };
  }
  const place = placeContextOf(profile);
  if (!place || !isUsStateCode(place.living.gss)) {
    return { status: 'missing_place' };
  }

  const filingStatus = profile.filingStatus ?? 'single';
  const retirement401kPct = profile.retirement401kPct ?? 0;
  const takeHomeAt = (gross: number): UsTakeHome =>
    calculateUsTakeHome({ gross, state: place.living.gss, filingStatus, retirement401kPct });
  const own = takeHomeAt(salary);
  const monthly = own.netMonthly;
  const atTypicalMonthly = typicalPay ? takeHomeAt(typicalPay.annualPay).netMonthly : null;
  const takeHome: UsTakeHomeSummary = {
    monthly,
    taxYear: own.taxYear,
    stateCode: own.stateCode,
    stateName: own.stateName,
    filingStatus,
    retirement401kPct,
    assumedDefaults: profile.filingStatus === null && retirement401kPct === 0,
    taxes401k: own.taxes401k,
    hasLocalIncomeTax: own.hasLocalIncomeTax,
    hasStateIncomeTax: own.stateIncomeTax > 0,
    payrollTaxes: own.payrollTaxes.map((tax) => tax.id),
    atTypicalMonthly
  };

  const rent: UsRentSummary | null =
    rentIn && monthly > 0
      ? {
          average: rentIn.average,
          year: rentIn.year,
          share: rentIn.average / monthly,
          withinGuide: rentIn.average / monthly <= RENT_GUIDE_SHARE,
          leftAfterRent: monthly - rentIn.average,
          atTypicalShare:
            atTypicalMonthly !== null && atTypicalMonthly > 0
              ? rentIn.average / atTypicalMonthly
              : null
        }
      : null;

  const homeValue: UsHomeValueSummary | null = homeIn
    ? {
        average: homeIn.average,
        year: homeIn.year,
        ratio: homeIn.average / salary,
        atTypicalRatio: typicalPay ? homeIn.average / typicalPay.annualPay : null
      }
    : null;

  const payVsPrices = computePayVsPrices(entries, cpi.series, cpi.latest);
  return {
    status: 'ready',
    country: 'usa',
    currency: 'USD',
    place,
    salary,
    typicalPay,
    takeHome,
    rent,
    homeValue,
    payVsPrices,
    cpiScope: inputs.cpiScope,
    summary: buildMoneyAndPlaceSummary({
      salary,
      typicalPay,
      workRegion: place.work.name,
      rent,
      housePrice: homeValue ? { ratio: homeValue.ratio, withinGuide: null } : null,
      payVsPrices
    })
  };
};

// ---------- Take-home settings for either country (openspec us-job-comparisons) ----------

/** UK take-home settings with their defaults applied. */
export type UkTakeHomeSettings = {
  studentLoan: StudentLoanPlan | null;
  pensionPct: number;
  pensionMethod: PensionMethod;
};

/** US take-home settings with their defaults applied. */
export type UsTakeHomeSettings = { filingStatus: UsFilingStatus; retirement401kPct: number };

export type TakeHomeSettingsProfile = Pick<
  ConsumerAccountProfile,
  | 'country'
  | 'locationGss'
  | 'homeLocationGss'
  | 'liveWhereYouWork'
  | 'studentLoan'
  | 'pensionPct'
  | 'pensionMethod'
  | 'filingStatus'
  | 'retirement401kPct'
>;

/**
 * The take-home settings for working out pay in `country`: the ones saved for that country, with
 * the home country's retirement percentage filling an empty one (UK pension ↔ US 401(k)), so the
 * other country's take-home isn't flattered by suddenly saving nothing (Josh, 28 Dec 2026). Filing
 * status is single and the pension salary sacrifice when none is saved, and a student loan applies
 * only when one is saved. The job cards and the salary pages both take settings from here.
 */
export function takeHomeSettingsFor(
  profile: TakeHomeSettingsProfile,
  country: 'uk'
): UkTakeHomeSettings;
export function takeHomeSettingsFor(
  profile: TakeHomeSettingsProfile,
  country: 'usa'
): UsTakeHomeSettings;
export function takeHomeSettingsFor(
  profile: TakeHomeSettingsProfile,
  country: ConsumerCountry
): UkTakeHomeSettings | UsTakeHomeSettings {
  const home = homeCountryOf(profile);
  const homePct = (home === 'uk' ? profile.pensionPct : profile.retirement401kPct) ?? 0;
  if (country === 'uk') {
    return {
      studentLoan: profile.studentLoan ?? null,
      pensionPct: profile.pensionPct ?? (home === 'uk' ? 0 : homePct),
      pensionMethod: profile.pensionMethod ?? 'salary_sacrifice'
    };
  }
  return {
    filingStatus: profile.filingStatus ?? 'single',
    retirement401kPct: profile.retirement401kPct ?? (home === 'usa' ? 0 : homePct)
  };
}
