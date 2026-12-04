/**
 * Branded billing emails for the BenchmarkMyRole API (openspec api-billing-emails): a receipt for
 * each paid invoice, an email when a payment fails, and one confirmation per plan level change.
 * Each is sent once from billing@benchmarkmyrole.com through Resend: a marker in
 * `api_billing_emails` stops a redelivered event sending it again, and Resend's idempotency key
 * covers two deliveries arriving together (design D3).
 *
 * The copy is English here, like every server email: the i18n locale files are the client app's
 * and aren't loaded in Nitro handlers (design D5).
 */
import type Stripe from 'stripe';
import type { Firestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { Resend } from 'resend';
import { renderBrandedEmail } from '../emailTemplate';
import type { DataBoxItem } from '../emailTemplate';
import { levelChangeOf } from './billing';
import type { LevelChange } from './billing';
import { API_ACCOUNTS_COLLECTION, isPaidLevel, isPlanLevel, PLANS } from './plans';
import { idOf } from './stripeId';
import type { PlanFamily, PlanLevel } from './plans';
import { redactCredentials } from '../../../shared/utils/sanitize';
import { nextMonthStart, usageMonth } from '../../../shared/utils/apiBilling';

export const BILLING_EMAILS_COLLECTION = 'api_billing_emails';
export const BILLING_FROM = 'BenchmarkMyRole <billing@benchmarkmyrole.com>';
// the apex redirects here, and the logo is served from it (design pre-flight 5)
export const BILLING_SITE_URL = 'https://www.benchmarkmyrole.com';

export type EmailMessage = { subject: string; html: string; text: string };

/** Sends one email; Resend dedupes on `idempotencyKey` for 24 hours. */
export type SendEmail = (
  message: EmailMessage & { from: string; to: string },
  idempotencyKey: string
) => Promise<void>;

export type BillingEmailDeps = {
  db: Firestore;
  /** null when no Resend key is configured: nothing can be sent. */
  send: SendEmail | null;
  /** The account's Firebase sign-in address, or null. */
  userEmail: (uid: string) => Promise<string | null>;
  now: () => number;
};

// --- formatting ------------------------------------------------------------------------------

export const formatPence = (pence: number): string =>
  `${pence < 0 ? '-' : ''}£${(Math.abs(pence) / 100).toFixed(2)}`;

/** A UTC date in en-GB, e.g. "2 February 2027": billing runs on UTC (design D5). */
export const formatDate = (ms: number): string =>
  new Date(ms).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  });

const formatCount = (count: number): string => count.toLocaleString('en-GB');

// the plan families' names, as the dashboard shows them (developers.plans.*.name in the locales)
const FAMILY_NAMES: Readonly<Record<PlanFamily, string>> = {
  free: 'Free',
  hobby: 'Hobby',
  team: 'Team',
  enterprise: 'Enterprise'
};

/** "Hobby, 15,000 requests a month", as the dashboard names a level. */
export const levelName = (level: PlanLevel): string => {
  const plan = PLANS[level];
  const name = FAMILY_NAMES[plan.family];
  return plan.monthlyIncluded === null
    ? name
    : `${name}, ${formatCount(plan.monthlyIncluded)} requests a month`;
};

/** The plaintext part: the same paragraphs, rows and link as the HTML. */
const toText = (
  heading: string,
  paragraphs: string[],
  rows: DataBoxItem[],
  link: { label: string; url: string } | null
): string =>
  [
    heading,
    ...paragraphs,
    rows.map((row) => `${row.label}: ${row.value}`).join('\n'),
    link ? `${link.label}: ${link.url}` : '',
    'The Team at BenchmarkMyRole'
  ]
    .filter((part) => part !== '')
    .join('\n\n');

const render = (
  subject: string,
  heading: string,
  paragraphs: string[],
  rows: DataBoxItem[],
  link: { label: string; url: string } | null
): EmailMessage => ({
  subject,
  html: renderBrandedEmail({
    brand: 'benchmarkmyrole',
    siteUrl: BILLING_SITE_URL,
    heading,
    paragraphs,
    dataBox: rows,
    ...(link ? { cta: link } : {})
  }),
  text: toText(heading, paragraphs, rows, link)
});

// --- which email -------------------------------------------------------------------------------

export type InvoiceEmailKind = 'receipt' | 'failed';

/**
 * The email an API invoice event gets (design D1). A level change's invoice
 * (`subscription_update`) gets the plan change email instead of a receipt, and a declined upgrade
 * is refused on the dashboard, so neither gets an invoice email.
 */
