## MODIFIED Requirements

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

### Requirement: `/account/living` page layout, inline editing, and follow-on links

`/account/living` (`middleware: ['consumer-enabled', 'consumer']`, `AccountPageShell`) MUST render in the account's single style (no Bold/Light switch) with static `noindex, nofollow` metadata (never embedding salary, region/state, or take-home in `document.title` or analytics events): back link to `/account`, heading `"How far your pay goes"`, places/salary subtitle (formatted in home currency) with `"Change"` (`/account/settings#profile`), summary banner, a 2×2 grid (`min-[900px]:grid-cols-2`, stacking on `< 900px` with `min-w-0` grid items) of cards (`Take-home` with inline `"Edit"` for UK student loan & pension or US filing status & 401(k) `%`, `Rent where you live` with `30% guide` bar, `House prices where you live` [UK with `4.5×` guide] or `Home values where you live` [US with owner-estimated note and no lender line], and `Your pay vs prices` naming the Census division and its states for US users), the bottom follow-on card containing `"Jobs for you"` (for UK workers, and for US workers when `usAccountsEnabled` is `true`, linking to `/jobs/<slug>/<country>/<work-place-slug>`) and `"Where your job goes furthest"` linking to `/account/regions`, and the sources footer alongside the explicit best-estimate line (`"These are best estimates worked out from these sources' statistics. Your own results may differ."`) on **both UK and US** pages.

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
