// An API subscription whose payment retries ran out ends on Free, and the user is told (decided
// 2026-12-04). Stripe's "Manage failed payments" setting decides what it does then: cancel the
// subscription (reason `payment_failed`, what test mode does) or mark it `unpaid`. Either way the
// webhook has already moved the account to Free; this makes sure the subscription really ends, so
// an `unpaid` one can't block a new checkout or be revived, and voids its open invoice, which a
// cancel leaves open and collectable (both checked in test mode on 2026-03-25.dahlia).
import type Stripe from 'stripe';

/** True for a subscription that ended because its payment retries ran out. */
export const endedByFailedPayment = (subscription: Stripe.Subscription): boolean =>
  subscription.status === 'unpaid' ||
  (subscription.status === 'canceled' &&
    subscription.cancellation_details?.reason === 'payment_failed');

/**
 * Cancels the subscription if Stripe hasn't, and voids its open invoices. Checks Stripe first, so a
 * redelivered `unpaid` event can't end a subscription that has since been paid: returns null then.
 * A failure throws, so the webhook answers 500 and Stripe redelivers the event.
 */
export const endFailedSubscription = async (
  stripe: Stripe,
  id: string
): Promise<Stripe.Subscription | null> => {
  const latest = await stripe.subscriptions.retrieve(id);
  if (!endedByFailedPayment(latest)) {
    return null;
  }
  if (latest.status !== 'canceled') {
    // a second cancel answers resource_missing, so check what a failed one left
    await stripe.subscriptions.cancel(id).catch(async (error: unknown) => {
      if ((await stripe.subscriptions.retrieve(id)).status !== 'canceled') {
        throw error;
      }
    });
  }
  const open = await stripe.invoices.list({ subscription: id, status: 'open', limit: 100 });
  await Promise.all(open.data.map(({ id: invoice }) => stripe.invoices.voidInvoice(invoice)));
  return latest;
};
