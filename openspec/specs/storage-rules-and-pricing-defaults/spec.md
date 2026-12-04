# storage-rules-and-pricing-defaults Specification

## Purpose

Defines the default Stripe pricing tiers and the associated Firebase storage rules.

## Requirements

### Requirement: Stripe checkout pricing fallback

The Stripe checkout backend route SHALL fall back to a default pricing configuration if the `platform_settings/pricing` document is not present in Firestore, instead of returning a 500 error.

#### Scenario: Checkout session created when database pricing document is missing

- **WHEN** a checkout session is requested and `platform_settings/pricing` does not exist in Firestore
- **THEN** the system SHALL successfully construct the checkout session using the default pricing values (e.g. Band 1 basic UK price = 50 GBP, Band 1 basic USA price = 60 USD).

### Requirement: Stripe cancellation pricing fallback

The Stripe territory cancellation backend route SHALL fall back to the default pricing configuration if the `platform_settings/pricing` document is not present in Firestore.

#### Scenario: Territory cancellation requested when database pricing document is missing

- **WHEN** a cancellation request is processed and `platform_settings/pricing` does not exist in Firestore
- **THEN** the system SHALL successfully calculate the updated subscription amount using default pricing values.

### Requirement: Firebase Storage denies all access

Firebase Storage rules MUST deny every read and write. The rules MUST be registered in `firebase.json` and deployed with the Firestore rules.

#### Scenario: Signed-in user uploads

- **WHEN** an authenticated user writes any path in the bucket, including `/recruiter_logos/{their uid}/logo.png`
- **THEN** the write is denied

#### Scenario: Anonymous read

- **WHEN** anyone reads any object in the bucket
- **THEN** the read is denied
