// An API subscription whose payment retries ran out ends on Free, and the user is told (decided
// 2026-12-04). Stripe's "Manage failed payments" setting decides what it does then: cancel the
// subscription (reason `payment_failed`, what test mode does) or mark it `unpaid`. Either way the
// webhook has already moved the account to Free; this makes sure the subscription really ends, so
// an `unpaid` one can't block a new checkout or be revived, and voids its open invoice, which a
// cancel leaves open and collectable (both checked in test mode on 2026-03-25.dahlia).
import type Stripe from 'stripe';

/**
 * Marks our own cancel of an `unpaid` subscription, which Stripe records as
 * `cancellation_requested`: without it, a redelivery after the cancel couldn't tell it from a
 * cancellation the user asked for (checked in test mode: the comment is kept).
 */
export const FAILED_PAYMENT_COMMENT = 'bmr:payment_failed';

/**
 * Checkout's cancel of an `unpaid` subscription while the account upgrades: deliberately not
 * FAILED_PAYMENT_COMMENT, so its `deleted` event doesn't send "moved to Free" mid-upgrade.
 */
export const REPLACED_AT_CHECKOUT_COMMENT = 'bmr:replaced_at_checkout';

/** What `endFailedSubscription` found: `latest` is the subscription as it first read it. */
export type EndResult = { ended: boolean; latest: Stripe.Subscription };

/** True for a subscription that ended because its payment retries ran out. */
export const endedByFailedPayment = (subscription: Stripe.Subscription): boolean =>
  subscription.status === 'unpaid' ||
  (subscription.status === 'canceled' &&
    (subscription.cancellation_details?.reason === 'payment_failed' ||
      subscription.cancellation_details?.comment === FAILED_PAYMENT_COMMENT));

/**
 * Cancels the subscription if Stripe hasn't, and voids its unpaid invoices: open ones, and ones
 * Stripe's settings marked uncollectible, which can still be paid. Checks Stripe first, so a
 * redelivered `unpaid` event can't end a subscription that has since been paid: `ended` is false
 * then, and `latest` says what it is now.
 * A failure throws, so the webhook answers 500 and Stripe redelivers the event.
 */
export const endFailedSubscription = async (
  stripe: Stripe,
  id: string,
  { comment = FAILED_PAYMENT_COMMENT }: { comment?: string } = {}
): Promise<EndResult> => {
  const latest = await stripe.subscriptions.retrieve(id);
  if (!endedByFailedPayment(latest)) {
    return { ended: false, latest };
  }
  if (latest.status !== 'canceled') {
    // a second cancel answers resource_missing, so check what a failed one left; if that check
    // fails too, the cancel's own error is the one worth reporting
    await stripe.subscriptions
      .cancel(id, { cancellation_details: { comment } })
      .catch(async (error: unknown) => {
        const status = await stripe.subscriptions.retrieve(id).then(
          (after) => after.status,
          () => null
        );
        if (status !== 'canceled') {
          throw error;
        }
      });
  }
  const unpaid = await Promise.all(
    (['open', 'uncollectible'] as const).map((status) =>
      stripe.invoices.list({ subscription: id, status, limit: 100 })
    )
  );
  // a concurrent run (the `deleted` event our cancel causes, or checkout) may void it first
  await Promise.all(
    unpaid.flatMap(({ data }) =>
      data.map(({ id: invoice }) =>
        stripe.invoices.voidInvoice(invoice).catch(async (error: unknown) => {
          const status = await stripe.invoices.retrieve(invoice).then(
            (after) => after.status,
            () => null
          );
          if (status !== 'void') {
            throw error;
          }
        })
      )
    )
  );
  return { ended: true, latest };
};
