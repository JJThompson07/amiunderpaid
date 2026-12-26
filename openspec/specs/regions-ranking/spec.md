# regions-ranking Specification

## Purpose

Defines Phase 9c (`regions-ranking`) for signed-in UK consumers: the `/account/regions` ("Where your job goes furthest") page, the `GET /api/account/regions-ranking` endpoint, and the deterministic ranking of the 11 Great Britain regions by what typical pay for the user's saved job group leaves after average private rent.

## Requirements

### Requirement: Authenticated `GET /api/account/regions-ranking` endpoint, UK-only gating, and security

`GET /api/account/regions-ranking` (`requireConsumerAccountsEnabled()`, per-IP rate limit `regionsRankingRead`, `requireConsumer`, `Cache-Control: private, no-store`) and `/account/regions` MUST keep US-living users (`livingCountry === 'usa'`) out of reach until 10b by returning `{ status: 'unsupported_country' }` and displaying a clear coming-soon state linking back to `/account`. For UK-living users (`livingCountry === 'uk'`), including cross-border users who work in the US (`country === 'usa'`), `getConsumerRegionsRanking` MUST evaluate the `11` GB regions using their UK job group (`account.country === 'uk' ? account.socCode : account.homeSocCode`) and confirmed UK `account.salary` (`£`), returning `{ status: 'missing_job_group' }` if no UK job group is saved, and tagging `"You work here"` only when `place.work.gss` is one of the 11 GB regions.

#### Scenario: Signed-in consumer receives regional ranking without query inputs or live calls

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK consumer with `salary: 58000`, `socCode: '2134'`, `matchedRole: 'Programmers and software development professionals'`, work region `London`, home region `South East`, `studentLoan: 'plan2'`, `pensionPct: 5`, and `pensionMethod: 'salary_sacrifice'` calls `GET /api/account/regions-ranking`
- **THEN** the server returns `status: 'ready'` with `11` GB region rows ordered by `leftAfterRent` descending, `Cache-Control: private, no-store`, and zero live job-board calls

#### Scenario: Switch off or unauthenticated requests are rejected

- **WHEN** `consumerAccountsEnabled` is `false` OR the caller omits a valid Bearer token
- **THEN** `GET /api/account/regions-ranking` returns HTTP `404` (switch off) or HTTP `401` (unauthenticated) with opaque messages

#### Scenario: US-living user sees coming-soon state on /account/regions

- **WHEN** Jordan (lives in California) calls `GET /api/account/regions-ranking` or opens `/account/regions`
- **THEN** the endpoint returns `{ status: 'unsupported_country' }` and `/account/regions` displays the coming-soon notice linking back to `/account`

#### Scenario: UK-living cross-border user sees GB regions ranking for their UK job group

- **WHEN** Sam (lives in North West `E12000002`, works in California `US-CA`, `homeSocCode: '2134'`, confirmed `£74,800`) opens `/account/regions`
- **THEN** `/account/regions` ranks the 11 GB regions for UK SOC `2134` against Sam's `£74,800`, marks North West with `"You live here"`, and omits `"You work here"`

### Requirement: Preconditions and missing-data prompts on `/account/regions`

`/account/regions` (`country: 'uk'`, `middleware: ['consumer-enabled', 'consumer']`, `AccountPageShell`) MUST prompt with the same prompts as `/account/living` when salary is missing (`status: 'missing_salary'`) or work region is missing (`status: 'missing_place'`), linking to `/account/settings#profile`. When salary and work region are present but the account has no matched job group (`socCode === null`, `status: 'missing_job_group'`), `/account/regions` MUST display a clear message explaining a matched job group is needed and linking to `/account/settings#profile`.

#### Scenario: Missing salary, place, or matched job group shows the corresponding prompt

- **WHEN** a signed-in consumer opens `/account/regions` with `salary: null`, OR `locationGss: null`, OR `socCode: null`
- **THEN** `/account/regions` shows the missing-salary prompt, the missing-place prompt, or the missing-job-group prompt respectively, each linking to `/account/settings#profile` without rendering the regions table

### Requirement: 11 Great Britain regions only, deterministic ranking, and no UK-wide fill

