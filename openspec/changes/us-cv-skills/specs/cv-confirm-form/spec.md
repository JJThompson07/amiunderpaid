## MODIFIED Requirements

### Requirement: Feature switch, UK-only gating, and route access for `/account/profile`

`/account/profile` and shared account pages MUST drop hardcoded `country: 'uk'` metadata so `domain-routing.global.ts` sets `en-US` on `www.amiunderpaid.com` and `en-GB` on `www.amiunderpaid.co.uk`. On US accounts (`account.country === 'usa'`) while `usAccountsEnabled` is `true`, `cvConfirm`, `experienceBand`, `/api/account/skills/suggest`, `/api/account/cv/transfer-factors`, and `versions.ts` MUST accept US SOC codes (`^\d{2}-\d{4}$`, verified against `usa_job_groups`), serve skills and ESCO overlap factors from `usa_soc_skills` (US↔US and UK↔US), and score US profiles in `'soc_list'` mode when `>= 5` essential skills exist (`'general'` otherwise).

#### Scenario: Confirm profile routes return 404 when the feature switch is off

- **WHEN** `consumerAccountsEnabled` is `false` and a client requests `/account/profile`, `GET /api/account/cv/versions`, `POST /api/account/cv/versions`, `GET /api/account/skills/suggest`, or `POST /api/account/cv/transfer-factors`
- **THEN** the server responds with HTTP 404 and an opaque error message without reading Firestore or validating payloads

#### Scenario: Unauthenticated API request is rejected

- **WHEN** `consumerAccountsEnabled` is `true` and a caller invokes any `/api/account/cv/versions`, `/api/account/skills/suggest`, or `/api/account/cv/transfer-factors` endpoint without a valid Firebase Bearer ID token
- **THEN** the server responds with HTTP 401 and an opaque error message

#### Scenario: US consumer saves a career profile with a US BLS SOC code and receives a general CV score

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and a US consumer (`country: 'usa'`) saves a career profile on `/account/profile` with an unlinked or broad US BLS SOC code that has fewer than `5` essential skills (such as `'11-9131'` or `'00-0000'`)
- **THEN** `POST /api/account/cv/versions` validates the code against `usa_job_groups`, computes the experience band, runs the Base-depth scoring read in `'general'` skills mode against the US median target, and displays the score on `/account/score` and `/account/reports/cv_score`

#### Scenario: US consumer receives ESCO skill suggestions, real transfer factors, and soc_list CV score

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and a US consumer (`country: 'usa'`, `socCode: '15-1252'`) opens `/account/profile`, requests skill suggestions for `'15-1252'`, previews transfer factors against `'15-1253'`, and saves via `POST /api/account/cv/versions`
- **THEN** `GET /api/account/skills/suggest?soc=15-1252` returns up to `15` ESCO skills (`unavailable: false`), `POST /api/account/cv/transfer-factors` returns the ESCO overlap factor (`0.1`–`0.5`), and `POST /api/account/cv/versions` validates `'15-1252'` against `usa_job_groups`, computes the experience band from `usa_soc_skills`, runs the Base-depth scoring read in `'soc_list'` mode, and displays the skills checklist and score on `/account/score`

#### Scenario: US skills endpoints degrade safely when usAccountsEnabled is false

- **WHEN** `consumerAccountsEnabled` is `true` and `usAccountsEnabled` is `false`
- **THEN** `GET /api/account/skills/suggest?soc=15-1252` returns HTTP 200 `{ soc: '15-1252', skills: [], unavailable: true }` without querying `usa_soc_skills`, and `POST /api/account/cv/transfer-factors` returns `MIN_TRANSFER` (`0.1`) for distinct US SOC codes without querying `usa_soc_skills`
