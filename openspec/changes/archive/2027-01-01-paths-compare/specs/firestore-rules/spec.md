## MODIFIED Requirements

### Requirement: Consumer accounts collection is server-only

The `consumer_accounts` collection and all nested sub-collections under `consumer_accounts/{uid}/{document=**}` (including `saved_cvs`, `cv_versions`, `salary_history`, `credit_ledger`, `reports`, `path_unlocks`, `dives`, `comparisons` and their `versions`, and `path_dive_jobs`) MUST deny all client reads and writes (`allow read, write: if false`), including for the account owner and admins. All access to `consumer_accounts` and its sub-collections MUST go through authenticated server endpoints using the Firebase Admin SDK.

#### Scenario: Consumer attempts direct client read or write of own profile

- **WHEN** an authenticated user with uid `alice` attempts to read, create, update, or delete `consumer_accounts/alice`, `consumer_accounts/alice/saved_cvs/cv1`, `consumer_accounts/alice/cv_versions/1`, `consumer_accounts/alice/salary_history/h1`, `consumer_accounts/alice/credit_ledger/e1`, `consumer_accounts/alice/path_dive_jobs/current`, `consumer_accounts/alice/path_unlocks/2134/dives/d1`, or `consumer_accounts/alice/path_unlocks/2134/comparisons/c1/versions/1` via the client Firestore SDK
- **THEN** Firestore denies the operation

#### Scenario: Admin or unauthenticated client attempts direct access

- **WHEN** an admin user or an unauthenticated client attempts to read or write `consumer_accounts/alice`, `consumer_accounts/alice/saved_cvs/cv1`, `consumer_accounts/alice/cv_versions/1`, `consumer_accounts/alice/salary_history/h1`, `consumer_accounts/alice/credit_ledger/e1`, `consumer_accounts/alice/path_dive_jobs/current`, `consumer_accounts/alice/path_unlocks/2134/dives/d1`, or `consumer_accounts/alice/path_unlocks/2134/comparisons/c1/versions/1` via the client Firestore SDK
- **THEN** Firestore denies the operation
