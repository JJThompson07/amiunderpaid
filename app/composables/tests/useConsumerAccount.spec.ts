import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConsumerProfilePrefill } from '~~/shared/utils/consumerAccount';

// --- Firebase and vuefire ------------------------------------------------------------------------
const createUserWithEmailAndPassword = vi.fn();
const signInWithEmailAndPassword = vi.fn();
const signOut = vi.fn();
const reauthenticateWithCredential = vi.fn();
vi.mock('firebase/auth', () => ({
  createUserWithEmailAndPassword,
  EmailAuthProvider: {
    credential: (email: string, password: string): object => ({ email, password })
  },
  reauthenticateWithCredential,
  signInWithEmailAndPassword,
  signOut
}));

type FakeUser = {
  email: string | null;
  emailVerified: boolean;
  getIdToken: ReturnType<typeof vi.fn>;
  getIdTokenResult: ReturnType<typeof vi.fn>;
  reload: ReturnType<typeof vi.fn>;
};
const fakeUser = (): FakeUser => ({
  email: 'alex@example.com',
  emailVerified: false,
  getIdToken: vi.fn(async (force?: boolean) => (force ? 'fresh-token' : 'id-token')),
  getIdTokenResult: vi.fn(async () => ({ token: 'id-token', claims: { email_verified: false } })),
  reload: vi.fn(async () => undefined)
});
const user: { value: FakeUser | null } = { value: null };
const auth = { authStateReady: vi.fn(async () => undefined) };
let authInstance: typeof auth | null = auth;
vi.mock('vuefire', () => ({
  useCurrentUser: (): typeof user => user,
  useFirebaseAuth: (): typeof auth | null => authInstance
}));

// --- Nuxt globals -------------------------------------------------------------------------------
const fetchMock = vi.fn();
const states = new Map<string, { value: unknown }>();
vi.stubGlobal('$fetch', fetchMock);
vi.stubGlobal('useI18n', () => ({ t: (key: string): string => `t:${key}` }));
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) {
    states.set(key, { value: init() });
  }
  return states.get(key);
});
// useSavedCvs is auto-imported in the app; here only its clear-on-sign-out matters
const clearSavedCvs = vi.fn();
vi.stubGlobal('useSavedCvs', () => ({ clearSavedCvs }));
// and useConfirmedCvProfile's (openspec cv-confirm-form)
const clearConfirmedProfile = vi.fn();
vi.stubGlobal('useConfirmedCvProfile', () => ({ clearConfirmedProfile }));
// and the dashboard's pay figures (openspec dashboard)
const clearPay = vi.fn();
vi.stubGlobal('useConsumerPay', () => ({ clearPay }));
const clearMoneyAndPlace = vi.fn();
vi.stubGlobal('useMoneyAndPlace', () => ({ clearMoneyAndPlace }));
const clearRegionsRanking = vi.fn();
vi.stubGlobal('useRegionsRanking', () => ({ clearRegionsRanking }));
const clearOtherRoles = vi.fn();
vi.stubGlobal('useOtherRoles', () => ({ clearOtherRoles }));
const clearCareerPaths = vi.fn();
vi.stubGlobal('useCareerPaths', () => ({ clearCareerPaths }));
const clearSalaryHistory = vi.fn();
vi.stubGlobal('useSalaryHistory', () => ({ clearSalaryHistory }));
const clearCredits = vi.fn();
const loadCredits = vi.fn(() => Promise.resolve());
const creditsLoaded = { value: true };
vi.stubGlobal('useConsumerCredits', () => ({ clearCredits, loadCredits, loaded: creditsLoaded }));
const clearReports = vi.fn();
vi.stubGlobal('useConsumerReports', () => ({ clearReports }));
const clearPathDive = vi.fn();
vi.stubGlobal('usePathDive', () => ({ clearPathDive }));

const { useConsumerAccount } = await import('../useConsumerAccount');

const PROFILE = {
  uid: 'u1',
  displayName: 'Alex',
  country: 'uk',
  createdAt: '2026-12-13T10:00:00.000Z',
  updatedAt: '2026-12-13T10:00:00.000Z'
};
const authed = { headers: { Authorization: 'Bearer id-token' } };

beforeEach(() => {
  vi.clearAllMocks();
  states.clear();
  user.value = fakeUser();
  authInstance = auth;
  fetchMock.mockResolvedValue({ profile: PROFILE });
});

