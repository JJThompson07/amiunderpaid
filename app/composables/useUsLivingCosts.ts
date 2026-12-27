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
  /** Where they live, when it isn't the page's state: their figures go alongside the page's. */
  home?: SavedUsHome | null;
};

/**
 * Their own state's rent share and home value ÷ salary, as their saved reading works them out
 * (their take-home there, with their settings).
 */
export type SavedUsHome = {
  name: string;
  rentShare: number | null;
  homeValueToEarnings: number | null;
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
  const usingSaved = computed(() => Boolean(saved?.value));

  const userTakeHome = computed<UsTakeHome | null>(() => {
    const gross = userSalary.value;
    if (!Number.isFinite(gross) || gross <= 0) {
      return null;
    }
    return calculateUsTakeHome({
      gross,
      state: economics.value.stateCode,
      filingStatus: saved?.value?.filingStatus ?? 'single',
      retirement401kPct: saved?.value?.retirement401kPct ?? 0
    });
  });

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

  return {
    usingSaved,
    userTakeHome,
    userRentShare,
    userHomeValueToEarnings,
    homeName: computed(() => home.value?.name ?? null),
    homeRentShare: computed(() => home.value?.rentShare ?? null),
    homeHomeValueToEarnings: computed(() => home.value?.homeValueToEarnings ?? null)
  };
};
