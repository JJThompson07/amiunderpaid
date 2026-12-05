# api-metering-billing Specification

## Purpose

How BenchmarkMyRole API usage is counted and billed. It defines the billable unit, the plan limits, counters shared across server instances with a durable fallback, exactly-once overage reporting to Stripe, and how an account's plan follows its Stripe subscription without losing usage when the plan changes.

## Requirements

### Requirement: Billable unit

Each v1 response with a 2xx status MUST count as exactly one billable request against the account that owns the key. Responses with any other status, including 429, MUST NOT be counted.

#### Scenario: Rate-limited request

- **WHEN** a request is rejected with 429 `rate_limited`
- **THEN** the account's usage count is unchanged

### Requirement: Counters shared across instances with a durable fallback

Usage counts and rate-limit windows MUST be held in a store shared across all server instances. If that store is unreachable, billable usage MUST be recorded durably elsewhere so that it is still reported, and rate limiting SHALL degrade to a per-instance limit rather than rejecting traffic.

#### Scenario: Redis unavailable

- **WHEN** the shared store errors while a 2xx response is produced
- **THEN** the request is recorded in the durable fallback and included in the next usage report

### Requirement: Plan limits

The Free plan (500 requests a month) MUST be hard-capped at its monthly included requests plus any bonus calls granted for that month, returning 429 `quota_exceeded` once reached. Hobby and Team levels MUST NOT be capped at their included requests; usage above them is billed as overage at £1 per 1,000 requests, up to a safety ceiling ("The safety ceiling covers the new plan, not a carry-over"), which returns 429 `quota_exceeded` and alerts support. While a Hobby or Team subscription's payment is overdue (`past_due`: Stripe is retrying a declined card), it MUST be hard-capped like Free, at its included requests plus that month's bonus calls and any overage billed before a carry-over, with no overage. Enterprise MUST NOT be capped. Every plan MUST enforce its per-second rate limit with 429 `rate_limited` and a `Retry-After` header. The limit SHALL apply per account, shared by all its keys, so keys an account kept after moving to a plan with fewer keys don't raise it.

#### Scenario: Free plan exhausted

- **WHEN** a free account has used its full monthly allowance
- **THEN** further requests receive 429 `quota_exceeded` until the next calendar month (UTC)

#### Scenario: Paid plan over its allowance

- **WHEN** a paid account exceeds its included requests
- **THEN** requests keep succeeding and the excess is billed as overage

#### Scenario: Paid plan with an overdue payment

- **WHEN** a Hobby account's renewal was declined and Stripe is retrying it (`past_due`), and the account has used its included requests
- **THEN** further requests receive 429 `quota_exceeded`, as on Free, until the payment goes through or the month ends

#### Scenario: Keys kept after a downgrade

- **WHEN** a Team account with 5 active keys moves to Free (2 requests a second) and sends requests on all 5 keys at once
- **THEN** at most 2 requests a second are served across the account, and the rest get 429 `rate_limited`

#### Scenario: Free plan with bonus calls

- **WHEN** a free account has 1,000 bonus calls for this month and has made 1,200 requests
- **THEN** its requests keep succeeding until it reaches 1,500

### Requirement: Exactly-once overage reporting to Stripe

For Hobby and Team accounts, the requests over the month's paid-for allowance (UTC calendar month, see "A month's allowance is what was paid for") SHALL be reported to a Stripe billing meter hourly, as the increase since the last report, with an idempotency identifier derived from the account, month and cumulative overage, so that retried or overlapping reporting runs never bill the same requests twice. A month's overage SHALL still be reported for 48 hours after the month ends, including for an account whose subscription ended with that month. A run that failed for an account SHALL be retried by the next run.

#### Scenario: Cron runs twice on the same count

- **WHEN** a `hobby_5k` account has used 7,000 requests in December and the reporting job runs twice before any more arrive
- **THEN** Stripe records 2,000 overage units for December, once

