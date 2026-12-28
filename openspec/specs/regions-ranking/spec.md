# regions-ranking Specification

## Purpose

Defines Phase 9c (`regions-ranking`) and its US extension (Phase 10b, `us-take-home-living`) for signed-in consumers: the `/account/regions` ("Where your job goes furthest") page, the `GET /api/account/regions-ranking` endpoint, and the deterministic ranking of the 11 Great Britain regions, or for someone living in the US the 50 states and DC, by what typical pay for the user's saved job group leaves after rent.

## Requirements

### Requirement: Authenticated `GET /api/account/regions-ranking` endpoint, UK-only gating, and security

`GET /api/account/regions-ranking` (`requireConsumerAccountsEnabled()`, per-IP rate limit `regionsRankingRead`, `requireConsumer`, `Cache-Control: private, no-store`) and `/account/regions` MUST branch on `livingCountry = homeCountryOf(account)`:

- When `livingCountry === 'usa'` and `usAccountsEnabled` is `false`, return `{ status: 'unsupported_country' }` and display a clear coming-soon state linking back to `/account`.
- When `livingCountry === 'usa'` and `usAccountsEnabled` is `true`, `getConsumerRegionsRanking` MUST evaluate the `51` US jurisdictions (50 states + District of Columbia) using their US job group (`account.country === 'usa' ? account.socCode : account.homeSocCode`) and confirmed USD `account.salary`, returning `{ status: 'missing_job_group' }` if no US job group is saved, and tagging `"You work here"` only when `place.work.gss` is one of the 51 US codes (`US-*`).
- For UK-living users (`livingCountry === 'uk'`), including cross-border users who work in the US (`country === 'usa'`), `getConsumerRegionsRanking` MUST evaluate the `11` GB regions using their UK job group (`account.country === 'uk' ? account.socCode : account.homeSocCode`) and confirmed UK `account.salary` (`£`), returning `{ status: 'missing_job_group' }` if no UK job group is saved, and tagging `"You work here"` only when `place.work.gss` is one of the 11 GB regions.

#### Scenario: Signed-in consumer receives regional ranking without query inputs or live calls

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK consumer with `salary: 58000`, `socCode: '2134'`, `matchedRole: 'Programmers and software development professionals'`, work region `London`, home region `South East`, `studentLoan: 'plan2'`, `pensionPct: 5`, and `pensionMethod: 'salary_sacrifice'` calls `GET /api/account/regions-ranking`
- **THEN** the server returns `status: 'ready'` with `11` GB region rows ordered by `leftAfterRent` descending, `Cache-Control: private, no-store`, and zero live job-board calls

#### Scenario: Switch off or unauthenticated requests are rejected

- **WHEN** `consumerAccountsEnabled` is `false` OR the caller omits a valid Bearer token
- **THEN** `GET /api/account/regions-ranking` returns HTTP `404` (switch off) or HTTP `401` (unauthenticated) with opaque messages

#### Scenario: US-living user sees coming-soon state on /account/regions

- **WHEN** `usAccountsEnabled` is `false` and Jordan (lives in California) calls `GET /api/account/regions-ranking` or opens `/account/regions`
- **THEN** the endpoint returns `{ status: 'unsupported_country' }` and `/account/regions` displays the coming-soon notice linking back to `/account`

#### Scenario: UK-living cross-border user sees GB regions ranking for their UK job group

- **WHEN** Sam (lives in North West `E12000002`, works in California `US-CA`, `homeSocCode: '2134'`, confirmed `£74,800`) opens `/account/regions`
- **THEN** `/account/regions` ranks the 11 GB regions for UK SOC `2134` against Sam's `£74,800`, marks North West with `"You live here"`, and omits `"You work here"`

#### Scenario: US-living user sees 50 states and DC ranked for their US job group

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and Maya (lives and works in California `US-CA`, `socCode: '15-1252'`, `$142,000`, `single`, `5%` 401(k)) opens `/account/regions`
- **THEN** `/account/regions` ranks the 51 US states/DC in USD for US SOC `15-1252` using each state's income tax, payroll taxes, and ACS rent, marks California with `"You live here"` and `"You work here"`, and uses zero live job-board calls
- **AND WHEN** a US-living cross-border user lives in New York (`US-NY`), works in London (`E12000007`), and has `homeSocCode: '15-1252'` and confirmed `$102,000`
- **THEN** `/account/regions` ranks the 51 US states/DC for US SOC `15-1252`, marks New York with `"You live here"`, and omits `"You work here"`

### Requirement: Preconditions and missing-data prompts on `/account/regions`

`/account/regions` (`country: 'uk'`, `middleware: ['consumer-enabled', 'consumer']`, `AccountPageShell`) MUST prompt with the same prompts as `/account/living` when salary is missing (`status: 'missing_salary'`) or work region is missing (`status: 'missing_place'`), linking to `/account/settings#profile`. When salary and work region are present but the account has no matched job group (`socCode === null`, `status: 'missing_job_group'`), `/account/regions` MUST display a clear message explaining a matched job group is needed and linking to `/account/settings#profile`.

