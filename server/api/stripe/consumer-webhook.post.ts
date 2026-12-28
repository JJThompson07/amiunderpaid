// POST /api/stripe/consumer-webhook (openspec credits, design §4): Am I Underpaid's own Stripe
// account, kept apart from the BenchmarkMyRole webhook at /api/stripe/webhook (Platform decision 2).
// It acts only on what the signed event carries, and only on objects marked `ami_credits`. Any
// store or email failure answers 503, so Stripe redelivers; the ledger writes are idempotent, so a
// redelivery adds or removes nothing twice and only retries what failed.
import type { H3Event } from 'h3';
import type Stripe from 'stripe';
import {
  CONSUMER_CREDITS_PRODUCT,
  consumerCurrencyOfStripe,
  creditBundleById
} from '../../../shared/utils/credits';
import type { CreditBundle } from '../../../shared/utils/credits';
import type { Currency } from '../../../shared/utils/exchangeRate';
import { redactCredentials } from '../../../shared/utils/sanitize';
import { idOf } from '../../utils/api/stripeId';
import { sendCreditReceiptEmail } from '../../utils/consumer/creditReceiptEmail';
import {
  applyCreditPurchase,
  applyCreditRefund,
  isStripeEventProcessed,
  recordIgnoredStripeEvent
} from '../../utils/consumer/credits';
import { getConsumerStripe } from '../../utils/consumer/stripe';
import { useAdminFirestore } from '../../utils/firebase';
import { resendSender } from '../../utils/resend';
import { supportAlert } from '../../utils/supportAlert';
import type { AlertSender } from '../../utils/supportAlert';

const RECEIVED = { received: true } as const;

/** Log why, then answer 503 so Stripe redelivers. */
const retryLater = (context: string, error: unknown): never => {
  // eslint-disable-next-line no-console -- Stripe redelivers; the log shows why it had to
  console.error(
    `Credits webhook: ${context}; Stripe will redeliver the event:`,
    redactCredentials(error instanceof Error ? error.message : String(error))
  );
  throw createError({ statusCode: 503, statusMessage: 'Temporarily unavailable.' });
};

const ignore = async (
  alert: AlertSender,
  stripeEvent: Stripe.Event,
  reason: string,
  detail: string
): Promise<typeof RECEIVED> => {
  await recordIgnoredStripeEvent(stripeEvent.id, { type: stripeEvent.type, reason });
  await alert(`Credits webhook ignored ${stripeEvent.type}: ${reason}`, detail);
  return RECEIVED;
};

type PaidAmounts = { currency: Currency; priceMinor: number; taxMinor: number | null };

/**
 * What the session charged, if it's exactly the bundle's price in a currency we sell in, before
 * any tax (openspec us-credits). The tax is Stripe's own figure; pounds never carry any. The
 * currency is the one Stripe charged, not where the user lives now: someone who moved country
 * between starting checkout and paying still gets what they paid for, recorded as they paid it.
 */
const paidAmounts = (
  session: Stripe.Checkout.Session,
  bundle: CreditBundle
): PaidAmounts | null => {
  const currency = consumerCurrencyOfStripe(session.currency);
  if (!currency) {
    return null;
  }
  const subtotal = session.amount_subtotal ?? session.amount_total;
  const tax = session.total_details?.amount_tax ?? 0;
  if (
    subtotal !== bundle.prices[currency].amountMinor ||
    !Number.isInteger(tax) ||
    tax < 0 ||
    (currency === 'GBP' && tax !== 0) ||
    session.amount_total !== subtotal + tax
  ) {
    return null;
  }
  return { currency, priceMinor: subtotal, taxMinor: tax > 0 ? tax : null };
};

const handlePurchase = async (
  stripeEvent:
    Stripe.CheckoutSessionCompletedEvent | Stripe.CheckoutSessionAsyncPaymentSucceededEvent,
  alert: AlertSender,
  resendApiKey: string | undefined
): Promise<typeof RECEIVED> => {
  const session = stripeEvent.data.object;
  const metadata = session.metadata ?? {};
  // another product on this account, or a delayed payment that hasn't cleared yet (its
  // async_payment_succeeded event comes later)
  if (metadata.product !== CONSUMER_CREDITS_PRODUCT || session.payment_status !== 'paid') {
    return RECEIVED;
  }
  const bundle = creditBundleById(metadata.bundleId);
  const uid = typeof metadata.uid === 'string' && metadata.uid ? metadata.uid : null;
  const paid = bundle ? paidAmounts(session, bundle) : null;
  if (!uid || !bundle || !paid) {
    return ignore(
      alert,
      stripeEvent,
      'unexpected-session',
      `Session ${session.id} was paid but doesn't match a bundle (bundle ${String(metadata.bundleId)}, ${String(session.amount_subtotal)} + ${String(session.total_details?.amount_tax ?? 0)} tax = ${String(session.amount_total)} ${String(session.currency)}). No credits were added; check it in Stripe.`
    );
  }
  const result = await applyCreditPurchase({
    eventId: stripeEvent.id,
    eventType: stripeEvent.type,
    uid,
    sessionId: session.id,
    paymentIntentId: idOf(session.payment_intent),
    bundle,
    ...paid
  });
  if (result.outcome === 'no-account') {
    await alert(
      'Credits paid for a deleted account',
      `Session ${session.id} (${uid}) was paid after the account was deleted. No credits were added; refund it in Stripe.`
    );
    return RECEIVED;
  }
  if (!result.purchase) {
    return RECEIVED;
  }
  try {
    await sendCreditReceiptEmail(
      { db: useAdminFirestore(), send: resendSender(resendApiKey), now: Date.now },
      {
        sessionId: session.id,
        uid,
        credits: bundle.credits,
        ...paid,
        paidAt: Date.parse(result.purchase.createdAt),
        balanceAfter: result.purchase.balanceAfter,
        displayName: result.displayName
      },
      session.customer_email ?? session.customer_details?.email ?? null
    );
  } catch (error) {
    retryLater('receipt failed', error);
  }
  return RECEIVED;
};

