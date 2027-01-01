# dashboard-history Specification

## Purpose

Defines Phase 4b (`dashboard-history`) for UK consumers: dated salary history persistence and lazy backfill, salary update nudges with per-trigger cross-device dismissal, the dashboard's slim nudge strip and compact `"Your progress"` card on `/account`, and the `/account/progress` page (ECharts CV score and salary charts, career timeline with breaks and score tips, and unified history with `"Show older"`).

## Requirements

### Requirement: Dated salary history persistence and lazy pre-4b backfill

Whenever a signed-in consumer saves their salary at onboarding (`PATCH /api/account` when `salary` was previously `null`), changes their salary in account settings (`PATCH /api/account` when `salary` differs from the stored salary), saves a salary via the dashboard nudge (`POST /api/account/salary-history` with `action: 'save'`), confirms their salary has not changed (`POST /api/account/salary-history` with `action: 'unchanged'`), or records an earlier salary (`POST /api/account/salary-history` with `action: 'previous'`), the server MUST atomically record a dated entry in `consumer_accounts/{uid}/salary_history` containing:

- `amount`: whole GBP positive integer (`<= 10_000_000`)
- `date`: ISO-8601 timestamp (`${month}-01T00:00:00.000Z` when `source === 'previous'`)
- `source`: `'onboarding' | 'settings' | 'nudge' | 'unchanged' | 'backfill' | 'previous'`
- `roleTitle`: the current role's title from the latest career profile (a role whose `end` is `'present'`), or `null` when there is no career profile, it has no current role, or `source === 'previous'`. The account's free-text `jobTitle` MUST NOT be used in its place

The system MUST enforce a per-account cap of `100` salary history entries, pruning oldest entries beyond `100` on write. Editing non-salary fields in settings without changing `salary` MUST NOT create a spurious salary history entry. Recording `action: 'previous'` MUST NOT overwrite `consumer_accounts/{uid}.salary` or `salaryNudgeDismissed`.

For an account that saved a positive `salary` before Phase 4b (no `salaryHistoryBackfilledAt` marker and empty `salary_history`), the server MUST lazily create one `'backfill'` entry with that stored `salary`, dated `account.createdAt`, inside a Firestore transaction on the user's first `GET /api/account/salary-history` read or first salary update, and MUST mark the account (`salaryHistoryBackfilledAt`) using a deterministic `'backfill'` document ID so backfill can never run twice. No production migration writes SHALL occur in this change.

**US accounts (10a):** Each entry in `consumer_accounts/{uid}/salary_history` SHALL store `currency` (`'GBP' | 'USD'`, defaulting to `'GBP'` on read for legacy entries without a stored `currency` field — zero migration required) alongside `amount` (whole units in `currency` as saved), `date`, `source`, and `roleTitle`, plus optional save-day FX metadata (`fxUsdPerGbp`, `fxRateDate`, `homeAmount`, `homeCurrency`) when saved in a currency differing from `homeCurrency`.

On `GET /api/account/salary-history`, each entry MUST be projected into the account's current `homeCurrency`: entries already saved in `homeCurrency` keep `converted: false`; entries saved in the other currency are converted at the European Central Bank ECB-derived rate on the day the entry was saved (using stored FX metadata or `getExchangeRateForDate(entry.date.slice(0, 10))`, respecting a user-confirmed `homeAmount` when `homeCurrency` matches), returning `homeAmount`, `converted: true`, and `rateUsed: { usdPerGbp, date }`. Recording a changed salary via `POST /api/account/salary-history` when `payCurrency !== homeCurrency` MUST require user confirmation of the converted home-currency gross (`confirmHomeSalary`), while `action: 'unchanged'` confirms the existing `paidSalary` and `salary`.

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

#### Scenario: Legacy GBP entries read unchanged and USD entries convert at save-day rate

- **WHEN** a UK-living user (`homeCurrency: 'GBP'`) has legacy GBP entries (`£58,000` in Jan 2025, `£62,000` in Jan 2026 without a stored `currency` field) and newer USD entries (`$92,000` on 14 Jun 2026 at `$1 = £0.7815`, `$95,000` on 26 Dec 2026 at `$1 = £0.7874`)
- **THEN** `GET /api/account/salary-history` reads the legacy entries as `'GBP'` (`converted: false`), converts the USD entries to GBP using each entry's own save-day ECB rate (`converted: true`), and returns all entries in newest-first order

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

### Requirement: Pure salary update nudge trigger and per-trigger dismissal

A pure deterministic helper in `shared/utils/salaryHistory.ts` (`evaluateSalaryNudge`) SHALL determine whether the `"Update your salary"` nudge is due and which reason applies:

