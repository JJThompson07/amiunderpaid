<!-- cspell:ignore mockups testid -->

# Technical Design

## Context

See [proposal.md](./proposal.md) for motivation. Today:

- `ConsumerAccountProfile.jobTitle` (`shared/utils/consumerAccount.ts`) stores `uk_job_groups.group_name` while the user's typed title is discarded.
- `ConsumerProfilePatch` accepts `socCode` (with no `jobTitle`), and `server/utils/consumer/account.ts` (`resolveProfileUpdate`) reads `uk_job_groups/{socCode}.group_name` and writes it into `jobTitle`.
- `app/components/Account/ProfileForm.vue` uses `AmIInputAutocomplete`, which overwrites the input text with `"Title (Group)"` when an option is selected, and renders `<LazyModalAmbiguity>` as a full-screen modal on save.
- `app/pages/account/index.vue` renders `profile.jobTitle` + `SOC {{ profile.socCode }}` in the profile summary, and `buildConsumerSalaryRoute` (`app/helpers/utility.ts`) builds the "Check your pay" link from `jobTitle` and `socCode`.
- `server/api/account/cv/confirm.post.ts` passes `profile?.jobTitle` as the fallback to `proposeCvTitle`.

All consumer features remain UK-only (`country: 'uk'`) and gated by `consumerAccountsEnabled` (`AGENTS.md` §7).

## Goals / Non-Goals

**Goals:**

- Preserve the user's free-text job title verbatim (trimmed, inner spaces collapsed, validated) alongside a server-verified `matchedRole` (`uk_job_groups.group_name`) and `socCode`.
- Reuse `useJobAutocomplete` (`job_titles`) and `useJobDictionary` (`match-title` + `uk_job_groups`) so typing shows role-group suggestions without overwriting the typed title, and the inline `"Change"` list replaces `<LazyModalAmbiguity>` in `ProfileForm.vue`.
- Keep all consumer profile readers (`account/index.vue`, `buildConsumerSalaryRoute`, `NowWhatCta.vue`, `confirm.post.ts`) consistent and fully unit/e2e tested.

**Non-Goals:**

- Touching `BaseSearchForm.vue` or `Modal/Ambiguity.vue` behaviour on `/salary` or `/jobs` search.
- Supporting US consumer profiles or adding any production Firestore migration script.

## Decisions

### 1. Field names and storage model: keep `jobTitle`, store `matchedRole` alongside `socCode`

- **Decision:** Keep `ConsumerAccountProfile.jobTitle: string | null` for the user's free-text job title, add `ConsumerAccountProfile.matchedRole: string | null` for the matched SOC unit group's official `group_name`, and extend `ConsumerProfilePatch` with `jobTitle?: string | null`. Store `matchedRole` in `consumer_accounts/{uid}` whenever `socCode` is written (and clear `matchedRole: null` when `socCode: null` is sent).
- **Alternatives considered:**
  - _Rename `jobTitle` to `typedJobTitle` + `matchedRole` (or `jobTitle` = group name + `customTitle`):_ Rejected. Every existing reader of `jobTitle` (`account/index.vue`, `buildConsumerSalaryRoute`, `confirm.post.ts`, `ProfileForm.vue`, `e2e/support/consumerCv.ts`, `e2e/saved-cvs.spec.ts`) conceptually wants the user's role title, and `cv-upload/spec.md` already refers to `"the profile job title"`. Keeping `jobTitle` for the user's title and adding `matchedRole` for the matched ONS group aligns code names with the approved UX labels (`"Job title"` and `"Matched role"`).
  - _Look up `uk_job_groups/{socCode}.group_name` on every `GET /api/account`:_ Rejected. `resolveProfileUpdate` in `server/utils/consumer/account.ts` already fetches `uk_job_groups/{socCode}` on `PATCH /api/account` to validate `socCode` and read `group_name`. Storing `matchedRole` on write mirrors how `location` and `locationGss` are derived server-side from `resolveUkLocation` and keeps `getConsumerAccount` a single-document read (`server/utils/consumer/tests/account.spec.ts` asserts `getConsumerAccount` touches only `consumer_accounts`). Client payloads NEVER pass `matchedRole` directly (`PROFILE_FIELDS` rejects it with 400).
- **Partial update semantics:** `PATCH /api/account` continues to allow partial updates (`{ displayName }`, `{ payDataConsent }`, `{ salary }`, `{ jobTitle }`, `{ socCode }`). Updating `jobTitle` updates only `jobTitle`; updating `socCode` updates both `socCode` and `matchedRole` (or clears both to `null` when `socCode: null`, leaving `jobTitle` untouched unless `jobTitle: null` is also sent). `isConsumerProfileComplete(profile)` requires `salary`, `jobTitle`, `socCode`, `matchedRole`, and `location`.

