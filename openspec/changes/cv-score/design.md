<!-- cspell:ignore mockups testid testids nolist unconfigured unadded reviewability unscored -->

# Technical Design

## Context

Verified current state in the codebase:

- `shared/utils/experienceBand.ts` exports `calculateExperienceBand(input, now)` and `EXPERIENCE_BANDS` (`junior`, `intermediate`, `senior`, `veteran`).
- `shared/utils/skills.ts` and `server/utils/skills.ts` read `uk_soc_skills/uk-<soc>-esco-v1.2.1` (412 docs). Note an important distinction verified in `scripts/import-esco-skills.ts`: `doc.coreSkillCount` was stored for the career map as `skills.filter(s => s.weight >= 0.5).length` (which counts optional skills at `0.5`!), whereas the 3b CV score defines a job's core skills strictly as `skill.importance === 'essential'` (`essentialShare >= 0.5`, the same count `import-esco-skills.ts` uses for `withFiveEssential >= USABLE_CORE_SKILLS = 5`). Scoring MUST count `importance === 'essential'` from `doc.skills`, not `doc.coreSkillCount`.
- `shared/utils/cvRead.ts` defines `CV_SCHEMA` (`additionalProperties: false`) and `parseCvReadData` (strict exact-key `shape(...)`). `server/utils/cv/saved.ts` uses `parseCvReadData` when reading `saved_cvs/{cvId}.read.data`.
- `shared/utils/cvConfirm.ts` defines `ConfirmedCvProfile` and `normalizeConfirmedCvProfile` (strict parsing). `server/utils/cv/versions.ts` uses `normalizeConfirmedCvProfile` when reading `consumer_accounts/{uid}/cv_versions/{version}`.
- `server/utils/cv/stripPersonalDetails.ts` removes URLs (`PROTOCOL_URL`, `WWW_URL`, `PROFILE_URL`, `BARE_DOMAIN`) via `REMOVED = '\u0000'` and `tidyLine` collapses them into `' · '` or empty string.
- `server/utils/cv/prompt.ts` defines `AI_DEPTH_MODELS` (`base: 'claude-sonnet-5-5'`), `AI_EFFORT = 'medium'`, `AI_MAX_TOKENS = 16_000`, and `buildCvPrompt()`, which `scripts/model-harness/prompts.ts` imports directly.
- `server/utils/cv/readLock.ts` provides the Redis (`SET NX EX`) + in-memory fallback lock pattern, and `server/utils/cv/saved.ts` (`claimFreeCvReadAndSaveResult`) provides the lock + post-AI Firestore transaction pattern.
- `app/components/Account/ProfileForm.vue` (`mode="onboarding"`) already collects `payDataConsent` on `/account` before users can reach `/account/profile` (`app/pages/account/profile.vue` redirects incomplete profiles to `/account`). As settled in 3a Open Question 7 and specified in the 3b changes list, `/account/profile` does not duplicate `payDataConsent`.

All consumer pages and API routes remain UK-only (`country: 'uk'`) and gated behind `consumerAccountsEnabled` (`AGENTS.md` §7).

## Goals / Non-Goals

**Goals:**

- Deliver the exact scoring rules from `docs/user-login-feature/user-login-feature.md` (Phase 3 "Free CV score") as pure deterministic functions in `shared/utils/cvScore.ts`.
- Deliver the Base-depth Anthropic scoring read (`server/utils/cv/scoreReadWithAi.ts`), never sending personal names or employer names, caching skill-to-job mappings in `cv_skill_match_cache` with zero user text stored, and enforcing the 20/month cap safely under concurrency.
- Deliver the approved UX in `docs/user-login-feature/private/mockups/cv-score.html` at `/account/score`, plus the required 2a/2b/3a updates (`[Link]` marker, verbatim line copying + `hasLink`, project link toggle, manual AI consent, privacy disclosures).
- Preserve backward compatibility with pre-3b `saved_cvs` and `cv_versions` documents in Firestore.

**Non-Goals:**

- Tool nudges (Phase 4a / 6–8), credits/paid re-reads (Phase 5), user-grown skill lists, or US support.