describe('useConsumerAccount', () => {
  describe('signUp', () => {
    it('creates the login and the profile, then has the server send the verification email', async () => {
      const account = useConsumerAccount();
      await account.signUp('alex@example.com', 'secret12', '  Alex  ');

      expect(createUserWithEmailAndPassword).toHaveBeenCalledWith(
        auth,
        'alex@example.com',
        'secret12'
      );
      expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/account', {
        method: 'POST',
        body: { displayName: 'Alex' },
        ...authed
      });
      expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/account/verify-email', {
        method: 'POST',
        ...authed
      });
      // the header pill asks for the balance once the account exists
      expect(loadCredits).toHaveBeenCalled();
      expect(account.profile.value).toEqual(PROFILE);
    });

    it('refuses a bad display name before any login is made', async () => {
      await expect(useConsumerAccount().signUp('a@b.test', 'secret12', 'A')).rejects.toMatchObject({
        code: 'account/invalid-display-name'
      });
      expect(createUserWithEmailAndPassword).not.toHaveBeenCalled();
    });

    it('still signs up when the verification email fails', async () => {
      fetchMock
        .mockResolvedValueOnce({ profile: PROFILE })
        .mockRejectedValueOnce({ statusCode: 503 });
      await expect(
        useConsumerAccount().signUp('a@b.test', 'secret12', 'Alex')
      ).resolves.toBeUndefined();
    });
  });

  it('signs in and makes sure the profile exists, with no display name', async () => {
    const account = useConsumerAccount();
    await account.signIn('dev@example.com', 'secret12');
    expect(signInWithEmailAndPassword).toHaveBeenCalledWith(auth, 'dev@example.com', 'secret12');
    expect(fetchMock).toHaveBeenCalledWith('/api/account', { method: 'POST', ...authed });
    expect(account.profile.value).toEqual(PROFILE);
  });

  it('signs out and forgets the profile and any pre-fill', async () => {
    const account = useConsumerAccount();
    account.profile.value = PROFILE as never;
    account.setProfilePrefill({ title: 'Nurse', salary: 30_000 });
    await account.signOut();
    expect(signOut).toHaveBeenCalledWith(auth);
    expect(account.profile.value).toBeNull();
    expect(account.profilePrefill.value).toBeNull();
    expect(clearSavedCvs).toHaveBeenCalled();
    expect(clearConfirmedProfile).toHaveBeenCalled();
    expect(clearPay).toHaveBeenCalled();
    expect(clearMoneyAndPlace).toHaveBeenCalled();
    expect(clearRegionsRanking).toHaveBeenCalled();
    expect(clearOtherRoles).toHaveBeenCalled();
    expect(clearCareerPaths).toHaveBeenCalled();
    expect(clearSalaryHistory).toHaveBeenCalled();
    expect(clearCredits).toHaveBeenCalled();
    expect(clearReports).toHaveBeenCalled();
    expect(clearPathDive).toHaveBeenCalled();
  });

  it('holds a pre-fill in shared state until cleared', () => {
    // typed, so a field the pre-fill no longer has fails the typecheck
    const prefill: ConsumerProfilePrefill = {
      title: 'Software engineer',
      socCode: '2134',
      workRegionGss: 'E12000005',
      salary: 45_000
    };
    useConsumerAccount().setProfilePrefill(prefill);
    const other = useConsumerAccount();
    expect(other.profilePrefill.value).toEqual(prefill);
    expect(other.profilePrefill.value).not.toBe(prefill);
    other.clearProfilePrefill();
    expect(useConsumerAccount().profilePrefill.value).toBeNull();
  });

  it('saves part of the profile', async () => {
    const account = useConsumerAccount();
    const patch = {
      salary: 45_000,
      socCode: '2134',
      workRegionGss: 'E12000005',
      payDataConsent: false
    };
    await expect(account.updateProfile(patch)).resolves.toEqual(PROFILE);
    expect(fetchMock).toHaveBeenCalledWith('/api/account', {
      method: 'PATCH',
      body: patch,
      ...authed
    });
    expect(account.profile.value).toEqual(PROFILE);
    expect(clearPay).toHaveBeenCalledOnce();
    expect(clearSalaryHistory).toHaveBeenCalledOnce();
  });

  it.each([{ paidSalary: 95000 }, { payCurrency: 'USD' as const }])(
    'reads the salary history again after a pay change without the salary (%j)',
    async (patch) => {
      fetchMock.mockResolvedValueOnce({ profile: PROFILE });
      await useConsumerAccount().updateProfile(patch);
      expect(clearSalaryHistory).toHaveBeenCalledOnce();
    }
  );

  it('keeps the salary history when the salary is not part of the update', async () => {
    await useConsumerAccount().updateProfile({ workRegionGss: 'E12000005' });
    expect(clearPay).toHaveBeenCalledOnce();
    expect(clearSalaryHistory).not.toHaveBeenCalled();
  });

  it('clears "How far your pay goes" when places or take-home settings change (openspec money-and-place)', async () => {
    const patch = {
      workRegionGss: 'E12000007',
      homeRegionGss: 'E12000008',
      studentLoan: 'plan2' as const,
      pensionPct: 5,
      pensionMethod: 'salary_sacrifice' as const
    };
    await useConsumerAccount().updateProfile(patch);
    expect(fetchMock).toHaveBeenCalledWith('/api/account', {
      method: 'PATCH',
      body: patch,
      ...authed
    });
    expect(clearMoneyAndPlace).toHaveBeenCalledOnce();
    expect(clearRegionsRanking).toHaveBeenCalledOnce();
    expect(clearOtherRoles).toHaveBeenCalledOnce();
    expect(clearCareerPaths).toHaveBeenCalledOnce();
    expect(clearPay).toHaveBeenCalledOnce();
    // a move can change the currency credits are bought in (openspec us-credits): asked again
    expect(loadCredits).toHaveBeenCalledWith(true);
    expect(clearCredits).not.toHaveBeenCalled();
    // nothing to refresh when the credits were never loaded
    loadCredits.mockClear();
    creditsLoaded.value = false;
    await useConsumerAccount().updateProfile(patch);
    expect(loadCredits).not.toHaveBeenCalled();
    creditsLoaded.value = true;
    expect(clearSalaryHistory).not.toHaveBeenCalled();
  });

  it('keeps the pay figures when only the report style or PDF name changes', async () => {
    await useConsumerAccount().updateProfile({ reportStyle: 'light', pdfName: 'Sam Taylor' });
    expect(clearPay).not.toHaveBeenCalled();
    expect(loadCredits).not.toHaveBeenCalled();
    expect(clearMoneyAndPlace).not.toHaveBeenCalled();
    expect(clearRegionsRanking).not.toHaveBeenCalled();
    expect(clearOtherRoles).not.toHaveBeenCalled();
    expect(clearCareerPaths).not.toHaveBeenCalled();
    expect(clearSalaryHistory).not.toHaveBeenCalled();
  });

  describe('deleteAccount', () => {
    it('re-enters the password, deletes, signs out and forgets everything', async () => {
      fetchMock.mockResolvedValueOnce({ deleted: true, authDeleted: true });
      const account = useConsumerAccount();
      account.profile.value = PROFILE as never;
      account.setProfilePrefill({ salary: 1 });
      await expect(account.deleteAccount('secret12')).resolves.toEqual({ authDeleted: true });
      expect(reauthenticateWithCredential).toHaveBeenCalledWith(user.value, {
        email: 'alex@example.com',
        password: 'secret12'
      });
      expect(user.value?.getIdToken).toHaveBeenCalledWith(true);
      expect(fetchMock).toHaveBeenCalledWith('/api/account', { method: 'DELETE', ...authed });
      expect(signOut).toHaveBeenCalledWith(auth);
      expect(account.profile.value).toBeNull();
      expect(account.profilePrefill.value).toBeNull();
      expect(clearSavedCvs).toHaveBeenCalled();
      expect(clearConfirmedProfile).toHaveBeenCalled();
      expect(clearPay).toHaveBeenCalled();
      expect(clearMoneyAndPlace).toHaveBeenCalled();
      expect(clearRegionsRanking).toHaveBeenCalled();
      expect(clearOtherRoles).toHaveBeenCalled();
      expect(clearCareerPaths).toHaveBeenCalled();
      expect(clearSalaryHistory).toHaveBeenCalled();
      expect(clearCredits).toHaveBeenCalled();
      expect(clearReports).toHaveBeenCalled();
      expect(clearPathDive).toHaveBeenCalled();
      expect(clearPathDive).toHaveBeenCalled();
    });

    it('reports a kept login', async () => {
      fetchMock.mockResolvedValueOnce({ deleted: true, authDeleted: false });
      await expect(useConsumerAccount().deleteAccount('secret12')).resolves.toEqual({
        authDeleted: false
      });
    });

    it('refuses an empty password without touching Firebase', async () => {
      await expect(useConsumerAccount().deleteAccount('')).rejects.toMatchObject({
        code: 'account/password-required'
      });
      expect(reauthenticateWithCredential).not.toHaveBeenCalled();
    });

    it('stops at a wrong password, deleting nothing', async () => {
      reauthenticateWithCredential.mockRejectedValueOnce({ code: 'auth/invalid-credential' });
      await expect(useConsumerAccount().deleteAccount('wrong')).rejects.toMatchObject({
        code: 'auth/invalid-credential'
      });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(signOut).not.toHaveBeenCalled();
    });

    it('answers 401 when signed out', async () => {
      user.value = null;
      await expect(useConsumerAccount().deleteAccount('secret12')).rejects.toMatchObject({
        statusCode: 401
      });
    });

    it('keeps the session when the server refuses', async () => {
      fetchMock.mockRejectedValueOnce({ statusCode: 503 });
      const account = useConsumerAccount();
      account.profile.value = PROFILE as never;
      await expect(account.deleteAccount('secret12')).rejects.toEqual({ statusCode: 503 });
      expect(signOut).not.toHaveBeenCalled();
      expect(clearSavedCvs).not.toHaveBeenCalled();
      expect(clearConfirmedProfile).not.toHaveBeenCalled();
      expect(clearPay).not.toHaveBeenCalled();
      expect(account.profile.value).toEqual(PROFILE);
    });

    it('fails clearly when Firebase auth is not ready', async () => {
      authInstance = null;
      await expect(useConsumerAccount().deleteAccount('secret12')).rejects.toMatchObject({
        code: 'auth/not-ready'
      });
    });
  });

  it('fails clearly when Firebase auth is not ready', async () => {
    authInstance = null;
    const account = useConsumerAccount();
    await expect(account.signIn('a@b.c', 'x')).rejects.toMatchObject({ code: 'auth/not-ready' });
    await expect(account.signUp('a@b.c', 'x', 'Alex')).rejects.toMatchObject({
      code: 'auth/not-ready'
    });
    await expect(account.signOut()).rejects.toMatchObject({ code: 'auth/not-ready' });
  });

  describe('loadProfile', () => {
    it('reads the profile', async () => {
      const account = useConsumerAccount();
      await expect(account.loadProfile()).resolves.toEqual(PROFILE);
      expect(fetchMock).toHaveBeenCalledWith('/api/account', { method: 'GET', ...authed });
    });

    it('creates it when there is none yet', async () => {
      fetchMock
        .mockRejectedValueOnce({ response: { status: 404 } })
        .mockResolvedValueOnce({ profile: { ...PROFILE, displayName: null } });
      const account = useConsumerAccount();
      await expect(account.loadProfile()).resolves.toMatchObject({ displayName: null });
      expect(fetchMock).toHaveBeenLastCalledWith('/api/account', { method: 'POST', ...authed });
    });

    it('sends a fresh token after verifying, when the cached token still says unverified', async () => {
      // the verification link marks the user verified on Firebase's start-up reload, but the cached
      // token keeps email_verified: false
      user.value!.emailVerified = true;
      await useConsumerAccount().loadProfile();
      expect(user.value!.getIdToken).toHaveBeenCalledWith(true);
      expect(fetchMock).toHaveBeenCalledWith('/api/account', {
        method: 'GET',
        headers: { Authorization: 'Bearer fresh-token' }
      });
    });

    it('throws any other failure', async () => {
      fetchMock.mockRejectedValueOnce({ statusCode: 503 });
      await expect(useConsumerAccount().loadProfile()).rejects.toEqual({ statusCode: 503 });
    });

    it('answers 401 when signed out', async () => {
      user.value = null;
      await expect(useConsumerAccount().loadProfile()).rejects.toMatchObject({
        statusCode: 401
      });
    });
  });

  describe('updateDisplayName', () => {
    it('saves the normalised name', async () => {
      const account = useConsumerAccount();
      await account.updateDisplayName(' Sam ');
      expect(fetchMock).toHaveBeenCalledWith('/api/account', {
        method: 'PATCH',
        body: { displayName: 'Sam' },
        ...authed
      });
      expect(account.profile.value).toEqual(PROFILE);
    });

    it('refuses a bad name without calling the server', async () => {
      await expect(useConsumerAccount().updateDisplayName('')).rejects.toMatchObject({
        code: 'account/invalid-display-name'
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it('resends the verification email', async () => {
    await useConsumerAccount().resendVerification();
    expect(fetchMock).toHaveBeenCalledWith('/api/account/verify-email', {
      method: 'POST',
      ...authed
    });
  });

  describe('refreshVerification', () => {
    it('reloads the user and forces a new token', async () => {
      const current = user.value!;
      current.reload.mockImplementation(async () => {
        current.emailVerified = true;
      });
      await expect(useConsumerAccount().refreshVerification()).resolves.toBe(true);
      expect(current.getIdToken).toHaveBeenCalledWith(true);
    });

    it('is false when signed out', async () => {
      user.value = null;
      await expect(useConsumerAccount().refreshVerification()).resolves.toBe(false);
    });
  });

  it('asks the server for a reset email, signed in or not', async () => {
    user.value = null;
    await useConsumerAccount().sendPasswordReset('a@b.test');
    expect(fetchMock).toHaveBeenCalledWith('/api/account/reset-password', {
      method: 'POST',
      body: { email: 'a@b.test' }
    });
  });

  describe('errorMessage', () => {
    it.each([
      [{ code: 'auth/invalid-credential' }, 't:auth.errors.invalid_credentials'],
      [{ code: 'auth/email-already-in-use' }, 't:account.consumer.errors.email-in-use'],
      [{ code: 'account/invalid-display-name' }, 't:account.consumer.errors.display-name'],
      [{ code: 'auth/requires-recent-login' }, 't:account.consumer.errors.recent-auth'],
      [{ code: 'account/password-required' }, 't:account.delete.errors.password-required'],
      [
        { statusCode: 403, data: { data: { reason: 'recent-auth-required' } } },
        't:account.consumer.errors.recent-auth'
      ],
      [
        { statusCode: 400, data: { data: { reason: 'invalid-location' } } },
        't:account.profile.errors.location'
      ],
      [
        { statusCode: 400, data: { data: { reason: 'invalid-job-title' } } },
        't:account.profile.errors.job-title'
      ],
      [
        { statusCode: 400, data: { data: { reason: 'invalid-soc-code' } } },
        't:account.profile.errors.matched-role'
      ],
      [
        { statusCode: 400, data: { data: { reason: 'invalid-pdf-name' } } },
        't:account.consumer.settings.pdf-name.invalid'
      ],
      [
        { statusCode: 400, data: { data: { reason: 'invalid-report-style' } } },
        't:account.reports.errors.invalid-style'
      ],
      [
        { statusCode: 400, data: { data: { reason: 'invalid-home-soc-code' } } },
        't:account.profile.errors.matched-role'
      ],
      [
        { statusCode: 400, data: { data: { reason: 'invalid-pay-currency' } } },
        't:account.profile.errors.pay-currency'
      ],
      [
        { statusCode: 400, data: { data: { reason: 'invalid-filing-status' } } },
        't:account.consumer.settings.us-take-home.errors.filing-status'
      ],
      [
        { statusCode: 400, data: { data: { reason: 'invalid-retirement-401k-pct' } } },
        't:account.consumer.settings.us-take-home.errors.retirement-pct'
      ],
      [
        { statusCode: 400, data: { data: { reason: 'salary-confirmation-required' } } },
        't:account.profile.errors.confirm-home-salary'
      ],
      [
        { statusCode: 400, data: { data: { reason: 'other' } } },
        't:account.consumer.errors.invalid'
      ],
      [{ statusCode: 400, data: { data: { reason: 7 } } }, 't:account.consumer.errors.invalid'],
      [{ response: { status: 429 } }, 't:account.consumer.errors.rate-limited'],
      [{ statusCode: 401 }, 't:account.consumer.errors.signed-out'],
      [{ code: 'auth/other' }, 't:account.consumer.errors.unexpected'],
      ['boom', 't:account.consumer.errors.unexpected'],
      [null, 't:account.consumer.errors.unexpected']
    ])('maps %j', (error, message) => {
      expect(useConsumerAccount().errorMessage(error)).toBe(message);
    });
  });
});
