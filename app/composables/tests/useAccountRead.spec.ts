import { beforeEach, describe, expect, it, vi } from 'vitest';
type Answer = { status: string };

type FakeUser = {
  uid: string;
  emailVerified: boolean;
  getIdToken: ReturnType<typeof vi.fn>;
  getIdTokenResult: ReturnType<typeof vi.fn>;
};
const fakeUser = (uid = 'u1'): FakeUser => ({
  uid,
  emailVerified: true,
  getIdToken: vi.fn(async () => 'id-token'),
  getIdTokenResult: vi.fn(async () => ({ token: 'id-token', claims: { email_verified: true } }))
});
const user: { value: FakeUser | null } = { value: null };
const auth = { authStateReady: vi.fn(async () => undefined) };
let authInstance: typeof auth | null = auth;
vi.mock('vuefire', () => ({
  useCurrentUser: (): typeof user => user,
  useFirebaseAuth: (): typeof auth | null => authInstance
}));

const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);
vi.stubGlobal('useI18n', () => ({ t: (key: string): string => `t:${key}` }));
// Nuxt's useState, shared by key like the real one; plain ref and computed (no watchers here)
const states = new Map<string, { value: unknown }>();
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) {
    states.set(key, { value: init() });
  }
  return states.get(key);
});
vi.stubGlobal('ref', <T>(value: T) => ({ value }));
vi.stubGlobal('computed', <T>(get: () => T) => ({
  get value(): T {
    return get();
  }
}));

const { useAccountRead } = await import('../useAccountRead');
const useThing = (): ReturnType<typeof useAccountRead<Answer>> =>
  useAccountRead<Answer>('consumer-thing', '/api/account/thing');

// the shape only matters to the card; the composable passes it through
const READY = {
  status: 'no_links',
  country: 'uk',
  jobGroupTitle: 'Florists'
} as Answer;
const OTHER = { status: 'missing_job_group' } as Answer;

beforeEach(() => {
  vi.clearAllMocks();
  states.clear();
  user.value = fakeUser();
  authInstance = auth;
});

describe('useAccountRead', () => {
  it('fetches once with the ID token and no query, then shares the result', async () => {
    fetchMock.mockResolvedValueOnce(READY);
    const first = useThing();
    expect(first.data.value).toBeNull();
    await expect(first.load()).resolves.toEqual(READY);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/thing', {
      headers: { Authorization: 'Bearer id-token' }
    });
    expect(first.loading.value).toBe(false);

    const second = useThing();
    expect(second.loaded.value).toBe(true);
    expect(second.data.value).toEqual(READY);
    await expect(second.load()).resolves.toEqual(READY);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fetches again when forced', async () => {
    fetchMock.mockResolvedValueOnce(READY).mockResolvedValueOnce(OTHER);
    const pay = useThing();
    await pay.load();
    await expect(pay.load(true)).resolves.toEqual(OTHER);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('never shows one user the figures loaded for another', async () => {
    fetchMock.mockResolvedValueOnce(READY);
    const pay = useThing();
    await pay.load();
    user.value = fakeUser('u2');
    expect(pay.loaded.value).toBe(false);
    expect(pay.data.value).toBeNull();
    fetchMock.mockResolvedValueOnce(OTHER);
    await expect(pay.load()).resolves.toEqual(OTHER);
  });

  it('keeps a newer answer a write returned, for the signed-in user only', () => {
    const thing = useThing();
    thing.set(READY);
    expect(thing.data.value).toEqual(READY);
    user.value = null;
    thing.set(OTHER);
    user.value = fakeUser();
    expect(thing.data.value).toEqual(READY);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('clears what it holds', async () => {
    fetchMock.mockResolvedValueOnce(READY);
    const pay = useThing();
    await pay.load();
    pay.clear();
    expect(pay.data.value).toBeNull();
    expect(pay.loaded.value).toBe(false);
  });

  it('asks again rather than keep an answer that was cleared on its way', async () => {
    let arrive: (value: unknown) => void = () => undefined;
    fetchMock
      .mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)))
      .mockResolvedValueOnce(OTHER);
    const roles = useThing();
    const loading = roles.load(true);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    // a new CV score lands while the first answer is on its way
    roles.clear();
    arrive(READY);
    await expect(loading).resolves.toEqual(OTHER);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(roles.data.value).toEqual(OTHER);
    expect(roles.loading.value).toBe(false);
  });

  it('refuses when signed out and resets loading after a failure', async () => {
    user.value = null;
    authInstance = null;
    const pay = useThing();
    await expect(pay.load()).rejects.toMatchObject({ statusCode: 401 });
    expect(fetchMock).not.toHaveBeenCalled();

    user.value = fakeUser();
    fetchMock.mockRejectedValueOnce(Object.assign(new Error('x'), { statusCode: 503 }));
    await expect(pay.load()).rejects.toMatchObject({ statusCode: 503 });
    expect(pay.loading.value).toBe(false);
    expect(pay.data.value).toBeNull();
  });

  it('turns an error into translated text', () => {
    const { errorMessage } = useThing();
    expect(errorMessage({ statusCode: 503 })).toBe('t:account.consumer.errors.unavailable');
    expect(errorMessage(new Error('?'))).toBe('t:account.consumer.errors.unexpected');
  });
});
