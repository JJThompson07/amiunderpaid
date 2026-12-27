import {
  calculateUsTakeHome,
  CURRENT_US_TAX_YEAR,
  US_PAYROLL_TAX_IDS,
  US_TAX_YEARS,
  usTaxYearForDate
} from '../usTakeHomePay';
import { describe, expect, it } from 'vitest';
import { US_STATES } from '../usStates';

// State income tax and payroll tax for a single filer with no 401(k), at $40k, $90k and $250k,
// plus head-of-household income tax at $90k. Worked out by a second, separate calculation written
// from the research notes (openspec/changes/archive/2026-12-27-us-take-home-living/research/
// us-state-tax-2026.md), so a slip in either one shows here.
const EXPECTED: Record<string, { single: Record<number, [number, number]>; hoh90000: number }> = {
  AL: { single: { 40000: [1629.0, 0], 90000: [3711.5, 0], 250000: [9694.8, 0] }, hoh90000: 3807.6 },
  AK: { single: { 40000: [0, 200.0], 90000: [0, 271.0], 250000: [0, 271.0] }, hoh90000: 0 },
  AZ: { single: { 40000: [597.5, 0], 90000: [1847.5, 0], 250000: [5847.5, 0] }, hoh90000: 1646.25 },
  AR: {
    single: { 40000: [992.45, 0], 90000: [2842.45, 0], 250000: [9049.71, 0] },
    hoh90000: 2842.45
  },
  CA: {
    single: { 40000: [548.3, 520.0], 90000: [3980.86, 1170.0], 250000: [18860.86, 3250.0] },
    hoh90000: 1818.05
  },
  CO: {
    single: { 40000: [1051.6, 176.0], 90000: [3251.6, 396.0], 250000: [10291.6, 811.8] },
    hoh90000: 2897.4
  },
  CT: {
    single: { 40000: [1192.5, 200.0], 90000: [4375.0, 450.0], 250000: [15400.0, 922.5] },
    hoh90000: 3870.0
  },
  DE: {
    single: { 40000: [1543.12, 160.0], 90000: [4599.0, 360.0], 250000: [15159.0, 738.0] },
    hoh90000: 4599.0
  },
  DC: {
    single: { 40000: [1300.0, 0], 90000: [4775.0, 0], 250000: [18375.0, 0] },
    hoh90000: 4137.5
  },
  FL: { single: { 40000: [0, 0], 90000: [0, 0], 250000: [0, 0] }, hoh90000: 0 },
  GA: {
    single: { 40000: [1247.5, 0], 90000: [3742.5, 0], 250000: [11726.5, 0] },
    hoh90000: 3742.5
  },
  HI: {
    single: { 40000: [1325.41, 200.0], 90000: [5036.26, 390], 250000: [17893.24, 390] },
    hoh90000: 4177.86
  },
  ID: {
    single: { 40000: [1011.72, 0], 90000: [3661.72, 0], 250000: [12141.72, 0] },
    hoh90000: 2980.08
  },
  IL: {
    single: { 40000: [1835.21, 0], 90000: [4310.21, 0], 250000: [12230.21, 0] },
    hoh90000: 4310.21
  },
  IN: { single: { 40000: [1150.5, 0], 90000: [2625.5, 0], 250000: [7345.5, 0] }, hoh90000: 2625.5 },
  IA: { single: { 40000: [868.2, 0], 90000: [2768.2, 0], 250000: [8848.2, 0] }, hoh90000: 2462.3 },
  KS: {
    single: { 40000: [1432.31, 0], 90000: [4222.31, 0], 250000: [13150.31, 0] },
    hoh90000: 4078.63
  },
  KY: { single: { 40000: [1282.4, 0], 90000: [3032.4, 0], 250000: [8632.4, 0] }, hoh90000: 3032.4 },
  LA: {
    single: { 40000: [813.75, 0], 90000: [2313.75, 0], 250000: [7113.75, 0] },
    hoh90000: 1927.5
  },
  ME: {
    single: { 40000: [1102.0, 200.0], 90000: [4413.8, 450.0], 250000: [15853.8, 922.5] },
    hoh90000: 3737.18
  },
  MD: {
    single: { 40000: [1536.38, 0], 90000: [3911.38, 0], 250000: [12575.75, 0] },
    hoh90000: 3752.25
  },
  MA: {
    single: { 40000: [1780.0, 184.0], 90000: [4280.0, 414.0], 250000: [12280.0, 848.7] },
    hoh90000: 4160.0
  },
  MI: {
    single: { 40000: [1449.25, 0], 90000: [3574.25, 0], 250000: [10374.25, 0] },
    hoh90000: 3574.25
  },
  MN: {
    single: { 40000: [1321.45, 176.0], 90000: [4596.6, 396.0], 250000: [17422.94, 814.0] },
    hoh90000: 3961.36
  },
  MS: { single: { 40000: [868.0, 0], 90000: [2868.0, 0], 250000: [9268.0, 0] }, hoh90000: 2684.0 },
  MO: {
    single: { 40000: [911.88, 0], 90000: [3215.33, 0], 250000: [10812.67, 0] },
    hoh90000: 2861.1
  },
  MT: {
    single: { 40000: [1123.3, 0], 90000: [3724.1, 0], 250000: [12764.1, 0] },
    hoh90000: 3094.95
  },
  NE: {
    single: { 40000: [940.46, 0], 90000: [3215.46, 0], 250000: [10495.46, 0] },
    hoh90000: 2837.22
  },
  NV: { single: { 40000: [0, 0], 90000: [0, 0], 250000: [0, 0] }, hoh90000: 0 },
  NH: { single: { 40000: [0, 0], 90000: [0, 0], 250000: [0, 0] }, hoh90000: 0 },
  NJ: {
    single: { 40000: [682.5, 338.0], 90000: [3543.05, 568.4], 250000: [13735.05, 909.02] },
    hoh90000: 2142.25
  },
  NM: {
    single: { 40000: [752.7, 0], 90000: [3079.1, 0], 250000: [11158.1, 0] },
    hoh90000: 2483.95
  },
  NY: {
    single: { 40000: [1563.0, 204.0], 90000: [4269.75, 420.0], 250000: [16577.0, 443.11] },
    hoh90000: 4006.57
  },
  NC: {
    single: { 40000: [1087.27, 0], 90000: [3082.27, 0], 250000: [9466.27, 0] },
    hoh90000: 2827.91
  },
  ND: { single: { 40000: [0, 0], 90000: [474.34, 0], 250000: [3594.34, 0] }, hoh90000: 0 },
  OH: {
    single: { 40000: [649.62, 0], 90000: [2038.38, 0], 250000: [6438.38, 0] },
    hoh90000: 2038.38
  },
  OK: {
    single: { 40000: [1254.5, 0], 90000: [3504.5, 0], 250000: [10704.5, 0] },
    hoh90000: 3154.75
  },
  OR: {
    single: { 40000: [2434.12, 280.0], 90000: [6272.75, 630.0], 250000: [22705.41, 1357.0] },
    hoh90000: 5903.17
  },
  PA: {
    single: { 40000: [1228.0, 28.0], 90000: [2763.0, 63.0], 250000: [7675.0, 175.0] },
    hoh90000: 2763.0
  },
  RI: {
    single: { 40000: [883.12, 440.0], 90000: [2758.12, 990.0], 250000: [10857.17, 1100.0] },
    hoh90000: 2548.12
  },
  SC: {
    single: { 40000: [1242.9, 0], 90000: [4242.9, 0], 250000: [13842.9, 0] },
    hoh90000: 4008.9
  },
  SD: { single: { 40000: [0, 0], 90000: [0, 0], 250000: [0, 0] }, hoh90000: 0 },
  TN: { single: { 40000: [0, 0], 90000: [0, 0], 250000: [0, 0] }, hoh90000: 0 },
  TX: { single: { 40000: [0, 0], 90000: [0, 0], 250000: [0, 0] }, hoh90000: 0 },
  UT: {
    single: { 40000: [1097.23, 0], 90000: [3972.23, 0], 250000: [11125.0, 0] },
    hoh90000: 3370.84
  },
  VT: {
    single: { 40000: [906.18, 0], 90000: [3435.93, 0], 250000: [15137.92, 0] },
    hoh90000: 2601.4
  },
  VA: {
    single: { 40000: [1485.9, 0], 90000: [4360.9, 0], 250000: [13560.9, 0] },
    hoh90000: 4360.9
  },
  WA: { single: { 40000: [0, 554.86], 90000: [0, 1248.44], 250000: [0, 2939.21] }, hoh90000: 0 },
  WV: {
    single: { 40000: [1043.3, 0], 90000: [3232.9, 0], 250000: [10560.9, 0] },
    hoh90000: 3232.9
  },
  WI: {
    single: { 40000: [1083.94, 0], 90000: [3833.92, 0], 250000: [12609.36, 0] },
    hoh90000: 3833.92
  },
  WY: { single: { 40000: [0, 0], 90000: [0, 0], 250000: [0, 0] }, hoh90000: 0 }
};

