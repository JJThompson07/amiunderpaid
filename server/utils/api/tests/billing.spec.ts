import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import type Stripe from 'stripe';

const config: { stripeSecretKey?: string } = { stripeSecretKey: 'sk_test_x' };
vi.stubGlobal('useRuntimeConfig', () => config);
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);

const stripeCtor = vi.fn();
vi.mock('stripe', () => ({ default: stripeCtor }));
vi.mock('firebase-admin/firestore', () => ({ getFirestore: vi.fn() }));
const forgetAccount = vi.fn();
vi.mock('../plans', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  forgetAccount
}));

const {
  applyApiBillingEvent,
  baseItem,
  ensureStripeCustomer,
  findPortalConfiguration,
  getStripe,
  isApiBillingEvent,
  isApiInvoiceEvent,
  levelChangeOf,
  levelFromLookupKey,
  priceIdsByLookupKey,
  resetBilling
} = await import('../billing');

// --- a Firestore fake with one transaction -----------------------------------------------------
const docs = new Map<string, Record<string, unknown>>();
const writes: { op: string; path: string; data: unknown; options?: unknown }[] = [];
let concurrentWinner: string | null = null;
// another delivery's write landing between our reads (two Checkout tabs racing, audit C5)
let afterRead: ((path: string, inTransaction: boolean) => void) | null = null;
type DocRef = {
  path: string;
  get: () => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
};
const ref = (path: string): DocRef => ({
  path,
  // a read outside the transaction
  get: async (): ReturnType<DocRef['get']> => {
    const snapshot = { exists: docs.has(path), data: { ...docs.get(path) } };
    afterRead?.(path, false);
    return { exists: snapshot.exists, data: (): Record<string, unknown> => snapshot.data };
  }
});
const db = {
  collection: (name: string): { doc: (id: string) => DocRef } => ({
    doc: (id: string): DocRef => ref(`${name}/${id}`)
  }),
  // Like Firestore: reads after a staged write throw, create() fails on an existing doc, and
  // staged writes only land when the transaction function resolves
  runTransaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
    const staged: typeof writes = [];
    const result = await fn({
      get: async ({
        path
      }: {
        path: string;
      }): Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }> => {
        if (staged.length > 0) {
          throw new Error('Firestore transactions require all reads before all writes.');
        }
        const snapshot = {
          // a concurrent delivery's marker lands after this read but before our create()
          exists: docs.has(path) && path !== concurrentWinner,
          data: docs.has(path) ? { ...docs.get(path) } : undefined
        };
        afterRead?.(path, true);
        return { exists: snapshot.exists, data: (): typeof snapshot.data => snapshot.data };
      },
      set: (r: { path: string }, data: unknown, options: unknown) =>
        staged.push({ op: 'set', path: r.path, data, options }),
      create: (r: { path: string }, data: unknown): void => {
        if (docs.has(r.path)) {
          throw Object.assign(new Error('6 ALREADY_EXISTS: document already exists'), { code: 6 });
        }
        staged.push({ op: 'create', path: r.path, data });
      }
    });
    writes.push(...staged);
    return result;
  }
} as unknown as Firestore;

const subscription = (
  overrides: Partial<Stripe.Subscription> & { lookupKey?: string | null } = {}
): Stripe.Subscription => {
  const { lookupKey = 'bmr_api_hobby_15k', ...rest } = overrides;
  return {
    id: 'sub_1',
    status: 'active',
    metadata: { product: 'bmr_api', uid: 'u1' },
    items: {
      data: [
        { id: 'si_overage', price: { lookup_key: 'bmr_api_overage' } },
        { id: 'si_base', price: { lookup_key: lookupKey } }
      ]
    },
    ...rest
  } as unknown as Stripe.Subscription;
};

// A subscription's items with both periods ending at `end` (seconds)
describe('isApiInvoiceEvent', () => {
  const invoice = (metadata: Record<string, string> | null): unknown => ({
    id: 'in_1',
    parent: metadata === null ? null : { subscription_details: { metadata } }
  });
  it.each([
    ['invoice.paid', invoice({ product: 'bmr_api', uid: 'u1' }), true],
    ['invoice.payment_failed', invoice({ product: 'bmr_api', uid: 'u1' }), true],
    ['invoice.paid', invoice({ userId: 'u1' }), false],
    ['invoice.paid', invoice(null), false],
    // the metadata lives on the invoice's subscription details, not the invoice itself
    ['invoice.paid', { id: 'in_1', metadata: { product: 'bmr_api' } }, false],
    ['customer.subscription.updated', invoice({ product: 'bmr_api' }), false]
  ])('%s with %o → %s', (type, object, expected) => {
    expect(isApiInvoiceEvent(event(type, object) as unknown as Stripe.Event)).toBe(expected);
  });
});

describe('levelChangeOf', () => {
  const lookup = (level: string): unknown => ({ price: { lookup_key: `bmr_api_${level}` } });
  const levelEvent = (from: string, to: string, at: number, previous = from): Stripe.Event =>
    event(
      'customer.subscription.updated',
      {
        metadata: { fromPlan: from, plan: to, proratedAt: String(at) },
        items: { data: [lookup(to), { price: { lookup_key: 'bmr_api_overage' } }] }
      },
      'evt_1',
      { previous_attributes: { items: { data: [lookup(previous)] } } }
    ) as unknown as Stripe.Event;
  const DEC_30 = Date.UTC(2026, 11, 30) / 1000;

  it.each([
    ['an upgrade charged at once', 'hobby_5k', 'hobby_15k', DEC_16, 258, false],
    ['an upgrade under the minimum', 'hobby_15k', 'hobby_30k', DEC_30, 100, true],
    ['a downgrade', 'hobby_15k', 'hobby_5k', DEC_16, -258, false]
  ])('describes %s', (_label, from, to, at, charged, deferred) => {
    expect(levelChangeOf(levelEvent(from, to, at))).toEqual({
      fromPlan: from,
      plan: to,
      at: at * 1000,
      charged,
      deferred
    });
  });

  it('is null for a renewal, another event type, or a change the items contradict', () => {
    expect(levelChangeOf(levelEvent('hobby_5k', 'hobby_5k', DEC_16))).toBeNull();
    expect(
      levelChangeOf({
        ...levelEvent('hobby_5k', 'hobby_15k', DEC_16),
        type: 'customer.subscription.deleted'
      } as Stripe.Event)
    ).toBeNull();
    // stale metadata from an earlier change: the base item didn't move from fromPlan
    expect(levelChangeOf(levelEvent('hobby_5k', 'hobby_15k', DEC_16, 'team_50k'))).toBeNull();
  });
});

