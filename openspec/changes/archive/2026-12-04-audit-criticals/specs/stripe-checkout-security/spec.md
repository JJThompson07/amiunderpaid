## ADDED Requirements

### Requirement: One live API subscription per account

A developer account MUST NOT end up with two live API subscriptions. Checkout MUST use the account's stored Stripe customer, creating and storing one first if needed. It MUST refuse when that customer already has a live subscription, and MUST leave at most one open Checkout session per customer.

#### Scenario: Second Checkout while the first is still open

- **WHEN** a developer starts Checkout twice before completing either
- **THEN** the first session is expired, and only the second can complete

#### Scenario: Checkout with a live subscription

- **WHEN** a developer whose customer already has an active, trialing, past-due, incomplete or unpaid subscription starts Checkout
- **THEN** the request is refused with 409 and no session is created

#### Scenario: Concurrent first Checkouts

- **WHEN** two Checkout requests for an account with no stored customer arrive together
- **THEN** both use the same Stripe customer

### Requirement: A duplicate subscription is cancelled and refunded

When a completed Checkout's subscription arrives for an account that already holds a different subscription that has not ended, the system MUST:

- keep the existing subscription on the account;
- cancel the new subscription;
- refund its first payment in full;
- alert support by email with the account and subscription ids.

Repeating the event MUST NOT refund twice.

#### Scenario: Duplicate completes

- **WHEN** `checkout.session.completed` arrives for subscription B while the account holds active subscription A
- **THEN** the account still records A, B is cancelled, B's first payment is refunded, and support is emailed

#### Scenario: Redelivery

- **WHEN** the same event is delivered again
- **THEN** no second refund or cancellation is made

#### Scenario: Refund fails

- **WHEN** the refund or cancellation call fails
- **THEN** support is still emailed saying what failed, and the webhook does not retry into a second refund