// within a cent: the two calculations round half-cents differently
const withinACent = (actual: number, expected: number): void =>
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(0.011);

describe('calculateUsTakeHome: every state', () => {
  it('has a figure for each of the 50 states and DC', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual(
      US_STATES.map((state) => state.code.slice(3)).sort()
    );
    expect(Object.keys(US_TAX_YEARS['2026'].states).sort()).toEqual(
      US_STATES.map((state) => state.code).sort()
    );
  });

  describe.each(Object.entries(EXPECTED))('%s', (abbr, expected) => {
    it.each([40000, 90000, 250000])('single at $%i', (gross) => {
      const result = calculateUsTakeHome({ gross, state: `US-${abbr}` });
      const [stateIncomeTax, statePayrollTax] = expected.single[gross]!;
      withinACent(result.stateIncomeTax, stateIncomeTax);
      withinACent(result.statePayrollTax, statePayrollTax);
    });

    it('head of household at $90,000', () => {
      const result = calculateUsTakeHome({
        gross: 90000,
        state: `US-${abbr}`,
        filingStatus: 'head_of_household'
      });
      withinACent(result.stateIncomeTax, expected.hoh90000);
    });
  });
});

describe('calculateUsTakeHome: federal, FICA and 401(k)', () => {
  it('works out the California single filer with a 5% 401(k) (spec scenario)', () => {
    const result = calculateUsTakeHome({
      gross: 142000,
      state: 'US-CA',
      filingStatus: 'single',
      retirement401kPct: 5
    });
    expect(result.retirement401k).toBe(7100);
    // taxable $118,800: 1,240 + 12% × 38,000 + 22% × 55,300 + 24% × 13,100
    expect(result.federalIncomeTax).toBe(21110);
    expect(result.socialSecurity).toBe(8804);
    expect(result.medicare).toBe(2059);
    expect(result.statePayrollTax).toBe(1846);
    expect(result.hasLocalIncomeTax).toBe(false);
    expect(result.taxes401k).toBe(false);
    const taken =
      result.retirement401k +
      result.federalIncomeTax +
      result.socialSecurity +
      result.medicare +
      result.stateIncomeTax +
      result.statePayrollTax;
    expect(result.net).toBeCloseTo(142000 - taken, 2);
    expect(result.netMonthly).toBeCloseTo(result.net / 12, 2);
    expect(result.stateName).toBe('California');
  });

  it('names each payroll tax by id, with what it takes', () => {
    expect(calculateUsTakeHome({ gross: 90000, state: 'US-NJ' }).payrollTaxes).toEqual([
      { id: 'njTdi', amount: 171 },
      { id: 'njFli', amount: 207 },
      { id: 'njUi', amount: 190.4 }
    ]);
    expect(calculateUsTakeHome({ gross: 90000, state: 'US-TX' }).payrollTaxes).toEqual([]);
    expect(US_PAYROLL_TAX_IDS).toContain('caSdi');
    expect(new Set(US_PAYROLL_TAX_IDS).size).toBe(US_PAYROLL_TAX_IDS.length);
  });

  it('caps Social Security and adds Additional Medicare (Texas, $250,000)', () => {
    const result = calculateUsTakeHome({ gross: 250000, state: 'US-TX' });
    expect(result.socialSecurity).toBe(11439);
    expect(result.medicare).toBe(4075);
    // taxable $233,900: 17,966 + 24% × 96,075 + 32% × 32,125
    expect(result.federalIncomeTax).toBe(51304);
    expect(result.stateIncomeTax).toBe(0);
    expect(result.statePayrollTax).toBe(0);
  });

  it('taxes the 401(k) in Pennsylvania and flags local taxes', () => {
    const result = calculateUsTakeHome({ gross: 80000, state: 'US-PA', retirement401kPct: 10 });
    // federal taxable $55,900: 5,800 + 22% × 5,500
    expect(result.federalIncomeTax).toBe(7010);
    expect(result.stateIncomeTax).toBe(2456);
    expect(result.statePayrollTax).toBe(56);
    expect(result.taxes401k).toBe(true);
    expect(result.hasLocalIncomeTax).toBe(true);
  });

  it('lowers state tax by the 401(k) in a state that follows the federal rules', () => {
    const without = calculateUsTakeHome({ gross: 80000, state: 'US-IL' });
    const withIt = calculateUsTakeHome({ gross: 80000, state: 'US-IL', retirement401kPct: 10 });
    expect(without.stateIncomeTax - withIt.stateIncomeTax).toBeCloseTo(8000 * 0.0495, 2);
  });

  it('uses the head-of-household federal schedule and standard deduction', () => {
    const result = calculateUsTakeHome({
      gross: 90000,
      state: 'US-TX',
      filingStatus: 'head_of_household'
    });
    // taxable $65,850: 10% × 17,700 + 12% × 48,150
    expect(result.federalIncomeTax).toBe(7548);
  });

  it('stops at each federal bracket boundary', () => {
    // single: taxable exactly $12,400 is all at 10%
    expect(calculateUsTakeHome({ gross: 28500, state: 'US-TX' }).federalIncomeTax).toBe(1240);
    // and nothing below the standard deduction
    expect(calculateUsTakeHome({ gross: 16100, state: 'US-TX' }).federalIncomeTax).toBe(0);
  });

  it('treats 0% the same as no 401(k), and 100% as no income tax', () => {
    const omitted = calculateUsTakeHome({ gross: 90000, state: 'US-CA' });
    expect(calculateUsTakeHome({ gross: 90000, state: 'US-CA', retirement401kPct: 0 })).toEqual(
      omitted
    );
    const all = calculateUsTakeHome({ gross: 90000, state: 'US-CA', retirement401kPct: 100 });
    expect(all.federalIncomeTax).toBe(0);
    expect(all.stateIncomeTax).toBe(0);
    expect(all.socialSecurity).toBe(5580);
    expect(all.statePayrollTax).toBe(1170);
    expect(all.net).toBe(0);
  });

  it('clamps and cleans its inputs', () => {
    expect(
      calculateUsTakeHome({ gross: 50000, state: 'US-FL', retirement401kPct: 150 })
        .retirement401kPct
    ).toBe(100);
    expect(
      calculateUsTakeHome({ gross: 50000, state: 'US-FL', retirement401kPct: -5 }).retirement401kPct
    ).toBe(0);
    expect(
      calculateUsTakeHome({ gross: 50000, state: 'US-FL', retirement401kPct: Number.NaN })
        .retirement401kPct
    ).toBe(0);
    for (const gross of [-1000, Number.NaN, Infinity]) {
      const result = calculateUsTakeHome({ gross, state: 'US-FL' });
      expect(result.gross).toBe(0);
      expect(result.net).toBe(0);
    }
  });

  it('refuses a state it does not know', () => {
    expect(() => calculateUsTakeHome({ gross: 50000, state: 'US-PR' })).toThrow(
      'Unknown US state code'
    );
    expect(() => calculateUsTakeHome({ gross: 50000, state: 'E12000007' })).toThrow();
  });

  it('reports a marginal rate', () => {
    // Texas at $60,000 (taxable $43,900): 12% federal + 7.65% FICA
    expect(calculateUsTakeHome({ gross: 60000, state: 'US-TX' }).marginalRate).toBeCloseTo(
      0.1965,
      4
    );
  });

  it('cites an https source for every figure', () => {
    for (const state of US_STATES) {
      const { sources } = calculateUsTakeHome({ gross: 90000, state: state.code });
      for (const url of [
        sources.federal,
        sources.socialSecurity,
        sources.medicare,
        ...sources.state
      ]) {
        expect(url).toMatch(/^https:\/\//);
      }
    }
  });
});

describe('state formulas at their edges', () => {
  const tax = (
    state: string,
    gross: number,
    filingStatus: 'single' | 'head_of_household' = 'single'
  ): number => calculateUsTakeHome({ gross, state, filingStatus }).stateIncomeTax;

  it('follows Arkansas through its stepped adjustment', () => {
    // net taxable 95,000 (rows 94,901–95,000 subtract $349.90)
    expect(tax('US-AR', 97470)).toBeCloseTo(95000 * 0.037 - 349.9 - 29, 2);
    // above $97,600 the subtraction is $79.90
    expect(tax('US-AR', 102470)).toBeCloseTo(100000 * 0.037 - 79.9 - 29, 2);
    expect(tax('US-AR', 5000)).toBe(0);
  });

  it('applies Connecticut recapture in each stretch', () => {
    // $175,000 sits in the flat $250 stretch, $400,000 in the flat $2,950 one, $600,000 at the top
    const ct = (gross: number): number => tax('US-CT', gross);
    const base = (taxable: number): number =>
      (
        [
          [0, 0.02],
          [10000, 0.045],
          [50000, 0.055],
          [100000, 0.06],
          [200000, 0.065],
          [250000, 0.069],
          [500000, 0.0699]
        ] as [number, number][]
      ).reduce((sum, [from, rate], index, all) => {
        const to = all[index + 1]?.[0] ?? Infinity;
        return sum + Math.max(0, Math.min(taxable, to) - from) * rate;
      }, 0);
    expect(ct(175000)).toBeCloseTo(base(175000) + 250 + 250, 2);
    expect(ct(400000)).toBeCloseTo(base(400000) + 250 + 2950, 2);
    expect(ct(600000)).toBeCloseTo(base(600000) + 250 + 3400, 2);
    expect(tax('US-CT', 600000, 'head_of_household')).toBeGreaterThan(0);
    expect(tax('US-CT', 900000, 'head_of_household')).toBeGreaterThan(
      tax('US-CT', 600000, 'head_of_household')
    );
  });

  it('phases the New York recapture in over $50,000', () => {
    expect(tax('US-NY', 107650)).toBeLessThan(tax('US-NY', 132650));
    expect(tax('US-NY', 157650)).toBeCloseTo((157650 - 8000) * 0.059, 2);
  });

  it('walks Maryland and Ohio exemptions down by income', () => {
    expect(tax('US-MD', 110000) - tax('US-MD', 100000)).toBeGreaterThan(10000 * 0.05);
    expect(tax('US-MD', 180000)).toBeGreaterThan(0);
    expect(tax('US-OH', 20000)).toBe(0);
    expect(tax('US-OH', 600000)).toBeCloseTo(332 + (600000 - 26050) * 0.0275, 2);
  });

  it('phases out the Oregon federal subtraction and credit', () => {
    expect(tax('US-OR', 132000)).toBeGreaterThan(tax('US-OR', 124000));
    expect(tax('US-OR', 150000, 'head_of_household')).toBeGreaterThan(0);
  });

  it('takes Missouri federal deductions by income band', () => {
    for (const gross of [20000, 30000, 60000, 110000, 200000]) {
      expect(tax('US-MO', gross)).toBeGreaterThanOrEqual(0);
    }
    expect(tax('US-MO', 20000)).toBeLessThan(tax('US-MO', 30000));
  });

  it('adds the top-end surcharges', () => {
    expect(tax('US-CA', 1205900) - tax('US-CA', 1105900)).toBeCloseTo(100000 * 0.133, 0);
    expect(tax('US-ME', 1121000) - tax('US-ME', 1021000)).toBeCloseTo(100000 * 0.0915, 0);
    expect(tax('US-MA', 1200000) - tax('US-MA', 1100000)).toBeCloseTo(100000 * 0.09, 0);
    expect(tax('US-IL', 260000)).toBeCloseTo(260000 * 0.0495, 2);
  });

  it('slides Alabama and Wisconsin deductions', () => {
    expect(tax('US-AL', 30000, 'head_of_household')).toBeGreaterThan(0);
    expect(tax('US-WI', 30000, 'head_of_household')).toBeLessThan(tax('US-WI', 30000));
    expect(tax('US-UT', 15000)).toBe(0);
  });
});

describe('tax years', () => {
  it('maps a date to its calendar tax year, falling back to the current one', () => {
    expect(usTaxYearForDate(new Date('2026-06-01T00:00:00Z'))).toBe('2026');
    expect(usTaxYearForDate(new Date('2031-01-01T00:00:00Z'))).toBe(CURRENT_US_TAX_YEAR);
    expect(usTaxYearForDate()).toBe(CURRENT_US_TAX_YEAR);
  });

  it('defaults to the current tax year', () => {
    expect(calculateUsTakeHome({ gross: 1, state: 'US-TX' }).taxYear).toBe(CURRENT_US_TAX_YEAR);
  });
});
