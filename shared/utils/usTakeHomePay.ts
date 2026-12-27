// cspell:ignore Famli FAMLI Pfml Behavioral
/**
 * US take-home pay for an employee (openspec us-take-home-living, design §1): federal income tax,
 * Social Security, Medicare, state income tax and the state's employee payroll taxes, with an
 * optional pre-tax 401(k). Separate from the UK calculation in `takeHomePay.ts`.
 *
 * Every state figure is from the state's own 2026 revenue or labor documents, checked against the
 * Tax Foundation's 2026 table; the record, with what was confirmed and what is a best estimate, is
 * `openspec/changes/us-take-home-living/research/us-state-tax-2026.md` (archived with the change).
 *
 * Modelled: a single or head-of-household filer whose only income is wages, taking the standard
 * deduction and their own personal exemption or credit, with no dependents. Left out: city, county
 * and school-district income taxes (flagged by `hasLocalIncomeTax`), itemized deductions, tax
 * credits that depend on more than wages, and a few phase-outs above roughly $100,000 noted in the
 * research record (Maine's and Minnesota's standard deduction, Rhode Island's exemption).
 */

import { US_STATE_BY_CODE } from './usStates';

export const US_FILING_STATUSES = ['single', 'head_of_household'] as const;
export type UsFilingStatus = (typeof US_FILING_STATUSES)[number];
export type UsTaxYear = '2026';

/** `[startsAt, rate]`, lowest first: `rate` applies to income above `startsAt`. */
type Brackets = readonly (readonly [number, number])[];
type ByStatus<T> = Readonly<Record<UsFilingStatus, T>>;

/** What a state's income tax is worked out from. */
export type StateTaxContext = {
  status: UsFilingStatus;
  gross: number;
  /** Wages the state taxes: gross less the 401(k) unless the state taxes deferrals (PA). */
  stateWages: number;
  /** Federal taxable income (wages less 401(k) and the federal standard deduction). */
  federalTaxable: number;
  federalIncomeTax: number;
  federalStandardDeduction: number;
};

type PayrollTax = {
  /** Stable id, e.g. `caSdi`: the page words it through i18n (`name` is for this file only). */
  id: string;
  name: string;
  rate: number;
  /** Wages the rate stops at, per year. */
  wageCap?: number;
  /** Most the employee pays in a year. */
  maxPerYear?: number;
  source: string;
};

type StateRules = {
  incomeTax: (ctx: StateTaxContext) => number;
  /** Primary source for the income tax figures. */
  source: string;
  payroll: readonly PayrollTax[];
  /** The state taxes 401(k) deferrals (Pennsylvania). */
  taxes401k: boolean;
  /** Cities, counties or school districts levy income tax there; not calculated. */
  hasLocalIncomeTax: boolean;
};

type UsTaxYearRates = {
  federal: {
    standardDeduction: ByStatus<number>;
    brackets: ByStatus<Brackets>;
    source: string;
  };
  socialSecurity: { rate: number; wageBase: number; source: string };
  medicare: { rate: number; additionalRate: number; additionalThreshold: number; source: string };
  states: Readonly<Record<string, StateRules>>;
};

const progressive = (income: number, brackets: Brackets): number => {
  let tax = 0;
  brackets.forEach(([from, rate], index) => {
    const to = brackets[index + 1]?.[0] ?? Infinity;
    if (income > from) {
      tax += (Math.min(income, to) - from) * rate;
    }
  });
  return tax;
};

/** The rate on the next dollar of `income`. */
const topRate = (income: number, brackets: Brackets): number =>
  brackets.reduce((rate, [from, r]) => (income > from ? r : rate), 0);

const over = (amount: number, threshold: number): number => Math.max(0, amount - threshold);
const steps = (amount: number, from: number, width: number): number =>
  Math.ceil(over(amount, from) / width);
const both = <T>(value: T): ByStatus<T> => ({ single: value, head_of_household: value });
const flat = (rate: number): Brackets => [[0, rate]];

type Graduated = {
  brackets: ByStatus<Brackets>;
  /** Taxable income starts from wages (the default) or federal taxable income. */
  base?: 'wages' | 'federalTaxable';
  deduction?: ByStatus<number>;
  credit?: ByStatus<number>;
};

/** The common case: (base − deduction) through brackets, less a credit, never below zero. */
const graduated =
  ({ brackets, base = 'wages', deduction = both(0), credit = both(0) }: Graduated) =>
  (ctx: StateTaxContext): number => {
    const start = base === 'wages' ? ctx.stateWages : ctx.federalTaxable;
    const taxable = over(start, deduction[ctx.status]);
    return Math.max(0, progressive(taxable, brackets[ctx.status]) - credit[ctx.status]);
  };

const NONE: StateRules['incomeTax'] = () => 0;
const TAX_FOUNDATION = 'https://taxfoundation.org/data/all/state/state-income-tax-rates-2026/';

// --- states whose rules don't fit `graduated` ------------------------------------------------------

/** Alabama: standard deduction slides with income; federal income tax is deductible. */
const alabama = (ctx: StateTaxContext): number => {
  const slide = steps(ctx.stateWages, 25999, 500);
  const deduction =
    ctx.status === 'single'
      ? Math.max(2500, 3000 - 25 * slide)
      : Math.max(2500, 5200 - 135 * slide);
  const exemption = ctx.status === 'single' ? 1500 : 3000;
  const taxable = over(ctx.stateWages, deduction + exemption + ctx.federalIncomeTax);
  return progressive(taxable, [
    [0, 0.02],
    [500, 0.04],
    [3000, 0.05]
  ]);
};

