# money-and-place Specification

## Purpose

Defines Phase 9a (`money-and-place`) and its US extension (Phase 10b, `us-take-home-living`) for signed-in consumers: server-computed take-home pay, rent share, house-price (UK) or home-value (US) to pay ratio, and CPIH (UK) or Census-division CPI-U (US) pay-vs-prices figures (`GET /api/account/money-and-place`), deterministic rule-based summary sentences, Scottish tax-band selection and US state taxes, and the `/account/living` page with inline take-home settings and previous-salary entry.

## Requirements

### Requirement: Authenticated `GET /api/account/money-and-place` endpoint and UK-only gating

`GET /api/account/money-and-place` (`requireConsumerAccountsEnabled()`, per-IP rate limit `moneyAndPlaceRead`, `requireConsumer`, `Cache-Control: private, no-store`) MUST branch on the user's **living** place (`livingCountry`):

- When `livingCountry === 'usa'` and `usAccountsEnabled` is `false`, the endpoint MUST return `{ status: 'coming_soon', place }` without querying US or UK economics collections, and `/account/living` MUST render the clear coming-soon state with a back link to `/account`.
- When `livingCountry === 'usa'` and `usAccountsEnabled` is `true`, the endpoint MUST compute US money-and-place figures in the user's home currency (`USD`, using confirmed `account.salary`) using `calculateUsTakeHome` for the living state (`filingStatus` and `retirement401kPct`), Census Bureau ACS state rent (`30%` guide) and typical home value ÷ salary (with **no lender multiple**), BLS Census-division CPI-U pay vs prices (`2017-12` onwards), and—when `account.country === 'usa'`—BLS typical pay for `account.socCode` in `account.location` (`national` fallback if state lacks a figure); when `account.country === 'uk'` (working in the UK in `£`), `typicalPay` MUST be `null` (never mixing UK ASHE `£` figures into US `USD` calculations). `/account/living` exposes `"Jobs for you"` for both US and UK work places when `usAccountsEnabled` is `true`.
- When `livingCountry === 'uk'`, 9a MUST keep working using the user's confirmed home-currency `salary` (`£`), UK living region (`homeLocationGss` or UK `locationGss`), and UK tax rules (`taxRegionForGss`). If the user works in the US (`country === 'usa'`), `getConsumerMoneyAndPlace` MUST pass `typicalPay: null` (never passing a US state code or US SOC into UK ASHE Table 15 or UK `calculateTakeHome`), and `/account/living` exposes `"Jobs for you"` targeting `/jobs/<slug>/usa/<state-slug>` when `usAccountsEnabled` is `true` (omitted when `usAccountsEnabled` is `false`).
- Every `ready` reading MUST also carry `abroadTakeHome`: `takeHomeSettingsFor(account, otherCountry)` worked out on the server from the whole profile (US settings on a UK reading, UK settings on a US one), so a salary page in the other country carries the user's pension or 401(k) percentage across exactly as the job cards do. The page MUST NOT call these settings the user's saved ones for that country (`carried: true` on the US living-costs settings).

#### Scenario: Signed-in consumer receives computed money-and-place figures without live job-board calls

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK consumer with `salary: 58000`, `socCode: '2134'`, work region `London`, home region `South East`, `studentLoan: 'plan2'`, `pensionPct: 5`, `pensionMethod: 'salary_sacrifice'`, and two salary entries (`£55,000` in `2025-03`, `£58,000` in `2026-03`) calls `GET /api/account/money-and-place`
- **THEN** the server returns `status: 'ready'` with monthly take-home (`calculateTakeHome`), South East rent share and pounds left after rent, South East house-price ratio and `4.5×` lender figure, compound CPIH real pay change, typical London pay comparisons (`includeLive: false`), and the rule-based summary line, with `Cache-Control: private, no-store`

#### Scenario: A ready reading carries the other country's take-home settings

- **WHEN** a signed-in consumer living in the South East with `pensionPct: 5` and no US settings calls `GET /api/account/money-and-place`
- **THEN** the `ready` reading includes `abroadTakeHome: { filingStatus: 'single', retirement401kPct: 5 }`, and a US salary page's take-home uses a 5% 401(k)

#### Scenario: Unauthenticated or switch-off requests are rejected

- **WHEN** `consumerAccountsEnabled` is `false` OR a caller omits a valid Bearer token
- **THEN** `GET /api/account/money-and-place` returns HTTP `404` (switch off) or HTTP `401` (unauthenticated) with opaque messages

