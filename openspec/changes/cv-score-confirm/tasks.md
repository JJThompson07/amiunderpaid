<!-- cspell:ignore testid testids -->

# Tasks: Confirm & Score In-Use CV on `/account/score` (`cv-score-confirm`)

> **New files & why each cannot extend an existing file:**
>
> - `app/composables/useCvReadConfirm.ts` & `app/composables/tests/useCvReadConfirm.spec.ts`: holds the shared role-title matching (`matchRoleTitle`, `matchProfileRoles`) and CV-read confirmation (`confirmAndSaveCvRead`) logic using `useJobDictionary()` and `useConfirmedCvProfile()`. Keeping it separate from `app/composables/useConfirmedCvProfile.ts` avoids pulling `useJobDictionary()` (`useRegion()` / `useRequestURL()` / `$algolia`) into `useConsumerAccount.ts` and dashboard/progress pages that only read/save versions, while keeping both `ConfirmProfileForm.vue` and `CvScoreStartCard.vue` on one unit-tested (`>= 80%` per-file coverage) implementation.
> - `app/components/Account/CvScoreStartCard.vue`: encapsulates the three `!view.latest` start states (`cv-score-ready`, `cv-score-read-first`, and `cv-score-empty` fallback) so `app/pages/account/score.vue` (already 538 lines) stays clean and single-purpose.
>
> **Reused existing code (no duplication):**
>
> - `app/helpers/confirmProfileForm.ts`: extended with `matchedRoleOption` and `profileFromCvRead` (alongside `withDisplayName`), replacing `fromRead` in `app/pages/account/profile.vue` and reused by `useCvReadConfirm.ts`.
> - `app/composables/useConfirmedCvProfile.ts`: `saveVersion` (already invokes synchronous `scoreAndCommit` in `server/utils/cv/versions.ts` and updates `versions`/`scoreMeta` state), `scoreMeta`, `errorMessage`.
> - `app/composables/useSavedCvs.ts`: `cvs`, `inUseCv`, `loadCvs` (deduplicated via `listsInFlight`).
> - `app/composables/useCvUpload.ts`, `app/components/Account/CvReadPanel.vue`, `app/components/Account/VerifyEmail.vue`, `app/components/Account/CvStartChoice.vue`, and `app/composables/useConsumerCredits.ts`: reused directly inside `CvScoreStartCard.vue` for unread in-use CVs and the no-in-use-CV fallback.

## 1. Shared Title Matching & CV-Read Confirmation (`app/helpers/` & `app/composables/`)

- [x] 1.1 Extend `app/helpers/confirmProfileForm.ts`:
  - Add `matchedRoleOption(result: JobDictionaryResult): RoleGroupOption | null` returning `{ id_code: result.id, group_name: result.group_name }` for `result.type === 'exact'`, `result.options[0]!` for `result.type === 'ambiguous'` when `result.options.length === 1`, and `null` otherwise.
  - Add `profileFromCvRead(read: CvReadData, displayName: string): ConfirmedCvProfile` calling `confirmedProfileFromCvRead(withDisplayName(read, displayName))`.
  - Add unit tests for `matchedRoleOption` (exact, single-option ambiguous, multi-option ambiguous, unmapped, error) and `profileFromCvRead` (including `[Candidate]` substitution and length clamping) in `app/helpers/tests/confirmProfileForm.spec.ts` (`>= 80%` per-file coverage).
- [x] 1.2 Create `app/composables/useCvReadConfirm.ts` and `app/composables/tests/useCvReadConfirm.spec.ts` (`>= 80%` statements, branches, functions, lines):
  - `matchRoleTitle(title: string, country?: JobCountry): Promise<RoleGroupOption | null>`: trims `title`, returns `null` under 2 characters, caches promises in a `Map<string, Promise<JobDictionaryResult>>` keyed by `${country ?? ''}:${trimmed.toLowerCase()}`, deletes the cache entry when `result.type === 'error'` or the promise rejects (so a subsequent lookup retries), and maps via `matchedRoleOption`.
  - `matchProfileRoles(profile: ConfirmedCvProfile, country?: JobCountry): Promise<ConfirmedCvProfile>`: resolves unmatched roles (`!role.socCode`) concurrently via `Promise.all` and `matchRoleTitle`, setting `socCode` and `matchedRole` when matched and leaving ambiguous/unmapped roles untouched (`null`).
  - `confirmAndSaveCvRead(cv: SavedCv, options: { displayName: string; jobCountry: JobCountry }): Promise<CvVersion | 'invalid-profile'>`: throws if `!cv.read`, builds `profileFromCvRead(cv.read.data, options.displayName)`, runs `matchProfileRoles(..., options.jobCountry)`, returns `'invalid-profile'` without calling the server when `normalizeConfirmedCvProfile(profile)` fails, and otherwise calls `useConfirmedCvProfile().saveVersion({ source: 'cv_read', sourceCvId: cv.id, profile })` (no `aiConsent`: a read CV already carries it).
  - Unit-test UK and US `jobCountry` forwarding, caching & error-retry eviction, parallel role matching (keeping already-matched SOCs, leaving ambiguous/unmapped roles null), missing-read guard, the `'invalid-profile'` return (no `saveVersion` call), that no `aiConsent` is sent, and `saveVersion` errors propagated cleanly.
