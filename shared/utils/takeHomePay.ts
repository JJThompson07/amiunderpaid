/**
 * UK take-home pay for an employee: income tax, employee Class 1 National Insurance, student and
 * postgraduate loan repayments and an optional pension (openspec api-keys-metering-billing,
 * design D8). Shared by the public API and the amiunderpaid funnel.
 *
 * Every rate is from gov.uk (task 1.4), with each figure's page in `source`. Annual figures only.
 *
 * Out of scope: marriage allowance, blind person's allowance, tax codes other than the standard
 * allowance, and salary sacrifice. The pension is a "net pay" arrangement: taken before income
 * tax (so it also lowers adjusted net income for the allowance taper) but not before National
 * Insurance or student loans, which gov.uk bases on pay "before tax and other deductions".
 */

export type TaxRegion = 'rUK' | 'scotland';
export type StudentLoanPlan = 'plan1' | 'plan2' | 'plan4' | 'plan5' | 'postgraduate';
export type TaxYear = '2026-27';

type Band = { name: string; rate: number; upTo: number };

type TaxYearRates = {
  personalAllowance: number;
  /** Adjusted net income above which the allowance falls by £1 for every £2. */
  taperThreshold: number;
  /** Bands on taxable income (above the personal allowance), lowest first; the last is unbounded. */
  bands: Record<TaxRegion, Band[]>;
  ni: { primaryThreshold: number; upperEarningsLimit: number; mainRate: number; upperRate: number };
  studentLoans: {
    undergraduateRate: number;
    postgraduateRate: number;
    thresholds: Record<StudentLoanPlan, number>;
  };
  source: { employerRates: string; personalAllowance: string; studentLoans: string };
};

export const TAX_YEARS: Readonly<Record<TaxYear, TaxYearRates>> = {
  '2026-27': {
    personalAllowance: 12570,
    taperThreshold: 100000,
    bands: {
      rUK: [
        { name: 'basic', rate: 0.2, upTo: 37700 },
        { name: 'higher', rate: 0.4, upTo: 125140 },
        { name: 'additional', rate: 0.45, upTo: Infinity }
      ],
      scotland: [
        { name: 'starter', rate: 0.19, upTo: 3967 },
        { name: 'basic', rate: 0.2, upTo: 16956 },
        { name: 'intermediate', rate: 0.21, upTo: 31092 },
        { name: 'higher', rate: 0.42, upTo: 62430 },
        { name: 'advanced', rate: 0.45, upTo: 125140 },
        { name: 'top', rate: 0.48, upTo: Infinity }
      ]
    },
    ni: { primaryThreshold: 12570, upperEarningsLimit: 50270, mainRate: 0.08, upperRate: 0.02 },
    studentLoans: {
      undergraduateRate: 0.09,
      postgraduateRate: 0.06,
      thresholds: { plan1: 26900, plan2: 29385, plan4: 33795, plan5: 25000, postgraduate: 21000 }
    },
    source: {
      employerRates: 'https://www.gov.uk/guidance/rates-and-thresholds-for-employers-2026-to-2027',
      personalAllowance: 'https://www.gov.uk/income-tax-rates',
      studentLoans: 'https://www.gov.uk/repaying-your-student-loan/what-you-pay'
    }
  }
};

export const CURRENT_TAX_YEAR: TaxYear = '2026-27';

export type TakeHomeInput = {
  gross: number;
  taxYear?: TaxYear;
  taxRegion?: TaxRegion;
  studentLoans?: StudentLoanPlan[];
  /** Employee pension contribution as a percentage of gross (e.g. 5 for 5%). */
  pensionPct?: number;
};

export type TaxBandBreakdown = { name: string; rate: number; taxable: number; tax: number };

export type TakeHome = {
  taxYear: TaxYear;
  taxRegion: TaxRegion;
  gross: number;
  personalAllowance: number;
  incomeTax: number;
  nationalInsurance: number;
  studentLoan: number;
  pension: number;
  net: number;
  netMonthly: number;
  /** Share of the next £100 of gross lost to tax, NI, loans and pension (0.6 in the taper). */
  marginalRate: number;
  bands: TaxBandBreakdown[];
};