export const invoiceEmailFor = (
  type: 'invoice.paid' | 'invoice.payment_failed',
  invoice: Stripe.Invoice
): InvoiceEmailKind | null => {
  if (invoice.billing_reason === 'subscription_update') {
    return null;
  }
  if (type === 'invoice.paid') {
    return invoice.amount_paid > 0 ? 'receipt' : null;
  }
  return 'failed';
};

// --- the three emails ---------------------------------------------------------------------------

const invoiceLink = (
  invoice: Stripe.Invoice,
  label: string
): { label: string; url: string } | null =>
  invoice.hosted_invoice_url ? { label, url: invoice.hosted_invoice_url } : null;

const invoiceNumberRow = (invoice: Stripe.Invoice): DataBoxItem[] =>
  invoice.number ? [{ label: 'Invoice number', value: invoice.number }] : [];

export const renderReceipt = (invoice: Stripe.Invoice): EmailMessage => {
  const paidAt = (invoice.status_transitions?.paid_at ?? invoice.created) * 1000;
  const total = formatPence(invoice.amount_paid);
  // a renewal lists the overage line even when nothing was used (design pre-flight 3)
  const lines = invoice.lines.data
    .filter((line) => line.amount !== 0)
    .map((line) => ({ label: line.description ?? 'Charge', value: formatPence(line.amount) }));
  return render(
    `Your BenchmarkMyRole receipt: ${total}`,
    'Thanks for your payment',
    [
      `We’ve received your payment of ${total} for the BenchmarkMyRole API.`,
      'Your plan is billed on the 1st of each month. Requests over its allowance are billed on the next month’s invoice.'
    ],
    [
      ...lines,
      { label: 'Total paid', value: total },
      { label: 'Date paid', value: formatDate(paidAt) },
      ...invoiceNumberRow(invoice)
    ],
    invoiceLink(invoice, 'View invoice')
  );
};

export const renderPaymentFailed = (invoice: Stripe.Invoice): EmailMessage => {
  const due = formatPence(invoice.amount_due);
  const next = invoice.next_payment_attempt;
  return render(
    'We couldn’t take your BenchmarkMyRole payment',
    'Your payment didn’t go through',
    [
      `Your payment of ${due} for the BenchmarkMyRole API was declined.`,
      next
        ? `We’ll try again on ${formatDate(next * 1000)}. Until it goes through, your API requests stop at your plan’s monthly allowance, with no overage. To keep your plan, pay the invoice or update your card before then.`
        : 'That was the last automatic attempt. If your plan moves to Free because of it, we’ll email you to say so.'
    ],
    [{ label: 'Amount due', value: due }, ...invoiceNumberRow(invoice)],
    // not after the last attempt: in production that one ends the plan and its invoice is voided,
    // so paying it then would leave the user on Free having paid (a cancelled plan's failed final
    // invoice is in BACKLOG)
    next ? invoiceLink(invoice, 'Pay invoice') : null
  );
};

/** A subscription whose payment retries ran out: the account is on Free now. */
export const renderPlanEnded = (level: PlanLevel | null, invoiceVoided: boolean): EmailMessage =>
  render(
    'Your BenchmarkMyRole plan has moved to Free',
    'Your plan has moved to Free',
    [
      `We couldn’t take payment for your ${level ? levelName(level) : 'paid'} plan after several attempts, so your account is now on the Free plan.`,
      // only what the invoice says happened: one paid or settled elsewhere wasn't cancelled
      `${invoiceVoided ? 'We’ve cancelled the unpaid invoice, so you won’t be charged for it. ' : ''}Your API keys keep working on the Free plan. If you’ve already used more than its monthly allowance this month, requests start again on the 1st. You can upgrade again from your dashboard at any time.`
    ],
    [{ label: 'Plan', value: levelName('free') }],
    { label: 'Go to your dashboard', url: `${BILLING_SITE_URL}/dashboard` }
  );

/** The invoice an upgrade charged at once, when it could be retrieved. */
export type ChargeInvoice = { amountPaid: number; url: string | null };