- [x] 1.3 Refactor `app/pages/account/profile.vue` and `app/components/Account/ConfirmProfileForm.vue` to use the shared code:
  - Replace local `fromRead` in `app/pages/account/profile.vue` with `profileFromCvRead(cv.read!.data, profile.value?.displayName ?? '')`.
  - Replace local `matches` map, `resolveJobId` import, and `exact`/`ambiguous` branch inside `autoMatch(key)` in `app/components/Account/ConfirmProfileForm.vue` with `useCvReadConfirm().matchRoleTitle(title, props.jobCountry)`, preserving `pendingMatches`, `trackMatch`, and the post-`await` stale-role guard (`!now || now.socCode || now.title.trim() !== title`).

## 2. Score Page In-Use CV Card (`app/components/Account/CvScoreStartCard.vue` & `app/pages/account/score.vue`)

- [x] 2.1 Create `app/components/Account/CvScoreStartCard.vue`:
  - **When `inUseCv && inUseCv.read` (`data-testid="cv-score-ready"`):**
    - Display the `"Ready to score"` card naming `inUseCv.name`.
    - Primary `"Confirm and score"` button (`data-testid="cv-score-confirm-and-score"`): no consent checkbox, disabled only while `confirming`, shows spinner + busy label while running, resolves `jobCountry` from the account only (`profile.country === 'usa' ? 'USA' : 'UK'`, as `app/pages/account/profile.vue` does; never the host or page region, which only decide things for signed-out visitors), calls `confirmAndSaveCvRead`, and on `'invalid-profile'` or a server `invalid-cv-profile` saves nothing and shows `account.cv-score.ready.needs-check` in `data-testid="cv-score-ready-error"` next to `"Check it first"`. Other failures show `errorMessage(caught)` there + `useSystemToast().showToast` (refreshing `loadCvs(true)` on `cv-not-found`). It relies on `saveVersion` updating `useConfirmedCvProfile()` state so `score.vue` leaves `!view.latest` immediately.
    - Secondary `"Check it first"` `<NuxtLink>` (`data-testid="cv-score-check-first"`) targeting `{ path: '/account/profile', query: { cv: inUseCv.id } }`.
  - **When `inUseCv && !inUseCv.read` (`data-testid="cv-score-read-first"`):**
    - Display the `"Read your CV first"` card naming `inUseCv.name`, render `<AccountVerifyEmail @verified="verified = true" />` when `!emailVerified`, and embed `<AccountCvReadPanel>` with `return-to="/account/score"`, `free-read-used`, `email-verified`, `busy`, `failed`, `credits-balance`, `costs` (`depthCostsOf(toolCosts.cv_reread)`), `default-depth`, `initial-depth`, and `topped-up`.
    - Wire `@read` to `useCvUpload().readCv({ cvId: inUseCv.id, depth, ...(makeDefault ? { makeDefault } : {}) })`, updating `profile.freeCvReadUsedAt` on first free read and handling errors (`data-testid="cv-score-read-error"`, `readFailed = !isReadRefusal(reason)`, `free-read-already-used`) identically to `app/pages/account/cvs.vue`.
    - Render quiet secondary links (`/account/cv`, `/account/profile?mode=manual`, and `/account/cvs` when `cvs.length > 1`) beneath the read panel.
  - **When `!inUseCv` (`data-testid="cv-score-empty"`):**
    - Render today's empty heading, body, and `<AccountCvStartChoice class="mt-4" testid-prefix="cv-score-empty" />`.
