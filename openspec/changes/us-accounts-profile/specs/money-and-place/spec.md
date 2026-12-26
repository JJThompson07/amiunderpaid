<!-- cspell:ignore mockups testid testids amiunderpaid -->

# money-and-place Specification (Delta)

## MODIFIED Requirements

### Requirement: Authenticated `GET /api/account/money-and-place` endpoint, US-living coming-soon state, and cross-border UK support

`GET /api/account/money-and-place` (`requireConsumerAccountsEnabled()`, per-IP rate limit `moneyAndPlaceRead`, `requireConsumer`, `Cache-Control: private, no-store`) MUST branch on the user's **living** place (`livingCountry`):

- When `livingCountry === 'usa'`, the endpoint MUST return `{ status: 'coming_soon', place }` without querying UK ONS/HPI collections, and `/account/living` MUST render the clear coming-soon state with a back link to `/account` (keeping 9a out of reach for US-living users until 10b).
- When `livingCountry === 'uk'`, 9a MUST keep working using the user's confirmed home-currency `salary` (`£`), UK living region (`homeLocationGss` or UK `locationGss`), and UK tax rules (`taxRegionForGss`). If the user works in the US (`country === 'usa'`), `getConsumerMoneyAndPlace` MUST pass `typicalPay: null` (never passing a US state code or US SOC into UK ASHE Table 15 or UK `calculateTakeHome`), and `/account/living` MUST omit the UK-only `"Jobs for you"` link until 10d.

#### Scenario: US-living user receives coming_soon state on money-and-place and /account/living

- **WHEN** Jordan (lives in California) calls `GET /api/account/money-and-place` or opens `/account/living`
- **THEN** the API returns `{ status: 'coming_soon', place }` and `/account/living` renders the coming-soon notice with a link back to `/account`

#### Scenario: UK-living user working in the US keeps 9a working in pounds

- **WHEN** Sam (lives in North West `E12000002`, works in California `US-CA`, paid `$95,000`, confirmed gross `£74,800`) calls `GET /api/account/money-and-place` and opens `/account/living`
- **THEN** take-home, rent share, house price ratio, and CPIH pay vs prices calculate in `£` against North West figures using `£74,800` without calling UK Table 15 with `US-CA`, and `"Jobs for you"` is omitted
