<!-- cspell:ignore mockups testid testids amiunderpaid -->

# money-and-place Specification (Delta)

## MODIFIED Requirements

### Requirement: Authenticated `GET /api/account/money-and-place` endpoint and UK-only gating

`GET /api/account/money-and-place` (`requireConsumerAccountsEnabled()`, per-IP rate limit `moneyAndPlaceRead`, `requireConsumer`, `Cache-Control: private, no-store`) MUST branch on the user's **living** place (`livingCountry`):

- When `livingCountry === 'usa'`, the endpoint MUST return `{ status: 'coming_soon', place }` without querying UK ONS/HPI collections, and `/account/living` MUST render the clear coming-soon state with a back link to `/account` (keeping 9a out of reach for US-living users until 10b).
- When `livingCountry === 'uk'`, 9a MUST keep working using the user's confirmed home-currency `salary` (`£`), UK living region (`homeLocationGss` or UK `locationGss`), and UK tax rules (`taxRegionForGss`). If the user works in the US (`country === 'usa'`), `getConsumerMoneyAndPlace` MUST pass `typicalPay: null` (never passing a US state code or US SOC into UK ASHE Table 15 or UK `calculateTakeHome`), and `/account/living` MUST omit the UK-only `"Jobs for you"` link until 10d.

#### Scenario: Signed-in consumer receives computed money-and-place figures without live job-board calls

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK consumer with `salary: 58000`, `socCode: '2134'`, work region `London`, home region `South East`, `studentLoan: 'plan2'`, `pensionPct: 5`, `pensionMethod: 'salary_sacrifice'`, and two salary entries (`£55,000` in `2025-03`, `£58,000` in `2026-03`) calls `GET /api/account/money-and-place`
- **THEN** the server returns `status: 'ready'` with monthly take-home (`calculateTakeHome`), South East rent share and pounds left after rent, South East house-price ratio and `4.5×` lender figure, compound CPIH real pay change, typical London pay comparisons (`includeLive: false`), and the rule-based summary line, with `Cache-Control: private, no-store`

#### Scenario: Unauthenticated or switch-off requests are rejected

- **WHEN** `consumerAccountsEnabled` is `false` OR a caller omits a valid Bearer token
- **THEN** `GET /api/account/money-and-place` returns HTTP `404` (switch off) or HTTP `401` (unauthenticated) with opaque messages

#### Scenario: US-living user receives coming_soon state on money-and-place and /account/living

- **WHEN** Jordan (lives in California) calls `GET /api/account/money-and-place` or opens `/account/living`
- **THEN** the API returns `{ status: 'coming_soon', place }` and `/account/living` renders the coming-soon notice with a link back to `/account`

#### Scenario: UK-living user working in the US keeps 9a working in pounds

- **WHEN** Sam (lives in North West `E12000002`, works in California `US-CA`, paid `$95,000`, confirmed gross `£74,800`) calls `GET /api/account/money-and-place` and opens `/account/living`
- **THEN** take-home, rent share, house price ratio, and CPIH pay vs prices calculate in `£` against North West figures using `£74,800` without calling UK Table 15 with `US-CA`, and `"Jobs for you"` is omitted