1. **Role change (`'role'`):** the latest salary history entry has a non-null `roleTitle`, and the latest career profile (`latestVersion`) has a current role (identified by `end === 'present'`, preferring full-time then latest start) whose normalised title differs from it. An entry with `roleTitle: null` never triggers `'role'`.
2. **Yearly clock (`'year'`):** `12` or more calendar months have elapsed since the latest salary history entry's `date`.

When both conditions hold, `'role'` takes precedence as the displayed reason. If `salaryNudgeDismissed` matches the currently active trigger (`reason`, normalised current role title, `lastEntryDate`, and 12-month `yearCycle`), the nudge is suppressed; as soon as a newer role change, a new 12-month cycle, or a new salary entry arrives, the nudge becomes visible again across all devices.

#### Scenario: Nudge triggers on new current role and on 12+ months elapsed

- **WHEN** the latest salary entry was saved 2 months ago while the career profile's current role was `"Senior Platform Engineer"` (`roleTitle: "Senior Platform Engineer"`) and `latestVersion` now has a role `"Lead Platform Engineer"` with `end: "present"`
- **THEN** `evaluateSalaryNudge` returns `{ due: true, reason: 'role', newRoleTitle: 'Lead Platform Engineer' }`
- **AND WHEN** the role matches but the latest salary entry is 12 or more calendar months old
- **THEN** `evaluateSalaryNudge` returns `{ due: true, reason: 'year' }`

#### Scenario: A first career profile after the salary was saved sets the baseline without a nudge

- **WHEN** a consumer saved `salary: 54000` at onboarding with `jobTitle: "Senior Platform Engineer"` and no career profile (entry `roleTitle: null`), then saves a first career profile whose current role is `"Platform Engineer III"`
- **THEN** `evaluateSalaryNudge` returns `{ due: false }` (no `'role'` nudge), and only the 12-month clock applies until the next salary save records `roleTitle: "Platform Engineer III"`

#### Scenario: Dismissing hides the nudge across sessions until the next trigger

- **WHEN** a consumer dismisses a `'role'` nudge for `"Lead Platform Engineer"` (at 4 months since last salary save) and reloads on another device
- **THEN** the nudge remains hidden while the role and 12-month cycle are unchanged
- **AND WHEN** they later add `"Principal Platform Engineer"` (`end: "present"`) OR reach 12 months since their last salary save
- **THEN** the nudge becomes visible again

### Requirement: `/account/progress` page layout, gating, and independent chart states

A new page `app/pages/account/progress.vue` (`/account/progress`) MUST enforce `['consumer-enabled', 'consumer']` middleware gating (with no `country` page meta, so its locale follows the host) inside `AccountPageShell`. It MUST render in exact top-to-bottom order (stacking in the same order below `900px`):

1. Breadcrumbs (`Account › Your future › Progress` via `AccountPageShell`), heading (`"Your progress"`), and intro text.
2. Two-column charts grid (`min-[900px]:grid-cols-2`): **CV score** chart card | **Salary** chart card.
3. Two-column details grid (`min-[900px]:grid-cols-2`): **Your career** timeline card | **History** card.

Both charts MUST use `echarts/core` (no hand-drawn SVG and no new chart package), initialised client-only, filling each card's full width with explicit height and normal small text labels (not scaled up), responsive to resize, and disposed on unmount.

- **CV score chart:** plots each scored career profile version ascending by version number (`Version 1`, `Version 2`, ...), showing the delta since the first plotted score (`"+12 since Version 1"`), point labels, and a vertical dashed rules-change marker + comparability note (`"Scores before and after a rules change aren't strictly comparable."`) whenever `rulesVersion` changes between adjacent plotted versions. Shows an empty prompt when 0 scored versions exist, or a one-point note when only 1 scored version exists.
- **Salary chart:** plots each salary history entry ascending by date (`en-GB` month/year labels, disambiguated when multiple entries fall in the same month), showing the delta since the first entry (`"+£4,000 since Mar 2025"`), point labels, and a note naming any `'unchanged'` confirmation (`"Mar 2026: \"It hasn't changed\"."`). Shows an empty/one-point note when fewer than 2 entries exist.
- **Failure isolation:** a failed load of `/api/account/cv/versions` shows an inline error and `"Try again"` on the CV score chart (and Your career) without breaking the Salary chart; a failed load of `/api/account/salary-history` shows an inline error and `"Try again"` on the Salary chart without breaking the CV score chart or Your career.

**US accounts (10a):** `/account/progress` MUST drop hardcoded `country: 'uk'` page metadata while keeping `middleware: ['consumer-enabled', 'consumer']` and `AccountPageShell`. The **Salary** chart (on `/account/progress` and in `AccountDashboardProgressCard`) and its growth figures MUST plot and calculate in `homeCurrency` formatted by currency (`formatCurrency`, `compactCurrency`), MUST render converted points with distinct hollow/outlined circle markers (`*` suffix on label), and MUST display a legend and subtitle stating the home currency and listing each converted entry's original amount, currency, date, and European Central Bank rate (`$1 = £...` or `£1 = $...`). The History list and `SalaryNudge` MUST format each item in its saved/pay currency.