export const renderPlanChange = (
  change: LevelChange,
  includedThisMonth: number,
  chargeInvoice: ChargeInvoice | null
): EmailMessage => {
  const month = new Date(change.at).toLocaleDateString('en-GB', {
    month: 'long',
    timeZone: 'UTC'
  });
  const nextFirst = nextMonthStart(change.at);
  const price = PLANS[change.plan].priceGbp ?? 0;
  const charged =
    change.charged > 0 && !change.deferred ? (chargeInvoice?.amountPaid ?? change.charged) : 0;

  let money: string;
  let moneyRow: DataBoxItem;
  if (change.charged < 0) {
    money = `${formatPence(-change.charged)} for the rest of ${month} will be taken off your next invoice.`;
    moneyRow = { label: 'Credit', value: formatPence(-change.charged) };
  } else if (change.charged === 0) {
    // a downgrade in a month's last minutes: both pro-rata prices round to nothing
    money = `There’s nothing to charge or credit for the rest of ${month}.`;
    moneyRow = { label: 'Charged now', value: formatPence(0) };
  } else if (change.deferred) {
    money = `The difference for the rest of ${month} is under £1, so nothing was charged now. £1 will be added to your invoice on ${formatDate(nextFirst)}.`;
    moneyRow = { label: `Added on ${formatDate(nextFirst)}`, value: formatPence(change.charged) };
  } else {
    // the upgrade's invoice also takes any credit still waiting from an earlier downgrade this
    // month, so it can be less than the upgrade cost, or nothing
    const covered = change.charged - charged;
    if (charged === 0) {
      money = `Nothing was charged now: your credit from earlier this month covered the difference for the rest of ${month}.`;
    } else if (covered > 0) {
      money = `We’ve charged ${formatPence(charged)} for the rest of ${month}; your credit from earlier this month covered ${formatPence(covered)}.`;
    } else {
      money = `We’ve charged ${formatPence(charged)} for the rest of ${month}.`;
    }
    moneyRow = { label: 'Charged now', value: formatPence(charged) };
  }

  const link =
    chargeInvoice?.url && change.charged > 0 && !change.deferred
      ? { label: 'View invoice', url: chargeInvoice.url }
      : { label: 'Go to your dashboard', url: `${BILLING_SITE_URL}/dashboard` };

  return render(
    `Your BenchmarkMyRole plan is now ${levelName(change.plan)}`,
    'Your plan has changed',
    [
      `You’ve moved from ${levelName(change.fromPlan)} to ${levelName(change.plan)}.`,
      money,
      `${month} now includes ${formatCount(includedThisMonth)} requests. From ${formatDate(nextFirst)} your plan is £${price} a month.`
    ],
    [
      { label: 'Plan', value: levelName(change.plan) },
      moneyRow,
      { label: `Included in ${month}`, value: `${formatCount(includedThisMonth)} requests` }
    ],
    link
  );
};

// --- sending once -------------------------------------------------------------------------------

/** Sends with the private Resend key, or null when there's none (design D3). */
export const resendSender = (apiKey: string | undefined): SendEmail | null => {
  if (!apiKey) {
    return null;
  }
  const resend = new Resend(apiKey);
  return async (message, idempotencyKey) => {
    const { error } = await resend.emails.send(message, { idempotencyKey });
    if (error) {
      throw new Error(`Billing email failed: ${error.name} ${error.message}`);
    }
  };
};

/**
 * The Firebase user's sign-in address, or null when the user or its address is gone. Any other
 * error (an Auth outage) is thrown, so the webhook answers 503 and the email is retried rather
 * than dropped for want of an address.
 */
export const firebaseUserEmail = async (uid: string): Promise<string | null> => {
  try {
    return (await getAuth().getUser(uid)).email ?? null;
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === 'auth/user-not-found') {
      return null;
    }
    throw error;
  }
};

export type SendResult = 'sent' | 'already-sent' | 'no-sender' | 'no-recipient';

/**
 * Send `message` once for `identity` (design D3/D4). A send error throws, with no marker written,
 * so the webhook answers 503 and Stripe redelivers the event.
 */
export const sendBillingEmail = async (
  deps: BillingEmailDeps,
  identity: string,
  uid: string,
  fallbackEmail: string | null,
  message: EmailMessage
): Promise<SendResult> => {
  const marker = deps.db.collection(BILLING_EMAILS_COLLECTION).doc(identity);
  if ((await marker.get()).exists) {
    return 'already-sent';
  }
  if (!deps.send) {
    // eslint-disable-next-line no-console -- a missing key can't be fixed by a redelivery, so it's logged, not retried
    console.error('Billing email skipped: no Resend key configured:', identity);
    return 'no-sender';
  }
  const to = (await deps.userEmail(uid)) ?? fallbackEmail;
  if (!to) {
    // eslint-disable-next-line no-console -- nowhere to send it; the event is still acknowledged
    console.error('Billing email skipped: no address for the account:', identity);
    return 'no-recipient';
  }
  try {
    await deps.send({ ...message, from: BILLING_FROM, to }, identity);
  } catch (error) {
    throw new Error(redactCredentials(error instanceof Error ? error.message : String(error)));
  }
  await marker.set({ uid, sentAt: deps.now(), kind: identity.split('-')[0] });
  return 'sent';
};

