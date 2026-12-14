<!-- cspell:ignore tickbox hmac -->

> **Review decisions (2026-12-14), overriding anything below that reads differently:**
>
> - No delete-and-rejoin record in 1b: no `consumer_perk_claims` collection, no `PERK_HASH_PEPPER`, no email hash. It comes in 5a, when there are perks to protect.
> - `DELETE /api/account` checks whether the login must be kept **before** deleting anything; a failed check deletes nothing (opaque 503, safe to retry).
> - The new privacy-policy passages render only while `consumerAccountsEnabled` is on, so `[JOSH_WORDING]` drafts never show on the live page.
> - The Resend processor line was fixed on main separately (2026-12-14), so 1b doesn't change it.
> - 1a is archived at `openspec/changes/archive/2026-12-13-consumer-auth/` and its specs are in `openspec/specs/consumer-auth/`.

## Why

Sub-phase **1a** (`openspec/changes/consumer-auth/`) builds the authentication foundation and minimal `consumer_accounts/{uid}` shell, leaving `/account/*` unlinked from the public site until the consumer profile fields, GDPR account deletion, and updated privacy disclosures exist. Sub-phase **1b** completes Phase 1 (`docs/user-login-feature/user-login-feature.md`) so a UK visitor can go from a salary result page via the "Now what?" call to action to a logged-in account with their annual salary, SOC-normalised job title, UK location, and optional pay-data consent saved, and can permanently delete their consumer account in line with UK GDPR.

## What Changes

