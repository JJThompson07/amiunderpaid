// The consumer account's actions (openspec consumer-auth): Firebase email/password auth on
// amiunderpaid, and ID-token-authenticated calls to /api/account/**. Reactive user state comes
// from useCurrentUser() (CODE_STANDARDS §3); useFirebaseAuth() is only passed to SDK functions.
// Emails (verification, password reset) are sent by the server through Resend, never by Firebase.
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  signOut as firebaseSignOut,
  reauthenticateWithCredential,
  signInWithEmailAndPassword
} from 'firebase/auth';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import { freshIdToken } from '~/helpers/idToken';
import { normalizeDisplayName } from '~~/shared/utils/consumerAccount';
import type {
  ConsumerAccountProfile,
  ConsumerProfilePatch,
  ConsumerProfilePrefill
} from '~~/shared/utils/consumerAccount';

const firebaseCode = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined;

const httpStatus = (error: unknown): number | undefined => {
  const fetchError = error as { statusCode?: number; response?: { status?: number } } | null;
  return fetchError?.response?.status ?? fetchError?.statusCode;
};

// the reason an h3 error carries in its `data` (createError({ data: { reason } }))
const errorReason = (error: unknown): string | undefined => {
  const body = (error as { data?: { data?: { reason?: unknown } } } | null)?.data;
  return typeof body?.data?.reason === 'string' ? body.data.reason : undefined;
};

const REASON_ERRORS: Record<string, string> = {
  'recent-auth-required': 'account.consumer.errors.recent-auth',
  'invalid-location': 'account.profile.errors.location',
  'invalid-job-title': 'account.profile.errors.job-title',
  'invalid-soc-code': 'account.profile.errors.matched-role',
  // places and take-home settings (openspec money-and-place)
  'invalid-home-location': 'account.profile.errors.home-location',
  'invalid-student-loan': 'account.consumer.settings.take-home.errors.student-loan',
  'invalid-pension-pct': 'account.consumer.settings.take-home.errors.pension-pct',
  'invalid-pension-method': 'account.consumer.settings.take-home.errors.pension-method',
  // report settings (openspec report-framework)
  'invalid-pdf-name': 'account.consumer.settings.pdf-name.invalid',
  'invalid-report-style': 'account.reports.errors.invalid-style',
  // pay currency and the second job group (openspec us-accounts-profile)
  'invalid-home-soc-code': 'account.profile.errors.matched-role',
  'invalid-pay-currency': 'account.profile.errors.pay-currency',
  'salary-confirmation-required': 'account.profile.errors.confirm-home-salary',
  // US take-home settings (openspec us-take-home-living)
  'invalid-filing-status': 'account.consumer.settings.us-take-home.errors.filing-status',
  'invalid-retirement-401k-pct': 'account.consumer.settings.us-take-home.errors.retirement-pct'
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
  'auth/requires-recent-login': 'account.consumer.errors.recent-auth',
  'account/invalid-display-name': 'account.consumer.errors.display-name',
  'account/password-required': 'account.delete.errors.password-required'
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
  options?: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: Record<string, unknown> }
) => Promise<unknown>;

export type ConsumerAccountApi = {
  user: ReturnType<typeof useCurrentUser>;
  profile: Ref<ConsumerAccountProfile | null>;
  /** What a result page's "Now what?" carried over, held in memory only (never in a URL). */
  profilePrefill: Ref<ConsumerProfilePrefill | null>;
  setProfilePrefill: (prefill: ConsumerProfilePrefill) => void;
  clearProfilePrefill: () => void;
  errorMessage: (error: unknown) => string;
  signUp: (email: string, password: string, displayName: string) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  loadProfile: () => Promise<ConsumerAccountProfile>;
  updateDisplayName: (displayName: string) => Promise<ConsumerAccountProfile>;
  updateProfile: (patch: ConsumerProfilePatch) => Promise<ConsumerAccountProfile>;
  deleteAccount: (password: string) => Promise<{ authDeleted: boolean }>;
  resendVerification: () => Promise<void>;
  refreshVerification: () => Promise<boolean>;
  sendPasswordReset: (email: string) => Promise<void>;
};

const REPORT_ONLY_FIELDS = new Set(['reportStyle', 'pdfName']);

