// "How far your pay goes" (openspec money-and-place, Phase 9a): what a signed-in user's pay is
// worth where they live. Pure, no I/O: the server gathers the stored figures and calls
// `computeMoneyAndPlace`; the card and page turn the structured result into words through i18n,
// so nothing here is user-facing text.
//
// Every figure is exact (Josh, 24 Dec 2026): nothing is rounded here, and every comparison uses
// the exact values. Rounding happens only for display, through `displayPct` and `displayPounds`.
import { calculateTakeHome } from './takeHomePay';
import type { PensionMethod, StudentLoanPlan, TakeHome, TaxRegion } from './takeHomePay';
import type { ConsumerAccountProfile } from './consumerAccount';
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

export type TakeHomeSummary = {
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

export type RentSummary = {
  average: number;
  month: string;
  /** Rent ÷ take-home, as a fraction (0.44 is 44%). */
  share: number;
  withinGuide: boolean;
  leftAfterRent: number;
  atTypicalShare: number | null;
};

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
    | { kind: 'house'; ratio: number; withinGuide: boolean }
    | null;
  tone: SummaryTone;
};

export type MoneyAndPlaceReady = {
  status: 'ready';
  place: PlaceContext;
  salary: number;
  typicalPay: { annualPay: number; national: boolean } | null;
  takeHome: TakeHomeSummary;
  rent: RentSummary | null;
  housePrice: HousePriceSummary | null;
  payVsPrices: PayVsPrices;
  summary: MoneyAndPlaceSummary;
};

/** What `GET /api/account/money-and-place` returns. */
export type MoneyAndPlaceResponse =
  | MoneyAndPlaceReady
  | { status: 'missing_place' }
  | { status: 'missing_salary' }
  /** Living in the US: take-home, rent and house prices come in 10b (openspec us-accounts-profile). */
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
export const placeContextOf = (profile: MoneyAndPlaceProfile): PlaceContext | null => {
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
  const latest = sorted[0]!;
  const previous = sorted[1]!;
  const cpihLatest = validPoint(latestPoint) ? latestPoint : null;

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
    const start = months.get(sinceMonth);
    if (!start) {
      return { status: 'unavailable' };
    }
    const prices = cpihLatest.index / start;
    const realChangePct = changePct(1 / prices);
    return {
      status: 'no_rise',
      amount: latest.amount,
      sinceMonth,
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
  const start = months.get(previousMonth);
  if (!start) {
    return { status: 'unavailable' };
  }
  let end = months.get(latestMonth);
  let endMonth = latestMonth;
  let endMonthLag = false;
  if (!end) {
    if (!cpihLatest || latestMonth < cpihLatest.month) {
      return { status: 'unavailable' };
    }
    if (previousMonth >= cpihLatest.month) {
      return { status: 'not_published_yet' };
    }
    end = cpihLatest.index;
    endMonth = cpihLatest.month;
    endMonthLag = true;
  }
  const prices = end / start;
  const pay = latest.amount / previous.amount;
  const realChangePct = changePct(pay / prices);
  return {
    status: 'ready',
    previous: { amount: previous.amount, month: previousMonth },
    latest: { amount: latest.amount, month: latestMonth },
    cpihStartMonth: previousMonth,
    cpihEndMonth: endMonth,
    endMonthLag,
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
  rent: RentSummary | null;
  housePrice: HousePriceSummary | null;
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