/** Arkansas 2026 withholding formula: rate × income less a subtraction, then a $29 credit. */
const arkansas = (ctx: StateTaxContext): number => {
  const t = over(ctx.stateWages, 2470);
  const rows: readonly (readonly [number, number, number])[] = [
    [5599, 0, 0],
    [11199, 0.02, 111.98],
    [15999, 0.03, 223.97],
    [26399, 0.034, 287.97],
    [94700, 0.037, 367.16]
  ];
  const row = rows.find(([upTo]) => t <= upTo);
  let tax: number;
  if (row) {
    tax = t * row[1] - row[2];
  } else if (t <= 97600) {
    tax = t * 0.037 - (369.9 - 10 * Math.floor((t - 94701) / 100));
  } else {
    tax = t * 0.037 - 79.9;
  }
  return Math.max(0, tax - 29);
};

const CT_BRACKETS: ByStatus<Brackets> = {
  single: [
    [0, 0.02],
    [10000, 0.045],
    [50000, 0.055],
    [100000, 0.06],
    [200000, 0.065],
    [250000, 0.069],
    [500000, 0.0699]
  ],
  head_of_household: [
    [0, 0.02],
    [16000, 0.045],
    [80000, 0.055],
    [160000, 0.06],
    [320000, 0.065],
    [400000, 0.069],
    [800000, 0.0699]
  ]
};

// TPG-211 Table E, codes F (single) and B (head of household): the credit's share of tax by income
const CT_CREDIT: ByStatus<readonly (readonly [number, number])[]> = {
  single: [
    [18800, 0.75],
    [19300, 0.7],
    [19800, 0.65],
    [20300, 0.6],
    [20800, 0.55],
    [21300, 0.5],
    [21800, 0.45],
    [22300, 0.4],
    [25000, 0.35],
    [25500, 0.3],
    [26000, 0.25],
    [26500, 0.2],
    [31300, 0.15],
    [31800, 0.14],
    [32300, 0.13],
    [32800, 0.12],
    [33300, 0.11],
    [60000, 0.1]
  ],
  head_of_household: [
    [24000, 0.75],
    [24500, 0.7],
    [25000, 0.65],
    [25500, 0.6],
    [26000, 0.55],
    [26500, 0.5],
    [27000, 0.45],
    [27500, 0.4],
    [34000, 0.35],
    [34500, 0.3],
    [35000, 0.25],
    [35500, 0.2],
    [44000, 0.15],
    [44500, 0.14],
    [45000, 0.13],
    [45500, 0.12],
    [46000, 0.11],
    [74000, 0.1]
  ]
};

const ctCredit = (agi: number, status: UsFilingStatus): number => {
  const row = CT_CREDIT[status].find(([upTo]) => agi <= upTo);
  if (row) {
    return row[1];
  }
  // after the 10% band the credit falls by 1% for every $500 to nothing
  const lastUpTo = CT_CREDIT[status].at(-1)![0];
  return Math.max(0, 0.1 - 0.01 * steps(agi, lastUpTo, 500));
};

/** Connecticut TPG-211: exemption (Table A), brackets (B), add-back (C), recapture (D), credit (E). */
const connecticut = (ctx: StateTaxContext): number => {
  const agi = ctx.stateWages;
  const single = ctx.status === 'single';
  const exemption = single
    ? Math.max(0, 15000 - 1000 * steps(agi, 30000, 1000))
    : Math.max(0, 19000 - 1000 * steps(agi, 38000, 1000));
  const addBack = single
    ? Math.min(250, 25 * steps(agi, 56500, 5000))
    : Math.min(400, 40 * steps(agi, 78500, 4000));
  const recapture = single
    ? ctRecapture(agi, [105000, 150000, 200000, 345000, 500000, 540000], 5000, [25, 90, 50])
    : ctRecapture(agi, [168000, 240000, 320000, 552000, 800000, 864000], 8000, [40, 140, 80]);
  const tax = progressive(over(agi, exemption), CT_BRACKETS[ctx.status]) + addBack + recapture;
  return tax * (1 - ctCredit(agi, ctx.status));
};

/** Table D: three rising stretches separated by flat ones, each step `width` wide. */
const ctRecapture = (
  agi: number,
  [s1, e1, s2, e2, s3, e3]: readonly [number, number, number, number, number, number],
  width: number,
  [r1, r2, r3]: readonly [number, number, number]
): number => {
  const first = Math.min(steps(agi, s1, width), (e1 - s1) / width) * r1;
  const firstMax = r1 * ((e1 - s1) / width + 1);
  if (agi <= e1) {
    return first;
  }
  if (agi <= s2) {
    return firstMax;
  }
  const second = firstMax + Math.min(steps(agi, s2, width), (e2 - s2) / width) * r2;
  const secondMax = firstMax + r2 * ((e2 - s2) / width + 1);
  if (agi <= e2) {
    return second;
  }
  if (agi <= s3) {
    return secondMax;
  }
  return Math.min(secondMax + steps(agi, s3, width) * r3, secondMax + r3 * ((e3 - s3) / width + 1));
};

const MD_BRACKETS: ByStatus<Brackets> = {
  single: [
    [0, 0.02],
    [1000, 0.03],
    [2000, 0.04],
    [3000, 0.0475],
    [100000, 0.05],
    [125000, 0.0525],
    [150000, 0.055],
    [250000, 0.0575],
    [500000, 0.0625],
    [1000000, 0.065]
  ],
  head_of_household: [
    [0, 0.02],
    [1000, 0.03],
    [2000, 0.04],
    [3000, 0.0475],
    [150000, 0.05],
    [175000, 0.0525],
    [225000, 0.055],
    [300000, 0.0575],
    [600000, 0.0625],
    [1200000, 0.065]
  ]
};

