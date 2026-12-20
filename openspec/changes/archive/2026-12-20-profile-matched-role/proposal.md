<!-- cspell:ignore mockups testid testids -->

# Proposal

## Why

In the consumer profile (`app/components/Account/ProfileForm.vue` and `server/utils/consumer/account.ts`), users type a job title and pick from autocomplete, and the server discards their wording and stores only the ONS SOC unit group name (`uk_job_groups.group_name`) in `jobTitle`. A user who typed `"Senior Platform Engineer"` loses that title and sees `"Programmers and software development professionals"` everywhere; separating the user's free-text job title from the matched SOC unit group (`"Matched role"`) keeps their real title while preserving exact SOC-based pay comparisons.

## What Changes

- **Free-text job title + server-verified matched role (`shared/utils/consumerAccount.ts`, `server/utils/consumer/account.ts`, `server/api/account/index.patch.ts`):**
  - Keep `ConsumerAccountProfile.jobTitle` as the user's free-text job title (trimmed, inner whitespace runs collapsed, 2–100 characters, containing at least one letter or digit, and free of control characters) via a new `normalizeConsumerJobTitle` helper, and add `matchedRole: string | null` for the matched SOC unit group's official name (`uk_job_groups.group_name`).
  - Extend `ConsumerProfilePatch` to accept `jobTitle?: string | null` alongside `socCode?: string | null` (the server continues to derive `matchedRole` exclusively from `uk_job_groups/{socCode}` and never accepts `matchedRole` from the client).
  - Require `jobTitle`, `socCode`, `matchedRole`, `salary`, and `location` in `isConsumerProfileComplete(profile)`.
  - Preserve backwards compatibility on read (`toProfile`) for any legacy 1b document that has `socCode` without `matchedRole` (falling back to `jobTitle`), with no production migration required (`consumer_accounts` currently holds 0 production documents).
- **Profile form suggestions, Matched role box, and inline "Change" list (`app/components/Account/ProfileForm.vue`, `app/composables/useJobAutocomplete.ts`, `app/composables/useJobDictionary.ts`):**
  - Replace `AmIInputAutocomplete` on the Job title field with a free-text `<input>` (`maxlength="100"`) whose suggestions dropdown (driven by `job_titles` via `useJobAutocomplete`) displays matching role groups (`group_name` + `SOC <code>`) and sets `socCode` + `matchedRole` **without** overwriting the user's typed `title`.
  - Add the **"Matched role"** card below the job title showing `matchedRole` and `SOC <code>` with a **"Change"** button (`docs/user-login-feature/private/mockups/settings.html`).
  - Replace `<LazyModalAmbiguity>` in `ProfileForm.vue` with the inline **"Change"** list below the Matched role card (keeping `<LazyModalAmbiguity>` unchanged for `BaseSearchForm.vue`). Clicking **"Change"** lists the closest role groups (reusing `useJobDictionary` + `job_titles` + `uk_job_groups` search) and includes a search box for other `uk_job_groups` groups. Submitting **Save profile** with an unpicked title runs `useJobDictionary().resolveJobId`; an `'ambiguous'` result (>1 option) or `'unmapped'`/`'error'` result opens that same inline **"Change"** list automatically instead of a modal. A matched role (`socCode`) remains required to save.
  - Editing the job title keeps the existing matched role but asks whether it still applies: once the title differs from the one the match was made for, the Matched role box shows a "still the right match?" note with **Keep** and **Change**, and saving before they answer opens the inline **"Change"** list with the current match at the top marked "Current" (one click keeps it).
- **Account home summary & "Check your pay" link (`app/pages/account/index.vue`, `app/helpers/utility.ts`):**
  - Update `/account`'s profile summary card (`docs/user-login-feature/private/mockups/account-home.html`) to display `profile.jobTitle` as the headline under `"Job title"`, with a `"Matched role"` badge, `profile.matchedRole`, and `SOC {{ profile.socCode }}` beneath it, and use `profile.jobTitle` in the `"What next"` `"Check your pay"` card copy.
  - Keep `buildConsumerSalaryRoute` slugifying the typed `jobTitle` (with `matchedRole` as fallback only when `slugify(jobTitle)` is empty, e.g. non-Latin scripts) and passing `q` + `gov_id: socCode` + `compare: salary`.
- **Result-page onboarding prefill (`shared/utils/consumerAccount.ts`, `app/components/Account/NowWhatCta.vue`, `app/pages/salary/[title]/[country]/[[location]].vue`):**
  - Extend `ConsumerProfilePrefill` with `matchedRole?: string` so `"Now what?"` carries the visitor's searched title (`searchTitle || displayTitle`) as `title` and the resolved group name (`matchedTitle`) as `matchedRole` alongside `socCode`, without overwriting their searched title in onboarding.
