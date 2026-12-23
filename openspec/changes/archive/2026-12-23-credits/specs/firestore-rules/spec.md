<!-- cspell:ignore mockups testid testids -->

## MODIFIED Requirements

### Requirement: Consumer accounts collection is server-only

The `consumer_accounts` collection and all nested sub-collections under `consumer_accounts/{uid}/{document=**}` (including `saved_cvs`, `cv_versions`, `salary_history`, and `credit_ledger`) MUST deny all client reads and writes (`allow read, write: if false`), including for the account owner and admins. All access to `consumer_accounts` and its sub-collections MUST go through authenticated server endpoints using the Firebase Admin SDK.

#### Scenario: Consumer attempts direct client read or write of own profile

- **WHEN** an authenticated user with uid `alice` attempts to read, create, update, or delete `consumer_accounts/alice`, `consumer_accounts/alice/saved_cvs/cv1`, `consumer_accounts/alice/cv_versions/1`, `consumer_accounts/alice/salary_history/h1`, or `consumer_accounts/alice/credit_ledger/e1` via the client Firestore SDK
- **THEN** Firestore denies the operation

#### Scenario: Admin or unauthenticated client attempts direct access

- **WHEN** an admin user or an unauthenticated client attempts to read or write `consumer_accounts/alice`, `consumer_accounts/alice/saved_cvs/cv1`, `consumer_accounts/alice/cv_versions/1`, `consumer_accounts/alice/salary_history/h1`, or `consumer_accounts/alice/credit_ledger/e1` via the client Firestore SDK
- **THEN** Firestore denies the operation

## ADDED Requirements

### Requirement: Consumer credits server-only support collections

The `consumer_email_claims`, `consumer_stripe_events`, and `consumer_credit_receipts` collections MUST deny all client reads and writes (`allow read, write: if false`), including for authenticated users, account owners, and admins. Only server endpoints and utilities using the Firebase Admin SDK SHALL read or write these collections.

#### Scenario: Client or admin attempts direct read or write on consumer credits support collections

- **WHEN** an unauthenticated user, an authenticated user, or an admin attempts to read or write any document in `consumer_email_claims`, `consumer_stripe_events`, or `consumer_credit_receipts` via the client Firestore SDK
- **THEN** Firestore denies the operation