/** Maryland: the $3,200 exemption halves twice and goes as income rises. */
const maryland = (ctx: StateTaxContext): number => {
  const start = ctx.status === 'single' ? 100000 : 150000;
  const agi = ctx.stateWages;
  const exemption =
    agi <= start ? 3200 : agi <= start + 25000 ? 1600 : agi <= start + 50000 ? 800 : 0;
  const deduction = ctx.status === 'single' ? 3350 : 6700;
  return progressive(over(agi, deduction + exemption), MD_BRACKETS[ctx.status]);
};

/** Massachusetts: 5%, plus the 4% surtax on income above $1,083,150. */
const massachusetts = (ctx: StateTaxContext): number => {
  const taxable = over(ctx.stateWages, ctx.status === 'single' ? 4400 : 6800);
  return taxable * 0.05 + over(taxable, 1083150) * 0.04;
};

const ME_BRACKETS: ByStatus<Brackets> = {
  single: [
    [0, 0.058],
    [27400, 0.0675],
    [64850, 0.0715]
  ],
  head_of_household: [
    [0, 0.058],
    [41100, 0.0675],
    [97300, 0.0715]
  ]
};

/** Maine: brackets plus the 2026 surcharge of 2% on income above $1m ($1.5m head of household). */
const maine = (ctx: StateTaxContext): number => {
  const deduction = ctx.status === 'single' ? 15700 : 23550;
  const taxable = over(ctx.stateWages, deduction + 5300);
  const surchargeFrom = ctx.status === 'single' ? 1000000 : 1500000;
  return progressive(taxable, ME_BRACKETS[ctx.status]) + over(taxable, surchargeFrom) * 0.02;
};

/** Missouri: federal standard deduction, and part of federal tax (by income, at most $5,000). */
const missouri = (ctx: StateTaxContext): number => {
  const agi = ctx.stateWages;
  const share =
    agi <= 25000 ? 0.35 : agi <= 50000 ? 0.25 : agi <= 100000 ? 0.15 : agi <= 125000 ? 0.05 : 0;
  const federalDeduction = Math.min(5000, ctx.federalIncomeTax * share);
  const taxable = over(agi, ctx.federalStandardDeduction + federalDeduction);
  return progressive(taxable, [
    [0, 0],
    [1348, 0.02],
    [2696, 0.025],
    [4044, 0.03],
    [5392, 0.035],
    [6740, 0.04],
    [8088, 0.045],
    [9436, 0.047]
  ]);
};

const NY_BRACKETS: ByStatus<Brackets> = {
  single: [
    [0, 0.039],
    [8500, 0.044],
    [11700, 0.0515],
    [13900, 0.054],
    [80650, 0.059],
    [215400, 0.0685],
    [1077550, 0.0965],
    [5000000, 0.103],
    [25000000, 0.109]
  ],
  head_of_household: [
    [0, 0.039],
    [12800, 0.044],
    [17650, 0.0515],
    [20900, 0.054],
    [107650, 0.059],
    [269300, 0.0685],
    [1616450, 0.0965],
    [5000000, 0.103],
    [25000000, 0.109]
  ]
};

/**
 * New York: brackets, then the tax-benefit recapture. Above $107,650 of income the benefit of
 * the lower brackets is taken back over the next $50,000, so the top bracket's rate ends up
 * applying to all of it. A best estimate of Tax Law §601(d), which recaptures in tiers.
 */
const newYork = (ctx: StateTaxContext): number => {
  const agi = ctx.stateWages;
  const taxable = over(agi, ctx.status === 'single' ? 8000 : 11200);
  const brackets = NY_BRACKETS[ctx.status];
  const tax = progressive(taxable, brackets);
  if (agi <= 107650) {
    return tax;
  }
  const flatTax = taxable * topRate(taxable, brackets);
  return tax + Math.min(1, (agi - 107650) / 50000) * (flatTax - tax);
};

/** Ohio: exemption by income, nothing to $26,050, then $332 plus 2.75% (ORC 5747.02). */
const ohio = (ctx: StateTaxContext): number => {
  const agi = ctx.stateWages;
  const exemption = agi <= 40000 ? 2400 : agi <= 80000 ? 2150 : agi <= 500000 ? 1900 : 0;
  const taxable = over(agi, exemption);
  return taxable <= 26050 ? 0 : 332 + (taxable - 26050) * 0.0275;
};

const OR_BRACKETS: ByStatus<Brackets> = {
  single: [
    [0, 0.0475],
    [4550, 0.0675],
    [11400, 0.0875],
    [125000, 0.099]
  ],
  head_of_household: [
    [0, 0.0475],
    [9100, 0.0675],
    [22800, 0.0875],
    [250000, 0.099]
  ]
};

/** Oregon: federal tax subtraction (capped, phased out from $125k), then a $263 credit. */
const oregon = (ctx: StateTaxContext): number => {
  const agi = ctx.stateWages;
  const cap =
    agi < 125000 ? 8750 : Math.max(0, 8750 - 1750 * (Math.floor((agi - 125000) / 5000) + 1));
  const federal = Math.min(cap, ctx.federalIncomeTax);
  const deduction = ctx.status === 'single' ? 2910 : 4690;
  const tax = progressive(over(agi, federal + deduction), OR_BRACKETS[ctx.status]);
  const creditLimit = ctx.status === 'single' ? 100000 : 200000;
  return Math.max(0, tax - (agi > creditLimit ? 0 : 263));
};

/** Utah: 4.45%, less the taxpayer credit (6% of the federal deduction, phased out at 1.3%). */
const utah = (ctx: StateTaxContext): number => {
  const agi = ctx.stateWages;
  const base = ctx.status === 'single' ? 18213 : 27320;
  const credit = Math.max(0, 0.06 * ctx.federalStandardDeduction - 0.013 * over(agi, base));
  return Math.max(0, agi * 0.0445 - credit);
};

