# money-and-place Specification

## Purpose

Defines Phase 9a (`money-and-place`) for signed-in UK consumers: server-computed take-home pay, rent share, house-price-to-pay ratio, and CPIH pay-vs-prices figures (`GET /api/account/money-and-place`), deterministic rule-based summary sentences, Scottish tax-band selection, and the `/account/living` page with inline take-home settings and previous-salary entry.

## Requirements

### Requirement: Authenticated `GET /api/account/money-and-place` endpoint and UK-only gating

The system SHALL expose `GET /api/account/money-and-place` (`requireConsumerAccountsEnabled()`, per-IP rate limiting `moneyAndPlaceRead`, `requireConsumer`) which reads the caller's work region, home region, `"I live where I work"` flag, salary, SOC code, take-home settings (`studentLoan`, `pensionPct`, `pensionMethod`), and `salary_history` exclusively from Firestore for `uid` (accepting zero query parameters), sets `Cache-Control: private, no-store`, and returns opaque HTTP `503` on store or baseline failures. Official occupation pay MUST use `includeLive: false` (zero Reed / live job-board calls), and missing regional rent or house-price documents MUST degrade to `null` for that figure rather than failing `503`. When `consumerAccountsEnabled` is `false`, `GET /api/account/money-and-place` and `/account/living` MUST respond with HTTP `404`.

#### Scenario: Signed-in consumer receives computed money-and-place figures without live job-board calls

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK consumer with `salary: 58000`, `socCode: '2134'`, work region `London`, home region `South East`, `studentLoan: 'plan2'`, `pensionPct: 5`, `pensionMethod: 'salary_sacrifice'`, and two salary entries (`£55,000` in `2025-03`, `£58,000` in `2026-03`) calls `GET /api/account/money-and-place`
- **THEN** the server returns `status: 'ready'` with monthly take-home (`calculateTakeHome`), South East rent share and pounds left after rent, South East house-price ratio and `4.5×` lender figure, compound CPIH real pay change, typical London pay comparisons (`includeLive: false`), and the rule-based summary line, with `Cache-Control: private, no-store`

#### Scenario: Unauthenticated or switch-off requests are rejected

- **WHEN** `consumerAccountsEnabled` is `false` OR a caller omits a valid Bearer token
- **THEN** `GET /api/account/money-and-place` returns HTTP `404` (switch off) or HTTP `401` (unauthenticated) with opaque messages

### Requirement: Living region resolution and Scottish income tax band rule

Living costs (average private rent, average house price, and income tax region) MUST use the saved home region when `liveWhereYouWork` is `false` and a home region is set, and MUST otherwise use the work region (`placeMode: 'same'` when `liveWhereYouWork` is `true`, or `placeMode: 'fallback'` when no home region is set). `taxRegion` MUST be `'scotland'` when the effective living region is Scotland (`S92000003`), and `'rUK'` otherwise, so working in Scotland with `"I live where I work"` or no separate home region applies Scottish tax bands, while cross-border combinations follow where the user lives.

#### Scenario: Scotland work region with no separate home region uses Scottish tax bands

- **WHEN** a consumer works in Scotland (`S92000003`) with `liveWhereYouWork: true` or no home region set
- **THEN** `taxRegion` is `'scotland'`, Scottish income tax bands apply to both their take-home and typical-pay comparison, and the UI notes Scottish income tax bands

#### Scenario: Missing home region falls back to work region and says so

- **WHEN** a consumer has `location: 'London'` (`E12000007`), `liveWhereYouWork: false`, and `homeLocation: null`
- **THEN** living costs use London (`placeMode: 'fallback'`) and the card and `/account/living` state explicitly that they are using the work region because no home region is set

### Requirement: Take-home assumptions and Pay vs prices calculation

Left empty (`studentLoan: null` and `pensionPct: null` or `0`), take-home MUST assume no student loan and no pension and MUST state that assumption explicitly on `/account/living`. When `pensionMethod === 'relief_at_source'` and `pensionReliefClaimable > 0`, `/account/living` MUST display the Self Assessment relief note. Pay vs prices MUST compare the two newest entries in `salary_history` using the compound Fisher formula (`(latest / previous) / (cpihEnd / cpihStart) - 1`) and express latest salary in previous-period money; when `< 2` entries exist (`status: 'needs_previous'`), `/account/living` MUST prompt for the previous salary (`amount` and `YYYY-MM` month) via `POST /api/account/salary-history` (`action: 'previous'`). When the latest salary falls in a month not yet published by ONS CPIH (`latestMonth > cpihLatest.month > previousMonth`), Pay vs prices MUST fall back to `cpihLatest` and disclose the lag; when the previous salary predates the earliest stored CPIH month (`too_old`) or both entries share a month (`same_month`), it MUST explain why no comparison is shown. When the two newest entries have the same amount (`status: 'no_rise'`), Pay vs prices MUST NOT show a 0% rise: it MUST say how long the salary has been unchanged (from the oldest entry in the run of same-amount entries) and how much prices have risen since, up to the latest published CPIH month, and the summary line MUST say so when prices rose.

