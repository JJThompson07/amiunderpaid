<!-- cspell:ignore mockups testid testids unscored amiunderpaid tickbox -->

# cv-score Specification Delta

## MODIFIED Requirements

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

## ADDED Requirements

### Requirement: Scoring or recounting syncs the CV score report pointer

Whenever `saveCvVersion`, `scoreCvVersion`, or `answerCvScore` stores a scored `cv_version`, the server MUST create or update `consumer_accounts/{uid}/reports/cv_score` to point `cvVersionNumber` at that version and clear any prior `cvScoreReportDeletedAt` marker.

#### Scenario: Scoring a new career profile version updates the CV score report pointer

- **WHEN** a user saves and scores Career Profile Version 4
- **THEN** `consumer_accounts/{uid}/reports/cv_score.cvVersionNumber` updates to `4` without copying the CV profile or score breakdown
