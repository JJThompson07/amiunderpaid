import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type FakeEvent = { origin: string };
const event = { origin: 'https://www.benchmarkmyrole.com' } as unknown as H3Event;
vi.stubGlobal('getRequestURL', (e: FakeEvent) => new URL(`${e.origin}/api/developer/x`));
const setResponseHeader = vi.fn();
vi.stubGlobal('setResponseHeader', setResponseHeader);
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);

// --- collaborators ------------------------------------------------------------------------------
const requireDeveloper = vi.fn();
const requireCheckoutEnabled = vi.fn();
const readPaidLevel = vi.fn();
const limitByIp = vi.fn();
vi.mock('../../../utils/api/developer', () => ({
  defineDeveloperHandler: <T>(fn: T): T => fn,
  limitByIp,
  readPaidLevel,
  requireCheckoutEnabled,
  requireDeveloper
}));

const getAccount = vi.fn();
vi.mock('../../../utils/api/plans', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getAccount
}));

const sessionsCreate = vi.fn();
const portalCreate = vi.fn();
const subscriptionsRetrieve = vi.fn();
const subscriptionsUpdate = vi.fn();
const sessionsList = vi.fn();
const sessionsExpire = vi.fn();
const sessionsRetrieve = vi.fn();
const subscriptionsList = vi.fn();
const stripe = {
  checkout: {
    sessions: {
      create: sessionsCreate,
      list: sessionsList,
      expire: sessionsExpire,
      retrieve: sessionsRetrieve
    }
  },
  billingPortal: { sessions: { create: portalCreate } },
  subscriptions: {
    list: subscriptionsList,
    retrieve: subscriptionsRetrieve,
    update: subscriptionsUpdate
  }
};
const ensureStripeCustomer = vi.fn();
const priceIdsByLookupKey = vi.fn();
const findPortalConfiguration = vi.fn();
vi.mock('../../../utils/api/billing', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ensureStripeCustomer,
  findPortalConfiguration,
  getStripe: (): unknown => stripe,
  priceIdsByLookupKey
}));

// What ending a subscription does is tested in server/utils/api/tests/failedPayment.spec.ts
const endFailedSubscription = vi.fn();
// which subscriptions count is the real rule; ending one is tested in failedPayment.spec.ts
vi.mock('../../../utils/api/failedPayment', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  endFailedSubscription
}));

type Handler = (event: H3Event) => Promise<unknown>;
const load = async (path: string): Promise<Handler> =>
  ((await import(path)) as { default: Handler }).default;
const checkout = await load('../checkout.post');
const billingPortal = await load('../billing-portal.post');
const changeLevel = await load('../change-level.post');

const account = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  uid: 'u1',
  plan: 'free',
  activeKeyCount: 1,
  stripeCustomerId: null,
  subscriptionId: null,
  status: null,
  ...overrides
});

beforeEach(() => {
  vi.clearAllMocks();
  requireCheckoutEnabled.mockReturnValue(undefined);
  requireDeveloper.mockResolvedValue({ uid: 'u1', emailVerified: true, email: 'dev@example.com' });
  readPaidLevel.mockResolvedValue('hobby_15k');
  getAccount.mockResolvedValue(account());
  ensureStripeCustomer.mockResolvedValue('cus_new');
  subscriptionsList.mockResolvedValue({ data: [] });
  endFailedSubscription.mockResolvedValue({ ended: false, latest: { status: 'unpaid' } });
  sessionsList.mockResolvedValue({ data: [] });
  sessionsExpire.mockResolvedValue({ status: 'expired' });
  priceIdsByLookupKey.mockImplementation(async (_client: unknown, keys: string[]) =>
    Object.fromEntries(keys.map((key) => [key, `price_${key}`]))
  );
});

it.each([
  ['checkout', (): Promise<unknown> => checkout(event)],
  ['billing-portal', (): Promise<unknown> => billingPortal(event)],
  ['change-level', (): Promise<unknown> => changeLevel(event)]
])('%s is rate limited per IP before it calls Stripe', async (_label, call) => {
  limitByIp.mockRejectedValueOnce(Object.assign(new Error('slow down'), { statusCode: 429 }));
  await expect(call()).rejects.toMatchObject({ statusCode: 429 });
  expect(limitByIp).toHaveBeenCalledWith(event, 'billing');
  expect(sessionsCreate).not.toHaveBeenCalled();
  expect(portalCreate).not.toHaveBeenCalled();
  expect(subscriptionsUpdate).not.toHaveBeenCalled();
});

