<!-- cspell:ignore amiunderpaid -->

# cv-confirm-form Specification (Delta)

## MODIFIED Requirements

### Requirement: Feature switch, UK-only gating, and route access for `/account/profile`

`/account/profile` and all shared account pages (`/account/cv`, `/account/cvs`, `/account/profile`, `/account/score`, `/account/credits`, `/account/reports*`, `/account/settings`, `/account/login`, `/account/signup`, and `/r/[id]`) MUST drop hardcoded `country: 'uk'` `definePageMeta` so `domain-routing.global.ts` sets `en-US` on `www.amiunderpaid.com` and `en-GB` on `www.amiunderpaid.co.uk`. On US accounts (`account.country === 'usa'`), `cvConfirm`, `experienceBand`, and `server/utils/cv/versions.ts` MUST accept US BLS SOC codes (`^\d{2}-\d{4}$`, verified against `usa_job_groups`), keeping `MAX_TRANSFER` (`0.5`) when two roles share the same US SOC code and `MIN_TRANSFER` (`0.1`) across distinct US SOC codes until Phase 10c adds O\*NET, and keeping the free CV score (`scoreVersion.ts` in `'general'` skills mode) and CV score reports working unchanged.

#### Scenario: Confirm profile routes return 404 when the feature switch is off

- **WHEN** `consumerAccountsEnabled` is `false` and a client requests `/account/profile`, `GET /api/account/cv/versions`, `POST /api/account/cv/versions`, `GET /api/account/skills/suggest`, or `POST /api/account/cv/transfer-factors`
- **THEN** the server responds with HTTP 404 and an opaque error message without reading Firestore or validating payloads

#### Scenario: Unauthenticated API request is rejected

- **WHEN** `consumerAccountsEnabled` is `true` and a caller invokes any `/api/account/cv/versions`, `/api/account/skills/suggest`, or `/api/account/cv/transfer-factors` endpoint without a valid Firebase Bearer ID token
- **THEN** the server responds with HTTP 401 and an opaque error message

#### Scenario: US consumer saves a career profile with a US BLS SOC code and receives a general CV score

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and a US consumer (`country: 'usa'`, `socCode: '15-1252'`) saves a career profile on `/account/profile` with role code `'15-1252'`
- **THEN** `POST /api/account/cv/versions` validates `'15-1252'` against `usa_job_groups`, computes the experience band, runs the Base-depth scoring read in `'general'` skills mode, and displays the score on `/account/score` and `/account/reports/cv_score`