The table MUST include exactly the `11` Great Britain regions (England's nine regions, Wales, and Scotland) and MUST NEVER list Northern Ireland (`N92000002`). For each GB region, typical pay MUST come exclusively from regional or estimated ASHE Table 15 output (`regionalBasis` `'regional'`, `'regional-estimated'`, or `'regional-parent'` with `p50 > 0`) and MUST NEVER fall back to the UK-wide national figure (`'national'`). Estimated rows (`'regional-estimated'` or `'regional-parent'`) MUST be ranked normally and tagged `"Estimated"` with the public explorer's reason wording (`explorer.basis.regional-estimated` or `explorer.basis.regional-parent`). Regions with no pay figure (`'national'` or `p50 <= 0`) MUST display `"No figure"`, `–` for `Take-home`, `–` for `Left after rent`, and `–` for `#`, and sort unranked at the bottom while retaining `Avg rent`, `Your pay there`, tags, and the `Jobs` link. If a GB region lacks a rent figure (`rent === null`), `Avg rent` MUST show `"No figure"`, `Left after rent` and `Your pay there` MUST show `–`, and the row MUST sort unranked at the bottom. Ranked rows MUST sort by exact `leftAfterRent` descending (breaking ties deterministically by `typicalPay` descending, `rent` ascending, then ONS GB region order), assigning standard competition ranks (`1, 1, 3` on exact `leftAfterRent` ties).

#### Scenario: Estimated regions rank normally with explorer reasons, no-figure rows sit unranked at the bottom, and Northern Ireland is excluded

- **WHEN** `socCode: '2134'` has `'regional'` figures in `9` GB regions, `'regional-estimated'` in North East (`£47,000`), and `'national'` (with UK median `£60,000`) in Wales
- **THEN** the response contains `11` rows with zero Northern Ireland row, North East is ranked normally with `£47,000` and an `"Estimated"` badge carrying `"Estimated from this region's average pay"`, and Wales appears unranked at the bottom (`rank: null`, `"No figure"`, never `£60,000`) while keeping Wales's `Avg rent`, `Your pay there`, and `Jobs` link

#### Scenario: Missing rent degrades that region to unranked without failing the response

- **WHEN** a GB region has a valid `typicalPay` but its `uk_rents` document is absent (`rent: null`)
- **THEN** that row displays `"No figure"` for `Avg rent`, `–` for `Left after rent` and `Your pay there`, and sorts unranked at the bottom (`rank: null`) without throwing HTTP `503`

### Requirement: Take-home calculation, Scottish tax bands, exact math, and "Your pay there"

For every GB region row, both `Take-home` (monthly take-home on that region's typical pay) and `Your pay there` (user's own monthly take-home minus that region's average monthly rent) MUST apply the user's saved `studentLoan`, `pensionPct`, and `pensionMethod` (defaulting to none when empty) and MUST apply Scottish income tax bands (`taxRegion: 'scotland'`) on the Scotland row (`S92000003`) and `'rUK'` bands on the other `10` GB rows. `Your pay there` MUST be displayed on every row (including `"No figure"` pay rows) and MUST NEVER affect row ranking. All server calculations MUST use exact unrounded numbers, with rounding applied only when displaying figures on screen.

#### Scenario: Scotland row uses Scottish tax bands for both Typical take-home and Your pay there

- **WHEN** a consumer earning `£58,000` with Plan 2 and 5% salary-sacrifice pension lives in South East (`rUK`) and views `/account/regions` where Scotland's typical pay is `£47,000` and rent is `£1,000`
- **THEN** the Scotland row's `Take-home` reflects `£47,000` under `'scotland'` bands, `Left after rent` equals that take-home minus `£1,000`, and `Your pay there` equals `£58,000` under `'scotland'` bands minus `£1,000` (distinct from rUK regions)

### Requirement: Summary line, region tags, living-row tint, and Jobs links

Above the table, `/account/regions` MUST display a summary line comparing ranked GB regions against the user's current monthly take-home minus rent where they live (`place.living`):

- When `moreCount > 0` (`Math.round(leftAfterRent) > Math.round(currentLeftAfterRent)`: compared in whole pounds, as shown, so a region that shows the same figure as now is never counted as leaving more; ranking itself stays on exact figures), states what they have now, how many regions' typical pay leaves more, and the leading region and amount.
- When `moreCount === 0` and at least one region is ranked, states what they have now and that typical pay doesn't leave more in any region (naming the highest region and amount).
- When all `11` GB regions have `"No figure"`, states what they have now and that ONS publishes no regional pay figures for their job group in Great Britain.
- When the user's living region has no rent figure (`currentLeftAfterRent === null`), states the leading GB region without claiming a current baseline.
- When the user lives or works in Northern Ireland (`N92000002`), keeps their own `now` figures in the summary (using Northern Ireland rent and `'rUK'` tax bands when living in NI) and notes explicitly that Northern Ireland isn't in the Great Britain table.

The user's work region row MUST show `"You work here"` and their living region row (when `placeMode` is `'both'` or `'same'`) MUST show `"You live here"`, with the living region row (`place.living.gss`) tinted (`bg-secondary-50`). Each row's `Jobs` link MUST open `/jobs/<slug of typed job title, falling back to matched role>/uk/<region slug>` built via `buildConsumerJobsRoute`.

#### Scenario: User living in Northern Ireland keeps own summary figures while excluded from table rows

- **WHEN** a consumer earning `£58,000` lives and works in Northern Ireland (`N92000002`, rent `£874`) with `socCode: '2134'`
- **THEN** the summary includes their Northern Ireland monthly after-rent baseline and notes Northern Ireland is outside the Great Britain table, and the table renders only the `11` GB rows with no `"You live here"` or `"You work here"` tag

#### Scenario: Each row builds its Jobs link from typed title with matched-role fallback

- **WHEN** a consumer has `jobTitle: 'Senior Platform Engineer'` (or non-slugifiable `'+++'` with `matchedRole: 'Programmers and software development professionals'`)
- **THEN** the East of England row's `Jobs` link targets `/jobs/senior-platform-engineer/uk/east-of-england` (or `/jobs/programmers-and-software-development-professionals/uk/east-of-england` on fallback)

### Requirement: Table presentation, sticky behaviour, privacy, and zero analytics

The `/account/regions` table MUST render in the account's single style (no Bold/Light switch, no house price column, no `"try another job"` box) with static `noindex, nofollow` metadata, bold white headers on `bg-secondary-900` that stay sticky at the top during vertical scrolling, and a `Region` column that stays sticky on the left during horizontal scrolling on mobile viewports (`390×844`) with opaque row backgrounds. The feature MUST store zero new user data (requiring no privacy policy change) and MUST emit zero analytics events (never sending salary, region, or figures to analytics).

#### Scenario: Table keeps header and Region column sticky on phone without storing data or emitting analytics

- **WHEN** a signed-in consumer views `/account/regions` on a `390×844` mobile viewport with analytics declined and scrolls vertically and horizontally inside the table container
- **THEN** the `bg-secondary-900` header row remains pinned at the top, the `Region` column cells remain pinned on the left with opaque backgrounds, no house-price column or job-input box renders, and zero analytics requests occur
