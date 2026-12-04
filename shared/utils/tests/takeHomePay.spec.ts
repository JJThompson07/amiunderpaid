import {
  calculateTakeHome,
  PENSION_METHODS,
  personalAllowanceFor,
  TAX_YEARS
} from '../takeHomePay';
import { describe, expect, it } from 'vitest';

// Expected values are worked by hand from the gov.uk 2026-27 rates in TAX_YEARS
const RATES = TAX_YEARS['2026-27'];

describe('calculateTakeHome: rest of UK', () => {
  it('a £30,000 salary', () => {
    const result = calculateTakeHome({ gross: 30000 });
    expect(result).toMatchObject({
      taxYear: '2026-27',
      taxRegion: 'rUK',
      personalAllowance: 12570,
      incomeTax: 3486,
      nationalInsurance: 1394.4,
      studentLoan: 0,
      pension: 0,
      net: 25119.6,
      netMonthly: 2093.3,
      marginalRate: 0.28
    });
    expect(result.bands).toEqual([
      { name: 'basic', rate: 0.2, taxable: 17430, tax: 3486 },
      { name: 'higher', rate: 0.4, taxable: 0, tax: 0 },
      { name: 'additional', rate: 0.45, taxable: 0, tax: 0 }
    ]);
  });

  it('pays nothing up to the personal allowance', () => {
    expect(calculateTakeHome({ gross: 12000 })).toMatchObject({
      incomeTax: 0,
      nationalInsurance: 0,
      net: 12000,
      marginalRate: 0
    });
    // the next £100 above the allowance is taxed at 20% plus 8% NI
    expect(calculateTakeHome({ gross: 12570 })).toMatchObject({ net: 12570, marginalRate: 0.28 });
  });

  it('the basic-rate band ends at £37,700 of taxable income', () => {
    const atEdge = calculateTakeHome({ gross: 50270 });
    expect(atEdge.incomeTax).toBe(7540);
    expect(atEdge.nationalInsurance).toBe(3016);
    expect(atEdge.net).toBe(39714);
    const over = calculateTakeHome({ gross: 50271 });
    expect(over.bands[1]).toEqual({ name: 'higher', rate: 0.4, taxable: 1, tax: 0.4 });
    expect(over.marginalRate).toBe(0.42);
  });

  it('tapers the allowance between £100,000 and £125,140', () => {
    const result = calculateTakeHome({ gross: 110000 });
    expect(result.personalAllowance).toBe(7570);
    expect(result.incomeTax).toBe(33432);
    expect(result.nationalInsurance).toBe(4210.6);
    // 40% on the income plus 40% on the £50 of allowance lost per £100, plus 2% NI
    expect(result.marginalRate).toBe(0.62);
  });

  it('applies the additional rate above £125,140 with no allowance', () => {
    expect(calculateTakeHome({ gross: 125140 })).toMatchObject({
      personalAllowance: 0,
      incomeTax: 42516
    });
    const result = calculateTakeHome({ gross: 130000 });
    expect(result.incomeTax).toBe(44703);
    expect(result.bands[2]).toEqual({ name: 'additional', rate: 0.45, taxable: 4860, tax: 2187 });
  });
});

describe('personalAllowanceFor', () => {
  it.each([
    [100000, 12570],
    [100001, 12570],
    [100003, 12569],
    [110000, 7570],
    [125139, 1],
    [125140, 0],
    [200000, 0]
  ])('£%s adjusted net income -> £%s', (income, allowance) => {
    expect(personalAllowanceFor(income, RATES)).toBe(allowance);
  });
});

describe('calculateTakeHome: Scotland', () => {
  it('a £30,000 salary reaches the intermediate band', () => {
    const result = calculateTakeHome({ gross: 30000, taxRegion: 'scotland' });
    expect(result.bands.map(({ name, tax }) => [name, tax])).toEqual([
      ['starter', 753.73],
      ['basic', 2597.8],
      ['intermediate', 99.54],
      ['higher', 0],
      ['advanced', 0],
      ['top', 0]
    ]);
    expect(result.incomeTax).toBe(3451.07);
    expect(result.nationalInsurance).toBe(1394.4);
  });

  it('a £60,000 salary reaches the higher band', () => {
    const result = calculateTakeHome({ gross: 60000, taxRegion: 'scotland' });
    expect(result.incomeTax).toBe(13182.05);
    expect(result.marginalRate).toBe(0.44);
  });

  it('a £150,000 salary uses every band, with no allowance', () => {
    const result = calculateTakeHome({ gross: 150000, taxRegion: 'scotland' });
    expect(result.personalAllowance).toBe(0);
    expect(result.bands.map(({ taxable }) => taxable)).toEqual([
      3967, 12989, 14136, 31338, 62710, 24860
    ]);
    expect(result.incomeTax).toBe(59634.35);
  });
});

