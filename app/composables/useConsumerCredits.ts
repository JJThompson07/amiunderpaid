// Credits (openspec credits, design §6): the signed-in user's balance, gauge and history from
// `/api/account/credits`, shared by the header pill, the dashboard, the credits page and the
// delete modal. Held per user in useState so another sign-in in the same tab never sees someone
// else's balance. Reactive user state comes from useCurrentUser() (CODE_STANDARDS §3).
import type { ComputedRef, Ref } from 'vue';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import { creditCostFor, DEFAULT_TOOL_COSTS } from '~~/shared/utils/credits';
import type {
  ConsumerCreditsResponse,
  CreditBundleId,
  CreditGauge,
  CreditHistoryEntry,
  CreditToolId,
  ToolCreditCostMap
} from '~~/shared/utils/credits';
import type { AiDepth } from '~~/shared/utils/cvRead';
import type { Currency } from '~~/shared/utils/exchangeRate';
import { cvErrorReason } from '~/helpers/cvErrorMessage';
import { freshIdToken } from '~/helpers/idToken';

type CreditsState = { uid: string; data: ConsumerCreditsResponse } | null;

export type LoadCreditsOptions = {
  /** Ask the server even when a balance is loaded (it may grant the welcome credits). */
  force?: boolean;
  /** A Checkout Session to ask about, on the return from checkout. */
  sessionId?: string;
};

export type ConsumerCreditsApi = {
  /** Null until loaded, and for anyone but the user it was loaded for. */
  balance: ComputedRef<number | null>;
  gauge: ComputedRef<CreditGauge | null>;
  /** Newest first. */
  entries: ComputedRef<CreditHistoryEntry[]>;
  checkoutFulfilled: ComputedRef<{ credits: number } | null>;
  /** What new purchases are paid in, where the user lives (openspec us-credits); pounds until loaded. */
  currency: ComputedRef<Currency>;
  /** Every tool's current price (openspec ai-usage-tracking); the defaults until loaded. */
  toolCosts: ComputedRef<ToolCreditCostMap>;
  /**
   * A tool's current price: at a depth for a depth-priced tool, or for a number of moves for one
   * priced by length (a path plan).
   */
  costFor: (toolId: CreditToolId, option?: AiDepth | number | null) => number;
  loaded: ComputedRef<boolean>;
  loading: Ref<boolean>;
  /**
   * Shows a balance the server just returned (a paid read's `creditsBalance`, spend-credits)
   * until the next load brings the gauge and history with it. Ignored when nothing is loaded.
   */
  setBalance: (value: number) => void;
  /** `true` is short for `{ force: true }`. */
  loadCredits: (options?: boolean | LoadCreditsOptions) => Promise<ConsumerCreditsResponse>;
  /**
   * Starts a checkout and leaves for it. `returnTo`: the `/account/…` page to come back to once
   * the credits are in (spend-credits); the server checks it.
   */
  startCheckout: (
    bundleId: CreditBundleId,
    consentAccepted: boolean,
    returnTo?: string | null
  ) => Promise<void>;
  clearCredits: () => void;
  errorMessage: (error: unknown) => string;
};

const REASON_KEYS: Record<string, string> = {
  'consent-required': 'account.credits.errors.consent-required',
  'email-verification-required': 'account.credits.errors.email-verification-required',
  'invalid-bundle': 'account.credits.errors.invalid-bundle'
};

const STATUS_KEYS: Record<number, string> = {
  400: 'account.credits.errors.generic',
  401: 'account.consumer.errors.signed-out',
  403: 'account.credits.errors.email-verification-required',
  429: 'account.credits.errors.too-many',
  503: 'account.credits.errors.unavailable'
};

const statusOf = (error: unknown): number | undefined => {
  const value = error as { statusCode?: number; response?: { status?: number } } | null;
  return value?.response?.status ?? value?.statusCode;
};

/** The i18n key for a failed credits call: the server's reason when it sent one, else the status. */
export const creditsErrorKey = (error: unknown): string => {
  const reason = cvErrorReason(error);
  if (reason && REASON_KEYS[reason]) {
    return REASON_KEYS[reason];
  }
  const status = statusOf(error);
  return (status && STATUS_KEYS[status]) || 'account.credits.errors.generic';
};

