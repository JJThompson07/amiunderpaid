<!-- cspell:ignore mockups testid testids unscored amiunderpaid -->

# dashboard-history Specification Delta

## MODIFIED Requirements

### Requirement: Dated salary history persistence and lazy pre-4b backfill

Whenever a signed-in UK consumer saves their salary at onboarding (`PATCH /api/account` when `salary` was previously `null`), changes their salary in account settings (`PATCH /api/account` when `salary` differs from the stored salary), saves a salary via the dashboard nudge (`POST /api/account/salary-history` with `action: 'save'`), confirms their salary has not changed (`POST /api/account/salary-history` with `action: 'unchanged'`), or records an earlier salary (`POST /api/account/salary-history` with `action: 'previous'`), the server MUST atomically record a dated entry in `consumer_accounts/{uid}/salary_history` containing:

- `amount`: whole GBP positive integer (`<= 10_000_000`)
- `date`: ISO-8601 timestamp (`${month}-01T00:00:00.000Z` when `source === 'previous'`)
- `source`: `'onboarding' | 'settings' | 'nudge' | 'unchanged' | 'backfill' | 'previous'`
- `roleTitle`: the current role's title from the latest career profile (a role whose `end` is `'present'`), or `null` when there is no career profile, it has no current role, or `source === 'previous'`. The account's free-text `jobTitle` MUST NOT be used in its place

The system MUST enforce a per-account cap of `100` salary history entries, pruning oldest entries beyond `100` on write. Editing non-salary fields in settings without changing `salary` MUST NOT create a spurious salary history entry. Recording `action: 'previous'` MUST NOT overwrite `consumer_accounts/{uid}.salary` or `salaryNudgeDismissed`.

For an account that saved a positive `salary` before Phase 4b (no `salaryHistoryBackfilledAt` marker and empty `salary_history`), the server MUST lazily create one `'backfill'` entry with that stored `salary`, dated `account.createdAt`, inside a Firestore transaction on the user's first `GET /api/account/salary-history` read or first salary update, and MUST mark the account (`salaryHistoryBackfilledAt`) using a deterministic `'backfill'` document ID so backfill can never run twice. No production migration writes SHALL occur in this change.

#### Scenario: Onboarding and settings salary changes record dated history entries

- **WHEN** a verified UK consumer completes onboarding with `salary: 54000` and `jobTitle: "Senior Platform Engineer"` and later updates `salary` to `58000` in `/account/settings`
- **THEN** `consumer_accounts/{uid}/salary_history` holds an `'onboarding'` entry for `54000` and a newer `'settings'` entry for `58000`, each with its timestamp and role title

#### Scenario: Changing only area or job title in settings does not add a salary entry

- **WHEN** a consumer with `salary: 58000` updates only their `location` in `/account/settings` and submits the profile form
- **THEN** no new entry is added to `salary_history` and the existing salary clock is unchanged

#### Scenario: Pre-4b account receives one lazy backfill entry dated at account creation

- **WHEN** an account created at `"2025-03-01T10:00:00.000Z"` with `salary: 54000` and no `salary_history` reads `GET /api/account/salary-history` twice (including concurrently)
- **THEN** exactly one `'backfill'` entry (`amount: 54000`, `date: "2025-03-01T10:00:00.000Z"`) is created and returned, and `salaryHistoryBackfilledAt` prevents any duplicate backfill

#### Scenario: Consumer records a previous salary for Pay vs prices

- **WHEN** a verified consumer with one salary entry (`£58,000` in `2026-03`) calls `POST /api/account/salary-history` with `{ action: 'previous', salary: 55000, month: '2025-03' }`
- **THEN** a `'previous'` entry (`amount: 55000`, `date: '2025-03-01T00:00:00.000Z'`, `roleTitle: null`) is added to `salary_history`, `entries` returns newest-first (`£58,000` then `£55,000`), and `consumer_accounts/{uid}.salary` stays `58000`

### Requirement: Authenticated salary history and nudge endpoints

The system SHALL expose authenticated, per-IP rate-limited, `consumerAccountsEnabled`-gated, UK-only endpoints returning opaque errors (`CODE_STANDARDS.md` §7, §9.3–§9.4) and `Cache-Control: private, no-store`:

- `GET /api/account/salary-history`: returns `{ entries, dismissal }` with `entries` ordered newest first.
- `POST /api/account/salary-history`: accepts `{ action: 'save', salary }` (validating `salary` with `normalizeConsumerSalary`, `400` if invalid, updating `consumer_accounts/{uid}.salary` and appending `'nudge'` or `'unchanged'` if identical), `{ action: 'unchanged' }` (`400` if no salary is saved, appending `'unchanged'` with the existing salary), or `{ action: 'previous', salary, month }` (validating `salary` with `normalizeConsumerSalary` and `month` as `YYYY-MM` `>= 1900-01` strictly earlier than the current latest entry's month, returning `400` otherwise), returning HTTP `201` with `{ profile, entries, dismissal }`.
- `POST /api/account/salary-nudge/dismiss`: computes the active nudge trigger server-side and stores `salaryNudgeDismissed` on `consumer_accounts/{uid}` for that trigger, returning `{ dismissal }`.

When `consumerAccountsEnabled` is `false`, all three endpoints MUST respond with HTTP `404` before touching auth or Firestore. Unauthenticated requests MUST receive HTTP `401`. Unexpected store failures MUST respond with opaque HTTP `503`.

#### Scenario: Saving or confirming salary via nudge clears dismissal and refreshes Your pay

- **WHEN** a signed-in consumer submits `POST /api/account/salary-history` with `{ action: 'save', salary: 62000 }` (or `{ action: 'unchanged' }`)
- **THEN** the server records the dated entry, clears `salaryNudgeDismissed`, returns the updated profile and history, and the client clears and reloads `"Your pay"` so `/account` reflects the updated figure immediately

#### Scenario: Switch off returns 404 and missing auth returns 401

- **WHEN** `consumerAccountsEnabled` is `false` OR a caller omits a valid Firebase Bearer token
- **THEN** `GET/POST /api/account/salary-history` and `POST /api/account/salary-nudge/dismiss` return HTTP `404` (switch off) or HTTP `401` (signed out) with opaque messages

#### Scenario: Previous salary on or after latest entry month is rejected

- **WHEN** a consumer whose latest salary entry is in `2026-03` sends `{ action: 'previous', salary: 52000, month: '2026-03' }` or `'2026-04'`
- **THEN** `POST /api/account/salary-history` responds with HTTP `400` and writes nothing
