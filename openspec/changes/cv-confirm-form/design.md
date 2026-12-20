<!-- cspell:ignore mockups testid testids -->

# Technical Design

## Context

Today:

- `shared/utils/cvRead.ts` defines `CvReadData` (the AI read output), stored with restored real employer names inside `consumer_accounts/{uid}/saved_cvs/{cvId}.read.data` (`server/utils/cv/saved.ts`).
- `server/utils/skills.ts` exposes `getUkSocSkills(soc)` and `getTransferFactorForSocs(fromSoc, toSoc)`, built on `shared/utils/skills.ts` (`MIN_TRANSFER = 0.1`, `MAX_TRANSFER = 0.5`, `CLOSE_OVERLAP = 0.3`).
- `app/components/Account/ProfileForm.vue` already collects `payDataConsent` (`mode === 'onboarding'`) for every new user, and `/account/settings` allows toggling it at any time. `ProfileForm.vue` and `app/composables/useJobDictionary.ts` implement free-text job-title to UK SOC matching (`resolveJobId`, `suggestRoleGroups`, `searchJobGroups`) against `uk_job_groups` and `job_titles`.
- `openspec/specs/firestore-rules/spec.md` and `tests/firestore.spec.ts` already cover `consumer_accounts/{uid}/cv_versions` as server-only (`allow read, write: if false`), and `deleteConsumerAccount` in `server/utils/consumer/account.ts` uses `db.recursiveDelete(ref)`, though no code writes to `cv_versions` yet.
- `app/pages/account/cv.vue` ends after Step 4 (`saved` + optional AI read), with no manual entry route and no editable structured profile.

All consumer pages and API handlers remain UK-only (`country: 'uk'`) and strictly gated behind `consumerAccountsEnabled` (`AGENTS.md` §7).

## Goals / Non-Goals

**Goals:**

- Provide one unified structured career-profile form at `/account/profile` supporting both CV-read pre-fill and zero-AI manual entry (`?mode=manual`).
- Match the approved UX in `docs/user-login-feature/private/mockups/cv-profile-confirm.html` (Read-first default with `"Edit details"` toggle, active `"+ Add"` controls in Read mode, `?mode=manual` starting in Edit mode, per-role matched SOC picker, live Experience band preview, non-destructive CV switch banner, and `"Version N · last 10 kept"` on the Save card).
- Compute the Experience band deterministically in a shared pure utility (`shared/utils/experienceBand.ts`), using real `getTransferFactorForSocs` factors (`0.1`–`0.5`, reaching `0.5` at overlap ≥ `0.3`), dynamic `"present"` resolved from today's date, and authoritative server re-computation on save.
- Enforce strict server-side input validation, rate limiting, Firestore document size caps, and graceful handling of missing/failing `uk_soc_skills` reads.

**Non-Goals:**

- Implementing Phase 3b CV score, tips, `"Here's how we see you"`, or tool nudges.
- Implementing Phase 4 dashboard cards, Phase 5 credits/paid re-reads, trainee/apprentice band caps, or Phases 6–8 tools.

## Decisions

### 1. Relationship between `cv_versions` and `saved_cvs` (Proposal Open Question 1)

- **Recommended default:** Keep **one confirmed career profile version chain per account** in `consumer_accounts/{uid}/cv_versions/{version}` (`version: 1, 2, ...`, pruning oldest docs so at most `CV_VERSION_MAX_KEEP = 10` remain).
- **Pre-fill & `inUse` CV switches:**
  - When a user saves a CV and runs an AI read (or clicks `"Confirm & edit your profile"` on `/account/cv` or `/account/cvs?cv=<id>`), `/account/profile` opens pre-filled from that CV's `read.data` (or from `latestVersion` if they already have a confirmed profile, showing a non-destructive banner when `?cv=<id>` or the `inUse` CV has a newer/different `read` than `latestVersion.sourceCvId` / `latestVersion.createdAt`).
  - Switching `inUse` on `/account/cvs` **never** silently overwrites `cv_versions`: `/account/profile` offers `"Load from '<cv.name>'"` vs `"Keep my edits"`.
  - Manual-only users (`source: 'manual'`, `sourceCvId: null`) use the exact same `cv_versions` chain and are treated identically downstream.