### 2. Existing profiles & production state (`CODE_STANDARDS.md` §10)

- **Verified production state (2026-12-19):** Queried `consumer_accounts` in production Firestore (read-only count check): `0` total documents (`withSoc: 0`, `withTitle: 0`), because `consumerAccountsEnabled` is `false` in production.
- **Decision:** **No migration script.** Any local emulator or test document written under 1b (`{ socCode: '2134', jobTitle: 'Programmers and software development professionals' }` with `matchedRole === undefined`) is handled safely on read in `toProfile()` (`server/utils/consumer/account.ts`):
  ```ts
  matchedRole: data.matchedRole !== undefined
    ? stringOrNull(data.matchedRole)
    : stringOrNull(data.socCode)
      ? stringOrNull(data.jobTitle)
      : null;
  ```
  - Fresh/1a docs (`socCode: null`) read `matchedRole: null`.
  - Legacy 1b docs with `socCode` and no `matchedRole` keep the stored value as `jobTitle` and surface it as `matchedRole` too, so `isConsumerProfileComplete` stays `true` with zero writes and zero risk.
  - Because no production data exists to migrate, no `--execute` migration script is needed.

### 3. Free-text `jobTitle` validation and length cap

- **Decision:** Add `CONSUMER_JOB_TITLE_MIN = 2`, `CONSUMER_JOB_TITLE_MAX = 100`, and `normalizeConsumerJobTitle(value: unknown): string | null` in `shared/utils/consumerAccount.ts`:
  - Reject non-strings or strings containing C0/C1 control characters (`CONTROL = /[\u0000-\u001F\u007F-\u009F]/`, rejecting `\0`, `\n`, `\r`, `\t`, `\u0085`).
  - Trim leading/trailing whitespace and collapse inner runs of whitespace (`value.trim().replace(/\s+/g, ' ')`), preserving casing and role punctuation (`+`, `#`, `/`, `&`, `-`, `.`, parentheses).
  - Count Unicode code points (`[...title].length`) and require `2 <= length <= 100` — matching `CONSUMER_LOCATION_MAX = 100` and `CV_MAX_NAME_LENGTH = 100`, allowing long UK titles (e.g. 60–80 chars) while bounding storage and UI display.
  - Require at least one Unicode letter or digit (`/[\p{L}\p{N}]/u`) so punctuation-only inputs (`"---"`, `"!?"`) are rejected with HTTP 400 (`reason: 'invalid-job-title'`).
  - **Security invariant:** `jobTitle` is NEVER used as a Firestore document ID, collection path, lookup key, or raw HTML (`v-html`). It is stored solely as a plain string property inside `consumer_accounts/{uid}` and rendered via Vue text interpolation (`{{ profile.jobTitle }}`).
  - Map `'invalid-job-title'` and `'invalid-soc-code'` in `app/composables/useConsumerAccount.ts` `REASON_ERRORS` to translated field errors.

### 4. ProfileForm matching, suggestions, and inline "Change" list (reusing `useJobAutocomplete` + `useJobDictionary`)

