# firestore-rules Specification

## Purpose

Establishes a deny-by-default security posture for Firestore and restricts client-side writes to prevent role escalation and unauthorized data manipulation.

## Requirements

### Requirement: Global deny-by-default rule

The system SHALL deny all read and write access to all Firestore documents by default.

#### Scenario: Unauthorized access attempt

- **WHEN** any user attempts to read or write a document not explicitly allowed
- **THEN** Firestore denies the operation

### Requirement: User profile access control

The system SHALL allow users to read their own user profile document, and admins to read all user profile documents.

#### Scenario: User reads own profile

- **WHEN** an authenticated user attempts to read their own document in the `users` collection
- **THEN** Firestore allows the read

#### Scenario: User reads another profile

- **WHEN** an authenticated user attempts to read another user's document in the `users` collection
- **THEN** Firestore denies the read

### Requirement: User profile write restrictions

The system SHALL allow users to update their own profile, but MUST NOT allow them to modify restricted fields (`role`, `status`, `activeTerritories`, `basicDiscount`, `exclusiveDiscount`, `stripeSubscriptionId`, `ukNationalStatus`, `usaNationalStatus`, `claims`).

#### Scenario: User updates allowed fields

- **WHEN** an authenticated user updates their own profile's `name` or `agency_name`
- **THEN** Firestore allows the update

#### Scenario: User attempts to escalate privileges

- **WHEN** an authenticated user attempts to update their own profile's `role` to `admin`
- **THEN** Firestore denies the update

#### Scenario: User attempts to self-grant UK national recruiter tier

- **WHEN** an authenticated user attempts to update their own profile document with `ukNationalStatus: 'active'` via client SDK `updateDoc`
- **THEN** Firestore denies the write

#### Scenario: User attempts to self-grant USA national recruiter tier

- **WHEN** an authenticated user attempts to update their own profile document with `usaNationalStatus: 'active'` via client SDK `updateDoc`
- **THEN** Firestore denies the write

#### Scenario: User attempts to self-grant territory claims

- **WHEN** an authenticated user attempts to create or update their own profile document with `claims` via client SDK
- **THEN** Firestore denies the write

### Requirement: Platform settings are read-only to clients

The system SHALL allow all users to read the `platform_settings` collection, but deny all client-side writes.

#### Scenario: Client reads pricing settings

- **WHEN** a client fetches the current territory pricing from `platform_settings`
- **THEN** Firestore allows the read

#### Scenario: Client attempts to alter pricing

- **WHEN** a client attempts to modify a document in `platform_settings`
- **THEN** Firestore denies the write

### Requirement: Full collection coverage

The system SHALL explicitly deny access to all collections not explicitly granted by rule.

#### Scenario: Client accesses undocumented collection

- **WHEN** a client attempts to read `search_history` directly
- **THEN** Firestore denies the request

### Requirement: Strict profile field protection

The system SHALL prevent users from updating sensitive fields on their own profile.

#### Scenario: User tries to discount their price

- **WHEN** a user tries to set `exclusiveDiscount` via `updateDoc`
- **THEN** Firestore denies the request

#### Scenario: Admin updates protected recruiter fields

- **WHEN** an authenticated administrator updates a recruiter's `ukNationalStatus`, `usaNationalStatus`, `basicDiscount`, or `role`
- **THEN** Firestore allows the write

### Requirement: Automated Firestore rules deployment

The system SHALL automatically deploy `firestore.rules` to the live Firebase project when commits are pushed or merged to the `main` branch in CI/CD, after all linting, unit testing, and E2E verification suites have passed.

#### Scenario: Commits merged to main branch

- **WHEN** a pull request is merged or commits are pushed to `main`
- **AND** lint, unit-tests, and e2e-tests jobs succeed
- **THEN** the CI/CD pipeline deploys `firestore.rules` using the Firebase CLI and configured project credentials

#### Scenario: Pull request or test failure

- **WHEN** changes are opened in a non-main pull request, or any verification suite fails
- **THEN** the CI/CD pipeline does not execute Firestore rules deployment

### Requirement: Retired recruiter collections are server-only

`territory_category_owners`, `leads` and `recruiter_contact_settings` MUST deny all client reads and writes while their data is retained for the burn-in period.

#### Scenario: Client reads a retired collection

- **WHEN** an authenticated client queries `territory_category_owners`
- **THEN** Firestore denies the read

### Requirement: Consumer accounts collection is server-only