#### Scenario: US-living user receives coming_soon state on money-and-place and /account/living

- **WHEN** `usAccountsEnabled` is `false` and Jordan (lives in California) calls `GET /api/account/money-and-place` or opens `/account/living`
- **THEN** the API returns `{ status: 'coming_soon', place }` and `/account/living` renders the coming-soon notice with a link back to `/account`

#### Scenario: UK-living user working in the US keeps 9a working in pounds

- **WHEN** Sam (lives in North West `E12000002`, works in California `US-CA`, paid `$95,000`, confirmed gross `£74,800`) calls `GET /api/account/money-and-place` and opens `/account/living`
- **THEN** take-home, rent share, house price ratio, and CPIH pay vs prices calculate in `£` against North West figures using `£74,800` without calling UK Table 15 with `US-CA`, and `"Jobs for you"` links to `/jobs/software-engineer/usa/california` when `usAccountsEnabled` is `true` (omitted when `false`)

#### Scenario: US-living user receives computed US money-and-place figures in dollars

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and Maya (lives and works in California `US-CA`, `salary: 142000`, `socCode: '15-1252'`, `filingStatus: 'single'`, `retirement401kPct: 5`) calls `GET /api/account/money-and-place`
- **THEN** the server returns `status: 'ready'` (`country: 'usa'`, `currency: 'USD'`) with California monthly take-home, California ACS rent share against `30%`, California ACS typical home value ÷ `$142,000` (with no lender multiple), Pacific division CPI-U pay vs prices, BLS California typical pay comparison (`includeLive: false`), and no UK fields (`taxRegion`, `lenderMax`)

#### Scenario: US-living user working in the UK computes US living costs in dollars without mixing UK ASHE pay

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and a consumer lives in New York (`US-NY`), works in London (`E12000007`), is paid `£80,000` (`GBP`), and has confirmed `$102,000` (`USD`)
- **THEN** `GET /api/account/money-and-place` uses `$102,000` (`USD`), New York income tax + NY PFL/DBL, New York ACS rent & home value, and Middle Atlantic CPI, sets `typicalPay: null` (never comparing UK `£` ASHE figures against `$`), and `/account/living` links `"Jobs for you"` to `/jobs/<slug>/uk/london`

### Requirement: Living region resolution and Scottish income tax band rule

Living costs (average private rent, average house price, and income tax region) MUST use the saved home region when `liveWhereYouWork` is `false` and a home region is set, and MUST otherwise use the work region (`placeMode: 'same'` when `liveWhereYouWork` is `true`, or `placeMode: 'fallback'` when no home region is set). `taxRegion` MUST be `'scotland'` when the effective living region is Scotland (`S92000003`), and `'rUK'` otherwise, so working in Scotland with `"I live where I work"` or no separate home region applies Scottish tax bands, while cross-border combinations follow where the user lives.

#### Scenario: Scotland work region with no separate home region uses Scottish tax bands

- **WHEN** a consumer works in Scotland (`S92000003`) with `liveWhereYouWork: true` or no home region set
- **THEN** `taxRegion` is `'scotland'`, Scottish income tax bands apply to both their take-home and typical-pay comparison, and the UI notes Scottish income tax bands

#### Scenario: Missing home region falls back to work region and says so

- **WHEN** a consumer has `location: 'London'` (`E12000007`), `liveWhereYouWork: false`, and `homeLocation: null`
- **THEN** living costs use London (`placeMode: 'fallback'`) and the card and `/account/living` state explicitly that they are using the work region because no home region is set

### Requirement: Take-home assumptions and Pay vs prices calculation

