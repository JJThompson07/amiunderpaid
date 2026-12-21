<!-- cspell:ignore tickbox -->

# cv-confirm-form Specification (Delta)

## REMOVED Requirements

### Requirement: Manual entry route without AI step or AI consent

**Reason**: Reversed in Phase 3b (`docs/user-login-feature/user-login-feature.md`, decided 20 Dec 2026): manual profiles are now read by the AI at Base depth for CV scoring just like uploaded CVs, and require career-profile AI consent.
**Migration**: Replaced by `Manual entry route with career-profile AI consent`.

## ADDED Requirements

### Requirement: Manual entry route with career-profile AI consent

Users SHALL open `/account/profile?mode=manual` without a CV file, starting in Edit mode with an upload link, updated intro copy (not `"Nothing here goes to an AI."`), the required `"I agree to an AI reading my career profile, without my name or employers."` checkbox when `aiProfileConsentAt === null`, and no `payDataConsent` tickbox. `POST /api/account/cv/versions` MUST reject `manual` without `aiConsent: true` (`400 ai-consent-required`).

#### Scenario: User completes a profile manually with required career-profile AI consent

- **WHEN** a signed-in UK consumer opens `/account/profile?mode=manual`, fills in roles, dates, and skills, ticks `"I agree to an AI reading my career profile, without my name or employers."`, and saves
- **THEN** `POST /api/account/cv/versions` records `aiProfileConsentAt`, saves `{ source: 'manual', sourceCvId: null, ... }`, runs the Base-depth scoring read without names or employers, and navigates to `/account/score`

#### Scenario: Manual save without career-profile AI consent is rejected

- **WHEN** a user without `aiProfileConsentAt` submits `POST /api/account/cv/versions` with `source: 'manual'` and without `aiConsent: true`
- **THEN** the server responds with HTTP 400 (`reason: 'ai-consent-required'`) and saves nothing

## MODIFIED Requirements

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