- **Layering:**
  1. **`app/composables/useJobAutocomplete.ts`:** Keep existing `titleOptions` and `labelToIdMap` untouched for `BaseSearchForm`, `NoData`, `GovernmentUserSelection`, and `explorer.vue`. Extend `TitleResults` / return value with `roleGroupOptions: Ref<{ id_code: string; group_name: string }[]>` populated during `fetchUKTitles` by deduplicating `job_titles` hits by `hit.soc` (taking `cleanGroup = hit.group.replace(/\s*\(.*\)$/, '').trim()` when both `hit.soc` and `cleanGroup` are non-empty, in relevance order, capped at 8 groups). Cached inside `titleCache` alongside `options` and `ids` so repeated queries make zero extra Algolia calls.
  2. **`app/composables/useJobDictionary.ts`:** Keep `resolveJobId(searchTerm)` unchanged for `BaseSearchForm.vue` and `ProfileForm.vue`'s save-time resolution. Add two focused methods sharing the same country/Algolia conventions (`uk_job_groups` / `usa_job_groups` and `job_titles`):
     - `searchJobGroups(query: string): Promise<RoleGroupOption[]>` — searches `${country}_job_groups` (`removeWordsIfNoResults: 'allOptional'`, `hitsPerPage: 10`), reusing the exact query `Modal/Ambiguity.vue` currently runs inline. `uk_job_groups` hits carry the code as `gov_id`, so map `gov_id` → `id_code` (as `resolveJobId` does).
     - `suggestRoleGroups(searchTerm: string): Promise<RoleGroupOption[]>` — runs `/api/engine/match-title`, Algolia `job_titles` (`filters: 'country:UK'`, `hitsPerPage: 20` when UK), and Algolia `${country}_job_groups` (`hitsPerPage: 8`) via `Promise.allSettled`, deduplicating by `id_code` (exact synonym matches first, then `job_titles` groups, then `uk_job_groups` fuzzy matches, capped at 8). Using `Promise.allSettled` guarantees that if one backend (e.g. Algolia in offline/mocked e2e) fails, the other's matches still return.
  3. **`app/components/Account/ProfileForm.vue`:**
     - **Free-text Job title input (`data-testid="profile-job-title"`):** Plain `<input type="text" maxlength="100" autocomplete="off">` with `Search` icon, label, and helper `"[JOSH_WORDING: Write it however you like. This is what we'll show.]"`. Avoids `AmIInputAutocomplete` because `AmIInputAutocomplete` overwrites `inputValue` on selection and renders plain string rows.
     - **Typing suggestions dropdown (`data-testid="profile-role-suggestions"`):** Debounced via `fetchTitles(title)` from `useJobAutocomplete` when `title.trim().length >= 2`. Renders the header `"[JOSH_WORDING: Match to a role group (your title stays as typed)]"` and `roleGroupOptions` rows (group name + `SOC <code>`, `type="button"`). Clicking a row sets `socCode` and `matchedRole`, closes the dropdown and inline `"Change"` list, and **does not** modify `title`. Closes on `Escape` or `onClickOutside`.
     - **Input change behaviour:** Editing `title` triggers `fetchTitles` and **keeps** `socCode` and `matchedRole`. The form tracks `matchedForTitle`: the normalised title the current match was made for, set when the profile or prefill loads with a match, when a group is picked (from suggestions or the list), and when **Keep** is clicked. `matchNeedsConfirm = socCode !== null && normalize(title) !== matchedForTitle`. Josh's decision (2026-12-19): changing the title could mean a different role group, so the user is asked rather than the match being silently kept or silently cleared (clearing loses a still-correct match on a typo fix; keeping silently risks a stale match).
     - **Confirm note (`data-testid="profile-match-confirm"`):** while `matchNeedsConfirm`, the Matched role card shows `"[JOSH_WORDING: You changed your job title. Is this still the right match?]"` with **Keep** (`data-testid="profile-match-keep"`, sets `matchedForTitle` to the current title) and **Change** (opens the inline list for the new title).
     - **Save while unconfirmed:** submitting while `matchNeedsConfirm` does not save; it opens the inline list with `pendingSaveAfterPick = true`, showing the current match first (marked `"[JOSH_WORDING: Current]"`, `data-testid="profile-role-current"`) followed by `suggestRoleGroups(title)`. Picking any row, including the current one, confirms and completes the save. Typing a title back to `matchedForTitle` hides the note.
     - **Matched role card (`data-testid="profile-soc-match"`):**
       - When `socCode && matchedRole`: renders the primary-tinted card matching `settings.html` (`Link` icon tile, `"Matched role"` label, `matchedRole`, `SOC {{ socCode }}`, and `"Change"` button `data-testid="profile-change-role"`).
       - When `socCode === null`: renders a compact neutral prompt (`"[JOSH_WORDING: Matched role]"`, `"[JOSH_WORDING: We'll match your title when you save, or pick a role group now.]"`, and a `"Choose"` / `data-testid="profile-change-role"` button) so users with niche titles can pick a group before saving.
     - **Inline `"Change"` list (`data-testid="profile-role-list"`):** Replaces `<LazyModalAmbiguity>` completely in `ProfileForm.vue`.
       - Toggling via `"Change"` / `"Choose"` opens the list with `pendingSaveAfterPick = false` and calls `suggestRoleGroups(title.trim())` (when `title.trim().length >= 2`) to show closest groups for `"<title>"`, plus a debounced filter `<input>` (`data-testid="profile-role-search"`) backed by `searchJobGroups(...)` so the user can find any of the 412 UK SOC groups.
       - Submitting **Save profile** validates `normalizeConsumerJobTitle(title)` (setting `account.profile.errors.job-title` if invalid), `salary`, and `location`. If `socCode` is not set yet, `resolveSoc()` calls `resolveJobId(cleanTitle)`:
         - `'exact'` -> sets `socCode` & `matchedRole`, proceeds to `PATCH /api/account`.
         - `'ambiguous'` with 1 option -> sets `socCode` & `matchedRole`, proceeds to `PATCH /api/account` (matching existing single-hit behaviour).
         - `'ambiguous'` with >1 options -> sets `roleListOptions = result.options`, `roleListOpen = true`, `pendingSaveAfterPick = true` (no error banner; the inline list shows `"Closest role groups for \"<title>\""` and prompts them to pick).
         - `'unmapped'` or `'error'` -> sets `error = t('account.profile.errors.matched-role')` and opens `roleListOpen = true` with `pendingSaveAfterPick = true` so they can search `uk_job_groups` inline and pick one.
       - Clicking a group inside `profile-role-list` sets `socCode` and `matchedRole` (leaving `title` untouched), closes `roleListOpen`, and if `pendingSaveAfterPick` was `true`, immediately calls `save()` to complete the save.