- **Feature switch gating (continuing 1a's `consumerAccountsEnabled` contract):**
  - All new 1b UI (the "Now what?" CTA on UK `/salary/**` pages and the header auth links) and deletion endpoint (`DELETE /api/account`) sit behind `runtimeConfig.public.consumerAccountsEnabled` (added by `consumer-auth`). With the switch off, production shows zero new consumer UI and `/api/account/**` continues to return `404` via `requireConsumerAccountsEnabled()` (added by `consumer-auth`).
  - Turning `NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED=true` in production remains Josh's final rollout step. Because `/salary/**` is ISR/SWR-cached (`swr: DAY_IN_S` = 24 hours in `nuxt.config.ts`) and bakes `runtimeConfig.public` into the cached payload, deploying the env var change (or purging the SWR cache) ensures already-cached result pages pick up the enabled switch immediately rather than waiting up to 24 hours.
- **Consumer profile fields on `consumer_accounts/{uid}` (added by `consumer-auth`):**
  - `country` remains fixed to `'uk'` at launch (Platform decision 7).
  - Adds `salary` (`number | null`, annual GBP `> 0` and `<= 10_000_000`, matching `server/utils/api/handlers/benchmark.ts` and `BaseSearchForm.vue`'s annual input), `jobTitle` (`string | null`, canonical UK SOC 2020 occupation group title from `uk_job_groups/{socCode}.group_name`), `socCode` (`string | null`, 4-digit UK SOC 2020 code verified against `uk_job_groups`), `location` (`string | null`, canonical UK area name), `locationGss` (`string | null`, ONS GSS code), `payDataConsent` (`boolean`, default `false`), and `payDataConsentAt` (`string | null`).
  - Reuses the site's existing role and location lookups: `app/composables/useJobAutocomplete.ts` (Algolia `job_titles` `country:UK`), `app/composables/useJobDictionary.ts` (`/api/engine/match-title` + Algolia `uk_job_groups`), `app/components/Modal/Ambiguity.vue`, and `app/components/Modal/SalaryConverter.vue` on the client; `uk_job_groups/{socCode}` and `resolveUkLocation` (`shared/utils/ukGeo.ts`) on the server (resolving UK place names, outcodes, and postcodes to area name + GSS code without storing raw postcodes).
  - **Optional pay-data consent tickbox:** uses the spec's exact wording (`"Add my anonymised data to help others check their pay."`), unticked by default, visually separate from any required tickbox, labelled `"Optional"`, and changeable later in `/account/settings`. Stores `payDataConsent` and `payDataConsentAt`. In 1b, nothing flows into any shared benchmark dataset or API (Platform decision 1).
- **Profile UX placement (building on `app/pages/account/index.vue` and `app/pages/account/settings.vue`, added by `consumer-auth`):**
  - `/account` shows a "Complete your profile" prompt (including salary, job title → SOC, location, and the optional pay-data consent tickbox) when profile fields are incomplete, and displays a concise profile summary once saved.
  - `/account/settings` provides full editing of display name, salary, job title → SOC, location, and the optional pay-data consent tickbox, alongside password reset, sign-out, and account deletion.
- **"Now what?" CTA on cached `/salary/**` result pages (`app/pages/salary/[title]/[country]/[[location]].vue`):**
  - Renders inside `<ClientOnly>` after hydration (Platform decision 4; `CODE_STANDARDS.md` §2), keeping SSR HTML identical for every visitor regardless of sign-in state, query string, or host.
  - Shown on UK results only, decided strictly from `route.params.country` (`country === 'UK'`), never the request host.
  - Signed-out visitors see a prompt to create a free account (`/account/signup`, pre-filling searched role/location/salary into `useConsumerAccount` client state without exposing salary in URLs or analytics); signed-in visitors see a link to `/account`.
- **Consumer header links (`app/layouts/default.vue` and `app/components/AmI/NavBar.vue`):**
  - Rendered inside `<ClientOnly>`, behind `consumerAccountsEnabled`, using `useCurrentUser()` (`CODE_STANDARDS.md` §3).
  - Hidden when `locale === 'en-US'` (matching `NavBar.vue`'s existing `/explorer` rule, keeping cached routes host-blind while hiding UK-only account links on `.com` and `/salary/*/usa` pages) and when an admin session is active (`isAdmin`).
  - Shows **Log in** (`/account/login`) and **Sign up** (`/account/signup`) when signed out, and **My account** (`/account`) and **Sign out** when signed in (desktop header and mobile drawer).
- **UK GDPR account deletion & delete-and-rejoin perk guard (`DELETE /api/account`):**
  - Requires explicit confirmation and recent password re-authentication (`reauthenticateWithCredential` on client + `auth_time` freshness check on server).
  - Deletes `consumer_accounts/{uid}` and every nested sub-collection recursively via `db.recursiveDelete(...)`.
  - Deletes the Firebase Auth user (`getAuth().deleteUser(uid)`) **only** when no Benchmark My Role developer account (`api_accounts/{uid}`) and no admin role (neither `customClaims.admin === true` nor `users/{uid}` `role === 'admin'`) is attached (Platform decision 3); otherwise keeps the Firebase login intact and signs the user out of Am I Underpaid.
  - **Delete and re-join perk protection:** retains an HMAC-SHA256 hash of the normalised verified email keyed with a new private runtime secret (`perkHashPepper` / `PERK_HASH_PEPPER`) in a new server-only Firestore collection (`consumer_perk_claims/{emailHash}`) holding only boolean perk-claim flags (`signupCreditsGranted`, `firstCvReadUsed`, `juniorOfferUsed`) and timestamps — zero raw email, UID, or profile data — so Phases 2b and 5a can enforce one-per-verified-email sign-up perks without keeping personal profile data.
- **Privacy policy updates (`app/pages/privacy-policy.vue`, `i18n/locales/*/privacy-policy.json`):**
  - Updates section 1 (`collection`) for optional consumer accounts (while keeping salary searches anonymous).
  - Broadens Resend in section 3 (`processors.list.resend`) from developer billing emails to account emails on both sites.
  - Adds a dedicated consumer accounts section disclosing what is stored and why, optional pay-data consent and future anonymised benchmarks (`Data and privacy`), and account deletion (including the one-way email fingerprint kept for sign-up promos and conditional Firebase login retention).
  - Uses `[JOSH_WORDING: ...]` placeholders for all personal-data passages (never final legal copy), flagged for Josh and qualified review before launch (`docs/user-login-feature/user-login-feature.md`).

## Scope

Sub-phase **1b** from `docs/user-login-feature/user-login-feature.md` plus the header-link follow-up deferred from 1a: privacy policy updates for consumer accounts and Resend, consumer profile fields (`country`, `salary`, `jobTitle` + `socCode`, `location` + `locationGss`, `payDataConsent` + `payDataConsentAt`), `/account` onboarding and `/account/settings` profile/consent editing, post-hydration "Now what?" CTA on UK `/salary/**` pages, header auth links on UK pages, UK GDPR account deletion (`DELETE /api/account`), and the `consumer_perk_claims` HMAC retention foundation for delete-and-rejoin.

## Non-goals

- **Turning `consumerAccountsEnabled` on in production:** Remains Josh's rollout step after final copy/legal check and deployment.
- **Feeding user submissions into live benchmarks or API:** Nothing submitted in 1b flows into website averages or `api.benchmarkmyrole.com/v1/*` (Platform decision 1).
- **Phase 2–8 features:** CV file upload/stripping/AI extraction (Phase 2), confirm form and CV score (Phase 3), full dashboard widgets (Phase 4), Stripe credits, bundles, and promo grant issuance (Phase 5 — 1b stores only the perk-claim retention structure, not credit balances or grants), AI depth settings (Phase 5b), and My Next Move tools (Phases 6–8).
- **USA consumer accounts:** Consumer accounts and header/result CTAs remain UK-only at launch (Platform decision 7).

## Capabilities

### New Capabilities

- `consumer-profile`: UK consumer profile fields (annual salary, SOC-normalised job title, UK location + GSS code, optional pay-data consent), `/account` onboarding and `/account/settings` editing, post-hydration "Now what?" CTA on cached UK `/salary/**` pages, UK-scoped header auth links inside `<ClientOnly>`, and UK GDPR account deletion with conditional Firebase Auth retention and HMAC-SHA256 perk-claim preservation.

### Modified Capabilities

- `privacy-disclosures`: Updates section 1 (consumer accounts alongside anonymous search), section 3 (Resend covers account emails on both sites), and adds the consumer accounts privacy section covering stored profile data, deletion, perk-claim email fingerprint retention, and optional pay-data consent for future anonymised benchmarks (using `[JOSH_WORDING]` placeholders pending qualified review).
- `firestore-rules`: Adds explicit server-only `allow read, write: if false` rules for `consumer_perk_claims/{emailHash}` alongside existing server-only collections.

## Impact

- **New runtime dependencies:** None. Reuses existing `firebase-admin`, `vuefire`, `algoliasearch`, `shared/utils/ukGeo.ts`, `@upstash/redis`, and `@nuxtjs/i18n`.
- **New files:**
  - `server/utils/consumer/perkClaims.ts` (+ `server/utils/consumer/tests/perkClaims.spec.ts`)
  - `server/api/account/index.delete.ts` (+ tests in `server/api/account/tests/delete.spec.ts`)
  - `app/components/Account/ProfileForm.vue`, `app/components/Account/NowWhatCta.vue`, `app/components/Account/DeleteAccountModal.vue`
  - `e2e/consumer-profile.spec.ts`
- **Modified files (including contracts added by `consumer-auth`):**
  - `nuxt.config.ts` (adds `perkHashPepper: process.env.PERK_HASH_PEPPER` to private `runtimeConfig`)
  - `.env.example` (documents `PERK_HASH_PEPPER=""`)
  - `scripts/dev-emulated.ts` (+ `scripts/tests/dev-emulated.spec.ts`) — sets dev-only `NUXT_PERK_HASH_PEPPER` fallback in `emulatorEnv`
  - `firestore.rules` (+ `tests/firestore.spec.ts`) — server-only `consumer_perk_claims` rules
  - `shared/utils/consumerAccount.ts` (added by `consumer-auth`) (+ `shared/utils/tests/consumerAccount.spec.ts`) — profile fields, salary/SOC/location validation helpers, `isConsumerProfileComplete`
  - `server/utils/consumer/account.ts` (added by `consumer-auth`) (+ `server/utils/consumer/tests/account.spec.ts`) — `delete` IP rate-limit bucket, `requireRecentConsumer`, profile field validation/resolution (`uk_job_groups`, `resolveUkLocation`), `updateConsumerProfile`, `deleteConsumerAccount`
  - `server/api/account/index.post.ts`, `index.get.ts`, `index.patch.ts` (added by `consumer-auth`) (+ `server/api/account/tests/account.spec.ts`)
  - `app/composables/useConsumerAccount.ts` (added by `consumer-auth`) (+ `app/composables/tests/useConsumerAccount.spec.ts`) — `updateProfile`, `deleteAccount`, `profilePrefill` state
  - `app/pages/account/index.vue`, `app/pages/account/settings.vue`, `app/pages/account/signup.vue` (added by `consumer-auth`)
  - `app/pages/salary/[title]/[country]/[[location]].vue` — `<ClientOnly>` "Now what?" CTA for UK results
  - `app/layouts/default.vue`, `app/components/AmI/NavBar.vue` — `<ClientOnly>` header auth links behind `consumerAccountsEnabled` and `locale !== 'en-US'`
  - `app/pages/privacy-policy.vue`, `i18n/locales/en-GB/privacy-policy.json`, `i18n/locales/en-US/privacy-policy.json`
  - `i18n/locales/en-GB/account.json`, `i18n/locales/en-US/account.json`, `i18n/locales/en-GB/navbar.json`, `i18n/locales/en-US/navbar.json`
- **Pre-flight & rollout:**
  - Pre-flight check on `api_accounts`, `users`, and Firebase Auth custom claims structure before implementing irreversible `DELETE /api/account` (`CODE_STANDARDS.md` §10).
  - Qualified legal/privacy review of the updated privacy policy before flipping `NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED=true` in production.
  - `PERK_HASH_PEPPER` generated and set in Vercel production env vars before rollout, and Vercel deployment/SWR purge executed when flipping `NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED=true`.
