## ADDED Requirements

### Requirement: US BLS Direct Match job titles collection is server-only

The `usa_job_titles` collection MUST deny all client reads and writes (`allow read, write: if false`), including for unauthenticated users, authenticated users, and admins. Only the offline import script (`scripts/import-esco-skills.ts --usa`) using the Firebase Admin SDK SHALL read or write `usa_job_titles`.

#### Scenario: Client or admin attempts direct read or write on `usa_job_titles`

- **WHEN** an unauthenticated user, an authenticated user, or an admin attempts to read or write any document in `usa_job_titles` via the client Firestore SDK
- **THEN** Firestore denies the operation
