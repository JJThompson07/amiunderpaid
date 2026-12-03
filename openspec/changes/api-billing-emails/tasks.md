## 1. Pre-flight

- [x] 1.1 (User, read-only; webhook events recorded 2026-12-03: the three subscription/checkout events only, so 8.2 is needed. Stripe's customer email settings still to check, under 8.3) In the live Stripe dashboard, note which events the production webhook endpoint is subscribed to, and whether Stripe's "successful payments" and "failed payments" customer emails are on. Record both in FEATURE_STEPS.md. The rollout tasks 8.2 and 8.3 depend on them.
- [x] 1.2 Test mode: invoice metadata, billing reasons, £0 overage lines, failed-renewal fields (design pre-flights 1–4).
- [x] 1.3 The logo's URL on `www.benchmarkmyrole.com`, the domain's DNS host and MX, and Resend's `idempotencyKey` (design pre-flights 5–6).

## 2. Deciding which email

- [x] 2.1 In `server/utils/api/billing.ts`, add `isApiInvoiceEvent(event)`: true for `invoice.paid` and `invoice.payment_failed` when `parent.subscription_details.metadata.product === 'bmr_api'`. Unit tests cover:
  - both types, with and without the metadata;
  - a non-API invoice;
  - another event type.
- [x] 2.2 In new `server/utils/api/billingEmails.ts`, add `invoiceEmailFor(invoice)`. It returns `receipt`, `failed` or null, following design D1. Unit tests cover:
  - each billing reason;
  - `amount_paid` of 0;
  - `subscription_update` for both event types.
- [x] 2.3 Add `planChangeEmailFor(event, account)`, built on the same level-change detection as `levelChangeAllowance`. It returns the old and new levels, the charge type (now / deferred minimum / credit) and the amount, from `levelChangePence`, and null for a renewal. Unit tests cover:
  - the spec scenarios: up £2.58, up 32p → £1 deferred, down £2.58 credit;
  - a renewal;
  - a metadata-only update.

## 3. Rendering

- [x] 3.1 Add `renderReceipt`, `renderPaymentFailed` and `renderPlanChange`, which return `{ subject, html, text }` through `renderBrandedEmail` with the `benchmarkmyrole` brand and `https://www.benchmarkmyrole.com`. Amounts are formatted as `£0.00`, dates in en-GB UTC, and £0 lines are dropped.
- [x] 3.2 Unit tests:
  - each spec scenario's text: the £7.20 receipt with three lines, "tried again on 2 February", "the last automatic attempt" when `next_payment_attempt` is null, the three plan change wordings, and "December now includes 10,160 requests";
  - the plaintext part matches the HTML's content;
  - HTML in a line description is escaped.

## 4. Sending exactly once

- [x] 4.1 Add `sendBillingEmail(deps, identity, uid, fallbackEmail, message)`, following design D3/D4:
  - check the `api_billing_emails/<identity>` marker;
  - resolve the recipient through Firebase Auth, falling back to `fallbackEmail`;
  - send through Resend from `billing@benchmarkmyrole.com` with `idempotencyKey: identity`;
  - write the marker.

  Its error handling:
  - A missing `resendApiKey` or a missing recipient is logged and skipped.
  - A Resend error throws, with its message passed through `redactCredentials` before it's logged (CODE_STANDARDS §9.6).

- [x] 4.2 Unit tests cover:
  - an existing marker means no send;
  - the Firebase email is used, with the fallback when there's none;
  - no address means a skip and no marker;
  - no key means a skip;
  - a Resend error throws and writes no marker;
  - the idempotency key and the sender are passed to Resend.
- [x] 4.3 Register `api_billing_emails` in `firestore.rules` as `allow read, write: if false`, with a rules test in `tests/firestore.spec.ts` (CODE_STANDARDS §7).

## 5. Webhook

- [x] 5.1 In `server/api/stripe/webhook.post.ts`, route `isApiInvoiceEvent` events to the invoice email. After `applyApiBillingEvent` for `customer.subscription.updated`, send the plan change email.
  - For a charge made at once, retrieve the subscription's `latest_invoice` to get its amount and hosted URL.
  - A send error answers 503 with `'Temporarily unavailable.'` (CODE_STANDARDS §9.3/9.4), so no provider name reaches Stripe's dashboard.
- [x] 5.2 Extend `server/api/stripe/tests/webhook.spec.ts`:
  - a receipt on `invoice.paid`;
  - none for `subscription_update`;
  - a failed-payment email;
  - a plan change email after the account is updated;
  - a send failure gives 503;
  - a redelivered event sends nothing more;
  - a non-API invoice is acknowledged without an email.

## 6. Verification

- [x] 6.1 `pnpm test:verify` passes, with ≥80% per-file coverage on `billingEmails.ts` and the files it changes.
- [x] 6.2 (Done 2026-12-03: all five rendered and checked in Chrome; test copies sent to support@amiunderpaid.com from billing@benchmarkmyrole.com, user-approved.) Render each email to HTML files in the scratchpad from the spec scenarios, and check them in a browser (logo, colours, line table, links).
- [x] 6.4 Review fixes (agy-pr-review run 1): a zero-charge level change has its own wording; no plan change email for an ignored event, including on redelivery; only auth/user-not-found means no address (other Auth errors retry); the plan change email checks its marker before reading Stripe and falls back to the invoice's address.
- [x] 6.3 Run `agy-pr-review -p -b feature/benchmarkmyrole-api`, report the output and wait for the user. Then archive the change and sync the spec in the PR.

## 7. Documentation

- [x] 7.1 In FEATURE_STEPS.md, add the rollout steps in section 8 under the integration branch's deploy stage, with the exact DNS records Resend gives.

## 8. Rollout (human-gated, before the integration branch deploys)

- [x] 8.1 (User) Add `benchmarkmyrole.com` in Resend and add its DNS records in Vercel DNS. I prepare the records; the user adds them. Confirm the domain shows Verified **before** the deploy (design, Risks).
- [x] 8.2 (User) Subscribe the live Stripe webhook endpoint to `invoice.paid` and `invoice.payment_failed`.
- [x] 8.3 (User, done 2026-12-03: failed-payment emails were already off; Successful payments now off) Turn off Stripe's customer emails for successful payments and failed payments.
- [ ] 8.4 (User) After the deploy, check that the next real API invoice sends one branded receipt from `billing@benchmarkmyrole.com`, and no Stripe receipt.