const pennies = (value: number): number => Math.round(value * 100) / 100;
const over = (amount: number, threshold: number): number => Math.max(0, amount - threshold);

/** The allowance after the taper: £1 less for every whole £2 of adjusted net income over £100k. */
export const personalAllowanceFor = (adjustedNetIncome: number, rates: TaxYearRates): number =>
  Math.max(
    0,
    rates.personalAllowance - Math.floor(over(adjustedNetIncome, rates.taperThreshold) / 2)
  );

const incomeTaxBands = (taxable: number, bands: Band[]): TaxBandBreakdown[] => {
  let lower = 0;
  return bands.map(({ name, rate, upTo }) => {
    const inBand = Math.max(0, Math.min(taxable, upTo) - lower);
    lower = upTo;
    return { name, rate, taxable: pennies(inBand), tax: pennies(inBand * rate) };
  });
};

const nationalInsurance = (gross: number, ni: TaxYearRates['ni']): number =>
  (Math.min(gross, ni.upperEarningsLimit) - Math.min(gross, ni.primaryThreshold)) * ni.mainRate +
  over(gross, ni.upperEarningsLimit) * ni.upperRate;

// gov.uk: with several undergraduate plans you repay 9% over the lowest of their thresholds, once;
// a Postgraduate Loan adds 6% over its own threshold on top
const studentLoanRepayment = (
  gross: number,
  plans: StudentLoanPlan[],
  loans: TaxYearRates['studentLoans']
): number => {
  const undergraduate = plans
    .filter((plan) => plan !== 'postgraduate')
    .map((plan) => loans.thresholds[plan]);
  const ug = undergraduate.length
    ? over(gross, Math.min(...undergraduate)) * loans.undergraduateRate
    : 0;
  const pg = plans.includes('postgraduate')
    ? over(gross, loans.thresholds.postgraduate) * loans.postgraduateRate
    : 0;
  return ug + pg;
};

type Deductions = Omit<TakeHome, 'marginalRate' | 'netMonthly' | 'taxYear' | 'taxRegion'>;

const deductions = (input: Required<TakeHomeInput>): Deductions => {
  const rates = TAX_YEARS[input.taxYear];
  const gross = Math.max(0, input.gross);
  const pension = (gross * Math.max(0, input.pensionPct)) / 100;
  const adjustedNet = gross - pension;
  const personalAllowance = personalAllowanceFor(adjustedNet, rates);
  const bands = incomeTaxBands(over(adjustedNet, personalAllowance), rates.bands[input.taxRegion]);
  const incomeTax = bands.reduce((sum, band) => sum + band.tax, 0);
  const ni = nationalInsurance(gross, rates.ni);
  const loans = studentLoanRepayment(gross, input.studentLoans, rates.studentLoans);
  return {
    gross: pennies(gross),
    personalAllowance,
    incomeTax: pennies(incomeTax),
    nationalInsurance: pennies(ni),
    studentLoan: pennies(loans),
    pension: pennies(pension),
    net: pennies(gross - incomeTax - ni - loans - pension),
    bands
  };
};

const MARGINAL_STEP = 100;

export const calculateTakeHome = (input: TakeHomeInput): TakeHome => {
  const full: Required<TakeHomeInput> = {
    gross: Number.isFinite(input.gross) ? input.gross : 0,
    taxYear: input.taxYear ?? CURRENT_TAX_YEAR,
    taxRegion: input.taxRegion ?? 'rUK',
    studentLoans: [...new Set(input.studentLoans ?? [])],
    pensionPct: input.pensionPct ?? 0
  };
  const result = deductions(full);
  const next = deductions({ ...full, gross: result.gross + MARGINAL_STEP });
  const marginalRate = 1 - (next.net - result.net) / MARGINAL_STEP;
  return {
    ...result,
    taxYear: full.taxYear,
    taxRegion: full.taxRegion,
    netMonthly: pennies(result.net / 12),
    marginalRate: Math.round(marginalRate * 10000) / 10000
  };
};
