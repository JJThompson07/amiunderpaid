import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, effectScope, nextTick, ref, watch } from 'vue';
import type { EffectScope, Ref } from 'vue';
import { calculateTakeHome } from '~~/shared/utils/takeHomePay';
import type { EngineEconomics } from '~~/server/utils/engine/economics';

import {
  comparePayToPrices,
  formatGbp,
  formatMonth,
  formatShare,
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

const economicsFor = (overrides: Partial<EngineEconomics> = {}): EngineEconomics => ({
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
  economics: Ref<EngineEconomics | null>,
  salary: Ref<number>
): ReturnType<typeof useLivingCosts> => {
  const scope = effectScope();
  scopes.push(scope);
  return scope.run(() => useLivingCosts(economics, salary))!;
};

describe('useLivingCosts', () => {
  beforeEach(() => {
    store.clear();
    vi.clearAllMocks();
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
    const economics = ref<EngineEconomics | null>(economicsFor({ rent: null, housePrice: null }));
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
