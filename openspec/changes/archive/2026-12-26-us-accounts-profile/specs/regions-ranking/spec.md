<!-- cspell:ignore mockups testid testids amiunderpaid homeSocCode -->

# regions-ranking Specification (Delta)

## MODIFIED Requirements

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
