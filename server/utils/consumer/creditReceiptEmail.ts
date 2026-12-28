/**
 * The receipt for a credit bundle (openspec credits, design §4). Stripe's own receipts are off, so
 * this is the one the buyer gets: sent once from the Am I Underpaid account address through Resend,
 * with replies going to support, where refunds are asked for. A marker in
 * `consumer_credit_receipts/{sessionId}` stops a redelivered event sending it again, and Resend's
 * idempotency key covers two deliveries arriving together.
 *
 * The copy is English here, like every server email (api-billing-emails D5): the i18n locale files
 * are the client app's and aren't loaded in Nitro handlers. It's the approved mock-up's
 * (`credits.html`, 22 Dec 2026).
 */
import type { Firestore } from 'firebase-admin/firestore';
import { AUTH_FROM } from '../authEmails';
import { renderBrandedEmail } from '../emailTemplate';
import type { DataBoxItem } from '../emailTemplate';
import type { EmailMessage, SendEmail } from '../resend';
import { REFUND_WINDOW_DAYS } from '../../../shared/utils/credits';
import { type Currency, formatCurrency } from '../../../shared/utils/exchangeRate';
import { redactCredentials } from '../../../shared/utils/sanitize';

export const CONSUMER_CREDIT_RECEIPTS_COLLECTION = 'consumer_credit_receipts';
export const CREDIT_RECEIPT_REPLY_TO = 'support@amiunderpaid.com';
/** The site a receipt links to, by the currency paid: dollars come from US residents (us-credits). */
export const CREDIT_RECEIPT_SITE_URLS: Record<Currency, string> = {
  GBP: 'https://www.amiunderpaid.co.uk',
  USD: 'https://www.amiunderpaid.com'
};

export type CreditReceipt = {
  sessionId: string;
  uid: string;
  credits: number;
  /** What Stripe charged (openspec us-credits): the price before tax, and any sales tax. */
  currency: Currency;
  priceMinor: number;
  taxMinor: number | null;
  /** When the purchase was applied, in ms. */
  paidAt: number;
  balanceAfter: number;
  /** The account's display name, for the greeting. */
  displayName: string | null;
};

export type CreditReceiptDeps = {
  db: Firestore;
  /** null when no Resend key is configured: nothing can be sent. */
  send: SendEmail | null;
  now: () => number;
};

export type CreditReceiptResult = 'sent' | 'already-sent' | 'no-sender' | 'no-recipient';

const money = (minor: number, currency: Currency): string =>
  formatCurrency(minor / 100, currency, 2);

/** A UTC date in the buyer's English: "23 Dec 2026" in pounds, "Dec 23, 2026" in dollars. */
const formatDate = (ms: number, currency: Currency): string =>
  new Date(ms).toLocaleDateString(currency === 'USD' ? 'en-US' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC'
  });

const DAY_MS = 24 * 60 * 60 * 1000;

export const renderCreditReceipt = (receipt: CreditReceipt): EmailMessage => {
  const credits = `${receipt.credits} credits`;
  const { currency } = receipt;
  const tax = receipt.taxMinor ?? 0;
  const paid = money(receipt.priceMinor + tax, currency);
  const refundBy = formatDate(receipt.paidAt + REFUND_WINDOW_DAYS * DAY_MS, currency);
  const siteUrl = CREDIT_RECEIPT_SITE_URLS[currency];
  const heading = receipt.displayName ? `Hi ${receipt.displayName},` : 'Hi,';
  const paragraphs = [
    'Thanks for your purchase. Your credits are ready to use.',
    `Credits never expire. If you don't use any of these credits, you can ask for a refund until ${refundBy} by replying to this email.`
  ];
  // no VAT line: Am I Underpaid isn't VAT registered (5a decisions). US sales tax gets its own
  // lines only when some was charged (openspec us-credits)
  const taxRows: DataBoxItem[] =
    tax > 0
      ? [
          { label: 'Subtotal', value: money(receipt.priceMinor, currency) },
          { label: 'Sales tax', value: money(tax, currency) }
        ]
      : [];
  const rows: DataBoxItem[] = [
    { label: 'Bought', value: credits },
    ...taxRows,
    { label: 'Paid', value: paid },
    { label: 'Date', value: formatDate(receipt.paidAt, currency) },
    { label: 'Your balance', value: `${receipt.balanceAfter} credits` }
  ];
  const cta = { label: 'See your credits', url: `${siteUrl}/account/credits` };
  return {
    subject: `Your receipt: ${credits}`,
    html: renderBrandedEmail({
      brand: 'amiunderpaid',
      siteUrl,
      heading,
      paragraphs,
      dataBox: rows,
      cta
    }),
    text: [
      heading,
      ...paragraphs,
      rows.map((row) => `${row.label}: ${row.value}`).join('\n'),
      `${cta.label}: ${cta.url}`,
      'The Team at Am I Underpaid'
    ].join('\n\n'),
    replyTo: CREDIT_RECEIPT_REPLY_TO
  };
};

/**
 * Send the receipt once per Checkout Session. Throws (with credentials redacted) when Resend
 * refuses it, so the webhook answers 503 and Stripe redelivers: the purchase is already applied
 * and idempotent, so only the email is retried.
 */
export const sendCreditReceiptEmail = async (
  deps: CreditReceiptDeps,
  receipt: CreditReceipt,
  to: string | null
): Promise<CreditReceiptResult> => {
  const marker = deps.db.collection(CONSUMER_CREDIT_RECEIPTS_COLLECTION).doc(receipt.sessionId);
  if ((await marker.get()).exists) {
    return 'already-sent';
  }
  if (!deps.send) {
    // eslint-disable-next-line no-console -- a missing key can't be fixed by a redelivery, so it's logged, not retried
    console.error('Credit receipt skipped: no Resend key configured:', receipt.sessionId);
    return 'no-sender';
  }
  if (!to) {
    // eslint-disable-next-line no-console -- nowhere to send it; the event is still acknowledged
    console.error('Credit receipt skipped: no address for the purchase:', receipt.sessionId);
    return 'no-recipient';
  }
  try {
    await deps.send(
      { ...renderCreditReceipt(receipt), from: AUTH_FROM.amiunderpaid, to },
      `consumer-credit-receipt-${receipt.sessionId}`
    );
  } catch (error) {
    throw new Error(redactCredentials(error instanceof Error ? error.message : String(error)));
  }
  // never the address: the uid finds the account, the session finds the purchase
  await marker.set({ uid: receipt.uid, sentAt: new Date(deps.now()).toISOString() });
  return 'sent';
};