const periodItems = (end: number): unknown => ({
  data: [
    { id: 'si_overage', price: { lookup_key: 'bmr_api_overage' }, current_period_end: end },
    { id: 'si_base', price: { lookup_key: 'bmr_api_hobby_15k' }, current_period_end: end }
  ]
});

type ApiEvent = Parameters<typeof applyApiBillingEvent>[0];
// 00:00 UTC on 16 December 2026: 16 of December's 31 days left
const DEC_16 = 1797379200;
const event = (
  type: string,
  object: unknown,
  id = 'evt_1',
  extra: Record<string, unknown> = {}
): ApiEvent => ({ id, type, created: DEC_16, data: { object, ...extra } }) as unknown as ApiEvent;

const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

beforeEach(() => {
  vi.clearAllMocks();
  docs.clear();
  writes.length = 0;
  concurrentWinner = null;
  afterRead = null;
  resetBilling();
  config.stripeSecretKey = 'sk_test_x';
  docs.set('api_accounts/u1', { plan: 'free', subscriptionId: null });
});

describe('getStripe', () => {
  it('builds one client on the pinned API version', () => {
    expect(getStripe()).toBe(getStripe());
    expect(stripeCtor).toHaveBeenCalledTimes(1);
    expect(stripeCtor).toHaveBeenCalledWith('sk_test_x', { apiVersion: '2026-03-25.dahlia' });
  });

  it('500s without a secret key', () => {
    config.stripeSecretKey = undefined;
    expect(() => getStripe()).toThrow(expect.objectContaining({ statusCode: 500 }));
  });
});

describe('lookup keys', () => {
  it.each([
    ['bmr_api_hobby_5k', 'hobby_5k'],
    ['bmr_api_team_100k', 'team_100k'],
    ['bmr_api_overage', null],
    ['bmr_api_free', null],
    ['bmr_api_enterprise', null],
    ['other_hobby_5k', null],
    [null, null],
    [undefined, null]
  ])('%s → %s', (key, level) => {
    expect(levelFromLookupKey(key)).toBe(level);
  });

  it('finds the base item, not the overage item', () => {
    expect(baseItem(subscription())?.id).toBe('si_base');
    expect(baseItem(subscription({ lookupKey: null }))).toBeUndefined();
  });

  it('maps active prices by lookup key, and throws naming any missing', async () => {
    const list = vi.fn().mockResolvedValue({
      data: [
        { id: 'price_a', lookup_key: 'bmr_api_hobby_5k' },
        { id: 'price_x', lookup_key: null }
      ]
    });
    const client = { prices: { list } } as unknown as Stripe;
    await expect(priceIdsByLookupKey(client, ['bmr_api_hobby_5k'])).resolves.toEqual({
      bmr_api_hobby_5k: 'price_a'
    });
    expect(list).toHaveBeenCalledWith({
      lookup_keys: ['bmr_api_hobby_5k'],
      active: true,
      limit: 1
    });
    await expect(
      priceIdsByLookupKey(client, ['bmr_api_hobby_5k', 'bmr_api_overage'])
    ).rejects.toThrow('bmr_api_overage');
  });
});

describe('findPortalConfiguration', () => {
  it("finds the API's configuration once, then caches it", async () => {
    const list = vi.fn().mockResolvedValue({
      data: [
        { id: 'bpc_other', metadata: {} },
        { id: 'bpc_api', metadata: { product: 'bmr_api' } }
      ]
    });
    const client = { billingPortal: { configurations: { list } } } as unknown as Stripe;
    expect(await findPortalConfiguration(client)).toBe('bpc_api');
    expect(await findPortalConfiguration(client)).toBe('bpc_api');
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('is null when none exists, and looks again next time', async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ id: 'bpc_other', metadata: null }] })
      .mockResolvedValueOnce({ data: [{ id: 'bpc_api', metadata: { product: 'bmr_api' } }] });
    const client = { billingPortal: { configurations: { list } } } as unknown as Stripe;
    expect(await findPortalConfiguration(client)).toBeNull();
    // the setup script has run since
    expect(await findPortalConfiguration(client)).toBe('bpc_api');
  });
});

describe('isApiBillingEvent', () => {
  it.each([
    ['checkout.session.completed', { product: 'bmr_api' }, true],
    ['customer.subscription.updated', { product: 'bmr_api' }, true],
    ['customer.subscription.deleted', { product: 'bmr_api' }, true],
    ['customer.subscription.deleted', {}, false],
    ['checkout.session.completed', { userId: 'x' }, false],
    ['checkout.session.completed', null, false],
    ['invoice.paid', { product: 'bmr_api' }, false]
  ])('%s with %o → %s', (type, metadata, expected) => {
    expect(isApiBillingEvent(event(type, { metadata }) as unknown as Stripe.Event)).toBe(expected);
  });
});

