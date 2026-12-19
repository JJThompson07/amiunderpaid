<!-- cspell:ignore mockups testid testids -->

# Tasks

## 0. Pre-flight (`CODE_STANDARDS.md` §10)

- [ ] 0.1 Re-confirm, read-only, that production `consumer_accounts` holds no documents (and `consumerAccountsEnabled` is off in production) before relying on "no migration". If any exist, stop and report before task 2.1.

## 1. Shared Schema, Validation & Unit Tests

- [ ] 1.1 Update `shared/utils/consumerAccount.ts`:
  - Add `CONSUMER_JOB_TITLE_MIN = 2` and `CONSUMER_JOB_TITLE_MAX = 100`.
  - Add `normalizeConsumerJobTitle(value: unknown): string | null`: reject non-strings and control characters (`CONTROL`), trim and collapse inner whitespace runs (`replace(/\s+/g, ' ')`), require `2 <= [...title].length <= 100` and at least one Unicode letter or digit (`/[\p{L}\p{N}]/u`), while preserving casing and punctuation (`+`, `#`, `/`, `&`, `-`, `.`).
  - Add `matchedRole: string | null` to `ConsumerAccountProfile`, `jobTitle?: string | null` to `ConsumerProfilePatch` (never `matchedRole`), and `matchedRole?: string` to `ConsumerProfilePrefill`.
  - Update `isConsumerProfileComplete` to require `salary`, `jobTitle`, `socCode`, `matchedRole`, and `location`.
- [ ] 1.2 Update `shared/utils/tests/consumerAccount.spec.ts` with unit tests for `normalizeConsumerJobTitle` (trimming, space collapsing, preserving symbols like `C# / .NET Developer`, min/max Unicode code-point bounds, rejecting control chars, punctuation-only strings, empty/1-char strings, and non-strings) and `isConsumerProfileComplete` (including missing `matchedRole`). Confirm ≥80% per-file coverage via `pnpm test:coverage`.

## 2. Server Profile Store, CV Confirm Fallback & Unit Tests

- [ ] 2.1 Update `server/utils/consumer/account.ts`:
  - Add `matchedRole: null` to `EMPTY_PROFILE_FIELDS`.
  - Update `toProfile` to read `matchedRole`: use `stringOrNull(data.matchedRole)` when `'matchedRole' in data` (or `data.matchedRole !== undefined`), else fall back to `stringOrNull(data.socCode) ? stringOrNull(data.jobTitle) : null` so any legacy 1b document reads cleanly with zero Firestore writes.
  - Update `PROFILE_FIELDS` and `resolveProfileUpdate`: accept `'jobTitle'` (never `'matchedRole'`), validate non-null `jobTitle` with `normalizeConsumerJobTitle` (reject with HTTP 400 `reason: 'invalid-job-title'`), allow `jobTitle: null` to clear, set `changes.matchedRole` from `uk_job_groups/{socCode}.group_name` when `socCode` is provided (reject invalid/unrecognised `socCode` with HTTP 400 `reason: 'invalid-soc-code'`), clear `matchedRole: null` when `socCode: null` without wiping `jobTitle`, and never use `jobTitle` as a Firestore document ID or lookup key.
- [ ] 2.2 Update `server/api/account/cv/confirm.post.ts` to pass `profile?.jobTitle ?? profile?.matchedRole` to `proposeCvTitle`, preferring the user's typed job title as the saved-CV name fallback.
- [ ] 2.3 Update unit tests in `server/utils/consumer/tests/account.spec.ts`, `server/api/account/tests/account.spec.ts`, and `server/api/account/cv/tests/cv.spec.ts` (and `saved.spec.ts` if mocks omit `matchedRole`):
  - Test saving free-text `jobTitle` alongside `socCode` -> derived `matchedRole`, partial updates (`jobTitle` alone, `socCode` alone, clearing `socCode` without wiping `jobTitle`), legacy read fallback without extra collection reads, and HTTP 400 rejections for invalid `jobTitle`, unknown `matchedRole` field in patch body, and invalid `socCode` with `reason` tags.
  - Test `confirm.post.ts` preferring `profile.jobTitle` over `profile.matchedRole` and falling back to `matchedRole` when `jobTitle` is null.
  - Confirm ≥80% per-file coverage via `pnpm test:coverage`.

## 3. Client Helpers, Composables & Unit Tests

- [ ] 3.1 Update `buildConsumerSalaryRoute` in `app/helpers/utility.ts` and tests in `app/helpers/tests/utility.spec.ts`:
  - Accept optional `matchedRole?: string | null` on `ConsumerSalaryRouteInput`.
  - Keep using `jobTitle` (typed title) for the path slug and `q`, falling back to `matchedRole` for the slug only when `slugify(jobTitle)` is empty (e.g. non-Latin scripts), while always keeping `gov_id: socCode` and `compare: String(salary)`.
  - Add unit tests for typed `jobTitle` distinct from `matchedRole` and for the non-Latin slug fallback; confirm ≥80% per-file coverage.
