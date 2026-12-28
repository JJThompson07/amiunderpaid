import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OtherRolesResponse } from '../../../shared/utils/skills';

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

const { useOtherRoles } = await import('../useOtherRoles');

// the shape only matters to the card; the composable passes it through
const READY = {
  status: 'no_links',
  country: 'uk',
  jobGroupTitle: 'Florists'
} as OtherRolesResponse;
const OTHER = { status: 'missing_job_group' } as OtherRolesResponse;

beforeEach(() => {
  vi.clearAllMocks();
  states.clear();
  user.value = fakeUser();
  authInstance = auth;
});

describe('useOtherRoles', () => {
  it('fetches once with the ID token and no query, then shares the result', async () => {
    fetchMock.mockResolvedValueOnce(READY);
    const first = useOtherRoles();
    expect(first.otherRoles.value).toBeNull();
    await expect(first.loadOtherRoles()).resolves.toEqual(READY);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/other-roles', {
      headers: { Authorization: 'Bearer id-token' }
    });
    expect(first.loading.value).toBe(false);

    const second = useOtherRoles();
    expect(second.loaded.value).toBe(true);
    expect(second.otherRoles.value).toEqual(READY);
    await expect(second.loadOtherRoles()).resolves.toEqual(READY);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fetches again when forced', async () => {
    fetchMock.mockResolvedValueOnce(READY).mockResolvedValueOnce(OTHER);
    const pay = useOtherRoles();
    await pay.loadOtherRoles();
    await expect(pay.loadOtherRoles(true)).resolves.toEqual(OTHER);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('never shows one user the figures loaded for another', async () => {
    fetchMock.mockResolvedValueOnce(READY);
    const pay = useOtherRoles();
    await pay.loadOtherRoles();
    user.value = fakeUser('u2');
    expect(pay.loaded.value).toBe(false);
    expect(pay.otherRoles.value).toBeNull();
    fetchMock.mockResolvedValueOnce(OTHER);
    await expect(pay.loadOtherRoles()).resolves.toEqual(OTHER);
  });

  it('clears what it holds', async () => {
    fetchMock.mockResolvedValueOnce(READY);
    const pay = useOtherRoles();
    await pay.loadOtherRoles();
    pay.clearOtherRoles();
    expect(pay.otherRoles.value).toBeNull();
    expect(pay.loaded.value).toBe(false);
  });

  it('asks again rather than keep an answer that was cleared on its way', async () => {
    let arrive: (value: unknown) => void = () => undefined;
    fetchMock
      .mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)))
      .mockResolvedValueOnce(OTHER);
    const roles = useOtherRoles();
    const loading = roles.loadOtherRoles(true);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    // a new CV score lands while the first answer is on its way
    roles.clearOtherRoles();
    arrive(READY);
    await expect(loading).resolves.toEqual(OTHER);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(roles.otherRoles.value).toEqual(OTHER);
    expect(roles.loading.value).toBe(false);
  });

  it('refuses when signed out and resets loading after a failure', async () => {
    user.value = null;
    authInstance = null;
    const pay = useOtherRoles();
    await expect(pay.loadOtherRoles()).rejects.toMatchObject({ statusCode: 401 });
    expect(fetchMock).not.toHaveBeenCalled();

    user.value = fakeUser();
    fetchMock.mockRejectedValueOnce(Object.assign(new Error('x'), { statusCode: 503 }));
    await expect(pay.loadOtherRoles()).rejects.toMatchObject({ statusCode: 503 });
    expect(pay.loading.value).toBe(false);
    expect(pay.otherRoles.value).toBeNull();
  });

  it('turns an error into translated text', () => {
    const { errorMessage } = useOtherRoles();
    expect(errorMessage({ statusCode: 503 })).toBe('t:account.consumer.errors.unavailable');
    expect(errorMessage(new Error('?'))).toBe('t:account.consumer.errors.unexpected');
  });
});
