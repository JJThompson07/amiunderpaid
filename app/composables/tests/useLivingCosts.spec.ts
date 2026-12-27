import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, effectScope, nextTick, ref, watch } from 'vue';
import type { EffectScope, Ref } from 'vue';
import { calculateTakeHome } from '~~/shared/utils/takeHomePay';
import type { UkEngineEconomics } from '~~/server/utils/engine/economics';

import {
  clampPensionPct,
  comparePayToPrices,
  formatGbp,
  formatMonth,
  formatShare,
  PENSION_METHOD_STORAGE_KEY,
  PENSION_PCT_STORAGE_KEY,
  type SavedTakeHomeSettings,
  STUDENT_LOAN_STORAGE_KEY,
  useLivingCosts
} from '../useLivingCosts';

vi.stubGlobal('ref', ref);
vi.stubGlobal('computed', computed);
vi.stubGlobal('watch', watch);

const store = new Map<string, string>();
const storage = {
  getItem: vi.fn((key: string) => store.get(key) ?? null),
  setItem: vi.fn((key: string, value: string) => {
    store.set(key, value);
  })
};
vi.stubGlobal('window', { localStorage: storage });

const economicsFor = (overrides: Partial<UkEngineEconomics> = {}): UkEngineEconomics => ({
  country: 'UK',
  regionGss: 'E12000002',
  regionName: 'North West',
  taxRegion: 'rUK',
  cpih: { month: '2026-10', annualChangePct: 3.4 },
  rent: { month: '2026-10', average: 1300, gss: 'E08000003', name: 'Manchester', level: 'lad' },
  housePrice: {
    month: '2026-09',
    average: 260000,
    gss: 'E08000003',
    name: 'Manchester',
    level: 'lad'
  },
  atRoleMedian: null,
  payChangeYoY: null,
  payYear: 2026,
  ...overrides
});

// each instance runs in its own effect scope, stopped after each test like a real unmount (§8)
let scopes: EffectScope[] = [];
const mount = (
  economics: Ref<UkEngineEconomics | null>,
  salary: Ref<number>,
  saved?: Ref<SavedTakeHomeSettings | null>
): ReturnType<typeof useLivingCosts> => {
  const scope = effectScope();
  scopes.push(scope);
  return scope.run(() => useLivingCosts(economics, salary, saved))!;
};

