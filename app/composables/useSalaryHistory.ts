// Salary history and the "Update your salary" nudge (openspec dashboard-history): the signed-in
// user's dated salary entries and nudge dismissal, from `/api/account/salary-history`. Held per
// user in useState so another sign-in in the same tab never sees someone else's salaries.
// Reactive user state comes from useCurrentUser() (CODE_STANDARDS §3).
import type { ComputedRef, Ref } from 'vue';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import type {
  SalaryHistoryEntryView,
  SalaryHistoryResponse,
  SalaryHistoryWriteResponse,
  SalaryNudgeDismissal,
  SalaryNudgeDismissResponse
} from '~~/shared/utils/salaryHistory';
import type { ConsumerAccountProfile, ConsumerCurrency } from '~~/shared/utils/consumerAccount';
import { cvErrorKey } from '~/helpers/cvErrorMessage';
import { freshIdToken } from '~/helpers/idToken';

type SalaryHistoryState = { uid: string; data: SalaryHistoryResponse } | null;

export type SalaryHistoryApi = {
  /** Newest first; empty until loaded, and for anyone but the user it was loaded for. */
  entries: ComputedRef<SalaryHistoryEntryView[]>;
  /** The currency every entry's `homeAmount` is in (openspec us-accounts-profile). */
  homeCurrency: ComputedRef<ConsumerCurrency>;
  dismissal: ComputedRef<SalaryNudgeDismissal | null>;
  loaded: ComputedRef<boolean>;
  loading: Ref<boolean>;
  loadHistory: (force?: boolean) => Promise<SalaryHistoryResponse>;
  /**
   * The nudge's "Save": a new figure, or the same one (recorded as unchanged), in the pay
   * currency. Paid in another currency than the home one, `confirmHomeSalary` is the gross the
   * user confirmed in the home currency (openspec us-accounts-profile).
   */
  saveSalary: (salary: number, confirmHomeSalary?: number) => Promise<SalaryHistoryWriteResponse>;
  /** The nudge's "It hasn't changed". */
  confirmUnchanged: () => Promise<SalaryHistoryWriteResponse>;
  /**
   * An earlier salary for "Your pay vs prices" (openspec money-and-place): `month` is `YYYY-MM`,
   * before the newest entry. It never changes the saved salary or a dismissal.
   */
  addPreviousSalary: (salary: number, month: string) => Promise<SalaryHistoryWriteResponse>;
  dismissNudge: () => Promise<SalaryNudgeDismissal | null>;
  clearSalaryHistory: () => void;
  errorMessage: (error: unknown) => string;
};

export const useSalaryHistory = (): SalaryHistoryApi => {
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  const { t } = useI18n();
  const state = useState<SalaryHistoryState>('consumer-salary-history', () => null);
  // the account composable's profile, by its key: a saved salary shows everywhere at once
  const profile = useState<ConsumerAccountProfile | null>('consumerProfile', () => null);
  const { clearPay } = useConsumerPay();
  const { clearMoneyAndPlace } = useMoneyAndPlace();
  // and "Where your job goes furthest" (openspec regions-ranking), which reads the same fields
  const { clearRegionsRanking } = useRegionsRanking();
  const { clearOtherRoles } = useOtherRoles();
  // and Define Your Path (openspec define-your-path), which compares with the same pay
  const { clearCareerPaths } = useCareerPaths();
  const loading = ref(false);

  const loaded = computed(() => !!state.value && state.value.uid === user.value?.uid);
  const entries = computed(() => (loaded.value ? (state.value?.data.entries ?? []) : []));
  const homeCurrency = computed<ConsumerCurrency>(() =>
    loaded.value ? (state.value?.data.homeCurrency ?? 'GBP') : 'GBP'
  );
  const dismissal = computed(() => (loaded.value ? (state.value?.data.dismissal ?? null) : null));

  const call = async (
    method: 'GET' | 'POST',
    path: string,
    body?: Record<string, unknown>
  ): Promise<{ uid: string; result: unknown }> => {
    await auth?.authStateReady();
    if (!user.value) {
      throw Object.assign(new Error('signed out'), { statusCode: 401 });
    }
    const uid = user.value.uid;
    const idToken = await freshIdToken(user.value);
    const url: string = path;
    // an unknown result: comparing Nitro's typed routes with the response type overflows
    const result: unknown = await $fetch(url, {
      method,
      headers: { Authorization: `Bearer ${idToken}` },
      ...(body ? { body } : {})
    });
    return { uid, result };
  };

  const loadHistory = async (force = false): Promise<SalaryHistoryResponse> => {
    if (loaded.value && !force && state.value) {
      return state.value.data;
    }
    loading.value = true;
    try {
      const { uid, result } = await call('GET', '/api/account/salary-history');
      const data = result as SalaryHistoryResponse;
      state.value = { uid, data };
      return data;
    } finally {
      loading.value = false;
    }
  };

  const write = async (body: Record<string, unknown>): Promise<SalaryHistoryWriteResponse> => {
    const { uid, result } = await call('POST', '/api/account/salary-history', body);
    const data = result as SalaryHistoryWriteResponse;
    state.value = {
      uid,
      data: { entries: data.entries, homeCurrency: data.homeCurrency, dismissal: data.dismissal }
    };
    profile.value = data.profile;
    // the salary may have changed: the pay card asks again, and "How far your pay goes" too
    // (an earlier salary changes only pay vs prices, but it's read again all the same)
    clearPay();
    clearMoneyAndPlace();
    clearRegionsRanking();
    clearOtherRoles();
    clearCareerPaths();
    return data;
  };

  const saveSalary = (
    salary: number,
    confirmHomeSalary?: number
  ): Promise<SalaryHistoryWriteResponse> =>
    write({
      action: 'save',
      salary,
      ...(confirmHomeSalary === undefined ? {} : { confirmHomeSalary })
    });
  const confirmUnchanged = (): Promise<SalaryHistoryWriteResponse> =>
    write({ action: 'unchanged' });
  const addPreviousSalary = (salary: number, month: string): Promise<SalaryHistoryWriteResponse> =>
    write({ action: 'previous', salary, month });

  const dismissNudge = async (): Promise<SalaryNudgeDismissal | null> => {
    const { uid, result } = await call('POST', '/api/account/salary-nudge/dismiss');
    const { dismissal: stored } = result as SalaryNudgeDismissResponse;
    if (state.value?.uid === uid) {
      state.value = { uid, data: { ...state.value.data, dismissal: stored } };
    } else {
      // nothing loaded for this user yet: read it all rather than guess the entries
      await loadHistory(true);
    }
    return stored;
  };

  const clearSalaryHistory = (): void => {
    state.value = null;
  };

  const errorMessage = (error: unknown): string => t(cvErrorKey(error));

  return {
    entries,
    homeCurrency,
    dismissal,
    loaded,
    loading,
    loadHistory,
    saveSalary,
    confirmUnchanged,
    addPreviousSalary,
    dismissNudge,
    clearSalaryHistory,
    errorMessage
  };
};
