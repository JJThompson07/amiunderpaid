<!-- cspell:ignore testid testids -->

# Design: Confirm & Score In-Use CV on `/account/score` (`cv-score-confirm`)

## Context (Verified Against Current Codebase)

1. **`useConfirmedCvProfile().saveVersion` (`app/composables/useConfirmedCvProfile.ts`):**
   - Sends `POST /api/account/cv/versions` (`server/api/account/cv/versions/index.post.ts` -> `saveCvVersion` in `server/utils/cv/versions.ts`).
   - `saveCvVersion` runs `scoreAndCommit` synchronously inside the same request (under `acquireCvScoreLock`) before returning `201 { version, versions, ...meta }`.
   - `storeChange` in `useConfirmedCvProfile.ts` updates `useState('consumer-cv-versions')` immediately with the newly saved and scored `CvVersion` (or `cap_reached` / `ai_unavailable` status) and `CvScoreMeta`, and clears `useOtherRoles()`.
   - When `app/pages/account/profile.vue` (`onSaved`) navigates to `/account/score`, `score.vue`'s `onMounted` calls `loadVersions(true)`. Because the version was already scored during `saveCvVersion`, `GET /api/account/cv/versions` returns `autoScoreDue: false` and `score.vue` renders `AccountCvScoreChecklist` (when `view.showChecklist`) or the results/banner directly — `/account/score` does **not** trigger scoring on arrival unless an earlier save left `autoScoreDue: true`.
   - Consequently, saving directly from `/account/score` via `saveVersion(...)` updates `view.latest` and `view.score` in place without needing a follow-up `POST .../score` call or route navigation.

2. **Server & client consent rules (`server/utils/cv/versions.ts` & `app/components/Account/ConfirmProfileForm.vue`):**
   - `parseCvVersionSaveRequest` (`shared/utils/cvConfirm.ts`) accepts optional `aiConsent?: boolean` for both `source: 'manual'` and `source: 'cv_read'`.
   - `saveCvVersion` (`server/utils/cv/versions.ts`) checks `!accountState.aiProfileConsentAt && request.source === 'manual' && request.aiConsent !== true` -> `400 ai-consent-required`, and inside the Firestore transaction sets `aiProfileConsentAt: at.toISOString()` on `consumer_accounts/{uid}` whenever `!state.aiProfileConsentAt` (whether `source` is `'manual'` or `'cv_read'`).
   - `POST /api/account/cv/read` (`server/api/account/cv/read.post.ts`) only sets `freeCvReadUsedAt` / `freeCvReadDepth`; it does **not** set `aiProfileConsentAt`. Thus, a user who has only uploaded and read a CV still has `scoreMeta.aiConsentGiven === false` (`aiProfileConsentAt === null`).
   - The server's own comment on that check: "an uploaded CV's read already had the AI consent; a manual profile asks for it once". `ConfirmProfileForm.vue` follows it: `askConsent` is `props.needsConsent && (props.source === 'manual' || consentRefused.value)`, so `/account/profile?cv=<id>` never shows the checkbox for a read CV. The `"Ready to score"` card follows the same rule and shows **no** consent checkbox: `"Confirm and score"` is one click. It sends no `aiConsent`; if the server ever answers `ai-consent-required` (it can't for `cv_read` today), the card shows the error and points to `"Check it first"`, whose form already handles that case via `consentRefused`.

3. **Existing read flow (`app/components/Account/CvReadPanel.vue`, `app/composables/useCvUpload.ts`, `app/pages/account/cvs.vue`):**
   - `AccountCvReadPanel.vue` handles unverified email notices (`!emailVerified`), free-first-read vs live `cv_reread` credit prices (`depthCostsOf(toolCosts.value.cv_reread)`), `defaultDepth`, `Top up` return links (`returnTo="/account/score"` -> `safeConsumerReturnPath` in `shared/utils/credits.ts` allows `/account/score?depth=...`), and failed-read retry.
   - `useCvUpload().readCv` updates `useSavedCvs()` immediately via `applyReadResult(read)`, flipping `inUseCv.read` from `null` to `{ data, depth, readAt }`.