- **Saved-CV fallback (`server/api/account/cv/confirm.post.ts`):**
  - Keep `profile?.jobTitle` (falling back to `profile?.matchedRole` if `jobTitle` is absent) as the fallback passed to `proposeCvTitle`, so suggested saved-CV names use the user's real job title rather than an ONS category name.
- **i18n & tests:**
  - Add/update all user-facing strings in `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json` in lockstep (`[JOSH_WORDING: …]` for unapproved copy), update unit tests (`shared/utils/tests/`, `server/utils/consumer/tests/`, `server/api/account/tests/`, `app/composables/tests/`, `app/helpers/tests/`) to ≥80% per-file coverage, and update/add mocked Playwright e2e coverage in `e2e/consumer-profile.spec.ts` and `e2e/support/consumerCv.ts`.

## Scope

- UK-only consumer profile (`country: 'uk'`), strictly gated behind `consumerAccountsEnabled` (`AGENTS.md` §7).
- `shared/utils/consumerAccount.ts` types, constants, `normalizeConsumerJobTitle`, and `isConsumerProfileComplete`.
- `server/utils/consumer/account.ts` read fallback and `resolveProfileUpdate` validation/persistence; `server/api/account/index.patch.ts` and `server/api/account/cv/confirm.post.ts`.
- `app/composables/useJobAutocomplete.ts`, `app/composables/useJobDictionary.ts`, `app/composables/useConsumerAccount.ts`, `app/helpers/utility.ts`.
- `app/components/Account/ProfileForm.vue`, `app/components/Account/NowWhatCta.vue`, `app/pages/salary/[title]/[country]/[[location]].vue`, `app/pages/account/index.vue`.
- `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json`.
- Unit tests and mocked Playwright e2e tests.

## Non-goals

- **US consumer profiles:** Deferred beyond launch (`country` stays `'uk'`).
- **Firestore production data migration:** Verified `consumer_accounts` currently contains `0` documents in production; no migration script is needed or included.
- **Salary/jobs search ambiguity modal (`app/components/BaseSearchForm.vue` / `app/components/Modal/Ambiguity.vue`):** `BaseSearchForm.vue` keeps `LazyModalAmbiguity` unchanged.
- **CV AI reading profile prefill:** No automatic profile prefill from a saved CV's AI read (deferred to Phase 3/4).
- **Pre-existing backlog items** (`docs/user-login-feature/BACKLOG.md` such as `AmIInputAutocomplete` clear button accessibility): Out of scope for this change.

## Capabilities

### New Capabilities

<!-- None: this refines the existing consumer-profile capability. -->

### Modified Capabilities

- `consumer-profile`: Separate the free-text `jobTitle` from the server-verified `matchedRole` (`uk_job_groups.group_name` + `socCode`) in `consumer_accounts/{uid}` and `PATCH /api/account`, update `/account` onboarding and `/account/settings` Profile form to keep the typed title, show the Matched role box with its inline `"Change"` list (replacing the ambiguity modal), update `/account` profile summary to display both, and update onboarding prefill from `"Now what?"`.

## Impact

- **New runtime dependencies:** None.
- **Modified shared/server files:** `shared/utils/consumerAccount.ts`, `server/utils/consumer/account.ts`, `server/api/account/cv/confirm.post.ts` (and `server/api/account/index.patch.ts` delegates to `updateConsumerProfile`).
- **Modified app files:** `app/components/Account/ProfileForm.vue`, `app/components/Account/NowWhatCta.vue`, `app/pages/salary/[title]/[country]/[[location]].vue`, `app/pages/account/index.vue`, `app/composables/useJobAutocomplete.ts`, `app/composables/useJobDictionary.ts`, `app/composables/useConsumerAccount.ts`, `app/helpers/utility.ts`.
- **Modified i18n & tests:** `i18n/locales/en-GB/account.json`, `i18n/locales/en-US/account.json`, `shared/utils/tests/consumerAccount.spec.ts`, `server/utils/consumer/tests/account.spec.ts`, `server/api/account/tests/account.spec.ts`, `server/api/account/cv/tests/cv.spec.ts`, `app/composables/tests/useJobAutocomplete.spec.ts`, `app/composables/tests/useJobDictionary.spec.ts`, `app/composables/tests/useConsumerAccount.spec.ts`, `app/helpers/tests/utility.spec.ts`, `e2e/consumer-profile.spec.ts`, `e2e/support/consumerCv.ts`.
- **Firestore rules / indexes:** Unchanged (`consumer_accounts` remains server-only `allow read, write: if false;` in `firestore.rules`).
