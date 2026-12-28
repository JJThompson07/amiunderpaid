import { computed, ref } from 'vue';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { UsEngineEconomics } from '~~/server/utils/engine/economics';
import { calculateUsTakeHome } from '~~/shared/utils/usTakeHomePay';
import type {
  SavedUsTakeHomeSettings,
  useUsLivingCosts as UseUsLivingCosts
} from '../useUsLivingCosts';

let useUsLivingCosts: typeof UseUsLivingCosts;
beforeAll(async () => {
  vi.stubGlobal('computed', computed);
  ({ useUsLivingCosts } = await import('../useUsLivingCosts'));
});

const economics = (overrides: Partial<UsEngineEconomics> = {}): UsEngineEconomics => ({
  country: 'USA',
  stateCode: 'US-CA',
  stateName: 'California',
  taxYear: '2026',
  hasLocalIncomeTax: false,
  taxes401k: false,
  cpi: null,
  rent: { year: 2025, average: 2160, stateName: 'California' },
  homeValue: { year: 2025, average: 770700, stateName: 'California' },
  atRoleMedian: null,
  payChangeYoY: null,
  payYear: null,
  ...overrides
});

describe('useUsLivingCosts (openspec us-take-home-living)', () => {
  it('assumes single with no 401(k) for a signed-out visitor', () => {
    const living = useUsLivingCosts(ref(economics()), ref(142000));
    const expected = calculateUsTakeHome({ gross: 142000, state: 'US-CA' });
    expect(living.usingSaved.value).toBe(false);
    expect(living.userTakeHome.value?.netMonthly).toBe(expected.netMonthly);
    expect(living.userRentShare.value).toBe(Math.round((2160 / expected.netMonthly) * 1000) / 1000);
    expect(living.userHomeValueToEarnings.value).toBe(Math.round((770700 / 142000) * 100) / 100);
  });

  it("uses a signed-in US resident's filing status and 401(k)", () => {
    const saved = ref<SavedUsTakeHomeSettings | null>({
      filingStatus: 'head_of_household',
      retirement401kPct: 5
    });
    const living = useUsLivingCosts(ref(economics()), ref(142000), saved);
    expect(living.usingSaved.value).toBe(true);
    expect(living.userTakeHome.value?.netMonthly).toBe(
      calculateUsTakeHome({
        gross: 142000,
        state: 'US-CA',
        filingStatus: 'head_of_household',
        retirement401kPct: 5
      }).netMonthly
    );
    saved.value = null;
    expect(living.usingSaved.value).toBe(false);
  });

  it("carries a UK resident's pension across as a 401(k), not called saved (us-job-comparisons)", () => {
    const saved = ref<SavedUsTakeHomeSettings | null>({
      filingStatus: 'single',
      retirement401kPct: 5,
      carried: true
    });
    const living = useUsLivingCosts(ref(economics()), ref(120650), saved);
    expect(living.usingSaved.value).toBe(false);
    expect(living.userTakeHome.value?.netMonthly).toBe(
      calculateUsTakeHome({ gross: 120650, state: 'US-CA', retirement401kPct: 5 }).netMonthly
    );
  });

  it("works out their own state's figures on another state's page at the salary in use", () => {
    const home = {
      name: 'California',
      stateCode: 'US-CA',
      rentAverage: 2160,
      homeValueAverage: 795000
    };
    const saved = ref<SavedUsTakeHomeSettings | null>({
      filingStatus: 'single',
      retirement401kPct: 5,
      home
    });
    const salary = ref(142000);
    const living = useUsLivingCosts(ref(economics({ stateCode: 'US-NY' })), salary, saved);
    const shareAt = (gross: number): number => {
      const monthly = calculateUsTakeHome({ gross, state: 'US-CA', retirement401kPct: 5 });
      return Math.round((2160 / monthly.netMonthly) * 1000) / 1000;
    };
    expect(living.homeName.value).toBe('California');
    expect(living.homeRentShare.value).toBe(shareAt(142000));
    expect(living.homeHomeValueToEarnings.value).toBe(5.6);
    // "Try another figure" moves their own state's figures too
    salary.value = 200000;
    expect(living.homeRentShare.value).toBe(shareAt(200000));
    expect(living.homeHomeValueToEarnings.value).toBe(3.98);
    salary.value = 0;
    expect(living.homeRentShare.value).toBeNull();
    expect(living.homeHomeValueToEarnings.value).toBeNull();
    saved.value = {
      filingStatus: 'single',
      retirement401kPct: 5,
      home: { ...home, rentAverage: null, homeValueAverage: null }
    };
    salary.value = 142000;
    expect(living.homeRentShare.value).toBeNull();
    expect(living.homeHomeValueToEarnings.value).toBeNull();
    saved.value = { filingStatus: 'single', retirement401kPct: 5, home: null };
    expect(living.homeName.value).toBeNull();
    expect(living.homeRentShare.value).toBeNull();
    expect(living.homeHomeValueToEarnings.value).toBeNull();
  });

  it('has no figures without a salary, a rent or a home value', () => {
    const salary = ref(0);
    const block = ref(economics({ rent: null, homeValue: null }));
    const living = useUsLivingCosts(block, salary);
    expect(living.userTakeHome.value).toBeNull();
    expect(living.userRentShare.value).toBeNull();
    expect(living.userHomeValueToEarnings.value).toBeNull();
    salary.value = Number.NaN;
    expect(living.userTakeHome.value).toBeNull();
    salary.value = 90000;
    expect(living.userRentShare.value).toBeNull();
    expect(living.userHomeValueToEarnings.value).toBeNull();
  });
});
