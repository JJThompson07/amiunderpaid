<!-- cspell:ignore ccount tickbox hmac centered -->

> **Review decisions (2026-12-14), overriding anything below that reads differently:**
>
> - No delete-and-rejoin record in 1b: no `consumer_perk_claims` collection, no `PERK_HASH_PEPPER`, no email hash. It comes in 5a, when there are perks to protect.
> - `DELETE /api/account` checks whether the login must be kept **before** deleting anything; a failed check deletes nothing (opaque 503, safe to retry).
> - The new privacy-policy passages render only while `consumerAccountsEnabled` is on, so `[JOSH_WORDING]` drafts never show on the live page.
> - The Resend processor line was fixed on main separately (2026-12-14), so 1b doesn't change it.
> - 1a is archived at `openspec/changes/archive/2026-12-13-consumer-auth/` and its specs are in `openspec/specs/consumer-auth/`.

## Context

See [proposal.md](proposal.md) for the motivation and 1b scope. Sub-phase **1b** builds directly on the contracts introduced by sub-phase **1a** (`openspec/changes/consumer-auth/`) and existing repo infrastructure verified against the codebase:

- **1a Foundation (added by `consumer-auth`):**
  - `runtimeConfig.public.consumerAccountsEnabled` (`NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED`, off in production, on in `pnpm dev` / `E2E=true`), enforced on the server by `server/middleware/consumer-account-gate.ts` and `requireConsumerAccountsEnabled()` in `server/utils/consumer/account.ts`, and on the client by `app/middleware/consumer-enabled.ts`.
  - `consumer_accounts/{uid}` Firestore collection (server-only in `firestore.rules` with `allow read, write: if false`), storing `displayName` (`string | null`), `country` (`'uk'`), `createdAt`, `updatedAt`. `displayName` is never written to Firebase Auth `user.displayName`.
  - `shared/utils/consumerAccount.ts` (`ConsumerCountry`, `ConsumerAccountProfile`, `normalizeDisplayName`, `safeAccountRedirect`), `server/utils/consumer/account.ts` (`CONSUMER_ACCOUNTS_COLLECTION`, `CONSUMER_IP_LIMITS`, `requireConsumer`, `limitConsumerByIp`, `defineConsumerHandler`, `getConsumerAccount`, `createConsumerAccount`, `updateConsumerDisplayName`), `server/api/account/index.get.ts`, `index.post.ts`, `index.patch.ts`.
  - `app/composables/useConsumerAccount.ts` (`useCurrentUser()` reactivity, `useState<ConsumerAccountProfile | null>('consumerProfile', () => null)`), `app/middleware/consumer.ts`, `app/pages/account/login.vue`, `signup.vue`, `index.vue`, `settings.vue`.