#### Scenario: Salary unchanged since the last rise

- **WHEN** a consumer's salary history holds `£58,000` (`2025-03`, `'settings'`) and `£58,000` (`2026-03`, `'unchanged'`), and the latest published CPIH month is `2026-11`
- **THEN** Pay vs prices returns `status: 'no_rise'` with `sinceMonth: '2025-03'` and the CPIH change from `2025-03` to `2026-11`, the card says there has been no rise since March 2025, how much prices have risen since and how much less the pay buys, and the summary line says `"You've had no rise since March 2025, and prices are up {n}%."` instead of a 0% rise

#### Scenario: Empty take-home settings assume none and say so

- **WHEN** `studentLoan` is `null` and `pensionPct` is `null`
- **THEN** take-home is calculated with `studentLoans: []` and `pensionPct: 0` and `/account/living` states it assumes no student loan or pension

#### Scenario: Single salary entry prompts for previous salary inline and updates on save

- **WHEN** a consumer has `1` entry in `salary_history` and submits `£55,000` for `2025-03` on the `"Your pay vs prices"` card on `/account/living`
- **THEN** `POST /api/account/salary-history` records `{ action: 'previous', salary: 55000, month: '2025-03' }` without changing current account `salary`, and `/account/living` reloads with the real-rise calculation

### Requirement: Deterministic rule-based summary line with yardsticks and no overall score

`buildMoneyAndPlaceSummary` MUST construct a plain-text summary line and tone (`'positive' | 'warning' | 'neutral'`) strictly from deterministic rules comparing:

- salary vs ONS typical pay where they work (regional, or UK national fallback for Northern Ireland),
- rent share vs the `30%` rent guide (`RENT_GUIDE_SHARE = 0.3`),
- CPIH real pay change (`> 0` beat, `=== 0` kept pace, `< 0` fell behind), falling back to house price vs lenders' `4.5×` guide (`MORTGAGE_SALARY_MULTIPLE = 4.5`) when Pay vs prices is unavailable.

The system MUST NOT invent or display any overall score or overall grade/label.

#### Scenario: Summary line reflects stretched rent and inflation beat without an overall score

- **WHEN** salary is below typical in London, rent share is `44%` (`> 30%`), and Pay vs prices is `+2.0%`
- **THEN** the summary reads `"You're paid below typical for your job in London, and rent where you live takes 44% of your take-home. Your last rise beat inflation."` with `'warning'` tone and no overall score or label

### Requirement: `/account/living` page layout, inline editing, and follow-on links

`/account/living` (`country: 'uk'`, `middleware: ['consumer-enabled', 'consumer']`, `AccountPageShell`) MUST render in the account's single style (no Bold/Light switch) with static `noindex, nofollow` metadata (never embedding salary, region, or take-home in `document.title` or analytics events): back link to `/account`, heading `"How far your pay goes"`, places/salary subtitle with `"Change"` (`/account/settings#profile`), summary banner, a 2×2 grid (`min-[900px]:grid-cols-2`, stacking on `< 900px` with `min-w-0` grid items) of cards (`Take-home` with inline `"Edit"` for student loan and pension, `Rent where you live` with `30% guide` bar, `House prices where you live` with `4.5×` guide, and `Your pay vs prices`), the bottom follow-on card containing `"Jobs for you"` linking to `/jobs/<slug of saved job title or matched role>/uk/<work region slug>` (when a job title or matched role is available, supporting all 12 UK regions including `east-of-england`) and `"Where your job goes furthest"` linking to `/account/regions`, and sources footer.

#### Scenario: Inline take-home edit updates figures immediately on `/account/living`

- **WHEN** a signed-in consumer clicks `"Edit"` on the Take-home card on `/account/living`, selects `Plan 2`, `5%`, `Salary sacrifice`, and saves
- **THEN** `PATCH /api/account` persists the settings and `/account/living` refreshes Take-home, Rent share, and the summary line without touching `localStorage`

#### Scenario: `/account/living` links to "Jobs for you" and "Where your job goes furthest"

- **WHEN** a consumer with `jobTitle: 'Senior Platform Engineer'`, `matchedRole: 'Programmers and software development professionals'`, and `location: 'East of England'` opens `/account/living`
- **THEN** `/account/living` renders `"Jobs for you"` linking to `/jobs/senior-platform-engineer/uk/east-of-england`
- **AND** renders `"Where your job goes furthest"` linking to `/account/regions`

#### Scenario: `/account/living` still links to "Where your job goes furthest" when no job title is set

- **WHEN** a consumer with `salary: 58000`, `location: 'London'`, `jobTitle: null`, and `matchedRole: null` opens `/account/living`
- **THEN** `/account/living` omits `"Jobs for you"` and still renders `"Where your job goes furthest"` linking to `/account/regions`
