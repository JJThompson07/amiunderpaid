## MODIFIED Requirements

### Requirement: Plan limits

The Free plan (500 requests a month) MUST be hard-capped at its monthly included requests plus any bonus calls granted for that month, returning 429 `quota_exceeded` once reached. Hobby and Team levels MUST NOT be capped at their included requests; usage above them is billed as overage at £1 per 1,000 requests, up to a safety ceiling of 20 times the included requests plus that month's bonus calls, which returns 429 `quota_exceeded` and alerts support. Enterprise MUST NOT be capped. Every plan MUST enforce its per-second rate limit with 429 `rate_limited` and a `Retry-After` header.

#### Scenario: Free plan exhausted

- **WHEN** a free account has used its full monthly allowance
- **THEN** further requests receive 429 `quota_exceeded` until the next calendar month (UTC)

#### Scenario: Paid plan over its allowance

- **WHEN** a paid account exceeds its included requests
- **THEN** requests keep succeeding and the excess is billed as overage

#### Scenario: Free plan with bonus calls

- **WHEN** a free account has 1,000 bonus calls for this month and has made 1,200 requests
- **THEN** its requests keep succeeding until it reaches 1,500

### Requirement: A month's allowance is what was paid for

A paid account's included requests for a month SHALL be the sum, over each charge or credit for that month, of the level's monthly allowance × the amount ÷ the level's monthly price, rounded down. A full month's renewal includes the full allowance. Requests already counted that month, on any plan, MUST count against it. Overage SHALL be reported against this allowance plus any bonus calls granted for the month. Bonus calls MUST NOT reduce overage already reported to Stripe.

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
