## MODIFIED Requirements

### Requirement: Self-serve sign-up and dashboard

A visitor SHALL be able to create an account with email and password, verify their email, and from the dashboard create, name and revoke keys, view current-month usage against their plan, upgrade through Stripe Checkout and manage billing through the Stripe Billing Portal. The usage shown SHALL be against the month's allowance including any bonus calls an admin granted for that month, and the dashboard SHALL say how many of those calls are a bonus.

#### Scenario: New account

- **WHEN** a visitor signs up and verifies their email
- **THEN** they are on the free plan and can create their first key

#### Scenario: Signed-out dashboard visit

- **WHEN** a signed-out visitor opens `/dashboard`
- **THEN** they are sent to `/login` with a redirect back to `/dashboard`, without the dashboard rendering first

#### Scenario: Bonus calls shown

- **WHEN** a Free account has been granted 500 bonus calls this month
- **THEN** its dashboard shows usage against 1,000 requests and says 500 of them are a bonus
