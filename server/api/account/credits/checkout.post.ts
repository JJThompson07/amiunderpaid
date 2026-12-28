// POST /api/account/credits/checkout (openspec credits, design §3): starts a hosted Checkout for
// one of the two bundles. The bundle, its price and its credits come from `CREDIT_BUNDLES` only,
// never the request, and the currency from where the user lives (openspec us-credits): dollars for
// US residents, pounds for UK ones. US sales tax is added only while its switch is on. Credits are added by the webhook alone, once the payment has gone through.
// An optional `returnTo` (openspec spend-credits) brings the user back to the page they topped up
// from: only one of our own `/account/…` paths, checked here, never a full URL.
import {
  bundlePriceFor,
  CONSUMER_CREDITS_PRODUCT,
  creditBundleById,
  safeConsumerReturnPath
} from '../../../../shared/utils/credits';
import { redactCredentials } from '../../../../shared/utils/sanitize';
import {
  creditsCurrencyOf,
  defineConsumerHandler,
  getConsumerAccount,
  isConsumerCreditsTaxEnabled,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { getConsumerStripe } from '../../../utils/consumer/stripe';

const unavailable = (): Error =>
  createError({
    statusCode: 503,
    statusMessage: 'Payments are unavailable. Please retry shortly.'
  });

const logFailure = (error: unknown): void => {
  // eslint-disable-next-line no-console -- a failed checkout must show in the logs
  console.error(
    'Credits checkout failed:',
    redactCredentials(error instanceof Error ? error.message : String(error))
  );
};

export default defineConsumerHandler(async (event): Promise<{ url: string }> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'creditsCheckout');
  const { uid, email, emailVerified } = await requireConsumer(event);
  // a verified address: the receipt goes to it, and the welcome rules rest on it
  if (!emailVerified || !email) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Verify your email to buy credits.',
      data: { reason: 'email-verification-required' }
    });
  }
  await limitConsumerByUser(event, uid, 'creditsCheckout');

  const body = ((await readBody(event).catch(() => null)) ?? {}) as Record<string, unknown>;
  if (body.consentAccepted !== true) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Tick the box to continue.',
      data: { reason: 'consent-required' }
    });
  }
  const bundle = creditBundleById(body.bundleId);
  if (!bundle) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Choose a bundle.',
      data: { reason: 'invalid-bundle' }
    });
  }
  const hasReturn = body.returnTo !== undefined && body.returnTo !== null && body.returnTo !== '';
  const returnTo = hasReturn ? safeConsumerReturnPath(body.returnTo) : null;
  if (hasReturn && !returnTo) {
    throw createError({
      statusCode: 400,
      statusMessage: 'That page is not available.',
      data: { reason: 'invalid-return-path' }
    });
  }
  const account = await getConsumerAccount(uid);
  if (!account) {
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  const currency = creditsCurrencyOf(account);
  const price = bundlePriceFor(bundle, currency);
  // pounds never carry tax (not VAT-registered, 5a); dollars do only while the switch is on
  const tax =
    currency === 'USD' && isConsumerCreditsTaxEnabled()
      ? { automatic_tax: { enabled: true }, billing_address_collection: 'auto' as const }
      : {};

  // a missing key is a 500 from getConsumerStripe, before any call is made
  const stripe = getConsumerStripe();
  let priceId: string | undefined;
  try {
    const prices = await stripe.prices.list({
      lookup_keys: [price.stripeLookupKey],
      active: true,
      limit: 1
    });
    priceId = prices.data[0]?.id;
  } catch (error) {
    logFailure(error);
    throw unavailable();
  }
  if (!priceId) {
    // eslint-disable-next-line no-console -- the setup script hasn't been run on this account
    console.error('Credits checkout misconfigured: no active price for', price.stripeLookupKey);
    throw createError({ statusCode: 500, statusMessage: 'Credits are misconfigured.' });
  }

  // an uncached POST, so the request's own origin is the site it was called from
  const origin = getRequestURL(event).origin;
  const back = returnTo ? `&returnTo=${encodeURIComponent(returnTo)}` : '';
  const metadata = {
    product: CONSUMER_CREDITS_PRODUCT,
    uid,
    bundleId: bundle.id,
    credits: String(bundle.credits)
  };
  try {
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [{ price: priceId, quantity: 1 }],
      customer_email: email,
      client_reference_id: uid,
      // on by default, it can charge in another currency (design pre-flight 0.2)
      adaptive_pricing: { enabled: false },
      ...tax,
      metadata: { ...metadata, consentAccepted: 'true' },
      payment_intent_data: { metadata },
      success_url: `${origin}/account/credits?checkout=success&session_id={CHECKOUT_SESSION_ID}${back}`,
      cancel_url: `${origin}/account/credits?checkout=cancelled${back}`
    });
    if (!session.url) {
      throw new Error(`Checkout session ${session.id} has no url`);
    }
    return { url: session.url };
  } catch (error) {
    logFailure(error);
    throw unavailable();
  }
});
