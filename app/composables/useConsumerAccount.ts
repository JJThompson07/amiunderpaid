// The consumer account's actions (openspec consumer-auth): Firebase email/password auth on
// amiunderpaid, and ID-token-authenticated calls to /api/account/**. Reactive user state comes
// from useCurrentUser() (CODE_STANDARDS §3); useFirebaseAuth() is only passed to SDK functions.
// Emails (verification, password reset) are sent by the server through Resend, never by Firebase.
import {
  createUserWithEmailAndPassword,
  signOut as firebaseSignOut,
  signInWithEmailAndPassword
} from 'firebase/auth';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import { normalizeDisplayName } from '~~/shared/utils/consumerAccount';
import type { ConsumerAccountProfile } from '~~/shared/utils/consumerAccount';

const firebaseCode = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined;

const httpStatus = (error: unknown): number | undefined => {
  const fetchError = error as { statusCode?: number; response?: { status?: number } } | null;
  return fetchError?.response?.status ?? fetchError?.statusCode;
};

const AUTH_ERRORS: Record<string, string> = {
  'auth/invalid-credential': 'auth.errors.invalid_credentials',
  'auth/user-not-found': 'auth.errors.invalid_credentials',
  'auth/wrong-password': 'auth.errors.invalid_credentials',
  'auth/too-many-requests': 'auth.errors.too_many_requests',
  // one login across both sites: a BenchmarkMyRole developer already has one, so log in with it
  'auth/email-already-in-use': 'account.consumer.errors.email-in-use',
  'auth/weak-password': 'auth.errors.weak_password',
  'auth/invalid-email': 'auth.errors.invalid_email',
  'account/invalid-display-name': 'account.consumer.errors.display-name'
};

const HTTP_ERRORS: Record<number, string> = {
  400: 'account.consumer.errors.invalid',
  401: 'account.consumer.errors.signed-out',
  404: 'account.consumer.errors.not-found',
  429: 'account.consumer.errors.rate-limited',
  503: 'account.consumer.errors.unavailable'
};

type Call = (
  path: string,
  options?: { method?: 'GET' | 'POST' | 'PATCH'; body?: Record<string, unknown> }
) => Promise<unknown>;

export type ConsumerAccountApi = {
  user: ReturnType<typeof useCurrentUser>;
  profile: Ref<ConsumerAccountProfile | null>;
  errorMessage: (error: unknown) => string;
  signUp: (email: string, password: string, displayName: string) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  loadProfile: () => Promise<ConsumerAccountProfile>;
  updateDisplayName: (displayName: string) => Promise<ConsumerAccountProfile>;
  resendVerification: () => Promise<void>;
  refreshVerification: () => Promise<boolean>;
  sendPasswordReset: (email: string) => Promise<void>;
};

export const useConsumerAccount = (): ConsumerAccountApi => {
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  const { t } = useI18n();
  // shared by /account and /account/settings, and cleared on sign-out
  const profile = useState<ConsumerAccountProfile | null>('consumerProfile', () => null);

  /** A translated message for any Firebase or consumer-endpoint error. */
  const errorMessage = (error: unknown): string => {
    const code = firebaseCode(error);
    if (code && AUTH_ERRORS[code]) {
      return t(AUTH_ERRORS[code]);
    }
    const status = httpStatus(error);
    return t((status && HTTP_ERRORS[status]) || 'account.consumer.errors.unexpected');
  };

  const requireAuth = (): NonNullable<typeof auth> => {
    if (!auth) {
      throw Object.assign(new Error('auth not ready'), { code: 'auth/not-ready' });
    }
    return auth;
  };

  const token = async (forceRefresh = false): Promise<string> => {
    await auth?.authStateReady();
    if (!user.value) {
      throw Object.assign(new Error('signed out'), { statusCode: 401 });
    }
    return user.value.getIdToken(forceRefresh);
  };

  const call: Call = async (path, options = {}) =>
    $fetch(`/api/account${path}`, {
      method: options.method ?? 'GET',
      ...(options.body ? { body: options.body } : {}),
      headers: { Authorization: `Bearer ${await token()}` }
    });

  /** Create the consumer profile if there's none (idempotent), and keep it. */
  const ensureAccount = async (displayName?: string): Promise<ConsumerAccountProfile> => {
    const result = (await call('', {
      method: 'POST',
      ...(displayName ? { body: { displayName } } : {})
    })) as { profile: ConsumerAccountProfile };
    profile.value = result.profile;
    return result.profile;
  };

  const resendVerification = async (): Promise<void> => {
    await call('/verify-email', { method: 'POST' });
  };

  /**
   * Create the Firebase user and the consumer profile, then send the verification email. The
   * display name is checked first, so a bad one never leaves a login behind without a profile.
   */
  const signUp = async (email: string, password: string, displayName: string): Promise<void> => {
    const name = normalizeDisplayName(displayName);
    if (!name) {
      throw Object.assign(new Error('invalid display name'), {
        code: 'account/invalid-display-name'
      });
    }
    await createUserWithEmailAndPassword(requireAuth(), email, password);
    await ensureAccount(name);
    try {
      await resendVerification();
    } catch {
      // the account exists and is signed in; /account shows the banner with its own Resend button
    }
  };

  /** Sign in; the profile call is idempotent, so a login made on BenchmarkMyRole gets one too. */
  const signIn = async (email: string, password: string): Promise<void> => {
    await signInWithEmailAndPassword(requireAuth(), email, password);
    await ensureAccount();
  };

  const signOut = async (): Promise<void> => {
    await firebaseSignOut(requireAuth());
    profile.value = null;
  };

  /** The profile, created on the spot if sign-up was cut off before it was. */
  const loadProfile = async (): Promise<ConsumerAccountProfile> => {
    try {
      const result = (await call('')) as { profile: ConsumerAccountProfile };
      profile.value = result.profile;
      return result.profile;
    } catch (error) {
      if (httpStatus(error) !== 404) {
        throw error;
      }
      return ensureAccount();
    }
  };

  const updateDisplayName = async (displayName: string): Promise<ConsumerAccountProfile> => {
    const name = normalizeDisplayName(displayName);
    if (!name) {
      throw Object.assign(new Error('invalid display name'), {
        code: 'account/invalid-display-name'
      });
    }
    const result = (await call('', { method: 'PATCH', body: { displayName: name } })) as {
      profile: ConsumerAccountProfile;
    };
    profile.value = result.profile;
    return result.profile;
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

  /** Ask for a reset email; the server answers the same whether or not the address has a login. */
  const sendPasswordReset = async (email: string): Promise<void> => {
    await $fetch('/api/account/reset-password', { method: 'POST', body: { email } });
  };

  return {
    user,
    profile,
    errorMessage,
    signUp,
    signIn,
    signOut,
    loadProfile,
    updateDisplayName,
    resendVerification,
    refreshVerification,
    sendPasswordReset
  };
};
