// Credits on the server against an in-memory Firestore fake: transactions read first and commit
// all or nothing, a create over an existing doc or a change to anything the transaction read
// fails the commit, and a failed commit retries the callback (as Firestore does on contention),
// so concurrent grants and spends can be tested for real.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { CREDIT_BUNDLES } from '../../../../shared/utils/credits';

let usEnabled = false;
vi.stubGlobal('useRuntimeConfig', () => ({
  consumerEmailHashSecret: 'test-secret',
  public: { consumerAccountsEnabled: true, usAccountsEnabled: usEnabled }
}));
vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);
vi.mock('../../firebase', () => ({ useAdminFirestore: (): never => undefined as never }));

const {
  applyCreditPurchase,
  applyCreditRefund,
  balanceOf,
  creditSpendRefs,
  ensureWelcomeCredits,
  getConsumerCredits,
  getCurrentCreditsBalance,
  isStripeEventProcessed,
  grantGoodwillCredits,
  lookupAdminConsumerCreditsByEmail,
  newCreditSpendId,
  recordIgnoredStripeEvent,
  refundConsumerPurchase,
  writeCreditSpend
} = await import('../credits');
const { hashConsumerEmail } = await import('../emailClaim');

type Data = Record<string, unknown>;
type Docs = Map<string, Data>;
type Write = { op: 'create' | 'set' | 'update'; path: string; data: Data; merge?: boolean };