### 5. Account home, "Check your pay" route (`buildConsumerSalaryRoute`), and "Now what?" prefill

- **`app/helpers/utility.ts` (`buildConsumerSalaryRoute`):**
  - **Decision:** Use the typed `jobTitle` for the salary route path slug and `q` query parameter (`/salary/<slugify(jobTitle)>/uk/<slugify(location)>?q=<jobTitle>&gov_id=<socCode>&compare=<salary>`), with `matchedRole` (optional `matchedRole?: string | null` on `ConsumerSalaryRouteInput`) as fallback ONLY if `slugify(jobTitle)` is empty (e.g. a non-Latin title like `"工程师"`).
  - **Rationale:** On `/salary/[title]/[country]/[[location]].vue`, `resolveRole` uses `gov_id` (Tier 1) directly for the official ONS benchmark (so pay comparisons are always driven by `socCode`), while `route.params.title` drives the page `<h1>` (`"Senior Platform Engineer"`) and `q` drives live job listings (`/api/market-data/jobs`) on Reed/Jooble — where searching `"Senior Platform Engineer"` returns real matching vacancies, whereas `"Programmers and software development professionals"` would return noise or zero hits.
- **`app/pages/account/index.vue`:**
  - Profile summary card shows `"Job title"` (`account.profile.summary.job-title`), `profile.jobTitle` as the `text-lg font-black` headline, and beneath it the `"Matched role"` badge (`Link` icon, `bg-primary-100 text-primary-800`), `profile.matchedRole`, and `SOC {{ profile.socCode }}` (`account-home.html`).
  - `"What next"` `"Check your pay"` card passes `role: profile.jobTitle` into `account.consumer.home.what-next.check-pay.body` and links to `buildConsumerSalaryRoute({ ...profile, country: 'uk' })`.
- **`app/components/Account/NowWhatCta.vue` + `app/pages/salary/[title]/[country]/[[location]].vue` + `shared/utils/consumerAccount.ts`:**
  - Extend `ConsumerProfilePrefill` with `matchedRole?: string`.
  - Pass `:title="searchTitle || displayTitle"`, `:soc-code="isGenericFallback ? undefined : matchedIdCode"`, and `:matched-role="isGenericFallback ? undefined : matchedTitle || undefined"` from the salary results page into `AccountNowWhatCta`, so onboarding pre-fills `title` with what the visitor searched (`"Software Engineer"`) and pre-fills the Matched role card with `"Programmers and software development professionals"` + `"SOC 2134"`.

### 6. Saved-CV suggested name fallback (`server/api/account/cv/confirm.post.ts`)

- **Decision:** Keep `profile?.jobTitle` (falling back to `profile?.matchedRole` if `jobTitle` is null) in `proposeCvTitle(response.anonymisedText, profile?.jobTitle ?? profile?.matchedRole)`.
- **Rationale:** When a CV has no top-line job title, `proposeCvTitle` caps names at 60 characters (`CV_SAVED_NAME_MAX`). Users recognise their CV by their own title (`"Senior Platform Engineer"`), whereas many ONS SOC unit group names exceed 60 characters or contain statistical suffixes like `"n.e.c."`.

## Risks / Trade-offs

- **[Editing the title can leave a stale match]** → A user who changes "Nurse" to "Accountant" in Settings must not keep the old group by accident. Mitigation: the match is kept but flagged (`matchNeedsConfirm`), and save is blocked behind a one-click confirmation in the inline list, so the match is never silently stale and never silently lost.
- **[Algolia `job_titles` vs `uk_job_groups` availability in mocked e2e]** → `e2e/consumer-profile.spec.ts` aborts `algolia.net` by default. Mitigation: `suggestRoleGroups` uses `Promise.allSettled` so `/api/engine/match-title` mocks still work standalone, and new e2e tests mock `algolia.net` (`job_titles` and `uk_job_groups` responses) to test typing suggestions, picking without overwriting, and changing the matched role via the `"Change"` list.
- **[i18n copy pending Josh's review]** → All new/changed visible strings in `en-GB` and `en-US` (`account.json`) use `[JOSH_WORDING: ...]` placeholders (except approved copy from the mockups/existing specs), keeping `pnpm lint:i18n` in lockstep.