/** Wisconsin: the standard deduction slides to nothing as income rises. */
const wisconsin = (ctx: StateTaxContext): number => {
  const agi = ctx.stateWages;
  const singleDeduction = Math.max(0, 13960 - 0.12 * over(agi, 20119));
  const deduction =
    ctx.status === 'single'
      ? singleDeduction
      : Math.max(singleDeduction, 18030 - 0.22515 * over(agi, 20119));
  return progressive(over(agi, deduction + 700), [
    [0, 0.035],
    [15110, 0.044],
    [51950, 0.053],
    [332720, 0.0765]
  ]);
};

// --- payroll taxes ---------------------------------------------------------------------------------

const SS_BASE_2026 = 184500;

const PAYROLL_TAXES = {
  akUi: {
    name: 'Unemployment insurance',
    rate: 0.005,
    wageCap: 54200,
    source: 'https://labor.alaska.gov/estax/2026-experience-rates.html'
  },
  caSdi: {
    name: 'State Disability Insurance',
    rate: 0.013,
    source: 'https://edd.ca.gov/en/payroll_taxes/rates_and_withholding/'
  },
  coFamli: {
    name: 'FAMLI',
    rate: 0.0044,
    wageCap: SS_BASE_2026,
    source: 'https://famli.colorado.gov/employers'
  },
  ctPaidLeave: {
    name: 'Paid Leave',
    rate: 0.005,
    wageCap: SS_BASE_2026,
    source: 'https://portal.ct.gov/ctpl/home/how-ct-paid-leave-works/contributions'
  },
  dePaidLeave: {
    name: 'Paid Leave',
    rate: 0.004,
    wageCap: SS_BASE_2026,
    source: 'https://labor.delaware.gov/delaware-paid-leave/'
  },
  hiTdi: {
    name: 'Temporary Disability Insurance',
    rate: 0.005,
    maxPerYear: 7.5 * 52,
    source: 'https://labor.hawaii.gov/dcd/files/2025/12/2026-Maximum-Weekly-Wage-Base.pdf'
  },
  maPfml: {
    name: 'Paid Family and Medical Leave',
    rate: 0.0046,
    wageCap: SS_BASE_2026,
    source:
      'https://www.mass.gov/info-details/paid-family-and-medical-leave-employer-contribution-rates-and-calculator'
  },
  mePfml: {
    name: 'Paid Family and Medical Leave',
    rate: 0.005,
    wageCap: SS_BASE_2026,
    source: 'https://www.maine.gov/paidleave/'
  },
  mnPaidLeave: {
    name: 'Paid Leave',
    rate: 0.0044,
    wageCap: 185000,
    source: 'https://mn.gov/deed/paidleave/employers/premiums/'
  },
  njTdi: {
    name: 'Temporary Disability Insurance',
    rate: 0.0019,
    wageCap: 171100,
    source: 'https://www.nj.gov/labor/ea/employer-services/rate-info/'
  },
  njFli: {
    name: 'Family Leave Insurance',
    rate: 0.0023,
    wageCap: 171100,
    source: 'https://www.nj.gov/labor/ea/employer-services/rate-info/'
  },
  njUi: {
    name: 'Unemployment insurance',
    rate: 0.00425,
    wageCap: 44800,
    source: 'https://www.nj.gov/treasury/taxation/pdf/other_forms/git-er/m6025-2026.pdf'
  },
  nyPfl: {
    name: 'Paid Family Leave',
    rate: 0.00432,
    maxPerYear: 411.91,
    source: 'https://paidfamilyleave.ny.gov/2026'
  },
  nyDbl: {
    name: 'Disability benefits',
    rate: 0.005,
    maxPerYear: 0.6 * 52,
    source: 'https://www.wcb.ny.gov/content/main/DisabilityBenefits/Employer/introToLaw.jsp'
  },
  orPaidLeave: {
    name: 'Paid Leave Oregon',
    rate: 0.006,
    wageCap: SS_BASE_2026,
    source: 'https://www.oregon.gov/employ/businesses/pages/current-tax-rate.aspx'
  },
  orTransit: {
    name: 'Statewide transit tax',
    rate: 0.001,
    source: 'https://www.oregon.gov/dor/programs/businesses/pages/statewide-transit-tax.aspx'
  },
  paUi: {
    name: 'Unemployment insurance',
    rate: 0.0007,
    source:
      'https://www.pa.gov/agencies/dli/resources/for-employers-and-educators/how-to-file/uc-tax/calculating-contributions--penalties-and-interest.html'
  },
  riTdi: {
    name: 'Temporary Disability Insurance',
    rate: 0.011,
    wageCap: 100000,
    source:
      'https://dlt.ri.gov/press-releases/2026-tax-rates-unemployment-insurance-and-temporary-disability-insurance'
  },
  waPfml: {
    name: 'Paid Family and Medical Leave',
    rate: 0.0113 * 0.7143,
    wageCap: SS_BASE_2026,
    source: 'https://paidleave.wa.gov/app/uploads/2025/12/Paycheck-insert-2026-1.pdf'
  },
  waCares: {
    name: 'WA Cares',
    rate: 0.0058,
    source:
      'https://paidleave.wa.gov/app/uploads/2021/12/Employer-Wage-Reporting-and-Premiums-Toolkit-v25.1-2026.06.26.pdf'
  }
} satisfies Record<string, Omit<PayrollTax, 'id'>>;

export type UsPayrollTaxId = keyof typeof PAYROLL_TAXES;

const payroll = Object.fromEntries(
  Object.entries(PAYROLL_TAXES).map(([id, tax]) => [id, { id, ...tax }])
) as Record<UsPayrollTaxId, PayrollTax>;

/** Every payroll tax id, for the i18n check that each has a name. */
export const US_PAYROLL_TAX_IDS = Object.keys(PAYROLL_TAXES) as UsPayrollTaxId[];

// --- the 2026 table --------------------------------------------------------------------------------

