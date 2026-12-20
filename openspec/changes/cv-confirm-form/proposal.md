<!-- cspell:ignore mockups testid testids -->

# Proposal

## Why

Phase 2 (`cv-upload`, `cv-ai-reading`, `saved-cvs`, `skills-data-import`) lets consumers upload a CV, anonymise and save up to 10 copies, and optionally run an AI read into `CvReadData` — but users cannot yet review and edit that extracted career data, build the same profile manually without an AI call, see their calculated experience band, or save numbered profile versions for Phase 3b's free CV score and Phases 4–8.

This change (`cv-confirm-form`, Phase 3a) delivers the confirmed career profile form, manual entry route, live & server-verified experience band, and numbered `cv_versions` persistence, using the approved UX in `docs/user-login-feature/private/mockups/cv-profile-confirm.html` (reviewed 2026-12-20).

## Open questions (decided by Josh, 2026-12-20)

**Decided:** Josh chose the recommended Option A on every question below (1, 2a, 2b, 3, 4, 6, 7), on 2026-12-20. Implement Option A throughout; the Option B lines are kept only as a record of what was considered. For question 4 this means confirmed `cv_versions` keep real employer names privately (server-only, editable or clearable per role), and the Save card lock line and privacy policy say exactly that, with no promise of stripping.

While the approved mock-up (`docs/user-login-feature/private/mockups/cv-profile-confirm.html`) settles the page layout and interaction model, the following product decisions are listed explicitly for confirmation with options and our recommendations (the draft `design.md` and `specs/` assume the recommended option except where noted as dependent):

1. **How a confirmed profile (`cv_versions`) relates to `saved_cvs`:**
   - **Option A (Recommended):** One confirmed profile chain (`cv_versions`) per account, pre-filled from a saved CV's AI read. Switching `inUse` on `/account/cvs` or reading a new CV **never** silently overwrites confirmed edits; `/account/profile` prompts `"Load from '<name>'"` vs `"Keep my edits"`.
   - **Option B:** One confirmed version chain per saved CV (plus a standalone chain for manual users), or auto-overwriting the confirmed profile whenever `inUse` changes.
2. **How each role gets a SOC code & which role is the "current line of work":**
   - **2a — Per-role SOC:**
     - **Option A (Recommended):** Auto-match each role title via `useJobDictionary().resolveJobId` on pre-fill/title blur, with an inline `"Matched role group"` picker (`suggestRoleGroups` + `searchJobGroups`) per role card; unmatched roles fall back to `MIN_TRANSFER` (`0.1`).
     - **Option B:** Require a confirmed SOC on every role before saving, or manual picker only with no auto-match.
   - **2b — "Current line of work":**
     - **Option A (Recommended):** Most recent dated role's `socCode` (per `docs/user-login-feature/user-login-feature.md`), falling back to `ConsumerAccountProfile.socCode` when no dated role has one.
     - **Option B:** Always `ConsumerAccountProfile.socCode`.
3. **Skills pills: ESCO suggestions from `uk_soc_skills` vs pure free text:**
   - **Option A (Recommended):** Free-text pill builder (`AmIInputPillBuilder`) with clickable ESCO skill suggestions fetched from `uk_soc_skills` via `GET /api/account/skills/suggest?soc=<code>`.
   - **Option B:** Pure free-text pill builder in 3a (no ESCO suggestions until 3b scoring).
4. **Whether confirmed `cv_versions` hold real employer names:**
   - **Option A (Recommended):** Keep real employer names inside private, server-only `consumer_accounts/{uid}/cv_versions` (editable or clearable by the user), matching `saved_cvs/{cvId}.read.data` which already stores restored employer names and discloses them in `privacy-policy.vue`.
   - **Option B:** Strip or omit employer names from `cv_versions` completely (meaning the confirmed timeline drops employer names even when the user chose `"Keep them"` on upload).
   - _Note:_ The Save card's lock-line copy (`[JOSH_WORDING: ...]`) and the Section 7 privacy policy update MUST NOT promise unbuilt stripping behaviour (e.g. `"Employer names are stripped before any consented shared data"`) and must reflect whichever option Josh confirms.
5. **Layout & mock-up status:**
   - **Approved:** `docs/user-login-feature/private/mockups/cv-profile-confirm.html` was reviewed and approved by Josh on 2026-12-20 (Read-first cards with `"Edit details"` toggle, active `"+ Add"` in Read mode, manual entry starting in Edit mode, per-role matched SOC picker, live Experience band sidebar, non-destructive CV switch banner, and version badge — updated in implementation to `"Version N · last 10 kept"` since version numbers keep rising while 10 are retained). Note: the mock-up's inline JS multiplied by raw overlap (`0.31`) instead of `getTransferFactorForSocs` (`0.50` at overlap ≥ `0.3`); implementation MUST use `getTransferFactorForSocs` / `transferFactor`.