4. **Title matching (`app/components/Account/ConfirmProfileForm.vue`, `app/composables/useJobDictionary.ts`):**
   - `ConfirmProfileForm.vue` currently owns a local `matches = new Map()` cache, `autoMatch(key)`, `trackMatch(key)`, and `pendingMatches`. For each role without a `socCode` whose trimmed title is at least 2 characters, it calls `resolveJobId(title, props.jobCountry)`, deletes cached errors so a later blur retries, and fills `socCode` / `matchedRole` when `result.type === 'exact'` or (`result.type === 'ambiguous' && result.options.length === 1`).
   - `app/pages/account/profile.vue` also has a local `fromRead(cv)` calling `confirmedProfileFromCvRead(withDisplayName(cv.read!.data, profile.value?.displayName ?? ''))`.

5. **US accounts (`shared/utils/hostRouting.ts`, `shared/utils/usAccounts.ts`):**
   - `/account/score`, `/account/profile`, `/account/cvs`, and `/account/cv` carry `middleware: ['consumer-enabled', 'consumer']` with no hardcoded `country: 'uk'`.
   - When `consumerAccountsEnabled` and `usAccountsEnabled` are both `true`, `www.amiunderpaid.com` serves these pages in `en-US`, `profile.country === 'usa'` sets `jobCountry = 'USA'`, `resolveJobId(title, 'USA')` queries `usa_job_groups`, and `saveCvVersion` validates against `usa_job_groups` and scores against `usa_soc_skills`.
   - When `usAccountsEnabled` is `false`, `shared/utils/hostRouting.ts` redirects `www.amiunderpaid.com/account/*` to `www.amiunderpaid.co.uk`.

## Decisions

### 1. Shared Title Matching & Read-to-Version Confirmation (`app/helpers/confirmProfileForm.ts` + `app/composables/useCvReadConfirm.ts`)

- **Pure helpers in `app/helpers/confirmProfileForm.ts`:**
  - `matchedRoleOption(result: JobDictionaryResult): RoleGroupOption | null`: single place interpreting `JobDictionaryResult` (`exact` -> `{ id_code: result.id, group_name: result.group_name }`, single-option `ambiguous` -> `result.options[0]`, else `null`).
  - `profileFromCvRead(read: CvReadData, displayName: string): ConfirmedCvProfile`: `confirmedProfileFromCvRead(withDisplayName(read, displayName))`. Replaces `fromRead` in `app/pages/account/profile.vue` and is used by `useCvReadConfirm.ts`.