describe('POST /api/developer/checkout', () => {
  // 00:00 UTC on 16 December: 16 of 31 days left, so Hobby 15k (£10) prorates to 516p
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-16T00:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const JANUARY_1 = Date.UTC(2027, 0, 1) / 1000;

  it('opens a subscription Checkout with the base and overage prices, renewing on the 1st', async () => {
    sessionsCreate.mockResolvedValue({ url: 'https://checkout.stripe.com/c/1' });
    expect(await checkout(event)).toEqual({ url: 'https://checkout.stripe.com/c/1' });
    expect(priceIdsByLookupKey).toHaveBeenCalledWith(stripe, [
      'bmr_api_hobby_15k',
      'bmr_api_overage'
    ]);
    const metadata = { product: 'bmr_api', uid: 'u1', plan: 'hobby_15k' };
    expect(sessionsCreate).toHaveBeenCalledWith({
      mode: 'subscription',
      line_items: [
        { price: 'price_bmr_api_hobby_15k', quantity: 1 },
        { price: 'price_bmr_api_overage' }
      ],
      customer: 'cus_new',
      client_reference_id: 'u1',
      metadata,
      subscription_data: {
        metadata: { ...metadata, startPlan: 'hobby_15k' },
        billing_cycle_anchor: JANUARY_1,
        proration_behavior: 'create_prorations'
      },
      expires_at: Date.UTC(2026, 11, 16, 1) / 1000,
      success_url: 'https://www.benchmarkmyrole.com/dashboard?checkout=success',
      cancel_url: 'https://www.benchmarkmyrole.com/pricing?checkout=cancelled'
    });
  });

  it('charges nothing now when the pro-rata charge is under £1, deferring £1 to the 1st', async () => {
    // 29 December: Hobby 5k (£5) prorates to 48p
    vi.setSystemTime(new Date('2026-12-29T00:00:00Z'));
    readPaidLevel.mockResolvedValue('hobby_5k');
    sessionsCreate.mockResolvedValue({ url: 'u' });
    await checkout(event);
    const params = sessionsCreate.mock.calls[0]![0];
    expect(params.line_items).toEqual([
      { price: 'price_bmr_api_hobby_5k', quantity: 1 },
      { price: 'price_bmr_api_overage' }
    ]);
    expect(params.subscription_data).toEqual({
      metadata: {
        product: 'bmr_api',
        uid: 'u1',
        plan: 'hobby_5k',
        startPlan: 'hobby_5k',
        minimum: 'deferred'
      },
      billing_cycle_anchor: JANUARY_1,
      proration_behavior: 'none'
    });
  });

  it('expires the session an hour on, or a minute before the 1st if sooner', async () => {
    sessionsCreate.mockResolvedValue({ url: 'u' });
    await checkout(event);
    expect(sessionsCreate.mock.calls[0]![0].expires_at).toBe(Date.UTC(2026, 11, 16, 1) / 1000);
    vi.setSystemTime(new Date('2026-12-31T23:20:00Z'));
    await checkout(event);
    expect(sessionsCreate.mock.calls[1]![0].expires_at).toBe(JANUARY_1 - 60);
  });

  it("pauses in a month's last 35 minutes, before calling Stripe", async () => {
    // Stripe rejects an anchor more than a month away, and a session lasts 30 minutes at least
    vi.setSystemTime(new Date('2026-12-31T23:30:00Z'));
    await expect(checkout(event)).rejects.toMatchObject({
      statusCode: 503,
      data: { reason: 'billing-rollover' }
    });
    // retry at 00:00 UTC, 30 minutes on
    expect(setResponseHeader).toHaveBeenCalledWith(event, 'Retry-After', 1800);
    expect(priceIdsByLookupKey).not.toHaveBeenCalled();
    expect(sessionsCreate).not.toHaveBeenCalled();

    // 35 minutes before is still open
    vi.setSystemTime(new Date('2026-12-31T23:25:00Z'));
    sessionsCreate.mockResolvedValue({ url: 'u' });
    await checkout(event);
    expect(sessionsCreate.mock.calls[0]![0].expires_at).toBe(JANUARY_1 - 60);
  });

  it('reuses an existing Stripe customer', async () => {
    getAccount.mockResolvedValue(account({ stripeCustomerId: 'cus_1' }));
    sessionsCreate.mockResolvedValue({ url: 'u' });
    await checkout(event);
    expect(ensureStripeCustomer).not.toHaveBeenCalled();
    expect(sessionsCreate.mock.calls[0]![0]).toMatchObject({ customer: 'cus_1' });
    expect(sessionsCreate.mock.calls[0]![0]).not.toHaveProperty('customer_email');
  });

  // audit C5: one customer, one subscription and one open session per account
  it('creates and stores the customer first when the account has none', async () => {
    sessionsCreate.mockResolvedValue({ url: 'u' });
    await checkout(event);
    expect(ensureStripeCustomer).toHaveBeenCalledWith(stripe, 'u1', 'dev@example.com');
    expect(sessionsCreate.mock.calls[0]![0]).toMatchObject({ customer: 'cus_new' });
  });

  it('creates the customer without an email when the token has none', async () => {
    requireDeveloper.mockResolvedValue({ uid: 'u1', emailVerified: true, email: null });
    sessionsCreate.mockResolvedValue({ url: 'u' });
    await checkout(event);
    expect(ensureStripeCustomer).toHaveBeenCalledWith(stripe, 'u1', null);
    expect(sessionsCreate.mock.calls[0]![0]).not.toHaveProperty('customer_email');
  });

  it.each(['active', 'trialing', 'past_due', 'incomplete'])(
    "409s when the customer already has a subscription that's %s",
    async (status) => {
      subscriptionsList.mockResolvedValue({
        data: [
          { id: 'sub_9', status: 'canceled' },
          { id: 'sub_1', status }
        ]
      });
      await expect(checkout(event)).rejects.toMatchObject({ statusCode: 409 });
      expect(subscriptionsList).toHaveBeenCalledWith({
        customer: 'cus_new',
        status: 'all',
        limit: 100
      });
      expect(sessionsCreate).not.toHaveBeenCalled();
    }
  );

  it('ends an unpaid subscription the webhook never ended, and goes ahead', async () => {
    subscriptionsList.mockResolvedValue({
      data: [
        { id: 'sub_1', status: 'unpaid' },
        { id: 'sub_2', status: 'canceled' }
      ]
    });
    endFailedSubscription.mockResolvedValue({
      ended: true,
      latest: { id: 'sub_1', status: 'unpaid' }
    });
    sessionsCreate.mockResolvedValue({ url: 'u' });
    expect(await checkout(event)).toEqual({ url: 'u' });
    expect(endFailedSubscription).toHaveBeenCalledTimes(1);
    // not the failed-payment comment, so its deleted event sends no "moved to Free" mid-upgrade
    expect(endFailedSubscription).toHaveBeenCalledWith(stripe, 'sub_1', {
      comment: 'bmr:replaced_at_checkout'
    });
    // last, once nothing else can refuse the upgrade
    expect(endFailedSubscription.mock.invocationCallOrder[0]).toBeGreaterThan(
      priceIdsByLookupKey.mock.invocationCallOrder[0]!
    );
    expect(endFailedSubscription.mock.invocationCallOrder[0]).toBeLessThan(
      sessionsCreate.mock.invocationCallOrder[0]!
    );
  });

  it('409s on an unpaid subscription that turns out to have been paid since', async () => {
    subscriptionsList.mockResolvedValue({ data: [{ id: 'sub_1', status: 'unpaid' }] });
    endFailedSubscription.mockResolvedValue({ ended: false, latest: { status: 'active' } });
    await expect(checkout(event)).rejects.toMatchObject({ statusCode: 409 });
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it('also ends one Stripe cancelled for failed payment, whose invoice is still open', async () => {
    subscriptionsList.mockResolvedValue({
      data: [
        { id: 'sub_1', status: 'canceled', cancellation_details: { reason: 'payment_failed' } },
        {
          id: 'sub_2',
          status: 'canceled',
          cancellation_details: { reason: 'cancellation_requested' }
        }
      ]
    });
    endFailedSubscription.mockResolvedValue({ ended: true, latest: { status: 'canceled' } });
    await checkout(event);
    expect(endFailedSubscription).toHaveBeenCalledTimes(1);
    expect(endFailedSubscription).toHaveBeenCalledWith(stripe, 'sub_1', {
      comment: 'bmr:replaced_at_checkout'
    });
  });

  it('leaves an unpaid subscription alone when the upgrade is refused', async () => {
    subscriptionsList.mockResolvedValue({
      data: [
        { id: 'sub_1', status: 'unpaid' },
        { id: 'sub_2', status: 'active' }
      ]
    });
    await expect(checkout(event)).rejects.toMatchObject({ statusCode: 409 });
    expect(endFailedSubscription).not.toHaveBeenCalled();
  });

  it('goes ahead when the unpaid subscription was cancelled for another reason since', async () => {
    subscriptionsList.mockResolvedValue({ data: [{ id: 'sub_1', status: 'unpaid' }] });
    endFailedSubscription.mockResolvedValue({ ended: false, latest: { status: 'canceled' } });
    sessionsCreate.mockResolvedValue({ url: 'u' });
    expect(await checkout(event)).toEqual({ url: 'u' });
  });

  it('goes ahead when every earlier subscription has ended', async () => {
    subscriptionsList.mockResolvedValue({
      data: [
        { id: 'sub_1', status: 'canceled' },
        { id: 'sub_2', status: 'incomplete_expired' }
      ]
    });
    sessionsCreate.mockResolvedValue({ url: 'u' });
    expect(await checkout(event)).toEqual({ url: 'u' });
  });

  it("expires the customer's open sessions before opening a new one", async () => {
    sessionsList.mockResolvedValue({ data: [{ id: 'cs_a' }, { id: 'cs_b' }] });
    sessionsCreate.mockResolvedValue({ url: 'u' });
    await checkout(event);
    expect(sessionsList).toHaveBeenCalledWith({ customer: 'cus_new', status: 'open', limit: 100 });
    expect(sessionsExpire.mock.calls).toEqual([['cs_a'], ['cs_b']]);
    expect(sessionsExpire.mock.invocationCallOrder[1]).toBeLessThan(
      sessionsCreate.mock.invocationCallOrder[0]!
    );
  });

  it('carries on when another request expired the session first', async () => {
    sessionsList.mockResolvedValue({ data: [{ id: 'cs_a' }] });
    sessionsExpire.mockRejectedValue(new Error('already expired'));
    sessionsRetrieve.mockResolvedValue({ id: 'cs_a', status: 'expired' });
    sessionsCreate.mockResolvedValue({ url: 'u' });
    expect(await checkout(event)).toEqual({ url: 'u' });
  });

  it('409s when the other tab completed its session in the meantime', async () => {
    sessionsList.mockResolvedValue({ data: [{ id: 'cs_a' }] });
    sessionsExpire.mockRejectedValue(new Error('session is complete'));
    sessionsRetrieve.mockResolvedValue({ id: 'cs_a', status: 'complete' });
    await expect(checkout(event)).rejects.toMatchObject({ statusCode: 409 });
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it('fails when a session it could not expire is still open', async () => {
    sessionsList.mockResolvedValue({ data: [{ id: 'cs_a' }] });
    sessionsExpire.mockRejectedValue(new Error('Stripe is down'));
    sessionsRetrieve.mockResolvedValue({ id: 'cs_a', status: 'open' });
    await expect(checkout(event)).rejects.toThrow('Stripe is down');
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it('opens no session when Stripe fails on the way (the handler wrapper answers 503)', async () => {
    sessionsList.mockRejectedValue(new Error('Stripe is down'));
    await expect(checkout(event)).rejects.toThrow('Stripe is down');
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it('403s while checkout is switched off, before anything else', async () => {
    requireCheckoutEnabled.mockImplementation(() => {
      throw Object.assign(new Error('off'), { statusCode: 403 });
    });
    await expect(checkout(event)).rejects.toMatchObject({ statusCode: 403 });
    expect(requireDeveloper).not.toHaveBeenCalled();
  });

  it('403s an unverified email', async () => {
    requireDeveloper.mockResolvedValue({ uid: 'u1', emailVerified: false, email: null });
    await expect(checkout(event)).rejects.toMatchObject({ statusCode: 403 });
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it('404s without an account, and 409s an account already on a plan', async () => {
    getAccount.mockResolvedValue(null);
    await expect(checkout(event)).rejects.toMatchObject({ statusCode: 404 });
    getAccount.mockResolvedValue(account({ plan: 'hobby_5k' }));
    await expect(checkout(event)).rejects.toMatchObject({ statusCode: 409 });
    expect(sessionsCreate).not.toHaveBeenCalled();
  });
});

describe('POST /api/developer/billing-portal', () => {
  it("opens the API's portal configuration for the account's customer", async () => {
    getAccount.mockResolvedValue(account({ plan: 'hobby_5k', stripeCustomerId: 'cus_1' }));
    findPortalConfiguration.mockResolvedValue('bpc_api');
    portalCreate.mockResolvedValue({ url: 'https://billing.stripe.com/p/1' });
    expect(await billingPortal(event)).toEqual({ url: 'https://billing.stripe.com/p/1' });
    expect(portalCreate).toHaveBeenCalledWith({
      customer: 'cus_1',
      configuration: 'bpc_api',
      return_url: 'https://www.benchmarkmyrole.com/dashboard'
    });
  });

  it('404s an account with no Stripe customer', async () => {
    await expect(billingPortal(event)).rejects.toMatchObject({ statusCode: 404 });
    getAccount.mockResolvedValue(null);
    await expect(billingPortal(event)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('fails (503 via the wrapper) when the portal configuration is missing', async () => {
    getAccount.mockResolvedValue(account({ stripeCustomerId: 'cus_1' }));
    findPortalConfiguration.mockResolvedValue(null);
    await expect(billingPortal(event)).rejects.toThrow('configuration missing');
    expect(portalCreate).not.toHaveBeenCalled();
  });
});

describe('POST /api/developer/change-level', () => {
  const subscription = {
    id: 'sub_1',
    status: 'active',
    items: {
      data: [
        { id: 'si_overage', price: { lookup_key: 'bmr_api_overage' } },
        { id: 'si_base', price: { lookup_key: 'bmr_api_hobby_5k' } }
      ]
    }
  };

  // 00:00 UTC on 16 December: 16 of 31 days left
  const DEC_16 = Date.UTC(2026, 11, 16) / 1000;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(DEC_16 * 1000));
    getAccount.mockResolvedValue(account({ plan: 'hobby_5k', subscriptionId: 'sub_1' }));
    subscriptionsRetrieve.mockResolvedValue(subscription);
    subscriptionsUpdate.mockResolvedValue({});
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['up within Hobby', 'hobby_15k'],
    ['from Hobby to Team', 'team_50k']
  ])('moves %s by swapping only the base item, paying the proration now', async (_label, plan) => {
    readPaidLevel.mockResolvedValue(plan);
    expect(await changeLevel(event)).toEqual({ plan, changed: true });
    expect(subscriptionsUpdate).toHaveBeenCalledWith('sub_1', {
      items: [{ id: 'si_base', price: `price_bmr_api_${plan}` }],
      proration_date: DEC_16,
      proration_behavior: 'always_invoice',
      payment_behavior: 'error_if_incomplete',
      metadata: {
        product: 'bmr_api',
        uid: 'u1',
        plan,
        fromPlan: 'hobby_5k',
        proratedAt: String(DEC_16)
      }
    });
  });

  it('defers an upgrade whose proration is under £1: nothing now, £1 on the 1st', async () => {
    // 30 December 00:00, 2 of 31 days left: hobby_15k -> hobby_30k (£10 -> £15) would be
    // itemised as 97p remaining less 65p unused = 32p
    vi.setSystemTime(new Date('2026-12-30T00:00:00Z'));
    getAccount.mockResolvedValue(account({ plan: 'hobby_15k', subscriptionId: 'sub_1' }));
    subscriptionsRetrieve.mockResolvedValue(onLevel('hobby_15k'));
    readPaidLevel.mockResolvedValue('hobby_30k');
    const proratedAt = Date.UTC(2026, 11, 30) / 1000;
    await changeLevel(event);
    expect(priceIdsByLookupKey).toHaveBeenCalledWith(stripe, [
      'bmr_api_hobby_30k',
      'bmr_api_minimum'
    ]);
    expect(subscriptionsUpdate).toHaveBeenCalledWith('sub_1', {
      items: [{ id: 'si_base', price: 'price_bmr_api_hobby_30k' }],
      proration_behavior: 'none',
      add_invoice_items: [{ price: 'price_bmr_api_minimum' }],
      metadata: {
        product: 'bmr_api',
        uid: 'u1',
        plan: 'hobby_30k',
        fromPlan: 'hobby_15k',
        proratedAt: String(proratedAt)
      }
    });
  });

  const onLevel = (level: string): typeof subscription => ({
    ...subscription,
    items: {
      data: [
        subscription.items.data[0]!,
        { id: 'si_base', price: { lookup_key: `bmr_api_${level}` } }
      ]
    }
  });

  it('moves down, leaving the credit for the next invoice', async () => {
    getAccount.mockResolvedValue(account({ plan: 'team_100k', subscriptionId: 'sub_1' }));
    subscriptionsRetrieve.mockResolvedValue(onLevel('team_100k'));
    readPaidLevel.mockResolvedValue('team_50k');
    expect(await changeLevel(event)).toEqual({ plan: 'team_50k', changed: true });
    expect(subscriptionsUpdate).toHaveBeenCalledWith('sub_1', {
      items: [{ id: 'si_base', price: 'price_bmr_api_team_50k' }],
      proration_date: DEC_16,
      proration_behavior: 'create_prorations',
      metadata: {
        product: 'bmr_api',
        uid: 'u1',
        plan: 'team_50k',
        fromPlan: 'team_100k',
        proratedAt: String(DEC_16)
      }
    });
  });

  it("compares against the subscription's level, not the account's before the webhook lands", async () => {
    // downgraded team_50k -> hobby_5k a moment ago; the account still says team_50k
    getAccount.mockResolvedValue(account({ plan: 'team_50k', subscriptionId: 'sub_1' }));
    readPaidLevel.mockResolvedValue('hobby_15k');
    await changeLevel(event);
    expect(subscriptionsUpdate).toHaveBeenCalledWith(
      'sub_1',
      expect.objectContaining({
        proration_behavior: 'always_invoice',
        payment_behavior: 'error_if_incomplete'
      })
    );

    // and a level the account hasn't caught up to yet is still "no change"
    subscriptionsUpdate.mockClear();
    readPaidLevel.mockResolvedValue('hobby_5k');
    expect(await changeLevel(event)).toEqual({ plan: 'hobby_5k', changed: false });
    expect(subscriptionsUpdate).not.toHaveBeenCalled();
  });

  it('402s a declined upgrade payment, leaving the level as it was', async () => {
    subscriptionsUpdate.mockRejectedValue(
      Object.assign(new Error('card_declined'), { type: 'StripeCardError' })
    );
    await expect(changeLevel(event)).rejects.toMatchObject({ statusCode: 402 });
  });

  it('passes any other Stripe failure to the wrapper', async () => {
    subscriptionsUpdate.mockRejectedValue(new Error('api down'));
    await expect(changeLevel(event)).rejects.toThrow('api down');
  });

  it.each(['past_due', 'unpaid', 'incomplete'])(
    '409s a %s subscription without touching it',
    async (status) => {
      subscriptionsRetrieve.mockResolvedValue({ ...subscription, status });
      await expect(changeLevel(event)).rejects.toMatchObject({ statusCode: 409 });
      expect(subscriptionsUpdate).not.toHaveBeenCalled();
    }
  );

  it('does nothing for the current level', async () => {
    readPaidLevel.mockResolvedValue('hobby_5k');
    expect(await changeLevel(event)).toEqual({ plan: 'hobby_5k', changed: false });
    expect(subscriptionsUpdate).not.toHaveBeenCalled();
  });

  it.each([
    ['Free', account()],
    ['Enterprise', account({ plan: 'enterprise' })],
    ['a paid level without a subscription', account({ plan: 'hobby_5k' })],
    ['no account', null]
  ])('409s %s', async (_label, value) => {
    getAccount.mockResolvedValue(value);
    await expect(changeLevel(event)).rejects.toMatchObject({ statusCode: 409 });
    expect(subscriptionsUpdate).not.toHaveBeenCalled();
  });

  it('400s an unknown level (readPaidLevel refuses it)', async () => {
    readPaidLevel.mockRejectedValue(Object.assign(new Error('pick'), { statusCode: 400 }));
    await expect(changeLevel(event)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('403s while checkout is switched off', async () => {
    requireCheckoutEnabled.mockImplementation(() => {
      throw Object.assign(new Error('off'), { statusCode: 403 });
    });
    await expect(changeLevel(event)).rejects.toMatchObject({ statusCode: 403 });
  });

  it('fails when the subscription has no base item', async () => {
    subscriptionsRetrieve.mockResolvedValue({ id: 'sub_1', status: 'active', items: { data: [] } });
    await expect(changeLevel(event)).rejects.toThrow('no API base item');
    expect(subscriptionsUpdate).not.toHaveBeenCalled();
  });
});
