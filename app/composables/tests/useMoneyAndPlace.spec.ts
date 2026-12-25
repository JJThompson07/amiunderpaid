import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MoneyAndPlaceResponse } from '../../../shared/utils/moneyAndPlace';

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

const { useMoneyAndPlace } = await import('../useMoneyAndPlace');

// the shape only matters to the card; the composable passes it through
const READY = { status: 'missing_place' } as MoneyAndPlaceResponse;
const OTHER = { status: 'missing_salary' } as MoneyAndPlaceResponse;

beforeEach(() => {
  vi.clearAllMocks();
  states.clear();
  user.value = fakeUser();
  authInstance = auth;
});

describe('useMoneyAndPlace', () => {
  it('fetches once with the ID token and no query, then shares the result', async () => {
    fetchMock.mockResolvedValueOnce(READY);
    const first = useMoneyAndPlace();
    expect(first.moneyAndPlace.value).toBeNull();
    await expect(first.loadMoneyAndPlace()).resolves.toEqual(READY);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/money-and-place', {
      headers: { Authorization: 'Bearer id-token' }
    });
    expect(first.loading.value).toBe(false);

    const second = useMoneyAndPlace();
    expect(second.loaded.value).toBe(true);
    expect(second.moneyAndPlace.value).toEqual(READY);
    await expect(second.loadMoneyAndPlace()).resolves.toEqual(READY);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fetches again when forced', async () => {
    fetchMock.mockResolvedValueOnce(READY).mockResolvedValueOnce(OTHER);
    const pay = useMoneyAndPlace();
    await pay.loadMoneyAndPlace();
    await expect(pay.loadMoneyAndPlace(true)).resolves.toEqual(OTHER);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('never shows one user the figures loaded for another', async () => {
    fetchMock.mockResolvedValueOnce(READY);
    const pay = useMoneyAndPlace();
    await pay.loadMoneyAndPlace();
    user.value = fakeUser('u2');
    expect(pay.loaded.value).toBe(false);
    expect(pay.moneyAndPlace.value).toBeNull();
    fetchMock.mockResolvedValueOnce(OTHER);
    await expect(pay.loadMoneyAndPlace()).resolves.toEqual(OTHER);
  });

  it('clears what it holds', async () => {
    fetchMock.mockResolvedValueOnce(READY);
    const pay = useMoneyAndPlace();
    await pay.loadMoneyAndPlace();
    pay.clearMoneyAndPlace();
    expect(pay.moneyAndPlace.value).toBeNull();
    expect(pay.loaded.value).toBe(false);
  });

  it('refuses when signed out and resets loading after a failure', async () => {
    user.value = null;
    authInstance = null;
    const pay = useMoneyAndPlace();
    await expect(pay.loadMoneyAndPlace()).rejects.toMatchObject({ statusCode: 401 });
    expect(fetchMock).not.toHaveBeenCalled();

    user.value = fakeUser();
    fetchMock.mockRejectedValueOnce(Object.assign(new Error('x'), { statusCode: 503 }));
    await expect(pay.loadMoneyAndPlace()).rejects.toMatchObject({ statusCode: 503 });
    expect(pay.loading.value).toBe(false);
    expect(pay.moneyAndPlace.value).toBeNull();
  });

  it('turns an error into translated text', () => {
    const { errorMessage } = useMoneyAndPlace();
    expect(errorMessage({ statusCode: 503 })).toBe('t:account.consumer.errors.unavailable');
    expect(errorMessage(new Error('?'))).toBe('t:account.consumer.errors.unexpected');
  });
});