## Decisions

### 1. Where the score lives, its shape, older-version trimming, and Firestore rules

- **Decision: Store the score and scoring state directly on `consumer_accounts/{uid}/cv_versions/{version}`.**
- **Justification:**
  1. **1:1 lifecycle & pruning:** Every score belongs to one confirmed version. When an 11th save prunes version `1` inside `saveCvVersion`'s transaction (`server/utils/cv/versions.ts`), its score is pruned with it. When `deleteConsumerAccount` calls `db.recursiveDelete`, everything is deleted.
  2. **Single read:** `GET /api/account/cv/versions` already reads the `<= 10` docs in `cv_versions` to power `/account`, `/account/profile`, and `/account/score` with zero extra collection queries.
  3. **Document size:** A `CvScoreResult` + `CvScoringReadData` + answer state adds ~2–6 KB to a ~2–5 KB profile document, staying well within `CV_VERSION_MAX_DOC_BYTES` (`200 KB`).
- **Status definitions (`CvScoreStatus`) and older-version shapes (`shared/utils/cvConfirm.ts` & `shared/utils/cvScore.ts`):**

  ```ts
  export type CvScoreStatus = 'scored' | 'cap_reached' | 'ai_unavailable' | 'consent_required';

  export type CvScoreSummary = {
    total: number;
    rulesVersion: number;
    scoredAt: string;
  };

  export type CvScoreAnswers = {
    /** Missing sections the user marked "No, not relevant" (lose 0 points). */
    notRelevantSections: ('education' | 'projects')[];
    /** User chose "Keep my order" when roles were not newest-first (restores 3 Timeline pts). */
    keepRoleOrder: boolean;
    /** Lower-cased normalized tokens/phrases the user marked "This is correct". */
    acceptedWords: string[];
  };
  ```

  - `'scored'`: `score` is populated. On the **latest scored version**, `score` is the full `CvScoreResult` (`total`, `rulesVersion`, `scoredAt`, `strongestSkills`, `skillsRatingMode`, `checklistCompleted`, `areas`) alongside `scoringRead` and `answers`. On **older scored versions** (once a newer version is scored), `score` is trimmed to `CvScoreSummary` (`{ total, rulesVersion, scoredAt }`) and `scoringRead` is removed.
  - `'cap_reached'`: `score` is `null`, and `scoreCapMonth` (`'YYYY-MM'` UTC) records the month in which the 20/month cap blocked scoring. No AI call ran; any earlier scored version remains untrimmed so its full score and breakdown stay visible until this version is scored.
  - `'ai_unavailable'`: `score` is `null`, and `scoreAttemptAt` (ISO) records the last failed attempt (used for the 10-minute automatic-retry cooldown, §4). Saving succeeded when Anthropic or `uk_soc_skills` failed; any earlier scored version remains untrimmed until this version is scored.
  - `'consent_required'`: `score` is `null`. Used solely when a **pre-3b latest version** has `score: null` and `consumer_accounts/{uid}.aiProfileConsentAt === null`. Older pre-3b versions (`version < latestVersion.version` with `score === null`) normalize with `scoreStatus: null` and `score: null`, display `"Not scored"`, and are never scored on their own.
  - **Older-version trimming invariant (`server/utils/cv/versions.ts`):** Whenever a newer version `V` is scored and committed inside the Firestore transaction, that same transaction trims every earlier version (`version < V`) that still holds full `areas` or `scoringRead` down to `score: { total, rulesVersion, scoredAt }` and deletes/nulls `scoringRead` (`FieldValue.delete()` / `null`). To see an older version in detail, the user loads it into `/account/profile` and saves it again (creating a new latest version and consuming 1 monthly scored save).

- **Reasons shape (`CvScoreReason`):**
  - `{ id: string; code: CvScoreReasonCode; pointsLost: number; params: Record<string, string | number>; action?: CvScoreAction }`
  - Storing `code` + `params` + optional `action` (`'missing_section' | 'role_order' | 'spelling_flags' | 'pick_job_group'`) lets the UI render every reason and tip cleanly through `$t(...)` in both `en-GB` and `en-US` (`CODE_STANDARDS.md` §6) without hardcoding English copy in `shared/` or `server/`.