describe('applyApiBillingEvent', () => {
  // Stripe's current state of each subscription, which the handler reads back
  const live = new Map<string, Stripe.Subscription>();
  const retrieve = vi.fn(async (id: string) => {
    const found = live.get(id);
    if (!found) {
      throw new Error(`No such subscription: ${id}`);
    }
    return found;
  });
  const invoiceItemsCreate = vi.fn<(params: unknown, options: unknown) => Promise<{ id: string }>>(
    async () => ({ id: 'ii_1' })
  );
  const pricesList = vi.fn(async () => ({
    data: [{ id: 'price_minimum', lookup_key: 'bmr_api_minimum' }]
  }));
  const client = {
    subscriptions: { retrieve },
    invoiceItems: { create: invoiceItemsCreate },
    prices: { list: pricesList }
  } as unknown as Stripe;
  const apply = (e: ApiEvent): ReturnType<typeof applyApiBillingEvent> =>
    applyApiBillingEvent(e, { db, client });

  beforeEach(() => {
    live.clear();
    live.set('sub_1', subscription({ lookupKey: 'bmr_api_hobby_5k', customer: 'cus_1' }));
  });

  const checkout = (
    metadata: Record<string, string> = {},
    extra: Record<string, unknown> = {}
  ): ApiEvent =>
    event('checkout.session.completed', {
      id: 'cs_1',
      customer: 'cus_1',
      subscription: 'sub_1',
      payment_status: 'paid',
      metadata: { product: 'bmr_api', uid: 'u1', plan: 'hobby_5k', ...metadata },
      ...extra
    });

  it('moves a free account onto the purchased level after checkout', async () => {
    expect(await apply(checkout())).toBe('applied');
    expect(retrieve).toHaveBeenCalledWith('sub_1');
    expect(writes).toEqual([
      {
        op: 'set',
        path: 'api_accounts/u1',
        data: {
          plan: 'hobby_5k',
          stripeCustomerId: 'cus_1',
          subscriptionId: 'sub_1',
          status: 'active',
          // £5 × 16/31 = 258p buys 5,000 × 258/500 requests for December
          monthlyAllowance: { '2026-12': 2580 },
          // a new subscription: no "moved to Free" email for an earlier lapsed one
          lapsedSubscription: null
        },
        options: { merge: true }
      },
      {
        op: 'create',
        path: 'stripe_events/evt_1',
        data: { type: 'checkout.session.completed', processedAt: expect.any(String) }
      }
    ]);
    expect(forgetAccount).toHaveBeenCalledWith('u1');
  });

  describe('re-subscribing in the month a plan ended', () => {
    it("adds the new plan's first month to what the earlier plan paid for", async () => {
      // hobby_5k renewed on 1 December, ended, and a new hobby_5k starts on the 16th
      docs.set('api_accounts/u1', {
        plan: 'free',
        subscriptionId: null,
        monthlyAllowance: { '2026-11': 5000, '2026-12': 5000 },
        reportedOverage: { '2026-11': 900, '2026-12': 2000 },
        endedPlan: 'hobby_5k',
        endedMonth: '2026-12'
      });
      await apply(checkout());
      // 5,000 already paid for + 2,580 for the rest of December, so the 5,000 the first plan
      // covered aren't billed again as the new plan's overage; the overage billed so far was the
      // first plan's, kept for the new plan's ceiling
      expect(writes[0]!.data).toMatchObject({
        monthlyAllowance: { '2026-12': 7580 },
        carriedOverage: { '2026-12': 2000 }
      });
    });

    it('carries over a written-off plan the same way (decided 2026-12-05)', async () => {
      // a team_50k renewal failed and the plan lapsed; its December was never paid
      docs.set('api_accounts/u1', {
        plan: 'free',
        subscriptionId: null,
        monthlyAllowance: { '2026-12': 50000 },
        lapsedSubscription: 'sub_old',
        lapsedPlan: 'team_50k',
        lapsedMonth: '2026-12'
      });
      await apply(checkout());
      expect(writes[0]!.data).toMatchObject({ monthlyAllowance: { '2026-12': 52580 } });
      // nothing billed for the month so far
      expect(writes[0]!.data).toMatchObject({ carriedOverage: { '2026-12': 0 } });
    });

    it("counts a plan that ended this month at its full allowance when the month wasn't recorded yet", async () => {
      docs.set('api_accounts/u1', {
        plan: 'free',
        subscriptionId: null,
        endedPlan: 'team_50k',
        endedMonth: '2026-12'
      });
      await apply(checkout());
      expect(writes[0]!.data).toMatchObject({ monthlyAllowance: { '2026-12': 52580 } });
    });

    it('adds to the earlier plan when the update activates the new one, ahead of the checkout', async () => {
      docs.set('api_accounts/u1', {
        plan: 'free',
        subscriptionId: null,
        monthlyAllowance: { '2026-12': 5000 },
        endedPlan: 'hobby_5k',
        endedMonth: '2026-12'
      });
      live.set(
        'sub_1',
        subscription({
          lookupKey: 'bmr_api_hobby_5k',
          customer: 'cus_1',
          start_date: DEC_16,
          metadata: { product: 'bmr_api', uid: 'u1', plan: 'hobby_5k', startPlan: 'hobby_5k' }
        })
      );
      await apply(event('customer.subscription.updated', subscription(), 'evt_activate'));
      expect(writes[0]!.data).toMatchObject({
        subscriptionId: 'sub_1',
        monthlyAllowance: { '2026-12': 7580 }
      });
    });

    it('counts the larger plan when one ended and another lapsed that month, with nothing recorded', async () => {
      docs.set('api_accounts/u1', {
        plan: 'free',
        subscriptionId: null,
        endedPlan: 'hobby_5k',
        endedMonth: '2026-12',
        lapsedPlan: 'team_50k',
        lapsedMonth: '2026-12'
      });
      await apply(checkout());
      expect(writes[0]!.data).toMatchObject({ monthlyAllowance: { '2026-12': 52580 } });
    });

    it.each([
      ['cancelled', { status: 'canceled' }, { endedPlan: 'hobby_5k', endedMonth: '2026-12' }],
      ['unpaid', { status: 'unpaid' }, { lapsedPlan: 'hobby_5k', lapsedMonth: '2026-12' }]
    ] as const)(
      "records a %s plan's end when the new checkout arrives before that plan's own event",
      async (_, fields, record) => {
        docs.set('api_accounts/u1', {
          plan: 'hobby_5k',
          subscriptionId: 'sub_old',
          monthlyAllowance: { '2026-12': 5000 }
        });
        live.set(
          'sub_old',
          subscription({
            id: 'sub_old',
            items: periodItems(Date.UTC(2027, 0, 1) / 1000),
            ...fields
          } as never)
        );
        expect(await apply(checkout())).toBe('applied');
        expect(writes[0]!.data).toMatchObject({
          subscriptionId: 'sub_1',
          monthlyAllowance: { '2026-12': 7580 },
          ...record
        });
        // the new plan is paying: no "moved to Free" email for the old one
        expect(writes[0]!.data).toMatchObject({ lapsedSubscription: null });
      }
    );

    it('counts a lapsed plan at its full allowance when the month was never recorded', async () => {
      docs.set('api_accounts/u1', {
        plan: 'free',
        subscriptionId: null,
        lapsedPlan: 'team_50k',
        lapsedMonth: '2026-12'
      });
      await apply(checkout());
      expect(writes[0]!.data).toMatchObject({ monthlyAllowance: { '2026-12': 52580 } });
    });

    it('replaces a month the hourly run recorded for a plan that ended the month before', async () => {
      // cancelled at the period end (30 November), its deletion applied after the 00:05 run on
      // 1 December had recorded a full December nobody paid for
      docs.set('api_accounts/u1', {
        plan: 'free',
        subscriptionId: null,
        monthlyAllowance: { '2026-12': 5000 },
        endedPlan: 'hobby_5k',
        endedMonth: '2026-11'
      });
      await apply(checkout());
      expect(writes[0]!.data).toMatchObject({ monthlyAllowance: { '2026-12': 2580 } });
    });

    it('keeps no billed overage for a new subscription with nothing carried over', async () => {
      docs.set('api_accounts/u1', {
        plan: 'free',
        subscriptionId: null,
        reportedOverage: { '2026-12': 'lots' }
      });
      await apply(checkout());
      expect(writes[0]!.data).not.toHaveProperty('carriedOverage');
    });

    it('adds nothing for a plan that ended in an earlier month', async () => {
      docs.set('api_accounts/u1', {
        plan: 'free',
        subscriptionId: null,
        monthlyAllowance: { '2026-11': 5000 },
        endedPlan: 'hobby_5k',
        endedMonth: '2026-11'
      });
      await apply(checkout());
      expect(writes[0]!.data).toMatchObject({ monthlyAllowance: { '2026-12': 2580 } });
    });

    it("counts the ended plan's full allowance for a recorded figure below 0", async () => {
      docs.set('api_accounts/u1', {
        plan: 'free',
        subscriptionId: null,
        monthlyAllowance: { '2026-12': -400 },
        endedPlan: 'hobby_5k',
        endedMonth: '2026-12'
      });
      await apply(checkout());
      // an out-of-order level change's figure, whose correcting event will now be ignored as stale
      expect(writes[0]!.data).toMatchObject({ monthlyAllowance: { '2026-12': 7580 } });
    });

    it('adds only once: a later event for the new subscription leaves the month alone', async () => {
      docs.set('api_accounts/u1', {
        plan: 'hobby_5k',
        subscriptionId: 'sub_1',
        monthlyAllowance: { '2026-12': 7580 }
      });
      await apply(checkout());
      expect(writes[0]!.data).not.toHaveProperty('monthlyAllowance');
    });
  });

  it('reads an expanded subscription and customer too', async () => {
    live.set(
      'sub_2',
      subscription({
        id: 'sub_2',
        lookupKey: 'bmr_api_team_50k',
        customer: { id: 'cus_2' } as Stripe.Customer
      })
    );
    await apply(checkout({}, { subscription: { id: 'sub_2' } }));
    expect(writes[0]!.data).toMatchObject({
      plan: 'team_50k',
      stripeCustomerId: 'cus_2',
      subscriptionId: 'sub_2'
    });
  });

  it('leaves the customer id unset when the subscription has none', async () => {
    live.set('sub_1', subscription({ lookupKey: 'bmr_api_team_50k', customer: null as never }));
    await apply(checkout({ plan: 'team_50k' }));
    expect(writes[0]!.data).toEqual({
      plan: 'team_50k',
      subscriptionId: 'sub_1',
      status: 'active',
      monthlyAllowance: { '2026-12': 25800 },
      lapsedSubscription: null
    });
  });

  it("takes the level from the subscription, not the checkout's metadata", async () => {
    await apply(checkout({ plan: 'team_250k' }));
    expect(writes[0]!.data).toMatchObject({ plan: 'hobby_5k' });
  });

  it('changes nothing for a checkout still awaiting an asynchronous payment', async () => {
    expect(await apply(checkout({}, { payment_status: 'unpaid' }))).toBe('ignored');
    expect(retrieve).not.toHaveBeenCalled();
    expect(writes).toEqual([
      expect.objectContaining({ op: 'create', data: expect.objectContaining({ ignored: true }) })
    ]);
    expect(warn).toHaveBeenCalled();
  });

  it('records but ignores a subscription with no recognisable base item', async () => {
    live.set('sub_1', subscription({ lookupKey: 'bmr_api_free' }));
    expect(await apply(checkout())).toBe('ignored');
  });

  it('ignores a checkout without a subscription or uid, or for an unknown account', async () => {
    expect(await apply(checkout({}, { subscription: null }))).toBe('ignored');
    const noUid = event('checkout.session.completed', {
      subscription: 'sub_1',
      payment_status: 'paid',
      metadata: { product: 'bmr_api', plan: 'hobby_5k' }
    });
    retrieve.mockClear();
    expect(await apply(noUid)).toBe('ignored');
    expect(retrieve).not.toHaveBeenCalled();
    docs.clear();
    expect(await apply(checkout())).toBe('ignored');
  });

  it('throws (so Stripe redelivers) when the subscription cannot be read', async () => {
    live.clear();
    await expect(apply(checkout())).rejects.toThrow('No such subscription');
    expect(writes).toEqual([]);
  });

  it('uses the configured Stripe client by default', async () => {
    stripeCtor.mockImplementation(function () {
      return client;
    });
    expect(await applyApiBillingEvent(checkout(), { db })).toBe('applied');
    expect(retrieve).toHaveBeenCalledWith('sub_1');
  });

  it('applies nothing when a concurrent delivery of the same event commits first', async () => {
    docs.set('stripe_events/evt_1', { type: 'checkout.session.completed' });
    concurrentWinner = 'stripe_events/evt_1';
    await expect(apply(checkout())).rejects.toThrow('ALREADY_EXISTS');
    expect(writes).toEqual([]);
    expect(forgetAccount).not.toHaveBeenCalled();
  });

  it('skips an event it has already processed', async () => {
    docs.set('stripe_events/evt_1', { type: 'checkout.session.completed' });
    expect(await apply(checkout())).toBe('duplicate');
    expect(writes).toEqual([]);
    expect(forgetAccount).not.toHaveBeenCalled();
  });

  describe('a deferred minimum charge', () => {
    const deferred = (extra: Partial<Stripe.Subscription> = {}): Stripe.Subscription =>
      subscription({
        lookupKey: 'bmr_api_hobby_5k',
        customer: 'cus_1',
        metadata: { uid: 'u1', plan: 'hobby_5k', startPlan: 'hobby_5k', minimum: 'deferred' },
        ...extra
      });

    it("puts £1 on the 1st's invoice when the account moves onto the subscription", async () => {
      live.set('sub_1', deferred());
      await apply(checkout());
      expect(invoiceItemsCreate).toHaveBeenCalledWith(
        { customer: 'cus_1', subscription: 'sub_1', pricing: { price: 'price_minimum' } },
        { idempotencyKey: 'bmr-minimum-sub_1' }
      );
      expect(pricesList).toHaveBeenCalledWith(
        expect.objectContaining({ lookup_keys: ['bmr_api_minimum'] })
      );
    });

    it('reads the account once before the transaction for both checks', async () => {
      live.set('sub_1', deferred());
      const outsideReads: string[] = [];
      afterRead = (path, inTransaction): void => {
        if (!inTransaction) {
          outsideReads.push(path);
        }
      };
      await apply(checkout());
      expect(invoiceItemsCreate).toHaveBeenCalledTimes(1);
      expect(outsideReads).toEqual(['api_accounts/u1']);
    });

    it('adds it from the activating update too, with the same key, but not once applied', async () => {
      live.set('sub_1', deferred());
      await apply(event('customer.subscription.updated', subscription(), 'evt_activate'));
      expect(invoiceItemsCreate).toHaveBeenCalledTimes(1);
      expect(invoiceItemsCreate.mock.calls[0]![1]).toEqual({ idempotencyKey: 'bmr-minimum-sub_1' });

      // later events for the subscription the account is already on add nothing
      docs.set('api_accounts/u1', { plan: 'hobby_5k', subscriptionId: 'sub_1' });
      await apply(checkout());
      await apply(event('customer.subscription.updated', subscription(), 'evt_later'));
      expect(invoiceItemsCreate).toHaveBeenCalledTimes(1);
    });

    it('adds nothing when the first month was charged at checkout, or for a stale event', async () => {
      live.set('sub_1', subscription({ lookupKey: 'bmr_api_hobby_5k', customer: 'cus_1' }));
      await apply(checkout());
      live.set('sub_1', deferred());
      docs.set('api_accounts/u1', { plan: 'team_50k', subscriptionId: 'sub_new' });
      await apply(event('customer.subscription.updated', subscription(), 'evt_stale'));
      docs.delete('api_accounts/u1');
      await apply(checkout());
      expect(invoiceItemsCreate).not.toHaveBeenCalled();
    });

    it('fails the event, before recording it, when the charge cannot be added', async () => {
      live.set('sub_1', deferred());
      invoiceItemsCreate.mockRejectedValueOnce(new Error('stripe down'));
      await expect(apply(checkout())).rejects.toThrow('stripe down');
      // nothing recorded, so Stripe's redelivery tries again
      expect(writes).toEqual([]);
    });
  });

  describe('out-of-order delivery', () => {
    it('does not revive a cancelled subscription from a late update', async () => {
      docs.set('api_accounts/u1', { plan: 'free', subscriptionId: null });
      live.set('sub_1', subscription({ status: 'canceled' }));
      // the update was sent while active, but arrives after the deletion was applied
      await apply(event('customer.subscription.updated', subscription({ status: 'active' })));
      expect(writes[0]!.data).toEqual({ plan: 'free', subscriptionId: null, status: 'canceled' });
    });

    it('records the first month from the level bought, after a level change got there first', async () => {
      // bought hobby_5k on 16 December, then moved up before the checkout event arrived
      docs.set('api_accounts/u1', { plan: 'hobby_15k', subscriptionId: null });
      live.set('sub_1', subscription({ lookupKey: 'bmr_api_hobby_15k', customer: 'cus_1' }));
      await apply(checkout({ plan: 'hobby_5k' }));
      expect(writes[0]!.data).toMatchObject({ monthlyAllowance: { '2026-12': 2580 } });
    });

    it("doesn't overwrite a month a level change already recorded", async () => {
      docs.set('api_accounts/u1', {
        plan: 'hobby_15k',
        subscriptionId: 'sub_1',
        monthlyAllowance: { '2026-12': 7740 }
      });
      live.set('sub_1', subscription({ lookupKey: 'bmr_api_hobby_15k', customer: 'cus_1' }));
      await apply(checkout({ plan: 'hobby_5k' }));
      expect(writes[0]!.data).not.toHaveProperty('monthlyAllowance');
    });

    it('records the first month from the update that activates it, ahead of the checkout', async () => {
      // an asynchronous payment, or the update simply arriving first
      live.set(
        'sub_1',
        subscription({
          lookupKey: 'bmr_api_hobby_5k',
          customer: 'cus_1',
          start_date: DEC_16,
          metadata: { product: 'bmr_api', uid: 'u1', plan: 'hobby_5k', startPlan: 'hobby_5k' }
        })
      );
      await apply(event('customer.subscription.updated', subscription(), 'evt_activate'));
      expect(writes[0]!.data).toMatchObject({
        plan: 'hobby_5k',
        subscriptionId: 'sub_1',
        monthlyAllowance: { '2026-12': 2580 }
      });

      // the checkout, arriving after, leaves the month alone
      docs.set('api_accounts/u1', {
        plan: 'hobby_5k',
        subscriptionId: 'sub_1',
        monthlyAllowance: { '2026-12': 2580 }
      });
      writes.length = 0;
      await apply(checkout());
      expect(writes[0]!.data).not.toHaveProperty('monthlyAllowance');
    });

    it("takes the level bought from the subscription's startPlan after a level change", async () => {
      live.set(
        'sub_1',
        subscription({
          lookupKey: 'bmr_api_hobby_15k',
          customer: 'cus_1',
          start_date: DEC_16,
          metadata: { uid: 'u1', plan: 'hobby_15k', startPlan: 'hobby_5k' }
        })
      );
      await apply(event('customer.subscription.updated', subscription(), 'evt_activate'));
      expect(writes[0]!.data).toMatchObject({ monthlyAllowance: { '2026-12': 2580 } });
    });

    it('does not undo a level change from a late checkout', async () => {
      docs.set('api_accounts/u1', { plan: 'team_50k', subscriptionId: 'sub_1' });
      live.set('sub_1', subscription({ lookupKey: 'bmr_api_team_50k', customer: 'cus_1' }));
      await apply(checkout({ plan: 'hobby_5k' }));
      expect(writes[0]!.data).toMatchObject({ plan: 'team_50k' });
    });

    it("ignores a late checkout for an ended subscription once there's a newer one", async () => {
      docs.set('api_accounts/u1', { plan: 'team_50k', subscriptionId: 'sub_new' });
      live.set('sub_1', subscription({ status: 'canceled' }));
      expect(await apply(checkout())).toBe('ignored');
    });

    it('lets a paid checkout replace a subscription that has ended', async () => {
      // its cancellation event hasn't landed yet, but Stripe says it's over
      docs.set('api_accounts/u1', { plan: 'hobby_15k', subscriptionId: 'sub_old' });
      live.set('sub_old', subscription({ id: 'sub_old', status: 'canceled' }));
      expect(await apply(checkout())).toBe('applied');
      expect(writes[0]!.data).toMatchObject({ subscriptionId: 'sub_1', plan: 'hobby_5k' });
    });
  });

  // audit C5: a second Checkout tab's subscription, while the account's first is still running
  describe('a duplicate subscription', () => {
    beforeEach(() => {
      docs.set('api_accounts/u1', { plan: 'hobby_15k', subscriptionId: 'sub_first' });
      live.set('sub_first', subscription({ id: 'sub_first', status: 'active' }));
    });

    it.each(['active', 'trialing', 'past_due'])(
      'keeps the first subscription when it is %s, and records the event',
      async (status) => {
        live.set('sub_first', subscription({ id: 'sub_first', status: status as 'active' }));
        expect(await apply(checkout())).toEqual({
          outcome: 'duplicate-subscription',
          kept: 'sub_first'
        });
        expect(writes).toEqual([
          {
            op: 'create',
            path: 'stripe_events/evt_1',
            data: expect.objectContaining({ ignored: true, reason: 'duplicate-subscription' })
          }
        ]);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('duplicate-subscription'));
      }
    );

    it('adds no deferred minimum to the duplicate', async () => {
      live.set(
        'sub_1',
        subscription({
          customer: 'cus_1',
          metadata: { product: 'bmr_api', uid: 'u1', minimum: 'deferred' }
        })
      );
      expect(await apply(checkout())).toMatchObject({ outcome: 'duplicate-subscription' });
      expect(invoiceItemsCreate).not.toHaveBeenCalled();
    });

    describe("when the other tab's checkout lands while this one is being handled", () => {
      beforeEach(() => {
        // the account had no subscription when this delivery first read it
        docs.set('api_accounts/u1', { plan: 'free', subscriptionId: null });
        afterRead = (path, inTransaction): void => {
          if (path === 'api_accounts/u1' && !inTransaction) {
            docs.set(path, { plan: 'hobby_15k', subscriptionId: 'sub_first' });
          }
        };
      });

      it('checks the new subscription and keeps it, instead of overwriting it', async () => {
        expect(await apply(checkout())).toEqual({
          outcome: 'duplicate-subscription',
          kept: 'sub_first'
        });
        expect(retrieve).toHaveBeenCalledWith('sub_first');
        expect(writes).toEqual([
          expect.objectContaining({ op: 'create', path: 'stripe_events/evt_1' })
        ]);
      });

      it('replaces it when Stripe says it has already ended', async () => {
        live.set('sub_first', subscription({ id: 'sub_first', status: 'canceled' }));
        expect(await apply(checkout())).toBe('applied');
        expect(writes[0]!.data).toMatchObject({ subscriptionId: 'sub_1' });
      });

      it('throws, so Stripe redelivers, when the subscription keeps changing', async () => {
        // every read finds a newer subscription than the one just checked
        let n = 0;
        docs.set('api_accounts/u1', { plan: 'hobby_15k', subscriptionId: 'sub_other_0' });
        afterRead = (path): void => {
          if (path === 'api_accounts/u1') {
            n += 1;
            docs.set(path, { plan: 'hobby_15k', subscriptionId: `sub_other_${n}` });
          }
        };
        for (let i = 0; i <= 5; i++) {
          live.set(`sub_other_${i}`, subscription({ id: `sub_other_${i}` }));
        }
        await expect(apply(checkout())).rejects.toThrow('kept changing');
        expect(writes).toEqual([]);
      });
    });

    it('is not handled again on redelivery (it keeps its first, ignored outcome)', async () => {
      docs.set('stripe_events/evt_1', { type: 'checkout.session.completed', ignored: true });
      expect(await apply(checkout())).toBe('ignored');
      expect(writes).toEqual([]);
    });

    it("throws (so Stripe redelivers) when the first subscription can't be read", async () => {
      live.delete('sub_first');
      await expect(apply(checkout())).rejects.toThrow('No such subscription');
      expect(writes).toEqual([]);
    });

    it("is not a duplicate when the checkout is for the account's own subscription", async () => {
      docs.set('api_accounts/u1', { plan: 'hobby_5k', subscriptionId: 'sub_1' });
      expect(await apply(checkout())).toBe('applied');
    });
  });

  describe('subscription updates', () => {
    beforeEach(() => {
      docs.set('api_accounts/u1', { plan: 'hobby_5k', subscriptionId: 'sub_1' });
    });

    const updated = (): ApiEvent => event('customer.subscription.updated', subscription());

    it('sets the level from the base item after a level change', async () => {
      live.set('sub_1', subscription({ lookupKey: 'bmr_api_team_50k' }));
      expect(await apply(updated())).toBe('applied');
      expect(writes[0]!.data).toEqual({
        plan: 'team_50k',
        subscriptionId: 'sub_1',
        status: 'active'
      });
    });

    it('fills in the customer id when no checkout event set it', async () => {
      live.set('sub_1', subscription({ customer: 'cus_9' }));
      await apply(updated());
      expect(writes[0]!.data).toMatchObject({ stripeCustomerId: 'cus_9' });
    });

    it('keeps the level while a payment is past due', async () => {
      live.set('sub_1', subscription({ status: 'past_due' }));
      await apply(updated());
      expect(writes[0]!.data).toMatchObject({ plan: 'hobby_15k', status: 'past_due' });
    });

    it('only records the status of a subscription that has not started', async () => {
      live.set('sub_1', subscription({ status: 'incomplete' }));
      await apply(updated());
      expect(writes[0]!.data).toEqual({ status: 'incomplete' });
    });

    it.each([
      ['unpaid', {}],
      ['canceled', { cancellation_details: { reason: 'payment_failed' } }]
    ] as const)(
      'writes off a %s plan whose payments failed: no ended month, the lapse recorded',
      async (status, fields) => {
        live.set('sub_1', subscription({ status, ...fields } as never));
        await apply(updated());
        expect(writes[0]!.data).toEqual({
          plan: 'free',
          subscriptionId: null,
          status,
          lapsedSubscription: 'sub_1',
          lapsedPlan: 'hobby_5k',
          lapsedMonth: '2026-12'
        });
      }
    );

    it('records a lapse under the month it happened, not a period Stripe has since rolled on to', async () => {
      // applied late: the unpaid subscription's period has moved on to February
      live.set(
        'sub_1',
        subscription({ status: 'unpaid', items: periodItems(Date.UTC(2027, 1, 1) / 1000) } as never)
      );
      await apply(updated());
      expect(writes[0]!.data).toMatchObject({ lapsedMonth: '2026-12' });
    });

    it.each(['canceled', 'incomplete_expired', 'paused'] as const)(
      'drops a %s subscription to free',
      async (status) => {
        live.set('sub_1', subscription({ status }));
        await apply(updated());
        expect(writes[0]!.data).toEqual({
          plan: 'free',
          subscriptionId: null,
          status,
          endedPlan: 'hobby_5k',
          endedMonth: '2026-12'
        });
      }
    );

    it('drops a deleted subscription to free, recording the paid plan and the month it ended', async () => {
      // ended at 00:00 UTC on 1 January: the month it ended in is December
      live.set(
        'sub_1',
        subscription({ status: 'canceled', ended_at: Date.UTC(2027, 0, 1) / 1000 })
      );
      await apply(event('customer.subscription.deleted', subscription({ status: 'canceled' })));
      expect(writes[0]!.data).toEqual({
        plan: 'free',
        subscriptionId: null,
        status: 'canceled',
        endedPlan: 'hobby_5k',
        endedMonth: '2026-12'
      });
    });

    it.each([
      // live mode: processed a few seconds after midnight, still December's period
      [
        'the period end, not when Stripe processed it',
        { ended_at: 1798761602, items: periodItems(1798761600) },
        '2026-12'
      ],
      ['ended_at without a period end', { ended_at: 1798761600 }, '2026-12'],
      ['the event time without either', {}, '2026-12']
    ])('takes the ended month from %s', async (_label, fields, month) => {
      docs.set('api_accounts/u1', { plan: 'hobby_5k', subscriptionId: 'sub_1' });
      live.set('sub_1', subscription({ status: 'canceled', ...fields } as never));
      await apply(event('customer.subscription.deleted', subscription({ status: 'canceled' })));
      expect(writes[0]!.data).toMatchObject({ endedMonth: month });
    });

    it('records no ended plan for an account that was already free', async () => {
      docs.set('api_accounts/u1', { plan: 'free', subscriptionId: 'sub_1' });
      live.set('sub_1', subscription({ status: 'canceled' }));
      await apply(event('customer.subscription.deleted', subscription({ status: 'canceled' })));
      expect(writes[0]!.data).toEqual({ plan: 'free', subscriptionId: null, status: 'canceled' });
    });

    describe('a level change through change-level', () => {
      // The base items before and after, as Stripe sends them (checked in test mode)
      const itemsOn = (level: string | undefined): unknown =>
        subscription({ lookupKey: level ? `bmr_api_${level}` : null }).items;
      const change = (
        metadata: Record<string, string>,
        previous: Record<string, unknown> = { items: itemsOn(metadata.fromPlan) }
      ): ApiEvent =>
        event(
          'customer.subscription.updated',
          subscription({
            lookupKey: `bmr_api_${metadata.plan ?? 'hobby_15k'}`,
            metadata: { product: 'bmr_api', uid: 'u1', ...metadata }
          }),
          'evt_change',
          { previous_attributes: previous }
        );
      const upgrade = { fromPlan: 'hobby_5k', plan: 'hobby_15k', proratedAt: String(DEC_16) };

      beforeEach(() => {
        live.set('sub_1', subscription({ lookupKey: 'bmr_api_hobby_15k' }));
      });

      it("adds an upgrade's share to the month's recorded allowance", async () => {
        docs.set('api_accounts/u1', {
          plan: 'hobby_5k',
          subscriptionId: 'sub_1',
          monthlyAllowance: { '2026-12': 5000 }
        });
        await apply(change(upgrade));
        // charged 258p of the £5 difference: 10,000 × 258/500 more requests
        expect(writes[0]!.data).toMatchObject({ monthlyAllowance: { '2026-12': 10160 } });
      });

      it("starts from the first month's share when the subscription began that month", async () => {
        // hobby_5k from 16 December (2,580), then hobby_15k at once: the same 7,740 as buying it
        live.set('sub_1', subscription({ lookupKey: 'bmr_api_hobby_15k', start_date: DEC_16 }));
        await apply(change(upgrade));
        expect(writes[0]!.data).toMatchObject({ monthlyAllowance: { '2026-12': 7740 } });
      });

      it('ends where it started out of order with nothing recorded for the month yet', async () => {
        // the first minutes of a renewal month, before the hourly run records it
        docs.set('api_accounts/u1', { plan: 'hobby_5k', subscriptionId: 'sub_1' });
        await apply({
          ...change({ fromPlan: 'team_250k', plan: 'hobby_5k', proratedAt: String(DEC_16) }),
          id: 'evt_down'
        });
        const low = (writes[0]!.data as { monthlyAllowance: Record<string, number> })
          .monthlyAllowance['2026-12']!;
        docs.set('api_accounts/u1', {
          plan: 'hobby_5k',
          subscriptionId: 'sub_1',
          monthlyAllowance: { '2026-12': low }
        });
        await apply({
          ...change({ fromPlan: 'hobby_5k', plan: 'team_250k', proratedAt: String(DEC_16) }),
          id: 'evt_up'
        });
        expect(writes.filter((w) => w.op === 'set')[1]!.data).toMatchObject({
          monthlyAllowance: { '2026-12': 5000 }
        });
      });

      it("ignores a recorded allowance that isn't a number", async () => {
        docs.set('api_accounts/u1', {
          plan: 'hobby_5k',
          subscriptionId: 'sub_1',
          monthlyAllowance: { '2026-12': null }
        });
        await apply(change(upgrade));
        expect(writes[0]!.data).toMatchObject({ monthlyAllowance: { '2026-12': 10160 } });
      });

      it("starts from the old level's full allowance when the month has none recorded", async () => {
        await apply(change(upgrade));
        expect(writes[0]!.data).toMatchObject({ monthlyAllowance: { '2026-12': 10160 } });
      });

      it("takes a downgrade's credited share off", async () => {
        docs.set('api_accounts/u1', {
          plan: 'hobby_15k',
          subscriptionId: 'sub_1',
          monthlyAllowance: { '2026-12': 15000 }
        });
        live.set('sub_1', subscription({ lookupKey: 'bmr_api_hobby_5k' }));
        await apply(
          change({ fromPlan: 'hobby_15k', plan: 'hobby_5k', proratedAt: String(DEC_16) })
        );
        expect(writes[0]!.data).toMatchObject({ monthlyAllowance: { '2026-12': 9840 } });
      });

      it('ends where it started after an upgrade and its reversal arrive the wrong way round', async () => {
        // hobby_5k -> team_250k -> hobby_5k at the same instant; the downgrade is delivered first
        docs.set('api_accounts/u1', {
          plan: 'hobby_5k',
          subscriptionId: 'sub_1',
          monthlyAllowance: { '2026-12': 5000 }
        });
        const down = { fromPlan: 'team_250k', plan: 'hobby_5k', proratedAt: String(DEC_16) };
        await apply({ ...change(down), id: 'evt_down' });
        const low = (writes[0]!.data as { monthlyAllowance: Record<string, number> })
          .monthlyAllowance['2026-12']!;
        // below zero for now: not clamped when written, so the upgrade can bring it back
        expect(low).toBeLessThan(0);
        docs.set('api_accounts/u1', {
          plan: 'hobby_5k',
          subscriptionId: 'sub_1',
          monthlyAllowance: { '2026-12': low }
        });
        await apply({
          ...change({ fromPlan: 'hobby_5k', plan: 'team_250k', proratedAt: String(DEC_16) }),
          id: 'evt_up'
        });
        expect(writes.filter((w) => w.op === 'set')[1]!.data).toMatchObject({
          monthlyAllowance: { '2026-12': 5000 }
        });
      });

      it.each([
        ['no item change in the event', upgrade, {}],
        ['no base item before', upgrade, { items: {} }],
        ['no fromPlan', { plan: 'hobby_15k', proratedAt: String(DEC_16) }, undefined],
        ['a free level', { ...upgrade, fromPlan: 'free' }, { items: itemsOn('hobby_5k') }],
        ['no proration instant', { fromPlan: 'hobby_5k', plan: 'hobby_15k' }, undefined],
        ['an empty proration instant', { ...upgrade, proratedAt: '' }, undefined],
        ['the same price', { ...upgrade, fromPlan: 'hobby_15k' }, undefined]
      ])('leaves the allowance alone for %s', async (_label, metadata, previous) => {
        await apply(change(metadata as Record<string, string>, previous));
        expect(writes[0]!.data).not.toHaveProperty('monthlyAllowance');
      });

      it("doesn't replay the last level change on a renewal", async () => {
        // the renewal on 1 January moves each item's period, so `items` is in previous_attributes,
        // and the December change's metadata is still on the subscription
        docs.set('api_accounts/u1', {
          plan: 'hobby_15k',
          subscriptionId: 'sub_1',
          monthlyAllowance: { '2026-12': 10160 }
        });
        await apply(change(upgrade, { items: itemsOn('hobby_15k') }));
        expect(writes[0]!.data).not.toHaveProperty('monthlyAllowance');
      });

      it("ignores metadata that doesn't match the subscription's level now", async () => {
        live.set('sub_1', subscription({ lookupKey: 'bmr_api_hobby_15k' }));
        const stale = event(
          'customer.subscription.updated',
          subscription({ lookupKey: 'bmr_api_team_50k', metadata: { uid: 'u1', ...upgrade } }),
          'evt_change',
          { previous_attributes: { items: itemsOn('hobby_5k') } }
        );
        await apply(stale);
        expect(writes[0]!.data).not.toHaveProperty('monthlyAllowance');
      });

      it('applies a redelivered change once', async () => {
        docs.set('api_accounts/u1', {
          plan: 'hobby_5k',
          subscriptionId: 'sub_1',
          monthlyAllowance: { '2026-12': 5000 }
        });
        expect(await apply(change(upgrade))).toBe('applied');
        docs.set('stripe_events/evt_change', { type: 'customer.subscription.updated' });
        expect(await apply(change(upgrade))).toBe('duplicate');
        expect(writes.filter((w) => w.op === 'set')).toHaveLength(1);
      });
    });

    it("ignores an event for a subscription that isn't the account's current one", async () => {
      docs.set('api_accounts/u1', { plan: 'team_50k', subscriptionId: 'sub_new' });
      live.set('sub_1', subscription({ status: 'canceled' }));
      expect(await apply(event('customer.subscription.deleted', subscription()))).toBe('ignored');
      expect(writes).toHaveLength(1);
      expect(writes[0]!.op).toBe('create');
    });

    it('still reports an ignored event as ignored when Stripe redelivers it', async () => {
      docs.set('api_accounts/u1', { plan: 'team_50k', subscriptionId: 'sub_new' });
      live.set('sub_1', subscription({ status: 'canceled' }));
      const stale = event('customer.subscription.deleted', subscription());
      expect(await apply(stale)).toBe('ignored');
      docs.set(writes[0]!.path, writes[0]!.data as Record<string, unknown>);
      expect(await apply(stale)).toBe('ignored');
    });

    it('ignores an active subscription with no recognisable base item', async () => {
      live.set('sub_1', subscription({ lookupKey: 'bmr_api_free' }));
      expect(await apply(updated())).toBe('ignored');
    });
  });
});

