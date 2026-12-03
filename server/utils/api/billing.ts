/**
 * Stripe billing for the BenchmarkMyRole API (openspec api-keys-metering-billing, designs D4-D6).
 *
 * Every Hobby and Team subscription has two items: its level's base price (lookup key
 * `bmr_api_<level>`) and the shared overage price (`bmr_api_overage`). A level change swaps only
 * the base item, so the account's level is always read back from that item's lookup key.
 */
import Stripe from 'stripe';
import { getFirestore } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import { API_ACCOUNTS_COLLECTION, forgetAccount, isPaidLevel, isPlanLevel } from './plans';
import type { PlanLevel } from './plans';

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

/**
 * A one-off line making a charge up to the £1 minimum (openspec api-billing-calendar-month, design
 * D1/D4), on the base price's own product so it reads as part of the plan on the invoice.
 */
export const minimumTopUp = async (
  client: Stripe,
  basePriceId: string,
  pence: number
): Promise<{ currency: 'gbp'; product: string; unit_amount: number }> => {
  const price = await client.prices.retrieve(basePriceId);
  const product = typeof price.product === 'string' ? price.product : price.product.id;
  return { currency: 'gbp', product, unit_amount: pence };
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

const idOf = (value: string | { id: string } | null): string | null =>
  typeof value === 'string' ? value : (value?.id ?? null);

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
 * subscription is paid now: that's the account's new subscription.
 */
export const applyApiBillingEvent = async (
  event: Stripe.Event & ApiBillingEvent,
  { db = getFirestore(), client }: { db?: Firestore; client?: Stripe } = {}
): Promise<'applied' | 'duplicate' | 'ignored'> => {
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

  const outcome = await db.runTransaction(async (tx) => {
    if ((await tx.get(seen)).exists) {
      return 'duplicate' as const;
    }
    const record = { type: event.type, processedAt: new Date().toISOString() };
    const accountRef = uid ? db.collection(API_ACCOUNTS_COLLECTION).doc(uid) : null;
    const account = accountRef ? await tx.get(accountRef) : null;
    const current = account?.exists ? (account.data()?.subscriptionId as string | null) : null;

    const newPurchase = isCheckout && update?.subscriptionId === subscriptionId;
    const stale = !!current && current !== subscriptionId && !newPurchase;
    if (!accountRef || !account?.exists || !update || stale) {
      tx.create(seen, { ...record, ignored: true });
      return 'ignored' as const;
    }
    tx.set(
      accountRef,
      Object.fromEntries(Object.entries(update).filter(([, value]) => value !== undefined)),
      { merge: true }
    );
    tx.create(seen, record);
    return 'applied' as const;
  });

  if (outcome === 'applied' && uid) {
    forgetAccount(uid);
  }
  if (outcome === 'ignored') {
    // eslint-disable-next-line no-console -- an API billing event we couldn't apply needs a look
    console.warn(`API billing event ${event.id} (${event.type}) ignored`);
  }
  return outcome;
};
