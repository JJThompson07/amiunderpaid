// The visitor-specific half of the Living costs section (openspec amiunderpaid-seo-funnel, design
// D3): take-home, rent share and house-price-to-earnings at the visitor's own salary. The salary
// only exists on the client (`?compare`, which ISR ignores), so these figures are rendered inside
// <ClientOnly>; the path-only figures come straight from the engine's economics block.
import type { ComputedRef, Ref, WritableComputedRef } from 'vue';
import { calculateTakeHome, PENSION_METHODS } from '~~/shared/utils/takeHomePay';
import type {
  PensionMethod,
  StudentLoanPlan,
  TakeHome,
  TaxRegion
} from '~~/shared/utils/takeHomePay';
import type { UkEngineEconomics } from '~~/server/utils/engine/economics';

export const STUDENT_LOAN_STORAGE_KEY = 'living_costs_student_loan';
export const PENSION_PCT_STORAGE_KEY = 'living_costs_pension_pct';
export const PENSION_METHOD_STORAGE_KEY = 'living_costs_pension_method';
export const STUDENT_LOAN_OPTIONS = [
  'none',
  'plan1',
  'plan2',
  'plan4',
  'plan5',
  'postgraduate'
] as const;
export type StudentLoanOption = (typeof STUDENT_LOAN_OPTIONS)[number];

/** The signed-in user's saved take-home settings (openspec jobs-and-salary-pages). */
export type SavedTakeHomeSettings = {
  studentLoan: StudentLoanPlan | null;
  pensionPct: number | null;
  pensionMethod: PensionMethod | null;
  /** Where they live, when it isn't the page's region: their figures go alongside the page's. */
  home?: SavedHome | null;
};

export type SavedHome = {
  name: string;
  taxRegion: TaxRegion;
  rentAverage: number | null;
  housePriceAverage: number | null;
};

type Settings = {
  studentLoan: StudentLoanOption;
  pensionPct: number;
  pensionMethod: PensionMethod;
};

export type UseLivingCostsReturn = {
  taxRegion: ComputedRef<TaxRegion>;
  studentLoan: WritableComputedRef<StudentLoanOption>;
  /** Employee pension as a % of salary; anything set is clamped to 0–100. */
  pensionPct: WritableComputedRef<number>;
  pensionMethod: WritableComputedRef<PensionMethod>;
  /** True while the saved settings are in use: changes then last for the visit only. */
  usingSaved: ComputedRef<boolean>;
  /** Null without a salary. */
  userTakeHome: ComputedRef<TakeHome | null>;
  /** Area average monthly rent ÷ the visitor's monthly take-home. */
  userRentShare: ComputedRef<number | null>;
  /** Area average house price ÷ the visitor's salary. */
  userHousePriceToEarnings: ComputedRef<number | null>;
  /** Where they live, signed in, when it isn't the page's region; null otherwise. */
  homeName: ComputedRef<string | null>;
  /** Their own region's rent ÷ their take-home there. */
  homeRentShare: ComputedRef<number | null>;
  /** Their own region's house price ÷ their salary. */
  homeHousePriceToEarnings: ComputedRef<number | null>;
};

const isOption = (value: unknown): value is StudentLoanOption =>
  STUDENT_LOAN_OPTIONS.includes(value as StudentLoanOption);

const isPensionMethod = (value: unknown): value is PensionMethod =>
  PENSION_METHODS.includes(value as PensionMethod);

/** A pension percentage from 0 to 100; anything else (empty input, text, NaN) is 0. */
export const clampPensionPct = (value: unknown): number => {
  // Number(), not parseFloat: '5abc' is not a percentage (and matches loadPensionPct)
  const pct =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN;
  return Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : 0;
};

// Storage can be missing (SSR), blocked or throw (private mode): each choice then just starts at
// its default and isn't remembered
const load = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

const save = (key: string, value: string): void => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // not remembered; the figures are still right for this visit
  }
};

const loadStudentLoan = (): StudentLoanOption => {
  const stored = load(STUDENT_LOAN_STORAGE_KEY);
  return isOption(stored) ? stored : 'none';
};

const loadPensionPct = (): number => {
  const stored = Number(load(PENSION_PCT_STORAGE_KEY) ?? '');
  return Number.isFinite(stored) && stored >= 0 && stored <= 100 ? stored : 0;
};

const loadPensionMethod = (): PensionMethod => {
  const stored = load(PENSION_METHOD_STORAGE_KEY);
  return isPensionMethod(stored) ? stored : 'salary_sacrifice';
};

// UK-only section: fixed en-GB formatting, so the server and client render the same text
const GB = 'en-GB';

/** `2026-09` → `September 2026`. */
export const formatMonth = (month: string): string => {
  const [year, monthNumber] = month.split('-').map(Number);
  return year && monthNumber
    ? new Date(Date.UTC(year, monthNumber - 1, 1)).toLocaleDateString(GB, {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC'
      })
    : month;
};

/** Whole pounds: `£1,300`. */
export const formatGbp = (value: number): string => `£${Math.round(value).toLocaleString(GB)}`;