- **Firestore rules & tests:**
  - `consumer_accounts/{uid}/{document=**}` already has `allow read, write: if false;` in `firestore.rules`.
  - Add `match /cv_skill_match_cache/{id} { allow read, write: if false; }` in `firestore.rules` and expand `tests/firestore.spec.ts` to test unauthenticated, `alice`, `bob`, and `admin` denials on `cv_skill_match_cache` (and confirm `cv_versions` score fields stay protected under `consumer_accounts`).

### 2. Skill-match cache (zero user text), `uk_soc_skills` catalog lookup, and the monthly 20-save counter

- **Skill-match cache (`cv_skill_match_cache/{cacheId}`):**
  - Server-only Firestore collection (`allow read, write: if false;`), surviving account deletion because it holds **zero user text or personal data**.
  - Deterministic doc ID: `sha256` hex of `${escoVersion}|${jobScope}|${normalizedUserSkill}` (where `jobScope` is `soc:${socCode}` when `currentSoc` has a usable ESCO list, `soc-nolist:${socCode}` when `currentSoc` has `< 5` essential skills, or `title:${normalizedJobTitle}` when `currentSoc === null`; `normalizedUserSkill = skill.trim().toLowerCase().replace(/\s+/g, ' ')`).
  - **Document shape (NO raw skill, NO job title, NO `jobScope` string):**
    `{ escoVersion: string; matchedSkillId: string | null; relatedToJob: boolean; updatedAt: string }`.
  - On every scoring read, `server/utils/cv/scoreCache.ts` batch-reads (`db.getAll(...refs)`) all `profile.skills` cache keys in one RPC (plus a bounded in-memory LRU cache in the server instance):
    - **Uncached skills** are sent to Anthropic to map to `matchedSkillId` and `relatedToJob`; their results are written back to `cv_skill_match_cache` (outside any user transaction) storing only the four fields above.
    - **Cached skills** always keep their cached `matchedSkillId` and `relatedToJob` (guaranteeing that an unchanged skill always maps identically across saves, immune to model rerun variance).
    - If **every** skill is already cached AND the anonymised profile text hash (`sha256` of summary + role titles/lines + project titles/descriptions) matches the user's previous scored version's `textHash`, the previous `shownSkills` / `unquantifiedOutcomes` / `spellingGrammarFlags` are reused without calling Anthropic. Otherwise, Anthropic is called once at Base depth.
- **`uk_soc_skills` catalog (`server/utils/skills.ts`):**
  - Add `getUkSocScoringContext(soc: string | null)` in `server/utils/skills.ts`:
    - Loads and caches (6h TTL, same pattern as `getUkSocSkills`) a lightweight in-memory catalog of all `uk_soc_skills` docs for `ESCO_VERSION` (412 docs total, queried once per 6h per instance; extracting `{ soc, essentialIds, desirableIds, skillsById, weightMap }` — ~2–3 MB in memory).
    - Computes `medianCoreSkillCount`: the median of `essentialCount` across all SOC units with `essentialCount >= USABLE_CORE_SKILLS` (`5`). Fallback constant `DEFAULT_MEDIAN_CORE_SKILLS` applies only if the catalog is empty in an unseeded test env; Firestore read errors throw uncached so scoring triggers `ai_unavailable` / `503` rather than mis-scoring with a fake general rating.
    - Computes close-neighbour skills for `soc`: union of skills from every other SOC unit where `overlap(targetWeightMap, otherWeightMap) >= CLOSE_OVERLAP` (`0.3`), excluding skills already in `soc`'s own `essentialIds` / `desirableIds`.
    - Returns `{ hasUsableList: boolean; coreSkillCount: number; medianCoreSkillCount: number; essentialSkills: Map<string, string>; desirableSkills: Map<string, string>; neighbourSkills: Map<string, string> }`.
