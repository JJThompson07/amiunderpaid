<!-- cspell:ignore testid testids -->

# Proposal: Confirm & Score In-Use CV on `/account/score` (`cv-score-confirm`)

## Why

From Josh's walkthrough (2 Jan 2027), a signed-in user who has already uploaded and AI-read a CV cannot see how to get their CV score:

1. On `/account/score` (`app/pages/account/score.vue`), when there is no confirmed career profile version yet (`!view.latest`), the page renders `AccountCvStartChoice` (`app/components/Account/CvStartChoice.vue`). Its `"Score a saved CV"` link (`savedCvScoreLink` in `app/helpers/cvScoreView.ts`) sends the user to `/account/cvs` (when several CVs exist) or `/account/profile?cv=<id>` (when one read CV exists).
2. On `/account/profile` (`app/pages/account/profile.vue`), `AccountConfirmProfileForm` (`app/components/Account/ConfirmProfileForm.vue`) pre-fills from the AI read, but nothing is scored until the user presses the save button at the bottom of the sidebar (`cv-profile-save`), which stacks beneath seven long profile sections and the experience-band card on phones and whose label (`"Confirm and save profile"`) does not say that saving scores the CV.
3. On `/account/cvs` (`app/components/Account/SavedCvDetail.vue`), the `"Confirm & edit profile from this CV"` link (`saved-cv-confirm-profile`) sits below both the anonymised CV text (`saved-cv-text`) and the full `AccountCvReadResult`, and does not say it leads to the CV score. Users assume the AI read was the end.

## What Changes

1. **In-use CV start card on `/account/score` (`app/pages/account/score.vue` + `app/components/Account/CvScoreStartCard.vue`):**
   - When `!view.latest` and `useSavedCvs().inUseCv` exists:
     - **In-use CV already has an AI read (`inUseCv.read !== null`):** show a `"Ready to score"` card naming `inUseCv.name` with two choices:
       1. **Confirm and score:** one click, no consent checkbox: an uploaded CV's AI read already carried the AI consent (`saveCvVersion` asks for `aiConsent` only on `source: 'manual'`, and `/account/profile?cv=<id>` doesn't ask either). Convert the read via `confirmedProfileFromCvRead` (substituting `profile.displayName` for `[Candidate]`), match each role's job title to a SOC group against the account's own country (`profile.country === 'usa' ? 'USA' : 'UK'`, the rule `app/pages/account/profile.vue` already uses), and save via `useConfirmedCvProfile().saveVersion` (`source: 'cv_read'`, `sourceCvId: inUseCv.id`). If the read doesn't make a valid profile (`normalizeConfirmedCvProfile` fails on the client, or the server answers `invalid-cv-profile`), nothing is saved: the card says some details need checking and points to **Check it first**. Because `POST /api/account/cv/versions` (`saveCvVersion` in `server/utils/cv/versions.ts`) already runs `scoreAndCommit` on save and updates `useConfirmedCvProfile()` state, `/account/score` transitions immediately to the skills checklist, score results, or cap/outage banner with zero extra navigation or score calls.
       2. **Check it first:** link to `/account/profile?cv=${inUseCv.id}` so the user can review and edit the pre-filled profile before confirming and scoring.
     - **In-use CV has not been read yet (`inUseCv.read === null`):** show a card naming `inUseCv.name` that offers the existing AI read flow directly via `AccountCvReadPanel.vue` + `useCvUpload().readCv` (handling email verification, free first read vs paid credit prices, default depth, `Top up` return to `/account/score`, and errors/retry). Once the read succeeds, `applyReadResult` updates `inUseCv.read` in `useSavedCvs()`, transitioning the card directly to `"Ready to score"`.
   - When `!inUseCv` (zero saved CVs, or saved CVs with none marked `inUse`), keep today's `AccountCvStartChoice` (`cv-score-empty`).
   - Wait for `loadCvs()` to settle before choosing the `!view.latest` card so `AccountCvStartChoice` does not flash; if `loadCvs()` or `loadProfile()` fails, degrade safely to `AccountCvStartChoice` (without the profile there is no display name or account country to confirm with).
2. **Shared title matching and read-to-version confirmation (`app/helpers/confirmProfileForm.ts` + `app/composables/useCvReadConfirm.ts`):**
   - Extract `matchedRoleOption` and `profileFromCvRead` into `app/helpers/confirmProfileForm.ts` (replacing `fromRead` in `app/pages/account/profile.vue`).
   - Create `app/composables/useCvReadConfirm.ts` (`matchRoleTitle`, `matchProfileRoles`, `confirmAndSaveCvRead`) wrapping `useJobDictionary().resolveJobId` (with per-title/country promise caching and error-cache eviction so failed lookups retry) and `useConfirmedCvProfile().saveVersion`.
   - Refactor `Account/ConfirmProfileForm.vue` to call `useCvReadConfirm().matchRoleTitle` instead of keeping its own `matches` map and `exact`/`ambiguous` logic — zero duplicate title-matching code.