/** A share as a percentage to one decimal place: 0.3456 → `34.6%`. */
export const formatShare = (share: number): string =>
  `${(Math.round(share * 1000) / 10).toLocaleString(GB)}%`;

export type PayVsPrices = 'pay-ahead' | 'in-line' | 'prices-ahead' | 'no-comparison';

/** The role's pay change against CPIH, both % to one decimal place; equal figures are in line. */
export const comparePayToPrices = (
  payChangePct: number | null,
  pricesChangePct: number | null | undefined
): PayVsPrices => {
  if (payChangePct === null || pricesChangePct === null || pricesChangePct === undefined) {
    return 'no-comparison';
  }
  if (payChangePct === pricesChangePct) {
    return 'in-line';
  }
  return payChangePct > pricesChangePct ? 'pay-ahead' : 'prices-ahead';
};

const round = (value: number, places: number): number => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

export const useLivingCosts = (
  economics: Ref<UkEngineEconomics | null | undefined>,
  userSalary: Ref<number>,
  saved?: Ref<SavedTakeHomeSettings | null | undefined>
): UseLivingCostsReturn => {
  // a guest's choices, remembered in this browser
  const storedStudentLoan = ref<StudentLoanOption>(loadStudentLoan());
  watch(storedStudentLoan, (value) => save(STUDENT_LOAN_STORAGE_KEY, value));
  const storedPensionPct = ref(loadPensionPct());
  watch(storedPensionPct, (value) => save(PENSION_PCT_STORAGE_KEY, String(value)));
  const storedPensionMethod = ref<PensionMethod>(loadPensionMethod());
  watch(storedPensionMethod, (value) => save(PENSION_METHOD_STORAGE_KEY, value));

  // Signed in, the saved settings take over for the visit (a change on the page lasts the visit
  // too): the guest's remembered choices are neither used nor overwritten
  const visit = ref<Settings | null>(null);
  if (saved) {
    watch(
      saved,
      (value) => {
        visit.value = value
          ? {
              studentLoan: value.studentLoan ?? 'none',
              pensionPct: clampPensionPct(value.pensionPct ?? 0),
              pensionMethod: value.pensionMethod ?? 'salary_sacrifice'
            }
          : null;
      },
      { immediate: true }
    );
  }
  const usingSaved = computed(() => visit.value !== null);

  const setting = <K extends keyof Settings>(
    key: K,
    stored: Ref<Settings[K]>,
    clean: (value: Settings[K]) => Settings[K] = (value) => value
  ): WritableComputedRef<Settings[K]> =>
    computed<Settings[K]>({
      get: () => (visit.value ? visit.value[key] : stored.value),
      set: (value) => {
        if (visit.value) {
          visit.value = { ...visit.value, [key]: clean(value) };
        } else {
          stored.value = clean(value);
        }
      }
    });
  const studentLoan = setting('studentLoan', storedStudentLoan);
  const pensionPct = setting('pensionPct', storedPensionPct, (value) => clampPensionPct(value));
  const pensionMethod = setting('pensionMethod', storedPensionMethod);

  const taxRegion = computed<TaxRegion>(() => economics.value?.taxRegion ?? 'rUK');

  const takeHomeIn = (region: TaxRegion): TakeHome | null => {
    const gross = userSalary.value;
    if (!Number.isFinite(gross) || gross <= 0) {
      return null;
    }
    const plans: StudentLoanPlan[] = studentLoan.value === 'none' ? [] : [studentLoan.value];
    return calculateTakeHome({
      gross,
      taxRegion: region,
      studentLoans: plans,
      pensionPct: pensionPct.value,
      pensionMethod: pensionMethod.value
    });
  };
  const userTakeHome = computed<TakeHome | null>(() => takeHomeIn(taxRegion.value));

  const userRentShare = computed<number | null>(() => {
    const rent = economics.value?.rent;
    const monthly = userTakeHome.value?.netMonthly;
    return rent && monthly && monthly > 0 ? round(rent.average / monthly, 3) : null;
  });

  const userHousePriceToEarnings = computed<number | null>(() => {
    const price = economics.value?.housePrice;
    const salary = userSalary.value;
    return price && Number.isFinite(salary) && salary > 0 ? round(price.average / salary, 2) : null;
  });

  const home = computed(() => saved?.value?.home ?? null);
  const homeRentShare = computed<number | null>(() => {
    const rent = home.value?.rentAverage;
    const monthly = home.value ? takeHomeIn(home.value.taxRegion)?.netMonthly : null;
    return rent && monthly && monthly > 0 ? round(rent / monthly, 3) : null;
  });
  const homeHousePriceToEarnings = computed<number | null>(() => {
    const price = home.value?.housePriceAverage;
    const salary = userSalary.value;
    return price && Number.isFinite(salary) && salary > 0 ? round(price / salary, 2) : null;
  });

  return {
    homeName: computed(() => home.value?.name ?? null),
    homeRentShare,
    homeHousePriceToEarnings,
    taxRegion,
    studentLoan,
    pensionPct,
    pensionMethod,
    usingSaved,
    userTakeHome,
    userRentShare,
    userHousePriceToEarnings
  };
};
