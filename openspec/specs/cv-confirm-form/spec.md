# cv-confirm-form Specification

## Purpose

Defines the UK-only, switch-gated career profile on `/account/profile`: confirming a CV's AI read or entering a profile by hand (with no AI step), per-role UK SOC matching, the experience band worked out from real ESCO transfer factors (previewed live, recomputed by the server on save), numbered `cv_versions` keeping the last 10, and the non-destructive offer to load a CV read over a saved profile.

## Requirements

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

### Requirement: Read-first confirm form with Edit toggle, active `+ Add` controls, and all `CvReadData` sections

`/account/profile` SHALL render all `CvReadData` sections (summary, roles, career breaks, skills with ESCO suggestions, education, certifications, projects/volunteering with a `"This has a link on my CV"` (`hasLink`) toggle per project, and optional languages). Pre-filled/saved profiles open in Read mode with `Edit details` and `+ Add` controls; pre-3b `cv_versions` missing `hasLink` default to `false`.

#### Scenario: Pre-filled form opens in Read mode with Edit toggle and working `+ Add`

- **WHEN** a signed-in UK consumer opens `/account/profile?cv=cv1` where `cv1` has a stored AI read
- **THEN** `/account/profile` opens in Read mode pre-filled with `cv1.read.data` (displaying `profile.displayName` in place of `[Candidate]`), allows adding a new skill or role immediately via `+ Add`, and switches existing items to editable inputs when `Edit details` is clicked

#### Scenario: ESCO skill suggestions degrade gracefully when `uk_soc_skills` is missing or unavailable

- **WHEN** `GET /api/account/skills/suggest?soc=2134` encounters a missing `uk_soc_skills` document or a Firestore read failure
- **THEN** the endpoint responds with HTTP 200 `{ soc: '2134', skills: [], unavailable: true }`, and `/account/profile` shows a notice while still allowing free-text skill pills

#### Scenario: Career breaks overlapping a role are accepted as gap explanations

- **WHEN** a profile includes a valid `careerBreaks` entry (`2018-06` to `2018-08`) inside a role span (`2015-09` to `2018-12`)
- **THEN** `POST /api/account/cv/versions` accepts and stores the career break without subtracting it from the role's timeline

#### Scenario: Project link toggle preserves link status without storing URLs

- **WHEN** a user ticks `"This has a link on my CV"` on a project in `/account/profile` (or pre-fills from an AI read where `[Link]` set `hasLink: true`) and saves
- **THEN** `POST /api/account/cv/versions` stores `hasLink: true` on that project without any URL field, and Read mode indicates that the project has a CV link

#### Scenario: Pre-3b cv_versions document missing project hasLink reads safely

- **WHEN** `GET /api/account/cv/versions` reads a `cv_versions` document saved in 3a before `hasLink` existed on `projects`
- **THEN** each project defaults to `hasLink: false` and the version loads cleanly

### Requirement: "Keep empty roles" preservation and prompt

A role with a title and dates but empty `responsibilities` and `achievements` SHALL pass validation, SHALL count towards the experience band timeline, and SHALL display a prompt in both Read mode and Edit mode asking the user to add a line about the role.

#### Scenario: Empty role counts towards timeline and prompts the user

- **WHEN** a profile includes a role `"Shift Supervisor"` (`2015-09` to `2018-12`, `partTime: true`) with empty `responsibilities` and `achievements`
- **THEN** the role counts towards the experience band calculation, displays the empty-role prompt with a direct `+ Add details` action in Read mode, and saves cleanly via `POST /api/account/cv/versions`

### Requirement: Per-role SOC matching

Each role card SHALL auto-match via `resolveJobId` and offer an inline `"Matched role group"` picker (`suggestRoleGroups`, `searchJobGroups`).

#### Scenario: Role titles auto-match or fall back cleanly

- **WHEN** a role is pre-filled from a CV read or edited on `/account/profile`
- **THEN** an exact match sets `socCode` and `matchedRole`, while ambiguous or unmapped titles let the user pick via `"Choose"` (defaulting to `0.1` transfer if left unmatched)

### Requirement: Live and server-authoritative experience band calculation

`calculateExperienceBand` SHALL resolve `"present"` to today's date, count the current line of work (`role.socCode === currentSoc`, from the most recent dated role with a `socCode` or `profile.socCode`) at `1.0`, `partTime` at `0.5`, single-count overlaps (`"highest contribution wins"`), `getTransferFactorForSocs` (`0.1`–`0.5`), and assign `Junior`/`Intermediate`/`Senior`/`Veteran`. Saving MUST verify SOCs and recompute server-side.

#### Scenario: Mock-up career example computes exact real transfer factors and Senior band

- **WHEN** the clock is pinned to `2026-12-20` and a user has Senior Platform Engineer (`2134`, `2022-06` to `present`), Systems Administrator (`3131`, `2019-01` to `2022-05`, skills overlap `0.31` → `getTransferFactorForSocs` returns `0.5`), and Shift Supervisor (`1223`, `2015-09` to `2018-12`, `partTime: true`, skills overlap `0` → `0.1`)
- **THEN** `calculateExperienceBand` counts `55 × 1.0 + 41 × 0.5 + 40 × 0.5 × 0.1 = 77.5` weighted months (`6.5` effective years) → `Senior`, rather than multiplying by the raw `0.31` overlap

#### Scenario: Present resolves to today's date and overlapping months count once

- **WHEN** a role ends at `"present"` and the clock moves from `2026-12-20` to `2027-06-15`, OR when a part-time role overlaps a full-time role
- **THEN** `"present"` adds the elapsed months up to `2027-06`, and each overlapping calendar month is counted once under the role with the highest monthly contribution

