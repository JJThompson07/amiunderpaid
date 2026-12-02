# stripe-checkout-security Specification

## Purpose

Fixes race conditions and authentication vulnerabilities in the territory purchasing flow to prevent double-selling and anonymous purchases.

## Requirements

### Requirement: Stripe checkout requires strict authentication

The system SHALL strictly require a valid Firebase authentication token to initiate a Stripe checkout session.

#### Scenario: Missing or invalid token

- **WHEN** a request without a valid token attempts to call `/api/stripe/create-checkout`
- **THEN** the system returns a 401 Unauthorized error and does not create a checkout session

#### Scenario: Valid token provided

- **WHEN** a request with a valid token calls `/api/stripe/create-checkout`
- **THEN** the system creates the checkout session using the authenticated user's ID

### Requirement: Atomic webhook event deduplication

The system SHALL create the `stripe_events` dedup marker as part of the same Firestore transaction that applies the event's effects, so that two concurrent deliveries of the same webhook event ID cannot both pass the initial "already processed" check. All reads the transaction performs SHALL be issued before any write is staged (including the dedup marker `t.create()`), since Firestore transactions require all reads to precede all writes.

#### Scenario: Stripe delivers the same event twice concurrently

- **WHEN** two deliveries of the same API `checkout.session.completed` event arrive concurrently
- **THEN** at most one delivery's transaction succeeds; the other fails on the `t.create()` dedup marker and its effects on `api_accounts` are not applied twice

#### Scenario: Fulfilment transaction runs normally

- **WHEN** the webhook processes an API subscription event inside `db.runTransaction`
- **THEN** every read completes before the dedup marker or any other write is staged, so the transaction does not throw a read-after-write ordering error
