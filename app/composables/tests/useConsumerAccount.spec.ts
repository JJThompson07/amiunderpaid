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
  reload: ReturnType<typeof vi.fn>;
};
const fakeUser = (): FakeUser => ({
  emailVerified: false,
  getIdToken: vi.fn(async () => 'id-token'),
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

  it('signs out and forgets the profile', async () => {
    const account = useConsumerAccount();
    account.profile.value = PROFILE as never;
    await account.signOut();
    expect(signOut).toHaveBeenCalledWith(auth);
    expect(account.profile.value).toBeNull();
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
