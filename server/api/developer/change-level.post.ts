// POST /api/developer/change-level (openspec api-keys-metering-billing, design D4): move a Hobby or
// Team subscription to another Hobby or Team level by swapping only its base item, with
// prorations. The overage item never changes, so no usage is lost (task 1.3). The account's plan
// changes when the webhook sees the updated subscription, not here.
import { API_PRODUCT, baseItem, getStripe, priceIdsByLookupKey } from '../../utils/api/billing';
import {
  defineDeveloperHandler,
  readPaidLevel,
  requireCheckoutEnabled,
  requireDeveloper
} from '../../utils/api/developer';
import { getAccount, isPaidLevel, PLANS } from '../../utils/api/plans';

export default defineDeveloperHandler(async (event) => {
  requireCheckoutEnabled();
  const { uid } = await requireDeveloper(event);
  const plan = await readPaidLevel(event);

  const account = await getAccount(uid);
  if (!account || !isPaidLevel(account.plan) || !account.subscriptionId) {
    throw createError({
      statusCode: 409,
      statusMessage: 'Only Hobby and Team subscriptions can change level here.'
    });
  }
  if (account.plan === plan) {
    return { plan, changed: false };
  }

  const stripe = getStripe();
  const subscription = await stripe.subscriptions.retrieve(account.subscriptionId);
  const item = baseItem(subscription);
  if (!item) {
    throw new Error(`Subscription for ${uid} has no API base item`);
  }
  const baseKey = PLANS[plan].stripeBasePriceLookupKey!;
  const prices = await priceIdsByLookupKey(stripe, [baseKey]);

  await stripe.subscriptions.update(account.subscriptionId, {
    items: [{ id: item.id, price: prices[baseKey] }],
    proration_behavior: 'create_prorations',
    metadata: { product: API_PRODUCT, uid, plan }
  });
  return { plan, changed: true };
});