type StateEntry = Omit<StateRules, 'payroll' | 'taxes401k' | 'hasLocalIncomeTax'> &
  Partial<Pick<StateRules, 'payroll' | 'taxes401k' | 'hasLocalIncomeTax'>>;

const noIncomeTax = (extra: Partial<StateEntry> = {}): StateEntry => ({
  incomeTax: NONE,
  source: TAX_FOUNDATION,
  ...extra
});

const STATES_2026: Readonly<Record<string, StateEntry>> = {
  AL: {
    incomeTax: alabama,
    source: 'https://www.revenue.alabama.gov/wp-content/uploads/2026/01/whbooklet_0126.pdf',
    hasLocalIncomeTax: true
  },
  AK: noIncomeTax({ payroll: [payroll.akUi] }),
  AZ: {
    incomeTax: graduated({ brackets: both(flat(0.025)), base: 'federalTaxable' }),
    source: 'https://azdor.gov/sites/default/files/document/FORMS_INDIVIDUAL_2026_140ESBooklet.pdf'
  },
  AR: {
    incomeTax: arkansas,
    source: 'https://www.dfa.arkansas.gov/wp-content/uploads/Withholding-Tax-Formula.pdf'
  },
  CA: {
    incomeTax: (ctx) =>
      graduated({
        brackets: {
          single: [
            [0, 0.01],
            [11456, 0.02],
            [27157, 0.04],
            [42861, 0.06],
            [59498, 0.08],
            [75197, 0.093],
            [384109, 0.103],
            [460927, 0.113],
            [768213, 0.123]
          ],
          head_of_household: [
            [0, 0.01],
            [22927, 0.02],
            [54316, 0.04],
            [70018, 0.06],
            [86654, 0.08],
            [102356, 0.093],
            [522385, 0.103],
            [626864, 0.113],
            [1044771, 0.123]
          ]
        },
        deduction: { single: 5900, head_of_household: 11800 },
        credit: both(158)
      })(ctx) +
      // Behavioral Health Services Tax: 1% on taxable income above $1m
      over(over(ctx.stateWages, ctx.status === 'single' ? 5900 : 11800), 1000000) * 0.01,
    source: 'https://edd.ca.gov/siteassets/files/pdf_pub_ctr/26methb.pdf',
    payroll: [payroll.caSdi]
  },
  CO: {
    incomeTax: graduated({ brackets: both(flat(0.044)), base: 'federalTaxable' }),
    source: 'https://tax.colorado.gov/sites/default/files/documents/DR_0104EP_2026.pdf',
    payroll: [payroll.coFamli],
    hasLocalIncomeTax: true
  },
  CT: {
    incomeTax: connecticut,
    source: 'https://portal.ct.gov/-/media/drs/forms/2025/wth/tpg-211_1225.pdf',
    payroll: [payroll.ctPaidLeave]
  },
  DE: {
    incomeTax: graduated({
      brackets: both([
        [0, 0],
        [2000, 0.022],
        [5000, 0.039],
        [10000, 0.048],
        [20000, 0.052],
        [25000, 0.0555],
        [60000, 0.066]
      ]),
      deduction: both(3250),
      credit: both(110)
    }),
    source: 'https://dorweb.revenue.delaware.gov/docs/200ES.pdf',
    payroll: [payroll.dePaidLeave],
    hasLocalIncomeTax: true
  },
  DC: {
    incomeTax: graduated({
      brackets: both([
        [0, 0.04],
        [10000, 0.06],
        [40000, 0.065],
        [60000, 0.085],
        [250000, 0.0925],
        [500000, 0.0975],
        [1000000, 0.1075]
      ]),
      deduction: { single: 15000, head_of_household: 22500 }
    }),
    source: 'https://otr.cfo.dc.gov/release/notice-oct-1-2026-tax-changes'
  },
  FL: noIncomeTax(),
  GA: {
    incomeTax: graduated({ brackets: both(flat(0.0499)), deduction: both(15000) }),
    source: 'https://dor.georgia.gov/employers-tax-guide'
  },
  HI: {
    incomeTax: graduated({
      brackets: {
        single: [
          [0, 0.014],
          [9600, 0.032],
          [14400, 0.055],
          [19200, 0.064],
          [24000, 0.068],
          [36000, 0.072],
          [48000, 0.076],
          [125000, 0.079],
          [175000, 0.0825],
          [225000, 0.09],
          [275000, 0.1],
          [325000, 0.11]
        ],
        head_of_household: [
          [0, 0.014],
          [14400, 0.032],
          [21600, 0.055],
          [28800, 0.064],
          [36000, 0.068],
          [54000, 0.072],
          [72000, 0.076],
          [187500, 0.079],
          [262500, 0.0825],
          [337500, 0.09],
          [412500, 0.1],
          [487500, 0.11]
        ]
      },
      deduction: { single: 8000 + 1144, head_of_household: 12000 + 1144 }
    }),
    source: 'https://tax.hawaii.gov/faq/',
    payroll: [payroll.hiTdi]
  },
  ID: {
    incomeTax: graduated({
      brackets: {
        single: [
          [0, 0],
          [4811, 0.053]
        ],
        head_of_household: [
          [0, 0],
          [9622, 0.053]
        ]
      },
      base: 'federalTaxable'
    }),
    source:
      'https://tax.idaho.gov/taxes/income-tax/individual-income/individual-income-tax-rate-schedule/'
  },
  IL: {
    incomeTax: (ctx) => over(ctx.stateWages, ctx.stateWages > 250000 ? 0 : 2925) * 0.0495,
    source:
      'https://tax.illinois.gov/content/dam/soi/en/web/tax/forms/withholding/documents/currentyear/il-700-t.pdf'
  },
  IN: {
    incomeTax: graduated({ brackets: both(flat(0.0295)), deduction: both(1000) }),
    source: 'https://www.in.gov/dor/resources/tax-rates-and-reports/rates-fees-and-penalties/',
    hasLocalIncomeTax: true
  },
  IA: {
    incomeTax: graduated({ brackets: both(flat(0.038)), base: 'federalTaxable', credit: both(40) }),
    source: 'https://revenue.iowa.gov/media/53/download?inline=',
    hasLocalIncomeTax: true
  },
  KS: {
    incomeTax: graduated({
      brackets: both([
        [0, 0.052],
        [23000, 0.0558]
      ]),
      deduction: { single: 3605 + 9160, head_of_household: 6180 + 9160 }
    }),
    source: 'https://www.ksrevenue.gov/pdf/ip26.pdf'
  },
  KY: {
    incomeTax: graduated({ brackets: both(flat(0.035)), deduction: both(3360) }),
    source: 'https://revenue.ky.gov/Forms/2026%20Withholding%20Formula.pdf',
    hasLocalIncomeTax: true
  },
  LA: {
    incomeTax: graduated({
      brackets: both(flat(0.03)),
      deduction: { single: 12875, head_of_household: 25750 }
    }),
    source:
      'https://revenue.louisiana.gov/tax-education-and-faqs/faqs/income-tax-reform/what-are-the-individual-income-tax-rates-and-brackets/'
  },
  ME: {
    incomeTax: maine,
    source:
      'https://www1.maine.gov/revenue/sites/maine.gov.revenue/files/inline-files/26_wh_tab_instr_August2026.pdf',
    payroll: [payroll.mePfml]
  },
  MD: {
    incomeTax: maryland,
    source: 'https://www.marylandtaxes.gov/individual/income/tax-info/tax-rates.php',
    hasLocalIncomeTax: true
  },
  MA: {
    incomeTax: massachusetts,
    source:
      'https://www.mass.gov/doc/massachusetts-circular-m-income-tax-withholding-tables-at-50-effective-january-1-2026/download',
    payroll: [payroll.maPfml]
  },
  MI: {
    incomeTax: graduated({ brackets: both(flat(0.0425)), deduction: both(5900) }),
    source:
      'https://www.michigan.gov/taxes/-/media/Project/Websites/taxes/Forms/SUW/TY2026/446_Withholding-Guide_2026.pdf',
    hasLocalIncomeTax: true
  },
  MN: {
    incomeTax: graduated({
      brackets: {
        single: [
          [0, 0.0535],
          [33310, 0.068],
          [109430, 0.0785],
          [203150, 0.0985]
        ],
        head_of_household: [
          [0, 0.0535],
          [41010, 0.068],
          [164800, 0.0785],
          [270060, 0.0985]
        ]
      },
      deduction: { single: 15300, head_of_household: 23000 }
    }),
    source:
      'https://www.revenue.state.mn.us/sites/default/files/2026-10/tax-year-2026-tax-professional-desk-reference-chart-final.pdf',
    payroll: [payroll.mnPaidLeave]
  },
  MS: {
    incomeTax: graduated({
      brackets: both([
        [0, 0],
        [10000, 0.04]
      ]),
      deduction: { single: 2300 + 6000, head_of_household: 3400 + 9500 }
    }),
    source: 'https://www.dor.ms.gov/individual/tax-rates'
  },
  MO: {
    incomeTax: missouri,
    source: 'https://dor.mo.gov/forms/Withholding%20Formula_2026.pdf',
    hasLocalIncomeTax: true
  },
  MT: {
    incomeTax: graduated({
      brackets: {
        single: [
          [0, 0.047],
          [47500, 0.0565]
        ],
        head_of_household: [
          [0, 0.047],
          [71250, 0.0565]
        ]
      },
      base: 'federalTaxable'
    }),
    source: 'https://revenue.mt.gov/news/recent-news/HB-337'
  },
  NE: {
    incomeTax: graduated({
      brackets: {
        single: [
          [0, 0.0246],
          [4130, 0.0351],
          [24760, 0.0455]
        ],
        head_of_household: [
          [0, 0.0246],
          [7700, 0.0351],
          [39587, 0.0455]
        ]
      },
      deduction: { single: 8850, head_of_household: 12950 },
      credit: both(176)
    }),
    source: 'https://revenue.nebraska.gov/sites/default/files/doc/tax-forms/2026/f_1040n.pdf'
  },
  NV: noIncomeTax(),
  NH: noIncomeTax(),
  NJ: {
    incomeTax: graduated({
      brackets: {
        single: [
          [0, 0.014],
          [20000, 0.0175],
          [35000, 0.035],
          [40000, 0.05525],
          [75000, 0.0637],
          [500000, 0.0897],
          [1000000, 0.1075]
        ],
        head_of_household: [
          [0, 0.014],
          [20000, 0.0175],
          [50000, 0.0245],
          [70000, 0.035],
          [80000, 0.05525],
          [150000, 0.0637],
          [500000, 0.0897],
          [1000000, 0.1075]
        ]
      },
      deduction: both(1000)
    }),
    source: TAX_FOUNDATION,
    payroll: [payroll.njTdi, payroll.njFli, payroll.njUi]
  },
  NM: {
    incomeTax: graduated({
      brackets: {
        single: [
          [0, 0.015],
          [5500, 0.032],
          [16500, 0.043],
          [33500, 0.047],
          [66500, 0.049],
          [210000, 0.059]
        ],
        head_of_household: [
          [0, 0.015],
          [8000, 0.032],
          [25000, 0.043],
          [50000, 0.047],
          [100000, 0.049],
          [315000, 0.059]
        ]
      },
      base: 'federalTaxable'
    }),
    source: TAX_FOUNDATION
  },
  NY: {
    incomeTax: newYork,
    source: 'https://www.tax.ny.gov/pit/file/standard_deductions.htm',
    payroll: [payroll.nyPfl, payroll.nyDbl],
    hasLocalIncomeTax: true
  },
  NC: {
    incomeTax: graduated({
      brackets: both(flat(0.0399)),
      deduction: { single: 12750, head_of_household: 19125 }
    }),
    source: 'https://www.ncdor.gov/taxes-forms/individual-income-tax/tax-rate-schedules'
  },
  ND: {
    incomeTax: graduated({
      brackets: {
        single: [
          [0, 0],
          [49575, 0.0195],
          [250400, 0.025]
        ],
        head_of_household: [
          [0, 0],
          [66400, 0.0195],
          [277600, 0.025]
        ]
      },
      base: 'federalTaxable'
    }),
    source:
      'https://www.tax.nd.gov/sites/www/files/documents/forms/individual/2025-iit/28709-form-nd-1es-2026.pdf'
  },
  OH: {
    incomeTax: ohio,
    source: 'https://codes.ohio.gov/ohio-revised-code/section-5747.02',
    hasLocalIncomeTax: true
  },
  OK: {
    incomeTax: graduated({
      brackets: {
        single: [
          [0, 0],
          [3750, 0.025],
          [4900, 0.035],
          [7200, 0.045]
        ],
        head_of_household: [
          [0, 0],
          [7500, 0.025],
          [9800, 0.035],
          [14400, 0.045]
        ]
      },
      deduction: { single: 6350 + 1000, head_of_household: 9350 + 1000 }
    }),
    source:
      'https://oklahoma.gov/content/dam/ok/en/tax/documents/resources/publications/software-developers/2026OTC-ELFHandbook.pdf'
  },
  OR: {
    incomeTax: oregon,
    source: 'https://www.oregon.gov/dor/forms/FormsPubs/withholding-tax-formulas_206-436_2026.pdf',
    payroll: [payroll.orPaidLeave, payroll.orTransit],
    hasLocalIncomeTax: true
  },
  PA: {
    incomeTax: graduated({ brackets: both(flat(0.0307)) }),
    source:
      'https://www.pa.gov/agencies/revenue/forms-and-publications/pa-personal-income-tax-guide/gross-compensation',
    payroll: [payroll.paUi],
    taxes401k: true,
    hasLocalIncomeTax: true
  },
  RI: {
    incomeTax: graduated({
      brackets: both([
        [0, 0.0375],
        [82050, 0.0475],
        [186450, 0.0599]
      ]),
      deduction: { single: 11200 + 5250, head_of_household: 16800 + 5250 }
    }),
    source: TAX_FOUNDATION,
    payroll: [payroll.riTdi]
  },
  SC: {
    incomeTax: graduated({
      brackets: both([
        [0, 0],
        [3640, 0.03],
        [18230, 0.06]
      ]),
      deduction: { single: 8350, head_of_household: 12250 }
    }),
    source: 'https://dor.sc.gov/sites/dor/files/forms/WH1603F_2026.pdf'
  },
  SD: noIncomeTax(),
  TN: noIncomeTax(),
  TX: noIncomeTax(),
  UT: { incomeTax: utah, source: 'https://files.tax.utah.gov/tax/forms/pubs/pub-14.pdf' },
  VT: {
    incomeTax: graduated({
      brackets: {
        single: [
          [0, 0.0335],
          [50750, 0.066],
          [122850, 0.076],
          [249700, 0.0875]
        ],
        head_of_household: [
          [0, 0.0335],
          [68000, 0.066],
          [175620, 0.076],
          [284360, 0.0875]
        ]
      },
      deduction: { single: 7650 + 5300, head_of_household: 11800 + 5300 }
    }),
    source: 'https://tax.vermont.gov/sites/tax/files/documents/IN-114-Instr-2026.pdf'
  },
  VA: {
    incomeTax: graduated({
      brackets: both([
        [0, 0.02],
        [3000, 0.03],
        [5000, 0.05],
        [17000, 0.0575]
      ]),
      deduction: both(8750 + 930)
    }),
    source: 'https://www.tax.virginia.gov/news/new-virginia-tax-laws'
  },
  WA: noIncomeTax({ payroll: [payroll.waPfml, payroll.waCares] }),
  WV: {
    incomeTax: graduated({
      brackets: both([
        [0, 0.0211],
        [10000, 0.0281],
        [25000, 0.0316],
        [40000, 0.0422],
        [60000, 0.0458]
      ]),
      deduction: both(2000)
    }),
    source: 'https://tax.wv.gov/Individuals/Pages/PersonalIncomeTaxReductionBill.aspx'
  },
  WI: {
    incomeTax: wisconsin,
    source: 'https://www.revenue.wi.gov/TaxForms2026/2026-Form1-Inst.pdf'
  },
  WY: noIncomeTax()
};

