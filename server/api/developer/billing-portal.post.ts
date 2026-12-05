// POST /api/developer/billing-portal (openspec api-keys-metering-billing, design D4): a Stripe
// Billing Portal session on the API's own configuration (payment method, invoices, cancellation;
// level changes go through change-level).
import { findPortalConfiguration, getStripe } from '../../utils/api/billing';
import { defineDeveloperHandler, limitByIp, requireDeveloper } from '../../utils/api/developer';
import { getAccount } from '../../utils/api/plans';

export default defineDeveloperHandler(async (event) => {
  await limitByIp(event, 'billing');
  const { uid } = await requireDeveloper(event);
  const account = await getAccount(uid, { fresh: true });
  if (!account?.stripeCustomerId) {
    throw createError({ statusCode: 404, statusMessage: 'No billing account found.' });
  }

  const stripe = getStripe();
  const configuration = await findPortalConfiguration(stripe);
  if (!configuration) {
    throw new Error('API Billing Portal configuration missing: run the setup script');
  }
  const session = await stripe.billingPortal.sessions.create({
    customer: account.stripeCustomerId,
    configuration,
    return_url: `${getRequestURL(event).origin}/dashboard`
  });
  return { url: session.url };
});
