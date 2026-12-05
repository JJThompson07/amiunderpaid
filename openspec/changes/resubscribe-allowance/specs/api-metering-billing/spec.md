## ADDED Requirements

### Requirement: A new subscription adds to the month's allowance

A subscription that starts in a month in which an earlier paid plan ended or lapsed MUST add its first month's share to that plan's allowance for the month, never replace it. With nothing recorded for the month, the earlier plan SHALL count at its full allowance, including a lapsed plan whose month was written off.

#### Scenario: A new subscription in the month a plan ended

- **WHEN** a `hobby_5k` plan that renewed on 1 December (5,000 included) ends, and a new `hobby_5k` subscription starts at 00:00 UTC on 16 December and is charged £2.58
- **THEN** December includes 7,580 requests (5,000 + 5,000 × £2.58 / £5), the requests made on the first plan count against them, and overage the first plan already reported stays billed and isn't reported again

#### Scenario: A new subscription in the month a plan lapsed

- **WHEN** a `team_50k` renewal on 1 December fails, the plan lapses and its December is written off, and a new `hobby_5k` subscription starts at 00:00 UTC on 16 December
- **THEN** December includes 52,580 requests (50,000 + 2,580)

#### Scenario: A plan that ended the month before

- **WHEN** a `hobby_5k` plan cancelled at the end of November is still shown as paid when December's allowance is first recorded, and a new `hobby_5k` subscription starts at 00:00 UTC on 16 December
- **THEN** December includes 2,580 requests: the figure recorded for a plan that didn't run in December isn't added

### Requirement: The safety ceiling follows the month's allowance

A Hobby or Team account's safety ceiling SHALL be 20 times the larger of its level's monthly allowance and the month's included requests, plus that month's bonus calls, so a month whose allowance was raised by a carry-over or a mid-month level change keeps a ceiling above what it paid for.

#### Scenario: Re-subscribing after a heavy month

- **WHEN** a `team_50k` plan used 150,000 requests in December and ended, and a `hobby_5k` subscription starts on 16 December (December includes 52,580)
- **THEN** the ceiling is 1,051,600 requests, so the new plan is served

#### Scenario: A first part-month

- **WHEN** a free account takes `hobby_5k` on 16 December (December includes 2,580)
- **THEN** the ceiling is 100,000 requests, the level's own

#### Scenario: A mid-month downgrade

- **WHEN** a `team_50k` account moves to `hobby_5k` on 16 December, leaving December's allowance between the two levels'
- **THEN** December's ceiling is 20 times December's allowance, and January's is 100,000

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