describe('ensureStripeCustomer', () => {
  const customersCreate = vi.fn(async () => ({ id: 'cus_new' }));
  const stripe = { customers: { create: customersCreate } } as unknown as Stripe;

  it('creates the customer with an idempotency key and stores it', async () => {
    expect(await ensureStripeCustomer(stripe, 'u1', 'dev@example.com', db)).toBe('cus_new');
    expect(forgetAccount).toHaveBeenCalledWith('u1');
    expect(customersCreate).toHaveBeenCalledWith(
      { email: 'dev@example.com', metadata: { product: 'bmr_api', uid: 'u1' } },
      { idempotencyKey: 'bmr-customer-u1' }
    );
    expect(writes).toEqual([
      {
        op: 'set',
        path: 'api_accounts/u1',
        data: { stripeCustomerId: 'cus_new' },
        options: { merge: true }
      }
    ]);
  });

  it('leaves the email out when there is none', async () => {
    await ensureStripeCustomer(stripe, 'u1', null, db);
    expect(customersCreate).toHaveBeenCalledWith(
      { metadata: { product: 'bmr_api', uid: 'u1' } },
      expect.anything()
    );
  });

  it('keeps a customer another request stored first', async () => {
    docs.set('api_accounts/u1', { plan: 'free', stripeCustomerId: 'cus_first' });
    expect(await ensureStripeCustomer(stripe, 'u1', 'dev@example.com', db)).toBe('cus_first');
    expect(writes).toEqual([]);
  });
});
