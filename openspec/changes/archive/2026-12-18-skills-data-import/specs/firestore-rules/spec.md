## ADDED Requirements

### Requirement: ESCO and UK SOC skills dataset collections are server-only

The `esco_skills` and `uk_soc_skills` collections MUST deny all client reads and writes (`allow read, write: if false`), including for authenticated users and admins. Only the offline import script and server utilities using the Firebase Admin SDK SHALL read or write these collections.

#### Scenario: Client or admin attempts direct read or write on esco_skills or uk_soc_skills

- **WHEN** an unauthenticated user, an authenticated user, or an admin attempts to read or write any document in `esco_skills` or `uk_soc_skills` via the client Firestore SDK
- **THEN** Firestore denies the operation
