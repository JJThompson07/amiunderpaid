## Why

API usage is counted per UTC calendar month (`usageMonth`, `YYYY-MM`), but Stripe bills each subscription from the day it started. Checkout sets no billing anchor. So a subscriber who pays on the 15th has their allowance reset on the 1st instead of on the date they paid for. Cancelling makes this worse. Cancellation takes effect at the end of the billing period, so the paid plan ends on the 15th and the account drops to Free in the middle of a month whose count already includes its paid usage. The account is blocked at once instead of getting a fresh Free allowance. And the overage since the last hourly report is never billed: the webhook sets `plan: 'free'` (`server/utils/api/billing.ts`), and the hourly `reportUsage` only selects paid accounts.

The rule the user set (2026-12-03): a payment buys that month's calls. A customer keeps what they paid for until the paid period ends, and every month the limit resets to what they're paying for then, or to the Free limit. API checkout isn't live yet (Stripe live mode is still a rollout task), so no subscriber needs migrating.

## What Changes

- **Every Hobby and Team subscription is billed on the 1st of the month (UTC).** Checkout anchors the subscription to the next 1st. The first part-month is charged pro rata by Stripe, with a **£1 minimum**: a one-off top-up line makes up the difference when the pro-rata charge is under £1. From then on the paid period is the calendar month, the same month the usage counter already uses.
- **The first month's allowance is in proportion to the amount charged.** It's the level's monthly allowance × amount charged ÷ monthly price. For example, Hobby 15k (£10) taken on 16 December is charged £5.16 and includes 7,740 requests until 1 January. Hobby 5k (£5) taken on 29 December would be 48p pro rata, so it's charged £1 and includes 1,000 requests. Calls already made on Free that month still count.
- **Mid-month level changes follow the same rule.** An upgrade is charged the pro-rata difference (£1 minimum) and adds allowance in proportion. A downgrade's pro-rata credit removes allowance in proportion. The month's allowance is therefore what was paid for, not the full allowance of whichever level the account holds at the end of the month.
- **The final overage is billed when a subscription ends.** When `customer.subscription.deleted` arrives for a paid account, the webhook reports the ended month's remaining overage to Stripe before downgrading the account. The final invoice is still a draft for about an hour, and the test-mode pre-flight showed usage reported in that hour is billed. If that report fails, the next hourly run retries it.
- **The pricing page and dashboard say so.** They state that plans are billed on the 1st and that the first month is pro rata (minimum £1).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `api-metering-billing`:
  - Subscriptions are anchored to the 1st, with a pro-rata first charge (£1 minimum).
  - A month's allowance follows what was paid for.
  - Level changes are pro rata.
  - The ended month's overage is reported when a subscription is deleted.

## Impact

- **Code:**
  - `server/api/developer/checkout.post.ts`: billing anchor and £1 top-up.
  - `server/api/developer/change-level.post.ts`: a fixed `proration_date` and a £1 top-up on upgrades.
  - `server/utils/api/billing.ts`: the month's allowance on checkout and level change; the final report on deletion.
  - `server/utils/api/reportUsage.ts`: the stored allowance for the month is authoritative, and accounts that ended this month are still reported.
  - A new pure module for the pro-rata arithmetic.
  - i18n copy on the pricing page and dashboard.
- **Data:** `api_accounts/{uid}.monthlyAllowance[YYYY-MM]` (already written by the hourly run) becomes the record of what was paid for. A new `endedPlan` field records the paid level a cancelled account held until its final report is sent. No migration: there are no live subscribers.
- **Stripe:** checkout now creates subscriptions with `billing_cycle_anchor`. The overage meter and prices are unchanged.
- **Out of scope:** immediate cancellations (from the Stripe dashboard, or after failed payments) don't invoice final usage unless the cancellation passes `invoice_now`. They're logged in BACKLOG. Pay-as-you-go is a later feature.
