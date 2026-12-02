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
