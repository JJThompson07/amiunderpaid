# cv-score Specification

## Purpose

TBD - created by archiving change cv-score. Update Purpose after archive.

## Requirements

### Requirement: Feature switch, account-country gating, and route access for `/account/score`

`/account/score` (`middleware: ['consumer-enabled', 'consumer']`, no `country` page meta, inside `AccountPageShell`) and the scoring endpoints (`POST /api/account/cv/versions/[version]/score`, `PATCH /api/account/cv/versions/[version]/score`) MUST stay behind `consumerAccountsEnabled` (`404` when off via `requireConsumerAccountsEnabled()`), MUST use `defineConsumerHandler`, `requireConsumer(event)`, and IP/user rate limits, and MUST serve the signed-in account's own country (`profile.country`): UK accounts always, and US accounts (`country: 'usa'`) only when `usAccountsEnabled` is `true`. The page and its scoring MUST take the country from the account, never from the request host or page region, which decide the country only for signed-out visitors.

#### Scenario: Score route and endpoints return 404 when the feature switch is off

- **WHEN** `consumerAccountsEnabled` is `false` and a client requests `/account/score`, `POST /api/account/cv/versions/1/score`, or `PATCH /api/account/cv/versions/1/score`
- **THEN** the server responds with HTTP 404 and an opaque error message without touching Firestore, Redis, or Anthropic

#### Scenario: Unauthenticated caller is rejected from scoring endpoints

- **WHEN** `consumerAccountsEnabled` is `true` and a caller invokes `POST /api/account/cv/versions/1/score` or `PATCH /api/account/cv/versions/1/score` without a valid Firebase Bearer ID token
- **THEN** the server responds with HTTP 401 and an opaque error message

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

### Requirement: Monthly 20-scored-saves cap, concurrency protection, and automatic scoring on reset or recovery

Accounts allow at most `20` scored saves per UTC month (`scoreUsage` on `consumer_accounts/{uid}`). Concurrent scoring MUST use `acquireCvScoreLock` (`409 score-in-progress`), incrementing `scoreUsage` inside the score transaction. Past `20`, saves succeed unscored (`cap_reached`, `scoreCapMonth` set). `GET /api/account/cv/versions` MUST NOT call the AI or write; it MUST return `autoScoreDue: true` for an earlier-month `cap_reached` latest version, or an `ai_unavailable` one last attempted more than 10 minutes ago, when consent is recorded and the user is under this month's cap, and the client then scores it with `POST .../score` in the background.

#### Scenario: User at 20 scored saves saves a new profile version without AI call

- **WHEN** a user with `scoreUsage.count === 20` for the current UTC month saves a new profile version
- **THEN** Anthropic is NOT called, Version N is saved with `score: null`, `scoreStatus: 'cap_reached'`, and `scoreCapMonth` set to the current UTC month (leaving Version N-1 untrimmed), `scoreUsage.count` stays `20`, and `/account/score` displays the previous version's score alongside the monthly cap banner naming the 1st of next month

#### Scenario: Concurrent saves at 19 of 20 never exceed the cap

- **WHEN** two requests attempt to score for a user at `scoreUsage.count === 19` (including when Redis is degraded across instances)
- **THEN** at most one transaction commits `scoreUsage.count = 20` with a `score`, and the second request sees `count >= 20` inside its transaction and leaves its version unscored (`scoreStatus: 'cap_reached'`) without incrementing above `20`

#### Scenario: Cap reset in a new month or AI recovery automatically scores the latest version

- **WHEN** a user whose latest version has `scoreStatus: 'cap_reached'` from an earlier UTC month (`scoreCapMonth < currentUtcMonth`) or `scoreStatus: 'ai_unavailable'` opens `/account/score` or loads the `/account` career card while under the current month's cap
- **THEN** `GET /api/account/cv/versions` returns at once with `autoScoreDue: true` and no AI call, the page shows the last score while it calls `POST /api/account/cv/versions/[version]/score` in the background, which runs `scoreCvVersion` under the lock + transaction, consumes `1` scored save of the current month on success, trims earlier scored versions, and the page swaps in the scored latest version

#### Scenario: AI still down does not retry on every page load

- **WHEN** the latest version is `ai_unavailable` and its last scoring attempt (`scoreAttemptAt`) was under 10 minutes ago
- **THEN** `GET /api/account/cv/versions` returns `autoScoreDue: false`, no AI call is made, and the page shows the last score with the banner and `"Try scoring again"`

