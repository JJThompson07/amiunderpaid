## ADDED Requirements

### Requirement: Consumer perk claims collection is server-only

The `consumer_perk_claims` collection (`consumer_perk_claims/{emailHash}`) MUST deny all client reads and writes (`allow read, write: if false`), including for authenticated users and admins. All reads and writes to `consumer_perk_claims` MUST go through authenticated server code using the Firebase Admin SDK.

#### Scenario: Client or admin attempts direct read or write on consumer_perk_claims

- **WHEN** an unauthenticated client, an authenticated user, or an admin user attempts to read or write `consumer_perk_claims/{emailHash}` via the client Firestore SDK
- **THEN** Firestore denies the operation
