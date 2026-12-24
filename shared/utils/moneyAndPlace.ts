// "How far your pay goes" (openspec money-and-place, Phase 9a): what a signed-in user's pay is
// worth where they live. Pure, no I/O: the server gathers the stored figures and calls
// `computeMoneyAndPlace`; the card and page turn the structured result into words through i18n,
// so nothing here is user-facing text.
import { calculateTakeHome } from './takeHomePay';
import type { PensionMethod, StudentLoanPlan, TaxRegion } from './takeHomePay';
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
  /** Rent ÷ take-home, to 3 decimal places. */
  share: number;
  withinGuide: boolean;
  leftAfterRent: number;
  atTypicalShare: number | null;
};

export type HousePriceSummary = {
  average: number;
  month: string;
  /** House price ÷ salary, to 1 decimal place. */
  ratio: number;
  withinGuide: boolean;
  /** About what lenders would go to on the salary alone (4.5×), to the nearest £1,000. */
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
  rent: { pct: number; withinGuide: boolean } | null;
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
  MoneyAndPlaceReady | { status: 'missing_place' } | { status: 'missing_salary' };

const round = (value: number, places: number): number => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};
const round1 = (value: number): number => round(value, 1);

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

/** Scottish income tax follows where someone lives (HMRC's residence rule). */
export const taxRegionForGss = (regionGss: string | null | undefined): TaxRegion =>
  regionGss === SCOTLAND_REGION_GSS ? 'scotland' : 'rUK';

const yearMonth = (iso: string): string => iso.slice(0, 7);

const changePct = (ratio: number): number => round1((ratio - 1) * 100);

const verdictOf = (realChangePct: number): InflationVerdict =>
  realChangePct > 0 ? 'beat' : realChangePct < 0 ? 'behind' : 'in_line';

const inPreviousMoney = (amount: number): number =>
  amount >= 1000 ? Math.round(amount / 100) * 100 : Math.round(amount);

/**
 * Whether the last change in pay beat inflation (CPIH), from the two newest salary entries.
 * When those share an amount, it says how long since the salary last changed and how far prices
 * have risen since, up to the latest published month, rather than a 0% "rise".
 */
export const computePayVsPrices = (
  entries: SalaryHistoryEntry[],
  series: CpihPointLike[],
  cpihLatest: CpihPointLike | null
): PayVsPrices => {
  const sorted = sortSalaryEntries(entries);
  if (sorted.length < 2) {
    return { status: 'needs_previous' };
  }
  const months = new Map(series.map((point) => [point.month, point.index]));
  const seriesStart = series.reduce<string | null>(
    (first, point) => (first === null || point.month < first ? point.month : first),
    null
  );
  const latest = sorted[0]!;
  const previous = sorted[1]!;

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
    latestInPreviousMoney: inPreviousMoney(latest.amount / prices),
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
  const rentPart = rent
    ? { pct: Math.round(rent.share * 100), withinGuide: rent.withinGuide }
    : null;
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
  const { profile, typicalPay, cpih, entries } = inputs;
  const salary = profile.salary;
  if (typeof salary !== 'number' || salary <= 0) {
    return { status: 'missing_salary' };
  }
  const place = placeContextOf(profile);
  if (!place) {
    return { status: 'missing_place' };
  }

  const taxRegion = taxRegionForGss(place.living.gss);
  const pensionPct = profile.pensionPct ?? 0;
  const pensionMethod = profile.pensionMethod ?? 'salary_sacrifice';
  const takeHomeAt = (gross: number) =>
    calculateTakeHome({
      gross,
      taxRegion,
      studentLoans: profile.studentLoan ? [profile.studentLoan] : [],
      pensionPct,
      pensionMethod
    });
  const own = takeHomeAt(salary);
  const monthly = Math.round(own.netMonthly);
  const atTypicalMonthly = typicalPay
    ? Math.round(takeHomeAt(typicalPay.annualPay).netMonthly)
    : null;
  const takeHome: TakeHomeSummary = {
    monthly,
    taxRegion,
    studentLoan: profile.studentLoan,
    pensionPct,
    pensionMethod,
    assumedNone: !profile.studentLoan && pensionPct === 0,
    pensionReliefClaimable: Math.round(own.pensionReliefClaimable),
    atTypicalMonthly
  };

  const rent: RentSummary | null =
    inputs.rent && monthly > 0
      ? {
          average: inputs.rent.average,
          month: inputs.rent.month,
          share: round(inputs.rent.average / monthly, 3),
          withinGuide: inputs.rent.average / monthly <= RENT_GUIDE_SHARE,
          leftAfterRent: Math.round(monthly - inputs.rent.average),
          atTypicalShare:
            atTypicalMonthly && atTypicalMonthly > 0
              ? round(inputs.rent.average / atTypicalMonthly, 3)
              : null
        }
      : null;

  const housePrice: HousePriceSummary | null = inputs.housePrice
    ? {
        average: inputs.housePrice.average,
        month: inputs.housePrice.month,
        ratio: round1(inputs.housePrice.average / salary),
        withinGuide: inputs.housePrice.average / salary <= MORTGAGE_SALARY_MULTIPLE,
        lenderMax: Math.round((salary * MORTGAGE_SALARY_MULTIPLE) / 1000) * 1000,
        atTypicalRatio: typicalPay ? round1(inputs.housePrice.average / typicalPay.annualPay) : null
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
