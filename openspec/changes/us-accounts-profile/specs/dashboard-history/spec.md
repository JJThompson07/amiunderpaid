<!-- cspell:ignore mockups testid testids unscored amiunderpaid usdPerGbp -->

# dashboard-history Specification (Delta)

## MODIFIED Requirements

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

### Requirement: `/account/progress` page layout, gating, and independent chart states

A new page `app/pages/account/progress.vue` (`/account/progress`) MUST enforce `['consumer-enabled', 'consumer']` middleware gating (with no `country` page meta, so its locale follows the host) inside `AccountPageShell`. It MUST render in exact top-to-bottom order (stacking in the same order below `900px`):

1. Back link (`"Back to your account"` -> `/account`), heading (`"Your progress"`), and intro text.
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
