import { beforeEach, describe, expect, it, vi } from 'vitest';

// --- Firebase and vuefire ------------------------------------------------------------------------
const createUserWithEmailAndPassword = vi.fn();
const signInWithEmailAndPassword = vi.fn();
const signOut = vi.fn();
vi.mock('firebase/auth', () => ({
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut
}));

type FakeUser = {
  emailVerified: boolean;
  getIdToken: ReturnType<typeof vi.fn>;
  getIdTokenResult: ReturnType<typeof vi.fn>;
  reload: ReturnType<typeof vi.fn>;
};
const fakeUser = (): FakeUser => ({
  emailVerified: false,
  getIdToken: vi.fn(async () => 'id-token'),
  getIdTokenResult: vi.fn(async () => ({ token: 'id-token', claims: { email_verified: false } })),
  reload: vi.fn(async () => undefined)
});
const user: { value: FakeUser | null } = { value: null };
const auth: { authStateReady: ReturnType<typeof vi.fn> } | null = {
  authStateReady: vi.fn(async () => undefined)
};
let authInstance: typeof auth | null = auth;
vi.mock('vuefire', () => ({
  useCurrentUser: (): typeof user => user,
  useFirebaseAuth: (): typeof auth | null => authInstance
}));

// --- Nuxt globals -------------------------------------------------------------------------------
const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);
vi.stubGlobal('useI18n', () => ({ t: (key: string): string => `t:${key}` }));

const { useDeveloperAccount } = await import('../useDeveloperAccount');

beforeEach(() => {
  vi.clearAllMocks();
  user.value = fakeUser();
  authInstance = auth;
  fetchMock.mockResolvedValue({ ok: true });
});

