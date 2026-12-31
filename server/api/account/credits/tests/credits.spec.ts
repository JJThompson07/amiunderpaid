// cspell:ignore Faccount Fcvs Ddeepest
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

// --- h3 globals over a fake event ---------------------------------------------------------------
type FakeEvent = { headers: Record<string, string>; query: Record<string, unknown>; body: unknown };
const fakeEvent = (body: unknown = {}, query: Record<string, unknown> = {}): FakeEvent => ({
  headers: {},
  query,
  body
});
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

let enabled: unknown = true;
let usEnabled: unknown = true;
let taxEnabled: unknown = false;
vi.stubGlobal('useRuntimeConfig', () => ({
  public: {
    consumerAccountsEnabled: enabled,
    usAccountsEnabled: usEnabled,
    consumerCreditsTaxEnabled: taxEnabled
  }
}));
vi.stubGlobal('setResponseHeader', (e: FakeEvent, name: string, value: string) => {
  e.headers[name] = value;
});
vi.stubGlobal('getQuery', (e: FakeEvent) => e.query);
vi.stubGlobal('readBody', async (e: FakeEvent) => {
  if (e.body instanceof Error) {
    throw e.body;
  }
  return e.body;
});
vi.stubGlobal('getRequestURL', () => new URL('https://www.amiunderpaid.co.uk/api/account/credits'));
vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

// --- collaborators: the real switch check, everything behind it faked ---------------------------
const requireConsumer = vi.fn();
const limitConsumerByIp = vi.fn();
const limitConsumerByUser = vi.fn();
const getConsumerAccount = vi.fn();
vi.mock('../../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  defineConsumerHandler: <T>(fn: T): T => fn,
  getConsumerAccount,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer
}));
const getConsumerCredits = vi.fn();
vi.mock('../../../../utils/consumer/credits', () => ({ getConsumerCredits }));
const pricesList = vi.fn();
const sessionsCreate = vi.fn();
const getConsumerStripe = vi.fn(() => ({
  prices: { list: pricesList },
  checkout: { sessions: { create: sessionsCreate } }
}));
vi.mock('../../../../utils/consumer/stripe', () => ({ getConsumerStripe }));
vi.mock('../../../../utils/firebase', () => ({ useAdminFirestore: vi.fn() }));

type Handler = { default: (e: H3Event) => Promise<unknown> };
const read = ((await import('../index.get')) as Handler).default;
const checkout = ((await import('../checkout.post')) as Handler).default;

const CREDITS = {
  balance: 10,
  gauge: { full: 10 },
  entries: [],
  checkoutFulfilled: null,
  currency: 'GBP',
  toolCosts: { define_your_path: 1 }
};
const LONDON = {
  uid: 'u1',
  country: 'uk',
  locationGss: 'E12000007',
  homeLocationGss: null,
  liveWhereYouWork: true
};
const CALIFORNIA = { ...LONDON, country: 'usa', locationGss: 'US-CA' };
const httpError = (statusCode: number): Error => Object.assign(new Error('x'), { statusCode });
const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);

beforeEach(() => {
  vi.clearAllMocks();
  enabled = true;
  usEnabled = true;
  taxEnabled = false;
  requireConsumer.mockResolvedValue({ uid: 'u1', emailVerified: true, email: 'sam@example.com' });
  getConsumerAccount.mockResolvedValue(LONDON);
  getConsumerCredits.mockResolvedValue(CREDITS);
  pricesList.mockResolvedValue({ data: [{ id: 'price_100' }] });
  sessionsCreate.mockResolvedValue({ id: 'cs_test_1', url: 'https://checkout.example/cs_test_1' });
});

