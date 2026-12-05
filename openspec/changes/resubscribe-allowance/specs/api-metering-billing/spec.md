## ADDED Requirements

### Requirement: A new subscription adds to the month's allowance

A subscription that starts in a month in which an earlier paid plan ended or lapsed MUST add its first month's share to that plan's allowance for the month, never replace it. The ended plan's final report MUST still bill against its own allowance. With nothing recorded for the month, the earlier plan SHALL count at its full allowance, including a lapsed plan whose month was written off.

#### Scenario: A new subscription in the month a plan ended

- **WHEN** a `hobby_5k` plan that renewed on 1 December (5,000 included) ends, and a new `hobby_5k` subscription starts at 00:00 UTC on 16 December and is charged £2.58
- **THEN** December includes 7,580 requests (5,000 + 5,000 × £2.58 / £5), the requests made on the first plan count against them, and overage the first plan already reported stays billed and isn't reported again

#### Scenario: The ended plan's final report comes after the new subscription

- **WHEN** a `hobby_5k` plan used 7,000 requests in December (5,000 included), and a new `hobby_5k` subscription raises December to 7,580 before the old plan's final report runs
- **THEN** the final report bills 2,000 requests of overage, and the new plan's overage starts at 9,580

#### Scenario: A new subscription in the month a plan lapsed

- **WHEN** a `team_50k` renewal on 1 December fails, the plan lapses and its December is written off, and a new `hobby_5k` subscription starts at 00:00 UTC on 16 December
- **THEN** December includes 52,580 requests (50,000 + 2,580)

#### Scenario: A plan that ended the month before

- **WHEN** a `hobby_5k` plan cancelled at the end of November is still shown as paid when December's allowance is first recorded, and a new `hobby_5k` subscription starts at 00:00 UTC on 16 December
- **THEN** December includes 2,580 requests: the figure recorded for a plan that didn't run in December isn't added

### Requirement: The safety ceiling covers the new plan, not a carry-over

A Hobby or Team account's safety ceiling SHALL be 20 times its level's monthly allowance, plus the month's included requests beyond the level's, the overage billed against a plan that ended in the month, and the month's bonus calls. A carry-over or a mid-month downgrade then raises the ceiling once, never 20 times.

#### Scenario: Re-subscribing after a heavy month

- **WHEN** a `team_50k` plan used 150,000 requests in December (100,000 overage billed) and ended, and a `hobby_5k` subscription starts on 16 December (December includes 52,580)
- **THEN** the ceiling is 247,580 requests (100,000 + 47,580 + 100,000), so the new plan is served for about 20 times its own level

#### Scenario: Re-subscribing after a lapse

- **WHEN** a `team_50k` plan lapsed in December and a `hobby_5k` subscription starts on 16 December (December includes 52,580)
- **THEN** the ceiling is 147,580 requests, not 20 times 52,580

#### Scenario: A first part-month

- **WHEN** a free account takes `hobby_5k` on 16 December (December includes 2,580)
- **THEN** the ceiling is 100,000 requests, the level's own

## MODIFIED Requirements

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

### Requirement: Plan limits

The Free plan (500 requests a month) MUST be hard-capped at its monthly included requests plus any bonus calls granted for that month, returning 429 `quota_exceeded` once reached. Hobby and Team levels MUST NOT be capped at their included requests; usage above them is billed as overage at £1 per 1,000 requests, up to a safety ceiling ("The safety ceiling covers the new plan, not a carry-over"), which returns 429 `quota_exceeded` and alerts support. While a Hobby or Team subscription's payment is overdue (`past_due`: Stripe is retrying a declined card), it MUST be hard-capped like Free, at its included requests plus that month's bonus calls, with no overage, since the overage would be written off if the retries run out. Enterprise MUST NOT be capped. Every plan MUST enforce its per-second rate limit with 429 `rate_limited` and a `Retry-After` header. The limit SHALL apply per account, shared by all its keys, so keys an account kept after moving to a plan with fewer keys don't raise it.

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