- **Shared composable `app/composables/useCvReadConfirm.ts`:**
  - Why a separate composable rather than adding to `useConfirmedCvProfile.ts`: `useConfirmedCvProfile()` is called on `useConsumerAccount.ts` and dashboard/progress pages that do not invoke `useJobDictionary()` (`useRegion()` / `useRequestURL()` / `$algolia`). Keeping `useCvReadConfirm.ts` separate leaves unrelated pages and `useConsumerAccount.spec.ts` unaffected.
  - Holds a per-instance `Map<string, Promise<JobDictionaryResult>>` keyed by `${country ?? ''}:${trimmed.toLowerCase()}`.
  - `matchRoleTitle(title: string, country?: JobCountry): Promise<RoleGroupOption | null>`: trims `title`, returns `null` if `< 2` characters, deduplicates concurrent/repeat lookups via the map, evicts from the map on `result.type === 'error'` or promise rejection so retries work, and maps via `matchedRoleOption(result)`.
  - `matchProfileRoles(profile: ConfirmedCvProfile, country?: JobCountry): Promise<ConfirmedCvProfile>`: resolves all unmatched roles (`!role.socCode`) in parallel via `Promise.all`, setting `socCode` and `matchedRole` when `matchRoleTitle` returns an option.
  - `confirmAndSaveCvRead(cv: SavedCv, options: { displayName: string; jobCountry: JobCountry }): Promise<CvVersion | 'invalid-profile'>`: requires `cv.read !== null`, calls `profileFromCvRead`, then `matchProfileRoles`, returns `'invalid-profile'` without saving when `normalizeConfirmedCvProfile(profile)` fails (the same client check `ConfirmProfileForm.vue`'s `save()` makes), else calls `useConfirmedCvProfile().saveVersion({ source: 'cv_read', sourceCvId: cv.id, profile })`.
- **Refactor `ConfirmProfileForm.vue`:**
  - Replace local `matches` map, `resolveJobId` import, and `exact`/`ambiguous` conditional inside `autoMatch(key)` with `useCvReadConfirm().matchRoleTitle(title, props.jobCountry)`.
  - Keep `pendingMatches`, `trackMatch`, and the post-`await` stale-field guard (`!now || now.socCode || now.title.trim() !== title`) because those protect live form edits in `form.value.roles`.

### 2. Score Page Start States (`app/pages/account/score.vue` & `app/components/Account/CvScoreStartCard.vue`)

- **Loading & error isolation in `app/pages/account/score.vue`:**
  - `load()` awaits `loadVersions(true)` (sets `loadError = true` on failure, unchanged).
  - In parallel on mount (non-blocking when `view.latest` exists), kick off `loadCvs().catch(() => [])`, `loadProfile().catch(() => null)`, and track `startLoaded = true` when `loadCvs()` settles.
  - While `versionsLoaded && !view.latest && !startLoaded`, keep `<AmILoader />` visible so `AccountCvStartChoice` does not flash before `inUseCv` arrives.
  - When `versionsLoaded && !view.latest && startLoaded`: render `<AccountCvScoreStartCard>` (passing `scoreMeta`, `inUseCv`, `cvs`, `profile`, `emailVerified`, `initialDepth`, `toppedUp`, and `@read-complete` / `@verified` handlers as needed, or reading shared composables directly).
  - Also run `loadCredits(true).catch(() => undefined)` when `!view.latest && inUseCv && !inUseCv.read`, and handle `toppedUp` / `depth` return query params (`takeReturn`, cleared via `router.replace`) so returning from `/account/credits` after a top-up works seamlessly just like `/account/cvs`.
- **`AccountCvScoreStartCard.vue` branches:**
  1. **`inUseCv && inUseCv.read` (`data-testid="cv-score-ready"`):**
     - Displays card naming `inUseCv.name` (`account.cv-score.ready.title`, `account.cv-score.ready.body`).
     - **Choice 1 (`data-testid="cv-score-confirm-and-score"`):** primary button, no consent checkbox, disabled only while `confirming`, `:aria-busy="confirming || undefined"`, shows spinner + busy label while matching/saving/scoring. Calls `confirmAndSaveCvRead(inUseCv, { displayName, jobCountry })`, where `displayName = profile.displayName ?? ''` and `jobCountry = profile.country === 'usa' ? 'USA' : 'UK'` (the account's country, exactly as `app/pages/account/profile.vue` passes it; the card only renders once the profile has loaded). On `'invalid-profile'` or a server `invalid-cv-profile`, saves nothing and shows `account.cv-score.ready.needs-check` in `data-testid="cv-score-ready-error"` beside the `"Check it first"` link. On `cv-not-found`, refreshes `loadCvs(true)` and shows the error there too. Other errors (`ai-consent-required`, rate limits) show `errorMessage(caught)` in the same place. On success, `versions` in `useConfirmedCvProfile()` updates reactively so `score.vue` leaves `!view.latest` immediately and renders the checklist or score results (or cap/outage banner).
     - **Choice 2 (`data-testid="cv-score-check-first"`):** `<NuxtLink :to="{ path: '/account/profile', query: { cv: inUseCv.id } }">` secondary button.
  2. **`inUseCv && !inUseCv.read` (`data-testid="cv-score-read-first"`):**
     - Displays card naming `inUseCv.name` (`account.cv-score.read-first.title`, `account.cv-score.read-first.body`), `<AccountVerifyEmail>` above when `!emailVerified`, and embeds `<AccountCvReadPanel>` wired to `useCvUpload().readCv({ cvId: inUseCv.id, depth, ...(makeDefault ? { makeDefault } : {}) })` with `return-to="/account/score"`.
     - On read failure, displays `data-testid="cv-score-read-error"` and sets `readFailed = !isReadRefusal(reason)` (and updates `usedHere` on `free-read-already-used`, matching `cvs.vue`).
     - On read success, `useCvUpload().readCv` updates `inUseCv.read` via `applyReadResult` and `freeCvReadUsedAt` on `profile` if first read; `CvScoreStartCard` transitions straight to `cv-score-ready`.
     - Includes quiet secondary links below the read panel (`Upload a new CV` `/account/cv`, `Fill it in myself` `/account/profile?mode=manual`, and `Choose a different CV` `/account/cvs` when `cvs.length > 1`) so users are never trapped.
  3. **`!inUseCv` (`data-testid="cv-score-empty"`):**
     - Renders today's empty heading, body, and `<AccountCvStartChoice class="mt-4" testid-prefix="cv-score-empty" />` unchanged.

### 3. Clear Save-and-Score UX on `/account/profile` (`app/components/Account/ConfirmProfileForm.vue`)

- Add a top save bar (`data-testid="cv-profile-top-save"`) directly below the section jump `<nav>` (above `editing-banner`, `<slot name="banner" />`, and the two-column grid) containing a brief explanation (`account.cv-profile.save.top-prompt`) and `<button type="button" data-testid="cv-profile-save-top">` wired to the exact same `save()` handler and `saving` busy/disabled state as `cv-profile-save`.
  - Keeping `data-testid="cv-profile-save"` unique on the bottom/sidebar card preserves existing e2e `saveProfile(page)` helpers.
  - If `askConsent && !aiConsent` when clicking `cv-profile-save-top`, `save()` sets `saveError` (shown on both `cv-profile-save-top-error` and `cv-profile-save-error`) and scrolls `#cv-profile-save-card` into view if needed, or in `cv_read` mode (`askConsent === false`) saves and navigates to `/account/score` in one click.
- Update `account.cv-profile.prefilled.intro` and `account.cv-profile.save.submit` (`[JOSH_WORDING: ...]`) so both the intro and the save buttons clearly say saving confirms the profile and scores the CV.

### 4. Score-Led CTA Above the Read on `/account/cvs` (`app/components/Account/SavedCvDetail.vue`)

- Move the `v-if="cv.read"` confirm-profile action above `<pre data-testid="saved-cv-text">` and `<AccountCvReadResult>`, placed directly below the action buttons (`Use for my results` / `Rename` / `Delete`) inside a distinct callout strip (`rounded-2xl border border-primary-200 bg-primary-50/70 p-4`).
- Keep `data-testid="saved-cv-confirm-profile"` unique (`to: { path: '/account/profile', query: { cv: cv.id } }`) and update `account.cv.list.confirm-profile` (plus supporting hint `account.cv.list.confirm-profile-note`, both `[JOSH_WORDING: ...]`) so the user sees immediately—without scrolling past the anonymised text or the read—that confirming leads to their CV score.

## Risks / Trade-offs

- **One consent rule everywhere:** neither `/account/profile?cv=<id>` nor the `"Ready to score"` card asks for consent on a read CV, matching the server (`ai-consent-required` only on `source: 'manual'`). `ConfirmProfileForm.vue`'s `askConsent` is unchanged, so existing `cv_read` e2e tests and the `cv-confirm-form` spec stay as they are.
- **Saving without seeing the form:** `"Confirm and score"` saves the read as the AI produced it. A read the form would have sent to edit mode (a bad date) is caught by the same `normalizeConfirmedCvProfile` check before the request, and the server's `invalid-cv-profile` is handled the same way: nothing saved, the user is sent to `"Check it first"`.
- **Two save buttons on `/account/profile`:** Keeping `data-testid="cv-profile-save"` exclusively on the sidebar/bottom card and `data-testid="cv-profile-save-top"` on the top bar avoids Playwright strict-mode locator collisions while making saving immediately visible on both desktop and phone.
- **Extra `loadCvs()` / `loadProfile()` on `/account/score`:** `useSavedCvs().loadCvs()` deduplicates concurrent calls via `listsInFlight` (shared with `AccountCvStartChoice`), and for users who already have a confirmed profile (`view.latest`), rendering is not delayed by `loadCvs()`.