describe('GET /api/account/credits', () => {
  it('answers 404 with the switch off, before any limit or auth', async () => {
    enabled = false;
    await expect(read(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 404 });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
    expect(requireConsumer).not.toHaveBeenCalled();
  });

  it("returns the caller's credits, never cached, passing the session id through", async () => {
    const event = fakeEvent(undefined, { sessionId: 'cs_test_1' });
    await expect(read(asEvent(event))).resolves.toEqual(CREDITS);
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'creditsRead');
    expect(getConsumerCredits).toHaveBeenCalledWith('u1', {
      email: 'sam@example.com',
      emailVerified: true,
      checkoutSessionId: 'cs_test_1'
    });
    expect(event.headers['Cache-Control']).toBe('private, no-store');
  });

  it('passes a 429 through before auth, and a 401 before any store work', async () => {
    limitConsumerByIp.mockRejectedValueOnce(httpError(429));
    await expect(read(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 429 });
    expect(requireConsumer).not.toHaveBeenCalled();
    requireConsumer.mockRejectedValueOnce(httpError(401));
    await expect(read(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 401 });
    expect(getConsumerCredits).not.toHaveBeenCalled();
  });
});

describe('POST /api/account/credits/checkout', () => {
  const body = (overrides: Record<string, unknown> = {}): FakeEvent =>
    fakeEvent({ bundleId: 'bundle_100', consentAccepted: true, ...overrides });

  it('starts a checkout for the server-defined bundle and returns its url', async () => {
    await expect(checkout(asEvent(body()))).resolves.toEqual({
      url: 'https://checkout.example/cs_test_1'
    });
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'creditsCheckout');
    expect(limitConsumerByUser).toHaveBeenCalledWith(expect.anything(), 'u1', 'creditsCheckout');
    expect(pricesList).toHaveBeenCalledWith({
      lookup_keys: ['ami_credits_100'],
      active: true,
      limit: 1
    });
    const metadata = { product: 'ami_credits', uid: 'u1', bundleId: 'bundle_100', credits: '100' };
    expect(sessionsCreate).toHaveBeenCalledWith({
      mode: 'payment',
      line_items: [{ price: 'price_100', quantity: 1 }],
      customer_email: 'sam@example.com',
      client_reference_id: 'u1',
      adaptive_pricing: { enabled: false },
      metadata: { ...metadata, consentAccepted: 'true' },
      payment_intent_data: { metadata },
      success_url:
        'https://www.amiunderpaid.co.uk/account/credits?checkout=success&session_id={CHECKOUT_SESSION_ID}',
      cancel_url: 'https://www.amiunderpaid.co.uk/account/credits?checkout=cancelled'
    });
  });

  it('brings the user back to the account page they topped up from', async () => {
    await checkout(asEvent(body({ returnTo: '/account/cvs?cv=cv1&depth=deepest' })));
    const back = '&returnTo=%2Faccount%2Fcvs%3Fcv%3Dcv1%26depth%3Ddeepest';
    expect(sessionsCreate.mock.calls[0]![0]).toMatchObject({
      success_url: `https://www.amiunderpaid.co.uk/account/credits?checkout=success&session_id={CHECKOUT_SESSION_ID}${back}`,
      cancel_url: `https://www.amiunderpaid.co.uk/account/credits?checkout=cancelled${back}`
    });
  });

  it.each([[null], ['']])('treats a return path of %j as none', async (returnTo) => {
    await checkout(asEvent(body({ returnTo })));
    expect(sessionsCreate.mock.calls[0]![0].cancel_url).toBe(
      'https://www.amiunderpaid.co.uk/account/credits?checkout=cancelled'
    );
  });

  it.each([
    ['https://evil.test'],
    ['//evil.test'],
    ['/salary/nurse/uk'],
    ['/account/credits'],
    ['/account/login'],
    [42]
  ])('answers 400 for the return path %j, before Stripe', async (returnTo) => {
    await expect(checkout(asEvent(body({ returnTo })))).rejects.toMatchObject({
      statusCode: 400,
      data: { reason: 'invalid-return-path' }
    });
    expect(getConsumerStripe).not.toHaveBeenCalled();
  });

  it('ignores a price or credit count sent in the body', async () => {
    await checkout(asEvent(body({ bundleId: 'bundle_30', credits: 9999, pricePence: 1 })));
    expect(pricesList).toHaveBeenCalledWith(
      expect.objectContaining({ lookup_keys: ['ami_credits_30'] })
    );
    expect(sessionsCreate.mock.calls[0]![0].metadata.credits).toBe('30');
  });

  describe('in dollars, with US sales tax behind its switch (openspec us-credits)', () => {
    const sent = (): Record<string, unknown> => sessionsCreate.mock.calls[0]![0];

    it('charges a US resident in dollars, with no tax while the switch is off', async () => {
      getConsumerAccount.mockResolvedValue(CALIFORNIA);
      await checkout(asEvent(body({ bundleId: 'bundle_30' })));
      expect(pricesList).toHaveBeenCalledWith(
        expect.objectContaining({ lookup_keys: ['ami_credits_30_usd'] })
      );
      expect(sent()).not.toHaveProperty('automatic_tax');
      expect(sent()).not.toHaveProperty('billing_address_collection');
      expect(sent()).toMatchObject({ adaptive_pricing: { enabled: false } });
    });

    it('adds US sales tax for a US resident while the switch is on', async () => {
      taxEnabled = true;
      getConsumerAccount.mockResolvedValue(CALIFORNIA);
      await checkout(asEvent(body({ bundleId: 'bundle_30' })));
      expect(sent()).toMatchObject({
        automatic_tax: { enabled: true },
        billing_address_collection: 'auto',
        adaptive_pricing: { enabled: false }
      });
    });

    it('never taxes pounds, even with the switch on, and follows where the user lives', async () => {
      taxEnabled = true;
      // works in California, lives in the North West: pounds
      getConsumerAccount.mockResolvedValue({
        ...CALIFORNIA,
        liveWhereYouWork: false,
        homeLocationGss: 'E12000002'
      });
      await checkout(asEvent(body({ bundleId: 'bundle_30' })));
      expect(pricesList).toHaveBeenCalledWith(
        expect.objectContaining({ lookup_keys: ['ami_credits_30'] })
      );
      expect(sent()).not.toHaveProperty('automatic_tax');
      // works in London, lives in New York: dollars
      vi.clearAllMocks();
      getConsumerAccount.mockResolvedValue({
        ...LONDON,
        liveWhereYouWork: false,
        homeLocationGss: 'US-NY'
      });
      await checkout(asEvent(body()));
      expect(pricesList).toHaveBeenCalledWith(
        expect.objectContaining({ lookup_keys: ['ami_credits_100_usd'] })
      );
      expect(sent()).toMatchObject({ automatic_tax: { enabled: true } });
    });

    it('charges pounds while US accounts are off', async () => {
      usEnabled = false;
      taxEnabled = true;
      getConsumerAccount.mockResolvedValue(CALIFORNIA);
      await checkout(asEvent(body()));
      expect(pricesList).toHaveBeenCalledWith(
        expect.objectContaining({ lookup_keys: ['ami_credits_100'] })
      );
      expect(sent()).not.toHaveProperty('automatic_tax');
    });

    it('ignores a currency sent in the body', async () => {
      await checkout(asEvent(body({ currency: 'USD' })));
      expect(pricesList).toHaveBeenCalledWith(
        expect.objectContaining({ lookup_keys: ['ami_credits_100'] })
      );
    });

    it('answers an opaque 500 when the dollar price is missing', async () => {
      getConsumerAccount.mockResolvedValue(CALIFORNIA);
      pricesList.mockResolvedValueOnce({ data: [] });
      const error = await checkout(asEvent(body())).catch((e: unknown) => e);
      expect(error).toMatchObject({ statusCode: 500, statusMessage: 'Credits are misconfigured.' });
      expect(errors).toHaveBeenCalledWith(
        'Credits checkout misconfigured: no active price for',
        'ami_credits_100_usd'
      );
    });
  });

  it('answers 404 with the switch off, before anything else', async () => {
    enabled = false;
    await expect(checkout(asEvent(body()))).rejects.toMatchObject({ statusCode: 404 });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
    expect(getConsumerStripe).not.toHaveBeenCalled();
  });

  it.each([
    [{ uid: 'u1', emailVerified: false, email: 'sam@example.com' }],
    [{ uid: 'u1', emailVerified: true, email: null }]
  ])('answers 403 without a verified email (%j)', async (consumer) => {
    requireConsumer.mockResolvedValueOnce(consumer);
    await expect(checkout(asEvent(body()))).rejects.toMatchObject({
      statusCode: 403,
      data: { reason: 'email-verification-required' }
    });
    expect(limitConsumerByUser).not.toHaveBeenCalled();
    expect(getConsumerStripe).not.toHaveBeenCalled();
  });

  it.each([
    [{ consentAccepted: false }, 'consent-required'],
    [{ consentAccepted: 'true' }, 'consent-required'],
    [{ bundleId: 'bundle_9' }, 'invalid-bundle']
  ])('answers 400 for %j', async (overrides, reason) => {
    await expect(checkout(asEvent(body(overrides)))).rejects.toMatchObject({
      statusCode: 400,
      data: { reason }
    });
    expect(getConsumerStripe).not.toHaveBeenCalled();
  });

  it('answers 400 for an unreadable or empty body', async () => {
    await expect(checkout(asEvent(fakeEvent(new Error('bad json'))))).rejects.toMatchObject({
      statusCode: 400,
      data: { reason: 'consent-required' }
    });
    await expect(checkout(asEvent(fakeEvent(null)))).rejects.toMatchObject({ statusCode: 400 });
  });

  it('passes the rate limits and auth failures through', async () => {
    limitConsumerByIp.mockRejectedValueOnce(httpError(429));
    await expect(checkout(asEvent(body()))).rejects.toMatchObject({ statusCode: 429 });
    limitConsumerByUser.mockRejectedValueOnce(httpError(429));
    await expect(checkout(asEvent(body()))).rejects.toMatchObject({ statusCode: 429 });
    requireConsumer.mockRejectedValueOnce(httpError(401));
    await expect(checkout(asEvent(body()))).rejects.toMatchObject({ statusCode: 401 });
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it('answers 404 when the caller has no account', async () => {
    getConsumerAccount.mockResolvedValueOnce(null);
    await expect(checkout(asEvent(body()))).rejects.toMatchObject({ statusCode: 404 });
    expect(getConsumerStripe).not.toHaveBeenCalled();
  });

  it('answers 500 when no key is configured or the price is missing', async () => {
    getConsumerStripe.mockImplementationOnce(() => {
      throw httpError(500);
    });
    await expect(checkout(asEvent(body()))).rejects.toMatchObject({ statusCode: 500 });
    pricesList.mockResolvedValueOnce({ data: [] });
    await expect(checkout(asEvent(body()))).rejects.toMatchObject({
      statusCode: 500,
      statusMessage: 'Credits are misconfigured.'
    });
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it.each([
    ['the price lookup', (): void => void pricesList.mockRejectedValueOnce(new Error('sk_live_x'))],
    [
      'session creation',
      (): void => void sessionsCreate.mockRejectedValueOnce(new Error('api_key=leaked'))
    ],
    [
      'a session with no url',
      (): void => void sessionsCreate.mockResolvedValueOnce({ id: 'cs_1' })
    ],
    ['a thrown string', (): void => void pricesList.mockRejectedValueOnce('down')]
  ])('answers an opaque 503 when %s fails', async (_label, fail) => {
    fail();
    const failure = (await checkout(asEvent(body())).catch((error: unknown) => error)) as {
      statusCode: number;
      statusMessage: string;
    };
    expect(failure.statusCode).toBe(503);
    expect(failure.statusMessage).not.toMatch(/stripe/i);
    expect(String(errors.mock.calls)).not.toContain('leaked');
  });
});
