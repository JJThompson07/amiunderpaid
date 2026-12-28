// The visitor-specific half of a US state page's Living costs section (openspec
// us-take-home-living): take-home, rent share and home value against pay at the visitor's own
// salary. Like the UK section, the salary only exists on the client, so these figures render
// inside <ClientOnly> and the path-only figures come from the engine's economics block. Signed
// out it assumes single with no 401(k), and nothing is kept in the browser; signed in and living
// in the US, the saved filing status and 401(k) apply.
import type { ComputedRef, Ref } from 'vue';
import type { UsEngineEconomics } from '~~/server/utils/engine/economics';
import {
  calculateUsTakeHome,
  type UsFilingStatus,
  type UsTakeHome
} from '~~/shared/utils/usTakeHomePay';

/** The signed-in user's saved US take-home settings. */
export type SavedUsTakeHomeSettings = {
  filingStatus: UsFilingStatus;
  retirement401kPct: number;
  /**
   * Living in the UK: their pension % carried across as a 401(k), filing single (us-job-comparisons),
   * so nothing says these are their saved US settings.
   */
  carried?: boolean;
  /** Where they live, when it isn't the page's state: their figures go alongside the page's. */
  home?: SavedUsHome | null;
};

/**
 * Their own state's typical rent and home value, from their saved reading: the shares are worked
 * out here at the salary in use, so "Try another figure" moves them with the page's.
 */
export type SavedUsHome = {
  name: string;
  /** `US-` state code, for their take-home there. */
  stateCode: string;
  rentAverage: number | null;
  homeValueAverage: number | null;
};

export type UseUsLivingCostsReturn = {
  /** True while the saved settings are in use. */
  usingSaved: ComputedRef<boolean>;
  /** Null without a salary. */
  userTakeHome: ComputedRef<UsTakeHome | null>;
  /** The state's typical rent ÷ the visitor's monthly take-home. */
  userRentShare: ComputedRef<number | null>;
  /** The state's typical home value ÷ the visitor's salary. */
  userHomeValueToEarnings: ComputedRef<number | null>;
  /** Where they live, when it isn't the page's state; null otherwise. */
  homeName: ComputedRef<string | null>;
  homeRentShare: ComputedRef<number | null>;
  homeHomeValueToEarnings: ComputedRef<number | null>;
};

const round = (value: number, places: number): number => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

export const useUsLivingCosts = (
  economics: Ref<UsEngineEconomics>,
  userSalary: Ref<number>,
  saved?: Ref<SavedUsTakeHomeSettings | null | undefined>
): UseUsLivingCostsReturn => {
  const usingSaved = computed(() => Boolean(saved?.value && !saved.value.carried));

  // the visitor's take-home in a state, at the salary in use and their settings
  const takeHomeIn = (state: string): UsTakeHome | null => {
    const gross = userSalary.value;
    if (!Number.isFinite(gross) || gross <= 0) {
      return null;
    }
    return calculateUsTakeHome({
      gross,
      state,
      filingStatus: saved?.value?.filingStatus ?? 'single',
      retirement401kPct: saved?.value?.retirement401kPct ?? 0
    });
  };

  const userTakeHome = computed<UsTakeHome | null>(() => takeHomeIn(economics.value.stateCode));

  const userRentShare = computed<number | null>(() => {
    const rent = economics.value.rent;
    const monthly = userTakeHome.value?.netMonthly;
    return rent && monthly && monthly > 0 ? round(rent.average / monthly, 3) : null;
  });

  const userHomeValueToEarnings = computed<number | null>(() => {
    const value = economics.value.homeValue;
    const salary = userSalary.value;
    return value && Number.isFinite(salary) && salary > 0 ? round(value.average / salary, 2) : null;
  });

  const home = computed(() => saved?.value?.home ?? null);
  const homeRentShare = computed<number | null>(() => {
    const rent = home.value?.rentAverage;
    const monthly = home.value ? takeHomeIn(home.value.stateCode)?.netMonthly : null;
    return rent && monthly && monthly > 0 ? round(rent / monthly, 3) : null;
  });
  const homeHomeValueToEarnings = computed<number | null>(() => {
    const value = home.value?.homeValueAverage;
    const salary = userSalary.value;
    return value && Number.isFinite(salary) && salary > 0 ? round(value / salary, 2) : null;
  });

  return {
    usingSaved,
    userTakeHome,
    userRentShare,
    userHomeValueToEarnings,
    homeName: computed(() => home.value?.name ?? null),
    homeRentShare,
    homeHomeValueToEarnings
  };
};
