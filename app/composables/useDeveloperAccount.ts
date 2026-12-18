// The developer portal's account actions (openspec api-keys-metering-billing, task 7.7): Firebase
// email/password auth for benchmarkmyrole, and ID-token-authenticated calls to /api/developer/**.
// Reactive user state comes from useCurrentUser() (CODE_STANDARDS §3); useFirebaseAuth() is only
// passed to SDK functions.
import {
  createUserWithEmailAndPassword,
  signOut as firebaseSignOut,
  signInWithEmailAndPassword
} from 'firebase/auth';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import { freshIdToken } from '~/helpers/idToken';

export type DeveloperKey = {
  id: string;
  name: string;
  masked: string;
  createdAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
};

export type CreatedDeveloperKey = DeveloperKey & { key: string };

export type DeveloperUsage = {
  plan: string;
  family: 'free' | 'hobby' | 'team' | 'enterprise';
  priceGbp: number | null;
  included: number | null;
  /** The month's bonus calls from an admin, already counted in `included`. */
  bonus: number;
  rps: number;
  maxKeys: number;
  activeKeyCount: number;
  status: string | null;
  /** A declined renewal Stripe is retrying: capped at `included`, no overage, until it's paid. */
  overdue: boolean;
  month: string;
  used: number;
  complete: boolean;
};

export type PlaygroundEndpoint = 'benchmark' | 'roles/search' | 'geo/economics';

const firebaseCode = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined;

const httpStatus = (error: unknown): number | undefined => {
  const fetchError = error as { statusCode?: number; response?: { status?: number } } | null;
  return fetchError?.response?.status ?? fetchError?.statusCode;
};

// An h3 error's own `data`, which $fetch puts under the response body's `data`
const errorReason = (error: unknown): string | undefined => {
  const reason = (error as { data?: { data?: { reason?: unknown } } } | null)?.data?.data?.reason;
  return typeof reason === 'string' ? reason : undefined;
};

// Errors that say why in `data.reason`, ahead of the status's own message
const REASON_ERRORS: Record<string, string> = {
  // checkout pauses for a month's last 35 minutes (server/api/developer/checkout.post.ts)
  'billing-rollover': 'developers.errors.billing-rollover'
};

const AUTH_ERRORS: Record<string, string> = {
  'auth/invalid-credential': 'auth.errors.invalid_credentials',
  'auth/user-not-found': 'auth.errors.invalid_credentials',
  'auth/wrong-password': 'auth.errors.invalid_credentials',
  'auth/too-many-requests': 'auth.errors.too_many_requests',
  'auth/email-already-in-use': 'auth.errors.email_in_use',
  'auth/weak-password': 'auth.errors.weak_password',
  'auth/invalid-email': 'auth.errors.invalid_email'
};

const HTTP_ERRORS: Record<number, string> = {
  400: 'developers.errors.invalid',
  401: 'developers.errors.signed-out',
  402: 'developers.errors.payment-declined',
  403: 'developers.errors.forbidden',
  404: 'developers.errors.not-found',
  409: 'developers.errors.conflict',
  429: 'developers.errors.rate-limited',
  503: 'developers.errors.unavailable'
};

export type DeveloperAccountApi = {
  user: ReturnType<typeof useCurrentUser>;
  errorMessage: (error: unknown) => string;
  ensureAccount: () => Promise<{ plan: string; activeKeyCount: number }>;
  signUp: (email: string, password: string) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  resendVerification: () => Promise<void>;
  refreshVerification: () => Promise<boolean>;
  listKeys: () => Promise<{ keys: DeveloperKey[] }>;
  createKey: (name: string) => Promise<CreatedDeveloperKey>;
  revokeKey: (id: string) => Promise<{ revoked: boolean }>;
  getUsage: () => Promise<DeveloperUsage>;
  runPlayground: (endpoint: PlaygroundEndpoint, params: Record<string, string>) => Promise<unknown>;
  startCheckout: (plan: string) => Promise<{ url: string | null }>;
  openBillingPortal: () => Promise<{ url: string }>;
  changeLevel: (plan: string) => Promise<{ plan: string; changed: boolean }>;
};

