/**
 * UK take-home pay for an employee: income tax, employee Class 1 National Insurance, student and
 * postgraduate loan repayments and an optional pension (openspec api-keys-metering-billing,
 * design D8). Shared by the public API and the amiunderpaid funnel.
 *
 * Every rate is from gov.uk (task 1.4), with each figure's page in `source`. Annual figures only.
 *
 * Out of scope: marriage allowance, blind person's allowance, tax codes other than the standard
 * allowance, employer pension contributions and qualifying-earnings pension bases.
 *
 * Employee pensions (openspec pension-in-take-home, design D1/D2) are a percentage of gross,
 * applied by one of three methods:
 * - salary sacrifice (the default): pay is reduced before income tax, NI and student loans, which
 *   gov.uk bases on the same pay as employer NI;
 * - net pay: taken before income tax (so it also lowers adjusted net income for the taper) but not
 *   before NI or student loans;
 * - relief at source: taken from pay after tax at 80%, the provider adding 20%. Relief above 20%
 *   is claimed through Self Assessment, so it's reported but not in take-home.
 */

export type TaxRegion = 'rUK' | 'scotland';
export type StudentLoanPlan = 'plan1' | 'plan2' | 'plan4' | 'plan5' | 'postgraduate';
export type TaxYear = '2026-27';
export const PENSION_METHODS = ['salary_sacrifice', 'net_pay', 'relief_at_source'] as const;
export type PensionMethod = (typeof PENSION_METHODS)[number];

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
  /** Employee pension contribution as a percentage of gross (e.g. 5 for 5%), clamped to 0–100. */
  pensionPct?: number;
  /** How the pension is taken; salary sacrifice when not given. */
  pensionMethod?: PensionMethod;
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
  pensionMethod: PensionMethod;
  /** Taken from pay: the full contribution, or 80% of it for relief at source. */
  pension: number;
  /** Paid into the pension, including relief added at source. */
  pensionContribution: number;
  /** Relief at source only: yearly relief above 20% claimable through Self Assessment. */
  pensionReliefClaimable: number;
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

/** Basic-rate relief a relief-at-source provider adds; payroll takes the rest of the contribution. */
const RELIEF_AT_SOURCE_RATE = 0.2;

const incomeTaxOn = (
  adjustedNet: number,
  region: TaxRegion,
  rates: TaxYearRates
): { personalAllowance: number; bands: TaxBandBreakdown[]; tax: number } => {
  const personalAllowance = personalAllowanceFor(adjustedNet, rates);
  const bands = incomeTaxBands(over(adjustedNet, personalAllowance), rates.bands[region]);
  return { personalAllowance, bands, tax: bands.reduce((sum, band) => sum + band.tax, 0) };
};

/**
 * Income tax once a relief-at-source contribution has had full relief through Self Assessment
 * (design D2): adjusted net income falls by the gross contribution for the taper, and the basic
 * band and every band above it are extended by it. Scotland's starter band isn't extended, since
 * relief at source already gives a starter-rate taxpayer the full 20%.
 */
const incomeTaxAfterFullRelief = (
  gross: number,
  contribution: number,
  region: TaxRegion,
  rates: TaxYearRates
): number => {
  const personalAllowance = personalAllowanceFor(gross - contribution, rates);
  const regionBands = rates.bands[region];
  const basic = regionBands.findIndex((band) => band.name === 'basic');
  const extended = regionBands.map((band, index) =>
    index >= basic && Number.isFinite(band.upTo)
      ? { ...band, upTo: band.upTo + contribution }
      : band
  );
  return incomeTaxBands(over(gross, personalAllowance), extended).reduce(
    (sum, band) => sum + band.tax,
    0
  );
};

const deductions = (input: Required<TakeHomeInput>): Deductions => {
  const rates = TAX_YEARS[input.taxYear];
  const gross = Math.max(0, input.gross);
  const contribution = (gross * Math.min(100, Math.max(0, input.pensionPct))) / 100;
  const method = input.pensionMethod;
  // design D1: the pay each deduction is worked out on, and what leaves the payslip
  const taxablePay = method === 'relief_at_source' ? gross : gross - contribution;
  const niPay = method === 'salary_sacrifice' ? gross - contribution : gross;
  const fromPay =
    method === 'relief_at_source' ? contribution * (1 - RELIEF_AT_SOURCE_RATE) : contribution;

  const {
    personalAllowance,
    bands,
    tax: incomeTax
  } = incomeTaxOn(taxablePay, input.taxRegion, rates);
  const ni = nationalInsurance(niPay, rates.ni);
  const loans = studentLoanRepayment(niPay, input.studentLoans, rates.studentLoans);
  // what full relief saves beyond the 20% the provider already added (that 20% is outside
  // incomeTax, which relief at source works out on the full gross)
  const reliefClaimable =
    method === 'relief_at_source'
      ? Math.max(
          0,
          incomeTax - incomeTaxAfterFullRelief(gross, contribution, input.taxRegion, rates)
        )
      : 0;
  return {
    gross: pennies(gross),
    personalAllowance,
    incomeTax: pennies(incomeTax),
    nationalInsurance: pennies(ni),
    studentLoan: pennies(loans),
    pensionMethod: method,
    pension: pennies(fromPay),
    pensionContribution: pennies(contribution),
    pensionReliefClaimable: pennies(reliefClaimable),
    net: pennies(gross - incomeTax - ni - loans - fromPay),
    bands
  };
};

const MARGINAL_STEP = 100;

export const calculateTakeHome = (input: TakeHomeInput): TakeHome => {
  const pensionPct = input.pensionPct ?? 0;
  const full: Required<TakeHomeInput> = {
    gross: Number.isFinite(input.gross) ? input.gross : 0,
    taxYear: input.taxYear ?? CURRENT_TAX_YEAR,
    taxRegion: input.taxRegion ?? 'rUK',
    studentLoans: [...new Set(input.studentLoans ?? [])],
    pensionPct: Number.isFinite(pensionPct) ? pensionPct : 0,
    pensionMethod: input.pensionMethod ?? 'salary_sacrifice'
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
