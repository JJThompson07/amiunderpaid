# admin-api-accounts Specification

## Purpose

Gives admins a view of BenchmarkMyRole API accounts (who signed up, their plan, usage, overage and keys) and lets them grant extra free calls for the current month.

## Requirements

### Requirement: Admin API accounts report

Admins SHALL be able to open `/admin/api-accounts` and see every API account. For each account the page SHALL show its sign-up date, email, plan, subscription status, the selected month's requests, its allowance for that month (the paid-for allowance plus bonus calls, or "unlimited" for Enterprise), the bonus calls included in it, its overage beyond that allowance (Hobby and Team only), the overage already reported to Stripe, its active key count, and the most recent use of any of its keys. The page SHALL also show totals per plan level (accounts, requests and overage). The page MUST offer only the current and the previous UTC month. The report MUST NOT call Stripe or change any data.

#### Scenario: Paid account over its allowance

- **WHEN** a `hobby_5k` account with a full-month allowance of 5,000 and 500 bonus calls has made 6,200 requests this month
- **THEN** its row shows 6,200 requests against an allowance of 5,500 (500 bonus) and an overage of 700

#### Scenario: Previous month

- **WHEN** an admin switches the page to the previous month
- **THEN** each row's requests, allowance, bonus and overage are those of the previous UTC month

#### Scenario: Older month requested

- **WHEN** the report endpoint is asked for any month other than the current or previous one
- **THEN** it responds 400 and returns no data

#### Scenario: Usage store unavailable

- **WHEN** the shared usage counters can't be read while the report is built
- **THEN** the report still loads from the durable fallback counts and marks its request figures as possibly low

#### Scenario: Non-admin request

- **WHEN** a signed-in user without the admin claim requests the report endpoint
- **THEN** it responds 403 and returns no account data

### Requirement: Admins adjust bonus calls for the current month

Admins SHALL be able to add or remove bonus calls on a Free, Hobby or Team account's current UTC month, by choosing add or remove and entering a whole number from 1 to 100,000. The account's bonus calls for the selected month SHALL be shown on its row. A removal that would take the month's bonus below zero, any amount that isn't a whole number from 1 to 100,000, any month other than the current one, an Enterprise account, or an account that doesn't exist MUST be rejected with no change. Adjustments to the same account and month MUST combine correctly, including when two are made at once. Each adjustment MUST be recorded with the admin's id, the signed amount, the month and the time. Bonus calls MUST NOT change the account's plan, its subscription or the paid-for allowance recorded for the month.

#### Scenario: Adding calls to a Free account

- **WHEN** an admin adds 500 bonus calls to a Free account that has used all 500 of its calls this month
- **THEN** that account can make 500 more requests this month before it receives `quota_exceeded`

#### Scenario: Adjustments combine

- **WHEN** an admin adds 1,000 bonus calls to an account and then removes 300 in the same month
- **THEN** the account's bonus for the month is 700 and two adjustments are recorded

#### Scenario: Removing more than the bonus

- **WHEN** an account has 200 bonus calls this month and an admin tries to remove 500
- **THEN** it responds 400 and the bonus stays at 200

#### Scenario: Invalid amount

- **WHEN** an adjustment of 0, 2.5 or 100,001 calls is requested
- **THEN** it responds 400 and nothing changes

#### Scenario: Enterprise account

- **WHEN** an adjustment is requested for an Enterprise account
- **THEN** it responds 400 and nothing changes

#### Scenario: Bonus doesn't reach next month

- **WHEN** an account was given 1,000 bonus calls in December
- **THEN** its January allowance has no bonus calls

#### Scenario: Previous month is read-only

- **WHEN** the page shows the previous month
- **THEN** each row shows that month's bonus calls but offers no control to change them