describe('calculateTakeHome: student loans', () => {
  it.each([
    ['plan1', 1179],
    ['plan2', 955.35],
    ['plan4', 558.45],
    ['plan5', 1350],
    ['postgraduate', 1140]
  ] as const)('%s on £40,000 -> £%s', (plan, repayment) => {
    expect(calculateTakeHome({ gross: 40000, studentLoans: [plan] }).studentLoan).toBe(repayment);
  });

  it('repays nothing below the threshold', () => {
    expect(calculateTakeHome({ gross: 20000, studentLoans: ['plan1'] }).studentLoan).toBe(0);
  });

  it('several undergraduate plans repay 9% once, over the lowest threshold', () => {
    expect(calculateTakeHome({ gross: 40000, studentLoans: ['plan2', 'plan1'] }).studentLoan).toBe(
      1179
    );
  });

  it('a postgraduate loan adds 6% on top of an undergraduate plan', () => {
    const result = calculateTakeHome({ gross: 40000, studentLoans: ['plan2', 'postgraduate'] });
    expect(result.studentLoan).toBe(2095.35);
    expect(result.net).toBe(40000 - 5486 - 2194.4 - 2095.35);
  });

  it('counts a repeated plan once', () => {
    expect(calculateTakeHome({ gross: 40000, studentLoans: ['plan2', 'plan2'] }).studentLoan).toBe(
      955.35
    );
  });
});

