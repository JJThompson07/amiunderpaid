# Proposal

## Why

Paid API plans are now billed on the 1st (`api-billing-calendar-month`), and some charges don't match what the customer did that day: a £1 minimum is charged on the 1st for a start or upgrade made late in the month, and a cancelled plan's last overage is billed after it ends. Today the only emails about those charges come from Stripe's own receipt emails, which aren't branded and don't explain them. Customers should get a branded BenchmarkMyRole email, sent from `billing@benchmarkmyrole.com` through Resend, that explains each charge.

## What Changes

- **A receipt for each paid API invoice.** It covers the first payment, each renewal on the 1st (including a deferred £1 minimum and the previous month's overage), and a cancelled plan's final invoice. It lists each charged line, the total, the date and a link to Stripe's hosted invoice. Lines of £0, such as an unused overage line, are left out.
- **A payment-failed email.** When an API invoice's payment fails, it states the amount due and the next retry date (or that none is left), with a link to pay.
- **A plan change confirmation.** When a Hobby or Team level changes, it names the old and new levels and says what happened to the money: charged now (with a link to the invoice), £1 added to the 1st's invoice, or credited on the next invoice. It also gives this month's included requests. **An upgrade charged straight away gets this one email, not a receipt as well** (user decision, 2026-12-03).
- **Each email is sent once.** The webhook records a marker per email in a new `api_billing_emails` collection and passes Resend an idempotency key. A failed send answers the webhook with 503, so Stripe redelivers the event and the send is retried.
- The webhook handles two more event types for API invoices: `invoice.paid` and `invoice.payment_failed`. An invoice belongs to the API when its `parent.subscription_details.metadata.product` is `bmr_api`.

Not in scope:

- A "welcome" or "plan started" email when checkout charges nothing (the deferred £1). The first receipt arrives with the 1st's invoice.
- Usage alerts.
- Emails for amiunderpaid's retired territory product.
- Pay-as-you-go, which comes later.

## Capabilities

### New Capabilities

- `api-billing-emails`: which branded emails an API customer gets about their bill, when, from which address, what each says, and that each is sent exactly once.

### Modified Capabilities

None. The `api-metering-billing` requirements are unchanged. The emails read the billing state but don't change it.

## Impact

- **Code:**
  - `server/api/stripe/webhook.post.ts`: two more event types, and a plan change email after `applyApiBillingEvent`.
  - New `server/utils/api/billingEmails.ts`, which decides, renders and sends the emails, with tests.
  - `server/utils/emailTemplate.ts`, used unchanged with the existing `benchmarkmyrole` brand.
  - `firestore.rules` and `tests/firestore.spec.ts`: the new `api_billing_emails` collection, denied to clients.
- **Config:** no new secrets. The emails use the existing `resendApiKey`, and the sender address is a constant.
- **Human gates (rollout):**
  - Verify `benchmarkmyrole.com` as a sending domain in Resend. The DNS records go on Vercel DNS; I prepare them and the user adds them.
  - Subscribe the live Stripe webhook endpoint to `invoice.paid` and `invoice.payment_failed`.
  - Turn off Stripe's own customer emails for successful and failed payments, so customers don't get two of each.