6. **Where the confirm form lives & where manual entry starts:**
   - **Option A (Recommended):** Dedicated `/account/profile` page (`app/pages/account/profile.vue`), with `"Enter manually instead"` right beside the upload on `/account/cv` (`/account/profile?mode=manual`) and `"Confirm & edit your profile"` after an AI read on `/account/cv` and `/account/cvs`, plus a Career profile entry on `/account`.
   - **Option B:** Step 5 inside `/account/cv` (or both `/account/cv` and `/account/profile`).
7. **Optional `payDataConsent` tickbox on manual entry (`app/components/Account/ProfileForm.vue` already asks every user):**
   - **Option A (Recommended):** Drop the `payDataConsent` tickbox from `/account/profile` (and from `POST /api/account/cv/versions`), because `app/components/Account/ProfileForm.vue` (`mode="onboarding"`) already asks every user on `/account` and `/account/settings` lets them change it (the feature doc's `"appears on both routes"` predates `ProfileForm.vue`). Redirect incomplete onboarding profiles to `/account` if needed.
   - **Option B:** Keep the tickbox on `/account/profile?mode=manual` only when `payDataConsent === false && payDataConsentAt === null` (as shown in the mock-up).

## What Changes

- **Confirmed career profile schema, validation & pure experience band calculation (`shared/utils/cvConfirm.ts`, `shared/utils/experienceBand.ts`):**
  - Define `ConfirmedRole` (extending `CvReadRole` with `socCode: string | null` and server-verified `matchedRole: string | null`), `ConfirmedCvProfile` (preserving all `CvReadData` fields: `summary`, `roles` including `partTime`, `careerBreaks`, `skills`, `education` including `institution`/`endYear`/`status`, `certifications` with `status`, `projects` with `kind`, `languages` with `level`), `CvVersion`, and strict field/list/byte-size normalizers (`CV_VERSION_MAX_KEEP = 10`, `CV_VERSION_MAX_DOC_BYTES = 200 * 1024`).
  - Implement pure `calculateExperienceBand(input, now = new Date())`: `effectiveYears = currentLineYears + sum(otherYears × partTimeMultiplier × transferFactor)`, where `partTime` counts at `0.5`, overlapping months are counted once under the highest-contributing role (`"highest contribution wins per month"`), `"present"` resolves dynamically to today's date (`now`), missing/unmatched SOCs fall back to `MIN_TRANSFER` (`0.1`), `"current line of work"` is the most recent dated role's SOC (falling back to `ConsumerAccountProfile.socCode`), and bands are `Junior` (`< 3`), `Intermediate` (`3 to < 6`), `Senior` (`6 to < 10`), and `Veteran` (`10+`).
  - Preserve `"Keep empty roles"`: roles with a title and dates but empty `responsibilities` and `achievements` pass validation, count towards the timeline, and display a prompt on the form asking the user to add a line about the role.
- **Server-only `cv_versions` persistence, ESCO skill suggestions & transfer-factor lookup (`server/utils/cv/versions.ts`, `server/api/account/cv/versions/**`, `server/api/account/skills/suggest.get.ts`, `server/api/account/cv/transfer-factors.post.ts`):**
  - Store numbered versions in `consumer_accounts/{uid}/cv_versions/{version}` (one confirmed profile chain per account, keeping the last `10` versions; server-only via `firestore.rules` and deleted on account deletion via `db.recursiveDelete`).
  - `POST /api/account/cv/versions` validates every field server-side, verifies every non-null `role.socCode` against `uk_job_groups`, computes the authoritative `experience` band via `getTransferFactorForSocs` (`server/utils/skills.ts`), never trusts a client-submitted band or `matchedRole`, and saves/prunes versions atomically in a Firestore transaction.
  - `GET /api/account/cv/versions` returns the user's saved versions (newest first).
  - `GET /api/account/skills/suggest?soc=<code>` reads `uk_soc_skills` via `getUkSocSkills` so the skills pill builder can suggest official ESCO skills without exposing `uk_soc_skills` to the client.
  - `POST /api/account/cv/transfer-factors` returns `getTransferFactorForSocs` factors (`0.1`–`0.5`, reaching `0.5` at overlap ≥ `0.3`) for the client's live preview. Both `uk_soc_skills` endpoints handle missing docs and Firestore failures gracefully with `unavailable: true` and `0.1` fallback.
  - All new endpoints are wrapped in `defineConsumerHandler`, call `requireConsumerAccountsEnabled()` first, enforce `requireConsumer(event)` + per-IP/per-user rate limits, and return opaque errors (`CODE_STANDARDS.md` §9.3–§9.4).
- **Reusable `AmI*` components & Account confirm-profile UI (`app/pages/account/profile.vue`, `app/components/Account/ConfirmProfileForm.vue`, `app/components/Account/CareerRoleCard.vue`, `app/components/AmI/Input/PillBuilder.vue`, `app/components/AmI/Input/RepeatableList.vue`):**
  - Build `/account/profile` (UK-only `country: 'uk'`, `middleware: ['consumer-enabled', 'consumer']`, inside `AccountPageShell`) matching `docs/user-login-feature/private/mockups/cv-profile-confirm.html` (Read-first default with `"Edit details"` toggle, active `"+ Add"` controls in Read mode, `?mode=manual` starting in Edit mode with no AI step/consent, non-destructive CV switch prompt, per-role SOC matching, sticky live Experience band preview & Save card showing `"Version N · last 10 kept"`, `useSystemToast().showToast` on profile save and load-from-CV, and `[JOSH_WORDING: ...]` lock note dependent on the employer-names decision).
- **Entry points & existing CV flow updates (`app/pages/account/cv.vue`, `app/components/Account/CvUpload.vue`, `app/components/Account/CvReadPanel.vue`, `app/components/Account/CvReadResult.vue`, `app/components/Account/SavedCvDetail.vue`, `app/pages/account/index.vue`):**
  - Offer `"Enter manually instead"` right beside the CV upload on `/account/cv` (never hidden), link failed AI reads directly to manual entry, add `"Confirm & edit your profile"` after an AI read on `/account/cv` and `/account/cvs`, and add the Career profile / manual entry entry point on `/account`.
- **Privacy disclosures, i18n & tests:**
  - Update `app/pages/privacy-policy.vue`, `i18n/locales/en-GB/privacy-policy.json`, `i18n/locales/en-US/privacy-policy.json`, `privacy-disclosures` spec, and `account.delete.warning` in `i18n/locales/*/account.json` (`[JOSH_WORDING: ...]`) to match Josh's confirmed employer-names decision without promising unbuilt stripping behaviour.
  - Add unit tests (`shared/utils/tests/`, `server/utils/cv/tests/`, `server/api/account/**/tests/`, `app/composables/tests/`, `app/components/AmI/Input/tests/`), Firestore rules tests in `tests/firestore.spec.ts`, and mocked Playwright e2e tests covering both upload-prefilled and manual routes at desktop and mobile widths.

## Scope

- UK-only consumer career profile (`country: 'uk'`), gated behind `consumerAccountsEnabled`.
- `shared/utils/cvConfirm.ts`, `shared/utils/experienceBand.ts`.
- `server/utils/cv/versions.ts`, `server/utils/cv/errors.ts`, `server/utils/consumer/account.ts`.
- `server/api/account/cv/versions/index.get.ts`, `server/api/account/cv/versions/index.post.ts`, `server/api/account/skills/suggest.get.ts`, `server/api/account/cv/transfer-factors.post.ts`.
- `app/composables/useConfirmedCvProfile.ts`, `app/composables/useConsumerAccount.ts`.
- `app/components/AmI/Input/PillBuilder.vue`, `app/components/AmI/Input/RepeatableList.vue`, `app/components/Account/CareerRoleCard.vue`, `app/components/Account/ConfirmProfileForm.vue`, `app/pages/account/profile.vue`.
- Entry-point updates in `app/components/Account/CvUpload.vue`, `app/components/Account/CvReadPanel.vue`, `app/components/Account/CvReadResult.vue`, `app/components/Account/SavedCvDetail.vue`, `app/pages/account/index.vue`, `app/pages/privacy-policy.vue`.
- `i18n/locales/en-GB/{account,privacy-policy}.json` and `i18n/locales/en-US/{account,privacy-policy}.json`.
- Unit tests, Firestore rules tests, and mocked Playwright e2e tests.

## Non-goals (Out of scope)

- **CV score and its tips (3b):** No 0–100 CV score, section tips, or `"Here's how we see you"` summary + tool nudge (`3b`/`4a`).
- **Dashboard (4a/4b):** No full Phase 4 dashboard metrics, history list, timeline preview, salary update nudges, or matched jobs placeholder.
- **Credits and charging for re-reads (5a/5b):** Manual edits and version saves are free; the single free AI read rule (`freeCvReadUsedAt`) and Stripe credits belong to Phase 5.
- **Job match rater (8c), Define Your Path (6), Make Your Case (7):** Out of scope.
- **US consumer profiles:** `/account/**` and `uk_soc_skills` remain UK-only (`country: 'uk'`).

## Capabilities

### New Capabilities

- `cv-confirm-form`: Structured career profile review and editing (`/account/profile`), manual entry without AI, per-role UK SOC matching with live ESCO-backed experience band preview & server-authoritative calculation (`Junior`/`Intermediate`/`Senior`/`Veteran`), ESCO skill suggestions from `uk_soc_skills`, `"Keep empty roles"` handling, and server-validated numbered `cv_versions` persistence (last 10 versions).

### Modified Capabilities

- `cv-upload`: Add the prominent `"Enter manually instead"` entry right beside the CV upload on `/account/cv` (never hidden) and replace the `"soon"` manual-entry note on failed AI reads with a direct link to `/account/profile?mode=manual`.
- `cv-ai-reading`: Add `"Confirm & edit your profile"` actions after an AI read completes on `/account/cv` and on read CVs in `/account/cvs`, updating the interim `"soon"` check message.
- `consumer-profile`: Add the Career profile entry/summary card on `/account` (linking to `/account/profile` and `/account/profile?mode=manual`) and update UK GDPR account deletion wording to name confirmed career profile versions alongside saved CVs.
- `privacy-disclosures`: Disclose confirmed/manual career profile versions (`cv_versions`), matching Josh's confirmed employer-names decision without promising unbuilt stripping behaviour, under Section 7 while `consumerAccountsEnabled` is `true`.

## Impact

- **New runtime dependencies:** None.
- **New files:**
  - `shared/utils/cvConfirm.ts` & `shared/utils/tests/cvConfirm.spec.ts`
  - `shared/utils/experienceBand.ts` & `shared/utils/tests/experienceBand.spec.ts`
  - `server/utils/cv/versions.ts` & `server/utils/cv/tests/versions.spec.ts`
  - `server/api/account/cv/versions/index.get.ts`, `server/api/account/cv/versions/index.post.ts`, `server/api/account/cv/versions/tests/versions.spec.ts`
  - `server/api/account/skills/suggest.get.ts`, `server/api/account/skills/tests/suggest.spec.ts`
  - `server/api/account/cv/transfer-factors.post.ts`, `server/api/account/cv/tests/transferFactors.spec.ts`
  - `app/composables/useConfirmedCvProfile.ts` & `app/composables/tests/useConfirmedCvProfile.spec.ts`
  - `app/components/AmI/Input/PillBuilder.vue` & `app/components/AmI/Input/tests/PillBuilder.spec.ts`
  - `app/components/AmI/Input/RepeatableList.vue` (& unit test under `app/components/AmI/Input/tests/RepeatableList.spec.ts` if logic-bearing per `CODE_STANDARDS.md` §8)
  - `app/components/Account/CareerRoleCard.vue`, `app/components/Account/ConfirmProfileForm.vue`, `app/pages/account/profile.vue`
  - `e2e/cv-confirm-form.spec.ts`
- **Modified files:**
  - `shared/utils/cvUpload.ts`, `shared/utils/tests/cvUpload.spec.ts`
  - `server/utils/cv/errors.ts`, `server/utils/cv/tests/errors.spec.ts`
  - `server/utils/consumer/account.ts`, `server/utils/consumer/tests/account.spec.ts`
  - `app/helpers/cvErrorMessage.ts`, `app/composables/useConsumerAccount.ts`, `app/composables/tests/useConsumerAccount.spec.ts`
  - `app/components/Account/CvUpload.vue`, `app/components/Account/CvReadPanel.vue`, `app/components/Account/CvReadResult.vue`, `app/components/Account/SavedCvDetail.vue`, `app/pages/account/index.vue`, `app/pages/privacy-policy.vue`
  - `i18n/locales/en-GB/account.json`, `i18n/locales/en-US/account.json`, `i18n/locales/en-GB/privacy-policy.json`, `i18n/locales/en-US/privacy-policy.json`
  - `tests/firestore.spec.ts`
  - `e2e/consumer-auth.spec.ts`, `e2e/consumer-profile.spec.ts`, `e2e/cv-upload.spec.ts`, `e2e/support/consumerCv.ts`
- **Firestore rules / indexes:** No rule changes required (`firestore.rules` already denies all client reads/writes on `consumer_accounts/{uid}/{document=**}` and `uk_soc_skills/{id}`); expand `tests/firestore.spec.ts` assertions on `consumer_accounts/alice/cv_versions/1` for updates/deletes/collection queries.
