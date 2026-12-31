import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConsumerCreditsResponse } from '../../../shared/utils/credits';
import { DEFAULT_TOOL_COSTS } from '../../../shared/utils/credits';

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
const navigateTo = vi.fn();
vi.stubGlobal('$fetch', fetchMock);
vi.stubGlobal('navigateTo', navigateTo);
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

const { creditsErrorKey, useConsumerCredits } = await import('../useConsumerCredits');

const GAUGE = {
  balance: 110,
  full: 110,
  percent: 100,
  lowZonePercent: 9.1,
  isLow: false,
  note: 'full' as const,
  lastTopUpAt: '2026-12-22T10:00:00.000Z'
};
const ENTRY = {
  id: 'purchase_cs_1',
  kind: 'purchase',
  amount: 100,
  createdAt: '2026-12-22T10:00:00.000Z',
  bundleId: 'bundle_100' as const,
  currency: 'GBP' as const,
  priceMinor: 1000,
  taxMinor: null,
  refundableUntil: '2027-01-05T10:00:00.000Z',
  refundedAt: null,
  toolId: null,
  depth: null,
  targetName: null
};
const CREDITS: ConsumerCreditsResponse = {
  balance: 110,
  gauge: GAUGE,
  entries: [ENTRY],
  checkoutFulfilled: null,
  currency: 'USD',
  toolCosts: { ...DEFAULT_TOOL_COSTS, define_your_path: 2 }
};

beforeEach(() => {
  vi.clearAllMocks();
  states.clear();
  user.value = fakeUser();
  authInstance = auth;
});