#### Scenario: Within the allowance

- **WHEN** a `team_50k` account has used 30,000 requests this month
- **THEN** nothing is sent to Stripe for it

### Requirement: Subscription state follows Stripe

The account's plan MUST be set from Stripe webhook events for API subscriptions only (identified by `product: 'bmr_api'` metadata), and any other Stripe event MUST be acknowledged without changing an API account. When an API subscription is deleted, the ended month's unreported overage MUST be reported to Stripe before the account downgrades to free, so it is billed on the subscription's final invoice. If that report fails, the downgrade MUST still happen and the hourly report MUST send it. A subscription that ended because its payments failed is the exception: its ended month's overage is written off (see below).

#### Scenario: Subscription cancelled

- **WHEN** a `hobby_5k` account that cancelled in December has used 5,600 requests by the end of December, of which 500 overage were reported, and Stripe sends `customer.subscription.deleted` at 00:00 UTC on 1 January
- **THEN** the remaining 100 overage units are reported for December, then the account's plan becomes `free`, and January starts with the free plan's 500 requests

#### Scenario: Final report fails

- **WHEN** reporting the final overage fails as the subscription is deleted
- **THEN** the account still becomes `free`, and the next hourly run reports the ended month's overage

### Requirement: Plan levels can change without losing usage

A Hobby or Team account SHALL be able to move to another Hobby or Team level from the dashboard. The change MUST take effect for key limits and the safety ceiling from the next request, and the current period's usage MUST still be billed. The price difference for the rest of the month MUST be charged (upgrade, £1 minimum) or credited (downgrade) pro rata, and the month's allowance MUST change by the same share of the difference between the two levels' allowances. An upgrade whose difference would be under £1 SHALL charge nothing at the time, and the £1 MUST be charged on the 1st's invoice; a renewal MUST NOT change the month's allowance again.

#### Scenario: Moving up a level mid-month

- **WHEN** a `hobby_5k` account that has used 7,000 requests moves to `hobby_15k` at 00:00 UTC on 16 December
- **THEN** it is charged £2.58 (£5 × 16/31), December's allowance becomes 10,160 (5,000 + 10,000 × £2.58 / £5), so no further overage is reported until it passes 10,160, and the 2,000 overage already reported stays billed

#### Scenario: Moving down a level mid-month

- **WHEN** a `hobby_15k` account moves to `hobby_5k` at 00:00 UTC on 16 December
- **THEN** the next invoice carries a £2.58 credit and December's allowance becomes 9,840 (15,000 − 10,000 × £2.58 / £5)

#### Scenario: Moving up a level late in the month

- **WHEN** a `hobby_15k` account moves to `hobby_30k` at 00:00 UTC on 30 December, when the difference would be 32p
- **THEN** nothing is charged now, the invoice on 1 January carries the £1 minimum with January's £15, and December's allowance rises by 15,000 × £1 / £5 = 3,000

### Requirement: Paid plans are billed by calendar month

Every Hobby and Team subscription SHALL renew on the 1st of each month (UTC), so the paid period is the same calendar month the usage counter uses. A subscription started mid-month MUST be charged for the rest of that month pro rata, by the share of the month's seconds left, with a minimum charge of £1. When the pro-rata charge would be under £1, nothing SHALL be charged at checkout, and the £1 MUST be charged on the 1st's invoice with the first full month, including when the subscription is cancelled before then. The pricing page and dashboard SHALL state that plans are billed on the 1st, that the first month is charged pro rata, and how the £1 minimum is charged.

#### Scenario: Subscribing mid-month