export const US_TAX_YEARS: Readonly<Record<UsTaxYear, UsTaxYearRates>> = {
  '2026': {
    federal: {
      standardDeduction: { single: 16100, head_of_household: 24150 },
      brackets: {
        single: [
          [0, 0.1],
          [12400, 0.12],
          [50400, 0.22],
          [105700, 0.24],
          [201775, 0.32],
          [256225, 0.35],
          [640600, 0.37]
        ],
        head_of_household: [
          [0, 0.1],
          [17700, 0.12],
          [67450, 0.22],
          [105700, 0.24],
          [201750, 0.32],
          [256200, 0.35],
          [640600, 0.37]
        ]
      },
      source: 'https://www.irs.gov/pub/irs-drop/rp-25-32.pdf'
    },
    socialSecurity: {
      rate: 0.062,
      wageBase: SS_BASE_2026,
      source: 'https://www.ssa.gov/oact/cola/cbb.html'
    },
    medicare: {
      rate: 0.0145,
      additionalRate: 0.009,
      additionalThreshold: 200000,
      source: 'https://www.irs.gov/taxtopics/tc560'
    },
    states: Object.fromEntries(
      Object.entries(STATES_2026).map(([abbr, entry]) => [
        `US-${abbr}`,
        { payroll: [], taxes401k: false, hasLocalIncomeTax: false, ...entry }
      ])
    )
  }
};