const handleRefund = async (
  stripeEvent: Stripe.ChargeRefundedEvent,
  alert: AlertSender
): Promise<typeof RECEIVED> => {
  const charge = stripeEvent.data.object;
  const metadata = charge.metadata ?? {};
  if (metadata.product !== CONSUMER_CREDITS_PRODUCT) {
    return RECEIVED;
  }
  // a redelivery of a refund already handled (or ignored) stops here, before asking Stripe
  if (await isStripeEventProcessed(stripeEvent.id)) {
    return RECEIVED;
  }
  const uid = typeof metadata.uid === 'string' && metadata.uid ? metadata.uid : null;
  const paymentIntentId = idOf(charge.payment_intent);
  // a bundle is refunded whole or not at all; a partial refund from the dashboard is left to
  // support rather than guessed at
  if (!charge.refunded || !uid || !paymentIntentId) {
    return ignore(
      alert,
      stripeEvent,
      charge.refunded ? 'unexpected-charge' : 'partial-refund',
      `Charge ${charge.id} (${String(uid)}) was refunded ${String(charge.amount_refunded)} of ${String(charge.amount)}. No credits were removed; check the account.`
    );
  }
  // The payload doesn't carry its refunds on this API version (design pre-flight 0.2), so they're
  // fetched: newest first, and only one that went through or is on its way.
  let refund: Stripe.Refund | undefined;
  try {
    const refunds = await getConsumerStripe().refunds.list({ charge: charge.id, limit: 10 });
    refund = refunds.data.find((item) => item.status === 'succeeded' || item.status === 'pending');
  } catch (error) {
    retryLater('refund lookup failed', error);
  }
  if (!refund) {
    return retryLater('no refund listed yet', new Error(`charge ${charge.id}`));
  }
  const adminUid = refund.metadata?.adminUid || null;
  const result = await applyCreditRefund({
    eventId: stripeEvent.id,
    uid,
    paymentIntentId,
    refundId: refund.id,
    adminUid
  });
  if (result.outcome === 'no-purchase') {
    await alert(
      'Credits refund with no purchase',
      `Refund ${refund.id} on charge ${charge.id} (${uid}) matches no purchase in the account's ledger. No credits were removed.`
    );
  } else if (result.depleted) {
    await alert(
      'Credits refund after some were spent',
      `Refund ${refund.id} (${uid}) took back a bundle that was partly spent; the balance stopped at 0.`
    );
  }
  return RECEIVED;
};

export default defineEventHandler(async (event: H3Event) => {
  const config = useRuntimeConfig();
  // a missing key or secret is the server's misconfiguration (500), not a bad request (§9.4)
  const stripe = getConsumerStripe();
  const secret = config.consumerStripeWebhookSecret as string | undefined;
  if (!secret) {
    throw createError({ statusCode: 500, statusMessage: 'Credits are misconfigured.' });
  }
  // the signature is computed over the raw body, so it must not be parsed first
  const rawBody = await readRawBody(event);
  const signature = getHeader(event, 'stripe-signature');
  if (!rawBody || !signature) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid signature' });
  }
  let stripeEvent: Stripe.Event;
  try {
    stripeEvent = stripe.webhooks.constructEvent(rawBody, signature, secret);
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Invalid signature' });
  }

  const resendApiKey = config.resendApiKey as string | undefined;
  const alert = supportAlert(resendApiKey);
  try {
    switch (stripeEvent.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
        return await handlePurchase(stripeEvent, alert, resendApiKey);
      case 'charge.refunded':
        return await handleRefund(stripeEvent, alert);
      default:
        return RECEIVED;
    }
  } catch (error) {
    if (isError(error)) {
      throw error;
    }
    retryLater('store failed', error);
  }
});