#### Scenario: Client-supplied band or invalid SOC code is ignored or rejected

- **WHEN** a caller sends a forged `experience` object or an unrecognised `socCode: '9999'` to `POST /api/account/cv/versions`
- **THEN** the server ignores any client `experience` payload, rejects invalid `socCode` values with HTTP 400 (`reason: 'invalid-soc-code'`), and stores only the server-derived `matchedRole` and `experience`

### Requirement: Numbered `cv_versions` persistence (last 10) and non-destructive CV switching

Confirmed profiles SHALL persist in server-only `consumer_accounts/{uid}/cv_versions/{version}`, keeping the last 10 versions atomically in a transaction with field bounds and a `200 KB` cap. The Save card SHALL show the version number with `"last 10 kept"` (`[JOSH_WORDING: ...]`). Manual saves MUST be free. Switching `inUse` MUST NOT overwrite confirmed edits; `/account/profile` prompts to load or keep edits.

#### Scenario: Saving an 11th version prunes the oldest version and shows version 11 with last 10 kept

- **WHEN** an account already holds `cv_versions` `1..10` and the user confirms and saves another edit via `POST /api/account/cv/versions`
- **THEN** version `11` is created, version `1` is deleted inside the same Firestore transaction, the Save card displays version `11` alongside `"last 10 kept"` (never `"11 of 10"`), `GET /api/account/cv/versions` returns versions `11..2` (newest first), and `useSystemToast().showToast` surfaces a success toast (or an error toast on failure)

#### Scenario: Switching the in-use saved CV prompts rather than overwriting confirmed edits

- **WHEN** a user has confirmed version `1` from CV A, switches `inUse` to CV B (which has a stored AI read) on `/account/cvs`, and opens `/account/profile`
- **THEN** `/account/profile` keeps version `1`'s data intact and displays a non-destructive banner offering to load CV B's read or keep current edits

#### Scenario: A profile typed in by hand is not offered the in-use CV's older read

- **WHEN** a user whose in-use CV already has an AI read saves a profile through manual entry (`source: 'manual'`) and opens `/account/profile`
- **THEN** no banner is shown, because the manual save was a choice over that read; the banner returns once the in-use CV gets a read newer than the profile, or when the user opens `/account/profile?cv=<id>` for that CV (decided by Josh, 2026-12-20)

### Requirement: Manual entry route with career-profile AI consent

Users SHALL open `/account/profile?mode=manual` without a CV file, starting in Edit mode with an upload link, updated intro copy (not `"Nothing here goes to an AI."`), the required `"I agree to an AI reading my career profile, without my name or employers."` checkbox when `aiProfileConsentAt === null`, and no `payDataConsent` tickbox. `POST /api/account/cv/versions` MUST reject `manual` without `aiConsent: true` (`400 ai-consent-required`).

#### Scenario: User completes a profile manually with required career-profile AI consent

- **WHEN** a signed-in UK consumer opens `/account/profile?mode=manual`, fills in roles, dates, and skills, ticks `"I agree to an AI reading my career profile, without my name or employers."`, and saves
- **THEN** `POST /api/account/cv/versions` records `aiProfileConsentAt`, saves `{ source: 'manual', sourceCvId: null, ... }`, runs the Base-depth scoring read without names or employers, and navigates to `/account/score`

#### Scenario: Manual save without career-profile AI consent is rejected

- **WHEN** a user without `aiProfileConsentAt` submits `POST /api/account/cv/versions` with `source: 'manual'` and without `aiConsent: true`
- **THEN** the server responds with HTTP 400 (`reason: 'ai-consent-required'`) and saves nothing

### Requirement: Clear save-and-score action at top and bottom of `/account/profile` using shared read confirmation

`AccountConfirmProfileForm.vue` SHALL display a clear save-and-score bar (`cv-profile-top-save` with `cv-profile-save-top`) near the top of the form above the sections grid as well as the existing sidebar/bottom Save profile card (`cv-profile-save-card` with `cv-profile-save`), and both the pre-filled intro and save action copy (`i18n/locales/en-GB/account.json` and `en-US/account.json`, marked `[JOSH_WORDING: ...]`) SHALL explicitly state that saving confirms the career profile and scores the CV.

Role-title SOC matching (`matchRoleTitle`, `matchProfileRoles`, and `matchedRoleOption`) and CV-read profile conversion (`profileFromCvRead`) MUST live in shared code (`app/helpers/confirmProfileForm.ts` and `app/composables/useCvReadConfirm.ts`) used by `AccountConfirmProfileForm.vue`, `app/pages/account/profile.vue`, and `AccountCvScoreStartCard.vue` with no duplicated matching logic.

#### Scenario: User arrives via "Check it first" and saves via the top save action on desktop or phone

- **WHEN** a consumer opens `/account/profile?cv=<id>` (including from `"Check it first"` on `/account/score`), sees the score-explicit intro and top save bar without scrolling past the form sections, and clicks `cv-profile-save-top`
- **THEN** `AccountConfirmProfileForm.vue` awaits any pending title matches, submits `POST /api/account/cv/versions` (`source: 'cv_read'`, `sourceCvId: <id>`), and navigates to `/account/score` displaying the new CV score or checklist

#### Scenario: Bottom save card explicitly states saving gets the CV score

- **WHEN** a consumer views the Save profile card (`cv-profile-save-card`) on `/account/profile`
- **THEN** the save button and prompt state that saving updates/confirms the career profile and gets their CV score