- [ ] 3.2 Update `REASON_ERRORS` in `app/composables/useConsumerAccount.ts` to map `'invalid-job-title'` → `'account.profile.errors.job-title'` and `'invalid-soc-code'` → `'account.profile.errors.matched-role'`, and add unit test cases in `app/composables/tests/useConsumerAccount.spec.ts`.
- [ ] 3.3 Update `app/composables/useJobAutocomplete.ts` and `app/composables/tests/useJobAutocomplete.spec.ts`:
  - Expose `roleGroupOptions: Ref<RoleGroupOption[]>` (`{ id_code: string; group_name: string }[]`) extracted from `fetchUKTitles` (`job_titles` index hits, deduplicated by `soc` with `cleanGroup` stripped of trailing `(...)`, capped at 8, and stored in `titleCache`) while keeping `titleOptions` and `labelToIdMap` unchanged for existing callers.
  - Add unit tests verifying deduplication, cap, and cache restoration of `roleGroupOptions`.
- [ ] 3.4 Update `app/composables/useJobDictionary.ts` and `app/composables/tests/useJobDictionary.spec.ts`:
  - Export `RoleGroupOption` (`{ id_code: string; group_name: string }`) and add `searchJobGroups(query: string): Promise<RoleGroupOption[]>` (searching `${country}_job_groups` via Algolia with `removeWordsIfNoResults: 'allOptional'` and `hitsPerPage: 10`, mapping each hit's `gov_id` to `id_code`, returning `[]` for `< 2` chars or errors).
  - Add `suggestRoleGroups(searchTerm: string): Promise<RoleGroupOption[]>` running `/api/engine/match-title`, Algolia `job_titles` (`filters: 'country:UK'`, `hitsPerPage: 20` when UK), and Algolia `${country}_job_groups` (`hitsPerPage: 8`) via `Promise.allSettled`, deduplicating by `id_code` in priority order (exact synonyms → `job_titles` groups → `uk_job_groups` fuzzy matches), capped at 8.
  - Add unit tests covering `searchJobGroups`, `suggestRoleGroups` ordering/deduplication, and partial-failure resilience (e.g. Algolia failing or rate-limiting while `match-title` succeeds).

## 4. Internationalisation (`CODE_STANDARDS.md` §6)

- [ ] 4.1 Update `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json` in lockstep, marking every new or unapproved wording string with `[JOSH_WORDING: ...]`:
  - `account.profile.job-title.helper`: `"[JOSH_WORDING: Write it however you like. This is what we'll show.]"`
  - `account.profile.job-title.suggest-header`: `"[JOSH_WORDING: Match to a role group (your title stays as typed)]"`
  - `account.profile.matched-role.{label,soc,change,choose,empty,list-heading,list-heading-generic,search-placeholder,no-results}`
  - `account.profile.summary.job-title` (`"Job title"`) and `account.profile.summary.matched-role` (`"Matched role"`)
  - `account.profile.errors.job-title` and `account.profile.errors.matched-role`
  - `account.profile.matched-role.{confirm,keep,current}` for the title-changed confirmation
- [ ] 4.2 Run `pnpm lint:i18n` and confirm zero missing or mismatched keys between `en-GB` and `en-US`.

## 5. Profile Form, Account Home & Onboarding Prefill UI (UK-only, Switch-Gated)

- [ ] 5.1 Update `app/components/Account/ProfileForm.vue` (matching the approved `settings.html` mock-up in `docs/user-login-feature/private/mockups/settings.html`):
  - Replace `AmIInputAutocomplete` on Job title with a free-text `<input type="text" maxlength="100" autocomplete="off" data-testid="profile-job-title">` (`Search` icon) and a role-group suggestions dropdown (`data-testid="profile-role-suggestions"`) driven by `useJobAutocomplete().roleGroupOptions`; clicking a suggestion sets `socCode` and `matchedRole` **without** overwriting `title`, and closes the dropdown (`Escape` / click-outside also close it).
  - Editing `title` triggers `fetchTitles(title)` and keeps `socCode`/`matchedRole`. Track `matchedForTitle` (set on load with a match, on any pick, and on **Keep**); while `socCode` is set and the normalised title differs from it, show the confirm note (`data-testid="profile-match-confirm"`) with **Keep** (`profile-match-keep`) and **Change**. Submitting while unconfirmed opens `profile-role-list` with `pendingSaveAfterPick = true` and the current match first (`profile-role-current`, `"Current"`); picking any row confirms and saves.
  - Remove the old `"Matched to … (SOC …)"` line and its `account.profile.job-title.matched` key (both locales) now the Matched role box replaces it.
  - Render the **"Matched role"** box (`data-testid="profile-soc-match"`) with `Link` icon tile (`lucide-vue-next`), `matchedRole`, `SOC {{ socCode }}`, and `"Change"` button (`data-testid="profile-change-role"`), or a compact neutral prompt with `"Choose"` when `socCode` is null.
  - Remove `<LazyModalAmbiguity>` from `ProfileForm.vue` and render the inline **"Change"** list (`data-testid="profile-role-list"`) beneath the Matched role box, showing closest role groups for `title` (from `suggestRoleGroups` or save-time `resolveJobId` options) and a debounced `"Search other role groups..."` input (`data-testid="profile-role-search"`) backed by `searchJobGroups`.
  - On submit: validate `normalizeConsumerJobTitle(title.value)`, `normalizeConsumerSalary`, and `location`; if `socCode` is null, call `resolveJobId` — `'exact'` or single-option `'ambiguous'` sets `socCode`/`matchedRole` and saves; multi-option `'ambiguous'` opens `profile-role-list` automatically (`pendingSaveAfterPick = true`); `'unmapped'`/`'error'` sets the inline error and opens `profile-role-list` (`pendingSaveAfterPick = true`) so the user can search and pick manually. Clicking an option when `pendingSaveAfterPick` is true triggers `save()`; clicking an option after manual `"Change"` updates the box without auto-submitting.
  - Persist `{ jobTitle, socCode, salary, location, ...(mode === 'onboarding' ? { payDataConsent } : {}) }` via `updateProfile` and keep `title`, `socCode`, and `matchedRole` synced from the returned profile.
- [ ] 5.2 Update `app/pages/account/index.vue` (matching the approved `account-home.html` mock-up in `docs/user-login-feature/private/mockups/account-home.html` and staying UK-only behind `consumerAccountsEnabled`):
  - Update the profile summary role card (`data-testid="profile-summary"`) to display `"Job title"`, `profile.jobTitle` as the `text-lg font-black` headline, and beneath it the `"Matched role"` badge (`LinkIcon`), `profile.matchedRole`, and `SOC {{ profile.socCode }}`.
  - Keep `"What next"` `"Check your pay"` passing `profile.jobTitle` for `{role}` and `{ ...profile, country: 'uk' }` to `buildConsumerSalaryRoute`.
- [ ] 5.3 Update `app/components/Account/NowWhatCta.vue` and `app/pages/salary/[title]/[country]/[[location]].vue` so `"Now what?"` carries `title: searchTitle || displayTitle` and (when not generic fallback) `socCode: matchedIdCode` and `matchedRole: matchedTitle || undefined` into `setProfilePrefill`, and `ProfileForm.vue` reads `prefill?.title` and `prefill?.matchedRole` separately.
- [ ] 5.4 Run `pnpm typecheck` and `pnpm lint` and confirm zero errors or warnings.

## 6. Playwright E2E Tests (Mocked Endpoints Only, `CODE_STANDARDS.md` §10)

- [ ] 6.1 Update `e2e/support/consumerCv.ts` (`PROFILE` adds `matchedRole`) so `isConsumerProfileComplete` and `saved-cvs.spec.ts` / `cv-upload.spec.ts` remain green.
- [ ] 6.2 Update and expand `e2e/consumer-profile.spec.ts` (keeping GA/GTM blocked, cookie banner **Decline**, and all Firebase/Algolia/API endpoints mocked):
  - Update `COMPLETE`, the mocked `PATCH /api/account` handler (saving `patch.jobTitle` verbatim and deriving `matchedRole` from `socCode`), the `"Now what?"` onboarding check (verifying input keeps `"Software Engineer"` while `profile-soc-match` shows `SOC_TITLE` and `SOC 2134`), and the `"Check your pay"` link check (`/salary/senior-platform-engineer/uk/warwick?q=Senior+Platform+Engineer&gov_id=2134&compare=45000`).
  - Add an e2e test with mocked Algolia `job_titles` and `uk_job_groups` routes covering: (a) typing a free-text title (`"Senior Platform Engineer"`), seeing role-group suggestions, and picking one sets the `"Matched role"` box without overwriting `"Senior Platform Engineer"`; (b) submitting an ambiguous title opens the inline `"Change"` list (no modal) and picking a group saves and shows both typed title and `"Matched role"` + `"SOC ..."` on `/account`; (c) in `/account/settings`, clicking `"Change"` lists closest groups (and searches `uk_job_groups`), picking another group updates the Matched role without overwriting the typed title, and saving updates `/account`; (d) in `/account/settings`, editing the title of a matched profile shows the confirm note, saving opens the list with the current match marked "Current", picking it saves the new title with the same `socCode`, and clicking **Keep** instead hides the note and lets Save go straight through.
- [ ] 6.3 Run `pnpm test:e2e e2e/consumer-auth.spec.ts e2e/consumer-profile.spec.ts e2e/cv-upload.spec.ts e2e/saved-cvs.spec.ts` and confirm all pass.

## 7. Final Verification Gate

- [ ] 7.1 Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage`, `pnpm test:e2e`, `pnpm test:rules`) and confirm exit code `0` with ≥80% per-file coverage across all included files.
- [ ] 7.2 Confirm `agy-pr-review` is installed (`command -v agy-pr-review`), run `agy-pr-review -p -b main`, fix any real findings as separate commits, and re-run `pnpm test:verify` until `[APPROVE AND MERGE]` with no critical issues or improvements open.
- [ ] 7.3 Archive `profile-matched-role` and sync `openspec/specs/consumer-profile/spec.md` (`pnpm dlx @fission-ai/openspec archive profile-matched-role --yes`), re-run `pnpm test:verify`, commit, push `feat/profile-matched-role`, and open the PR to `main` with the `AGENTS.md` §5 Verification table.