describe('useDeveloperAccount', () => {
  describe('auth', () => {
    it('signs up, creates the API account, then has the server send the verification email', async () => {
      const created = fakeUser();
      createUserWithEmailAndPassword.mockResolvedValue({ user: created });
      await useDeveloperAccount().signUp('dev@example.com', 'secret12');

      expect(createUserWithEmailAndPassword).toHaveBeenCalledWith(
        auth,
        'dev@example.com',
        'secret12'
      );
      expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/developer/account', {
        method: 'POST',
        headers: { Authorization: 'Bearer id-token' }
      });
      expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/developer/verify-email', {
        method: 'POST',
        headers: { Authorization: 'Bearer id-token' }
      });
    });

    it('still signs up when the verification email fails', async () => {
      createUserWithEmailAndPassword.mockResolvedValue({ user: fakeUser() });
      fetchMock.mockResolvedValueOnce({ plan: 'free' }).mockRejectedValueOnce({ statusCode: 503 });
      await expect(
        useDeveloperAccount().signUp('dev@example.com', 'secret12')
      ).resolves.toBeUndefined();
    });

    it('signs in and makes sure the account exists', async () => {
      await useDeveloperAccount().signIn('dev@example.com', 'secret12');
      expect(signInWithEmailAndPassword).toHaveBeenCalledWith(auth, 'dev@example.com', 'secret12');
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/developer/account',
        expect.objectContaining({ method: 'POST' })
      );
    });

    it('signs out', async () => {
      await useDeveloperAccount().signOut();
      expect(signOut).toHaveBeenCalledWith(auth);
    });

    it('fails clearly when Firebase auth is not ready', async () => {
      authInstance = null;
      const account = useDeveloperAccount();
      await expect(account.signIn('a@b.c', 'x')).rejects.toMatchObject({ code: 'auth/not-ready' });
      await expect(account.signUp('a@b.c', 'x')).rejects.toMatchObject({ code: 'auth/not-ready' });
      await expect(account.signOut()).rejects.toMatchObject({ code: 'auth/not-ready' });
    });

    it('resends the verification email only when signed in', async () => {
      await useDeveloperAccount().resendVerification();
      expect(fetchMock).toHaveBeenCalledWith('/api/developer/verify-email', {
        method: 'POST',
        headers: { Authorization: 'Bearer id-token' }
      });
      user.value = null;
      fetchMock.mockClear();
      await useDeveloperAccount().resendVerification();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('refreshes verification by reloading the user and forcing a new token', async () => {
      const current = user.value!;
      current.reload.mockImplementation(async () => {
        current.emailVerified = true;
      });
      expect(await useDeveloperAccount().refreshVerification()).toBe(true);
      expect(current.getIdToken).toHaveBeenCalledWith(true);
    });

    it('is not verified when signed out', async () => {
      user.value = null;
      expect(await useDeveloperAccount().refreshVerification()).toBe(false);
    });
  });

  describe('developer endpoints', () => {
    it.each([
      ['listKeys', [], 'keys', { method: 'GET' }],
      ['createKey', ['CI'], 'keys', { method: 'POST', body: { name: 'CI' } }],
      ['revokeKey', ['ab/cd'], 'keys/ab%2Fcd', { method: 'DELETE' }],
      ['getUsage', [], 'usage', { method: 'GET' }],
      [
        'runPlayground',
        ['roles/search', { q: 'nurse' }],
        'playground',
        { method: 'POST', body: { endpoint: 'roles/search', params: { q: 'nurse' } } }
      ],
      ['startCheckout', ['hobby_5k'], 'checkout', { method: 'POST', body: { plan: 'hobby_5k' } }],
      ['openBillingPortal', [], 'billing-portal', { method: 'POST' }],
      ['changeLevel', ['team_50k'], 'change-level', { method: 'POST', body: { plan: 'team_50k' } }]
    ] as const)('%s calls %s with the ID token', async (method, args, path, options) => {
      const account = useDeveloperAccount() as unknown as Record<
        string,
        (...a: unknown[]) => Promise<unknown>
      >;
      await expect(account[method]!(...args)).resolves.toEqual({ ok: true });
      expect(fetchMock).toHaveBeenCalledWith(`/api/developer/${path}`, {
        ...options,
        headers: { Authorization: 'Bearer id-token' }
      });
      expect(auth!.authStateReady).toHaveBeenCalled();
    });

    it('creates a key with a fresh token after verifying, when the cached token still says unverified', async () => {
      // the verification link marks the user verified on Firebase's start-up reload, but the cached
      // token keeps email_verified: false, which the server would refuse
      const current = user.value!;
      current.emailVerified = true;
      current.getIdToken.mockImplementation(async (force?: boolean) =>
        force ? 'fresh-token' : 'id-token'
      );
      await useDeveloperAccount().createKey('CI');
      expect(current.getIdToken).toHaveBeenCalledWith(true);
      expect(fetchMock).toHaveBeenCalledWith('/api/developer/keys', {
        method: 'POST',
        body: { name: 'CI' },
        headers: { Authorization: 'Bearer fresh-token' }
      });
    });

    it('rejects with a 401 when signed out, without calling the server', async () => {
      user.value = null;
      await expect(useDeveloperAccount().listKeys()).rejects.toMatchObject({ statusCode: 401 });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('works before Firebase auth exists (SSR), as signed out', async () => {
      authInstance = null;
      user.value = null;
      await expect(useDeveloperAccount().getUsage()).rejects.toMatchObject({ statusCode: 401 });
    });
  });

  describe('errorMessage', () => {
    const message = (error: unknown): string => useDeveloperAccount().errorMessage(error);

    it.each([
      ['auth/invalid-credential', 'auth.errors.invalid_credentials'],
      ['auth/wrong-password', 'auth.errors.invalid_credentials'],
      ['auth/user-not-found', 'auth.errors.invalid_credentials'],
      ['auth/too-many-requests', 'auth.errors.too_many_requests'],
      ['auth/email-already-in-use', 'auth.errors.email_in_use'],
      ['auth/weak-password', 'auth.errors.weak_password'],
      ['auth/invalid-email', 'auth.errors.invalid_email']
    ])('maps Firebase %s', (code, key) => {
      expect(message({ code })).toBe(`t:${key}`);
    });

    it.each([
      [{ statusCode: 400 }, 'developers.errors.invalid'],
      [{ statusCode: 401 }, 'developers.errors.signed-out'],
      [{ response: { status: 403 } }, 'developers.errors.forbidden'],
      [{ statusCode: 404 }, 'developers.errors.not-found'],
      [{ statusCode: 402 }, 'developers.errors.payment-declined'],
      [{ statusCode: 409 }, 'developers.errors.conflict'],
      [{ statusCode: 429 }, 'developers.errors.rate-limited'],
      [{ statusCode: 503 }, 'developers.errors.unavailable'],
      [
        { statusCode: 503, data: { statusCode: 503, data: { reason: 'billing-rollover' } } },
        'developers.errors.billing-rollover'
      ],
      [
        { statusCode: 409, data: { data: { reason: 'something-else' } } },
        'developers.errors.conflict'
      ],
      [{ statusCode: 503, data: { data: { reason: 7 } } }, 'developers.errors.unavailable'],
      [{ statusCode: 500 }, 'developers.errors.unexpected'],
      [{ code: 'auth/other' }, 'developers.errors.unexpected'],
      [new Error('boom'), 'developers.errors.unexpected'],
      [null, 'developers.errors.unexpected']
    ])('maps %o', (error, key) => {
      expect(message(error)).toBe(`t:${key}`);
    });
  });
});
