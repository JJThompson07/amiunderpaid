// The visitor-specific half of the Living costs section (openspec amiunderpaid-seo-funnel, design
// D3): take-home, rent share and house-price-to-earnings at the visitor's own salary. The salary
// only exists on the client (`?compare`, which ISR ignores), so these figures are rendered inside
// <ClientOnly>; the path-only figures come straight from the engine's economics block.
import type { ComputedRef, Ref } from 'vue';
import { calculateTakeHome } from '~~/shared/utils/takeHomePay';
import type { StudentLoanPlan, TakeHome, TaxRegion } from '~~/shared/utils/takeHomePay';
import type { EngineEconomics } from '~~/server/utils/engine/economics';

export const STUDENT_LOAN_STORAGE_KEY = 'living_costs_student_loan';
export const STUDENT_LOAN_OPTIONS = [
  'none',
  'plan1',
  'plan2',
  'plan4',
  'plan5',
  'postgraduate'
] as const;
export type StudentLoanOption = (typeof STUDENT_LOAN_OPTIONS)[number];

export type UseLivingCostsReturn = {
  taxRegion: ComputedRef<TaxRegion>;
  studentLoan: Ref<StudentLoanOption>;
  /** Null without a salary. */
  userTakeHome: ComputedRef<TakeHome | null>;
  /** Area average monthly rent ÷ the visitor's monthly take-home. */
  userRentShare: ComputedRef<number | null>;
  /** Area average house price ÷ the visitor's salary. */
  userHousePriceToEarnings: ComputedRef<number | null>;
};

const isOption = (value: unknown): value is StudentLoanOption =>
  STUDENT_LOAN_OPTIONS.includes(value as StudentLoanOption);

// Storage can be missing (SSR), blocked or throw (private mode): the selector then just starts at
// "none" and isn't remembered
const loadStudentLoan = (): StudentLoanOption => {
  try {
    const stored = window.localStorage.getItem(STUDENT_LOAN_STORAGE_KEY);
    return isOption(stored) ? stored : 'none';
  } catch {
    return 'none';
  }
};

const saveStudentLoan = (value: StudentLoanOption): void => {
  try {
    window.localStorage.setItem(STUDENT_LOAN_STORAGE_KEY, value);
  } catch {
    // not remembered; the figures are still right for this visit
  }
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
  economics: Ref<EngineEconomics | null | undefined>,
  userSalary: Ref<number>
): UseLivingCostsReturn => {
  const studentLoan = ref<StudentLoanOption>(loadStudentLoan());
  watch(studentLoan, saveStudentLoan);

  const taxRegion = computed<TaxRegion>(() => economics.value?.taxRegion ?? 'rUK');

  const userTakeHome = computed<TakeHome | null>(() => {
    const gross = userSalary.value;
    if (!Number.isFinite(gross) || gross <= 0) {
      return null;
    }
    const plans: StudentLoanPlan[] = studentLoan.value === 'none' ? [] : [studentLoan.value];
    return calculateTakeHome({ gross, taxRegion: taxRegion.value, studentLoans: plans });
  });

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

  return { taxRegion, studentLoan, userTakeHome, userRentShare, userHousePriceToEarnings };
};
