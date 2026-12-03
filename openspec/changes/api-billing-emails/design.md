# Design

## Context

API billing is in Stripe (`api-keys-metering-billing`, `api-billing-calendar-month`), and the Stripe webhook (`server/api/stripe/webhook.post.ts`) applies subscription events to `api_accounts` through `applyApiBillingEvent`, which dedupes them with a `stripe_events` marker. Today it ignores invoice events. `server/utils/emailTemplate.ts` (`renderBrandedEmail`) already has a `benchmarkmyrole` brand (logo `benchmarkmyrole-logo.png`, orange `#dd8c40`), and nothing in the app calls it since the recruiter portal was retired. The server already sends Resend email (support alerts from `alerts@amiunderpaid.com`) with the private `resendApiKey`.

## Pre-flights (done while proposing, test mode, test clocks deleted)

1. **Every API invoice carries the subscription's metadata.** `parent.subscription_details.metadata` holds `product: bmr_api`, `uid` and `plan` on the first invoice, the upgrade's invoice (which also has `fromPlan`), and renewals. That metadata is the invoice's own frozen copy, taken when the invoice is finalised.
2. **Billing reasons.**
   - The first payment is `subscription_create`.
   - An upgrade's invoice (`always_invoice`) is `subscription_update`. Its lines are the unused-time credit, the remaining-time charge and any `bmr_api_minimum` line.
   - A renewal is `subscription_cycle`, and so is **a cancelled plan's final invoice** (only the overage line, e.g. 1,200 × £0.001 = £1.20).
   - So `subscription_update` picks out exactly the level-change invoices.
3. **A renewal lists an overage line even when it's £0** ("0 × BenchmarkMyRole API overage … 0"), so receipts filter out £0 lines.
4. **A failed renewal** leaves the invoice `open` with `attempt_count: 1` and `next_payment_attempt` set to about a day later, and `hosted_invoice_url` where it can be paid. The subscription becomes `past_due`, which still holds the paid level.
5. **Hosts.** `https://www.benchmarkmyrole.com/benchmarkmyrole-logo.png` serves the logo (200 `image/png`); the apex 307s to `www`, so emails use the `www` origin. benchmarkmyrole.com's DNS is on Vercel, and its MX is Google. Resend's sending records go on a `send.` subdomain, so they don't touch the MX.
6. **Resend's SDK (6.21)** accepts `idempotencyKey` on `emails.send`.
7. **Webhook endpoints.** No webhook endpoint is registered in test mode (it's tested with the Stripe CLI), so the live endpoint's subscribed events have to be checked by the user (task 1.1).

## Decisions

### D1. Where each email is triggered

- **Receipt:** `invoice.paid`, API metadata, `amount_paid > 0`, `billing_reason !== 'subscription_update'`.
- **Payment failed:** `invoice.payment_failed`, API metadata, `billing_reason !== 'subscription_update'`. A declined upgrade is refused synchronously (`payment_behavior: error_if_incomplete`) and the dashboard shows the 402, so an email would describe a change that never happened.
- **Plan change:** the `customer.subscription.updated` event that `levelChangeAllowance` already recognises as a level change. It compares the base level in `previous_attributes` with the snapshot, so a renewal or a metadata-only update doesn't count. The email is sent after `applyApiBillingEvent`, so it can quote the month's allowance that the event just recorded.

**Alternative rejected:** sending the plan change email from `change-level.post.ts`. The webhook is where the change is confirmed, and it works for any future path that changes the level.

### D2. One email per upgrade (user decision, 2026-12-03)

The plan change email says what was charged:

- **Charged at once:** the amount is that update's invoice, the subscription's `latest_invoice`, retrieved by its id. The email links to that invoice's hosted page. The receipt rule in D1 skips `subscription_update` invoices, so that invoice gets no receipt.
- **Under the minimum:** "£1 will be added to your invoice on the 1st".
- **Downgrade:** "£X will be taken off your next invoice".

Which case applies, and the amount, comes from `levelChangePence(fromPlan, plan, proratedAt)`. That's the same arithmetic `change-level.post.ts` used to decide whether to defer, so the email can't disagree with the charge.

### D3. Exactly once

- **Identity:**
  - `receipt-<invoice id>`, and `failed-<invoice id>-<attempt_count>` (each failed attempt is its own email);
  - `plan-<event id>`. Each level change has its own event, and a renewal is never one.
- **The flow for each email:**
  1. Read `api_billing_emails/<identity>`. If it exists, skip.
  2. Send with `idempotencyKey: <identity>`. Resend dedupes for 24 hours, which covers two deliveries of one event arriving together.
  3. Write the marker (`{ kind, sentAt, uid }`).

  A crash between steps 2 and 3 is covered by Resend's key when Stripe redelivers within 24 hours. Redeliveries after that are rare, and at worst send a second copy.

- **Failure:** the send throws, the webhook answers 503 `'Temporarily unavailable.'`, and Stripe redelivers with backoff for up to three days.
  - A subscription event redelivered this way is already deduped by `stripe_events`, so its billing state isn't applied twice.
  - `reportEndedMonth` is idempotent.
- **Missing `resendApiKey`:** logged and skipped, not a 503. Redelivery can't fix a missing key, and it would hold up the subscription events behind it. This matches the existing alert emails.

### D4. Recipient

- The address is the Firebase user's email (`getAuth().getUser(uid)`), which is current and is the one the customer signs in with. If that user is missing or has no email, the invoice's `customer_email` is used.
  - Checkout sets the Stripe customer's email only when the customer is first created, so it can go stale if the customer later changes their sign-in email.
- With no address at all, the webhook logs that and acknowledges the event.

### D5. Content and copy

- **Rendering:** `renderBrandedEmail({ brand: 'benchmarkmyrole', siteUrl: 'https://www.benchmarkmyrole.com', … })`.
  - The data box shows the amount, date, invoice number and the plan.
  - Each charged line is its own data-box row: the Stripe line description, and the amount in `£0.00`.
  - The CTA links to the hosted invoice (receipt and payment failed) or the dashboard (plan change).
- **Plaintext:** a plaintext part goes with each email.
- **Dates:** in `en-GB` (e.g. "2 February 2027"), in UTC, because billing is.
- **Where the copy lives:** in `server/utils/api/billingEmails.ts`, in English, like every server email in the repo so far. The i18n locale files are loaded by the client app and aren't available to Nitro handlers. CODE_STANDARDS §6 covers text shown on the site. If review or implementation shows that server email copy needs a written rule, propose a CODE_STANDARDS addition then, not before.
- **What gets escaped:** every dynamic value goes through the template's escaping (`escapeHtml`). Stripe line descriptions are Stripe's text, not the customer's, but they're escaped all the same.

### D6. Routing in the webhook

`isApiInvoiceEvent(event)` is true for `invoice.paid` and `invoice.payment_failed` whose `parent.subscription_details.metadata.product === 'bmr_api'`. These events don't change `api_accounts`, so they go straight to `sendInvoiceEmail`. `customer.subscription.updated` keeps its current path, with `sendPlanChangeEmail` after `applyApiBillingEvent` and `reportEndedMonth`.

## Risks

- **Stripe's own receipts and failed-payment emails** must be turned off at rollout, or customers get two of each (task 8.3).
- **The live webhook endpoint** must be subscribed to the two invoice events, or no receipts or payment-failed emails are sent. Plan change emails would still go out (task 1.1, 8.2).
- **Sender verification:** until `benchmarkmyrole.com` is verified in Resend, sends from `billing@benchmarkmyrole.com` are rejected. That would answer 503 and Stripe would keep redelivering, so **the domain is verified before the deploy** (task 8.1).
