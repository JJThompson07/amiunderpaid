// A second paid API subscription for an account that already has one (codebase audit C5,
// 2026-12-03): Checkout now refuses and expires open sessions, but two tabs can still race. The
// account keeps its first subscription (applyApiBillingEvent); this cancels the duplicate, refunds
// its first payment in full, and tells support. Chosen by the user 2026-12-03.
//
// The payment is found through the first invoice's `payments` (checked in test mode on the pinned
// 2026-03-25.dahlia API, which has no `invoice.payment_intent`). A first invoice can be £0 (a
// deferred minimum), and then there's nothing to refund. Every Stripe call has an idempotency key,
// and nothing here throws: the webhook acknowledges the event either way, so a failure is reported
// in the alert rather than retried into a second refund.
import { Resend } from 'resend';
import type Stripe from 'stripe';
import { redactCredentials } from '../../../shared/utils/sanitize';

const ALERT_TO = 'support@amiunderpaid.com';
const ALERT_FROM = 'alerts@amiunderpaid.com';

export type DuplicateSubscription = {
  uid: string;
  /** The subscription the account keeps. */
  kept: string | null;
  /** The second subscription, which is cancelled and refunded. */
  duplicate: string;
};

export type ContainmentResult = {
  cancelled: boolean;
  /** Refund ids, one per payment of the first invoice. */
  refunds: string[];
  /** Pending invoice items removed from it (a deferred £1 minimum not yet billed). */
  removedItems: string[];
  /** What failed, already redacted. */
  failures: string[];
};

type AlertSender = (subject: string, text: string) => Promise<void>;

const idOf = (value: string | { id: string } | null | undefined): string | null =>
  typeof value === 'string' ? value : (value?.id ?? null);

const failure = (step: string, error: unknown): string =>
  `${step}: ${redactCredentials(error instanceof Error ? error.message : String(error))}`;

const refundFirstPayment = async (
  stripe: Stripe,
  subscription: string,
  result: ContainmentResult
): Promise<void> => {
  const invoices = await stripe.invoices.list({
    subscription,
    limit: 100,
    expand: ['data.payments']
  });
  const first = invoices.data.find((invoice) => invoice.billing_reason === 'subscription_create');
  for (const entry of first?.payments?.data ?? []) {
    const paymentIntent = idOf(entry.payment?.payment_intent);
    if (entry.status !== 'paid' || entry.payment?.type !== 'payment_intent' || !paymentIntent) {
      continue;
    }
    const refund = await stripe.refunds.create(
      {
        payment_intent: paymentIntent,
        metadata: { reason: 'duplicate-subscription', subscription }
      },
      { idempotencyKey: `bmr-duplicate-refund-${paymentIntent}` }
    );
    result.refunds.push(refund.id);
  }
};

// A checkout racing the first can be given the deferred £1 minimum as a pending invoice item
// before it's known to be a duplicate (applyApiBillingEvent adds it before its transaction).
// Remove it, so it's never billed on the customer's next invoice.
const removePendingItems = async (
  stripe: Stripe,
  customer: string,
  subscription: string,
  result: ContainmentResult
): Promise<void> => {
  const items = await stripe.invoiceItems.list({ customer, pending: true, limit: 100 });
  for (const item of items.data) {
    if (item.parent?.subscription_details?.subscription === subscription) {
      await stripe.invoiceItems.del(item.id);
      result.removedItems.push(item.id);
    }
  }
};

const alertText = (found: DuplicateSubscription, result: ContainmentResult): string =>
  [
    `API account ${found.uid} completed a second Checkout while it already had a subscription.`,
    `Kept: ${found.kept ?? 'unknown'}`,
    `Duplicate: ${found.duplicate} (${result.cancelled ? 'cancelled' : 'NOT cancelled'})`,
    result.refunds.length > 0
      ? `Refunded in full: ${result.refunds.join(', ')}`
      : 'Refunds: none made (its first invoice had no paid payment, or the refund failed)',
    ...(result.removedItems.length > 0
      ? [`Pending invoice items removed: ${result.removedItems.join(', ')}`]
      : []),
    ...(result.failures.length > 0
      ? ['', 'Failed, finish by hand in the Stripe dashboard:', ...result.failures]
      : [])
  ].join('\n');

/** Sends an alert through Resend; resolves either way, logging a failure. */
export const resendAlert =
  (apiKey: string | undefined): AlertSender =>
  async (subject, text) => {
    if (!apiKey) {
      // eslint-disable-next-line no-console -- no key, so the log is the only place this shows
      console.error(`${subject} (no Resend key, alert not sent)\n${text}`);
      return;
    }
    try {
      const { error } = await new Resend(apiKey).emails.send({
        from: ALERT_FROM,
        to: ALERT_TO,
        subject,
        text
      });
      if (error) {
        throw new Error(error.message);
      }
    } catch (error) {
      // eslint-disable-next-line no-console -- the alert is lost, so the log has to carry it
      console.error(`${subject} (alert failed: ${failure('send', error)})\n${text}`);
    }
  };

export const containDuplicateSubscription = async (
  stripe: Stripe,
  found: DuplicateSubscription,
  sendAlert: AlertSender
): Promise<ContainmentResult> => {
  const result: ContainmentResult = {
    cancelled: false,
    refunds: [],
    removedItems: [],
    failures: []
  };
  try {
    const cancelled = await stripe.subscriptions.cancel(
      found.duplicate,
      {},
      { idempotencyKey: `bmr-duplicate-cancel-${found.duplicate}` }
    );
    result.cancelled = true;
    const customer = idOf(cancelled.customer);
    if (customer) {
      await removePendingItems(stripe, customer, found.duplicate, result);
    }
  } catch (error) {
    result.failures.push(failure(result.cancelled ? 'remove pending items' : 'cancel', error));
  }
  try {
    await refundFirstPayment(stripe, found.duplicate, result);
  } catch (error) {
    result.failures.push(failure('refund', error));
  }
  // a £0 first invoice (deferred minimum) has nothing to refund, so don't claim a refund
  const summary =
    result.failures.length > 0
      ? 'needs action'
      : result.refunds.length > 0
        ? 'cancelled and refunded'
        : 'cancelled';
  await sendAlert(`Duplicate API subscription ${summary}`, alertText(found, result));
  return result;
};