- **Monthly 20-save cap (`20` scored saves per UTC calendar month) & concurrency safety:**
  - Constant: `CV_SCORE_MONTHLY_CAP = 20` (`shared/utils/cvScore.ts`).
  - Month helper: `usageMonth(now)` (`YYYY-MM` in UTC) and `nextMonthStart(now)` (reusing the same UTC calendar-month convention as `shared/utils/apiBilling.ts` and `server/utils/providerQuota.ts`).
  - Storage on `consumer_accounts/{uid}`: `scoreUsage: { month: string; count: number } | null` (plus `aiProfileConsentAt: string | null` for `"I agree to an AI reading my career profile, without my name or employers."`). Keeping `scoreUsage` on `consumer_accounts/{uid}` exposes `{ used, limit, resetsAt }` in zero extra doc reads, and `deleteConsumerAccount` removes it automatically.
  - **Concurrency safety (mirroring `readLock.ts` + `claimFreeCvReadAndSaveResult` in `saved.ts`):**
    1. **Per-user distributed lock (`server/utils/cv/scoreLock.ts`):** `acquireCvScoreLock(uid)` uses Redis `SET cv-score-lock:<uid> <token> NX EX 120` (with in-memory fallback when Redis is unconfigured/down, released in `finally`).
    2. **Atomic transactional check-and-increment:**
       - **Pre-check** (inside lock, before Anthropic): read `consumer_accounts/{uid}.scoreUsage`. If `month === currentMonth && count >= 20`, do **NOT** call Anthropic; record `scoreStatus: 'cap_reached'`, `scoreCapMonth: currentMonth`, and `score: null`.
       - **Post-AI commit (`db.runTransaction`):** re-read `consumer_accounts/{uid}` and existing `cv_versions` inside the transaction. Compute `effectiveCount = data.scoreUsage?.month === currentMonth ? data.scoreUsage.count : 0`.
         - If `effectiveCount >= 20`, do **NOT** increment past `20`; write `score: null, scoreStatus: 'cap_reached', scoreCapMonth: currentMonth`.
         - Otherwise, atomically increment `scoreUsage: { month: currentMonth, count: effectiveCount + 1 }` on `consumer_accounts/{uid}`, write `score`, `scoringRead`, `scoreStatus: 'scored'` on `cv_versions/{version}`, AND trim all earlier scored versions (`version < targetVersion`) to `{ total, rulesVersion, scoredAt }` with `scoringRead` removed, all in the **same transaction**.
       - Because the increment happens _only_ inside the commit transaction after Anthropic succeeds and validates, a `429`/timeout/malformed AI response **never** consumes a monthly save.

### 3. Scoring read schema, validation, and malformed answer handling