// --- per event ----------------------------------------------------------------------------------

/** The receipt or payment-failed email for an API invoice event, if it gets one. */
export const sendInvoiceEmail = async (
  deps: BillingEmailDeps,
  type: 'invoice.paid' | 'invoice.payment_failed',
  invoice: Stripe.Invoice
): Promise<SendResult | null> => {
  const kind = invoiceEmailFor(type, invoice);
  const uid = invoice.parent?.subscription_details?.metadata?.uid;
  if (!kind || !uid) {
    return null;
  }
  // each failed attempt is its own email
  const identity =
    kind === 'receipt' ? `receipt-${invoice.id}` : `failed-${invoice.id}-${invoice.attempt_count}`;
  const message = kind === 'receipt' ? renderReceipt(invoice) : renderPaymentFailed(invoice);
  return sendBillingEmail(deps, identity, uid, invoice.customer_email ?? null, message);
};

/** The month's recorded allowance after the change, or the new level's full one. */
const includedAfter = (
  account: Record<string, unknown> | undefined,
  change: LevelChange
): number => {
  const recorded = (account?.monthlyAllowance as Record<string, unknown> | undefined)?.[
    usageMonth(change.at)
  ];
  return typeof recorded === 'number' && Number.isFinite(recorded)
    ? Math.max(0, recorded)
    : (PLANS[change.plan].monthlyIncluded ?? 0);
};

/**
 * The plan change confirmation for a level change event, sent after the webhook has applied it,
 * so the month's allowance it quotes is the one just recorded (design D1/D2). An upgrade charged
 * at once quotes that update's invoice, the subscription's `latest_invoice`.
 */
export const sendPlanChangeEmail = async (
  deps: BillingEmailDeps,
  event: Stripe.Event,
  invoices: { retrieve: (id: string) => Promise<Stripe.Invoice> }
): Promise<SendResult | null> => {
  const change = levelChangeOf(event);
  const subscription = event.data.object as Stripe.Subscription;
  const uid = subscription.metadata?.uid;
  if (!change || !uid) {
    return null;
  }
  const identity = `plan-${event.id}`;
  // a redelivered event that already sent its email needs neither the account nor Stripe
  if ((await deps.db.collection(BILLING_EMAILS_COLLECTION).doc(identity).get()).exists) {
    return 'already-sent';
  }
  const account = (await deps.db.collection(API_ACCOUNTS_COLLECTION).doc(uid).get()).data();
  const latestId = idOf(subscription.latest_invoice);
  let chargeInvoice: ChargeInvoice | null = null;
  let fallbackEmail: string | null = null;
  if (change.charged > 0 && !change.deferred && latestId) {
    const invoice = await invoices.retrieve(latestId);
    chargeInvoice = { amountPaid: invoice.amount_paid, url: invoice.hosted_invoice_url ?? null };
    fallbackEmail = invoice.customer_email ?? null;
  }
  return sendBillingEmail(
    deps,
    identity,
    uid,
    fallbackEmail,
    renderPlanChange(change, includedAfter(account, change), chargeInvoice)
  );
};

/** The "moved to Free" email for a subscription whose payment retries ran out, once per subscription. */
export const sendPlanEndedEmail = async (
  deps: BillingEmailDeps,
  subscription: Stripe.Subscription,
  invoices: { retrieve: (id: string) => Promise<Stripe.Invoice> }
): Promise<SendResult | null> => {
  const uid = subscription.metadata?.uid;
  if (!uid) {
    return null;
  }
  const identity = `ended-${subscription.id}`;
  // the `deleted` event our own cancel causes comes here too: once sent, it needs nothing else
  if ((await deps.db.collection(BILLING_EMAILS_COLLECTION).doc(identity).get()).exists) {
    return 'already-sent';
  }
  // only the subscription that took the account off a paid plan (applyApiBillingEvent records it):
  // not a stray one, and not one that failed while the account was already on Free
  const account = (await deps.db.collection(API_ACCOUNTS_COLLECTION).doc(uid).get()).data();
  if (account?.lapsedSubscription !== subscription.id) {
    return null;
  }
  const plan = subscription.metadata?.plan;
  const level = isPlanLevel(plan) && isPaidLevel(plan) ? plan : null;
  // the failed invoice says whether it was voided, and gives the invoice emails' fallback address
  const latestId = idOf(subscription.latest_invoice);
  const invoice = latestId ? await invoices.retrieve(latestId) : null;
  return sendBillingEmail(
    deps,
    identity,
    uid,
    invoice?.customer_email ?? null,
    renderPlanEnded(level, invoice?.status === 'void')
  );
};