### 2. Per-role SOC matching & "current line of work" (Proposal Open Question 2)

- **Per-role SOC (recommended default):** Extend `CvReadRole` into `ConfirmedRole` by adding `socCode: string | null` and `matchedRole: string | null`.
  - On `/account/profile`, when roles are pre-filled from a CV read without `socCode` (or on title blur when editing), `CareerRoleCard.vue` runs `useJobDictionary().resolveJobId(title)` (`country: 'uk'`): `'exact'` (or single `'ambiguous'`) sets `socCode` and `matchedRole`; multi-option `'ambiguous'` or `'unmapped'` leaves `socCode: null` and shows the `"Choose"` button / inline `"Matched role group"` list (reusing `suggestRoleGroups` and `searchJobGroups`).
  - Roles without a confirmed `socCode` remain saveable and count towards the timeline at `MIN_TRANSFER` (`0.1`).
- **"Current line of work" (recommended default):** `currentSoc` is the `socCode` of the **most recent dated role** that has a `socCode` (ordered by parsed `end` month descending, `'present'` treated as today's month). If no dated role has a `socCode`, `currentSoc` falls back to `ConsumerAccountProfile.socCode`.

### 3. Transfer Factor & Experience Band Calculation (`server/utils/skills.ts`, `shared/utils/skills.ts`, `shared/utils/experienceBand.ts`)

#### Exact behaviour of `getTransferFactorForSocs` (`server/utils/skills.ts` + `shared/utils/skills.ts`)

Verified from `server/utils/skills.ts` and `shared/utils/skills.ts`:

- `getUkSocSkills(soc)` reads `uk_soc_skills/uk-${soc}-esco-v1.2.1` (6h in-memory FIFO cache up to 500 entries). It returns `null` if `soc` fails `SOC_CODE_PATTERN` (`/^\d{4}$/`) or the document does not exist; a Firestore failure **throws** and is not cached.
- `getTransferFactorForSocs(fromSoc, toSoc)`:
  1. If `fromSoc === toSoc && SOC_CODE_PATTERN.test(fromSoc)` → returns `MAX_TRANSFER` (`0.5`). **Important:** `getTransferFactorForSocs` returns `0.5` for identical SOCs, NOT `1.0`. The Experience band calculator MUST assign `1.0` directly to any role matching `currentSoc` and ONLY call `getTransferFactorForSocs(roleSoc, currentSoc)` for **other** SOC codes!
  2. Otherwise fetches `[from, to] = await Promise.all([getUkSocSkills(fromSoc), getUkSocSkills(toSoc)])`. If `!from?.skills.length || !to?.skills.length` → returns `MIN_TRANSFER` (`0.1`).
  3. Otherwise calls `transferFactorBetween(from.skills, to.skills)`:
     - `overlap(a, b)` computes weighted Jaccard over ESCO skill weights (`sum(min(wA, wB)) / sum(max(wA, wB))`).
     - `transferFactor(score)` maps `score` linearly from `MIN_TRANSFER` (`0.1`) at `0` up to `MAX_TRANSFER` (`0.5`) at `CLOSE_OVERLAP` (`0.3`), capped at `0.5` for any overlap `>= 0.3`, rounded to 2 decimal places (`Math.round((0.1 + 0.4 * Math.min(Math.max(score, 0) / 0.3, 1)) * 100) / 100`).
- **Mock-up bug note:** `docs/user-login-feature/private/mockups/cv-profile-confirm.html` multiplied a role's years by raw overlap (`0.31`) instead of `transferFactor` (`0.50` when overlap ≥ `0.3`). The real implementation MUST use `getTransferFactorForSocs` / `transferFactor`, never raw overlap!

#### Pure `calculateExperienceBand(input, now = new Date())` (`shared/utils/experienceBand.ts`)

- **Dynamic `"present"` and clock pinning:**
  - `'present'` (case-insensitive) on `end` MUST resolve to **today's date** (`now.getUTCFullYear() * 12 + now.getUTCMonth()`, zero-indexed month), NEVER a fixed constant month.
  - `YYYY-MM` parses to that exact month (`01`–`12`). `YYYY` on `start` maps to January (`0`), and `YYYY` on `end` maps to December (`11`), capped at `now`'s month when `year === now.getUTCFullYear()` so future months in the current year are never counted.
  - Unit tests MUST pin the clock explicitly (via `now` parameter and/or `vi.useFakeTimers()`) across different dates to prove `"present"` advances with today's date.
  - Missing `start`/`end`, `start > end`, or unparseable dates count `0` months and set `missingDates: true` on that role's breakdown so the user can fix it on the form.
- **Weights & "highest contribution wins per month" overlap rule:**
  - `partTimeMultiplier = role.partTime ? 0.5 : 1`
  - `fieldMultiplier`:
    - `1.0` when `role.socCode !== null && currentSoc !== null && role.socCode === currentSoc`
    - else `clamp(transferFactors[role.socCode] ?? MIN_TRANSFER, MIN_TRANSFER, MAX_TRANSFER)` (`0.1` when `role.socCode` is `null` or missing from `transferFactors`)
  - `monthlyWeight = partTimeMultiplier * fieldMultiplier`
  - **Overlap deduplication (highest contribution wins per month):** For every calendar month `[startMonth..endMonth]` covered by one or more dated roles, count that month **once** under the covering role with the highest `monthlyWeight` (tie-breaking on current-field match first, then lowest role index). Track `overlapMonths` (count of months covered by `> 1` role).
- **Thresholds:**
  - `rawEffectiveYears = totalWeightedMonths / 12`, `effectiveYears = Math.round(rawEffectiveYears * 10) / 10`.
  - Band from unrounded `rawEffectiveYears`: `< 3` → `'junior'`, `3 to < 6` → `'intermediate'`, `6 to < 10` → `'senior'`, `>= 10` → `'veteran'` (no trainee title cap in 3a).
- **Worked example (mock-up roles pinned to `now = 2026-12-20`):**
  - Senior Platform Engineer (`2134`, `2022-06` to `present` = `2026-12`): `55` inclusive months × `1.0` = `55.0` weighted months.
  - Systems Administrator (`3131`, `2019-01` to `2022-05`, overlap `0.31 ≥ 0.3` → `getTransferFactorForSocs('3131', '2134') = 0.5`): `41` months × `0.5` = `20.5` weighted months.
  - Shift Supervisor (`1223`, `2015-09` to `2018-12`, `partTime: true`, unrelated → `0.1`): `40` months × `0.5` (part-time) × `0.1` = `2.0` weighted months.
  - Total = `77.5` weighted months = `6.458...` → `6.5` effective years → **Senior**.

#### Live client preview vs authoritative server calculation

- **Client preview only:** `ConfirmProfileForm.vue` computes the live Experience band preview in the browser using `calculateExperienceBand`, fetching transfer factors for the user's SOC pairs from `POST /api/account/cv/transfer-factors` (which wraps `getTransferFactorForSocs` on the server, deduplicates SOC pairs, and returns `{ factors, unavailable? }`).
- **Server-authoritative save & small Firestore transaction (`server/utils/cv/versions.ts`):** `POST /api/account/cv/versions` NEVER trusts any client-supplied `experience` band, `effectiveYears`, or `matchedRole`.
  - **Pre-transaction (outside `db.runTransaction`):**
    1. Check `consumer_accounts/{uid}` exists (`404`) and read `profile.socCode` as `fallbackSocCode`.
    2. If `sourceCvId` is supplied, verify `saved_cvs/{sourceCvId}` exists under `uid` (`404 cv-not-found`) and read `sourceCvName`.
    3. Validate unique non-null `role.socCode` values by reusing the existing `uk_job_groups` lookup in `server/utils/consumer/account.ts` (`UK_JOB_GROUPS_COLLECTION` / an extracted `resolveUkJobGroup` helper shared with `resolveProfileUpdate`, never a second `uk_job_groups` reader), rejecting invalid/missing codes with `400 invalid-soc-code` and deriving `matchedRole` from `group_name`.
    4. Compute `getTransferFactorForSocs` for non-current SOCs (with `try/catch` → `0.1` + `skillsFallback: true`), compute `calculateExperienceBand(...)`, and check `CV_VERSION_MAX_DOC_BYTES`.
  - **Inside `db.runTransaction` only:** read existing `cv_versions` docs (`<= 10`), compute `nextVersion`, write `cv_versions/{nextVersion}`, and delete any oldest docs past the last `10`. Keeping `uk_job_groups`, `saved_cvs`, and `uk_soc_skills` reads outside avoids slowing or repeating external reads if Firestore retries the transaction.

### 4. Career breaks overlapping role dates (`shared/utils/cvConfirm.ts`)

- **Decision:** Career breaks (`careerBreaks: { start, end }[]`) are **allowed** to fall inside a role's date range (validated for valid date syntax and `start <= end`, not rejected for overlapping a role).
- **Rationale:** Real CVs (and the mock-up's sample: `2018-06`–`2018-08` break during `2015-09`–`2018-12` employment) often represent parental leave, illness, or a sabbatical taken during a continuous employment span without leaving the employer, or an AI extraction over multi-year spans. Career breaks are stored to help explain timeline gaps in 3b's CV score and are not subtracted from role months; rejecting them with HTTP 400 would block valid CVs. Optionally show a non-blocking inline note on the break row if it overlaps a role, inviting the user to split the role if they actually left and rejoined.

### 5. Skills pill builder & ESCO suggestions from `uk_soc_skills` (Proposal Open Question 3)

- **Recommended default:** Free-text pill builder (`AmIInputPillBuilder.vue`), enhanced with clickable ESCO skill suggestions fetched from `GET /api/account/skills/suggest?soc=<socCode>` (`server/api/account/skills/suggest.get.ts` calling `getUkSocSkills(soc)`).
- **Resilience:** `uk_soc_skills` remains strictly server-only (`firestore.rules`). If `getUkSocSkills` returns `null` (missing doc) or throws (Firestore error), the endpoint catches the error, logs with `redactCredentials`, and returns `{ soc, skills: [], unavailable: true }` (HTTP 200) so the form never breaks; the client shows a notice while still allowing free-text skills.
- Similarly, `POST /api/account/cv/transfer-factors` and `POST /api/account/cv/versions` wrap `getTransferFactorForSocs` in `try/catch`: on Firestore error they fall back to `MIN_TRANSFER` (`0.1`) and flag `unavailable: true` / `skillsFallback: true` so the user sees an honest notice rather than losing edits.

### 6. Employer names, Save lock line & Privacy policy (Proposal Open Question 4)

- **Decided (Josh, 2026-12-20): Option A.** Keep real employer names privately in `cv_versions`, editable or clearable per role. Originally open: whether `cv_versions` stores real employer names (`Option A`, recommended — matching `saved_cvs/{cvId}.read.data` and the Phase 3 form's `Employer` field) or omits/strips them (`Option B`).
- **No unbuilt promises:** Do **not** copy the mock-up's `"Employer names are stripped before any consented shared data"` line — that behaviour does not exist yet. Use a `[JOSH_WORDING: ...]` placeholder on the Save card's lock line (e.g. `"[JOSH_WORDING: Saved privately in your account (pending employer-names decision). Delete your account to remove all versions.]"`), and update `app/pages/privacy-policy.vue`, `i18n/locales/*/privacy-policy.json`, and `privacy-disclosures` spec to match whichever option Josh confirms, stating only behaviour that actually exists.

### 7. Optional `payDataConsent` tickbox on manual entry (Proposal Open Question 7)

- **Decided (Josh, 2026-12-20): Option A.** **Drop** the optional `payDataConsent` tickbox from `/account/profile` (and from `POST /api/account/cv/versions`). `app/components/Account/ProfileForm.vue` (`mode="onboarding"`) already asks every user for `payDataConsent` during account onboarding on `/account`, and `/account/settings` lets them change it at any time; the feature doc's `"appears on both routes"` line predates `ProfileForm.vue`. Redirect `/account/profile` back to `/account` if `displayName === null` or `!isConsumerProfileComplete(profile)` so every visitor reaching `/account/profile` has already answered onboarding. (Keep the alternative — showing it on `?mode=manual` when unset — listed under Open questions for Josh to confirm.)

### 8. Layout, Read-first / Edit-toggle, `AmI*` components, Toasts & Routes

- **Approved Mock-up:** `docs/user-login-feature/private/mockups/cv-profile-confirm.html` (`max-w-6xl` in `AccountPageShell`, 2/3 form + 1/3 sticky Experience band & Save sidebar on `min-[900px]:`, Read-first default for pre-filled/saved with `"Edit details"` toggle and active `"+ Add"` in Read mode, Edit-first for `?mode=manual`, `grid-rows-[0fr]` / `grid-rows-[1fr]` expand/collapse on role cards, `lucide-vue-next` icons, Tailwind only). On the Save card, show the rising version number alongside `"last 10 kept"` (`[JOSH_WORDING: Version {version} · last {max} kept]`) rather than `"Version N of 10"`, because version numbers keep rising after the 10th save (`11..2`).
- **Reusable `AmI*` components (`CODE_STANDARDS.md` §4 & §8):**
  - `app/components/AmI/Input/PillBuilder.vue` + `app/components/AmI/Input/tests/PillBuilder.spec.ts` (deduplication, cap, read/add-in-read/edit modes, optional secondary level/status input, clickable suggestion chips).
  - `app/components/AmI/Input/RepeatableList.vue` (+ `app/components/AmI/Input/tests/RepeatableList.spec.ts` if logic-bearing) for generic add-multiple sections (`Responsibilities`, `Achievements`, `Education`, `Projects`, `Career breaks`).
- **System toast feedback (`useSystemToast`):** On `/account/profile` (`ConfirmProfileForm.vue`), call `useSystemToast().showToast(..., 'success' | 'error')` when saving a confirmed profile version or loading from a switched CV (matching `ProfileForm.vue` and `settings.vue`). Leave existing `CvUpload.vue` and `app/pages/account/cvs.vue` inline notices unchanged so existing CV flows and tests are not altered.
- **Route & Entry points:** Dedicated `/account/profile` (`app/pages/account/profile.vue`, `country: 'uk'`, `middleware: ['consumer-enabled', 'consumer']`), linked from:
  - `/account/cv`: `"Enter manually instead"` (`/account/profile?mode=manual`) right beside the upload (and at 10-CV limit); `"Confirm & edit your profile"` (`/account/profile?cv=<id>`) after AI read; failed-read manual note (`cv-read-manual-note`) linking directly to `/account/profile?mode=manual`.
  - `/account/cvs`: `"Confirm & edit profile from this CV"` on any saved CV with `read !== null`.
  - `/account`: Career profile summary/entry card (`data-testid="career-profile-card"`, placed outside `what-next` so `what-next` keeps `"Check your pay"` only), loaded independently so a fetch error never hides profile or CVs.

## Risks / Trade-offs

- **[Automated role-title matching on pre-fill]** → Deduplicate `resolveJobId` calls by normalised role title, fail gracefully (`socCode: null` with `"Choose"`), and cache results in memory.
- **[`uk_soc_skills` availability]** → Deduplicate unique `(roleSoc, currentSoc)` pairs before `getTransferFactorForSocs`, wrap in `try/catch`, fall back to `MIN_TRANSFER` (`0.1`), and surface `unavailable` / `skillsFallback` notices.
- **[Mocked endpoints in existing e2e specs]** → `e2e/consumer-auth.spec.ts`, `e2e/consumer-profile.spec.ts`, and `e2e/support/consumerCv.ts` return 404 on unmocked `/api/account/*` paths; all three are updated in `tasks.md` to mock `GET /api/account/cv/versions`.
