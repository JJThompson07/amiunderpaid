// POST /api/developer/checkout (openspec api-keys-metering-billing, design D6): a Stripe Checkout
// session moving a Free account onto a Hobby or Team level. The account changes only when the
// webhook sees the completed session.
//
// Every subscription renews on the 1st (openspec api-billing-calendar-month, design D1): it's
// anchored to the next 1st and Stripe charges the rest of this month pro rata. When that would be
// under £1, nothing is charged now: the subscription is marked `minimum: deferred` and the webhook
// puts the £1 minimum on the 1st's invoice, with the first full month.
//
// A session expires a minute before the anchor it was made with, so it can't be paid once that
// 1st has passed. Stripe's shortest expiry is 30 minutes, and it rejects an anchor further away
// than a month (checked in test mode), so checkout pauses for a month's last 35 minutes: a 503
// with `reason: billing-rollover` (the dashboard's own message) and Retry-After until 00:00 UTC.
import { API_PRODUCT, getStripe, priceIdsByLookupKey } from '../../utils/api/billing';
import {
  defineDeveloperHandler,
  limitByIp,
  readPaidLevel,
  requireCheckoutEnabled,
  requireDeveloper
} from '../../utils/api/developer';
import { getAccount, OVERAGE_PRICE_LOOKUP_KEY, PLANS } from '../../utils/api/plans';
import { MINIMUM_CHARGE_PENCE, nextMonthStart, proRataPence } from '~~/shared/utils/apiBilling';

const MINUTE_MS = 60_000;
/** How long a Checkout session stays open, at most. */
const SESSION_MS = 60 * MINUTE_MS;
/** Closer than this to the 1st, a session (30 minutes at least) could outlive its anchor. */
const LAST_MINUTES_MS = 35 * MINUTE_MS;
/** The 503's `data.reason` in those minutes, so the dashboard can say why and until when. */
const BILLING_ROLLOVER = 'billing-rollover';

export default defineDeveloperHandler(async (event) => {
  requireCheckoutEnabled();
  await limitByIp(event, 'billing');
  const { uid, emailVerified, email } = await requireDeveloper(event);
  if (!emailVerified) {
    throw createError({ statusCode: 403, statusMessage: 'Verify your email to upgrade.' });
  }
  const plan = await readPaidLevel(event);
  const now = Date.now();
  const firstOfNextMonth = nextMonthStart(now);
  if (firstOfNextMonth - now < LAST_MINUTES_MS) {
    setResponseHeader(event, 'Retry-After', Math.ceil((firstOfNextMonth - now) / 1000));
    throw createError({
      statusCode: 503,
      statusMessage: 'Temporarily unavailable. Please retry shortly.',
      data: { reason: BILLING_ROLLOVER }
    });
  }

  const account = await getAccount(uid, { fresh: true });
  if (!account) {
    throw createError({ statusCode: 404, statusMessage: 'No developer account found.' });
  }
  if (account.plan !== 'free') {
    throw createError({
      statusCode: 409,
      statusMessage: 'You already have a plan. Change level from the dashboard instead.'
    });
  }

  const stripe = getStripe();
  const baseKey = PLANS[plan].stripeBasePriceLookupKey!;
  const prices = await priceIdsByLookupKey(stripe, [baseKey, OVERAGE_PRICE_LOOKUP_KEY]);
  const metadata = { product: API_PRODUCT, uid, plan };
  // Uncached POST, so the request's own origin is the portal it was called from
  const origin = getRequestURL(event).origin;

  const deferMinimum = proRataPence(PLANS[plan].priceGbp! * 100, now) < MINIMUM_CHARGE_PENCE;
  // a minute before the anchor at the latest, which is at least 34 minutes away
  const expiresAt = Math.min(now + SESSION_MS, firstOfNextMonth - MINUTE_MS);

  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    line_items: [
      { price: prices[baseKey], quantity: 1 },
      { price: prices[OVERAGE_PRICE_LOOKUP_KEY] }
    ],
    ...(account.stripeCustomerId
      ? { customer: account.stripeCustomerId }
      : email
        ? { customer_email: email }
        : {}),
    client_reference_id: uid,
    metadata,
    // `startPlan` and `minimum` outlive a level change, which rewrites `plan`
    subscription_data: {
      metadata: { ...metadata, startPlan: plan, ...(deferMinimum ? { minimum: 'deferred' } : {}) },
      billing_cycle_anchor: Math.floor(firstOfNextMonth / 1000),
      proration_behavior: deferMinimum ? 'none' : 'create_prorations'
    },
    expires_at: Math.floor(expiresAt / 1000),
    success_url: `${origin}/dashboard?checkout=success`,
    cancel_url: `${origin}/pricing?checkout=cancelled`
  });
  return { url: session.url };
});
