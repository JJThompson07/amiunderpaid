import type Stripe from 'stripe';
import {
  applyApiBillingEvent,
  DUPLICATE_SUBSCRIPTION,
  getStripe,
  isApiBillingEvent,
  isApiInvoiceEvent
} from '~~/server/utils/api/billing';
import {
  firebaseUserEmail,
  resendSender,
  sendInvoiceEmail,
  sendPlanChangeEmail,
  sendPlanEndedEmail
} from '~~/server/utils/api/billingEmails';
import type { BillingEmailDeps } from '~~/server/utils/api/billingEmails';
import type { ApiBillingEvent } from '~~/server/utils/api/billing';
import { getFirestore } from 'firebase-admin/firestore';
import { containDuplicateSubscription } from '~~/server/utils/api/duplicateSubscription';
import { endedByFailedPayment, endFailedSubscription } from '~~/server/utils/api/failedPayment';
import { getRedis } from '~~/server/utils/api/redis';
import { readUsage } from '~~/server/utils/api/metering';
import { idOf } from '~~/server/utils/api/stripeId';
import { reportEndedMonth } from '~~/server/utils/api/reportUsage';
import { supportAlert } from '~~/server/utils/supportAlert';
import { redactCredentials } from '~~/shared/utils/sanitize';

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig();
  // A missing secret is the server's misconfiguration (500), not a bad request (CODE_STANDARDS §9.4)
  const stripe = getStripe();
  if (!config.stripeWebhookSecret) {
    throw createError({ statusCode: 500, statusMessage: 'Billing is misconfigured.' });
  }

  // The signature is computed over the raw body, so it must not be parsed first
  const rawBody = await readRawBody(event);
  const stripeSignature = getHeader(event, 'stripe-signature');
  if (!rawBody || !stripeSignature) {
    throw createError({ statusCode: 400, message: 'Invalid signature' });
  }

  let stripeEvent: Stripe.Event;
  try {
    stripeEvent = stripe.webhooks.constructEvent(
      rawBody,
      stripeSignature,
      config.stripeWebhookSecret
    );
  } catch {
    throw createError({ statusCode: 400, message: 'Invalid signature' });
  }

  const emailDeps = (): BillingEmailDeps => ({
    db: getFirestore(),
    send: resendSender(config.resendApiKey as string | undefined),
    userEmail: firebaseUserEmail,
    now: Date.now
  });
  // A billing email that fails to send answers 503, so Stripe redelivers the event and it's retried
  // (openspec api-billing-emails, design D3); the event's billing state is deduped by stripe_events
  const sendOrRetry = async (send: () => Promise<unknown>): Promise<void> => {
    try {
      await send();
    } catch (error) {
      // eslint-disable-next-line no-console -- Stripe retries; the log shows why it had to
      console.error(
        'Billing email failed; Stripe will redeliver the event:',
        redactCredentials(error instanceof Error ? error.message : String(error))
      );
      throw createError({ statusCode: 503, statusMessage: 'Temporarily unavailable.' });
    }
  };

  // Receipts and payment-failed emails for API invoices (openspec api-billing-emails, design D6)
  if (isApiInvoiceEvent(stripeEvent)) {
    const invoiceEvent = stripeEvent;
    await sendOrRetry(() =>
      sendInvoiceEmail(emailDeps(), invoiceEvent.type, invoiceEvent.data.object)
    );
    return { received: true };
  }

  // BenchmarkMyRole API subscriptions (openspec api-keys-metering-billing, design D6) carry
  // metadata.product = 'bmr_api'. applyApiBillingEvent writes api_accounts and the stripe_events
  // dedup marker in one transaction. Every other event (including any left over from the retired
  // territory product) is acknowledged so Stripe stops retrying it.
  if (isApiBillingEvent(stripeEvent)) {
    const db = getFirestore();
    const outcome = await applyApiBillingEvent(stripeEvent as Stripe.Event & ApiBillingEvent, {
      db,
      client: stripe,
      usageSoFar: async (uid, at) => {
        const usage = await readUsage(uid, { db, now: at });
        if (!usage.complete) {
          throw new Error('Usage store unavailable: no baseline for a new subscription');
        }
        return usage.used;
      }
    });

    // A second subscription from a second Checkout tab (audit C5): the account kept its first one,
    // so cancel this one, refund it and tell support. Only on the first delivery (a redelivery
    // comes back as 'ignored'), and never failing the webhook, so it can't refund twice
    if (typeof outcome === 'object' && outcome.outcome === DUPLICATE_SUBSCRIPTION) {
      const session = stripeEvent.data.object as Stripe.Checkout.Session;
      const duplicate = idOf(session.subscription);
      if (duplicate) {
        await containDuplicateSubscription(
          stripe,
          { uid: session.metadata?.uid ?? '', kept: outcome.kept, duplicate },
          supportAlert(config.resendApiKey as string | undefined)
        );
      }
    }

    // Payment retries ran out: the account is on Free already. End the subscription for good, void
    // its unpaid invoices and tell the user (decided 2026-12-04). On every delivery, since each step
    // is safe to repeat: a failure throws, and Stripe's redelivery finishes the job. An ignored event
    // is for a subscription that isn't the account's (a stray duplicate): it's ended too, but the
    // account keeps its plan, so the user isn't told it moved to Free
    if (stripeEvent.type !== 'checkout.session.completed') {
      const subscription = stripeEvent.data.object as Stripe.Subscription;
      if (endedByFailedPayment(subscription)) {
        const { ended, latest } = await endFailedSubscription(stripe, subscription.id);
        if (ended && outcome !== 'ignored') {
          await sendOrRetry(() => sendPlanEndedEmail(emailDeps(), latest, stripe.invoices));
        }
      }
    }

    // A subscription that just ended gets its last month's overage reported now, while its final
    // invoice is still a draft (openspec api-billing-calendar-month, design D5). The downgrade has
    // already been applied, so a failure here is only logged: the hourly run's tail retries it.
    const uid = (stripeEvent.data.object as { metadata?: Stripe.Metadata | null }).metadata?.uid;
    if (stripeEvent.type !== 'checkout.session.completed' && uid) {
      try {
        await reportEndedMonth({ db, redis: getRedis(), stripe, now: Date.now() }, uid);
      } catch (error) {
        // eslint-disable-next-line no-console -- the hourly tail retries; the log shows why it had to
        console.error(
          'Final API overage report failed; the hourly run will retry:',
          redactCredentials(error instanceof Error ? error.message : String(error))
        );
      }
    }

    // a level change gets its confirmation once the month's new allowance is recorded. Not for an
    // event the account ignored (a stale subscription's); a duplicate still sends, since a 503
    // retry of an applied event arrives as one
    if (outcome !== 'ignored' && stripeEvent.type === 'customer.subscription.updated') {
      await sendOrRetry(() => sendPlanChangeEmail(emailDeps(), stripeEvent, stripe.invoices));
    }
  }

  return { received: true };
});
