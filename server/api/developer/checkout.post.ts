// POST /api/developer/checkout (openspec api-keys-metering-billing, design D6): a Stripe Checkout
// session moving a Free account onto a Hobby or Team level. The account changes only when the
// webhook sees the completed session.
//
// Every subscription renews on the 1st (openspec api-billing-calendar-month, design D1): it's
// anchored to the next 1st and Stripe charges the rest of this month pro rata. A pro-rata charge
// under £1 gets a one-off line making it up to £1.
import { API_PRODUCT, getStripe, minimumTopUp, priceIdsByLookupKey } from '../../utils/api/billing';
import {
  defineDeveloperHandler,
  limitByIp,
  readPaidLevel,
  requireCheckoutEnabled,
  requireDeveloper
} from '../../utils/api/developer';
import { getAccount, OVERAGE_PRICE_LOOKUP_KEY, PLANS } from '../../utils/api/plans';
import { MINIMUM_CHARGE_PENCE, nextMonthStart, proRataPence } from '~~/shared/utils/apiBilling';

export default defineDeveloperHandler(async (event) => {
  requireCheckoutEnabled();
  await limitByIp(event, 'billing');
  const { uid, emailVerified, email } = await requireDeveloper(event);
  if (!emailVerified) {
    throw createError({ statusCode: 403, statusMessage: 'Verify your email to upgrade.' });
  }
  const plan = await readPaidLevel(event);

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

  const now = Date.now();
  const proRata = proRataPence(PLANS[plan].priceGbp! * 100, now);
  const topUp =
    proRata < MINIMUM_CHARGE_PENCE
      ? [
          {
            price_data: await minimumTopUp(
              stripe,
              prices[baseKey]!,
              MINIMUM_CHARGE_PENCE - proRata
            ),
            quantity: 1
          }
        ]
      : [];

  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    line_items: [
      { price: prices[baseKey], quantity: 1 },
      { price: prices[OVERAGE_PRICE_LOOKUP_KEY] },
      ...topUp
    ],
    ...(account.stripeCustomerId
      ? { customer: account.stripeCustomerId }
      : email
        ? { customer_email: email }
        : {}),
    client_reference_id: uid,
    metadata,
    subscription_data: {
      metadata,
      billing_cycle_anchor: Math.floor(nextMonthStart(now) / 1000),
      proration_behavior: 'create_prorations'
    },
    success_url: `${origin}/dashboard?checkout=success`,
    cancel_url: `${origin}/pricing?checkout=cancelled`
  });
  return { url: session.url };
});