describe('calculateTakeHome: pension and edge inputs', () => {
  it('takes a net-pay pension before income tax but not before NI', () => {
    const result = calculateTakeHome({ gross: 30000, pensionPct: 5, pensionMethod: 'net_pay' });
    expect(result).toMatchObject({
      pensionMethod: 'net_pay',
      pension: 1500,
      incomeTax: 3186,
      nationalInsurance: 1394.4,
      net: 23919.6
    });
  });

  it('a pension lowers the income used for the allowance taper', () => {
    expect(
      calculateTakeHome({ gross: 104000, pensionPct: 5, pensionMethod: 'net_pay' })
        .personalAllowance
    ).toBe(12570);
    expect(calculateTakeHome({ gross: 104000 }).personalAllowance).toBe(10570);
  });

  it.each([0, -5000, Number.NaN, Number.POSITIVE_INFINITY])('treats %s as no income', (gross) => {
    expect(calculateTakeHome({ gross })).toMatchObject({
      gross: 0,
      incomeTax: 0,
      nationalInsurance: 0,
      studentLoan: 0,
      net: 0,
      netMonthly: 0
    });
  });

  it('ignores a negative pension percentage', () => {
    expect(calculateTakeHome({ gross: 30000, pensionPct: -3 }).pension).toBe(0);
  });

  it('cites gov.uk for every rate', () => {
    for (const url of Object.values(RATES.source)) {
      expect(url).toMatch(/^https:\/\/www\.gov\.uk\//);
    }
  });
});

// openspec pension-in-take-home: the user's own payslip (£65k, Plan 1, 5% salary sacrifice) is
// £3,603 a month; the other two methods are worked by hand from the same rates
describe('calculateTakeHome: pension methods', () => {
  const PAYSLIP = { gross: 65000, studentLoans: ['plan1' as const], pensionPct: 5 };

  it('salary sacrifice lowers the pay for tax, NI and student loans', () => {
    const result = calculateTakeHome({ ...PAYSLIP, pensionMethod: 'salary_sacrifice' });
    expect(result).toMatchObject({
      gross: 65000,
      pensionMethod: 'salary_sacrifice',
      incomeTax: 12132,
      nationalInsurance: 3245.6,
      studentLoan: 3136.5,
      pension: 3250,
      pensionContribution: 3250,
      pensionReliefClaimable: 0,
      net: 43235.9
    });
    expect(Math.round(result.netMonthly)).toBe(3603);
  });

  it('defaults to salary sacrifice', () => {
    expect(calculateTakeHome(PAYSLIP)).toEqual(
      calculateTakeHome({ ...PAYSLIP, pensionMethod: 'salary_sacrifice' })
    );
  });

  it('net pay lowers income tax only', () => {
    const result = calculateTakeHome({ ...PAYSLIP, pensionMethod: 'net_pay' });
    const none = calculateTakeHome({ ...PAYSLIP, pensionPct: 0 });
    expect(result).toMatchObject({ incomeTax: 12132, pension: 3250, pensionReliefClaimable: 0 });
    expect(result.nationalInsurance).toBe(none.nationalInsurance);
    expect(result.studentLoan).toBe(none.studentLoan);
    expect(Math.round(result.netMonthly)).toBe(3573);
  });

  it('relief at source takes 80% from pay after tax and reports the relief to claim', () => {
    const result = calculateTakeHome({ ...PAYSLIP, pensionMethod: 'relief_at_source' });
    expect(result).toMatchObject({
      incomeTax: 13432,
      nationalInsurance: 3310.6,
      studentLoan: 3429,
      pension: 2600,
      pensionContribution: 3250,
      // 40% relief on £3,250 is £1,300, of which £650 was given at source
      pensionReliefClaimable: 650,
      net: 42228.4
    });
    expect(Math.round(result.netMonthly)).toBe(3519);
  });

  it('a basic-rate taxpayer has no relief to claim', () => {
    expect(
      calculateTakeHome({ gross: 30000, pensionPct: 5, pensionMethod: 'relief_at_source' })
        .pensionReliefClaimable
    ).toBe(0);
  });

  it('a Scottish higher-rate taxpayer claims 22% on top of the 20% at source', () => {
    // £60,000 is £47,430 taxable, well inside the 42% band (from £31,092 of taxable income), so
    // the whole £3,000 contribution gets 42%: 22% more than the 20% given at source = £660
    const result = calculateTakeHome({
      gross: 60000,
      taxRegion: 'scotland',
      pensionPct: 5,
      pensionMethod: 'relief_at_source'
    });
    expect(result.pensionReliefClaimable).toBe(660);
  });

  it('relief at source in the taper also claims the allowance it gives back', () => {
    // £110,000 at 10%: £11,000 gross takes adjusted net income to £99,000, giving back £5,000 of
    // allowance; 40% on £16,000 = £6,400 saved, less £2,200 given at source
    expect(
      calculateTakeHome({ gross: 110000, pensionPct: 10, pensionMethod: 'relief_at_source' })
        .pensionReliefClaimable
    ).toBe(4200);
  });

  // review run 2: a contribution that takes pay below the allowance must not claw relief back
  it.each([
    // rUK £60k: the £9,730 taxed at 40% gets 20% more, however large the contribution
    [60000, 85, 'rUK', 1946],
    [60000, 100, 'rUK', 1946],
    // Scotland £50k, £35,000: extending the basic band takes all £33,463 above the (unextended)
    // starter band into 20%, saving 1% on £14,136 at 21% and 22% on £6,338 at 42%
    [50000, 70, 'scotland', 1535.72]
  ] as const)(
    'relief at source: £%s at %s%% (%s) claims £%s',
    (gross, pensionPct, taxRegion, claimable) => {
      expect(
        calculateTakeHome({ gross, pensionPct, taxRegion, pensionMethod: 'relief_at_source' })
          .pensionReliefClaimable
      ).toBe(claimable);
    }
  );

  it('salary sacrifice in Scotland uses the Scottish bands on the reduced pay', () => {
    const result = calculateTakeHome({
      gross: 45000,
      taxRegion: 'scotland',
      pensionPct: 10,
      pensionMethod: 'salary_sacrifice'
    });
    expect(result.incomeTax).toBe(
      calculateTakeHome({ gross: 40500, taxRegion: 'scotland' }).incomeTax
    );
  });

  it('salary sacrifice in the taper gives back the allowance', () => {
    expect(
      calculateTakeHome({ gross: 110000, pensionPct: 10, pensionMethod: 'salary_sacrifice' })
        .personalAllowance
    ).toBe(12570);
  });

  it.each(PENSION_METHODS)('%s: no pension gives the same figures as none at all', (method) => {
    const none = calculateTakeHome({ gross: 65000, studentLoans: ['plan1'] });
    expect(
      calculateTakeHome({
        gross: 65000,
        studentLoans: ['plan1'],
        pensionPct: 0,
        pensionMethod: method
      })
    ).toEqual({ ...none, pensionMethod: method });
  });

  it.each(PENSION_METHODS)('%s: the deductions add up to net', (method) => {
    const r = calculateTakeHome({ ...PAYSLIP, pensionMethod: method });
    expect(r.gross - r.incomeTax - r.nationalInsurance - r.studentLoan - r.pension).toBeCloseTo(
      r.net,
      2
    );
  });

  it.each([
    [150, 65000],
    [Number.NaN, 0]
  ])('clamps a %s%% pension to %s', (pct, contribution) => {
    expect(calculateTakeHome({ gross: 65000, pensionPct: pct }).pensionContribution).toBe(
      contribution
    );
  });
});