// one request at a time per user and question: the pill and the page often ask together
const inFlight = new Map<string, Promise<ConsumerCreditsResponse>>();

export const useConsumerCredits = (): ConsumerCreditsApi => {
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  const { t } = useI18n();
  const state = useState<CreditsState>('consumer-credits', () => null);
  const loading = ref(false);

  const loaded = computed(() => !!state.value && state.value.uid === user.value?.uid);
  const data = computed(() => (loaded.value ? (state.value?.data ?? null) : null));
  const balance = computed(() => data.value?.balance ?? null);
  const gauge = computed(() => data.value?.gauge ?? null);
  const entries = computed(() => data.value?.entries ?? []);
  const checkoutFulfilled = computed(() => data.value?.checkoutFulfilled ?? null);
  const currency = computed<Currency>(() => data.value?.currency ?? 'GBP');
  const toolCosts = computed<ToolCreditCostMap>(() => data.value?.toolCosts ?? DEFAULT_TOOL_COSTS);
  const costFor = (toolId: CreditToolId, option?: AiDepth | number | null): number =>
    creditCostFor(toolId, option, toolCosts.value);

  const signedInUser = async (): Promise<NonNullable<typeof user.value>> => {
    await auth?.authStateReady();
    if (!user.value) {
      throw Object.assign(new Error('signed out'), { statusCode: 401 });
    }
    return user.value;
  };

  const fetchCredits = async (sessionId?: string): Promise<ConsumerCreditsResponse> => {
    const current = await signedInUser();
    const uid = current.uid;
    const key = `${uid}:${sessionId ?? ''}`;
    const pending = inFlight.get(key);
    if (pending) {
      return pending;
    }
    const request = (async (): Promise<ConsumerCreditsResponse> => {
      const idToken = await freshIdToken(current);
      const url: string = '/api/account/credits';
      // an unknown result: comparing Nitro's typed routes with the response type overflows
      const result: unknown = await $fetch(url, {
        headers: { Authorization: `Bearer ${idToken}` },
        ...(sessionId ? { query: { sessionId } } : {})
      });
      const response = result as ConsumerCreditsResponse;
      // another sign-in meanwhile: never show this user's balance to the next one
      if (user.value?.uid === uid) {
        state.value = { uid, data: response };
      }
      return response;
    })();
    inFlight.set(key, request);
    try {
      return await request;
    } finally {
      inFlight.delete(key);
    }
  };

  const loadCredits = async (
    options: boolean | LoadCreditsOptions = {}
  ): Promise<ConsumerCreditsResponse> => {
    const { force = false, sessionId } =
      typeof options === 'boolean' ? { force: options } : options;
    if (loaded.value && !force && !sessionId && state.value) {
      return state.value.data;
    }
    loading.value = true;
    try {
      return await fetchCredits(sessionId);
    } finally {
      loading.value = false;
    }
  };

  const startCheckout = async (
    bundleId: CreditBundleId,
    consentAccepted: boolean,
    returnTo: string | null = null
  ): Promise<void> => {
    const current = await signedInUser();
    const idToken = await freshIdToken(current);
    const url: string = '/api/account/credits/checkout';
    const result: unknown = await $fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${idToken}` },
      body: { bundleId, consentAccepted, ...(returnTo ? { returnTo } : {}) }
    });
    await navigateTo((result as { url: string }).url, { external: true });
  };

  const clearCredits = (): void => {
    state.value = null;
  };

  const setBalance = (value: number): void => {
    if (loaded.value && state.value) {
      state.value = { ...state.value, data: { ...state.value.data, balance: value } };
    }
  };

  const errorMessage = (error: unknown): string => t(creditsErrorKey(error));

  return {
    balance,
    gauge,
    entries,
    checkoutFulfilled,
    currency,
    toolCosts,
    costFor,
    loaded,
    loading,
    setBalance,
    loadCredits,
    startCheckout,
    clearCredits,
    errorMessage
  };
};