Left empty (`studentLoan: null` and `pensionPct: null` or `0` for UK; `filingStatus: null` and `retirement401kPct: null` or `0` for US), take-home MUST assume none (no loan/pension in UK; `single` and `0%` 401(k) in US) and MUST state that assumption explicitly on `/account/living`. For UK `pensionMethod === 'relief_at_source'` with `pensionReliefClaimable > 0`, `/account/living` MUST display the Self Assessment relief note. For US states with local income taxes (`hasLocalIncomeTax: true`) or state taxes on 401(k) deferrals (`taxes401k: true`), `/account/living` MUST note that local taxes are excluded or that the state taxes 401(k) contributions. Pay vs prices MUST compare the two newest entries in `salary_history` (converted into the account's home currency) using the compound Fisher formula (`(latest / previous) / (indexEnd / indexStart) - 1`) and express latest salary in previous-period money; when `< 2` entries exist (`status: 'needs_previous'`), `/account/living` MUST prompt for the previous salary (`amount` in home currency and `YYYY-MM` month) via `POST /api/account/salary-history` (`action: 'previous'`). When the latest salary falls in a month not yet published (`latestMonth > cpiLatest.month > previousMonth`), Pay vs prices MUST fall back to `cpiLatest` and disclose the lag; when an interior month inside the stored series has no observation (such as October 2025 in US division CPI due to the federal funding lapse), Pay vs prices MUST use the nearest published month either side (preferring the earlier month on a distance tie, and avoiding colliding with the other endpoint when the two entries are in different months) and disclose the substitution on `/account/living`; when the previous salary predates the earliest stored CPI month (`2017-12` for US divisions, `1988` for UK CPIH) (`too_old`) or both entries share a month (`same_month`), it MUST explain why no comparison is shown. When the two newest entries have the same amount (`status: 'no_rise'`), Pay vs prices MUST NOT show a 0% rise: it MUST say how long the salary has been unchanged (from the oldest entry in the run of same-amount entries) and how much prices have risen since, up to the latest published CPI month, and the summary line MUST say so when prices rose.

#### Scenario: Salary unchanged since the last rise

- **WHEN** a consumer's salary history holds `£58,000` (`2025-03`, `'settings'`) and `£58,000` (`2026-03`, `'unchanged'`), and the latest published CPIH month is `2026-11`
- **THEN** Pay vs prices returns `status: 'no_rise'` with `sinceMonth: '2025-03'` and the CPIH change from `2025-03` to `2026-11`, the card says there has been no rise since March 2025, how much prices have risen since and how much less the pay buys, and the summary line says `"You've had no rise since March 2025, and prices are up {n}%."` instead of a 0% rise

#### Scenario: Empty take-home settings assume none and say so

- **WHEN** `studentLoan` is `null` and `pensionPct` is `null` (UK), OR `filingStatus` is `null` and `retirement401kPct` is `null` (US)
- **THEN** take-home is calculated with `studentLoans: []` and `pensionPct: 0` (UK) or `filingStatus: 'single'` and `retirement401kPct: 0` (US) and `/account/living` states the assumption explicitly

#### Scenario: Single salary entry prompts for previous salary inline and updates on save

- **WHEN** a consumer has `1` entry in `salary_history` and submits `£55,000` (or `$135,000` for US) for `2025-03` on the `"Your pay vs prices"` card on `/account/living`
- **THEN** `POST /api/account/salary-history` records `{ action: 'previous', salary: 55000, month: '2025-03' }` (or `$135,000`) without changing current account `salary`, and `/account/living` reloads with the real-rise calculation

#### Scenario: Missing October 2025 division CPI month resolves to nearest published month and says so

- **WHEN** a US consumer's previous salary entry is in `2025-10` (missing from `CUUR0490SA0`) and their latest salary entry is in `2026-10`
- **THEN** Pay vs prices substitutes the nearest published month (`2025-09`) for the missing `2025-10` point, computes the real change between `2025-09` and `2026-10`, and `/account/living` states explicitly that October 2025 had no published figure so September 2025 was used

#### Scenario: Salary older than December 2017 returns too_old for US division CPI

- **WHEN** a US consumer's previous salary entry is `2017-10` (before `2017-12`)
- **THEN** Pay vs prices returns `{ status: 'too_old', seriesStart: '2017-12' }` and explains that division CPI figures start in December 2017

### Requirement: Deterministic rule-based summary line with yardsticks and no overall score

`buildMoneyAndPlaceSummary` MUST construct a plain-text summary line and tone (`'positive' | 'warning' | 'neutral'`) strictly from deterministic rules comparing:

- salary vs official typical pay where they work (ONS regional or UK national fallback for UK; BLS state or US national fallback for US),
- rent share vs the `30%` rent guide (`RENT_GUIDE_SHARE = 0.3`),
- CPIH / division CPI real pay change (`> 0` beat, `=== 0` kept pace, `< 0` fell behind), falling back when Pay vs prices is unavailable to house price vs lenders' `4.5×` guide (`MORTGAGE_SALARY_MULTIPLE = 4.5`) for UK users, or to a US typical home-value ratio clause without any lender guide (`withinGuide: null`) for US users.

The system MUST NOT invent or display any overall score or overall grade/label.

#### Scenario: Summary line reflects stretched rent and inflation beat without an overall score

- **WHEN** salary is below typical in London, rent share is `44%` (`> 30%`), and Pay vs prices is `+2.0%`
- **THEN** the summary reads `"You're paid below typical for your job in London, and rent where you live takes 44% of your take-home. Your last rise beat inflation."` with `'warning'` tone and no overall score or label

#### Scenario: US summary line with unavailable CPI uses home-value ratio without any lender line

- **WHEN** a US resident in California has salary below BLS typical, rent share `28%` (`<= 30%`), `needs_previous` for CPI, and typical home value `5.6×` salary
- **THEN** the summary line includes California pay and `28%` rent share plus the US home-value ratio clause (`5.6×` salary) with no `4.5×` or lender guide mention

### Requirement: `/account/living` page layout, inline editing, and follow-on links

`/account/living` (`middleware: ['consumer-enabled', 'consumer']`, `AccountPageShell`) MUST render in the account's single style (no Bold/Light switch) with static `noindex, nofollow` metadata (never embedding salary, region/state, or take-home in `document.title` or analytics events): breadcrumbs (`Account › Your money › Living costs` via `AccountPageShell`), heading `"How far your pay goes"`, places/salary subtitle (formatted in home currency) with `"Change"` (`/account/settings#profile`), summary banner, a 2×2 grid (`min-[900px]:grid-cols-2`, stacking on `< 900px` with `min-w-0` grid items) of cards (`Take-home` with inline `"Edit"` for UK student loan & pension or US filing status & 401(k) `%`, `Rent where you live` with `30% guide` bar, `House prices where you live` [UK with `4.5×` guide] or `Home values where you live` [US with owner-estimated note and no lender line], and `Your pay vs prices` naming the Census division and its states for US users), the bottom follow-on card containing `"Jobs for you"` (for UK workers, and for US workers when `usAccountsEnabled` is `true`, linking to `/jobs/<slug>/<country>/<work-place-slug>`) and `"Where your job goes furthest"` linking to `/account/regions`, and the sources footer alongside the explicit best-estimate line (`"These are best estimates worked out from these sources' statistics. Your own results may differ."`) on **both UK and US** pages.

#### Scenario: Inline take-home edit updates figures immediately on `/account/living`

- **WHEN** a signed-in UK consumer clicks `"Edit"` on the Take-home card on `/account/living`, selects `Plan 2`, `5%`, `Salary sacrifice`, and saves
- **THEN** `PATCH /api/account` persists the settings and `/account/living` refreshes Take-home, Rent share, and the summary line without touching `localStorage`

#### Scenario: `/account/living` links to "Jobs for you" and "Where your job goes furthest"

- **WHEN** a UK consumer with `jobTitle: 'Senior Platform Engineer'`, `matchedRole: 'Programmers and software development professionals'`, and `location: 'East of England'` opens `/account/living`
- **THEN** `/account/living` renders `"Jobs for you"` linking to `/jobs/senior-platform-engineer/uk/east-of-england`
- **AND** renders `"Where your job goes furthest"` linking to `/account/regions`

#### Scenario: `/account/living` still links to "Where your job goes furthest" when no job title is set

- **WHEN** a UK consumer with `salary: 58000`, `location: 'London'`, `jobTitle: null`, and `matchedRole: null` opens `/account/living`
- **THEN** `/account/living` omits `"Jobs for you"` and still renders `"Where your job goes furthest"` linking to `/account/regions`

#### Scenario: US resident sees California cards, division states, inline 401(k) edit, and best-estimate line

- **WHEN** Maya (California, `$142,000`, `single`, `5%` 401(k), `Software developer`) opens `/account/living` with `usAccountsEnabled: true`
- **THEN** `/account/living` displays `$7,731` monthly take-home, `28%` rent share (`$2,150` Census Bureau), `5.6×` home value (`$790,000` with owner-reported note and no lender line), Pacific division CPI naming California, Oregon, Washington, Alaska, Hawaii, inline edit for filing status & 401(k), renders `"Jobs for you"` linking to `/jobs/software-developer/usa/california`, links `"Where your job goes furthest"` to `/account/regions`, and shows the best-estimate line beside the sources footer

#### Scenario: UK /account/living also displays the best-estimate line beside its sources

- **WHEN** a signed-in UK consumer opens `/account/living`
- **THEN** `/account/living` displays `"These are best estimates worked out from these sources' statistics. Your own results may differ."` beside the sources footer