describe('useLivingCosts', () => {
  beforeEach(() => {
    store.clear();
    vi.clearAllMocks();
    // a test that makes storage throw on every call must not leak into the next
    storage.getItem.mockImplementation((key: string) => store.get(key) ?? null);
    storage.setItem.mockImplementation((key: string, value: string) => {
      store.set(key, value);
    });
  });

  afterEach(() => {
    scopes.forEach((scope) => scope.stop());
    scopes = [];
  });

  it("computes the visitor's take-home, rent share and house-price ratio", () => {
    const costs = mount(ref(economicsFor()), ref(52000));
    const expected = calculateTakeHome({ gross: 52000, taxRegion: 'rUK' });

    expect(costs.userTakeHome.value).toEqual(expected);
    expect(costs.userRentShare.value).toBe(Math.round((1300 / expected.netMonthly) * 1000) / 1000);
    expect(costs.userHousePriceToEarnings.value).toBe(5);
  });

  it('has no visitor figures for a non-finite salary (?compare=Infinity)', () => {
    const costs = mount(ref(economicsFor()), ref(Number.POSITIVE_INFINITY));
    expect(costs.userTakeHome.value).toBeNull();
    expect(costs.userHousePriceToEarnings.value).toBeNull();
  });

  it('has no visitor figures without a salary', () => {
    const costs = mount(ref(economicsFor()), ref(0));
    expect(costs.userTakeHome.value).toBeNull();
    expect(costs.userRentShare.value).toBeNull();
    expect(costs.userHousePriceToEarnings.value).toBeNull();
  });

  it('has no ratios without area data, and defaults to rUK bands without economics', () => {
    const economics = ref<UkEngineEconomics | null>(economicsFor({ rent: null, housePrice: null }));
    const costs = mount(economics, ref(52000));
    expect(costs.userRentShare.value).toBeNull();
    expect(costs.userHousePriceToEarnings.value).toBeNull();

    economics.value = null;
    expect(costs.taxRegion.value).toBe('rUK');
    expect(costs.userTakeHome.value?.taxRegion).toBe('rUK');
  });

  it('uses Scottish bands for a Scottish location (£52,000 in Edinburgh)', () => {
    const costs = mount(ref(economicsFor({ taxRegion: 'scotland' })), ref(52000));
    expect(costs.taxRegion.value).toBe('scotland');
    expect(costs.userTakeHome.value).toEqual(
      calculateTakeHome({ gross: 52000, taxRegion: 'scotland' })
    );
    expect(costs.userTakeHome.value!.net).toBeLessThan(
      calculateTakeHome({ gross: 52000, taxRegion: 'rUK' }).net
    );
  });

  it('applies the chosen student loan plan and remembers it', async () => {
    const costs = mount(ref(economicsFor()), ref(52000));
    costs.studentLoan.value = 'plan2';
    await nextTick();

    expect(costs.userTakeHome.value).toEqual(
      calculateTakeHome({ gross: 52000, taxRegion: 'rUK', studentLoans: ['plan2'] })
    );
    expect(store.get(STUDENT_LOAN_STORAGE_KEY)).toBe('plan2');

    // a later page starts from the remembered plan
    const next = mount(ref(economicsFor()), ref(52000));
    expect(next.studentLoan.value).toBe('plan2');
  });

  it('ignores an unknown stored value', () => {
    store.set(STUDENT_LOAN_STORAGE_KEY, 'plan9');
    expect(mount(ref(economicsFor()), ref(52000)).studentLoan.value).toBe('none');
  });

  it('still works when storage throws', async () => {
    storage.getItem.mockImplementationOnce(() => {
      throw new Error('SecurityError');
    });
    storage.setItem.mockImplementationOnce(() => {
      throw new Error('QuotaExceededError');
    });
    const costs = mount(ref(economicsFor()), ref(52000));
    expect(costs.studentLoan.value).toBe('none');

    costs.studentLoan.value = 'plan1';
    await nextTick();
    expect(costs.userTakeHome.value?.studentLoan).toBeGreaterThan(0);
  });

  describe('pension', () => {
    it('starts at no pension and salary sacrifice', () => {
      const costs = mount(ref(economicsFor()), ref(65000));
      expect(costs.pensionPct.value).toBe(0);
      expect(costs.pensionMethod.value).toBe('salary_sacrifice');
      expect(costs.userTakeHome.value?.pension).toBe(0);
    });

    it("applies the pension to the visitor's take-home and rent share, and remembers it", async () => {
      const costs = mount(ref(economicsFor()), ref(65000));
      costs.studentLoan.value = 'plan1';
      costs.pensionPct.value = 5;
      await nextTick();

      // the payslip in the spec: £65k, Plan 1, 5% salary sacrifice = £3,603 a month
      expect(Math.round(costs.userTakeHome.value!.netMonthly)).toBe(3603);
      expect(costs.userRentShare.value).toBe(
        Math.round((1300 / costs.userTakeHome.value!.netMonthly) * 1000) / 1000
      );
      expect(store.get(PENSION_PCT_STORAGE_KEY)).toBe('5');

      costs.pensionMethod.value = 'relief_at_source';
      await nextTick();
      expect(costs.userTakeHome.value?.pensionReliefClaimable).toBe(650);
      expect(store.get(PENSION_METHOD_STORAGE_KEY)).toBe('relief_at_source');

      const next = mount(ref(economicsFor()), ref(65000));
      expect(next.pensionPct.value).toBe(5);
      expect(next.pensionMethod.value).toBe('relief_at_source');
    });

    it.each([
      [150, 100],
      [-2, 0],
      ['', 0],
      ['abc', 0],
      ['7.5', 7.5]
    ])('clamps %j to %s when set', (input, expected) => {
      const costs = mount(ref(economicsFor()), ref(65000));
      costs.pensionPct.value = input as number;
      expect(costs.pensionPct.value).toBe(expected);
    });

    it.each(['150', '-1', 'abc'])('ignores a stored percentage of %j', (stored) => {
      store.set(PENSION_PCT_STORAGE_KEY, stored);
      expect(mount(ref(economicsFor()), ref(65000)).pensionPct.value).toBe(0);
    });

    it('ignores an unknown stored method', () => {
      store.set(PENSION_METHOD_STORAGE_KEY, 'cash');
      expect(mount(ref(economicsFor()), ref(65000)).pensionMethod.value).toBe('salary_sacrifice');
    });

    it('still works when storage throws', async () => {
      storage.getItem.mockImplementation(() => {
        throw new Error('SecurityError');
      });
      storage.setItem.mockImplementation(() => {
        throw new Error('QuotaExceededError');
      });
      const costs = mount(ref(economicsFor()), ref(65000));
      expect(costs.pensionPct.value).toBe(0);
      costs.pensionPct.value = 5;
      costs.pensionMethod.value = 'net_pay';
      await nextTick();
      expect(costs.userTakeHome.value?.pension).toBe(3250);
    });

    it('clampPensionPct accepts numbers and numeric text only', () => {
      expect(clampPensionPct(5)).toBe(5);
      expect(clampPensionPct('12')).toBe(12);
      expect(clampPensionPct(Number.NaN)).toBe(0);
      expect(clampPensionPct(undefined)).toBe(0);
      expect(clampPensionPct('5abc')).toBe(0);
      expect(clampPensionPct('  ')).toBe(0);
    });
  });

  describe('saved settings (signed in)', () => {
    it('use the saved settings over the remembered ones, without overwriting them', async () => {
      store.set(STUDENT_LOAN_STORAGE_KEY, 'plan1');
      store.set(PENSION_PCT_STORAGE_KEY, '3');
      const saved = ref<SavedTakeHomeSettings | null>({
        studentLoan: 'plan2',
        pensionPct: 5,
        pensionMethod: 'relief_at_source'
      });
      const costs = mount(ref(economicsFor()), ref(52000), saved);

      expect(costs.usingSaved.value).toBe(true);
      expect(costs.studentLoan.value).toBe('plan2');
      expect(costs.pensionPct.value).toBe(5);
      expect(costs.pensionMethod.value).toBe('relief_at_source');
      expect(costs.userTakeHome.value).toEqual(
        calculateTakeHome({
          gross: 52000,
          taxRegion: 'rUK',
          studentLoans: ['plan2'],
          pensionPct: 5,
          pensionMethod: 'relief_at_source'
        })
      );

      // a change on the page lasts the visit only
      costs.studentLoan.value = 'none';
      costs.pensionPct.value = 150;
      await nextTick();
      expect(costs.studentLoan.value).toBe('none');
      expect(costs.pensionPct.value).toBe(100);
      expect(store.get(STUDENT_LOAN_STORAGE_KEY)).toBe('plan1');
      expect(store.get(PENSION_PCT_STORAGE_KEY)).toBe('3');
      expect(storage.setItem).not.toHaveBeenCalled();
    });

    it("work out their own region's figures beside the page's", () => {
      const saved = ref<SavedTakeHomeSettings | null>({
        studentLoan: null,
        pensionPct: null,
        pensionMethod: null,
        home: {
          name: 'Scotland',
          taxRegion: 'scotland',
          rentAverage: 1000,
          housePriceAverage: 208000
        }
      });
      const costs = mount(ref(economicsFor()), ref(52000), saved);
      const scottish = calculateTakeHome({ gross: 52000, taxRegion: 'scotland', studentLoans: [] });
      expect(costs.homeName.value).toBe('Scotland');
      expect(costs.homeRentShare.value).toBe(
        Math.round((1000 / scottish.netMonthly) * 1000) / 1000
      );
      expect(costs.homeHousePriceToEarnings.value).toBe(4);
    });

    it('have no home figures without a salary, a home or its prices', () => {
      const saved = ref<SavedTakeHomeSettings | null>({
        studentLoan: null,
        pensionPct: null,
        pensionMethod: null,
        home: { name: 'Wales', taxRegion: 'rUK', rentAverage: null, housePriceAverage: null }
      });
      const costs = mount(ref(economicsFor()), ref(52000), saved);
      expect(costs.homeRentShare.value).toBeNull();
      expect(costs.homeHousePriceToEarnings.value).toBeNull();
      const noSalary = mount(ref(economicsFor()), ref(0), saved);
      expect(noSalary.homeRentShare.value).toBeNull();
      const guest = mount(ref(economicsFor()), ref(52000));
      expect(guest.homeName.value).toBeNull();
      expect(guest.homeRentShare.value).toBeNull();
    });

    it('fill gaps with no loan, no pension and salary sacrifice', () => {
      const saved = ref<SavedTakeHomeSettings | null>({
        studentLoan: null,
        pensionPct: null,
        pensionMethod: null
      });
      const costs = mount(ref(economicsFor()), ref(52000), saved);
      expect(costs.studentLoan.value).toBe('none');
      expect(costs.pensionPct.value).toBe(0);
      expect(costs.pensionMethod.value).toBe('salary_sacrifice');
    });

    it('go back to the remembered choices when signed out', async () => {
      store.set(STUDENT_LOAN_STORAGE_KEY, 'plan1');
      const saved = ref<SavedTakeHomeSettings | null>(null);
      const costs = mount(ref(economicsFor()), ref(52000), saved);
      expect(costs.usingSaved.value).toBe(false);
      saved.value = { studentLoan: 'plan4', pensionPct: 0, pensionMethod: null };
      await nextTick();
      expect(costs.studentLoan.value).toBe('plan4');
      saved.value = null;
      await nextTick();
      expect(costs.studentLoan.value).toBe('plan1');
    });
  });

  describe('formatting', () => {
    it('formats months, pounds and shares the same on server and client', () => {
      expect(formatMonth('2026-09')).toBe('September 2026');
      expect(formatMonth('bad')).toBe('bad');
      expect(formatGbp(260000.4)).toBe('£260,000');
      expect(formatShare(0.3456)).toBe('34.6%');
      expect(formatShare(0.3)).toBe('30%');
    });
  });

  describe('comparePayToPrices', () => {
    it('says which grew faster, and calls equal figures in line', () => {
      expect(comparePayToPrices(4.2, 3.4)).toBe('pay-ahead');
      expect(comparePayToPrices(2.1, 3.4)).toBe('prices-ahead');
      expect(comparePayToPrices(3.4, 3.4)).toBe('in-line');
    });

    it('makes no comparison when either figure is missing', () => {
      expect(comparePayToPrices(null, 3.4)).toBe('no-comparison');
      expect(comparePayToPrices(4.2, null)).toBe('no-comparison');
      expect(comparePayToPrices(4.2, undefined)).toBe('no-comparison');
    });
  });
});
