## MODIFIED Requirements

### Requirement: Base-depth AI scoring read without names or employers and anonymised skill-match caching

The scoring read MUST run on save at Base depth (`claude-sonnet-5-5`, `CV_SCORING_READ_SCHEMA`) with a country-neutral prompt (`"You read a career profile..."`), omitting names and employers. `cv_skill_match_cache` MUST store only the SHA-256 ID and `{ escoVersion, matchedSkillId, relatedToJob, updatedAt }`. AI or `uk_soc_skills`/`usa_soc_skills` errors MUST return opaque `503` with zero partial score, zero cap used, and `scoreStatus: 'ai_unavailable'`.

#### Scenario: Employer names and candidate names are never sent to the scoring read

- **WHEN** a profile containing `employer: "Thamesford Manufacturing Ltd"` and user display name `"Liz"` is scored via `POST /api/account/cv/versions` or `POST /api/account/cv/versions/1/score`
- **THEN** the payload sent to Anthropic omits every `employer` field and replaces/omits personal names, sending only anonymised role/project text, skills, summary, and job title/group

#### Scenario: Unchanged skills reuse the global cache without storing user text

- **WHEN** `"Excel"` for UK `SOC 2422` or US `SOC 15-1252` was previously mapped in `cv_skill_match_cache` to ESCO `"use spreadsheets software"` and a user saves or re-scores a profile containing `"Excel"` for that job group
- **THEN** the server reads the cached mapping from `cv_skill_match_cache`, preserves that exact mapping without re-mapping `"Excel"`, and stores zero user skill text, job title, or `jobScope` string on any `cv_skill_match_cache` document

#### Scenario: AI provider outage saves the profile without partial score or cap consumption

- **WHEN** Anthropic returns HTTP 429, times out, or returns malformed JSON while saving or retrying Version 4 (when Version 3 holds the last score `77`)
- **THEN** Version 4 is saved with `score: null` and `scoreStatus: 'ai_unavailable'` (leaving Version 3 untrimmed), the monthly `scoreUsage` counter is NOT incremented, `POST .../score` returns opaque `503`, and `/account/score` displays the `"Saved as Version 4, but we couldn't score it just now."` banner with `"Try scoring again"` alongside Version 3's score (`77`)

#### Scenario: Skills-store outage saves the profile without computing against a missing list

- **WHEN** reading `uk_soc_skills` or `usa_soc_skills` fails during scoring
- **THEN** the skills read throws without caching, Anthropic is not called, no score is computed against a missing list, `scoreUsage` is not incremented, and the version is left `ai_unavailable`

### Requirement: Post-read skills checklist with ESCO attribution

Checklist candidates MUST be the job's essential/desirable ESCO skills (`>= 5` essential skills in `uk_soc_skills` or `usa_soc_skills`) missing from `matchedSkillId`s. While `score.checklistCompleted === false`, `/account/score` SHALL show **1. Skills checklist** (linking to `/data-sources#esco`) for UK and US accounts and hide `"General rating"` when `skillsRatingMode === 'soc_list'`. `PATCH .../score` appends ticked skills (`× 0.5`) with zero AI call or cap use.

#### Scenario: US user with a linked job group receives checklist and soc_list rating without general-rating badge

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and a US user (`country: 'usa'`, `socCode: '15-1252'`) saves a career profile with `"TypeScript"` already mapped, leaving `"Software development"` and `"Debug software"` unmapped, and opens `/account/score`
- **THEN** `/account/score` renders **1. Skills checklist** above results with the ESCO credit link to `/data-sources#esco`, omits `"TypeScript"`, submits ticked skills via `PATCH /api/account/cv/versions/[version]/score` without a second AI call or cap increment, and displays the Skills score without the `"General rating"` badge

#### Scenario: Skill mapped by meaning is excluded from the checklist and ticked skills recount without AI

- **WHEN** a Data analyst's profile has `"Excel"` (mapped by the scoring read to ESCO `"use spreadsheets software"`), leaving `"Python"` and `"Data cleansing"` unmapped, and `/account/score` opens
- **THEN** `"use spreadsheets software"` is NOT offered on the checklist, `/account/score` renders the checklist above the results while `score.checklistCompleted === false` with the ESCO link to `/data-sources#esco`, and submitting `"Add ticked skills and see my score"` calls `PATCH /api/account/cv/versions/[version]/score` to append ticked skills as listed-only (`× 0.5`), set `checklistCompleted: true`, and recount via rules with zero second AI call and zero second monthly cap increment

#### Scenario: User clicks "None of these, see my score"

- **WHEN** the user clicks `"None of these, see my score"` on the skills checklist
- **THEN** `PATCH /api/account/cv/versions/[version]/score` sets `checklistCompleted: true` with zero added skills, zero second AI call, and unticked skills incur zero penalty
