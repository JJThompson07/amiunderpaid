/**
 * Stripe billing for the BenchmarkMyRole API (openspec api-keys-metering-billing, designs D4-D6).
 *
 * Every Hobby and Team subscription has two items: its level's base price (lookup key
 * `bmr_api_<level>`) and the shared overage price (`bmr_api_overage`). A level change swaps only
 * the base item, so the account's level is always read back from that item's lookup key.
 *
 * Every subscription renews on the 1st (openspec api-billing-calendar-month), and a month's
 * included requests are what was paid for: a start or a level change records the month's
 * allowance in `monthlyAllowance[YYYY-MM]`, in the same transaction that applies the event. A
 * subscription that ends records `endedPlan` and `endedMonth` so its last overage can still be
 * reported (`reportEndedMonth` in reportUsage.ts, which the webhook calls next); one whose
 * payments failed records `lapsedPlan` and `lapsedMonth` instead, and its month is written off.
 * A new subscription in the month a plan ended or lapsed adds its share to that plan's allowance
 * for the month rather than replacing it (`resubscribeAllowance`).
 */
import Stripe from 'stripe';
import { getFirestore } from 'firebase-admin/firestore';
import type { DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
// relative, not `~~`: scripts/stripe-setup-api-billing.ts imports this file under plain tsx
import {
  allowanceFor,
  levelChangePence,
  MINIMUM_CHARGE_PENCE,
  proRataPence,
  startChargePence,
  usageMonth
} from '../../../shared/utils/apiBilling';
import {
  API_ACCOUNTS_COLLECTION,
  forgetAccount,
  isPaidLevel,
  isPlanLevel,
  MINIMUM_PRICE_LOOKUP_KEY,
  PLANS
} from './plans';
import type { PlanLevel } from './plans';
import { endedByFailedPayment } from './failedPayment';
import { idOf } from './stripeId';

export const API_PRODUCT = 'bmr_api';
export const METER_EVENT_NAME = 'bmr_api_request';
export const BASE_PRICE_PREFIX = 'bmr_api_';
/** The API version the rest of this repo pins (server/api/stripe/**). */
export const STRIPE_API_VERSION = '2026-03-25.dahlia';

let stripe: Stripe | null = null;

/** The server's Stripe client, or a 500 when the secret isn't configured. */
export const getStripe = (): Stripe => {
  if (!stripe) {
    const key = useRuntimeConfig().stripeSecretKey as string | undefined;
    if (!key) {
      throw createError({ statusCode: 500, statusMessage: 'Billing is misconfigured.' });
    }
    stripe = new Stripe(key, { apiVersion: STRIPE_API_VERSION });
  }
  return stripe;
};

/** Forget the memoised client and portal configuration (tests). */
export const resetBilling = (): void => {
  stripe = null;
  portalConfiguration = undefined;
};

/** `bmr_api_hobby_5k` → `hobby_5k`; null for the overage price, Free, Enterprise or anything else. */
export const levelFromLookupKey = (lookupKey: string | null | undefined): PlanLevel | null => {
  if (!lookupKey?.startsWith(BASE_PRICE_PREFIX)) {
    return null;
  }
  const level = lookupKey.slice(BASE_PRICE_PREFIX.length);
  return isPlanLevel(level) && isPaidLevel(level) ? level : null;
};

/** The subscription's base (level) item, found by its price's lookup key. */
export const baseItem = (subscription: Stripe.Subscription): Stripe.SubscriptionItem | undefined =>
  subscription.items.data.find((item) => levelFromLookupKey(item.price.lookup_key) !== null);

/** Active price ids by lookup key. Throws when any is missing (run the setup script). */
export const priceIdsByLookupKey = async (
  client: Stripe,
  lookupKeys: string[]
): Promise<Record<string, string>> => {
  const { data } = await client.prices.list({
    lookup_keys: lookupKeys,
    active: true,
    limit: lookupKeys.length
  });
  const ids = Object.fromEntries(
    data.flatMap((price) => (price.lookup_key ? [[price.lookup_key, price.id]] : []))
  );
  const missing = lookupKeys.filter((key) => !ids[key]);
  if (missing.length > 0) {
    throw new Error(`Stripe prices missing for lookup keys: ${missing.join(', ')}`);
  }
  return ids;
};

let portalConfiguration: string | undefined;

/**
 * The API's Billing Portal configuration id (setup script, design D4), or null if none exists.
 * Only a found id is remembered, so running the setup script later takes effect without a redeploy.
 */
export const findPortalConfiguration = async (client: Stripe): Promise<string | null> => {
  if (portalConfiguration === undefined) {
    const { data } = await client.billingPortal.configurations.list({ active: true, limit: 100 });
    portalConfiguration = data.find(
      (configuration) => configuration.metadata?.product === API_PRODUCT
    )?.id;
  }
  return portalConfiguration ?? null;
};

// --- webhook ------------------------------------------------------------------------------------

/** The event shapes `isApiBillingEvent` accepts. */
export type ApiBillingEvent =
  | { type: 'checkout.session.completed'; data: { object: Stripe.Checkout.Session } }
  | {
      type: 'customer.subscription.updated' | 'customer.subscription.deleted';
      data: { object: Stripe.Subscription };
    };

/**
 * True for the Stripe events the API branch owns: those carrying `metadata.product = bmr_api`.
 * Deliberately not a type guard: the webhook's other branches handle the same event types.
 */
export const isApiBillingEvent = (event: Stripe.Event): boolean => {
  if (
    event.type !== 'checkout.session.completed' &&
    event.type !== 'customer.subscription.updated' &&
    event.type !== 'customer.subscription.deleted'
  ) {
    return false;
  }
  const object = event.data.object as { metadata?: Stripe.Metadata | null };
  return object.metadata?.product === API_PRODUCT;
};

/** The invoice events the API's billing emails follow (openspec api-billing-emails, design D6). */
export type ApiInvoiceEvent = Stripe.InvoicePaidEvent | Stripe.InvoicePaymentFailedEvent;

/**
 * True for a paid or failed invoice of an API subscription. An invoice keeps its own copy of the
 * subscription's metadata, so `product: bmr_api` identifies it (checked in Stripe test mode).
 */
export const isApiInvoiceEvent = (event: Stripe.Event): event is Stripe.Event & ApiInvoiceEvent =>
  (event.type === 'invoice.paid' || event.type === 'invoice.payment_failed') &&
  (event.data.object as Stripe.Invoice).parent?.subscription_details?.metadata?.product ===
    API_PRODUCT;

// Statuses that still hold the paid level (past_due keeps it while Stripe retries the payment),
// and the one that hasn't started yet, which changes nothing
const PAID_STATUSES = new Set(['active', 'trialing', 'past_due']);
const NOT_STARTED = 'incomplete';

type AccountUpdate = {
  plan?: PlanLevel;
  stripeCustomerId?: string;
  subscriptionId?: string | null;
  status: string;
};

const fromSubscription = (subscription: Stripe.Subscription): AccountUpdate | null => {
  if (!PAID_STATUSES.has(subscription.status) && subscription.status !== NOT_STARTED) {
    return { plan: 'free', subscriptionId: null, status: subscription.status };
  }
  if (subscription.status === NOT_STARTED) {
    return { status: subscription.status };
  }
  const level = levelFromLookupKey(baseItem(subscription)?.price.lookup_key);
  return level
    ? {
        plan: level,
        stripeCustomerId: idOf(subscription.customer) ?? undefined,
        subscriptionId: subscription.id,
        status: subscription.status
      }
    : null;
};

type AccountData = {
  plan?: unknown;
  monthlyAllowance?: Record<string, unknown>;
  endedPlan?: unknown;
  endedMonth?: unknown;
  lapsedPlan?: unknown;
  lapsedMonth?: unknown;
  reportedOverage?: Record<string, unknown>;
};
type AllowanceChange = { month: string; value: number };

const pricePence = (level: PlanLevel): number => (PLANS[level].priceGbp ?? 0) * 100;
const included = (level: PlanLevel): number => PLANS[level].monthlyIncluded ?? 0;

// A new subscription's first month: what the pro-rata charge (at least £1) buys
const startAllowance = (level: PlanLevel, startedAt: number): AllowanceChange => {
  const price = pricePence(level);
  return {
    month: usageMonth(startedAt),
    value: allowanceFor(included(level), startChargePence(price, startedAt), price)
  };
};

const recordedAllowance = (account: AccountData, month: string): number | null => {
  const recorded = account.monthlyAllowance?.[month];
  return typeof recorded === 'number' && Number.isFinite(recorded) ? recorded : null;
};

// The overage reported for `month` so far; 0 when there's none or it isn't a number
const billedSoFar = (account: AccountData, month: string): number => {
  const reported = account.reportedOverage?.[month];
  return typeof reported === 'number' && Number.isFinite(reported) ? Math.max(0, reported) : 0;
};

// The paid plan that ended or lapsed in `month`, if one did; the larger, if both did (each would
// have recorded its allowance, so with nothing recorded the larger is the closer figure)
const planEndedIn = (account: AccountData, month: string): PlanLevel | null =>
  [
    [account.endedPlan, account.endedMonth],
    [account.lapsedPlan, account.lapsedMonth]
  ]
    .filter(
      (pair): pair is [PlanLevel, string] =>
        pair[1] === month && isPlanLevel(pair[0]) && isPaidLevel(pair[0])
    )
    .map(([plan]) => plan)
    .reduce<PlanLevel | null>(
      (best, plan) => (best === null || included(plan) > included(best) ? plan : best),
      null
    );

/**
 * A new subscription's first month, added to what an earlier plan already paid for in that month.
 * A month's allowance is the sum of what was paid for it (openspec api-metering-billing), and the
 * hourly report bills the month's whole usage beyond it, the earlier plan's requests included, so
 * replacing it would bill those as overage. The report only ever sends the increase over what it
 * already reported, so each plan's overage is billed once. Unused allowance from the earlier plan
 * carries over for the rest of the month, even when that plan's payment failed and was written
 * off (decided 2026-12-05).
 *
 * Only a plan that ended or lapsed in that month counts. A figure recorded for the month without
 * one isn't added: the hourly run records a full month for an account that still looks paid, so a
 * plan cancelled at the period end whose deletion arrived after that run leaves a month nobody
 * paid for. With nothing recorded, the ended plan counts at its full allowance: it renewed on the
 * 1st, before the hourly run had recorded it.
 */
const resubscribeAllowance = (account: AccountData, start: AllowanceChange): AllowanceChange => {
  const ended = planEndedIn(account, start.month);
  if (!ended) {
    return start;
  }
  // A level change's intermediate figure can dip below 0 (see levelChangeAllowance). Carried over,
  // the event that would correct it is then stale and ignored, so count the plan's full allowance
  const recorded = recordedAllowance(account, start.month);
  const earlier = recorded === null || recorded < 0 ? included(ended) : recorded;
  return { month: start.month, value: earlier + start.value };
};

// What `level` includes for `month` with nothing recorded: the first month's share when the
// subscription started in it (its checkout may not have arrived yet), otherwise a full month
const firstMonthAllowance = (level: PlanLevel, month: string, startedAt: number | null): number =>
  startedAt !== null && usageMonth(startedAt) === month
    ? startAllowance(level, startedAt).value
    : included(level);

// A level change made through change-level, read from the event's own snapshot: its metadata
// names the level left and the instant Stripe prorated from (design D2)
/** A level change between two paid levels, as one `customer.subscription.updated` describes it. */
export type LevelChange = {
  fromPlan: PlanLevel;
  plan: PlanLevel;
  /** The proration instant (ms), set by the dashboard's level change. */
  at: number;
  /** Pence charged (above 0) or credited (below 0) for the rest of the month, £1 minimum included. */
  charged: number;
  /** An upgrade under £1: nothing charged at the time, £1 on the 1st's invoice instead. */
  deferred: boolean;
};

/**
 * The level change an event makes, or null. Only a base price swap counts: a renewal also changes
 * `items` (each item's period moves on) and leaves the last change's metadata in place, but its
 * base level is unchanged (checked in Stripe test mode, 2026-12-03).
 */
export const levelChangeOf = (event: Stripe.Event): LevelChange | null => {
  if (event.type !== 'customer.subscription.updated') {
    return null;
  }
  const previous = (
    event.data as {
      previous_attributes?: { items?: { data?: { price?: { lookup_key?: string | null } }[] } };
    }
  ).previous_attributes;
  const previousLevel =
    (previous?.items?.data ?? [])
      .map((item) => levelFromLookupKey(item.price?.lookup_key))
      .find((level) => level !== null) ?? null;
  const currentLevel = levelFromLookupKey(baseItem(event.data.object)?.price.lookup_key);
  const { fromPlan, plan, proratedAt } = event.data.object.metadata ?? {};
  const at = Number(proratedAt) * 1000;
  if (
    previousLevel === null ||
    previousLevel !== fromPlan ||
    currentLevel !== plan ||
    !isPlanLevel(fromPlan) ||
    !isPlanLevel(plan) ||
    !isPaidLevel(fromPlan) ||
    !isPaidLevel(plan) ||
    // NaN, or 0 from an empty string, is no instant
    !(Number.isFinite(at) && at > 0) ||
    pricePence(plan) === pricePence(fromPlan)
  ) {
    return null;
  }
  const upgrade = pricePence(plan) > pricePence(fromPlan);
  // the same test change-level.post.ts uses to defer the minimum
  const difference = proRataPence(pricePence(plan), at) - proRataPence(pricePence(fromPlan), at);
  return {
    fromPlan,
    plan,
    at,
    charged: levelChangePence(pricePence(fromPlan), pricePence(plan), at),
    deferred: upgrade && difference < MINIMUM_CHARGE_PENCE
  };
};

const levelChangeAllowance = (
  event: Stripe.Event & ApiBillingEvent,
  account: AccountData,
  startedAt: number | null
): AllowanceChange | null => {
  const change = levelChangeOf(event);
  if (!change) {
    return null;
  }
  const { fromPlan, plan, at, charged } = change;
  const month = usageMonth(at);
  const delta = allowanceFor(
    included(plan) - included(fromPlan),
    charged,
    pricePence(plan) - pricePence(fromPlan)
  );
  // with nothing recorded, start from the level the account is on: a change delivered out of
  // order names a `fromPlan` the account never had, which would seed it from the wrong level
  const basePlan = isPlanLevel(account.plan) && isPaidLevel(account.plan) ? account.plan : fromPlan;
  const before =
    recordedAllowance(account, month) ?? firstMonthAllowance(basePlan, month, startedAt);
  // not clamped here: changes can arrive out of order, so an intermediate figure may go below 0
  // and come back; readers clamp (reportUsage, the usage endpoint)
  return { month, value: before + delta };
};

// Whether an event for `subscriptionId` moves an account on `current` onto it for the first time:
// it isn't the account's subscription yet, and isn't a stale event for an older one
const movesOnto = (
  current: string | null | undefined,
  subscriptionId: string | null,
  isCheckout: boolean
): boolean => current !== subscriptionId && (!current || isCheckout);

/**
 * The account's Stripe customer, created and stored first if it has none, so every Checkout for
 * the account uses one customer and Stripe can show what it already has (audit C5). The
 * idempotency key makes concurrent first Checkouts get the same customer, and the transaction
 * keeps an id another request stored first.
 */
export const ensureStripeCustomer = async (
  stripe: Stripe,
  uid: string,
  email: string | null,
  db: Firestore = getFirestore()
): Promise<string> => {
  const created = await stripe.customers.create(
    { ...(email ? { email } : {}), metadata: { product: API_PRODUCT, uid } },
    { idempotencyKey: `bmr-customer-${uid}` }
  );
  const accountRef = db.collection(API_ACCOUNTS_COLLECTION).doc(uid);
  const customer = await db.runTransaction(async (tx) => {
    const stored = (await tx.get(accountRef)).data()?.stripeCustomerId;
    if (typeof stored === 'string' && stored) {
      return stored;
    }
    tx.set(accountRef, { stripeCustomerId: created.id }, { merge: true });
    return created.id;
  });
  // the cached account would otherwise still say it has no customer
  forgetAccount(uid);
  return customer;
};

/**
 * Subscription statuses that still bill or could: a Checkout must not add another. Not `unpaid`:
 * that one already left the account on Free, and checkout ends it (failedPayment.ts).
 */
export const LIVE_SUBSCRIPTION_STATUSES = new Set(['active', 'trialing', 'past_due', 'incomplete']);

/** The `stripe_events` reason for a second paid subscription the account didn't take (audit C5). */
export const DUPLICATE_SUBSCRIPTION = 'duplicate-subscription';

/** What a checkout found when it checked the account's subscription in Stripe. */
type CurrentCheck = { current: string | null; live: boolean; subscription?: Stripe.Subscription };

// Whether the account's subscription `current` still bills, so a checkout for a different one is a
// second subscription (two Checkout tabs) rather than a replacement. Read from Stripe, not the
// account, so a cancellation whose event hasn't landed yet isn't mistaken for a live
// subscription. A failed read throws, so Stripe redelivers.
const checkCurrent = async (stripe: Stripe, current: string | null): Promise<CurrentCheck> => {
  if (!current) {
    return { current, live: false };
  }
  const subscription = await stripe.subscriptions.retrieve(current);
  return { current, live: PAID_STATUSES.has(subscription.status), subscription };
};

/**
 * What to record when paid `plan` stops with `subscription`.
 * - An ordinary end keeps the plan and the month it was last billed for, for the final report.
 *   The period end is exactly 00:00 on the 1st; `ended_at` is when Stripe processed it, which in
 *   live mode can fall after midnight and so in the next month.
 * - A plan whose payments failed is written off instead (decided 2026-12-04): the card was
 *   declined throughout, and the user is told they won't be charged. Its month is when the plan
 *   stopped, not its period end, since Stripe keeps rolling an unpaid subscription's periods on.
 *   An `unpaid` one has no `ended_at`, so it's the event's time: approximate only if that event
 *   failed for Stripe's whole retry window and a later one was applied first. A new subscription
 *   in the month adds to either (resubscribeAllowance).
 */
const endRecord = (
  subscription: Stripe.Subscription | null,
  plan: PlanLevel,
  eventCreated: number
): Pick<AccountData, 'endedPlan' | 'endedMonth' | 'lapsedPlan' | 'lapsedMonth'> => {
  if (subscription && endedByFailedPayment(subscription)) {
    return {
      lapsedPlan: plan,
      lapsedMonth: usageMonth((subscription.ended_at ?? eventCreated) * 1000)
    };
  }
  const endedAt =
    ((subscription ? baseItem(subscription)?.current_period_end : undefined) ??
      subscription?.ended_at ??
      eventCreated) * 1000;
  return { endedPlan: plan, endedMonth: usageMonth(endedAt - 1000) };
};

/** A duplicate checkout: the account kept `kept`, and the webhook cancels the new subscription. */
export type DuplicateOutcome = { outcome: typeof DUPLICATE_SUBSCRIPTION; kept: string };
export type ApiBillingOutcome = 'applied' | 'duplicate' | 'ignored' | DuplicateOutcome;

/** The transaction's answer when the account's subscription changed since it was checked. */
type Recheck = { recheck: string };
const MAX_RECHECKS = 2;

/**
 * Apply an API billing event to `api_accounts/{uid}` once (the `stripe_events` doc is created in
 * the same transaction).
 *
 * Stripe doesn't deliver events in order, so the event only says which subscription changed: its
 * state is read back from Stripe, and the account takes whatever that is now. A late `updated`
 * can't revive a cancelled subscription, and a late checkout can't undo a level change. A
 * checkout still awaiting an asynchronous payment changes nothing; the subscription's own update
 * applies it once paid.
 *
 * An event for a subscription other than the account's current one is recorded and ignored, so a
 * stale cancellation can't downgrade a newer subscription. The exception is a checkout whose
 * subscription is paid now: that's the account's new subscription, unless the current one is
 * still running. Then the checkout is a duplicate (two Checkout tabs): the account keeps its
 * subscription, the event is recorded with reason `duplicate-subscription`, and the webhook
 * cancels and refunds the new one (audit C5).
 */
export const applyApiBillingEvent = async (
  event: Stripe.Event & ApiBillingEvent,
  { db = getFirestore(), client }: { db?: Firestore; client?: Stripe } = {}
): Promise<ApiBillingOutcome> => {
  const object = event.data.object;
  const uid = object.metadata?.uid;
  const seen = db.collection('stripe_events').doc(event.id);
  const isCheckout = event.type === 'checkout.session.completed';

  const subscriptionId = isCheckout ? idOf(event.data.object.subscription) : event.data.object.id;
  const awaitingPayment = isCheckout && event.data.object.payment_status === 'unpaid';
  // a failed read throws, so the webhook 500s and Stripe redelivers the event
  const latest =
    uid && subscriptionId && !awaitingPayment
      ? await (client ?? getStripe()).subscriptions.retrieve(subscriptionId)
      : null;
  const update = latest ? fromSubscription(latest) : null;
  const newPurchase = isCheckout && !!subscriptionId && update?.subscriptionId === subscriptionId;
  // The account's subscription, checked in Stripe. Checked again inside the transaction, which
  // re-reads the account: two tabs' checkouts can both land before either is written (audit C5)
  // the account before the transaction, read once for both checks below
  let accountBefore: DocumentSnapshot | null = null;
  const readAccountBefore = async (id: string): Promise<DocumentSnapshot> =>
    (accountBefore ??= await db.collection(API_ACCOUNTS_COLLECTION).doc(id).get());
  let checked: CurrentCheck | null = null;
  if (newPurchase && uid) {
    const snapshot = await readAccountBefore(uid);
    const current = snapshot.exists ? (snapshot.data()?.subscriptionId as string | null) : null;
    checked = await checkCurrent(
      client ?? getStripe(),
      current && current !== subscriptionId ? current : null
    );
  }

  // A first part-month under £1 charged nothing at checkout: put the £1 minimum on the 1st's
  // invoice, once, when the account first moves onto the subscription (design D1). Outside the
  // transaction, so a failure 500s and the redelivery tries again; the idempotency key stops the
  // checkout and the activating update, arriving together, adding it twice.
  if (latest?.metadata?.minimum === 'deferred' && uid && update?.subscriptionId && !checked?.live) {
    const snapshot = await readAccountBefore(uid);
    const before = snapshot.exists ? (snapshot.data()?.subscriptionId as string | null) : null;
    if (snapshot.exists && movesOnto(before, update.subscriptionId, isCheckout)) {
      const stripe = client ?? getStripe();
      const prices = await priceIdsByLookupKey(stripe, [MINIMUM_PRICE_LOOKUP_KEY]);
      await stripe.invoiceItems.create(
        {
          customer: idOf(latest.customer)!,
          subscription: update.subscriptionId,
          pricing: { price: prices[MINIMUM_PRICE_LOOKUP_KEY]! }
        },
        { idempotencyKey: `bmr-minimum-${update.subscriptionId}` }
      );
    }
  }

  const runOnce = (): Promise<ApiBillingOutcome | Recheck> =>
    db.runTransaction(async (tx): Promise<ApiBillingOutcome | Recheck> => {
      const previous = await tx.get(seen);
      if (previous.exists) {
        // a redelivery keeps its first outcome: an event ignored then is still ignored, so what
        // follows it in the webhook (the plan change email) doesn't act on it either
        return previous.data()?.ignored === true ? ('ignored' as const) : ('duplicate' as const);
      }
      const record = { type: event.type, processedAt: new Date().toISOString() };
      const accountRef = uid ? db.collection(API_ACCOUNTS_COLLECTION).doc(uid) : null;
      const account = accountRef ? await tx.get(accountRef) : null;
      const current = account?.exists ? (account.data()?.subscriptionId as string | null) : null;

      if (newPurchase && current && current !== subscriptionId) {
        // the account moved onto another subscription after it was checked: check that one first
        if (checked?.current !== current) {
          return { recheck: current };
        }
        if (checked.live) {
          tx.create(seen, { ...record, ignored: true, reason: DUPLICATE_SUBSCRIPTION });
          return { outcome: DUPLICATE_SUBSCRIPTION, kept: current };
        }
      }
      const stale = !!current && current !== subscriptionId && !newPurchase;
      if (!accountRef || !account?.exists || !update || stale) {
        tx.create(seen, { ...record, ignored: true });
        return 'ignored' as const;
      }
      const stored = (account.data() ?? {}) as AccountData;
      // A new purchase taking over from a subscription Stripe has ended, before that one's own
      // event arrived (out of order, or still being redelivered): record the old plan's end here.
      // Its event will then be stale and ignored, and without the record the new plan would
      // replace the month's allowance rather than add to it
      const takenOver =
        newPurchase &&
        !!current &&
        current !== subscriptionId &&
        checked?.current === current &&
        !checked.live &&
        isPlanLevel(stored.plan) &&
        isPaidLevel(stored.plan)
          ? endRecord(checked.subscription ?? null, stored.plan, event.created)
          : {};
      const data: AccountData = { ...stored, ...takenOver };
      // The first month is recorded when the account first moves onto the subscription, by the
      // checkout or by the update that activates it, whichever arrives first (an asynchronous
      // payment only ever sends the update). A later event for it leaves the month alone.
      const first =
        update.subscriptionId === subscriptionId && movesOnto(current, subscriptionId, isCheckout);
      const startDate = latest?.start_date ? latest.start_date * 1000 : null;
      // a new subscription started now, if Stripe didn't say when
      const startedAt = startDate ?? (first ? event.created * 1000 : null);
      // the level bought: `startPlan` survives a level change, which rewrites `plan`
      const startLevel = latest?.metadata?.startPlan ?? (isCheckout ? object.metadata?.plan : null);
      const purchased =
        isPlanLevel(startLevel) && isPaidLevel(startLevel)
          ? startLevel
          : update.plan && isPaidLevel(update.plan)
            ? update.plan
            : null;
      const levelChange = levelChangeAllowance(event, data, startedAt);
      const allowance =
        levelChange ??
        (first && purchased && startedAt !== null
          ? resubscribeAllowance(data, startAllowance(purchased, startedAt))
          : null);
      // A carry-over: keep the overage billed for the month so far, which was the earlier plan's,
      // for the new plan's ceiling and dashboard (checkQuota, usage.get.ts). Read here, not from
      // the usage counter: if the earlier plan's final report hasn't run yet, the figure is low,
      // which only lowers the ceiling for a while, never bills anyone wrongly
      const carriedOverage =
        !levelChange && allowance && planEndedIn(data, allowance.month)
          ? {
              carriedOverage: {
                [allowance.month]: billedSoFar(stored, allowance.month)
              }
            }
          : {};
      // `lapsedSubscription` is what the "moved to Free" email checks, so only the subscription
      // that took the account off a paid plan gets one
      const ended =
        update.plan === 'free' && isPlanLevel(data.plan) && isPaidLevel(data.plan)
          ? {
              ...endRecord(latest, data.plan, event.created),
              ...(latest && endedByFailedPayment(latest)
                ? { lapsedSubscription: subscriptionId }
                : {})
            }
          : {};
      tx.set(
        accountRef,
        {
          ...Object.fromEntries(Object.entries(update).filter(([, value]) => value !== undefined)),
          ...(allowance ? { monthlyAllowance: { [allowance.month]: allowance.value } } : {}),
          // a new subscription: a late redelivery for the lapsed one mustn't tell a paying account
          // it moved to Free
          ...(first ? { lapsedSubscription: null } : {}),
          ...takenOver,
          ...carriedOverage,
          ...ended
        },
        { merge: true }
      );
      tx.create(seen, record);
      return 'applied' as const;
    });

  let result = await runOnce();
  for (let rechecks = 0; typeof result === 'object' && 'recheck' in result; rechecks++) {
    if (rechecks === MAX_RECHECKS) {
      // still changing under us: fail, so Stripe redelivers the event later
      throw new Error(`API billing event ${event.id}: the account's subscription kept changing`);
    }
    checked = await checkCurrent(client ?? getStripe(), result.recheck);
    result = await runOnce();
  }
  const outcome = result;

  if (outcome === 'applied' && uid) {
    forgetAccount(uid);
  }
  if (outcome === 'ignored' || typeof outcome === 'object') {
    const label = typeof outcome === 'object' ? outcome.outcome : outcome;
    // eslint-disable-next-line no-console -- an API billing event we couldn't apply needs a look
    console.warn(`API billing event ${event.id} (${event.type}) ${label}`);
  }
  return outcome;
};