- **`CV_SCORING_READ_SCHEMA` (`shared/utils/cvScoreRead.ts`):**
  - Mirror `CV_SCHEMA` in `shared/utils/cvRead.ts` (`object(...)` with `additionalProperties: false` and all properties `required`).
  - **User prompt input sent to Anthropic (`buildCvScoringPrompt` + JSON user message):**
    - `jobTitle`: matched role group name (or user's `jobTitle` if unmatched)
    - `summary`: `string | null`
    - `roles`: `{ index: number; title: string; responsibilities: string[]; achievements: string[] }[]` (**`employer` explicitly omitted**)
    - `projects`: `{ index: number; title: string; description: string | null }[]`
    - `skills`: `string[]` (all `profile.skills`)
    - `cachedSkillMappings`: `{ skill: string; matchedSkillId: string | null; relatedToJob: boolean }[]` (skills already resolved in `cv_skill_match_cache`, so the AI only needs to map uncached ones while checking `shownInExperience` for all `profile.skills`)
    - `jobSkills`: `{ id: string; label: string; group: 'core' | 'desirable' | 'neighbour' }[]` (empty array when in general-rating mode)
  - **Output JSON schema (`CV_SCORING_READ_SCHEMA`):**
    ```ts
    {
      skills: {
        userSkill: string;
        matchedSkillId: string | null;
        relatedToJob: boolean;
        shownInExperience: boolean;
      }[];
      unquantifiedOutcomes: {
        roleIndex: number;
        source: 'responsibility' | 'achievement';
        lineIndex: number;
      }[];
      spellingGrammarFlags: {
        location:
          | 'summary'
          | 'role_title'
          | 'role_responsibility'
          | 'role_achievement'
          | 'project_title'
          | 'project_description';
        itemIndex: number;
        lineIndex: number | null;
        flaggedText: string;
        suggestion: string;
        kind: 'spelling' | 'grammar';
      }[];
    }
    ```
  - **Prompt rules in `buildCvScoringPrompt`:**
    - Map each `userSkill` by meaning to `jobSkills` (e.g. `"Excel"` → `"use spreadsheets software"`), or `matchedSkillId: null` if none matches; judge `relatedToJob: true` if it matches a job/neighbour skill or is genuinely relevant to the job title/field.
    - Set `shownInExperience: true` only when the skill (or clear synonym/use of it) is demonstrated in `roles` (`responsibilities`/`achievements`) or `projects` (`title`/`description`).
    - Flag `unquantifiedOutcomes` only for lines describing a clear outcome/impact without any number, percentage, or currency figure (never flag pure duties).
    - Flag `spellingGrammarFlags` only for genuine spelling or grammar errors: **UK and US spellings both count as correct**; **never flag names of tools, products, libraries, acronyms, places, or qualifications**.
- **Validation & malformed handling (`parseCvScoringReadData` in `shared/utils/cvScoreRead.ts` & `server/utils/cv/scoreReadWithAi.ts`):**
  - Mirror `readCvWithAi.ts`: `model: AI_DEPTH_MODELS.base`, `max_tokens: 8_000`, `output_config: { effort: 'medium', format: { type: 'json_schema', schema: CV_SCORING_READ_SCHEMA } }`, no `temperature`, `cache_control: { type: 'ephemeral' }` on system prompt only, `AI_TIMEOUT_MS = 50_000`, `AI_MAX_RETRIES = 1`.
  - Check `stop_reason === 'end_turn'`, parse JSON, validate with `parseCvScoringReadData` (plus bounds checks: `roleIndex` within `roles.length`, `lineIndex` within array bounds, `matchedSkillId` either `null` or in sent `jobSkills` IDs, deduplicated/normalized `userSkill` entries).
  - On **any** failure (`429`, `529`, 5xx, connection error, timeout, refusal, `max_tokens`, invalid JSON, schema mismatch):
    - Log redacted error (`redactCredentials`), never logging API key, payload, or profile text (`CODE_STANDARDS.md` §9.6).
    - Throw opaque `cvError('ai-unavailable' | 'ai-timeout' | 'ai-output-invalid')` (503, never naming Anthropic) — **zero partial rules-only score**.
    - Inside `POST /api/account/cv/versions` (initial save), catch this error after saving Version N and return HTTP `201` with Version N having `score: null, scoreStatus: 'ai_unavailable'`.
    - Inside `POST /api/account/cv/versions/[version]/score` (`"Try scoring again"`), leave Version N with `scoreStatus: 'ai_unavailable'` (`score: null`, zero cap consumed) and return the opaque HTTP `503` so the UI keeps the banner + `"Try scoring again"` button alongside the previous scored version's score.

### 4. Scoring Flow: Save (Scoring Read First) → Skills Checklist → Results, Auto-Scoring & Answers

Following `docs/user-login-feature/private/mockups/cv-score.html`:

1. **Save on `/account/profile` (`POST /api/account/cv/versions`):**
   - For `source: 'manual'`, require `aiConsent: true` (`400 ai-consent-required` if missing) when `consumer_accounts/{uid}.aiProfileConsentAt === null` (recording `aiProfileConsentAt` on save). For `source: 'cv_read'`, upload already collected AI consent (recording `aiProfileConsentAt` if null).
   - Saves Version N (`scoreStatus` initially computed by the immediate scoring step under `acquireCvScoreLock`):
     - **If at monthly cap (`scoreUsage.count >= 20` in current UTC month):** Version N saves immediately with `score: null, scoreStatus: 'cap_reached', scoreCapMonth: currentMonth` (zero AI call; previous scored version untrimmed).
     - **Otherwise, run the Base-depth scoring read straight away:**
       - On AI or `uk_soc_skills` failure: catch cleanly, leave Version N saved with `score: null, scoreStatus: 'ai_unavailable'` (HTTP `201`; zero cap consumed; previous scored version untrimmed).
       - On success: run `calculateCvScore(...)`. Identify **checklist candidates** as the target job's essential and desirable ESCO skills (`uk_soc_skills`) whose `skillId` is NOT present in the scoring read's `matchedSkillId`s (when `skillsRatingMode === 'soc_list'`). Set `score.checklistCompleted = checklistCandidates.length === 0`. Commit Version N (`score`, `scoringRead`, `scoreStatus: 'scored'`), increment `scoreUsage`, and trim any older scored versions inside the single Firestore transaction.
   - Navigating to `/account/score` after save:
     - While `score?.checklistCompleted === false`, `/account/score` renders **1. Skills checklist** above the results (`score-ring` and breakdown hidden until checklist completion, matching `cv-score.html`).
     - Submitting `"Add ticked skills and see my score"` or `"None of these, see my score"` calls `PATCH /api/account/cv/versions/[version]/score` with `{ action: 'complete_checklist', addedSkills: string[] }`.
     - `PATCH` validates `addedSkills` against the job's ESCO checklist candidates, appends any new skills to `profile.skills`, records each added skill in `scoringRead.skills` with its known `matchedSkillId`, `relatedToJob: true`, and `shownInExperience: false` (so it counts at `× 0.5` listed-only), sets `score.checklistCompleted = true`, and recalculates `score` deterministically via `calculateCvScore` — **zero second AI call and zero second monthly save consumed**.
2. **Pre-3b latest version (`consent_required`) & `"Try scoring again"`:**
   - **Pre-3b versions:** Only when the **latest** version has `score: null` and `aiProfileConsentAt === null` (`scoreStatus: 'consent_required'`), `/account/score` shows the consent card (`"I agree to an AI reading my career profile, without my name or employers."`). Submitting consent calls `POST /api/account/cv/versions/[version]/score` (`{ aiConsent: true }`), which records `aiProfileConsentAt` and runs the scoring read + transaction above. Older pre-3b versions (`version < latestVersion.version`) always show `"Not scored"` and are never scored on their own.
   - **`"Try scoring again"`:** When `latestVersion.scoreStatus === 'ai_unavailable'`, `/account/score` displays the previous scored version's score (if any) alongside the `"Saved as Version N, but we couldn't score it just now."` banner and `"Try scoring again"` button, which calls `POST /api/account/cv/versions/[version]/score`. On failure, the endpoint returns opaque `503` without consuming cap or changing `scoreStatus: 'ai_unavailable'`; on success, it returns the scored Version N (and `/account/score` shows the checklist if `checklistCompleted === false` or the scored results).
3. **Automatic scoring after cap reset or AI recovery (client-triggered, never inside the list request):**
   - `GET /api/account/cv/versions` never calls the AI, takes the lock or writes. It only computes `autoScoreDue: boolean` on the response, true when the latest version is `cap_reached` from an earlier UTC month (`scoreCapMonth < currentUtcMonth`) or `ai_unavailable` with `scoreAttemptAt` more than `CV_SCORE_RETRY_COOLDOWN_MS` (10 minutes) ago, AND `aiProfileConsentAt !== null`, AND `scoreUsage` for the current UTC month is `< 20`. The list returns at once, so `/account` and `/account/score` never wait on the AI (up to `AI_TIMEOUT_MS` 50 s plus 1 retry).
   - When `autoScoreDue` is true, `useConfirmedCvProfile` fires `POST /api/account/cv/versions/[version]/score` in the background (once per page load) and shows the last score with a "Scoring your latest version" note meanwhile. On success it swaps in the scored version; on `409`/`503` it keeps the current state silently (the banner and "Try scoring again" stay).
   - Every failed scoring attempt (on save, retry or automatic) records `scoreAttemptAt` (ISO) on the version, so a provider outage triggers at most one automatic paid attempt per user per 10 minutes. The manual "Try scoring again" button ignores the cooldown but stays behind `CONSUMER_USER_LIMITS`.
4. **In-place answers (`PATCH /api/account/cv/versions/[version]/score`):**
   - Accepts `{ action: 'complete_checklist', addedSkills: string[] } | { action: 'not_relevant', section: 'education' | 'projects' } | { action: 'sort_newest_first' } | { action: 'keep_role_order' } | { action: 'accept_word', word: string }`.
   - Operates only when the **latest** version itself is scored (`scoreStatus === 'scored'` with `scoringRead !== null`); any other target returns `409` (opaque). When the latest version is `cap_reached`, `ai_unavailable` or `consent_required`, `/account/score` shows the previous version's score **view-only**: no checklist, no answer-in-place buttons, no "Try scoring again" on the old score itself, so nothing can change an older version. Otherwise it updates `answers` (or reorders `profile.roles` newest-first and recomputes `experience` for `sort_newest_first`), and **re-runs `calculateCvScore` deterministically** — zero AI calls, zero monthly cap consumed.

### 5. Deterministic Rules Details (`shared/utils/cvScore.ts`) & Rules Version Bumping

- **`CV_SCORE_RULES_VERSION = 1`:** exported integer constant in `shared/utils/cvScore.ts`.
- **Automatic free re-scoring on rules update (latest version only):**
  - When `GET /api/account/cv/versions` sees `latestVersion.scoreStatus === 'scored'` and `latestVersion.score` (full `CvScoreResult`) has `rulesVersion < CV_SCORE_RULES_VERSION`:
    - Re-run `calculateCvScore(...)` deterministically against the current `uk_soc_skills` context using stored `latestVersion.scoringRead`, update `latestVersion.score` in Firestore with `rulesVersion: CV_SCORE_RULES_VERSION`, leave all older versions untouched with their trimmed `{ total, rulesVersion, scoredAt }`, increment **nothing** in `scoreUsage`, and return `rulesUpdated: true` on `CvVersionListResponse` so `/account/score` shows `"We've updated how we score."`.
    - (If a future `RULES_VERSION` also bumps `SCORING_READ_SCHEMA_VERSION`, run the Base-depth AI scoring read once for free without incrementing `scoreUsage`.)
- **Reconciling integer area points:**
  - Each area computes `maxScore` (`[20,30,20,15,15]` etc.) and `score` (integer `0..maxScore`).
  - Individual reason `pointsLost` values are integers summing exactly to `maxScore - score` (any rounding remainder applied to the largest-weight reason so `"+N available"` badges always sum to `maxScore - area.score`).
- **Skills formula verification (doc worked example):**
  - Piecewise linear through `(0, 0)`, `(targetCoreCount, 0.65)`, `(1.5 * targetCoreCount, 1.0)`:
    - `ratio = w <= C ? (w / C) * 0.65 : Math.min(1, 0.65 + ((w / C - 1) / 0.5) * 0.35)`
    - For doc example (`C = 6`, `w = 4 * 1.0 + 4 * 0.75 + 2 * 0.75 * 0.5 = 7.75`): `ratio = 0.854167` (`~85%`), `score = Math.round(0.854167 * 20) = 17`.
  - When `skillsRatingMode === 'general'`, `targetCoreCount = medianCoreSkillCount` and matched related skills count at `0.75 * evidence` (as defined in Phase 3 Skills: `"a skill the scoring read judges related though it isn't on the list = 0.75"`).

### 6. 2a / 2b / 3a Changes & Backward Compatibility

- **`server/utils/cv/stripPersonalDetails.ts`:**
  - Replace matched URLs (`PROTOCOL_URL`, `WWW_URL`, `PROFILE_URL`, and `BARE_DOMAIN` in the contact block) with a distinct `REMOVED_LINK = '\u0001'` sentinel so `inBlock` still triggers on link lines, `AROUND_REMOVED` cleans surrounding separators, and `tidyLine` replaces `REMOVED_LINK` with `'[Link]'` (joining cleanly with `' · '`).
  - Update `proposeCvTitle` in `shared/utils/cvUpload.ts` to reject lines containing `'[Link]'`.
- **`server/utils/cv/prompt.ts` & `shared/utils/cvRead.ts`:**
  - Add `hasLink: { type: 'boolean' }` to `CV_SCHEMA` project items (`CvReadProject.hasLink: boolean`, `ConfirmedCvProfile.projects[i].hasLink: boolean`).
  - Update `buildCvPrompt()` (and `server/utils/cv/tests/prompt.spec.ts`) to instruct:
    1. Copy role `responsibilities` and `achievements`, and project `description` lines, **verbatim as written — spelling and grammar mistakes included, never tidying or correcting them**.
    2. Set `hasLink: true` on a project when the anonymised text shows `[Link]` next to or inside that project entry, otherwise `false`.
  - **Backward compatibility for pre-3b Firestore docs:**
    - In `shared/utils/cvRead.ts` (`parseStoredCvReadData` used by `server/utils/cv/saved.ts`), accept projects missing `hasLink` on already-stored `saved_cvs` docs and default `hasLink` to `false` (while keeping `parseCvReadData` strict on fresh AI responses).
    - In `shared/utils/cvConfirm.ts` (`normalizeConfirmedCvProfile` / `versions.ts`), default missing `project.hasLink` to `false` on read/save normalization (`item.hasLink === true`).
- **`app/components/Account/ConfirmProfileForm.vue`:**
  - Add a `"This has a link on my CV"` checkbox per project (`hasLink`, shown in Edit/draft mode and rendered as a compact `"Link on CV"` badge in Read mode).
  - On `manual` mode (`props.manual` or `source === 'manual'` when `aiProfileConsentAt === null`), render the required AI consent checkbox with exact copy: `"I agree to an AI reading my career profile, without my name or employers."` (`data-testid="cv-profile-ai-consent"`). Reword `account.cv-profile.manual.intro`.

### 7. PR Delivery: one PR (Josh, 21 Dec 2026)

- **Decision:** ship `cv-score` as one PR from `feat/cv-score` into `main`, still behind `consumerAccountsEnabled` (off in production). It carries the five `docs/cv-score-decisions` doc commits, Sections 1–9 of `tasks.md`, and the archive of `cv-score` at the end.
- A two-PR split (engine/server, then UI) was considered and not chosen.

## Risks / Trade-offs

- **[Anthropic scoring-read consistency on non-deterministic reruns]** → Mitigated by caching skill mappings in `cv_skill_match_cache` (zero user text stored) so unchanged skills always map identically, storing `scoringRead` on the latest `cv_versions` doc so checklist completion, answer-in-place recounts, and `RULES_VERSION` bumps never re-call AI, and running deterministic rules in `shared/utils/cvScore.ts`.
- **[Large `uk_soc_skills` catalog read (412 docs ≈ 11 MB)]** → Mitigated by reading `uk_soc_skills` once per 6h server instance into a compact in-memory map containing only `{ soc, essentialIds, desirableIds, skillsById, weightMap }` (~2–3 MB), and throwing cleanly on Firestore failure so no false `"general rating"` is shown.
- **[Pre-3b Firestore documents missing `hasLink` or `score`]** → Mitigated by backward-compatible defaults (`hasLink: false`, `score: null`, `answers: empty`) in `cvRead.ts` stored-doc readers, `saved.ts`, and `versions.ts`.
- **[Mocked endpoints in Playwright e2e]** → `e2e/support/consumerCv.ts` and existing consumer specs must be updated for `aiConsent` on manual save and the new `score` fields/endpoints.

## Open Questions

None — all scoring rules, thresholds, cap behaviour, consent wording, older-version trimming, and UX states were decided with Josh on 20–21 Dec 2026 in `docs/user-login-feature/user-login-feature.md` and `docs/user-login-feature/private/mockups/cv-score.html`. Delivery is one PR (Josh, 21 Dec 2026). Josh reviews `[JOSH_WORDING: ...]` copy before enabling `consumerAccountsEnabled` in production.