export const useDeveloperAccount = (): DeveloperAccountApi => {
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  const { t } = useI18n();

  /** A translated message for any Firebase or developer-endpoint error. */
  const errorMessage = (error: unknown): string => {
    const code = firebaseCode(error);
    if (code && AUTH_ERRORS[code]) {
      return t(AUTH_ERRORS[code]);
    }
    const reason = errorReason(error);
    if (reason && REASON_ERRORS[reason]) {
      return t(REASON_ERRORS[reason]);
    }
    const status = httpStatus(error);
    return t((status && HTTP_ERRORS[status]) || 'developers.errors.unexpected');
  };

  const token = async (forceRefresh = false): Promise<string> => {
    await auth?.authStateReady();
    if (!user.value) {
      throw Object.assign(new Error('signed out'), { statusCode: 401 });
    }
    return freshIdToken(user.value, forceRefresh);
  };

  const call = async <T>(
    path: string,
    options: { method?: 'GET' | 'POST' | 'DELETE'; body?: Record<string, unknown> } = {}
  ): Promise<T> => {
    const response = await $fetch(`/api/developer/${path}`, {
      method: options.method ?? 'GET',
      ...(options.body ? { body: options.body } : {}),
      headers: { Authorization: `Bearer ${await token()}` }
    });
    // Nitro types the route's own response; callers state the shape they read (as useAdminFetch)
    return response as unknown as T;
  };

  const ensureAccount = (): Promise<{ plan: string; activeKeyCount: number }> =>
    call('account', { method: 'POST' });

  const requireAuth = (): NonNullable<typeof auth> => {
    if (!auth) {
      throw Object.assign(new Error('auth not ready'), { code: 'auth/not-ready' });
    }
    return auth;
  };

  // the branded verification email, sent by the server through Resend (openspec consumer-auth D9)
  const sendVerification = (): Promise<unknown> => call('verify-email', { method: 'POST' });

  /** Create the Firebase user and the free API account, then send the verification email. */
  const signUp = async (email: string, password: string): Promise<void> => {
    await createUserWithEmailAndPassword(requireAuth(), email, password);
    await ensureAccount();
    try {
      await sendVerification();
    } catch {
      // the account exists and is signed in; the dashboard's banner has its own Resend button
    }
  };

  /** Sign in; the account call is idempotent, so a user who signed up elsewhere gets one too. */
  const signIn = async (email: string, password: string): Promise<void> => {
    await signInWithEmailAndPassword(requireAuth(), email, password);
    await ensureAccount();
  };

  const signOut = async (): Promise<void> => {
    await firebaseSignOut(requireAuth());
  };

  const resendVerification = async (): Promise<void> => {
    if (user.value) {
      await sendVerification();
    }
  };

  /**
   * Pick up a verification done in another tab: reload the user and mint a new token, since the
   * server reads `email_verified` from the token. True once verified.
   */
  const refreshVerification = async (): Promise<boolean> => {
    if (!user.value) {
      return false;
    }
    await user.value.reload();
    await token(true);
    return user.value.emailVerified;
  };

  return {
    user,
    errorMessage,
    ensureAccount,
    signUp,
    signIn,
    signOut,
    resendVerification,
    refreshVerification,
    listKeys: () => call('keys'),
    createKey: (name) => call('keys', { method: 'POST', body: { name } }),
    revokeKey: (id) => call(`keys/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    getUsage: () => call('usage'),
    runPlayground: (endpoint, params) =>
      call('playground', { method: 'POST', body: { endpoint, params } }),
    startCheckout: (plan) => call('checkout', { method: 'POST', body: { plan } }),
    openBillingPortal: () => call('billing-portal', { method: 'POST' }),
    changeLevel: (plan) => call('change-level', { method: 'POST', body: { plan } })
  };
};