#### Scenario: Missing salary, place, or matched job group shows the corresponding prompt

- **WHEN** a signed-in consumer opens `/account/regions` with `salary: null`, OR `locationGss: null`, OR `socCode: null`
- **THEN** `/account/regions` shows the missing-salary prompt, the missing-place prompt, or the missing-job-group prompt respectively, each linking to `/account/settings#profile` without rendering the regions table

### Requirement: 11 Great Britain regions only, deterministic ranking, and no UK-wide fill

For UK-living users, the table MUST include exactly the `11` Great Britain regions (England's nine regions, Wales, and Scotland) and MUST NEVER list Northern Ireland (`N92000002`). For each GB region, typical pay MUST come exclusively from regional or estimated ASHE Table 15 output (`regionalBasis` `'regional'`, `'regional-estimated'`, or `'regional-parent'` with `p50 > 0`) and MUST NEVER fall back to the UK-wide national figure (`'national'`). Estimated rows (`'regional-estimated'` or `'regional-parent'`) MUST be ranked normally and tagged `"Estimated"` with the public explorer's reason wording (`explorer.basis.regional-estimated` or `explorer.basis.regional-parent`). Regions with no pay figure (`'national'` or `p50 <= 0`) MUST display `"No figure"`, `–` for `Take-home`, `–` for `Left after rent`, and `–` for `#`, and sort unranked at the bottom while retaining `Avg rent`, `Your pay there`, tags, and the `Jobs` link. If a GB region lacks a rent figure (`rent === null`), `Avg rent` MUST show `"No figure"`, `Left after rent` and `Your pay there` MUST show `–`, and the row MUST sort unranked at the bottom.

For US-living users (`country === 'usa'`), the table MUST include exactly the `51` US states and District of Columbia (never territories). Typical pay MUST come from BLS state figures (`regional_salary_benchmarks`, batched per `socCode` and cached) and MUST NEVER fall back to the US-wide national figure; a state without a BLS figure (`p50 <= 0` or missing) MUST display `"No figure"`, `–` for `Take-home`, `–` for `Left after rent`, and `–` for `#`, and sort unranked at the bottom while keeping `Typical rent`, `Your pay there`, tags, and the `Jobs` link. A state lacking a Census ACS rent figure (`rent === null`) MUST degrade to unranked without throwing `503`.

For both countries, ranked rows MUST sort by exact `leftAfterRent` descending (breaking ties deterministically by `typicalPay` descending, `rent` ascending, then canonical region/state order), assigning standard competition ranks (`1, 1, 3` on exact `leftAfterRent` ties).

#### Scenario: Estimated regions rank normally with explorer reasons, no-figure rows sit unranked at the bottom, and Northern Ireland is excluded

- **WHEN** `socCode: '2134'` has `'regional'` figures in `9` GB regions, `'regional-estimated'` in North East (`£47,000`), and `'national'` (with UK median `£60,000`) in Wales
- **THEN** the response contains `11` rows with zero Northern Ireland row, North East is ranked normally with `£47,000` and an `"Estimated"` badge carrying `"Estimated from this region's average pay"`, and Wales appears unranked at the bottom (`rank: null`, `"No figure"`, never `£60,000`) while keeping Wales's `Avg rent`, `Your pay there`, and `Jobs` link

#### Scenario: Missing rent degrades that region to unranked without failing the response

- **WHEN** a GB region or US state has a valid `typicalPay` but its rent document is absent (`rent: null`)
- **THEN** that row displays `"No figure"` for rent, `–` for `Left after rent` and `Your pay there`, and sorts unranked at the bottom (`rank: null`) without throwing HTTP `503`

#### Scenario: US state without BLS occupation pay shows No figure and sits unranked at the bottom

- **WHEN** `socCode: '15-1252'` has BLS state figures for `50` states and lacks one for Wyoming (`US-WY`)
- **THEN** Wyoming displays `"No figure"` for `Typical pay`, `–` for `Take-home`, `Left after rent`, and `#`, sorts unranked at the bottom, and retains its ACS rent, `Your pay there`, and `Jobs` link

### Requirement: Take-home calculation, Scottish tax bands, exact math, and "Your pay there"

For every GB region row, both `Take-home` (monthly take-home on that region's typical pay) and `Your pay there` (user's own monthly take-home minus that region's average monthly rent) MUST apply the user's saved `studentLoan`, `pensionPct`, and `pensionMethod` (defaulting to none when empty) and MUST apply Scottish income tax bands (`taxRegion: 'scotland'`) on the Scotland row (`S92000003`) and `'rUK'` bands on the other `10` GB rows. For every US state row, both `Take-home` and `Your pay there` MUST apply `calculateUsTakeHome` using that state's 2026 income tax and payroll taxes plus the user's saved `filingStatus` and `retirement401kPct` (defaulting to `'single'` and `0%` when empty). `Your pay there` MUST be displayed on every row (including `"No figure"` pay rows) and MUST NEVER affect row ranking. All server calculations MUST use exact unrounded numbers, with rounding applied only when displaying figures on screen.

#### Scenario: Scotland row uses Scottish tax bands for both Typical take-home and Your pay there

- **WHEN** a consumer earning `£58,000` with Plan 2 and 5% salary-sacrifice pension lives in South East (`rUK`) and views `/account/regions` where Scotland's typical pay is `£47,000` and rent is `£1,000`
- **THEN** the Scotland row's `Take-home` reflects `£47,000` under `'scotland'` bands, `Left after rent` equals that take-home minus `£1,000`, and `Your pay there` equals `£58,000` under `'scotland'` bands minus `£1,000` (distinct from rUK regions)

#### Scenario: US rows apply each state's taxes and the user's 401(k) and filing status

- **WHEN** Maya (`$142,000`, `single`, `5%` 401(k)) views `/account/regions`
- **THEN** the California row deducts California income tax and CA SDI, the Texas row deducts `$0` state tax, and New York / Pennsylvania / Ohio / other local-tax rows show the `"City income tax not included"` note under the state name

### Requirement: Summary line, region tags, living-row tint, and Jobs links

Above the table, `/account/regions` MUST display a summary line comparing ranked regions/states against the user's current monthly take-home minus rent where they live (`place.living`):

- When `moreCount > 0` (`Math.round(leftAfterRent) > Math.round(currentLeftAfterRent)`: compared in whole currency units, as shown, so a row that shows the same figure as now is never counted as leaving more; ranking itself stays on exact figures), states what they have now, how many regions/states' typical pay leaves more, and the leading region/state and amount.
- When `moreCount === 0` and at least one region/state is ranked, states what they have now and that typical pay doesn't leave more anywhere (naming the highest region/state and amount).
- When all rows have `"No figure"`, states what they have now and that ONS/BLS publishes no regional/state pay figures for their job group.
- When the user's living area has no rent figure (`currentLeftAfterRent === null`), states the leading region/state without claiming a current baseline.
- When a UK user lives or works in Northern Ireland (`N92000002`), keeps their own `now` figures in the summary (using Northern Ireland rent and `'rUK'` tax bands when living in NI) and notes explicitly that Northern Ireland isn't in the Great Britain table.

The user's work region/state row MUST show `"You work here"` and their living region/state row (when `placeMode` is `'both'` or `'same'`) MUST show `"You live here"`, with the living row (`place.living.gss`) tinted (`bg-secondary-50`). Each row's `Jobs` link MUST open `/jobs/<slug of typed job title, falling back to matched role>/<country>/<area slug>` (`uk` for GB regions, `usa` for US states) built via `buildConsumerJobsRoute`.

#### Scenario: User living in Northern Ireland keeps own summary figures while excluded from table rows

- **WHEN** a consumer earning `£58,000` lives and works in Northern Ireland (`N92000002`, rent `£874`) with `socCode: '2134'`
- **THEN** the summary includes their Northern Ireland monthly after-rent baseline and notes Northern Ireland is outside the Great Britain table, and the table renders only the `11` GB rows with no `"You live here"` or `"You work here"` tag

#### Scenario: Each row builds its Jobs link from typed title with matched-role fallback

- **WHEN** a UK consumer has `jobTitle: 'Senior Platform Engineer'` (or non-slugifiable `'+++'` with `matchedRole: 'Programmers and software development professionals'`)
- **THEN** the East of England row's `Jobs` link targets `/jobs/senior-platform-engineer/uk/east-of-england` (or `/jobs/programmers-and-software-development-professionals/uk/east-of-england` on fallback)
- **AND WHEN** Maya (`jobTitle: 'Software engineer'`, `country: 'usa'`) views US rows
- **THEN** California's `Jobs` link targets `/jobs/software-engineer/usa/california` and District of Columbia's targets `/jobs/software-engineer/usa/district-of-columbia`

### Requirement: Table presentation, sticky behaviour, privacy, and zero analytics

The `/account/regions` table MUST render in the account's single style (no Bold/Light switch, no house price column, no `"try another job"` box) with static `noindex, nofollow` metadata, bold white headers on `bg-secondary-900` that stay sticky at the top during vertical scrolling, and a `Region` / `State` column that stays sticky on the left during horizontal scrolling on mobile viewports (`390×844`) with opaque row backgrounds, plus the explicit best-estimate line (`"These are best estimates worked out from these sources' statistics. Your own results may differ."`) beside the sources footer on **both UK and US** views. The feature MUST store zero new user data (requiring no privacy policy change) and MUST emit zero analytics events (never sending salary, region/state, or figures to analytics).

#### Scenario: Table keeps header and Region column sticky on phone without storing data or emitting analytics

- **WHEN** a signed-in consumer views `/account/regions` on a `390×844` mobile viewport with analytics declined and scrolls vertically and horizontally inside the table container
- **THEN** the `bg-secondary-900` header row remains pinned at the top, the `Region` / `State` column cells remain pinned on the left with opaque backgrounds, no house-price column or job-input box renders, the best-estimate line renders beside the sources footer, and zero analytics requests occur