describe('useConsumerCredits', () => {
  it('loads once per user with the ID token, and again when forced', async () => {
    fetchMock.mockResolvedValue(CREDITS);
    const credits = useConsumerCredits();
    expect(credits.loaded.value).toBe(false);
    expect(credits.balance.value).toBeNull();
    expect(credits.gauge.value).toBeNull();
    expect(credits.entries.value).toEqual([]);
    expect(credits.checkoutFulfilled.value).toBeNull();
    // pounds until the server says where the user lives (openspec us-credits)
    expect(credits.currency.value).toBe('GBP');
    // the default prices until the server sends the current ones (openspec ai-usage-tracking)
    expect(credits.toolCosts.value).toEqual(DEFAULT_TOOL_COSTS);
    expect(credits.costFor('define_your_path')).toBe(1);

    await expect(credits.loadCredits()).resolves.toEqual(CREDITS);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/credits', {
      headers: { Authorization: 'Bearer id-token' }
    });
    expect(credits.balance.value).toBe(110);
    expect(credits.gauge.value).toEqual(GAUGE);
    expect(credits.entries.value).toEqual([ENTRY]);
    expect(credits.currency.value).toBe('USD');
    expect(credits.costFor('define_your_path')).toBe(2);
    expect(credits.costFor('cv_reread', 'deepest')).toBe(3);
    expect(credits.loading.value).toBe(false);

    await credits.loadCredits();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await credits.loadCredits(true);
    await credits.loadCredits({ force: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('shares the balance across instances, and asks once when two ask together', async () => {
    let resolve: (value: ConsumerCreditsResponse) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise((done) => (resolve = done)));
    const pill = useConsumerCredits();
    const page = useConsumerCredits();
    const both = Promise.all([pill.loadCredits(true), page.loadCredits(true)]);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    resolve(CREDITS);
    await both;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(page.balance.value).toBe(110);
  });

  it('asks about a checkout session every time, and reports it once fulfilled', async () => {
    fetchMock.mockResolvedValueOnce(CREDITS);
    fetchMock.mockResolvedValueOnce({ ...CREDITS, checkoutFulfilled: { credits: 100 } });
    const credits = useConsumerCredits();
    await credits.loadCredits({ sessionId: 'cs_1' });
    await credits.loadCredits({ sessionId: 'cs_1' });
    expect(fetchMock).toHaveBeenCalledWith('/api/account/credits', {
      headers: { Authorization: 'Bearer id-token' },
      query: { sessionId: 'cs_1' }
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(credits.checkoutFulfilled.value).toEqual({ credits: 100 });
  });

  it("never shows one user's balance to the next", async () => {
    fetchMock.mockResolvedValue(CREDITS);
    const credits = useConsumerCredits();
    await credits.loadCredits();
    user.value = fakeUser('u2');
    expect(credits.loaded.value).toBe(false);
    expect(credits.balance.value).toBeNull();

    // signed out and back in as someone else while the request was out
    let resolve: (value: ConsumerCreditsResponse) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise((done) => (resolve = done)));
    const pending = credits.loadCredits(true);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    user.value = fakeUser('u3');
    resolve({ ...CREDITS, balance: 999 });
    await pending;
    user.value = fakeUser('u2');
    expect(credits.balance.value).toBeNull();
  });

  it('refuses when signed out, with or without an auth instance', async () => {
    user.value = null;
    const credits = useConsumerCredits();
    await expect(credits.loadCredits()).rejects.toMatchObject({ statusCode: 401 });
    authInstance = null;
    await expect(credits.startCheckout('bundle_30', true)).rejects.toMatchObject({
      statusCode: 401
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(credits.loading.value).toBe(false);
  });

  it('starts a checkout and leaves for it', async () => {
    fetchMock.mockResolvedValueOnce({ url: 'https://checkout.example/cs_1' });
    const credits = useConsumerCredits();
    await credits.startCheckout('bundle_100', true);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/credits/checkout', {
      method: 'POST',
      headers: { Authorization: 'Bearer id-token' },
      body: { bundleId: 'bundle_100', consentAccepted: true }
    });
    expect(navigateTo).toHaveBeenCalledWith('https://checkout.example/cs_1', { external: true });
  });

  it('sends the page to come back to, when there is one', async () => {
    fetchMock.mockResolvedValueOnce({ url: 'https://checkout.example/cs_1' });
    await useConsumerCredits().startCheckout('bundle_30', true, '/account/cvs?cv=cv1');
    expect(fetchMock.mock.calls[0]![1].body).toEqual({
      bundleId: 'bundle_30',
      consentAccepted: true,
      returnTo: '/account/cvs?cv=cv1'
    });
  });

  it('clears the balance', async () => {
    fetchMock.mockResolvedValue(CREDITS);
    const credits = useConsumerCredits();
    await credits.loadCredits();
    credits.clearCredits();
    expect(credits.loaded.value).toBe(false);
  });

  it('shows a balance the server just returned, and ignores one before anything loaded', async () => {
    const credits = useConsumerCredits();
    credits.setBalance(3);
    expect(credits.balance.value).toBeNull();
    fetchMock.mockResolvedValue(CREDITS);
    await credits.loadCredits();
    credits.setBalance(3);
    expect(credits.balance.value).toBe(3);
    expect(credits.entries.value).toEqual(CREDITS.entries);
  });

  it('translates errors by reason, then by status', () => {
    const credits = useConsumerCredits();
    const reason = (value: string): object => ({ data: { data: { reason: value } } });
    expect(credits.errorMessage(reason('consent-required'))).toBe(
      't:account.credits.errors.consent-required'
    );
    expect(creditsErrorKey(reason('email-verification-required'))).toBe(
      'account.credits.errors.email-verification-required'
    );
    expect(creditsErrorKey(reason('invalid-bundle'))).toBe('account.credits.errors.invalid-bundle');
    expect(creditsErrorKey({ ...reason('something-else'), statusCode: 429 })).toBe(
      'account.credits.errors.too-many'
    );
    expect(creditsErrorKey({ response: { status: 503 } })).toBe(
      'account.credits.errors.unavailable'
    );
    expect(creditsErrorKey({ statusCode: 401 })).toBe('account.consumer.errors.signed-out');
    expect(creditsErrorKey({ statusCode: 403 })).toBe(
      'account.credits.errors.email-verification-required'
    );
    expect(creditsErrorKey({ statusCode: 400 })).toBe('account.credits.errors.generic');
    expect(creditsErrorKey({ statusCode: 500 })).toBe('account.credits.errors.generic');
    expect(creditsErrorKey(null)).toBe('account.credits.errors.generic');
  });
});
