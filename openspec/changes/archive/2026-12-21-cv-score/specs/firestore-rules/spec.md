# firestore-rules Specification (Delta)

## ADDED Requirements

### Requirement: CV skill-match cache collection is server-only

The `cv_skill_match_cache` collection MUST deny all client reads and writes (`allow read, write: if false;`), including for authenticated users, account owners, and admins. Only server-side scoring utilities using the Firebase Admin SDK SHALL read or write `cv_skill_match_cache`.

#### Scenario: Client or admin attempts direct read or write on cv_skill_match_cache

- **WHEN** an unauthenticated user, an authenticated user, or an admin attempts to read or write any document in `cv_skill_match_cache` via the client Firestore SDK
- **THEN** Firestore denies the operation