- **Existing role, location, salary, and caching patterns verified in the codebase:**
  - **Role / SOC lookup:** `app/composables/useJobAutocomplete.ts` (`fetchUKTitles`) queries Algolia `job_titles` (`filters: 'country:UK'`, `hitsPerPage: 100`) and populates `labelToIdMap` (`"Title (Group)"` → `hit.soc`). `app/composables/useJobDictionary.ts` (`resolveJobId`) calls `GET /api/engine/match-title` (which queries Firestore `uk_job_groups` via `findSynonymMatches` in `server/utils/engine/resolveRole.ts`) and falls back to Algolia `uk_job_groups`, returning `'exact'`, `'ambiguous'`, `'unmapped'`, or `'error'`. `app/components/Modal/Ambiguity.vue` lets the user pick a canonical SOC group (`id_code`, `group_name`).
  - **Location lookup:** `app/composables/useJobAutocomplete.ts` (`fetchUKLocations`) queries Algolia `regional_salary_benchmarks` facet values (`location`, `filters: 'country:UK'`). On the server, `shared/utils/ukGeo.ts` (`resolveUkLocation`, backed by `shared/data/uk-geo.json` ~120 KB — explicitly server-only, never imported in `app/**`) synchronously resolves any UK place name, county/unitary, outcode, or full postcode to `{ name, gss, level, ctyuaGss, regionGss, regionName }`.
  - **Salary input & range:** `app/components/BaseSearchForm.vue` takes annual pay via `AmIInputGeneric` (`type="number"`, `prefix="£"`, `periodOptions: [{ label: '/ yr', value: 'year' }]`) alongside `LazyModalSalaryConverter` (`app/components/Modal/SalaryConverter.vue`, converting `/ hr`, `/ day`, `/ wk` into annual pay). `server/utils/api/handlers/benchmark.ts` sets `MAX_SALARY = 10_000_000` (`> 0 && <= 10_000_000`).
  - **Cached `/salary/**` page (`nuxt.config.ts` & `app/pages/salary/[title]/[country]/[[location]].vue`):** Production route rules set `'/salary/**': { swr: DAY_IN_S, ssr: true }` (`DAY_IN_S = 86400`). Per `CODE_STANDARDS.md` §2 and Platform decisions 4 & 7, `/salary/**` renders must be host-blind, query-blind, and auth-blind in SSR HTML; anything per-visitor (such as `?compare=` or auth state) renders only after hydration inside `<ClientOnly>`, and country checks come strictly from `route.params.country` (via `useLocationEngine()`'s `country` computed).
  - **Header & locale (`app/layouts/default.vue`, `app/components/AmI/NavBar.vue`, `app/middleware/domain-routing.global.ts`):** `app/layouts/developer.vue` places `<ClientOnly>` auth links in the top header using `useCurrentUser()`. On amiunderpaid, `domain-routing.global.ts` sets `locale` from `route.params.country` / `route.meta.country` on country-scoped/cached pages and from hostname on uncached pages. `AmI/NavBar.vue` already gates UK-only `/explorer` on `locale.value === 'en-US'` so US pages hide UK-only links without reading the host on cached routes.
  - **Admin roles & developer accounts:** Admin status lives in **both** Firebase Auth custom claims (`decodedToken.admin === true`, checked by `verifyAdmin` in `server/utils/firebase.ts`) and `users/{uid}` (`role: 'admin'`, written by `server/api/admin/grant-admin.post.ts` and `scripts/grant-admin.ts`, read by `useUserRole()`). Developer accounts live in `api_accounts/{uid}` (`server/utils/api/plans.ts`).
  - **HMAC secrets pattern:** `server/utils/api/keys.ts` (`hashKey`) computes `createHmac('sha256', secret).update(...).digest('hex')` using `useRuntimeConfig().apiKeyPepper` (`API_KEY_PEPPER`), failing closed with `500` when unset.

## Goals / Non-Goals

**Goals:**

- Extend `consumer_accounts/{uid}` and `/api/account` (`GET`, `POST`, `PATCH`) with UK-only launch profile fields (`salary`, `jobTitle`, `socCode`, `location`, `locationGss`, `payDataConsent`, `payDataConsentAt`).
- Reuse `useJobAutocomplete`, `useJobDictionary`, `ModalAmbiguity`, `ModalSalaryConverter`, `uk_job_groups`, and `resolveUkLocation` so consumer profiles match the benchmark engine's exact SOC and UK geography model.
- Provide onboarding completion on `/account` (pre-fillable from `/salary/**` without exposing salary in URLs or GA events) and full editing + deletion on `/account/settings`.
- Render the "Now what?" CTA inside `<ClientOnly>` on UK `/salary/**` pages and UK-scoped header auth links inside `<ClientOnly>` in `default.vue` / `AmI/NavBar.vue`, both strictly behind `consumerAccountsEnabled` and compliant with cached-route rules.
- Implement UK GDPR account deletion (`DELETE /api/account`) with recent password re-authentication, recursive sub-collection deletion, conditional Firebase Auth preservation for developers/admins, and HMAC-SHA256 perk-claim retention (`consumer_perk_claims`).
- Update `privacy-policy.vue` and `i18n/locales/*/privacy-policy.json` with `[JOSH_WORDING: ...]` placeholders covering consumer accounts, optional pay-data consent, deletion + email fingerprint retention, and Resend across both sites.

**Non-Goals:**

- Turning `consumerAccountsEnabled` on in production or purging/redeploying Vercel before Josh's rollout sign-off.
- Sending any user-submitted salary or profile data to live benchmark averages, `api.benchmarkmyrole.com/v1/*`, or any shared dataset in 1b (Platform decision 1).
- CV upload, AI parsing, skills import, CV scoring, credits, Stripe checkout, or My Next Move tools (Phases 2–8).
- Issuing sign-up credits or free CV reads in 1b (1b creates the `consumer_perk_claims` retention structure only; Phases 2b and 5a populate and check the individual perk flags).

## Architecture Layer by Layer

### Layer 1: Runtime Config, Shared Types & Validation (`nuxt.config.ts`, `.env.example`, `scripts/dev-emulated.ts`, `shared/utils/consumerAccount.ts`)

- **`nuxt.config.ts` & `.env.example`:**
  - Add `perkHashPepper: process.env.PERK_HASH_PEPPER` to private `runtimeConfig` (alongside `apiKeyPepper`, `CODE_STANDARDS.md` §§9.1–9.2). Never expose in `runtimeConfig.public` (`server/utils/tests/publicRuntimeConfig.spec.ts` remains protected).
  - Add `PERK_HASH_PEPPER=""` to `.env.example`.
  - In `scripts/dev-emulated.ts` (`emulatorEnv`), default `NUXT_PERK_HASH_PEPPER: env.NUXT_PERK_HASH_PEPPER ?? 'dev-emulator-perk-pepper'` (dev-only emulator convenience, never in `nuxt.config.ts` so production fails closed with `500` when unset).
- **`shared/utils/consumerAccount.ts` (added by `consumer-auth`, extended in 1b):**
  - Constants: `CONSUMER_SALARY_MAX = 10_000_000`, `CONSUMER_LOCATION_MAX = 100`, `SOC_CODE_PATTERN = /^\d{4}$/`.
  - Extend `ConsumerAccountProfile`:
    ```ts
    export type ConsumerAccountProfile = {
      uid: string;
      displayName: string | null;
      country: ConsumerCountry;
      salary: number | null;
      jobTitle: string | null;
      socCode: string | null;
      location: string | null;
      locationGss: string | null;
      payDataConsent: boolean;
      payDataConsentAt: string | null;
      createdAt: string;
      updatedAt: string;
    };
    ```
  - Helpers (unit-tested in `shared/utils/tests/consumerAccount.spec.ts`):
    - `normalizeConsumerSalary(value: unknown): number | null`: accepts finite `number` (not `NaN`/`Infinity`, not boolean/string) strictly `> 0 && <= CONSUMER_SALARY_MAX`, rounded to integer GBP (`Math.round(value)`), returning `null` for invalid inputs.
    - `isValidSocCode(value: unknown): value is string`: `typeof value === 'string' && SOC_CODE_PATTERN.test(value.trim())`.
    - `normalizeLocationInput(value: unknown): string | null`: trims string, rejects control chars or empty/`> 100`-char strings.
    - `isConsumerProfileComplete(profile: ConsumerAccountProfile | null): boolean`: true when `profile !== null && profile.salary !== null && profile.socCode !== null && profile.jobTitle !== null && profile.location !== null`.

### Layer 2: Firestore Collections & Security Rules (`firestore.rules`, `tests/firestore.spec.ts`)

- **`consumer_accounts/{uid}` (added by `consumer-auth`):** retains server-only `allow read, write: if false;` on the document and `/{document=**}`. Existing 1a docs without 1b fields are normalized with defaults (`?? null`, `payDataConsent ?? false`) on read in `getConsumerAccount`.
- **New server-only collection `consumer_perk_claims/{emailHash}`:**
  - Document ID: `createHmac('sha256', pepper).update(normalisedEmail).digest('hex')` where `normalisedEmail = email.trim().toLowerCase()`.
  - Document shape:
    ```json
    {
      "signupCreditsGranted": false,
      "firstCvReadUsed": false,
      "juniorOfferUsed": false,
      "deletedAt": "2026-12-13T12:00:00.000Z",
      "updatedAt": "2026-12-13T12:00:00.000Z"
    }
    ```
  - Stores **zero** email, UID, display name, or profile fields.
  - **`firestore.rules`:** add `match /consumer_perk_claims/{emailHash} { allow read, write: if false; }` alongside `consumer_accounts` and `api_accounts`, tested in `tests/firestore.spec.ts` for owner, another user, admin, and unauthenticated clients.

### Layer 3: Server Utilities & API Routes (`server/utils/consumer/`, `server/api/account/`)

- **`server/utils/consumer/perkClaims.ts`** (mirrors `server/utils/api/keys.ts`):
  - `CONSUMER_PERK_CLAIMS_COLLECTION = 'consumer_perk_claims'`.
  - `hashVerifiedEmail(email: string, secret?: string): string`: reads `useRuntimeConfig().perkHashPepper` (throws opaque `500` `'Server configuration error.'` when missing), normalises `email.trim().toLowerCase()`, returns HMAC-SHA256 hex.
  - `recordDeletedAccountPerks(email: string, flags: Partial<PerkClaimFlags>, { db, now }): Promise<void>`: writes/merges into `consumer_perk_claims/{emailHash}` inside a transaction (preserving any existing `true` perk flags using logical OR so re-joining and deleting multiple times can never reset a previously claimed perk), setting `deletedAt` and `updatedAt`.
- **`server/utils/consumer/account.ts` (added by `consumer-auth`, extended in 1b):**
  - Add `delete: 5` to `CONSUMER_IP_LIMITS`.
  - Extend `requireConsumer(event)` return shape (or export `ConsumerAuthContext`) to include `authTime: number | null` (`typeof decoded.auth_time === 'number' ? decoded.auth_time : null`).
  - `RECENT_AUTH_MAX_AGE_SECONDS = 300` (5 minutes). `requireRecentConsumer(event, nowSeconds = Math.floor(Date.now() / 1000))`: runs `requireConsumer(event)` and checks `authTime !== null && nowSeconds - authTime <= RECENT_AUTH_MAX_AGE_SECONDS`; otherwise throws `403` with `data: { reason: 'recent-auth-required' }` and opaque `statusMessage: 'Please confirm your password to continue.'`.
  - `createConsumerAccount` (1a): initialise 1b fields (`salary: null`, `jobTitle: null`, `socCode: null`, `location: null`, `locationGss: null`, `payDataConsent: false`, `payDataConsentAt: null`) on newly created docs.
  - `resolveProfileUpdate(body, existing, { db, now })`: validates and resolves partial updates:
    - Rejects empty objects or disallowed keys (e.g. `country`) with `400`.
    - `displayName`: validated via `normalizeDisplayName` (1a).
    - `salary`: `null` clears to `null`; non-null must pass `normalizeConsumerSalary` (`400` otherwise).
    - `socCode`: `null` clears both `socCode` and `jobTitle` to `null`; non-null must pass `isValidSocCode` and exist in Firestore `uk_job_groups/{socCode}` (`400` if unknown), setting `socCode` and canonical `jobTitle = String(doc.data()?.group_name ?? '').trim()` (falling back to `400` if empty).
    - `location`: `null` clears both `location` and `locationGss` to `null`; non-null must pass `normalizeLocationInput` and resolve via `resolveUkLocation(input)` (`shared/utils/ukGeo.ts`) — throws `400` (`data: { reason: 'invalid-location' }`) when unrecognised, or stores `location: resolved.name` and `locationGss: resolved.gss` (never raw postcodes).
    - `payDataConsent`: must be `boolean` (`400` otherwise); if `payDataConsent !== existing.payDataConsent` or (`payDataConsent === true && existing.payDataConsentAt === null`), updates `payDataConsent` and sets `payDataConsentAt = now.toISOString()`.
  - `deleteConsumerAccount(uid, email, emailVerified, { db, auth, now })`:
    1. Reads `consumer_accounts/{uid}`. If `!doc.exists`, throws opaque `404` (`'Account not found.'`) so non-consumer users can never trigger Auth deletion here.
    2. Reads any perk-claim flags from `doc.data()` (`signupCreditsGranted`, `firstCvReadUsed`, `juniorOfferUsed` — defaulting `false` in 1b until Phases 2b/5a add them). If `email && emailVerified`, calls `recordDeletedAccountPerks(email, flags, { db, now })`.
    3. Recursively deletes `consumer_accounts/{uid}` and every sub-collection via `db.recursiveDelete(db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid))`.
    4. Checks whether Firebase Auth user must be preserved (Platform decision 3):
       - Reads `api_accounts/{uid}` (`exists`), `users/{uid}` (`data()?.role === 'admin'`), and `auth.getUser(uid)` (`customClaims?.admin === true`).
       - Only if **all three** are false, calls `await auth.deleteUser(uid)` and returns `{ deleted: true, authDeleted: true }`; otherwise returns `{ deleted: true, authDeleted: false }`.
- **API routes (`server/api/account/`):**
  - `index.patch.ts` (added by `consumer-auth`): extended from display-name-only to accept any valid partial profile update (`displayName`, `salary`, `socCode`, `location`, `payDataConsent`), keeping `requireConsumerAccountsEnabled()`, `limitConsumerByIp(event, 'update')`, `requireConsumer(event)`, and `defineConsumerHandler`.
  - **New `index.delete.ts` (`DELETE /api/account`):** `requireConsumerAccountsEnabled()` → `limitConsumerByIp(event, 'delete')` → `requireRecentConsumer(event)` → `deleteConsumerAccount(...)` → returns `200 { deleted: true, authDeleted }`. Opaque `401`/`403`/`404`/`429`/`503` errors (`CODE_STANDARDS.md` §§9.3–9.4).

### Layer 4: Client Composable & Pre-fill State (`app/composables/useConsumerAccount.ts`)

- Extend `useConsumerAccount.ts` (added by `consumer-auth`):
  - Keep `useCurrentUser()` for all reactive state (`CODE_STANDARDS.md` §3); `useFirebaseAuth()` only for `reauthenticateWithCredential` + `EmailAuthProvider.credential` + `signOut` + `authStateReady()`.
  - Global `profilePrefill` state via `useState<ConsumerProfilePrefill | null>('consumerProfilePrefill', () => null)` holding `{ title?: string; socCode?: string; location?: string; salary?: number }` captured when clicking the "Now what?" CTA on `/salary/**`. Kept in client memory (`useState`) rather than URL query params so salary never enters the URL bar or analytics (`CODE_STANDARDS.md` §9.8).
  - `updateProfile(patch: ConsumerProfilePatch)`: calls `PATCH /api/account` with Bearer ID token and updates `consumerProfile` state.
  - `deleteAccount(password: string)`: validates non-empty password, calls `reauthenticateWithCredential(user.value, EmailAuthProvider.credential(email, password))`, refreshes ID token (`getIdToken(true)`), calls `DELETE /api/account`, signs out (`firebaseSignOut(auth)`), clears `consumerProfile` and `consumerProfilePrefill`, and returns `{ authDeleted }`.
  - Map `reason` codes (`recent-auth-required`, `invalid-location`) and Firebase re-auth error codes (`auth/invalid-credential`, `auth/wrong-password`, `auth/too-many-requests`, `auth/requires-recent-login`) in `errorMessage(error)`.

### Layer 5: Components & Pages (`app/components/`, `app/pages/`, `app/layouts/`)

- **`app/components/Account/ProfileForm.vue`** (modes: `'onboarding' | 'settings'`):
  - **Job title → SOC field:** `AmIInputAutocomplete` wired to `useJobAutocomplete(ref('UK'), locationRef, titleInput)` (`fetchTitles`), plus `useJobDictionary().resolveJobId` fallback on blur/submit and `LazyModalAmbiguity` (`country="UK"`) if ambiguous or multiple matches exist. Shows the resolved canonical SOC badge (`jobTitle` + `SOC: socCode`) when matched, and clears `socCode` if the user edits the text to an unresolved string until resolved.
  - **Location field:** `AmIInputAutocomplete` wired to `useJobAutocomplete(ref('UK'), locationInput, titleInput)` (`fetchLocations`) for ONS area suggestions while also accepting any typed UK town, city, or postcode (validated and normalised server-side by `resolveUkLocation`).
  - **Salary field:** `AmIInputGeneric` (`type="number"`, `:step="10"`, `prefix="£"`, `icon="Wallet"`, `:params="[{ label: '/ yr', value: 'year' }]"`), plus a helper button opening `LazyModalSalaryConverter` (`country="UK"`, `currency-symbol="£"`).
  - **Optional pay-data consent tickbox:** visually separated card labelled `"Optional"` (`$t('common.optional')`), unticked by default (`false` in onboarding), with the spec's exact wording (`"Add my anonymised data to help others check their pay."` via `$t('account.profile.pay-data-consent.label')`) and a brief helper note explaining it can be changed anytime in settings and isn't shared yet.
  - **Pre-fill support (onboarding):** when mounted with `profilePrefill` (from "Now what?"), pre-populates salary, location, and job title / SOC (resolving `socCode` via `useJobDictionary` if only a title was carried). Clears `profilePrefill` after saving.
- **`app/pages/account/index.vue` (added by `consumer-auth`, extended in 1b):**
  - After `AccountVerifyEmail` and `AccountDisplayNamePrompt` (when `displayName === null`), if `!isConsumerProfileComplete(profile)`, renders the "Complete your profile" card with `<AccountProfileForm mode="onboarding" />`.
  - Once complete, renders the profile summary card (canonical title + SOC code, UK location, annual salary, consent status badge) with an "Edit in settings" link to `/account/settings`.
- **`app/pages/account/settings.vue` (added by `consumer-auth`, extended in 1b):**
  - Adds `<AccountProfileForm mode="settings" />` (editing salary, job title → SOC, location, and toggling the optional pay-data consent tickbox) and a **Danger zone / Delete account** section opening `<AccountDeleteAccountModal>`.
- **`app/components/Account/DeleteAccountModal.vue`:**
  - Explains permanent deletion of consumer data, notes shared BenchmarkMyRole login preservation (if applicable) and retention of the one-way email fingerprint for future promos (`[JOSH_WORDING]` checked), requires password entry, shows loading/error state (including wrong password), and emits/navigates on completion.
- **`app/components/Account/NowWhatCta.vue` & `app/pages/salary/[title]/[country]/[[location]].vue`:**
  - Mounted in `app/pages/salary/[title]/[country]/[[location]].vue` inside `<ClientOnly>`:
    ```vue
    <ClientOnly>
      <AccountNowWhatCta
        v-if="showNowWhatCta"
        :title="matchedTitle || displayTitle"
        :soc-code="matchedIdCode"
        :location="location"
        :salary="userSalary" />
    </ClientOnly>
    ```
    where `showNowWhatCta` checks `useRuntimeConfig().public.consumerAccountsEnabled === true && country.value === 'UK' && !pending.value && (hasGovernmentData.value || hasJobsData.value)`. Note `useLocationEngine()` should expose `matchedIdCode` (or pass `marketData.matchedIdCode`) if available so pre-fill carries the resolved SOC code cleanly.
  - Inside `AccountNowWhatCta.vue`, `useCurrentUser()` switches between:
    - Signed out: "Now what?" headline + summary + "Create free account" CTA (`/account/signup`, storing `profilePrefill` on click) + "Already have an account? Log in" (`/account/login`).
    - Signed in: "Now what?" signed-in card linking to `/account`.
- **Header auth links (`app/layouts/default.vue` & `app/components/AmI/NavBar.vue`):**
  - In `app/layouts/default.vue` `<header>` right-side CTA container, add `<ClientOnly>` block gated on `showConsumerHeaderLinks` (`consumerAccountsEnabled === true && locale.value !== 'en-US' && !isAdmin.value && !isRoleLoading.value`):
    - When `user` is truthy (`useCurrentUser()`): `<NuxtLink to="/account">My account</NuxtLink>` and `<button @click="handleConsumerSignOut">Sign out</button>`.
    - When `user` is null: `<NuxtLink to="/account/login">Log in</NuxtLink>` and `<NuxtLink to="/account/signup">Sign up</NuxtLink>`.
  - In `app/components/AmI/NavBar.vue`, inside the mobile drawer (`safeIsMobile`), render the same `<ClientOnly>` block under the same `consumerAccountsEnabled && locale !== 'en-US' && !isAdmin && !isRoleLoading` guard, closing the drawer on click (`@click="$emit('close')"`).
  - Desktop nav hides the extra auth links inside `default.vue`'s right CTA slot on mobile (or renders them cleanly without overlapping the centered logo/nav — verify layout spacing at `md`/`sm` breakpoints).
- **Privacy Policy (`app/pages/privacy-policy.vue`, `i18n/locales/*/privacy-policy.json`):**
  - Update section 1 (`collection.body.1` / add consumer note), broaden `processors.list.resend.desc` in section 3 to cover account emails on both sites, and add a new Consumer Accounts section (`privacy-policy.consumers.*`, section 6 before Affiliate Disclosure or section 6/7) with `[JOSH_WORDING: ...]` placeholders covering stored profile fields, optional pay-data consent and future anonymised benchmarks (Data and privacy), and deletion (including `consumer_perk_claims` HMAC fingerprint retention and conditional Firebase login retention).

## Decisions

### D1. Server-side validation of SOC (`uk_job_groups`) and UK location (`ukGeo.ts`)

- **Decision:** Client uses `useJobAutocomplete` + `useJobDictionary` + `ModalAmbiguity` to resolve roles and `useJobAutocomplete` for location suggestions; `PATCH /api/account` validates `socCode` against `uk_job_groups/{socCode}` (deriving canonical `jobTitle`) and resolves `location` via `resolveUkLocation` (`shared/utils/ukGeo.ts`, storing canonical `location` name + `locationGss`).
- **Rationale:** Keeps the 120 KB `uk-geo.json` lookup strictly server-only (`shared/utils/ukGeo.ts` comment), guarantees every stored profile has a valid ONS SOC code and GSS geography without saving raw postcodes or street addresses, and reuses existing ambiguity UI rather than inventing a new picker.
- **Alternative rejected:** Accepting arbitrary free-text job titles/locations without SOC/GSS resolution, or restricting locations strictly to Algolia's `regional_salary_benchmarks` facets (which omits many UK towns and all postcodes).

### D2. Pre-fill `/account` onboarding via `useState` instead of `?salary=` query params

- **Decision:** Clicking "Now what?" on `/salary/**` writes `{ title, socCode, location, salary }` into `useState('consumerProfilePrefill')` before navigating to `/account/signup` / `/account`.
- **Rationale:** Avoids putting the visitor's salary into URLs, browser history, server logs, or redirect parameters (`CODE_STANDARDS.md` §9.8). If a visitor opens `/account/signup` directly without clicking from a result page, they simply fill the onboarding form on `/account`.
- **Alternative rejected:** Passing `?salary=...` in URL query strings across `/account/signup` → `/account/login` → `/account`.

### D3. Gate UK-only consumer header links via `locale !== 'en-US'` inside `<ClientOnly>`

- **Decision:** Render header auth links inside `<ClientOnly>` only when `consumerAccountsEnabled === true && locale !== 'en-US' && !isAdmin && !isRoleLoading`.
- **Rationale:** Mirrors `AmI/NavBar.vue`'s existing `/explorer` pattern (line 180). On cached `/salary/**` and `/jobs/**` routes, `domain-routing.global.ts` sets `locale` from `route.params.country` (`uk` → `en-GB`, `usa` → `en-US`), so cached HTML remains 100% host-blind (`CODE_STANDARDS.md` §2) while US visitors on `.com` and `/salary/*/usa` never see UK-only account links that would bounce them to `.co.uk`.
- **Alternative rejected:** Reading `useRequestURL().host` (breaks ISR/SWR host-blindness) or showing links on `.com` (creates a confusing cross-domain bounce for US visitors).

### D4. Two-step GDPR account deletion with conditional Auth deletion and HMAC perk preservation

- **Decision:** Require client-side `reauthenticateWithCredential` + server-side `auth_time` freshness check (`<= 300s`), record an HMAC-SHA256 hash (`perkHashPepper`) of the verified email with claimed-perk flags in server-only `consumer_perk_claims`, run `db.recursiveDelete` on `consumer_accounts/{uid}`, and call `getAuth().deleteUser(uid)` only when neither `api_accounts/{uid}`, `users/{uid}.role === 'admin'`, nor `customClaims.admin === true` is present.
- **Rationale:** Enforces Platform decision 3 across both admin storage locations (`users/{uid}` and custom claims) and developer accounts (`api_accounts/{uid}`), prevents stale-token CSRF/session-hijack deletion, wipes nested sub-collections cleanly, and blocks delete-and-rejoin promo farming without retaining any email or PII.
- **Alternative rejected:** Deleting `consumer_accounts/{uid}` with `.delete()` alone (orphans future sub-collections), checking only `customClaims` (misses `users/{uid}` if ever out of sync), or retaining raw deleted emails.

### D5. Rollout cache note for ISR/SWR `/salary/**` pages

- **Decision:** Keep `/salary/**` SWR lifetime at `DAY_IN_S` (86400s) and document in the rollout checklist that enabling `NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED=true` in Vercel requires a fresh deployment (and Vercel cache purge if needed) so previously cached `/salary/**` payloads don't keep `consumerAccountsEnabled: false` for up to 24 hours.
- **Rationale:** `runtimeConfig.public` is serialised into each ISR/SWR page payload; a redeploy invalidates the old deployment's cache without adding runtime config fetches on every cached page view.

## Risks / Trade-offs

- **Stale SWR payload after flipping `consumerAccountsEnabled`:** Cached `/salary/**` pages rendered before the switch flips stay without the "Now what?" CTA until revalidated or redeployed. → **Mitigation:** Redeploy on Vercel when setting `NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED=true` (and purge SWR cache if toggling on an existing deployment).
- **Accidental deletion of a shared developer/admin Firebase Auth user:** If any check fails or a developer account check is skipped, `getAuth().deleteUser(uid)` would break BenchmarkMyRole or Admin login. → **Mitigation:** Pre-flight verification of `api_accounts`, `users`, and custom claims shapes; fail-safe order (check all three before `deleteUser`, abort deletion on Firestore/Auth read error); unit + emulator tests for all three keep-the-login branches.
- **Missing `PERK_HASH_PEPPER` in production:** `DELETE /api/account` for a verified user would fail closed with `500` if the env var wasn't added before rollout. → **Mitigation:** Pre-rollout checklist item to generate and set `PERK_HASH_PEPPER` in Vercel alongside `NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED`.
- **Privacy policy legal wording:** Copy written by an agent about UK GDPR rights and data retention can be inaccurate or incomplete. → **Mitigation:** All privacy policy additions use `[JOSH_WORDING: ...]` placeholders and rollout requires qualified review (`docs/user-login-feature/user-login-feature.md`).
- **Desktop header spacing with new auth links:** `app/layouts/default.vue` positions logo (`absolute`) and right CTA (`absolute right-4`) around centered `AmI/NavBar.vue`. → **Mitigation:** Verify desktop and tablet widths (`md`, `lg`) visually/in e2e so `Log in` / `Sign up` / `My account` / `Sign out` never collide with centered nav items.