- [x] 2.2 Update `app/pages/account/score.vue`:
  - On mount, run `loadVersions(true)` (sets `loadError` on failure as today) alongside `loadCvs().catch(() => [])` and `loadProfile().catch(() => null)` (tracking `startReady` once both settle). If either fails, show `AccountCvStartChoice`: the ready card needs the profile's display name and country.
  - Keep `<AmILoader />` visible while `versionsLoaded && !view.latest && !startReady` so `AccountCvStartChoice` does not flash; render `<AccountCvScoreStartCard>` once `versionsLoaded && !view.latest && startReady`.
  - Handle `loadCredits(true).catch(() => undefined)` when `!view.latest && inUseCv && !inUseCv.read`, and parse/strip `toppedUp` & `depth` return query params via `router.replace` (matching `app/pages/account/cvs.vue`'s `takeReturn`) for `/account/credits` top-up returns.

## 3. Clear Save-and-Score Action on `/account/profile` & Score-Led Link on `/account/cvs`

- [x] 3.1 Update `app/components/Account/ConfirmProfileForm.vue`:
  - Add a top save-and-score bar (`data-testid="cv-profile-top-save"`) below the section jump `<nav>` and above `editing-banner` / `<slot name="banner" />` with score-explicit prompt text (`account.cv-profile.save.top-prompt`) and button `data-testid="cv-profile-save-top"` calling `save()` with the same `saving` busy/disabled state and spinner as `cv-profile-save`.
  - Keep `data-testid="cv-profile-save"` and `data-testid="cv-profile-save-error"` unique on the bottom/sidebar Save card (`#cv-profile-save-card`), and show `saveError` on the top bar via `data-testid="cv-profile-save-top-error"` (scrolling `#cv-profile-save-card` into view if `askConsent && !aiConsent` fails on top save).
- [x] 3.2 Update `app/components/Account/SavedCvDetail.vue`:
  - Move the `v-if="cv.read"` confirm-profile callout (`data-testid="saved-cv-confirm-profile"`, linking to `{ path: '/account/profile', query: { cv: cv.id } }`) above `<pre data-testid="saved-cv-text">` and `<AccountCvReadResult>`, directly below the CV action buttons (`Use for my results` / `Rename` / `Delete`), inside a clear highlighted box with supporting copy (`account.cv.list.confirm-profile-note`).

## 4. Internationalisation & Multi-Country Parity (`i18n/locales/{en-GB,en-US}/account.json`)

- [x] 4.1 Add and update all user-facing strings in both `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json` in lockstep with `[JOSH_WORDING: ...]` placeholders (using `{'@'}` if any `@` appears):
  - `account.cv-score.ready.*` (`title`, `body`, `confirm`, `confirming`, `check-first`, `switch-cv`, `needs-check`).
  - `account.cv-score.read-first.*` (`title`, `body`, `upload-new`, `manual`, `switch-cv`).
  - `account.cv-profile.prefilled.intro`, `account.cv-profile.save.submit`, and `account.cv-profile.save.top-prompt` updated to state clearly that saving confirms the career profile and gets the CV score.
  - `account.cv.list.confirm-profile` and `account.cv.list.confirm-profile-note` updated to state clearly that confirming leads to the CV score.
- [x] 4.2 Verify US-account behavior behind `usAccountsEnabled`: confirm `CvScoreStartCard.vue` passes `'USA'` when `profile.country === 'usa'` (`en-US` on `www.amiunderpaid.com`), and run `pnpm lint:i18n` to verify `en-GB` and `en-US` key parity.

## 5. E2E Coverage & Full Verification (`e2e/` & Repo Gate)

- [ ] 5.1 Add mocked Playwright e2e tests (zero live AI calls; using `mockAll`, `signInTo`, `titleMatches`, `score: { consent: false }`, and `usAccountsEnabled` / `http://ami-us.localhost:3000`) at both desktop (`1280×900`) and phone (`390×844`) viewports:
  - In `e2e/cv-score.spec.ts`:
    - One read CV in use (`inUse: true`, `read !== null`, `score: { consent: false }`): no consent checkbox; one click on `"Confirm and score"` resolves mocked `/api/engine/match-title`, submits `POST /api/account/cv/versions` (`source: 'cv_read'`, `sourceCvId`, no `aiConsent`), and lands on the checklist / score results on `/account/score`.
    - A read whose profile is invalid (a role with a bad date), or a mocked `400 invalid-cv-profile`: nothing lands on the score, `cv-score-ready-error` asks the user to check their details, and `"Check it first"` is there.
    - `"Check it first"` navigates to `/account/profile?cv=<id>`, where clicking the top save (`cv-profile-save-top`) scores and navigates to `/account/score`.
    - An unread in-use CV (`inUse: true`, `read: null`) offers `AccountCvReadPanel`, runs `POST /api/account/cv/read`, and transitions straight to `"Ready to score"`.
    - Several saved CVs with none in use (`inUse: false`) keeps `AccountCvStartChoice` (`Score a saved CV` -> `/account/cvs`).
    - US account (`http://ami-us.localhost:3000`) with a read CV in use matches US role titles (`country=USA`) and scores in `en-US`.
  - In `e2e/cv-confirm-form.spec.ts` & `e2e/saved-cvs.spec.ts`:
    - Assert `cv-profile-save-top` sits above the sections and works alongside `cv-profile-save`, and save wording mentions scoring.
    - Assert `saved-cv-confirm-profile` on `/account/cvs` appears above `saved-cv-text` and `cv-read-result` (visible without scrolling past the read on desktop and phone) and mentions the CV score.
- [ ] 5.2 Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage >= 80%` per file, `pnpm test:e2e`, `pnpm test:rules`) and confirm 100% pass.
- [ ] 5.3 Run `agy-pr-review -p -b main`, fix every real critical issue and improvement as its own commit, re-run `pnpm test:verify`, and confirm `[APPROVE AND MERGE]`.
- [ ] 5.4 Archive `cv-score-confirm` (`pnpm dlx @fission-ai/openspec archive cv-score-confirm --yes`), diff `openspec/specs/` word-for-word against `main` (`git diff main --word-diff=plain -- openspec/specs`) to confirm zero unintended rule deletions, re-run `pnpm test:verify`, commit, push, and open the PR to `main`.