- **WHEN** a free account takes `hobby_15k` (£10 a month) at 00:00 UTC on 16 December
- **THEN** it is charged £5.16 now (16 of December's 31 days) and £10 on 1 January, and every later renewal falls on the 1st

#### Scenario: Pro-rata charge under the minimum

- **WHEN** a free account takes `hobby_5k` (£5 a month) at 00:00 UTC on 29 December, when the pro-rata charge would be 48p
- **THEN** nothing is charged at checkout, and the invoice on 1 January charges £1 for December's minimum and £5 for January

#### Scenario: Activated by the subscription update

- **WHEN** a subscription's payment completes asynchronously, so its `customer.subscription.updated` event activates the account before (or instead of) `checkout.session.completed`
- **THEN** the first month's allowance and any deferred £1 minimum are recorded from that event, once

### Requirement: A month's allowance is what was paid for

A paid account's included requests for a month SHALL be the sum, over each charge or credit for the month, of the level's allowance × the amount ÷ its price, rounded down, plus any carry-over under "A new subscription adds to the month's allowance". A full month's renewal includes the full allowance. Requests counted that month, on any plan, MUST count against it. Overage SHALL be reported against this allowance plus the month's bonus calls, which MUST NOT reduce overage already reported.

#### Scenario: First part-month

- **WHEN** a `hobby_15k` subscription starts at 00:00 UTC on 16 December and is charged £5.16
- **THEN** December includes 7,740 requests (15,000 × £5.16 / £10), and January includes 15,000

#### Scenario: Minimum charge

- **WHEN** a `hobby_5k` subscription starts on 29 December and is charged the £1 minimum
- **THEN** December includes 1,000 requests (5,000 × £1 / £5)

#### Scenario: Bonus calls before overage is reported

- **WHEN** a `hobby_5k` account on a full month has used 5,800 requests, nothing has been reported, and an admin grants 1,000 bonus calls
- **THEN** no overage is reported for it until it passes 6,000 requests

#### Scenario: Bonus calls after overage is reported

- **WHEN** 800 overage units were already reported for a `hobby_5k` account at 5,800 requests and an admin then grants 1,000 bonus calls
- **THEN** nothing is credited back, and no further overage is reported until the account passes 6,800 requests

### Requirement: A subscription whose payments failed ends on Free

When Stripe's payment retries for an API subscription run out and Stripe's "Manage failed payments" setting cancels the subscription or marks it `unpaid`, the subscription SHALL end and the account SHALL be on Free. (With the setting that leaves it `past_due`, the account keeps its level; that setting is not used.) The webhook MUST treat a subscription that is `unpaid`, or `canceled` with `cancellation_details.reason` `payment_failed`, as ended this way, and MUST mark its own cancel so a redelivered event still recognises it. It MUST cancel the subscription if Stripe hasn't and void its open and uncollectible invoices, so the unpaid amount can't be collected later. The failed renewal invoice also holds the previous month's overage, billed in arrears; voiding it writes that off too (decided 2026-12-04: the card was declined, and overdue use is capped at the allowance, so the loss is that invoice: the previous month's overage plus the current month's plan fee and the included requests served while it was overdue. The cap is per month, so if Stripe's retries run past the 1st, the next month's allowance is served and its renewal invoice is written off too). It MUST email the user once that the plan has moved to Free, but only when the subscription was the account's own. Its ended month's overage MUST NOT be reported: the card was declined throughout and the user is told they won't be charged, so it is written off. It MUST check the subscription's current status in Stripe first, and leave a subscription that has been paid since alone. Checkout MUST end an `unpaid` subscription the same way rather than refuse the upgrade, and MUST also void the invoices of one Stripe cancelled for failed payment that the webhook never ended. The email goes to the account's Firebase address, or the latest invoice's address when it has none. It says the unpaid invoice was cancelled only when that invoice is void.

#### Scenario: Retries run out and Stripe cancels the subscription

- **WHEN** a `hobby_15k` subscription's last retry fails and Stripe cancels it with reason `payment_failed`
- **THEN** the account is on Free, the failed renewal invoice is void, and the user gets one "Your plan has moved to Free" email
- **AND** no overage for the month it ended is reported

#### Scenario: Retries run out and Stripe marks the subscription unpaid

- **WHEN** a subscription becomes `unpaid`
- **THEN** the webhook cancels it, voids its unpaid invoices and emails the user, so a new checkout isn't blocked by it

#### Scenario: A redelivery after the webhook's own cancel

- **WHEN** the webhook cancelled an `unpaid` subscription but voiding its invoice failed, and Stripe redelivers the event
- **THEN** the redelivery recognises the cancel as its own and voids the invoice and sends the email

#### Scenario: A redelivered event after the invoice was paid

- **WHEN** an `unpaid` event is redelivered after the user paid the invoice and the subscription is `active` again
- **THEN** the subscription is left alone and no email is sent

#### Scenario: A stray subscription's payments fail

- **WHEN** a subscription that isn't the account's current one goes `unpaid`
- **THEN** it is cancelled and its invoices voided, the account keeps its plan, and no email is sent

#### Scenario: Checkout with an unpaid subscription the webhook never ended

- **WHEN** a Free account with an `unpaid` subscription starts a checkout
- **THEN** checkout ends that subscription and goes ahead

### Requirement: A new subscription adds to the month's allowance

A subscription that starts in a month in which an earlier paid plan ended or lapsed MUST add its first month's share to that plan's allowance for the month, never replace it. With nothing recorded for the month, the earlier plan SHALL count at its full allowance, including a lapsed plan whose month was written off.

#### Scenario: A new subscription in the month a plan ended

- **WHEN** a `hobby_5k` plan that renewed on 1 December (5,000 included) ends, and a new `hobby_5k` subscription starts at 00:00 UTC on 16 December and is charged £2.58
- **THEN** December includes 7,580 requests (5,000 + 5,000 × £2.58 / £5), the requests made on the first plan count against them, and overage the first plan already reported stays billed and isn't reported again

#### Scenario: The ended plan's final report hadn't run

- **WHEN** a `hobby_5k` plan used 7,000 requests in December (5,000 included) with no overage reported yet, and a new `hobby_5k` subscription raises December to 7,580 before the old plan's final report runs
- **THEN** the old plan's 2,000 requests of overage aren't billed, and the new plan's overage starts at 7,580

#### Scenario: A new subscription in the month a plan lapsed

- **WHEN** a `team_50k` renewal on 1 December fails, the plan lapses and its December is written off, and a new `hobby_5k` subscription starts at 00:00 UTC on 16 December
- **THEN** December includes 52,580 requests (50,000 + 2,580)

#### Scenario: A plan that ended the month before

- **WHEN** a `hobby_5k` plan cancelled at the end of November is still shown as paid when December's allowance is first recorded, and a new `hobby_5k` subscription starts at 00:00 UTC on 16 December
- **THEN** December includes 2,580 requests: the figure recorded for a plan that didn't run in December isn't added

### Requirement: The safety ceiling covers the new plan, not a carry-over

A Hobby or Team account's safety ceiling SHALL be 20 times its level's monthly allowance, plus the month's included requests beyond the level's, the overage billed for the month before the new subscription started, and the month's bonus calls. A carry-over or a mid-month downgrade then raises the ceiling once, never 20 times.

#### Scenario: Re-subscribing after a heavy month

- **WHEN** a `team_50k` plan used 150,000 requests in December (100,000 overage billed) and ended, and a `hobby_5k` subscription starts on 16 December (December includes 52,580)
- **THEN** the ceiling is 247,580 requests (100,000 + 47,580 + 100,000), so the new plan is served for about 20 times its own level

#### Scenario: Re-subscribing after a lapse

- **WHEN** a `team_50k` plan lapsed in December and a `hobby_5k` subscription starts on 16 December (December includes 52,580)
- **THEN** the ceiling is 147,580 requests, not 20 times 52,580

#### Scenario: A first part-month

- **WHEN** a free account takes `hobby_5k` on 16 December (December includes 2,580)
- **THEN** the ceiling is 100,000 requests, the level's own
