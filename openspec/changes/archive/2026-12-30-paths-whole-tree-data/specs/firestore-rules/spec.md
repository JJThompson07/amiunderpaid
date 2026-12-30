<!-- cspell:ignore esco -->

## ADDED Requirements

### Requirement: UK Regulated Professions dataset collection is server-only

The `uk_regulated_professions` collection MUST deny all client reads and writes (`allow read, write: if false;`), including for unauthenticated users, authenticated users, and admins. Only the offline import script (`scripts/import-esco-skills.ts`) and server utilities using the Firebase Admin SDK SHALL read or write `uk_regulated_professions`.

#### Scenario: Client or admin attempts direct read or write on `uk_regulated_professions`

- **WHEN** an unauthenticated user, an authenticated user, or an admin attempts to read or write any document in `uk_regulated_professions` via the client Firestore SDK
- **THEN** Firestore denies the operation