3. **Clear save-and-score action on `/account/profile` (`app/components/Account/ConfirmProfileForm.vue`):**
   - Add a clear top save-and-score bar (`cv-profile-top-save` / `cv-profile-save-top`) above the form sections alongside the bottom/sidebar save card (`cv-profile-save`), and update the prefilled intro and save button wording (`[JOSH_WORDING: ...]`) so saving is unmistakably the step that scores the CV on both desktop and phone.
4. **Visible score-led link on `/account/cvs` (`app/components/Account/SavedCvDetail.vue`):**
   - Move `saved-cv-confirm-profile` above `saved-cv-text` and `AccountCvReadResult` (directly beneath the CV actions bar) and update its wording (`[JOSH_WORDING: ...]`) to state that confirming leads to the CV score.
5. **US accounts (`usAccountsEnabled`), i18n, and mocked tests:**
   - Identical flow for US accounts when `consumerAccountsEnabled` and `usAccountsEnabled` are both `true`: a signed-in page takes its country from the account (`profile.country`), never from the host or page region, which only decide things for signed-out visitors. `jobCountry` resolves `'USA'` from `profile.country === 'usa'` so `matchRoleTitle` resolves against `usa_job_groups` and `saveVersion` scores against `usa_soc_skills` (`soc_list` or `general`). When `usAccountsEnabled` is `false`, `shared/utils/hostRouting.ts` redirects `.com/account/*` to `.co.uk`.
   - All new/changed copy in `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json` marked `[JOSH_WORDING: ...]`.
   - Unit tests for `confirmProfileForm.ts` and `useCvReadConfirm.ts` (`>= 80%` per-file coverage) and mocked Playwright e2e coverage across desktop (`1280×900`) and phone (`390×844`) — zero live AI calls.

## Scope

- Score-page start states (`app/pages/account/score.vue`, new `app/components/Account/CvScoreStartCard.vue`).
- Shared role-title matching and CV-read confirmation (`app/helpers/confirmProfileForm.ts`, new `app/composables/useCvReadConfirm.ts`, `app/pages/account/profile.vue`, `app/components/Account/ConfirmProfileForm.vue`).
- Top save bar and score-explicit wording on `app/components/Account/ConfirmProfileForm.vue`.
- Repositioned and reworded `"confirm profile"` link on `app/components/Account/SavedCvDetail.vue`.
- Synchronised `en-GB` and `en-US` i18n strings, unit tests, and mocked e2e tests (`e2e/cv-score.spec.ts`, `e2e/cv-confirm-form.spec.ts`, `e2e/saved-cvs.spec.ts`).

## Non-Goals

- Changing `/account` dashboard `AccountCvStartChoice` or `savedCvScoreLink` behaviour (`Banner.vue`, `ScoreCard.vue`).
- Changing server-side scoring, consent rules on `POST /api/account/cv/versions` (`saveCvVersion` already accepts `aiConsent` on `cv_read` and scores synchronously on save), Firestore schema, or pricing/credit rules.
- Wording pass (all new copy keeps `[JOSH_WORDING: ...]` placeholders until approved).
- Any live/emulator AI execution in automated tests (e2e mocks every endpoint; emulator smoke testing of real AI scoring is Josh's call).

## Capabilities

### Modified Capabilities

- `cv-score`: Correct the stale "UK profiles only" gating requirement (`/account/score` has carried no `country` page meta since the US accounts work, and scoring already runs against `usa_soc_skills` for US accounts), and add the score-page start states (`Ready to score` for a read in-use CV with `Confirm and score` and `Check it first`, `Read your CV first` for an unread in-use CV using `AccountCvReadPanel`, and today's `AccountCvStartChoice` fallback when no CV is in use, across UK and US accounts).
- `cv-confirm-form`: Add the clear top save-and-score bar and score-explicit save wording on `/account/profile`, backed by shared role-title matching and read-to-version confirmation.
- `cv-ai-reading`: Reposition `saved-cv-confirm-profile` in `SavedCvDetail.vue` so it is visible without scrolling past the anonymised text or full read, and update its copy to state that confirming leads to the CV score.

## Impact

- **New files:**
  - `app/composables/useCvReadConfirm.ts` & `app/composables/tests/useCvReadConfirm.spec.ts`
  - `app/components/Account/CvScoreStartCard.vue`
- **Modified files:**
  - `app/helpers/confirmProfileForm.ts` & `app/helpers/tests/confirmProfileForm.spec.ts`
  - `app/pages/account/score.vue`
  - `app/pages/account/profile.vue`
  - `app/components/Account/ConfirmProfileForm.vue`
  - `app/components/Account/SavedCvDetail.vue`
  - `i18n/locales/en-GB/account.json` & `i18n/locales/en-US/account.json`
  - `e2e/cv-score.spec.ts`, `e2e/cv-confirm-form.spec.ts`, `e2e/saved-cvs.spec.ts`
- **APIs / Firestore / Rules / Costs:** Zero new endpoints, zero Firestore schema or rules changes, zero changes to server pricing or AI prompts.
