## MODIFIED Requirements

### Requirement: The production pull is read-only and excludes personal data

The production pull (`SEED_COLLECTIONS` in `scripts/emulator-seed.ts`) MUST only read. It MUST copy only the reference collections the app reads (national and regional pay benchmarks, UK and US job groups, UK coding-index titles, US BLS Direct Match titles in `usa_job_titles`, and ESCO/SOC skills). It MUST NOT copy user, session, search-history, API-account or billing collections. The snapshot MUST be stored in a gitignored location.

#### Scenario: Pulling reference data

- **WHEN** the developer runs the pull
- **THEN** the reference collections (including `usa_job_titles`) are written to the local snapshot with their document ids
- **AND** no production document is created, changed or deleted
- **AND** no personal or account collection appears in the snapshot
