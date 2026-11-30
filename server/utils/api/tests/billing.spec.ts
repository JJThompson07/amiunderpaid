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
  findPortalConfiguration,
  getStripe,
  isApiBillingEvent,
  levelFromLookupKey,
  priceIdsByLookupKey,
  resetBilling
} = await import('../billing');

// --- a Firestore fake with one transaction -----------------------------------------------------
const docs = new Map<string, Record<string, unknown>>();
const writes: { op: string; path: string; data: unknown; options?: unknown }[] = [];
let concurrentWinner: string | null = null;
const ref = (path: string): { path: string } => ({ path });
const db = {
  collection: (name: string): { doc: (id: string) => { path: string } } => ({
    doc: (id: string): { path: string } => ref(`${name}/${id}`)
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
        return {
          // a concurrent delivery's marker lands after this read but before our create()
          exists: docs.has(path) && path !== concurrentWinner,
          data: (): Record<string, unknown> | undefined => docs.get(path)
        };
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

type ApiEvent = Parameters<typeof applyApiBillingEvent>[0];
const event = (type: string, object: unknown, id = 'evt_1'): ApiEvent =>
  ({ id, type, data: { object } }) as unknown as ApiEvent;

const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

beforeEach(() => {
  vi.clearAllMocks();
  docs.clear();
  writes.length = 0;
  concurrentWinner = null;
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

  it('is null when none exists', async () => {
    const list = vi.fn().mockResolvedValue({ data: [{ id: 'bpc_other', metadata: null }] });
    const client = { billingPortal: { configurations: { list } } } as unknown as Stripe;
    expect(await findPortalConfiguration(client)).toBeNull();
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
  const checkout = (
    metadata: Record<string, string>,
    extra: Record<string, unknown> = {}
  ): ApiEvent =>
    event('checkout.session.completed', {
      id: 'cs_1',
      customer: 'cus_1',
      subscription: 'sub_1',
      metadata: { product: 'bmr_api', uid: 'u1', ...metadata },
      ...extra
    });

  it('moves a free account onto the purchased level after checkout', async () => {
    expect(await applyApiBillingEvent(checkout({ plan: 'hobby_5k' }), { db })).toBe('applied');
    expect(writes).toEqual([
      {
        op: 'set',
        path: 'api_accounts/u1',
        data: {
          plan: 'hobby_5k',
          stripeCustomerId: 'cus_1',
          subscriptionId: 'sub_1',
          status: 'active'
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

  it('reads expanded customer and subscription objects too', async () => {
    await applyApiBillingEvent(
      checkout({ plan: 'team_50k' }, { customer: { id: 'cus_2' }, subscription: { id: 'sub_2' } }),
      { db }
    );
    expect(writes[0]!.data).toMatchObject({ stripeCustomerId: 'cus_2', subscriptionId: 'sub_2' });
  });

  it('ignores a checkout with no customer id field left unset', async () => {
    await applyApiBillingEvent(checkout({ plan: 'team_50k' }, { customer: null }), { db });
    expect(writes[0]!.data).toEqual({
      plan: 'team_50k',
      subscriptionId: 'sub_1',
      status: 'active'
    });
  });

  it.each([[{ plan: 'enterprise' }], [{ plan: 'free' }], [{ plan: 'nonsense' }]])(
    'records but ignores a checkout for %o',
    async (metadata) => {
      expect(await applyApiBillingEvent(checkout(metadata), { db })).toBe('ignored');
      expect(writes).toEqual([
        expect.objectContaining({ op: 'create', data: expect.objectContaining({ ignored: true }) })
      ]);
      expect(warn).toHaveBeenCalled();
    }
  );

  it('ignores a checkout without a subscription or uid, or for an unknown account', async () => {
    expect(
      await applyApiBillingEvent(checkout({ plan: 'hobby_5k' }, { subscription: null }), { db })
    ).toBe('ignored');
    const noUid = event('checkout.session.completed', {
      subscription: 'sub_1',
      metadata: { product: 'bmr_api', plan: 'hobby_5k' }
    });
    expect(await applyApiBillingEvent(noUid, { db })).toBe('ignored');
    docs.clear();
    expect(await applyApiBillingEvent(checkout({ plan: 'hobby_5k' }), { db })).toBe('ignored');
  });

  it('applies nothing when a concurrent delivery of the same event commits first', async () => {
    docs.set('stripe_events/evt_1', { type: 'checkout.session.completed' });
    concurrentWinner = 'stripe_events/evt_1';
    await expect(applyApiBillingEvent(checkout({ plan: 'hobby_5k' }), { db })).rejects.toThrow(
      'ALREADY_EXISTS'
    );
    expect(writes).toEqual([]);
    expect(forgetAccount).not.toHaveBeenCalled();
  });

  it('skips an event it has already processed', async () => {
    docs.set('stripe_events/evt_1', { type: 'checkout.session.completed' });
    expect(await applyApiBillingEvent(checkout({ plan: 'hobby_5k' }), { db })).toBe('duplicate');
    expect(writes).toEqual([]);
    expect(forgetAccount).not.toHaveBeenCalled();
  });

  describe('subscription updates', () => {
    beforeEach(() => {
      docs.set('api_accounts/u1', { plan: 'hobby_5k', subscriptionId: 'sub_1' });
    });

    it('sets the level from the base item after a level change', async () => {
      const updated = event(
        'customer.subscription.updated',
        subscription({ lookupKey: 'bmr_api_team_50k' })
      );
      expect(await applyApiBillingEvent(updated, { db })).toBe('applied');
      expect(writes[0]!.data).toEqual({
        plan: 'team_50k',
        subscriptionId: 'sub_1',
        status: 'active'
      });
    });

    it('keeps the level while a payment is past due', async () => {
      await applyApiBillingEvent(
        event('customer.subscription.updated', subscription({ status: 'past_due' })),
        { db }
      );
      expect(writes[0]!.data).toMatchObject({ plan: 'hobby_15k', status: 'past_due' });
    });

    it('only records the status of a subscription that has not started', async () => {
      await applyApiBillingEvent(
        event('customer.subscription.updated', subscription({ status: 'incomplete' })),
        { db }
      );
      expect(writes[0]!.data).toEqual({ status: 'incomplete' });
    });

    it.each(['canceled', 'unpaid', 'incomplete_expired', 'paused'] as const)(
      'drops a %s subscription to free',
      async (status) => {
        await applyApiBillingEvent(
          event('customer.subscription.updated', subscription({ status })),
          { db }
        );
        expect(writes[0]!.data).toEqual({ plan: 'free', subscriptionId: null, status });
      }
    );

    it('drops a deleted subscription to free', async () => {
      await applyApiBillingEvent(
        event('customer.subscription.deleted', subscription({ status: 'canceled' })),
        { db }
      );
      expect(writes[0]!.data).toEqual({ plan: 'free', subscriptionId: null, status: 'canceled' });
    });

    it("ignores an event for a subscription that isn't the account's current one", async () => {
      docs.set('api_accounts/u1', { plan: 'team_50k', subscriptionId: 'sub_new' });
      expect(
        await applyApiBillingEvent(event('customer.subscription.deleted', subscription()), { db })
      ).toBe('ignored');
      expect(writes).toHaveLength(1);
      expect(writes[0]!.op).toBe('create');
    });

    it('ignores an active subscription with no recognisable base item', async () => {
      expect(
        await applyApiBillingEvent(
          event('customer.subscription.updated', subscription({ lookupKey: 'bmr_api_free' })),
          { db }
        )
      ).toBe('ignored');
    });
  });
});
