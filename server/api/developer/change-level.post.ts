// POST /api/developer/change-level (openspec api-keys-metering-billing, design D4): move a Hobby or
// Team subscription to another Hobby or Team level by swapping only its base item, with
// prorations. The overage item never changes, so no usage is lost (task 1.3). The account's plan
// changes when the webhook sees the updated subscription, not here.
//
// The new allowance applies at once (design D4), so an upgrade's proration is invoiced and paid
// now: a declined card leaves the subscription unchanged and answers 402. A downgrade's credit
// waits for the next invoice. Only a subscription in good standing can change level, so an
// overdue one can't buy a higher level it won't pay for.
//
// Pro rata to the second (openspec api-billing-calendar-month, design D2/D4): the proration is
// fixed at `proratedAt`, and the update's metadata carries `fromPlan` and `proratedAt` so the
// webhook moves the month's allowance by the same share. An upgrade whose proration comes to less
// than £1 charges nothing now: it skips the proration and puts the £1 minimum charge on the 1st's
// invoice instead, and the allowance moves by £1's share all the same.
//
// The current level is read from the subscription itself: the account's plan only catches up
// when the webhook lands, so a second change made before then would compare against a stale one.
import {
  API_PRODUCT,
  baseItem,
  getStripe,
  levelFromLookupKey,
  priceIdsByLookupKey
} from '../../utils/api/billing';
import {
  defineDeveloperHandler,
  limitByIp,
  readPaidLevel,
  requireCheckoutEnabled,
  requireDeveloper
} from '../../utils/api/developer';
import { getAccount, isPaidLevel, MINIMUM_PRICE_LOOKUP_KEY, PLANS } from '../../utils/api/plans';
import { MINIMUM_CHARGE_PENCE, proRataPence } from '~~/shared/utils/apiBilling';

const CHANGEABLE_STATUSES = new Set(['active', 'trialing']);

export default defineDeveloperHandler(async (event) => {
  requireCheckoutEnabled();
  await limitByIp(event, 'billing');
  const { uid } = await requireDeveloper(event);
  const plan = await readPaidLevel(event);

  const account = await getAccount(uid, { fresh: true });
  if (!account || !isPaidLevel(account.plan) || !account.subscriptionId) {
    throw createError({
      statusCode: 409,
      statusMessage: 'Only Hobby and Team subscriptions can change level here.'
    });
  }
  const stripe = getStripe();
  const subscription = await stripe.subscriptions.retrieve(account.subscriptionId);
  if (!CHANGEABLE_STATUSES.has(subscription.status)) {
    throw createError({
      statusCode: 409,
      statusMessage: 'Settle the outstanding payment before changing level.'
    });
  }
  const item = baseItem(subscription);
  const current = levelFromLookupKey(item?.price.lookup_key);
  if (!item || !current) {
    throw new Error(`Subscription for ${uid} has no API base item`);
  }
  if (current === plan) {
    return { plan, changed: false };
  }
  const baseKey = PLANS[plan].stripeBasePriceLookupKey!;

  const fromPence = (PLANS[current].priceGbp ?? 0) * 100;
  const toPence = (PLANS[plan].priceGbp ?? 0) * 100;
  const upgrade = toPence > fromPence;
  // Stripe prorates to the second, so the arithmetic uses the same whole second
  const proratedAt = Math.floor(Date.now() / 1000);
  const at = proratedAt * 1000;
  // what Stripe would itemise: the new level's remaining time less the old level's unused time
  const stripeCharge = proRataPence(toPence, at) - proRataPence(fromPence, at);
  const deferMinimum = upgrade && stripeCharge < MINIMUM_CHARGE_PENCE;
  const prices = await priceIdsByLookupKey(
    stripe,
    deferMinimum ? [baseKey, MINIMUM_PRICE_LOOKUP_KEY] : [baseKey]
  );
  // checked in Stripe test mode: with no proration nothing is invoiced now, and the minimum lands
  // on the 1st's invoice with the next month
  const billing = deferMinimum
    ? {
        proration_behavior: 'none' as const,
        add_invoice_items: [{ price: prices[MINIMUM_PRICE_LOOKUP_KEY]! }]
      }
    : upgrade
      ? {
          proration_date: proratedAt,
          proration_behavior: 'always_invoice' as const,
          payment_behavior: 'error_if_incomplete' as const
        }
      : { proration_date: proratedAt, proration_behavior: 'create_prorations' as const };
  try {
    await stripe.subscriptions.update(account.subscriptionId, {
      items: [{ id: item.id, price: prices[baseKey] }],
      ...billing,
      metadata: {
        product: API_PRODUCT,
        uid,
        plan,
        fromPlan: current,
        proratedAt: String(proratedAt)
      }
    });
  } catch (error) {
    if ((error as { type?: string }).type === 'StripeCardError') {
      throw createError({ statusCode: 402, statusMessage: 'The payment was declined.' });
    }
    throw error;
  }
  return { plan, changed: true };
});
