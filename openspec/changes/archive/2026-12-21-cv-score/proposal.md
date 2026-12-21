<!-- cspell:ignore mockups testid testids tickbox unadded nolist unscored -->

# Proposal

## Why

Phase 3a (`cv-confirm-form`, PR #223) gave UK consumers a structured career profile form (`/account/profile`), manual entry without an AI read, real ESCO-backed experience bands (`Junior`, `Intermediate`, `Senior`, `Veteran`), and numbered `cv_versions` persistence. However, users do not yet get a CV score, actionable feedback on what helps or hurts them with employers, or a way to track score improvements across saved profile versions.

This change (`cv-score`, Phase 3b) delivers the free deterministic CV score (out of 100), the Base-depth AI scoring read (never sending names or employer names), the pre-score skills checklist, the results screen with band-weighted bars and answer-in-place fixes (`docs/user-login-feature/private/mockups/cv-score.html`), score history per version with automatic free re-scoring on rules updates, and the agreed changes to Phases 2a, 2b, and 3a (`[Link]` markers, verbatim line reading, project link toggle, manual-entry AI consent, and privacy policy disclosures) per `docs/user-login-feature/user-login-feature.md`.

## What Changes

- **Pure deterministic CV scoring engine (`shared/utils/cvScore.ts`):**
  - Scores confirmed profiles out of `100` across 5 band-weighted areas (Achievements / Completeness / Skills / Timeline / Readability):
    - **Junior:** `20 / 30 / 20 / 15 / 15`
    - **Intermediate & Senior:** `30 / 20 / 20 / 15 / 15`
    - **Veteran:** `35 / 15 / 20 / 15 / 15`
  - **Achievements:** quantifies numbers/`%`/`£` deterministically (including in responsibilities), awards slightly lower credit for AI-flagged outcomes without numbers, weights the latest 3 roles highest while keeping tips for older roles.
  - **Completeness:** checks band expectations (`summary`, at least one role with a line, `skills`; plus `education` for Junior/Intermediate/Senior and `projects` for Junior; certifications and languages never required), supporting saved `"No, not relevant"` answers on missing optional sections (`education`, `projects`) at zero penalty.
  - **Skills:** core ESCO essential skills (`1.0`), related skills (`0.75`: unit desirable, close neighbours at overlap `>= 0.3`, or AI-judged related), unrelated (`0`); shown in a role/project (`× 1.0`) vs listed/checklist (`× 0.5`); weighted total equal to the job's core count ≈ `65%`, `1.5×` core count = `100%`; missing skills never cost points; general rating against the median core count when a SOC unit has fewer than `5` essential skills or no matched job group.
  - **Timeline:** penalises unexplained gaps `> 6` months (including to today) unless cleared by a `careerBreaks` entry, penalises undated roles without guessing gaps around them, penalises roles not listed newest first by `3` of `15` points (unless `"Keep my order"` is saved; overlapping roles never count as out of order), and never penalises overlaps (adding a `Tip only` note when two full-time roles overlap `> 3` months).
  - **Readability & Project links:** scores stored text identically across upload and manual routes (words per line/sentence, summary length, plain-wording filler/jargon list, consistent person/tense, clearly excessive total words; bullets and prose scored equally), deducts `1` point per genuine spelling/grammar mistake up to `4` (UK/US both right; tools/products/places/qualifications never flagged; `"This is correct"` restores the point immediately and saves with the profile), and adds a `Tip only` link prompt for projects without `[Link]` or `"This has a link on my CV"`.
  - **Rules versioning:** tags every score with `CV_SCORE_RULES_VERSION` (`1`), computes `"Your three best fixes"` (highest `pointsLost` first) and `"Here's how we see you"` strongest skills.
- **Scoring read schema, caching, cap & server persistence (`shared/utils/cvScoreRead.ts`, `server/utils/cv/scoreReadWithAi.ts`, `server/utils/cv/scoreLock.ts`, `server/utils/cv/versions.ts`, `server/utils/skills.ts`):**
  - Saving a version runs the Base-depth (`AI_DEPTH_MODELS.base` = `claude-sonnet-5-5`) scoring read straight away via Anthropic with strict JSON schema (`CV_SCORING_READ_SCHEMA`), never sending employer names or personal/display names. Because the read runs first, skills like `"Excel"` are already mapped by meaning to ESCO `matchedSkillId`s before selecting checklist candidates.
  - Global server-only skill-match cache (`cv_skill_match_cache`) keyed by SHA-256 of `(escoVersion, jobScope, normalizedSkill)` storing ONLY `{ escoVersion, matchedSkillId, relatedToJob, updatedAt }` (never storing raw user skill text, job titles, or `jobScope` strings).
  - `server/utils/skills.ts` extended to derive close-neighbour ESCO skills (`overlap >= 0.3`), essential vs desirable sets, and the median essential skill count across usable units (`>= 5` essential skills).
  - `20` scored saves per UTC calendar month per user tracked atomically on `consumer_accounts/{uid}` alongside a Redis distributed lock (`cv-score-lock:<uid>`); past the cap or on AI failure (`429`/timeout/malformed), the profile still saves and retains the previous score (`scoreStatus: 'cap_reached' | 'ai_unavailable'`), never producing partial scores. When `/account/score` opens or `/account` loads the career card, a latest version left in `cap_reached` from an earlier month or `ai_unavailable` (at most one automatic attempt per 10 minutes) is scored in the background by the page, never inside the list request, if under this month's cap. While the latest version is unscored, the last score is shown view-only.
  - Only the latest version keeps the full breakdown (`score.areas`, reasons, tips, `scoringRead`, `answers`). When a newer version is scored, in the same transaction the previous scored version is trimmed to `{ total, rulesVersion, scoredAt }` and its `scoringRead` is removed. Older pre-3b versions show `"Not scored"` and are never scored on their own; pre-3b consent applies only when the latest version is unscored. Rules-version bumps re-score the latest version automatically for free outside the monthly cap while leaving older versions at their original score and rules version.
- **Required changes to 2a, 2b, and 3a:**
  - `server/utils/cv/stripPersonalDetails.ts`: removed links leave `[Link]` (never the URL); `shared/utils/cvUpload.ts` (`proposeCvTitle`) skips `[Link]`.
  - `server/utils/cv/prompt.ts` & `shared/utils/cvRead.ts`: `buildCvPrompt()` instructs the AI to copy role and project lines verbatim as written (mistakes included) and record `hasLink: boolean` from `[Link]` markers on `CV_SCHEMA` / `CvReadProject` (backward-compatible default `false` when reading pre-3b stored docs).
  - `app/components/Account/ConfirmProfileForm.vue` & `shared/utils/cvConfirm.ts`: add `"This has a link on my CV"` toggle (`hasLink`) per project; add the required AI consent tickbox (`"I agree to an AI reading my career profile, without my name or employers."`) on the manual route (`?mode=manual`); update `account.cv-profile.manual.intro` (removing `"Nothing here goes to an AI."`).
  - `i18n/locales/{en-GB,en-US}/privacy-policy.json` & `openspec/specs/privacy-disclosures/spec.md`: update Section 3 (Anthropic) and Section 7 paragraph 6 to state accurately that both uploaded and manual career profiles are read (without names or employers) for CV scoring and scores are kept per version.
- **Scoring UI, Checklist & API Endpoints (`app/pages/account/score.vue`, `app/pages/account/index.vue`, `server/api/account/cv/versions/[version]/score.*`):**
  - Dedicated `/account/score` page (UK-only `country: 'uk'`, behind `consumerAccountsEnabled`, inside `AccountPageShell`) implementing the approved `cv-score.html` UX: skills checklist shown above the results while `score.checklistCompleted === false` (ticked ESCO skills appended as listed-only `× 0.5` and recounted deterministically with zero second AI call or cap use, with ESCO attribution linking to `/data-sources#esco`), `"Here's how we see you"` + score ring (no tool nudge in 3b), `"Your three best fixes"`, expandable band-weighted area bars + table view, in-place answers (`"No, not relevant"`, `"Sort newest first"` / `"Keep my order"`, `"This is correct"`), number-only `"Your scores over time"`, monthly cap counter (`N of 20`), and all state banners (`nolist`, `cap`, `down`, `rules`, pre-3b consent on latest unscored version).
  - Update `/account` career profile card to display the latest CV score and link to `/account/score`.

## Scope

- UK-only consumer CV scoring (`country: 'uk'`), strictly behind `consumerAccountsEnabled`.
- `shared/utils/cvScore.ts`, `shared/utils/cvScoreRead.ts`, `shared/utils/cvRead.ts`, `shared/utils/cvConfirm.ts`, `shared/utils/cvUpload.ts`, `shared/utils/consumerAccount.ts`.
- `server/utils/cv/stripPersonalDetails.ts`, `server/utils/cv/prompt.ts`, `server/utils/cv/scoreReadWithAi.ts`, `server/utils/cv/scoreLock.ts`, `server/utils/cv/versions.ts`, `server/utils/cv/errors.ts`, `server/utils/skills.ts`, `server/utils/consumer/account.ts`.
- `server/api/account/cv/versions/index.get.ts`, `server/api/account/cv/versions/index.post.ts`, `server/api/account/cv/versions/[version]/score.post.ts`, `server/api/account/cv/versions/[version]/score.patch.ts`.
- `firestore.rules` and `tests/firestore.spec.ts`.
- `app/composables/useConfirmedCvProfile.ts`, `app/helpers/confirmProfileForm.ts`, `app/components/Account/ConfirmProfileForm.vue`, `app/components/Account/ScoreAreaRow.vue` (or score components under `app/components/Account/`), `app/pages/account/profile.vue`, `app/pages/account/score.vue`, `app/pages/account/index.vue`.
- `i18n/locales/en-GB/{account,privacy-policy}.json` and `i18n/locales/en-US/{account,privacy-policy}.json` (all new copy marked `[JOSH_WORDING: ...]`).
- Unit tests (`>= 80%` per-file coverage), Firestore rules tests, and mocked Playwright e2e tests (Chromium + Firefox).

## Non-goals (Out of scope)

- **Tool nudges (Phase 4a / 6–8):** The band-based nudge to Define Your Path / Climb the Ladder / Make Your Case is explicitly excluded from 3b.
- **Full Phase 4 dashboard:** No credits balance, salary update nudges, matched jobs placeholder, or report history beyond CV version scores.
- **Paid credits or depth choice on scoring (Phase 5):** Scoring reads are always free at Base depth up to 20 scored saves per calendar month.
- **User-grown skill lists:** Adding user-claimed skills to job lists after 100 claims is a separate future change.
- **US consumer accounts / US CV scoring:** Everything remains UK-only (`country: 'uk'`).
- **Trainee/apprentice band cap:** Separate open question in `user-login-feature.md`, not in 3b.

## Capabilities

### New Capabilities

- `cv-score`: Free deterministic CV score (`0–100`), Base-depth AI scoring read on save with anonymised global skill-match cache, post-read skills checklist recounted without a second AI call, monthly 20-save cap with automatic scoring on cap reset or AI recovery, band-weighted area breakdown & top 3 fixes, in-place answers (`No, not relevant`, `Sort newest first` / `Keep my order`, `This is correct`), number-only history on older versions, and automatic free re-scoring of the latest version on rules updates.

### Modified Capabilities

- `cv-upload`: Leave `[Link]` markers when stripping URLs/domains in `stripContactDetails` (skipping `[Link]` in `proposeCvTitle`), and remove the `"no AI consent"` phrase from the manual-entry link requirement since manual profiles now require career-profile AI consent.
- `cv-ai-reading`: Instruct `buildCvPrompt()` to copy role and project lines verbatim (mistakes included) and record `hasLink: boolean` per project from `[Link]` markers in `CV_SCHEMA` / `CvReadProject` (with backward-compatible reading of pre-3b `saved_cvs` docs).
- `cv-confirm-form`: Require the `"I agree to an AI reading my career profile, without my name or employers."` consent tickbox on manual entry (`?mode=manual`), reword `manual.intro`, add per-project `"This has a link on my CV"` (`hasLink`) toggle, and trigger scoring / redirect to `/account/score` on save.
- `privacy-disclosures`: Update Section 3 (Anthropic) and Section 7 paragraph 6 for manual and confirmed career profile scoring reads and stored CV scores.
- `consumer-profile`: Show the user's latest CV score summary and `/account/score` entry on the `/account` Career profile card.
- `firestore-rules`: Lock down `cv_skill_match_cache` with `allow read, write: if false;`.

## Impact

- **New runtime dependencies:** None.
- **PR delivery:** one PR on `feat/cv-score`, behind `consumerAccountsEnabled` (Josh, 21 Dec 2026; see `design.md` §7).
- **Firestore rules / indexes:** Add `match /cv_skill_match_cache/{id} { allow read, write: if false; }` in `firestore.rules` (no composite indexes required).
- **Production data scripts:** None required (`uk_soc_skills` already contains all 412 SOC units with `importance: 'essential' | 'desirable'` skills; see `design.md` §2).
