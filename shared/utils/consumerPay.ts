// The dashboard's "Your pay" card (openspec dashboard; us-accounts-profile): the shape
// `GET /api/account/pay` returns and the pay bar's maths. Official figures only, worked out on the
// server from the account.
import type { ConsumerCurrency, SalaryConversion } from './consumerAccount';

/** How the figure was found: the engine's `RegionalBasis`, kept here so the client can import it. */
export type ConsumerPayBasis = 'regional' | 'regional-estimated' | 'regional-parent' | 'national';

/** Whose figures: ONS ASHE for a UK place, BLS OEWS for a US state. */
export type ConsumerPaySource = 'ons' | 'bls';

/** Which percentiles the bar's end marks are: 10th/90th, else 25th/75th, else none (no bar). */
export type PayMarkKind = 'decile' | 'quartile' | 'none';

/** How a compared figure was converted, for the card to name the rate and its date. */
export type PayFxUsed = {
  fromCurrency: ConsumerCurrency;
  toCurrency: ConsumerCurrency;
  /** US dollars per pound, worked out from the ECB's euro reference rates. */
  usdPerGbp: number;
  /** The rate's own date, `YYYY-MM-DD`. */
  rateDate: string;
  /**
   * `today`: converted now, at today's rate. `saved`: the gross the user confirmed, at the rate it
   * was saved at.
   */
  when: 'today' | 'saved';
};

/** The user's pay against one place's official figures, in that place's currency. */
export type ConsumerPayComparison = {
  /** The figure before any conversion, in `currency`. */
  salary: number;
  currency: ConsumerCurrency;
  /** The figure compared, in the place's currency (`comparedCurrency`). */
  comparedSalary: number;
  comparedCurrency: ConsumerCurrency;
  typicalPay: number;
  lowMark: number | null;
  highMark: number | null;
  markKind: PayMarkKind;
  /** `comparedSalary - typicalPay`: above typical pay when positive. */
  difference: number;
  jobGroupName: string;
  /** The region or state's name, or `'UK'` / `'US'` for a national figure. */
  areaName: string;
  /** The place saved on the account, for "no regional figure for {area}". */
  accountLocation: string | null;
  basis: ConsumerPayBasis;
  dataYear: number | null;
  source: ConsumerPaySource;
  /** Set when `comparedSalary` was converted from `salary`. */
  fxUsed: PayFxUsed | null;
};

/** Pay against typical pay for a summary line: clearly above, clearly below, or about the same. */
export type PayTone = 'high' | 'typical' | 'low';

/** "Well paid for {home}, but low for the same job in {work}", built from the two tones. */
export type CrossCountrySummary = {
  home: PayTone;
  work: PayTone;
  homeArea: string;
  workArea: string;
};

export type ConsumerPayReady = {
  status: 'ready';
  /** Against where they work, in that place's currency. */
  work: ConsumerPayComparison;
  /** The same job where they live, when that's another country; null otherwise. */
  home: ConsumerPayComparison | null;
  /** Work and home are in different countries but there's no job group for home yet. */
  homeNeedsJobGroup: boolean;
  crossCountrySummary: CrossCountrySummary | null;
  /** What they're paid, as entered. */
  paidSalary: number;
  payCurrency: ConsumerCurrency;
  /** The gross in the home currency the user confirmed: the headline figure. */
  homeSalary: number;
  homeCurrency: ConsumerCurrency;
  salaryConversion: SalaryConversion | null;
};

export type ConsumerPayMissingSalary = { status: 'missing_salary' };
export type ConsumerPayMissingJobGroup = { status: 'missing_job_group'; salary: number };

export type ConsumerPayResponse =
  ConsumerPayReady | ConsumerPayMissingSalary | ConsumerPayMissingJobGroup;
export type ConsumerPayStatus = ConsumerPayResponse['status'];

type Percentiles = {
  p10: number | null;
  p25: number | null;
  p50: number;
  p75: number | null;
  p90: number | null;
};

/**
 * The bar's end marks: the 10th and 90th percentiles when both bracket typical pay, else the 25th
 * and 75th, else none (the card shows typical pay as text).
 */
export const pickPayMarks = (
  figures: Percentiles
): { lowMark: number | null; highMark: number | null; markKind: PayMarkKind } => {
  const brackets = (low: number | null, high: number | null): boolean =>
    low !== null && high !== null && low < figures.p50 && figures.p50 < high;
  if (brackets(figures.p10, figures.p90)) {
    return { lowMark: figures.p10, highMark: figures.p90, markKind: 'decile' };
  }
  if (brackets(figures.p25, figures.p75)) {
    return { lowMark: figures.p25, highMark: figures.p75, markKind: 'quartile' };
  }
  return { lowMark: null, highMark: null, markKind: 'none' };
};

/** Within 10% of typical pay reads as typical; the summary line is about clear differences. */
export const PAY_TONE_BAND = 0.1;

export const payTone = (compared: number, typical: number): PayTone => {
  // against the ratio, rounded, so exactly 10% above reads as above (55000 / 50000)
  const ratio = Math.round((compared / typical) * 1e6) / 1e6;
  if (ratio >= 1 + PAY_TONE_BAND) {
    return 'high';
  }
  return ratio <= 1 - PAY_TONE_BAND ? 'low' : 'typical';
};

export type PayBarZone = 'below_low' | 'lower_half' | 'at_mid' | 'upper_half' | 'above_high';

export type PayBarInput = {
  low: number | null;
  mid: number;
  high: number | null;
  salary: number;
  /** Where the low mark, typical pay and the high mark sit on the bar, as percentages. */
  lowPct?: number;
  midPct?: number;
  highPct?: number;
  /** How far pay beyond a mark can go before it stops at the bar's ends. */
  minPct?: number;
  maxPct?: number;
};

/**
 * Where the user's dot sits on the pay bar, as a percentage, and which zone that is. The marks sit
 * inside the bar (12%, 50%, 88% by default) and each stretch between marks is scaled on its own,
 * so the dot is always on the true side of every mark. Pay past an end mark carries on into the
 * room beyond it, three times as fast, and stops at 3% or 97%: pay above the 90th percentile looks
 * above it, not at it. Null when the marks can't draw a bar.
 */
export const payBarLayout = ({
  low,
  mid,
  high,
  salary,
  lowPct = 12,
  midPct = 50,
  highPct = 88,
  minPct = 3,
  maxPct = 97
}: PayBarInput): { position: number; zone: PayBarZone } | null => {
  if (low === null || high === null || !(low < mid && mid < high) || !Number.isFinite(salary)) {
    return null;
  }
  if (salary < low) {
    const position = lowPct - ((low - salary) / (mid - low)) * lowPct * 3;
    return { position: Math.max(minPct, position), zone: 'below_low' };
  }
  if (salary > high) {
    const position = highPct + ((salary - high) / (high - mid)) * (100 - highPct) * 3;
    return { position: Math.min(maxPct, position), zone: 'above_high' };
  }
  if (salary === mid) {
    return { position: midPct, zone: 'at_mid' };
  }
  if (salary < mid) {
    return {
      position: lowPct + ((salary - low) / (mid - low)) * (midPct - lowPct),
      zone: 'lower_half'
    };
  }
  return {
    position: midPct + ((salary - mid) / (high - mid)) * (highPct - midPct),
    zone: 'upper_half'
  };
};

/** The dot's position alone (see payBarLayout), with typical pay at 50%. */
export const payBarPosition = (
  salary: number,
  low: number | null,
  typicalPay: number,
  high: number | null
): number | null => payBarLayout({ low, mid: typicalPay, high, salary })?.position ?? null;
