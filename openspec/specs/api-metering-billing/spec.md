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

The Free plan (500 requests a month) MUST be hard-capped at its monthly included requests, returning 429 `quota_exceeded` once reached. Hobby and Team levels MUST NOT be capped at their included requests; usage above them is billed as overage at £1 per 1,000 requests, up to a safety ceiling of 20 times the included requests that returns 429 `quota_exceeded` and alerts support. Enterprise MUST NOT be capped. Every plan MUST enforce its per-second rate limit with 429 `rate_limited` and a `Retry-After` header.

#### Scenario: Free plan exhausted

- **WHEN** a free account has used its full monthly allowance
- **THEN** further requests receive 429 `quota_exceeded` until the next calendar month (UTC)

#### Scenario: Paid plan over its allowance

- **WHEN** a paid account exceeds its included requests
- **THEN** requests keep succeeding and the excess is billed as overage

### Requirement: Exactly-once overage reporting to Stripe

For Hobby and Team accounts, the requests over the level's monthly allowance (UTC calendar month) SHALL be reported to a Stripe billing meter hourly, as the increase since the last report, with an idempotency identifier derived from the account, month and cumulative overage, so that retried or overlapping reporting runs never bill the same requests twice. A month's overage SHALL still be reported for 48 hours after the month ends, and a run that failed for an account SHALL be retried by the next run.

#### Scenario: Cron runs twice on the same count

- **WHEN** a `hobby_5k` account has used 7,000 requests in December and the reporting job runs twice before any more arrive
- **THEN** Stripe records 2,000 overage units for December, once

#### Scenario: Within the allowance

- **WHEN** a `team_50k` account has used 30,000 requests this month
- **THEN** nothing is sent to Stripe for it

### Requirement: Subscription state follows Stripe

The account's plan MUST be set from Stripe webhook events for API subscriptions only (identified by `product: 'bmr_api'` metadata), MUST downgrade to free when the subscription is deleted, and API events MUST NOT alter territory data nor territory events alter API accounts.

#### Scenario: Subscription cancelled

- **WHEN** Stripe sends `customer.subscription.deleted` for an API subscription
- **THEN** the account's plan becomes `free` and the free plan's cap applies from the next request

### Requirement: Plan levels can change without losing usage

A Hobby or Team account SHALL be able to move to another Hobby or Team level from the dashboard. The change MUST take effect for quotas and key limits from the next request, and the current period's usage MUST still be billed.

#### Scenario: Moving up a level mid-month

- **WHEN** a `hobby_5k` account that has used 7,000 requests moves to `hobby_15k`
- **THEN** only the base price changes, its allowance becomes 15,000 for the whole month so no further overage is reported until it passes 15,000, and the 2,000 overage already reported stays billed