export const useConsumerAccount = (): ConsumerAccountApi => {
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  const { t } = useI18n();
  // shared by /account and /account/settings, and cleared on sign-out
  const profile = useState<ConsumerAccountProfile | null>('consumerProfile', () => null);
  const profilePrefill = useState<ConsumerProfilePrefill | null>(
    'consumerProfilePrefill',
    () => null
  );
  // saved CVs and confirmed career profile versions go with the profile on sign-out or deletion
  // (openspec saved-cvs, cv-confirm-form)
  const { clearSavedCvs } = useSavedCvs();
  const { clearConfirmedProfile } = useConfirmedCvProfile();
  // the dashboard's pay figures go too, and on any profile change (openspec dashboard)
  const { clearPay } = useConsumerPay();
  // and "How far your pay goes" (openspec money-and-place)
  const { clearMoneyAndPlace } = useMoneyAndPlace();
  // and "Where your job goes furthest" (openspec regions-ranking), which reads the same fields
  const { clearRegionsRanking } = useRegionsRanking();
  const { clearOtherRoles } = useOtherRoles();
  // and Define Your Path (openspec define-your-path), which compares with the same pay
  const { clearCareerPaths } = useCareerPaths();
  const { clearSalaryHistory } = useSalaryHistory();
  // and the credit balance (openspec credits)
  const { clearCredits, loadCredits, loaded: creditsLoaded } = useConsumerCredits();
  // and the reports (openspec report-framework)
  const { clearReports } = useConsumerReports();
  // and the path dive's job and its toast (openspec paths-dive)
  const { clearPathDive } = usePathDive();
  const setProfilePrefill = (prefill: ConsumerProfilePrefill): void => {
    profilePrefill.value = { ...prefill };
  };
  const clearProfilePrefill = (): void => {
    profilePrefill.value = null;
  };

  /** A translated message for any Firebase or consumer-endpoint error. */
  const errorMessage = (error: unknown): string => {
    const reason = errorReason(error);
    if (reason && REASON_ERRORS[reason]) {
      return t(REASON_ERRORS[reason]);
    }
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
    return freshIdToken(user.value, forceRefresh);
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
    // The header pill's first load can arrive before the account exists (a new sign-up) and
    // 404; ask again now that it does, wherever the redirect goes. Already loaded: no request.
    loadCredits().catch(() => undefined);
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
    profilePrefill.value = null;
    clearSavedCvs();
    clearConfirmedProfile();
    clearPay();
    clearMoneyAndPlace();
    clearRegionsRanking();
    clearOtherRoles();
    clearCareerPaths();
    clearSalaryHistory();
    clearCredits();
    clearReports();
    clearPathDive();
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

  /** Save part of the profile; the server resolves the SOC title and the area. */
  const updateProfile = async (patch: ConsumerProfilePatch): Promise<ConsumerAccountProfile> => {
    const result = (await call('', { method: 'PATCH', body: patch })) as {
      profile: ConsumerAccountProfile;
    };
    profile.value = result.profile;
    // the salary, job group or area may have changed: the pay card asks again. The report style
    // and the PDF name (openspec report-framework) don't touch pay.
    // Places and take-home settings (openspec money-and-place) change "How far your pay goes".
    // A move can change the currency credits are bought in (openspec us-credits): asked again
    // rather than cleared, so the header pill keeps its balance meanwhile.
    if (Object.keys(patch).some((key) => !REPORT_ONLY_FIELDS.has(key))) {
      clearPay();
      clearMoneyAndPlace();
      clearRegionsRanking();
      clearOtherRoles();
      clearCareerPaths();
      if (creditsLoaded.value) {
        loadCredits(true).catch(() => undefined);
      }
    }
    // a changed salary adds a history entry on the server: read it again when next needed
    if (
      patch.salary !== undefined ||
      patch.paidSalary !== undefined ||
      patch.payCurrency !== undefined
    ) {
      clearSalaryHistory();
    }
    return result.profile;
  };

  /**
   * Delete the consumer account: re-enter the password (the server wants a sign-in from the last
   * five minutes), delete, then sign out. `authDeleted` is false when the login was kept for
   * BenchmarkMyRole or the admin area.
   */
  const deleteAccount = async (password: string): Promise<{ authDeleted: boolean }> => {
    if (!password) {
      throw Object.assign(new Error('password required'), { code: 'account/password-required' });
    }
    const firebaseAuth = requireAuth();
    await firebaseAuth.authStateReady();
    const current = user.value;
    if (!current?.email) {
      throw Object.assign(new Error('signed out'), { statusCode: 401 });
    }
    await reauthenticateWithCredential(
      current,
      EmailAuthProvider.credential(current.email, password)
    );
    await current.getIdToken(true);
    const result = (await call('', { method: 'DELETE' })) as { authDeleted: boolean };
    // a deleted login is already signed out; signing out again is harmless
    await firebaseSignOut(firebaseAuth);
    profile.value = null;
    profilePrefill.value = null;
    clearSavedCvs();
    clearConfirmedProfile();
    clearPay();
    clearMoneyAndPlace();
    clearRegionsRanking();
    clearOtherRoles();
    clearCareerPaths();
    clearSalaryHistory();
    clearCredits();
    clearReports();
    clearPathDive();
    return { authDeleted: result.authDeleted };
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
    profilePrefill,
    setProfilePrefill,
    clearProfilePrefill,
    errorMessage,
    signUp,
    signIn,
    signOut,
    loadProfile,
    updateDisplayName,
    updateProfile,
    deleteAccount,
    resendVerification,
    refreshVerification,
    sendPasswordReset
  };
};