export const CURRENT_US_TAX_YEAR: UsTaxYear = '2026';

const isUsTaxYear = (year: string): year is UsTaxYear => year in US_TAX_YEARS;

/** US tax years run with the calendar year; a year not in the table yet uses the current one. */
export const usTaxYearForDate = (date: Date = new Date()): UsTaxYear => {
  const year = String(date.getUTCFullYear());
  return isUsTaxYear(year) ? year : CURRENT_US_TAX_YEAR;
};

export type UsTakeHomeInput = {
  gross: number;
  /** `US-` + USPS code, e.g. `US-CA`. */
  state: string;
  taxYear?: UsTaxYear;
  filingStatus?: UsFilingStatus;
  /** Pre-tax 401(k) as a percentage of gross, clamped to 0–100. */
  retirement401kPct?: number;
};

export type UsTakeHome = {
  taxYear: UsTaxYear;
  stateCode: string;
  stateName: string;
  filingStatus: UsFilingStatus;
  gross: number;
  retirement401kPct: number;
  retirement401k: number;
  federalIncomeTax: number;
  socialSecurity: number;
  medicare: number;
  stateIncomeTax: number;
  statePayrollTax: number;
  /** The state's employee payroll taxes, each with what it takes; empty when there are none. */
  payrollTaxes: { id: string; amount: number }[];
  taxes401k: boolean;
  hasLocalIncomeTax: boolean;
  net: number;
  netMonthly: number;
  /** Share of the next $100 of gross lost to taxes and the 401(k). */
  marginalRate: number;
  sources: { federal: string; socialSecurity: string; medicare: string; state: string[] };
};