const fakeDb = (
  docs: Docs = new Map(),
  // runs after a plain (non-transaction) document read, to land a write between two reads
  afterGet: (path: string) => void = () => undefined
): { db: Firestore; docs: Docs; commits: number } => {
  const state = { auto: 0, commits: 0 };
  const idOf = (path: string): string => path.split('/').at(-1)!;
  // a snapshot is the document as it was when read, as Firestore's is
  const snapshotOf = (path: string): object => {
    const value = docs.get(path);
    const copy = value === undefined ? undefined : structuredClone(value);
    return { id: idOf(path), exists: value !== undefined, data: (): Data | undefined => copy };
  };
  const childrenOf = (path: string): string[] =>
    [...docs.keys()].filter(
      (key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/')
    );
  const apply = (write: Write): void => {
    const base =
      write.op === 'create' || (write.op === 'set' && !write.merge) ? {} : docs.get(write.path);
    docs.set(write.path, { ...base, ...write.data });
  };
  const docRef = (path: string): object => ({
    id: idOf(path),
    path,
    get: async (): Promise<object> => {
      const snapshot = snapshotOf(path);
      afterGet(path);
      return snapshot;
    },
    collection: (name: string) => collectionRef(`${path}/${name}`)
  });
  const collectionRef = (path: string): object => ({
    path,
    isCollection: true,
    doc: (id?: string) => docRef(`${path}/${id ?? `auto${(state.auto += 1)}`}`),
    get: async () => ({ docs: childrenOf(path).map(snapshotOf) })
  });
  const db = {
    collection: (name: string) => collectionRef(name),
    runTransaction: async <T>(fn: (transaction: object) => Promise<T>): Promise<T> => {
      for (let attempt = 0; ; attempt += 1) {
        const writes: Write[] = [];
        const target = (ref: { path: string }): string => ref.path;
        // what each read saw, so a commit after someone else changed it can be refused
        const seen = new Map<string, () => string>();
        const stateOf =
          (path: string, isCollection = false) =>
          (): string =>
            JSON.stringify(
              isCollection ? childrenOf(path).map((key) => [key, docs.get(key)]) : docs.get(path)
            );
        const result = await fn({
          get: async (ref: { path: string; isCollection?: boolean }) => {
            // yields, so two transactions started together both read before either commits
            await Promise.resolve();
            const read = stateOf(target(ref), ref.isCollection);
            const before = read();
            seen.set(target(ref), () => (read() === before ? '' : 'changed'));
            return ref.isCollection
              ? { docs: childrenOf(target(ref)).map(snapshotOf) }
              : snapshotOf(target(ref));
          },
          create: (ref: { path: string }, data: Data) =>
            writes.push({ op: 'create', path: target(ref), data }),
          set: (ref: { path: string }, data: Data, options?: { merge?: boolean }) =>
            writes.push({ op: 'set', path: target(ref), data, merge: options?.merge }),
          update: (ref: { path: string }, data: Data) =>
            writes.push({ op: 'update', path: target(ref), data })
        });
        const conflicted =
          (writes.length > 0 && [...seen.values()].some((changed) => changed() !== '')) ||
          writes.some(
            (write) =>
              (write.op === 'create' && docs.has(write.path)) ||
              (write.op === 'update' && !docs.has(write.path))
          );
        if (!conflicted) {
          writes.forEach(apply);
          // a read-only transaction writes nothing, so it isn't counted
          if (writes.length) {
            state.commits += 1;
          }
          return result;
        }
        if (attempt >= 4) {
          throw new Error('transaction failed');
        }
      }
    }
  } as unknown as Firestore;
  return {
    db,
    docs,
    get commits(): number {
      return state.commits;
    }
  };
};

const NOW = Date.UTC(2026, 11, 23, 10);
const AT = new Date(NOW).toISOString();
const DAY = 24 * 60 * 60 * 1000;
const ACCOUNT = 'consumer_accounts/u1';
const LEDGER = `${ACCOUNT}/credit_ledger`;
const EMAIL = 'sam@example.com';
const CLAIM = `consumer_email_claims/${hashConsumerEmail(EMAIL, 'test-secret')}`;
const [BUNDLE_30, BUNDLE_100] = CREDIT_BUNDLES as [
  (typeof CREDIT_BUNDLES)[number],
  (typeof CREDIT_BUNDLES)[number]
];

const purchaseDoc = (overrides: Data = {}): Data => ({
  kind: 'purchase',
  amount: 100,
  balanceAfter: 110,
  createdAt: new Date(NOW - DAY).toISOString(),
  actorType: 'stripe',
  bundleId: 'bundle_100',
  currency: 'GBP',
  priceMinor: 1000,
  taxMinor: null,
  stripeCheckoutSessionId: 'cs_test_a',
  stripePaymentIntentId: 'pi_a',
  refundableUntil: new Date(NOW + 13 * DAY).toISOString(),
  remainingCredits: 100,
  refundedAt: null,
  ...overrides
});

const welcomeDoc = (createdAt = new Date(NOW - 2 * DAY).toISOString()): Data => ({
  kind: 'welcome',
  amount: 10,
  balanceAfter: 10,
  createdAt,
  actorType: 'system'
});

const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
afterEach(() => errors.mockClear());

describe('balanceOf', () => {
  it('reads a pre-5a or damaged balance as 0', () => {
    expect(balanceOf(undefined)).toBe(0);
    expect(balanceOf({})).toBe(0);
    expect(balanceOf({ creditsBalance: -3 })).toBe(0);
    expect(balanceOf({ creditsBalance: 2.5 })).toBe(0);
    expect(balanceOf({ creditsBalance: 42 })).toBe(42);
  });
});

describe('isStripeEventProcessed', () => {
  it('is true only for an event already recorded, applied or ignored', async () => {
    const fake = fakeDb(new Map([['consumer_stripe_events/evt_seen', { ignored: true }]]));
    await expect(isStripeEventProcessed('evt_seen', { db: fake.db })).resolves.toBe(true);
    await expect(isStripeEventProcessed('evt_new', { db: fake.db })).resolves.toBe(false);
  });
});

describe('welcome credits', () => {
  it('grants 10 once to a verified email, with the ledger entry and the email record', async () => {
    const fake = fakeDb(new Map([[ACCOUNT, { displayName: 'Sam' }]]));
    const view = await getConsumerCredits('u1', {
      db: fake.db,
      email: EMAIL,
      emailVerified: true,
      now: NOW
    });
    expect(view.balance).toBe(10);
    expect(view.gauge).toMatchObject({ full: 10, note: 'welcome', isLow: false });
    expect(view.entries).toEqual([expect.objectContaining({ id: 'welcome', amount: 10 })]);
    expect(view.checkoutFulfilled).toBeNull();
    expect(fake.docs.get(ACCOUNT)).toMatchObject({
      creditsBalance: 10,
      creditsGaugeFull: 10,
      creditsLastTopUpAt: AT,
      welcomeCreditsGrantedAt: AT,
      welcomeCreditsCheckedAt: AT
    });
    expect(fake.docs.get(`${LEDGER}/welcome`)).toMatchObject({
      kind: 'welcome',
      amount: 10,
      balanceAfter: 10,
      actorType: 'system',
      actorUid: null
    });
    expect(fake.docs.get(CLAIM)).toEqual({
      welcomeCreditsGranted: true,
      welcomeCreditsGrantedAt: AT
    });

    // a later visit takes the fast path: nothing written, nothing added
    const commits = fake.commits;
    const again = await getConsumerCredits('u1', {
      db: fake.db,
      email: EMAIL,
      emailVerified: true,
      now: NOW + DAY
    });
    expect(again.balance).toBe(10);
    expect(fake.commits).toBe(commits);
  });

  it('grants nothing to an unverified email or a login with no email', async () => {
    const fake = fakeDb(new Map([[ACCOUNT, {}]]));
    for (const [email, emailVerified] of [
      [EMAIL, false],
      [null, true]
    ] as const) {
      const view = await getConsumerCredits('u1', { db: fake.db, email, emailVerified, now: NOW });
      expect(view.balance).toBe(0);
      expect(view.gauge).toMatchObject({ full: 0, note: 'empty', isLow: true });
    }
    expect(fake.commits).toBe(0);
    expect(fake.docs.has(CLAIM)).toBe(false);
  });

  it('gives a pre-5a account its welcome credits on top of nothing, once', async () => {
    const fake = fakeDb(new Map([[ACCOUNT, { displayName: 'Sam', createdAt: '2026-12-01' }]]));
    await expect(ensureWelcomeCredits('u1', EMAIL, { db: fake.db, now: NOW })).resolves.toBe(true);
    await expect(ensureWelcomeCredits('u1', EMAIL, { db: fake.db, now: NOW })).resolves.toBe(false);
    expect(fake.docs.get(ACCOUNT)).toMatchObject({ creditsBalance: 10 });
  });

  it('grants once when two first visits arrive together', async () => {
    const fake = fakeDb(new Map([[ACCOUNT, {}]]));
    const results = await Promise.all([
      ensureWelcomeCredits('u1', EMAIL, { db: fake.db, now: NOW }),
      ensureWelcomeCredits('u1', EMAIL, { db: fake.db, now: NOW })
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(fake.docs.get(ACCOUNT)).toMatchObject({ creditsBalance: 10 });
  });

  it('gives both of two first visits the granted balance, not the one read before it', async () => {
    const fake = fakeDb(new Map([[ACCOUNT, {}]]));
    const visit = (): ReturnType<typeof getConsumerCredits> =>
      getConsumerCredits('u1', { db: fake.db, email: EMAIL, emailVerified: true, now: NOW });
    const views = await Promise.all([visit(), visit()]);
    for (const view of views) {
      expect(view.balance).toBe(10);
      expect(view.gauge).toMatchObject({ balance: 10, full: 10, note: 'welcome', isLow: false });
    }
  });

  it('returns a balance and history from the same moment when a purchase lands mid-read', async () => {
    const welcome = {
      kind: 'welcome',
      amount: 10,
      balanceAfter: 10,
      createdAt: AT,
      actorType: 'system'
    };
    const docs: Docs = new Map<string, Data>([
      [ACCOUNT, { creditsBalance: 10, welcomeCreditsGrantedAt: AT }],
      [`${LEDGER}/welcome`, welcome]
    ]);
    let landed = false;
    // the webhook commits right after the first account read
    const fake = fakeDb(docs, (path) => {
      if (path === ACCOUNT && !landed) {
        landed = true;
        docs.set(ACCOUNT, { creditsBalance: 110, welcomeCreditsGrantedAt: AT });
        docs.set(`${LEDGER}/purchase_cs_test_x`, {
          ...welcome,
          kind: 'purchase',
          amount: 100,
          balanceAfter: 110,
          createdAt: new Date(NOW).toISOString(),
          actorType: 'stripe',
          bundleId: 'bundle_100',
          currency: 'GBP',
          priceMinor: 1000,
          remainingCredits: 100
        });
      }
    });
    const view = await getConsumerCredits('u1', {
      db: fake.db,
      email: EMAIL,
      emailVerified: true,
      checkoutSessionId: 'cs_test_x',
      now: NOW
    });
    expect(view.checkoutFulfilled).toEqual({ credits: 100 });
    expect(view.balance).toBe(110);
    expect(view.gauge).toMatchObject({ balance: 110, full: 110, isLow: false });
  });

  it('never grants again to an email that had them on a deleted account, but marks it checked', async () => {
    const fake = fakeDb(
      new Map([
        [ACCOUNT, {}],
        [CLAIM, { welcomeCreditsGranted: true, welcomeCreditsGrantedAt: '2026-12-01' }]
      ])
    );
    const view = await getConsumerCredits('u1', {
      db: fake.db,
      email: 'Sam@Example.com',
      emailVerified: true,
      now: NOW
    });
    expect(view.balance).toBe(0);
    expect(fake.docs.has(`${LEDGER}/welcome`)).toBe(false);
    expect(fake.docs.get(ACCOUNT)).toEqual({ welcomeCreditsCheckedAt: AT });
    // checked once: the next visit opens no transaction
    const commits = fake.commits;
    await getConsumerCredits('u1', { db: fake.db, email: EMAIL, emailVerified: true, now: NOW });
    expect(fake.commits).toBe(commits);
  });

  it('marks nothing twice when the account already holds its welcome entry', async () => {
    const fake = fakeDb(
      new Map([
        [ACCOUNT, { welcomeCreditsCheckedAt: '2026-12-01' }],
        [`${LEDGER}/welcome`, welcomeDoc()]
      ])
    );
    await expect(ensureWelcomeCredits('u1', EMAIL, { db: fake.db, now: NOW })).resolves.toBe(false);
    expect(fake.docs.get(ACCOUNT)).toEqual({ welcomeCreditsCheckedAt: '2026-12-01' });
    const granted = fakeDb(new Map([[ACCOUNT, { welcomeCreditsGrantedAt: '2026-12-01' }]]));
    await expect(ensureWelcomeCredits('u1', EMAIL, { db: granted.db, now: NOW })).resolves.toBe(
      false
    );
    expect(granted.docs.get(ACCOUNT)).toMatchObject({ welcomeCreditsCheckedAt: AT });
  });

  it('answers false with no account, and 404 from the view', async () => {
    const fake = fakeDb();
    await expect(ensureWelcomeCredits('u1', EMAIL, { db: fake.db, now: NOW })).resolves.toBe(false);
    await expect(
      getConsumerCredits('u1', { db: fake.db, email: EMAIL, emailVerified: true, now: NOW })
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('getConsumerCredits after a checkout', () => {
  const seeded = (): ReturnType<typeof fakeDb> =>
    fakeDb(
      new Map([
        [ACCOUNT, { creditsBalance: 110, welcomeCreditsGrantedAt: '2026-12-21' }],
        [`${LEDGER}/welcome`, welcomeDoc()],
        [`${LEDGER}/purchase_cs_test_a`, purchaseDoc()],
        [`${LEDGER}/broken`, { kind: 'purchase' }]
      ])
    );

  it('reports the purchase once the webhook has written it, newest first, without Stripe ids', async () => {
    const view = await getConsumerCredits('u1', {
      db: seeded().db,
      email: EMAIL,
      emailVerified: true,
      checkoutSessionId: 'cs_test_a',
      now: NOW
    });
    expect(view.checkoutFulfilled).toEqual({ credits: 100 });
    expect(view.entries.map((entry) => entry.id)).toEqual(['purchase_cs_test_a', 'welcome']);
    expect(view.entries[0]).toMatchObject({ refundableUntil: purchaseDoc().refundableUntil });
    // the entry id holds the user's own session id (it's in their return URL); nothing else does
    expect(JSON.stringify(view)).not.toMatch(/pi_a|stripe/i);
    expect(view.gauge).toMatchObject({ full: 110, note: 'full' });
  });

  it.each([['cs_test_other'], ['not-a-session'], [42]])(
    'reports nothing yet for %s',
    async (checkoutSessionId) => {
      const view = await getConsumerCredits('u1', {
        db: seeded().db,
        email: EMAIL,
        emailVerified: true,
        checkoutSessionId,
        now: NOW
      });
      expect(view.checkoutFulfilled).toBeNull();
    }
  );
});

describe('applyCreditPurchase', () => {
  const input = {
    eventId: 'evt_1',
    eventType: 'checkout.session.completed',
    uid: 'u1',
    sessionId: 'cs_test_b',
    paymentIntentId: 'pi_b',
    bundle: BUNDLE_100,
    currency: 'GBP' as const,
    priceMinor: 1000,
    taxMinor: null
  };

  it('adds the bundle, its ledger entry and the event record together', async () => {
    const fake = fakeDb(new Map([[ACCOUNT, { creditsBalance: 10, displayName: 'Sam' }]]));
    await expect(applyCreditPurchase(input, { db: fake.db, now: NOW })).resolves.toEqual({
      outcome: 'applied',
      purchase: { balanceAfter: 110, createdAt: AT },
      displayName: 'Sam'
    });
    expect(fake.docs.get(ACCOUNT)).toEqual({
      displayName: 'Sam',
      creditsBalance: 110,
      creditsGaugeFull: 110,
      creditsLastTopUpAt: AT,
      updatedAt: AT
    });
    expect(fake.docs.get(`${LEDGER}/purchase_cs_test_b`)).toMatchObject({
      kind: 'purchase',
      amount: 100,
      balanceAfter: 110,
      actorType: 'stripe',
      bundleId: 'bundle_100',
      currency: 'GBP',
      priceMinor: 1000,
      taxMinor: null,
      stripeCheckoutSessionId: 'cs_test_b',
      stripePaymentIntentId: 'pi_b',
      refundableUntil: new Date(NOW + 14 * DAY).toISOString(),
      remainingCredits: 100,
      refundedAt: null
    });
    expect(fake.docs.get('consumer_stripe_events/evt_1')).toMatchObject({
      type: 'checkout.session.completed',
      sessionId: 'cs_test_b',
      uid: 'u1'
    });
  });

  it('adds nothing for a redelivered event or a second event for the same session', async () => {
    const fake = fakeDb(new Map([[ACCOUNT, { creditsBalance: 0 }]]));
    await applyCreditPurchase({ ...input, bundle: BUNDLE_30 }, { db: fake.db, now: NOW });
    await expect(
      applyCreditPurchase({ ...input, bundle: BUNDLE_30 }, { db: fake.db, now: NOW + 1 })
    ).resolves.toEqual({
      outcome: 'duplicate',
      purchase: { balanceAfter: 30, createdAt: AT },
      displayName: null
    });
    await expect(
      applyCreditPurchase(
        { ...input, eventId: 'evt_2', eventType: 'checkout.session.async_payment_succeeded' },
        { db: fake.db, now: NOW + 2 }
      )
    ).resolves.toEqual({
      outcome: 'duplicate',
      purchase: { balanceAfter: 30, createdAt: AT },
      displayName: null
    });
    expect(fake.docs.get(ACCOUNT)).toMatchObject({ creditsBalance: 30 });
    expect(fake.docs.get('consumer_stripe_events/evt_2')).toMatchObject({
      ignored: true,
      reason: 'session-already-applied'
    });
  });

  it('records the event and adds nothing when the account is gone', async () => {
    const fake = fakeDb();
    await expect(applyCreditPurchase(input, { db: fake.db, now: NOW })).resolves.toEqual({
      outcome: 'no-account',
      purchase: null,
      displayName: null
    });
    expect(fake.docs.has(`${LEDGER}/purchase_cs_test_b`)).toBe(false);
    expect(fake.docs.get('consumer_stripe_events/evt_1')).toMatchObject({ reason: 'no-account' });
  });
});

describe('recordIgnoredStripeEvent', () => {
  it('records the event as ignored, with why', async () => {
    const docs: Docs = new Map();
    const db = {
      collection: (name: string): object => ({
        doc: (id: string): object => ({
          set: async (data: Data, options: { merge?: boolean }): Promise<void> => {
            expect(options).toEqual({ merge: true });
            docs.set(`${name}/${id}`, data);
          }
        })
      })
    } as unknown as Firestore;
    await recordIgnoredStripeEvent(
      'evt_x',
      { type: 'charge.refunded', reason: 'partial-refund' },
      { db, now: NOW }
    );
    expect(docs.get('consumer_stripe_events/evt_x')).toEqual({
      type: 'charge.refunded',
      reason: 'partial-refund',
      ignored: true,
      processedAt: AT
    });
  });
});

describe('credits in dollars (openspec us-credits)', () => {
  afterEach(() => {
    usEnabled = false;
  });

  const view = async (account: Data): Promise<string> => {
    const fake = fakeDb(new Map([[ACCOUNT, { welcomeCreditsGrantedAt: AT, ...account }]]));
    return (
      await getConsumerCredits('u1', { db: fake.db, email: EMAIL, emailVerified: true, now: NOW })
    ).currency;
  };

  it('reports the currency where the user lives, and pounds while US accounts are off', async () => {
    usEnabled = true;
    await expect(
      view({ country: 'usa', locationGss: 'US-CA', liveWhereYouWork: true })
    ).resolves.toBe('USD');
    await expect(
      view({ country: 'uk', locationGss: 'E12000007', liveWhereYouWork: true })
    ).resolves.toBe('GBP');
    // works in London, lives in New York
    await expect(
      view({
        country: 'uk',
        locationGss: 'E12000007',
        liveWhereYouWork: false,
        homeLocationGss: 'US-NY'
      })
    ).resolves.toBe('USD');
    // works in California, lives in the North West
    await expect(
      view({
        country: 'usa',
        locationGss: 'US-CA',
        liveWhereYouWork: false,
        homeLocationGss: 'E12000002'
      })
    ).resolves.toBe('GBP');
    usEnabled = false;
    await expect(
      view({ country: 'usa', locationGss: 'US-CA', liveWhereYouWork: true })
    ).resolves.toBe('GBP');
  });

  it('stores a dollar purchase with its tax, and its refund gives the same back', async () => {
    const fake = fakeDb(new Map([[ACCOUNT, { creditsBalance: 10 }]]));
    await applyCreditPurchase(
      {
        eventId: 'evt_usd',
        eventType: 'checkout.session.completed',
        uid: 'u1',
        sessionId: 'cs_test_usd',
        paymentIntentId: 'pi_usd',
        bundle: BUNDLE_30,
        currency: 'USD',
        priceMinor: 699,
        taxMinor: 58
      },
      { db: fake.db, now: NOW }
    );
    expect(fake.docs.get(`${LEDGER}/purchase_cs_test_usd`)).toMatchObject({
      currency: 'USD',
      priceMinor: 699,
      taxMinor: 58
    });
    await applyCreditRefund(
      {
        eventId: 'evt_usd_r',
        uid: 'u1',
        paymentIntentId: 'pi_usd',
        refundId: 're_usd',
        adminUid: null
      },
      { db: fake.db, now: NOW + 1 }
    );
    expect(fake.docs.get(`${LEDGER}/refund_re_usd`)).toMatchObject({
      kind: 'refund',
      amount: -30,
      currency: 'USD',
      priceMinor: 699,
      taxMinor: 58
    });
  });
});

describe('applyCreditRefund', () => {
  const seeded = (balance = 110): ReturnType<typeof fakeDb> =>
    fakeDb(
      new Map([
        [ACCOUNT, { creditsBalance: balance, creditsGaugeFull: 110 }],
        [`${LEDGER}/welcome`, welcomeDoc()],
        [`${LEDGER}/purchase_cs_test_a`, purchaseDoc()]
      ])
    );
  const input = {
    eventId: 'evt_r1',
    uid: 'u1',
    paymentIntentId: 'pi_a',
    refundId: 're_1',
    adminUid: null
  };

  it('takes the bundle back, marks the purchase and moves the full mark back', async () => {
    const fake = seeded();
    await expect(applyCreditRefund(input, { db: fake.db, now: NOW })).resolves.toEqual({
      outcome: 'applied',
      balance: 10,
      depleted: false
    });
    expect(fake.docs.get(ACCOUNT)).toEqual({
      creditsBalance: 10,
      creditsGaugeFull: 10,
      updatedAt: AT
    });
    expect(fake.docs.get(`${LEDGER}/purchase_cs_test_a`)).toMatchObject({
      refundedAt: AT,
      remainingCredits: 0,
      stripeRefundId: 're_1',
      refundEntryId: 'refund_re_1'
    });
    expect(fake.docs.get(`${LEDGER}/refund_re_1`)).toMatchObject({
      kind: 'refund',
      amount: -100,
      balanceAfter: 10,
      actorType: 'stripe',
      actorUid: null,
      refundedPurchaseId: 'purchase_cs_test_a'
    });
    expect(fake.docs.get('consumer_stripe_events/evt_r1')).toMatchObject({ uid: 'u1' });
  });

  it('is idempotent across the webhook and the admin refund', async () => {
    const fake = seeded();
    await applyCreditRefund(
      { ...input, eventId: null, adminUid: 'admin1' },
      { db: fake.db, now: NOW }
    );
    expect(fake.docs.get(`${LEDGER}/refund_re_1`)).toMatchObject({
      actorType: 'admin',
      actorUid: 'admin1'
    });
    await expect(applyCreditRefund(input, { db: fake.db, now: NOW })).resolves.toEqual({
      outcome: 'already-refunded',
      balance: 10,
      depleted: false
    });
    await expect(applyCreditRefund(input, { db: fake.db, now: NOW })).resolves.toEqual({
      outcome: 'duplicate',
      balance: null,
      depleted: false
    });
    expect(fake.docs.get(ACCOUNT)).toMatchObject({ creditsBalance: 10 });
  });

  it('stops the balance at 0 and says so when some of the bundle was spent', async () => {
    const fake = seeded(40);
    await expect(applyCreditRefund(input, { db: fake.db, now: NOW })).resolves.toEqual({
      outcome: 'applied',
      balance: 0,
      depleted: true
    });
    expect(fake.docs.get(ACCOUNT)).toMatchObject({ creditsBalance: 0 });
  });

  it('records a refund for a payment it has no purchase for, changing nothing', async () => {
    const fake = seeded();
    await expect(
      applyCreditRefund({ ...input, paymentIntentId: 'pi_unknown' }, { db: fake.db, now: NOW })
    ).resolves.toEqual({ outcome: 'no-purchase', balance: null, depleted: false });
    expect(fake.docs.get('consumer_stripe_events/evt_r1')).toMatchObject({ reason: 'no-purchase' });
    const gone = fakeDb();
    await expect(
      applyCreditRefund({ ...input, eventId: null }, { db: gone.db, now: NOW })
    ).resolves.toMatchObject({ outcome: 'no-purchase' });
    expect(gone.docs.size).toBe(0);
  });
});

describe('grantGoodwillCredits', () => {
  it('adds credits with the admin and the reason', async () => {
    const fake = fakeDb(new Map([[ACCOUNT, { creditsBalance: 6 }]]));
    await expect(
      grantGoodwillCredits('u1', { amount: 5, reason: '  Support goodwill ' }, 'admin1', {
        db: fake.db,
        now: NOW
      })
    ).resolves.toEqual({ balance: 11, entryId: 'auto1' });
    expect(fake.docs.get(`${LEDGER}/auto1`)).toMatchObject({
      kind: 'goodwill',
      amount: 5,
      balanceAfter: 11,
      actorType: 'admin',
      actorUid: 'admin1',
      reason: 'Support goodwill'
    });
    expect(fake.docs.get(ACCOUNT)).toMatchObject({
      creditsBalance: 11,
      creditsGaugeFull: 11,
      creditsLastTopUpAt: AT
    });
  });

  it.each([
    [{ amount: 0, reason: 'x' }, 'invalid-amount'],
    [{ amount: 1.5, reason: 'x' }, 'invalid-amount'],
    [{ amount: 10_001, reason: 'x' }, 'invalid-amount'],
    [{ amount: '5', reason: 'x' }, 'invalid-amount'],
    [{ amount: 5, reason: '   ' }, 'invalid-reason'],
    [{ amount: 5, reason: 'x'.repeat(201) }, 'invalid-reason'],
    [{ amount: 5 }, 'invalid-reason'],
    [null, 'invalid-amount']
  ])('refuses %j with a 400', async (body, reason) => {
    const fake = fakeDb(new Map([[ACCOUNT, {}]]));
    await expect(grantGoodwillCredits('u1', body, 'admin1', { db: fake.db })).rejects.toMatchObject(
      { statusCode: 400, data: { reason } }
    );
    expect(fake.commits).toBe(0);
  });

  it('answers 404 for an account that is gone', async () => {
    await expect(
      grantGoodwillCredits('u1', { amount: 5, reason: 'x' }, 'admin1', { db: fakeDb().db })
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('lookupAdminConsumerCreditsByEmail', () => {
  const fakeAuth = (found = true): Auth =>
    ({
      getUserByEmail: vi.fn(async (email: string) => {
        if (!found) {
          throw Object.assign(new Error('none'), { code: 'auth/user-not-found' });
        }
        return { uid: 'u1', email };
      }),
      getUsers: vi.fn(async () => ({
        users: [{ uid: 'admin1', email: 'admin@example.com' }, { uid: 'admin2' }]
      }))
    }) as unknown as Auth;

  it('finds the account with its entries, which can be refunded, and admin labels', async () => {
    const fake = fakeDb(
      new Map([
        [ACCOUNT, { creditsBalance: 115, displayName: 'Sam' }],
        [`${LEDGER}/welcome`, welcomeDoc()],
        [`${LEDGER}/purchase_cs_test_a`, purchaseDoc()],
        [
          `${LEDGER}/g1`,
          {
            kind: 'goodwill',
            amount: 5,
            balanceAfter: 115,
            createdAt: AT,
            actorType: 'admin',
            actorUid: 'admin1',
            reason: 'Support goodwill'
          }
        ],
        [
          `${LEDGER}/g2`,
          {
            kind: 'goodwill',
            amount: 0,
            balanceAfter: 115,
            createdAt: new Date(NOW - 3 * DAY).toISOString(),
            actorType: 'admin',
            actorUid: 'admin2'
          }
        ]
      ])
    );
    const auth = fakeAuth();
    const result = await lookupAdminConsumerCreditsByEmail(' sam@example.com ', {
      db: fake.db,
      auth,
      now: NOW
    });
    expect(result).toMatchObject({
      uid: 'u1',
      email: 'sam@example.com',
      displayName: 'Sam',
      balance: 115
    });
    expect(result.entries.map((entry) => [entry.id, entry.refundable, entry.actorLabel])).toEqual([
      ['g1', false, 'admin@example.com'],
      ['purchase_cs_test_a', true, null],
      ['welcome', false, null],
      ['g2', false, null]
    ]);
    expect(auth.getUsers).toHaveBeenCalledWith([{ uid: 'admin1' }, { uid: 'admin2' }]);
  });

  it('skips the admin lookup when no entry has an admin', async () => {
    const fake = fakeDb(new Map([[ACCOUNT, {}]]));
    const auth = fakeAuth();
    const result = await lookupAdminConsumerCreditsByEmail(EMAIL, { db: fake.db, auth, now: NOW });
    expect(result).toMatchObject({ balance: 0, displayName: null, entries: [] });
    expect(auth.getUsers).not.toHaveBeenCalled();
  });

  it.each([[''], ['not-an-email'], [42], [`${'a'.repeat(250)}@x.co`]])(
    'refuses %j with a 400',
    async (email) => {
      await expect(
        lookupAdminConsumerCreditsByEmail(email, { db: fakeDb().db, auth: fakeAuth() })
      ).rejects.toMatchObject({ statusCode: 400, data: { reason: 'invalid-email' } });
    }
  );

  it('answers 404 with no login or no consumer account, and passes other failures on', async () => {
    await expect(
      lookupAdminConsumerCreditsByEmail(EMAIL, { db: fakeDb().db, auth: fakeAuth(false) })
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      lookupAdminConsumerCreditsByEmail(EMAIL, { db: fakeDb().db, auth: fakeAuth() })
    ).rejects.toMatchObject({ statusCode: 404 });
    const broken = {
      getUserByEmail: async () => {
        throw new Error('auth unavailable');
      }
    } as unknown as Auth;
    await expect(
      lookupAdminConsumerCreditsByEmail(EMAIL, { db: fakeDb().db, auth: broken })
    ).rejects.toThrow('auth unavailable');
  });
});

describe('refundConsumerPurchase', () => {
  const seeded = (purchase: Data = {}, balance = 110): ReturnType<typeof fakeDb> =>
    fakeDb(
      new Map([
        [ACCOUNT, { creditsBalance: balance }],
        [`${LEDGER}/welcome`, welcomeDoc()],
        [`${LEDGER}/purchase_cs_test_a`, purchaseDoc(purchase)]
      ])
    );
  const stripeWith = (
    create: () => Promise<{ id: string }> = async () => ({ id: 're_9' })
  ): { refunds: { create: ReturnType<typeof vi.fn> } } => ({ refunds: { create: vi.fn(create) } });

  it('refunds through Stripe with an idempotency key, then takes the credits back', async () => {
    const fake = seeded();
    const stripe = stripeWith();
    const alert = vi.fn();
    await expect(
      refundConsumerPurchase('u1', 'purchase_cs_test_a', {
        adminUid: 'admin1',
        stripe: stripe as never,
        alert,
        db: fake.db,
        now: NOW
      })
    ).resolves.toEqual({ balance: 10 });
    expect(stripe.refunds.create).toHaveBeenCalledWith(
      {
        payment_intent: 'pi_a',
        metadata: {
          product: 'ami_credits',
          uid: 'u1',
          entryId: 'purchase_cs_test_a',
          adminUid: 'admin1'
        }
      },
      { idempotencyKey: 'consumer-refund-u1-purchase_cs_test_a' }
    );
    expect(fake.docs.get(`${LEDGER}/refund_re_9`)).toMatchObject({
      actorType: 'admin',
      actorUid: 'admin1'
    });
    expect(alert).not.toHaveBeenCalled();
  });

  it.each([
    ['spent', {}, 60, 409, 'not-refundable'],
    ['partly spent', { remainingCredits: 40 }, 110, 409, 'not-refundable'],
    [
      'older than 14 days',
      { refundableUntil: new Date(NOW - 1).toISOString() },
      110,
      409,
      'not-refundable'
    ],
    ['without a payment', { stripePaymentIntentId: null }, 110, 409, 'not-refundable'],
    ['already refunded', { refundedAt: AT }, 110, 409, 'already-refunded']
  ])(
    'refuses a purchase %s, with no refund and no change',
    async (_label, purchase, balance, statusCode, reason) => {
      const fake = seeded(purchase, balance);
      const stripe = stripeWith();
      await expect(
        refundConsumerPurchase('u1', 'purchase_cs_test_a', {
          adminUid: 'admin1',
          stripe: stripe as never,
          alert: vi.fn(),
          db: fake.db,
          now: NOW
        })
      ).rejects.toMatchObject({ statusCode, data: { reason } });
      expect(stripe.refunds.create).not.toHaveBeenCalled();
      expect(fake.commits).toBe(0);
    }
  );

  it.each([
    ['a bad id', 'welcome', 400],
    ['a missing purchase', 'purchase_cs_test_none', 404],
    ['an entry that is not a purchase', 'purchase_cs_test_g', 404]
  ])('refuses %s', async (_label, entryId, statusCode) => {
    const fake = seeded();
    fake.docs.set(`${LEDGER}/purchase_cs_test_g`, { ...welcomeDoc(), kind: 'goodwill' });
    await expect(
      refundConsumerPurchase('u1', entryId, {
        adminUid: 'admin1',
        stripe: stripeWith() as never,
        alert: vi.fn(),
        db: fake.db,
        now: NOW
      })
    ).rejects.toMatchObject({ statusCode });
  });

  it('answers 404 for an account that is gone', async () => {
    await expect(
      refundConsumerPurchase('u1', 'purchase_cs_test_a', {
        adminUid: 'admin1',
        stripe: stripeWith() as never,
        alert: vi.fn(),
        db: fakeDb().db,
        now: NOW
      })
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('answers an opaque 503 when Stripe fails, changing nothing', async () => {
    const fake = seeded();
    const failure = await refundConsumerPurchase('u1', 'purchase_cs_test_a', {
      adminUid: 'admin1',
      stripe: stripeWith(async () => {
        throw new Error('Stripe down: sk_test_secret?api_key=abc');
      }) as never,
      alert: vi.fn(),
      db: fake.db,
      now: NOW
    }).catch((error: { statusCode: number; statusMessage: string }) => error);
    expect(failure).toMatchObject({ statusCode: 503 });
    expect((failure as { statusMessage: string }).statusMessage).not.toMatch(/stripe/i);
    expect(fake.commits).toBe(0);
    expect(String(errors.mock.calls)).not.toContain('api_key=abc');
    await expect(
      refundConsumerPurchase('u1', 'purchase_cs_test_a', {
        adminUid: 'admin1',
        stripe: stripeWith(async () => {
          throw 'plain';
        }) as never,
        alert: vi.fn(),
        db: fake.db,
        now: NOW
      })
    ).rejects.toMatchObject({ statusCode: 503 });
  });

  it('alerts support and answers 503 when the ledger fails after Stripe refunded', async () => {
    const fake = seeded();
    const db = {
      ...(fake.db as unknown as Record<string, unknown>),
      runTransaction: async () => {
        throw new Error('firestore unavailable');
      }
    } as unknown as Firestore;
    const alert = vi.fn(async () => undefined);
    await expect(
      refundConsumerPurchase('u1', 'purchase_cs_test_a', {
        adminUid: 'admin1',
        stripe: stripeWith() as never,
        alert,
        db,
        now: NOW
      })
    ).rejects.toMatchObject({ statusCode: 503 });
    expect(alert).toHaveBeenCalledWith(
      'Consumer refund made but credits not removed',
      expect.stringContaining('re_9')
    );
    const plain = {
      ...(fake.db as unknown as Record<string, unknown>),
      runTransaction: async () => {
        throw 'plain';
      }
    } as unknown as Firestore;
    await expect(
      refundConsumerPurchase('u1', 'purchase_cs_test_a', {
        adminUid: 'admin1',
        stripe: stripeWith() as never,
        alert,
        db: plain,
        now: NOW
      })
    ).rejects.toMatchObject({ statusCode: 503 });
  });

  it('keeps the balance it read when the refund was already applied by the webhook', async () => {
    const fake = seeded();
    // the webhook got there between the check and the ledger write
    fake.docs.set(`${LEDGER}/refund_re_9`, { kind: 'refund' });
    await expect(
      refundConsumerPurchase('u1', 'purchase_cs_test_a', {
        adminUid: 'admin1',
        stripe: stripeWith() as never,
        alert: vi.fn(),
        db: fake.db,
        now: NOW
      })
    ).resolves.toEqual({ balance: 110 });
  });
});

describe('getCurrentCreditsBalance', () => {
  it('reads the stored balance without a transaction once the welcome check is done', async () => {
    const fake = fakeDb(new Map([[ACCOUNT, { creditsBalance: 7, welcomeCreditsCheckedAt: AT }]]));
    await expect(
      getCurrentCreditsBalance('u1', { email: EMAIL, emailVerified: true, db: fake.db })
    ).resolves.toBe(7);
    expect(fake.commits).toBe(0);
  });

  it('adds due welcome credits first, so a new verified user can pay for a read', async () => {
    const fake = fakeDb(new Map([[ACCOUNT, {}]]));
    await expect(
      getCurrentCreditsBalance('u1', { email: EMAIL, emailVerified: true, db: fake.db, now: NOW })
    ).resolves.toBe(10);
    expect(fake.docs.get(`${LEDGER}/welcome`)).toMatchObject({ amount: 10 });
  });

  it('gives the granted balance when a visit at the same moment granted the welcome credits', async () => {
    const fake = fakeDb(new Map([[ACCOUNT, {}]]), (path) => {
      // the header pill's credits load lands its grant just after this call's first read
      if (path === ACCOUNT && !fake.docs.has(`${LEDGER}/welcome`)) {
        fake.docs.set(`${LEDGER}/welcome`, welcomeDoc());
        fake.docs.set(ACCOUNT, { creditsBalance: 10, welcomeCreditsGrantedAt: AT });
      }
    });
    await expect(
      getCurrentCreditsBalance('u1', { email: EMAIL, emailVerified: true, db: fake.db, now: NOW })
    ).resolves.toBe(10);
  });

  it('grants nothing to an unverified user or an email that already had them', async () => {
    const unverified = fakeDb(new Map([[ACCOUNT, { creditsBalance: 1 }]]));
    await expect(
      getCurrentCreditsBalance('u1', { email: EMAIL, emailVerified: false, db: unverified.db })
    ).resolves.toBe(1);
    const claimed = fakeDb(
      new Map([
        [ACCOUNT, { creditsBalance: 1 }],
        [CLAIM, { welcomeCreditsGranted: true }]
      ])
    );
    await expect(
      getCurrentCreditsBalance('u1', { email: EMAIL, emailVerified: true, db: claimed.db })
    ).resolves.toBe(1);
  });

  it('answers 404 with no account', async () => {
    await expect(
      getCurrentCreditsBalance('u1', { email: null, emailVerified: false, db: fakeDb().db })
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('writeCreditSpend', () => {
  const spend = (
    cost: number,
    spendId = 'spend_1'
  ): { spendId: string; input: Parameters<typeof writeCreditSpend>[3] } => ({
    spendId,
    input: {
      toolId: 'cv_reread' as const,
      depth: 'deeper' as const,
      cost,
      targetId: 'cv1',
      targetName: 'Sam Taylor CV',
      at: AT
    }
  });
  // what a caller does: read everything, then write the spend
  const run = (
    fake: ReturnType<typeof fakeDb>,
    cost: number,
    spendId = 'spend_1'
  ): Promise<number | null> =>
    fake.db.runTransaction(async (transaction) => {
      const refs = creditSpendRefs(fake.db, 'u1', spendId);
      const [account, ledger] = await Promise.all([
        transaction.get(refs.account),
        transaction.get(refs.ledger)
      ]);
      return writeCreditSpend(transaction, refs, { account, ledger }, spend(cost, spendId).input, {
        defaultAiDepth: 'deeper'
      });
    });
  const seeded = (balance: number, docs: [string, Data][]): ReturnType<typeof fakeDb> =>
    fakeDb(new Map([[ACCOUNT, { creditsBalance: balance }], ...docs]));

  it('spends welcome and goodwill credits first, so the bought bundle stays refundable', async () => {
    const fake = seeded(115, [
      [`${LEDGER}/welcome`, welcomeDoc()],
      [`${LEDGER}/goodwill_1`, { ...welcomeDoc(), kind: 'goodwill', amount: 5 }],
      [`${LEDGER}/purchase_cs_test_a`, purchaseDoc()]
    ]);
    await expect(run(fake, 2)).resolves.toBe(113);
    expect(fake.docs.get(`${LEDGER}/spend_1`)).toEqual({
      kind: 'spend',
      amount: -2,
      balanceAfter: 113,
      createdAt: AT,
      actorType: 'user',
      actorUid: null,
      reason: null,
      bundleId: null,
      currency: null,
      priceMinor: null,
      taxMinor: null,
      stripeCheckoutSessionId: null,
      stripePaymentIntentId: null,
      stripeRefundId: null,
      refundableUntil: null,
      remainingCredits: null,
      refundedAt: null,
      refundedPurchaseId: null,
      toolId: 'cv_reread',
      depth: 'deeper',
      targetId: 'cv1',
      targetName: 'Sam Taylor CV',
      allocations: [{ sourceId: 'free', kind: 'free', amount: 2 }]
    });
    expect(fake.docs.get(`${LEDGER}/purchase_cs_test_a`)?.remainingCredits).toBe(100);
    expect(fake.docs.get(ACCOUNT)).toMatchObject({
      creditsBalance: 113,
      defaultAiDepth: 'deeper',
      updatedAt: AT
    });
  });

  it('then draws on the oldest bundle, after which support can no longer refund it', async () => {
    const fake = seeded(101, [
      [`${LEDGER}/purchase_cs_test_a`, purchaseDoc()],
      [`${LEDGER}/goodwill_1`, { ...welcomeDoc(), kind: 'goodwill', amount: 1 }]
    ]);
    await expect(run(fake, 3)).resolves.toBe(98);
    expect(fake.docs.get(`${LEDGER}/purchase_cs_test_a`)?.remainingCredits).toBe(98);
    await expect(
      refundConsumerPurchase('u1', 'purchase_cs_test_a', {
        adminUid: 'admin1',
        stripe: { refunds: { create: vi.fn() } } as never,
        alert: vi.fn(),
        db: fake.db,
        now: NOW
      })
    ).rejects.toMatchObject({ statusCode: 409, data: { reason: 'not-refundable' } });
  });

  it('writes nothing when the balance cannot cover it', async () => {
    const fake = seeded(1, [[`${LEDGER}/welcome`, welcomeDoc()]]);
    await expect(run(fake, 3)).resolves.toBeNull();
    expect(fake.docs.has(`${LEDGER}/spend_1`)).toBe(false);
    expect(fake.docs.get(ACCOUNT)?.creditsBalance).toBe(1);
    expect(fake.commits).toBe(0);
  });

  it('never spends the same credits twice when two spends run together', async () => {
    const fake = seeded(3, [
      [`${LEDGER}/goodwill_1`, { ...welcomeDoc(), kind: 'goodwill', amount: 3 }]
    ]);
    // both read a balance of 3; the second's commit is refused because the first changed what it
    // read, and its retry sees 1 left, too little for 2
    const results = await Promise.all([run(fake, 2, 'spend_a'), run(fake, 2, 'spend_b')]);
    expect(results.sort()).toEqual([1, null]);
    expect(fake.docs.get(ACCOUNT)?.creditsBalance).toBe(1);
    expect([...fake.docs.keys()].filter((key) => key.includes('/spend_'))).toHaveLength(1);
  });

  it('makes a new spend id each time', () => {
    const fake = fakeDb();
    expect(newCreditSpendId(fake.db, 'u1')).not.toBe(newCreditSpendId(fake.db, 'u1'));
  });
});
