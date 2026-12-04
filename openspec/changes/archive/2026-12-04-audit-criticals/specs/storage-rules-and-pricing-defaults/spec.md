## REMOVED Requirements

### Requirement: Storage security rules configuration

**Reason**: The recruiter product that uploaded logos is retired, and nothing reads or writes Firebase Storage. The rule let any signed-in user, including any free developer account, host public files of any type and size.
**Migration**: None. Replaced by "Firebase Storage denies all access".

## ADDED Requirements

### Requirement: Firebase Storage denies all access

Firebase Storage rules MUST deny every read and write. The rules MUST be registered in `firebase.json` and deployed with the Firestore rules.

#### Scenario: Signed-in user uploads

- **WHEN** an authenticated user writes any path in the bucket, including `/recruiter_logos/{their uid}/logo.png`
- **THEN** the write is denied

#### Scenario: Anonymous read

- **WHEN** anyone reads any object in the bucket
- **THEN** the read is denied