#### Scenario: The last score is view-only while the latest version is unscored

- **WHEN** the latest version is `cap_reached`, `ai_unavailable` or `consent_required` and `/account/score` shows the previous version's score
- **THEN** no checklist or answer-in-place buttons are shown for it, and a `PATCH /api/account/cv/versions/[version]/score` for any version other than a scored latest version returns an opaque `409` without changing Firestore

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

### Requirement: Pure deterministic band-weighted CV scoring rules (`shared/utils/cvScore.ts`)

`calculateCvScore` MUST deterministically score a confirmed profile out of `100` by `ExperienceBand` (`Junior` `20/30/20/15/15`, `Intermediate`/`Senior` `30/20/20/15/15`, `Veteran` `35/15/20/15/15` for Achievements/Completeness/Skills/Timeline/Readability), attach a reason and tip to every point lost, attach deterministic `highlights` (`✓` earned-point items with i18n `code` and `params`, zero hardcoded English, zero comparison against other users' scores) to each `CvScoreArea`, rank `"Your three best fixes"` by `pointsLost` descending, and compute `strongestSkills` for `"Here's how we see you"`.

#### Scenario: Achievements weight latest roles highest and recognise quantified and unquantified outcomes

- **WHEN** `calculateCvScore` evaluates roles with numbers/`%`/`£` (including in responsibilities) vs AI-flagged outcomes without numbers vs roles with no results
- **THEN** quantified roles earn full credit, unquantified outcomes earn reduced credit, the latest 3 roles carry most points, and older roles without numbers carry minimal weight while still receiving role-specific tips

#### Scenario: Completeness enforces band expectations and honours "No, not relevant"

- **WHEN** a `Junior` lacks `education` or `projects`, an `Intermediate`/`Senior` lacks `education`, or a `Veteran` lacks `education`
- **THEN** `Veteran` loses `0` points for missing `education`, `Junior`/`Intermediate`/`Senior` lose points for expected missing sections unless marked in `answers.notRelevantSections` (`0` points lost), and `certifications`/`languages` never cost points

#### Scenario: Skills worked example produces ~85%

- **WHEN** `calculateCvScore` runs for a job with `6` essential core skills and a user with `4` core skills shown in roles (`× 1.0`), `4` related skills shown in roles (`× 0.75 × 1.0`), and `2` related skills only listed (`× 0.75 × 0.5`), totalling `7.75`
- **THEN** the Skills score is `17` out of `20` (`85%`), missing core skills cost `0` points (tip only), and listed-only skills get a tip to show where they were used

#### Scenario: General skills rating when job has no usable list or no matched group

- **WHEN** `calculateCvScore` runs for a profile with `currentSoc === null` or a SOC with `< 5` essential skills
- **THEN** `skillsRatingMode` is `'general'`, skills are scored against the median essential skill count across usable SOC units, and when `currentSoc === null` a `"Pick your job group"` tip is included alongside the `"General rating"` badge

#### Scenario: Timeline gaps, undated roles, ordering, and overlaps

- **WHEN** a profile has an `8`-month gap cleared by a `careerBreaks` entry, an undated role, out-of-order roles, or two full-time roles overlapping by `5` months
- **THEN** the explained gap costs `0` points, the undated role costs points without guessing gaps around it, out-of-order non-overlapping roles lose `3` of `15` points unless `answers.keepRoleOrder === true`, and overlapping roles cost `0` points while emitting a `Tip only` notice for `> 3` months full-time overlap

#### Scenario: Readability scores stored text equally for prose and bullets and supports project links

- **WHEN** `calculateCvScore` evaluates stored text with line/sentence lengths, summary length, filler/jargon list, person/tense consistency, excessive total length, `1` point per genuine spelling/grammar mistake up to `4` (excluding `answers.acceptedWords`, UK/US both valid, tools/places/qualifications unflagged), and a project without `hasLink: true`
- **THEN** clear prose (split by sentence) and bullets score equally, accepted words restore points immediately, and the project without a link receives a `Tip only` (`pointsLost: 0`) link prompt

#### Scenario: Each scored area includes deterministic highlights alongside reasons

- **WHEN** `calculateCvScore` scores a profile with quantified results in `2` of `4` roles (including the latest role), required sections present, `9` matched skills (`2` shown in roles), newest-first dated roles with no unexplained gaps, and clean readability
- **THEN** each `CvScoreArea` contains `highlights` describing what earned points (such as quantified role count, matched/shown skills, and chronological dates) alongside any `reasons` for lost points, with no comparisons to other users

### Requirement: Results screen, in-place answers, older-version trimming, pre-3b consent on latest only, and free rules-update re-scoring

`/account/score` SHALL match `cv-score.html` (no tool nudge), link to the CV score report (`/account/reports/cv_score`) once scored, support zero-AI in-place answers (`PATCH .../score`), trim older scored versions in the score transaction to `{ total, rulesVersion, scoredAt }` with `scoringRead` removed, show `"Not scored"` on older pre-3b versions (never auto-scored; consent card on latest unscored only), and auto-re-score only the latest version free outside the cap when `CV_SCORE_RULES_VERSION` bumps. When a latest `rulesVersion: 1` full `CvScoreResult` lacks `highlights` and has stored `ScoringState`, `versions.ts` MUST silently recount it (`recountScore`) without bumping `CV_SCORE_RULES_VERSION`, setting `rulesUpdated: true`, calling Anthropic, or consuming monthly cap.

#### Scenario: User answers "No, not relevant", "Sort newest first", and "This is correct" in place

- **WHEN** a scored user clicks `"No, not relevant"` on missing education, `"This is correct"` on a flagged jargon word `"ETLing"`, and `"Sort newest first"` on out-of-order roles
- **THEN** `PATCH /api/account/cv/versions/[version]/score` updates `answers` (and role order), recounts deterministically with zero Anthropic calls and zero change to `scoreUsage.count`, immediately adds the restored points to Completeness, Readability, and Timeline, and saves the answers so future saves do not re-flag them

#### Scenario: Older versions keep only their score number and pre-3b older versions show "Not scored"

- **WHEN** Version 2 (scored `71` with full breakdown) is superseded by scoring Version 3 (`79`), and Version 1 was saved before 3b (`score: null`)
- **THEN** the transaction scoring Version 3 trims Version 2's `score` to `{ total: 71, rulesVersion: 1, scoredAt }` and removes Version 2's `scoringRead`, Version 1 remains unscored (`"Not scored"`, never scored on its own), and `"Your scores over time"` shows Version 3 (`79`), Version 2 (`71`), and Version 1 (`Not scored`)

#### Scenario: Pre-3b latest version requests AI consent before first score

- **WHEN** a user whose latest saved version was created in 3a (`score: null`, `aiProfileConsentAt: null`) opens `/account/score`
- **THEN** `/account/score` displays `"I agree to an AI reading my career profile, without my name or employers."` and runs the scoring read once the user consents and submits

#### Scenario: Rules version bump re-scores latest version free outside monthly cap

- **WHEN** `CV_SCORE_RULES_VERSION` is `2` and a user whose latest Version 3 has `rulesVersion: 1` (at `scoreUsage.count === 20`) opens `/account/score`
- **THEN** Version 3 is re-scored automatically at `rulesVersion: 2` without incrementing `scoreUsage.count`, Versions 1 and 2 remain untouched at their trimmed score/rules version, and `/account/score` displays the `"We've updated how we score."` banner

#### Scenario: Pre-5c latest scored version silently gains highlights without rulesUpdated banner

- **WHEN** a user whose latest `cv_version` was scored at `rulesVersion: 1` before 5c (no `highlights` stored, `scoringRead` and `scoringBasis` present) opens `/account/score` or `/account/reports/cv_score`
- **THEN** the server recounts `highlights` deterministically with zero Anthropic call and zero `scoreUsage` increment, keeping `rulesVersion: 1` and `rulesUpdated: false`

### Requirement: Deep-link to an open in-place question on `/account/score`

`/account/score` SHALL accept an optional `?question=<reasonId>` query parameter. When the latest version is scored (`answerable === true`), the skills checklist is not blocking results, and `<reasonId>` matches an open reason in `score.areas`, `/account/score` MUST expand the containing area accordion after hydration and version load, remove `inert` from that area's reason list, and scroll the matching question into view cleanly below the fixed header (`scroll-mt-24`). Unknown, already-answered, or non-answerable `?question=` values MUST be ignored safely without throwing or breaking the page.

#### Scenario: "Answer now" from the dashboard opens `/account/score` directly on the first open question

- **WHEN** a user clicks `"Answer now"` on `/account` for an open question (`completeness:education`) in a collapsed area on `/account/score`
- **THEN** `/account/score?question=completeness:education` loads, automatically expands the `completeness` area (`aria-expanded="true"`, `[inert]` count `0`), and scrolls the `completeness:education` question into the viewport

#### Scenario: Already-answered or unknown question parameter is ignored cleanly

- **WHEN** a user opens `/account/score?question=unknown:id` or reloads after answering the question
- **THEN** `/account/score` renders normally with all areas collapsed by default and no error

### Requirement: Scoring or recounting syncs the CV score report pointer

Whenever `saveCvVersion`, `scoreCvVersion`, or `answerCvScore` stores a scored `cv_version`, the server MUST create or update `consumer_accounts/{uid}/reports/cv_score` to point `cvVersionNumber` at that version and clear any prior `cvScoreReportDeletedAt` marker.

#### Scenario: Scoring a new career profile version updates the CV score report pointer

- **WHEN** a user saves and scores Career Profile Version 4
- **THEN** `consumer_accounts/{uid}/reports/cv_score.cvVersionNumber` updates to `4` without copying the CV profile or score breakdown

### Requirement: AI usage recording for Base-depth CV scoring reads

`scoreReadWithAi` (`server/utils/cv/scoreReadWithAi.ts`) SHALL invoke Anthropic exclusively through `callTrackedAi` (`server/utils/aiUsage.ts`) with `toolId: 'cv_score'`, `depth: 'base'`, `creditsCharged: 0`, and `country` passed from `scoreProfile` (`server/utils/cv/scoreVersion.ts`), recording token usage, USD cost, duration, and outcome (`'worked'`, `'failed'`, or `'timed_out'`). Unchanged-hash cache hits in `scoreProfile` (`previous.hash === hash`) that skip `scoreReadWithAi` MUST NOT record an AI usage entry.

#### Scenario: Scoring read records free AI usage and skipped unchanged-hash reads do not

- **WHEN** `scoreProfile` invokes `scoreReadWithAi` for a US consumer
- **THEN** `callTrackedAi` records `'cv_score'` at `depth: 'base'`, `country: 'usa'`, `creditsCharged: 0`, and the Anthropic token usage and cost
- **AND WHEN** `scoreProfile` reuses `previous.read` because `previous.hash === hash`
- **THEN** no AI call is made and no usage record is written

### Requirement: Score-page start states when no career profile version exists

When `/account/score` loads for a signed-in consumer (`country: 'uk'`, or `'usa'` when `usAccountsEnabled` is `true`) and there is no confirmed career profile version yet (`!view.latest`), `/account/score` SHALL wait for `useSavedCvs().loadCvs()` to settle before choosing which start card to show and `loadProfile()` (degrading safely to `AccountCvStartChoice` if either fails):

- **In-use CV with a stored AI read (`inUseCv && inUseCv.read !== null`):** `/account/score` MUST render a `"Ready to score"` card naming `inUseCv.name` with two choices:
  1. **Confirm and score:** one click with no consent checkbox (an uploaded CV's AI read already carries the AI consent, as on `/account/profile?cv=<id>`). It converts `inUseCv.read.data` via `profileFromCvRead` (`confirmedProfileFromCvRead` with `profile.displayName` substituted for `[Candidate]`), matches each role's job title to a SOC group via the shared `useCvReadConfirm()` composable (`resolveJobId` using the account's country: `'USA'` when `profile.country === 'usa'`, else `'UK'`, never the host or page region; leaving ambiguous/unmapped titles unmatched rather than failing), and calls `useConfirmedCvProfile().saveVersion` (`source: 'cv_read'`, `sourceCvId: inUseCv.id`, no `aiConsent`). If the read does not make a valid profile (`normalizeConfirmedCvProfile` fails, or the server answers `invalid-cv-profile`), nothing is saved and the card MUST say some details need checking and point to **Check it first**. Because `POST /api/account/cv/versions` scores synchronously on save and updates `useConfirmedCvProfile()` state, `/account/score` MUST transition immediately to the skills checklist, score results, or cap/outage banner without a second AI scoring call or route change.
  2. **Check it first:** links to `/account/profile?cv=<inUseCv.id>` so the user can review or edit their pre-filled details before saving and scoring.
- **In-use CV without an AI read (`inUseCv && inUseCv.read === null`):** `/account/score` MUST render a `"Read your CV first"` card naming `inUseCv.name` and offering the existing AI read flow directly via `AccountCvReadPanel.vue` + `useCvUpload().readCv` (including email-verification notice, free-first-read vs paid credit prices, default AI depth, `Top up` return link to `/account/score`, and failed-read retry), plus secondary links to upload a new CV (`/account/cv`), enter manually (`/account/profile?mode=manual`), or choose another CV (`/account/cvs` when multiple CVs exist). Once the AI read completes, `inUseCv.read` updates reactively and the card transitions to `"Ready to score"`.
- **No CV in use (`!inUseCv`, including zero saved CVs or multiple saved CVs with none marked `inUse`):** `/account/score` MUST keep the existing empty card with `AccountCvStartChoice`.
- **US accounts (`usAccountsEnabled`):** When `consumerAccountsEnabled` and `usAccountsEnabled` are both `true`, the same flow runs on `www.amiunderpaid.com` (`en-US`) for US accounts (`profile.country === 'usa'`), matching role titles against `usa_job_groups` and scoring against `usa_soc_skills`. When `usAccountsEnabled` is `false`, `shared/utils/hostRouting.ts` redirects `.com/account/*` to `.co.uk`.

All new user-facing copy MUST live in `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json` with `[JOSH_WORDING: ...]` placeholders until approved.

#### Scenario: Read CV in use on `/account/score` matches role titles and scores in one click

- **WHEN** a signed-in UK consumer with no confirmed `cv_versions`, `aiConsentGiven: false`, and an in-use CV (`inUse: true`, `read !== null`) opens `/account/score`
- **THEN** `/account/score` shows the `"Ready to score"` card with `"Confirm and score"` and `"Check it first"` (linking to `/account/profile?cv=<id>`), and no consent checkbox
- **AND WHEN** the user clicks `"Confirm and score"`
- **THEN** `/account/score` resolves role job titles via `/api/engine/match-title`, submits `POST /api/account/cv/versions` with `{ source: 'cv_read', sourceCvId: <id>, profile }`, and transitions straight to the skills checklist or score results without leaving `/account/score`

#### Scenario: A read that isn't a valid profile sends the user to check it

- **WHEN** the in-use CV's read has a role with an invalid date (or `POST /api/account/cv/versions` answers `400 invalid-cv-profile`) and the user clicks `"Confirm and score"`
- **THEN** no version is saved, `cv-score-ready-error` says some details need checking, and `"Check it first"` stays on the card

#### Scenario: "Check it first" navigates to `/account/profile?cv=<id>`

- **WHEN** a consumer sees the `"Ready to score"` card on `/account/score` and clicks `"Check it first"`
- **THEN** they navigate to `/account/profile?cv=<id>` pre-filled from that CV's read

#### Scenario: Unread CV in use on `/account/score` offers the AI read and advances to Ready to score

- **WHEN** a verified consumer with no confirmed `cv_versions` and an unread in-use CV (`inUse: true`, `read: null`) opens `/account/score`
- **THEN** `/account/score` renders `AccountCvReadPanel.vue` for that CV instead of `"Ready to score"` or `AccountCvStartChoice`
- **AND WHEN** the user chooses a depth and submits the read
- **THEN** `POST /api/account/cv/read` runs and `/account/score` transitions immediately to `"Ready to score"` with `"Confirm and score"` and `"Check it first"`

#### Scenario: Several saved CVs with none in use keeps today's choice

- **WHEN** a consumer with no confirmed `cv_versions` has multiple saved CVs and none has `inUse: true`
- **THEN** `/account/score` renders the existing `AccountCvStartChoice` (`Score a saved CV` linking to `/account/cvs`, `Upload a new CV`, `Fill it in myself`)

#### Scenario: US consumer with read CV in use matches US job groups and scores on `/account/score`

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and a US consumer (`country: 'usa'`) with a read in-use CV opens `/account/score` and clicks `"Confirm and score"`
- **THEN** title matching queries `country=USA` (`usa_job_groups`), `POST /api/account/cv/versions` scores against `usa_soc_skills`, and `/account/score` renders the US checklist or score results in `en-US`