The `consumer_accounts` collection and all nested sub-collections under `consumer_accounts/{uid}/{document=**}` (including `saved_cvs`, `cv_versions`, `salary_history`, `credit_ledger`, `reports`, `path_unlocks`, `dives`, `comparisons` and their `versions`, and `path_dive_jobs`) MUST deny all client reads and writes (`allow read, write: if false`), including for the account owner and admins. All access to `consumer_accounts` and its sub-collections MUST go through authenticated server endpoints using the Firebase Admin SDK.

#### Scenario: Consumer attempts direct client read or write of own profile

- **WHEN** an authenticated user with uid `alice` attempts to read, create, update, or delete `consumer_accounts/alice`, `consumer_accounts/alice/saved_cvs/cv1`, `consumer_accounts/alice/cv_versions/1`, `consumer_accounts/alice/salary_history/h1`, `consumer_accounts/alice/credit_ledger/e1`, `consumer_accounts/alice/path_dive_jobs/current`, `consumer_accounts/alice/path_unlocks/2134/dives/d1`, or `consumer_accounts/alice/path_unlocks/2134/comparisons/c1/versions/1` via the client Firestore SDK
- **THEN** Firestore denies the operation

#### Scenario: Admin or unauthenticated client attempts direct access

- **WHEN** an admin user or an unauthenticated client attempts to read or write `consumer_accounts/alice`, `consumer_accounts/alice/saved_cvs/cv1`, `consumer_accounts/alice/cv_versions/1`, `consumer_accounts/alice/salary_history/h1`, `consumer_accounts/alice/credit_ledger/e1`, `consumer_accounts/alice/path_dive_jobs/current`, `consumer_accounts/alice/path_unlocks/2134/dives/d1`, or `consumer_accounts/alice/path_unlocks/2134/comparisons/c1/versions/1` via the client Firestore SDK
- **THEN** Firestore denies the operation

### Requirement: ESCO and SOC skills dataset collections are server-only

The `esco_skills`, `uk_soc_skills`, and `usa_soc_skills` collections MUST deny all client reads and writes (`allow read, write: if false`), including for unauthenticated users, authenticated users, and admins. Only the offline import script and server utilities using the Firebase Admin SDK SHALL read or write these collections.

#### Scenario: Client or admin attempts direct read or write on esco_skills or uk_soc_skills

- **WHEN** an unauthenticated user, an authenticated user, or an admin attempts to read or write any document in `esco_skills` or `uk_soc_skills` via the client Firestore SDK
- **THEN** Firestore denies the operation

#### Scenario: Client or admin attempts direct read or write on usa_soc_skills

- **WHEN** an unauthenticated user, an authenticated user, or an admin attempts to read or write any document in `usa_soc_skills` via the client Firestore SDK
- **THEN** Firestore denies the operation

### Requirement: CV skill-match cache collection is server-only

The `cv_skill_match_cache` collection MUST deny all client reads and writes (`allow read, write: if false;`), including for authenticated users, account owners, and admins. Only server-side scoring utilities using the Firebase Admin SDK SHALL read or write `cv_skill_match_cache`.

#### Scenario: Client or admin attempts direct read or write on cv_skill_match_cache

- **WHEN** an unauthenticated user, an authenticated user, or an admin attempts to read or write any document in `cv_skill_match_cache` via the client Firestore SDK
- **THEN** Firestore denies the operation

### Requirement: Consumer credits server-only support collections

The `consumer_email_claims`, `consumer_stripe_events`, and `consumer_credit_receipts` collections MUST deny all client reads and writes (`allow read, write: if false`), including for authenticated users, account owners, and admins. Only server endpoints and utilities using the Firebase Admin SDK SHALL read or write these collections.

#### Scenario: Client or admin attempts direct read or write on consumer credits support collections

- **WHEN** an unauthenticated user, an authenticated user, or an admin attempts to read or write any document in `consumer_email_claims`, `consumer_stripe_events`, or `consumer_credit_receipts` via the client Firestore SDK
- **THEN** Firestore denies the operation

### Requirement: UK Regulated Professions dataset collection is server-only

The `uk_regulated_professions` collection MUST deny all client reads and writes (`allow read, write: if false;`), including for unauthenticated users, authenticated users, and admins. Only the offline import script (`scripts/import-esco-skills.ts`) and server utilities using the Firebase Admin SDK SHALL read or write `uk_regulated_professions`.

#### Scenario: Client or admin attempts direct read or write on `uk_regulated_professions`

- **WHEN** an unauthenticated user, an authenticated user, or an admin attempts to read or write any document in `uk_regulated_professions` via the client Firestore SDK
- **THEN** Firestore denies the operation