#### Scenario: Charts render multiple points with rules marker and unchanged note

- **WHEN** a signed-in UK consumer opens `/account/progress` with 3 scored career profile versions spanning a `rulesVersion` bump and 3 salary entries including an `'unchanged'` confirmation
- **THEN** both ECharts canvases render full-width inside their cards, the CV score chart displays the delta from Version 1, point labels, and the rules-change marker + comparability note, and the Salary chart displays the delta from the first entry, `en-GB` dates, and the `"It hasn't changed"` note

#### Scenario: Single-point charts show a note instead of a chart and card errors stay isolated

- **WHEN** a consumer has 1 scored version and 1 salary entry (or when `GET /api/account/salary-history` fails with HTTP `503`)
- **THEN** single-point cards display their short builds-as-you-update note without an empty canvas, and a `503` on salary history shows `"Try again"` only inside the Salary card while CV score and Your career continue rendering

#### Scenario: Signed-out and switch-off gating on `/account/progress`

- **WHEN** a signed-out visitor navigates to `/account/progress`
- **THEN** they are redirected to `/account/login?redirect=/account/progress`
- **AND WHEN** `consumerAccountsEnabled` is `false`
- **THEN** `/account/progress` responds with HTTP `404`

#### Scenario: Salary chart shows home currency with converted points marked and ECB rates listed

- **WHEN** Sam (lives in UK, two `£` entries followed by two `$` entries) opens `/account/progress`
- **THEN** the Salary chart plots all four entries in `£`, marks the two converted `$` points with hollow circles and `*`, shows `"Up 29% since Jan 2025, measured in pounds."` (computed in GBP), and lists the original `$` amounts, dates, and European Central Bank rates in the legend

#### Scenario: US-living user sees Salary chart in dollars without GBP assumptions

- **WHEN** Jordan (lives in California, paid in `$`) opens `/account/progress` with 2+ USD salary entries
- **THEN** the Salary chart plots and formats values in `$` (`$130k`, `$142k`) and shows growth in dollars

### Requirement: Your career timeline and unified History list on `/account/progress`

On `/account/progress`, the page MUST render `"Your career"` and `"History"` using the consumer's saved career profile, salary history, saved CVs, and saved reports:

- **Your career:** MUST display roles and career breaks from `latestVersion.profile` on a vertical timeline ordered newest first (`en-GB` month/year dates, `"now"` for `'present'`, employer shown only when kept, career breaks rendered in place). When `latestVersion.scoreStatus === 'scored'` and `fullCvScore(latestVersion.score)` contains reasons with `params.roleIndex` matching a role, it MUST display the short role-level tip beside that role. It MUST include `"Open career profile"` (`/account/profile`), or `"Upload a CV"` / `"Fill it in myself"` prompts when no career profile exists.
- **History:** MUST display a single newest-first list merging career profile versions (showing CV score or unscored reason, linking to `/account/score`), salary history entries (showing `"Salary updated to {amount}"`, `"Salary confirmed: {amount}"`, or `"Salary recorded: {amount}"`, linking to `/account/settings#profile`), saved CVs (`"Saved CV \"{name}\""`, linking to `/account/cvs?cv={id}`), and saved reports (`kind: 'report'`, showing tool + title/score and linking to `/account/reports/${reportId}`), all with `en-GB` formatted dates (`formatShortDate(..., 'en-GB')`). It MUST show `5` items initially with a `"Show older"` button when more exist, plus a note that future paths and matches will appear here. A failed load of `/api/account/reports` MUST show the isolated error/retry state on History without breaking the other cards or hiding loaded versions/salaries/CVs.

#### Scenario: Timeline displays breaks and score tips and History paginates past 5 items

- **WHEN** a consumer with 3 roles, 1 career break, an unquantified/missing-dates score reason on a role, and 7 total history items opens `/account/progress`
- **THEN** Your career displays the roles and career break newest first with the role tip inline and `"Open career profile"` linking to `/account/profile`, History renders the newest 5 items with their destination links, and clicking `"Show older"` reveals the remaining 2 items and hides `"Show older"`

#### Scenario: Mobile viewport stacks /account/progress in exact order

- **WHEN** a signed-in consumer views `/account/progress` at `390px` wide
- **THEN** the page stacks vertically in order: Back link → Heading → CV score chart → Salary chart → Your career → History

#### Scenario: Saved reports appear in Progress History newest first and link to the report page

- **WHEN** a consumer with a `cv_score` report, career profile versions, salary entries, and saved CVs opens `/account/progress`
- **THEN** History includes the report entry sorted newest first alongside the other items and clicking it navigates to `/account/reports/cv_score`
