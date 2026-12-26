<!-- cspell:ignore amiunderpaid -->

# cv-confirm-form Specification (Delta)

## MODIFIED Requirements

### Requirement: Feature switch, UK/US account support, and locale-flexible route access for `/account/profile`

`/account/profile` and all shared account pages (`/account/cv`, `/account/cvs`, `/account/profile`, `/account/score`, `/account/credits`, `/account/reports*`, `/account/settings`, `/account/login`, `/account/signup`, and `/r/[id]`) MUST drop hardcoded `country: 'uk'` `definePageMeta` so `domain-routing.global.ts` sets `en-US` on `www.amiunderpaid.com` and `en-GB` on `www.amiunderpaid.co.uk`. On US accounts (`account.country === 'usa'`), `cvConfirm`, `experienceBand`, and `server/utils/cv/versions.ts` MUST accept US BLS SOC codes (`^\d{2}-\d{4}$`, verified against `usa_job_groups`), keeping `MAX_TRANSFER` (`0.5`) when two roles share the same US SOC code and `MIN_TRANSFER` (`0.1`) across distinct US SOC codes until Phase 10c adds O\*NET, and keeping the free CV score (`scoreVersion.ts` in `'general'` skills mode) and CV score reports working unchanged.

#### Scenario: US consumer saves a career profile with a US BLS SOC code and receives a general CV score

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and a US consumer (`country: 'usa'`, `socCode: '15-1252'`) saves a career profile on `/account/profile` with role code `'15-1252'`
- **THEN** `POST /api/account/cv/versions` validates `'15-1252'` against `usa_job_groups`, computes the experience band, runs the Base-depth scoring read in `'general'` skills mode, and displays the score on `/account/score` and `/account/reports/cv_score`
