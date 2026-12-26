import { beforeEach, describe, expect, it, vi } from 'vitest';

type FakeUser = { uid: string; getIdToken: () => Promise<string> };
const user: { value: FakeUser | null } = { value: null };
const auth = { authStateReady: vi.fn(async () => undefined) };
let authInstance: typeof auth | null = auth;
vi.mock('vuefire', () => ({
  useCurrentUser: (): typeof user => user,
  useFirebaseAuth: (): typeof auth | null => authInstance
}));
vi.mock('~/helpers/idToken', () => ({
  freshIdToken: async (current: FakeUser): Promise<string> => current.getIdToken()
}));

const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);
const states = new Map<string, { value: unknown }>();
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) {
    states.set(key, { value: init() });
  }
  return states.get(key);
});
vi.stubGlobal('ref', <T>(value: T) => ({ value }));

const { useExchangeRate } = await import('../useExchangeRate');

const RATE = { source: 'ECB', usdPerGbp: 1.27, date: '2026-12-24' };

beforeEach(() => {
  vi.clearAllMocks();
  states.clear();
  authInstance = auth;
  user.value = { uid: 'u1', getIdToken: vi.fn(async () => 'id-token') };
});

describe('useExchangeRate (openspec us-accounts-profile)', () => {
  it("loads today's rate with the user's token, once", async () => {
    fetchMock.mockResolvedValue(RATE);
    const api = useExchangeRate();
    await expect(api.loadRate()).resolves.toEqual(RATE);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/exchange-rate', {
      headers: { Authorization: 'Bearer id-token' }
    });
    expect(api.rate.value).toEqual(RATE);
    expect(api.loading.value).toBe(false);
    await expect(useExchangeRate().loadRate()).resolves.toEqual(RATE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('marks a failure without throwing, and tries again next time', async () => {
    fetchMock.mockRejectedValueOnce(new Error('503')).mockResolvedValueOnce(RATE);
    const api = useExchangeRate();
    await expect(api.loadRate()).resolves.toBeNull();
    expect(api.failed.value).toBe(true);
    expect(api.loading.value).toBe(false);
    await expect(api.loadRate()).resolves.toEqual(RATE);
    expect(api.failed.value).toBe(false);
  });

  it('fails when signed out, with no auth instance too', async () => {
    user.value = null;
    authInstance = null;
    const api = useExchangeRate();
    await expect(api.loadRate()).resolves.toBeNull();
    expect(api.failed.value).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