const cents = (value: number): number => Math.round(value * 100) / 100;

const payrollTax = (gross: number, tax: PayrollTax): number => {
  const amount = Math.min(gross, tax.wageCap ?? Infinity) * tax.rate;
  return Math.min(amount, tax.maxPerYear ?? Infinity);
};

type Amounts = Pick<
  UsTakeHome,
  | 'gross'
  | 'retirement401k'
  | 'federalIncomeTax'
  | 'socialSecurity'
  | 'medicare'
  | 'stateIncomeTax'
  | 'statePayrollTax'
  | 'net'
>;

const amounts = (
  gross: number,
  pct: number,
  status: UsFilingStatus,
  rates: UsTaxYearRates,
  state: StateRules
): Amounts => {
  const retirement401k = (gross * pct) / 100;
  const federalStandardDeduction = rates.federal.standardDeduction[status];
  const federalTaxable = over(gross - retirement401k, federalStandardDeduction);
  const federalIncomeTax = progressive(federalTaxable, rates.federal.brackets[status]);
  const socialSecurity = Math.min(gross, rates.socialSecurity.wageBase) * rates.socialSecurity.rate;
  const medicare =
    gross * rates.medicare.rate +
    over(gross, rates.medicare.additionalThreshold) * rates.medicare.additionalRate;
  const stateIncomeTax = state.incomeTax({
    status,
    gross,
    stateWages: state.taxes401k ? gross : gross - retirement401k,
    federalTaxable,
    federalIncomeTax,
    federalStandardDeduction
  });
  const statePayrollTax = state.payroll.reduce((sum, tax) => sum + payrollTax(gross, tax), 0);
  const result = {
    gross: cents(gross),
    retirement401k: cents(retirement401k),
    federalIncomeTax: cents(federalIncomeTax),
    socialSecurity: cents(socialSecurity),
    medicare: cents(medicare),
    stateIncomeTax: cents(stateIncomeTax),
    statePayrollTax: cents(statePayrollTax)
  };
  const taken =
    result.retirement401k +
    result.federalIncomeTax +
    result.socialSecurity +
    result.medicare +
    result.stateIncomeTax +
    result.statePayrollTax;
  return { ...result, net: Math.max(0, cents(result.gross - taken)) };
};

const MARGINAL_STEP = 100;

export const calculateUsTakeHome = (input: UsTakeHomeInput): UsTakeHome => {
  const taxYear = input.taxYear ?? CURRENT_US_TAX_YEAR;
  const rates = US_TAX_YEARS[taxYear];
  const state = rates.states[input.state];
  const place = US_STATE_BY_CODE.get(input.state);
  if (!state || !place) {
    throw new Error(`Unknown US state code: ${input.state}`);
  }
  const status = input.filingStatus ?? 'single';
  const gross = Number.isFinite(input.gross) ? Math.max(0, input.gross) : 0;
  const rawPct = input.retirement401kPct ?? 0;
  const pct = Number.isFinite(rawPct) ? Math.min(100, Math.max(0, rawPct)) : 0;

  const result = amounts(gross, pct, status, rates, state);
  const next = amounts(gross + MARGINAL_STEP, pct, status, rates, state);
  return {
    ...result,
    taxYear,
    stateCode: place.code,
    stateName: place.name,
    filingStatus: status,
    retirement401kPct: pct,
    payrollTaxes: state.payroll.map((tax) => ({
      id: tax.id,
      amount: cents(payrollTax(gross, tax))
    })),
    taxes401k: state.taxes401k,
    hasLocalIncomeTax: state.hasLocalIncomeTax,
    netMonthly: cents(result.net / 12),
    marginalRate: Math.round((1 - (next.net - result.net) / MARGINAL_STEP) * 10000) / 10000,
    sources: {
      federal: rates.federal.source,
      socialSecurity: rates.socialSecurity.source,
      medicare: rates.medicare.source,
      state: [state.source, ...state.payroll.map((tax) => tax.source)]
    }
  };
};
