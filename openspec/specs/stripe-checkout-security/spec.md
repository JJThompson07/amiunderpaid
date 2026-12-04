# stripe-checkout-security Specification

## Purpose

Keeps BenchmarkMyRole API checkout and the Stripe webhook safe: only a signed-in developer with a verified email and a Free account can start a checkout, and a webhook event is applied at most once even when Stripe delivers it twice.

## Requirements

### Requirement: Stripe checkout requires strict authentication

`POST /api/developer/checkout` SHALL require a valid Firebase ID token before it creates a Stripe Checkout session, and SHALL create the session only for a signed-in user with a verified email whose developer account is on the Free plan. The session MUST carry the authenticated user's ID.

#### Scenario: Missing or invalid token

- **WHEN** a request without a valid token calls `POST /api/developer/checkout`
- **THEN** the system returns 401 and does not create a checkout session

#### Scenario: Unverified email

- **WHEN** a signed-in user whose email is not verified calls `POST /api/developer/checkout`
- **THEN** the system returns 403 and does not create a checkout session

#### Scenario: Account already on a paid plan

- **WHEN** a signed-in, verified user whose developer account is not on the Free plan calls `POST /api/developer/checkout`
- **THEN** the system returns 409 and does not create a checkout session

#### Scenario: Valid request

- **WHEN** a signed-in, verified user with a Free developer account calls `POST /api/developer/checkout`
- **THEN** the system creates the checkout session with the user's ID as its `client_reference_id`

### Requirement: Atomic webhook event deduplication

The system SHALL create the `stripe_events` dedup marker as part of the same Firestore transaction that applies the event's effects, so that two concurrent deliveries of the same webhook event ID cannot both pass the initial "already processed" check. All reads the transaction performs SHALL be issued before any write is staged (including the dedup marker `t.create()`), since Firestore transactions require all reads to precede all writes.

#### Scenario: Stripe delivers the same event twice concurrently

- **WHEN** two deliveries of the same API `checkout.session.completed` event arrive concurrently
- **THEN** at most one delivery's transaction succeeds; the other fails on the `t.create()` dedup marker and its effects on `api_accounts` are not applied twice

#### Scenario: Fulfilment transaction runs normally

- **WHEN** the webhook processes an API subscription event inside `db.runTransaction`
- **THEN** every read completes before the dedup marker or any other write is staged, so the transaction does not throw a read-after-write ordering error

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
