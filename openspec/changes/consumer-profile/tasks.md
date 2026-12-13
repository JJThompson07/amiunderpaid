<!-- cspell:ignore ccount hmac algolianet -->

## 1. Pre-flight Verification (CODE_STANDARDS §10)

- [ ] 1.1 Verify the merged 1a (`consumer-auth`) code after rebasing `consumer-profile` onto `main`: confirm the exact signatures and exports of `shared/utils/consumerAccount.ts`, `server/utils/consumer/account.ts`, `server/api/account/index.{get,post,patch}.ts`, `app/composables/useConsumerAccount.ts`, `app/pages/account/{index,settings,signup,login}.vue`, `firestore.rules`, and `runtimeConfig.public.consumerAccountsEnabled`.
- [ ] 1.2 Pre-flight before irreversible account deletion (`CODE_STANDARDS.md` §10): verify in the repo and emulators how developer accounts (`api_accounts/{uid}` in `server/utils/api/plans.ts`) and admin roles (`customClaims.admin === true` in `server/utils/firebase.ts` and `users/{uid}` `role === 'admin'` in `server/api/admin/grant-admin.post.ts` / `app/composables/useUserRole.ts`) are represented so `DELETE /api/account` checks all three keep-the-login conditions before calling `getAuth().deleteUser(uid)`.
- [ ] 1.3 Confirm `Josh` approval of all `[JOSH_WORDING]` privacy policy and deletion-modal personal-data placeholders, and obtain qualified review of the updated privacy policy (`docs/user-login-feature/user-login-feature.md`) before enabling `NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED=true` in production.
- [ ] 1.4 Pre-rollout infrastructure note (not run until rollout): generate `PERK_HASH_PEPPER` and set it in Vercel production environment variables; when flipping `NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED=true`, trigger a Vercel redeploy (and purge ISR/SWR cache if toggling on an existing deployment) so already-cached `/salary/**` pages (`swr: 86400`) stop serving `consumerAccountsEnabled: false`.

## 2. Runtime Config, Emulator Env & Firestore Security Rules

- [ ] 2.1 Add `perkHashPepper: process.env.PERK_HASH_PEPPER` to private `runtimeConfig` in `nuxt.config.ts` (`CODE_STANDARDS.md` §§9.1–9.2, never in `runtimeConfig.public`) and document `PERK_HASH_PEPPER=""` in `.env.example`. Confirm `server/utils/tests/publicRuntimeConfig.spec.ts` passes (`pnpm test server/utils/tests/publicRuntimeConfig.spec.ts`).
- [ ] 2.2 Update `scripts/dev-emulated.ts` (`emulatorEnv`) to supply a dev-only fallback `NUXT_PERK_HASH_PEPPER: env.NUXT_PERK_HASH_PEPPER ?? 'dev-emulator-perk-pepper'` so local emulator testing of account deletion works without affecting production fail-closed behaviour, and add a test in `scripts/tests/dev-emulated.spec.ts`. Verify with `pnpm test scripts/tests/dev-emulated.spec.ts`.
- [ ] 2.3 Add `match /consumer_perk_claims/{emailHash} { allow read, write: if false; }` to `firestore.rules`, and add tests in `tests/firestore.spec.ts` verifying unauthenticated users, authenticated owners, other users, and admins (`admin: true`) are all denied reads and writes. Verify with `pnpm test:rules`.

## 3. Shared Pure Utilities & Unit Tests

- [ ] 3.1 Extend `shared/utils/consumerAccount.ts` (added by `consumer-auth`) with `CONSUMER_SALARY_MAX` (`10_000_000`), `CONSUMER_LOCATION_MAX` (`100`), `SOC_CODE_PATTERN` (`/^\d{4}$/`), the 1b `ConsumerAccountProfile` fields (`salary`, `jobTitle`, `socCode`, `location`, `locationGss`, `payDataConsent`, `payDataConsentAt`), `normalizeConsumerSalary(value)`, `isValidSocCode(value)`, `normalizeLocationInput(value)`, and `isConsumerProfileComplete(profile)`.
- [ ] 3.2 Extend `shared/utils/tests/consumerAccount.spec.ts` to cover salary boundaries (`0`, negative, `NaN`, `Infinity`, string, `1`, `10_000_000`, `10_000_001`, rounding), SOC validation, location input normalisation, and `isConsumerProfileComplete` with ≥80% coverage across all four metrics. Verify with `pnpm test:coverage`.

## 4. Server Utilities & Account API Routes

- [ ] 4.1 Create `server/utils/consumer/perkClaims.ts` exporting `CONSUMER_PERK_CLAIMS_COLLECTION` (`'consumer_perk_claims'`), `PerkClaimFlags`, `hashVerifiedEmail(email, secret)` (HMAC-SHA256 of `email.trim().toLowerCase()` keyed by `useRuntimeConfig().perkHashPepper`, throwing opaque `500` when unset in production), and `recordDeletedAccountPerks(email, flags, deps)` (transactional upsert preserving existing `true` flags via logical OR, zero raw email or UID stored). Create `server/utils/consumer/tests/perkClaims.spec.ts` achieving ≥80% coverage across all four metrics. Verify with `pnpm test:coverage`.
- [ ] 4.2 Extend `server/utils/consumer/account.ts` (added by `consumer-auth`):
  - Add `delete: 5` to `CONSUMER_IP_LIMITS` and `RECENT_AUTH_MAX_AGE_SECONDS = 300`.
  - Expose `authTime` from `requireConsumer(event)` (`getAuth().verifyIdToken(token)` — `CODE_STANDARDS.md` §7) and add `requireRecentConsumer(event, nowSeconds)` throwing opaque `403` (`data: { reason: 'recent-auth-required' }`) when `auth_time` is missing or older than 300s.
  - Update `createConsumerAccount` and `getConsumerAccount` to initialise/default the 1b fields (`salary`, `jobTitle`, `socCode`, `location`, `locationGss`, `payDataConsent: false`, `payDataConsentAt: null`).
  - Implement `updateConsumerProfile(uid, body, deps)` validating partial payloads: `displayName`, `salary` (`null` or valid GBP `> 0 && <= 10_000_000`), `socCode` (`null` clears `socCode`+`jobTitle`; 4-digit code verified against Firestore `uk_job_groups/{socCode}` setting canonical `jobTitle = group_name`), `location` (`null` clears `location`+`locationGss`; string resolved via `resolveUkLocation` from `shared/utils/ukGeo.ts` storing canonical `name` + `gss` or throwing opaque `400` `data: { reason: 'invalid-location' }`), `payDataConsent` (`boolean`, updating `payDataConsentAt` on change/first opt-in), and rejecting disallowed fields (e.g. `country`) with `400`.
  - Implement `deleteConsumerAccount(uid, email, emailVerified, deps)` that verifies `consumer_accounts/{uid}` exists (`404` otherwise), records verified-email perk flags via `recordDeletedAccountPerks`, calls `db.recursiveDelete(db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid))`, checks `api_accounts/{uid}`, `users/{uid}` (`role === 'admin'`), and `auth.getUser(uid).customClaims?.admin === true`, and calls `auth.deleteUser(uid)` **only** when none of those three exist.
  - Extend `server/utils/consumer/tests/account.spec.ts` covering all validation branches, `requireRecentConsumer`, SOC/`ukGeo` resolution, `recursiveDelete`, and all four Auth deletion branches (consumer-only deletes Auth; `api_accounts` keeps Auth; `users.role === 'admin'` keeps Auth; `customClaims.admin === true` keeps Auth) with ≥80% coverage across all four metrics. Verify with `pnpm test:coverage`.
- [ ] 4.3 Update `server/api/account/index.patch.ts` (added by `consumer-auth`) to support partial profile updates via `updateConsumerProfile`, keeping `requireConsumerAccountsEnabled()`, `limitConsumerByIp(event, 'update')`, `requireConsumer(event)`, `defineConsumerHandler`, and opaque errors (`CODE_STANDARDS.md` §§9.3–9.4). Extend `server/api/account/tests/account.spec.ts` with ≥80% coverage.
- [ ] 4.4 Create `server/api/account/index.delete.ts` (`DELETE /api/account`) calling `requireConsumerAccountsEnabled()` → `limitConsumerByIp(event, 'delete')` → `requireRecentConsumer(event)` → `deleteConsumerAccount(...)` wrapped in `defineConsumerHandler`. Create `server/api/account/tests/delete.spec.ts` covering switch off (`404`), unauthenticated (`401`), stale `auth_time` (`403`), rate limit (`429`), missing profile (`404`), consumer-only deletion (`authDeleted: true`), developer/admin preservation (`authDeleted: false`), and unexpected error (`503`) with ≥80% coverage across all four metrics. Verify with `pnpm test:coverage`.

## 5. Client Composables & Unit Tests

- [ ] 5.1 Update `app/composables/useLocationEngine.ts` (only if `matchedIdCode` is not already returned) to expose `matchedIdCode: marketData.matchedIdCode` for the UK "Now what?" CTA pre-fill, keeping `app/composables/tests/useLocationEngine.spec.ts` at ≥80% coverage.
- [ ] 5.2 Extend `app/composables/useConsumerAccount.ts` (added by `consumer-auth`) keeping `useCurrentUser()` for reactivity (`CODE_STANDARDS.md` §3) and `useFirebaseAuth()` only for SDK calls (`reauthenticateWithCredential`, `EmailAuthProvider.credential`, `signOut`, `authStateReady`):
  - Add `profilePrefill = useState<ConsumerProfilePrefill | null>('consumerProfilePrefill', () => null)`, `setProfilePrefill`, `clearProfilePrefill` (keeping salary out of URL query strings and analytics, `CODE_STANDARDS.md` §9.8).
  - Add `updateProfile(patch)` calling `PATCH /api/account` and updating `consumerProfile`.
  - Add `deleteAccount(password)` calling `reauthenticateWithCredential`, forcing `getIdToken(true)`, calling `DELETE /api/account`, signing out via `firebaseSignOut`, and clearing `consumerProfile` + `profilePrefill`.
  - Map `recent-auth-required`, `invalid-location`, and Firebase re-auth error codes in `errorMessage(error)`.
  - Extend `app/composables/tests/useConsumerAccount.spec.ts` achieving ≥80% coverage across all four metrics. Verify with `pnpm test:coverage`.

## 6. Internationalization (i18n) & Privacy Wording Placeholders (CODE_STANDARDS §6)

- [ ] 6.1 Extend `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json` in lockstep with all profile form labels, SOC role/location helpers, annual GBP salary + converter trigger, onboarding/settings headings, delete-account confirmation/modal strings, "Now what?" CTA copy, and error messages. Use the exact optional consent label `"Add my anonymised data to help others check their pay."` and `"Optional"` badge (`docs/user-login-feature/user-login-feature.md`), and mark any personal-data deletion copy awaiting Josh's sign-off with `[JOSH_WORDING: ...]`.
- [ ] 6.2 Extend `i18n/locales/en-GB/navbar.json` and `i18n/locales/en-US/navbar.json` with consumer header link labels (`log-in`, `sign-up`, `my-account`, `sign-out`).
- [ ] 6.3 Update `i18n/locales/en-GB/privacy-policy.json` and `i18n/locales/en-US/privacy-policy.json` using `[JOSH_WORDING: ...]` placeholders (never final legal prose) for:
  - Section 1 (`collection`): anonymous salary searches remain anonymous; optional UK consumer accounts exist without requiring a real name.
  - Section 3 (`processors.list.resend`): Resend sends account emails across both sites (verification, password reset, and developer billing emails).
  - New consumer accounts section (`consumers`): what profile data is stored and why, the optional pay-data consent reserved for future anonymised benchmarks (not shown on site or API yet), and UK GDPR deletion (removing consumer data, retaining shared login only when a developer account or admin role exists, and retaining the non-reversible HMAC-SHA256 email fingerprint with perk-claim flags to prevent duplicate sign-up promos).
- [ ] 6.4 Run `pnpm lint:i18n` and confirm `en-GB` and `en-US` locale files have zero missing or mismatched keys.

## 7. Components, Pages, Result CTA & Header Links

- [ ] 7.1 Create `app/components/Account/ProfileForm.vue` (`mode: 'onboarding' | 'settings'`):
  - Reuses `AmIInputAutocomplete` + `useJobAutocomplete(ref('UK'), ...)` + `useJobDictionary()` + `LazyModalAmbiguity` (`country="UK"`) for job title → SOC resolution, displaying the matched canonical SOC title and code.
  - Reuses `AmIInputAutocomplete` + `useJobAutocomplete(ref('UK'), ...)` (`fetchLocations`) for UK location suggestions while allowing any UK town, city, or postcode (validated server-side).
  - Reuses `AmIInputGeneric` (`type="number"`, `prefix="£"`, `/ yr`) + `LazyModalSalaryConverter` (`country="UK"`, `currency-symbol="£"`) for annual salary.
  - Renders the visually separate optional pay-data consent card (`"Optional"`, unticked by default in onboarding, exact label `"Add my anonymised data to help others check their pay."`).
  - Consumes `profilePrefill` in `'onboarding'` mode and clears it on save.
- [ ] 7.2 Create `app/components/Account/DeleteAccountModal.vue` requiring password entry for re-authentication, showing clear warnings about permanent deletion vs. shared BenchmarkMyRole login preservation, and calling `useConsumerAccount().deleteAccount(password)`.
- [ ] 7.3 Update `app/pages/account/index.vue` and `app/pages/account/settings.vue` (added by `consumer-auth`):
  - `/account`: after verification and display-name completion, show the "Complete your profile" onboarding card (`<AccountProfileForm mode="onboarding" />`) when `!isConsumerProfileComplete(profile)`, or the saved profile summary with a link to `/account/settings` once complete.
  - `/account/settings`: add `<AccountProfileForm mode="settings" />` (profile fields + optional consent toggle) and the Delete account section triggering `<AccountDeleteAccountModal>`.
- [ ] 7.4 Create `app/components/Account/NowWhatCta.vue` and mount it inside `<ClientOnly>` on `app/pages/salary/[title]/[country]/[[location]].vue`:
  - Gate strictly on `useRuntimeConfig().public.consumerAccountsEnabled === true && country === 'UK'` (from `route.params.country` via `useLocationEngine()`, NEVER request host, `CODE_STANDARDS.md` §2 & Platform decisions 4 & 7) and `!pending && (hasGovernmentData || hasJobsData)`.
  - Inside `<ClientOnly>`, use `useCurrentUser()` (`CODE_STANDARDS.md` §3): signed-out visitors get the "Now what?" CTA linking to `/account/signup` (saving `profilePrefill` in `useState`, never putting salary in URLs or GA events, `CODE_STANDARDS.md` §9.8); signed-in visitors get a link to `/account`.
- [ ] 7.5 Update `app/layouts/default.vue` and `app/components/AmI/NavBar.vue` to render consumer header links (`Log in`, `Sign up`, `My account`, `Sign out`) inside `<ClientOnly>` using `useCurrentUser()`, gated on `consumerAccountsEnabled === true && locale !== 'en-US' && !isAdmin && !isRoleLoading` (hiding on US pages without host branching on cached routes). Verify desktop header spacing and mobile drawer closing behaviour.
- [ ] 7.6 Update `app/pages/privacy-policy.vue` to render the new consumer accounts section from `i18n/locales/*/privacy-policy.json` (zero hardcoded visual strings, `CODE_STANDARDS.md` §6), keeping analytics consent logic (`useAnalyticsConsent`, `CookieBanner.vue`) completely untouched (`CODE_STANDARDS.md` §9.8). Verify with `pnpm typecheck`.

## 8. Playwright E2E Tests (Mocked Only, Decline Consent — CODE_STANDARDS §10)

- [ ] 8.1 Create `e2e/consumer-profile.spec.ts` using mocked endpoints only (never live Firebase, Algolia, Reed, Jooble, or GA): abort GA/GTM/Firestore requests, answer any cookie banner with **Decline**, mock Firebase Auth REST endpoints (`accounts:signUp`, `accounts:signInWithPassword`, `accounts:lookup`, `accounts:delete`, token refresh), `/api/__session`, `/api/account/**`, `/api/engine/**`, `/api/market-data/**`, and Algolia search requests (`algolia.net` / `algolianet.com`). Cover:
  - UK `/salary/software-engineer/uk?compare=45000` renders "Now what?" CTA after hydration (and clicking it pre-fills `/account/signup` → `/account` without leaving salary in URLs or sending GA events); US `/salary/software-engineer/usa?compare=70000` does NOT render the CTA or consumer header links.
  - Header shows `Log in` / `Sign up` on UK pages when signed out and `My account` / `Sign out` when signed in (with `consumerAccountsEnabled` on).
  - `/account` onboarding resolves job title to SOC, accepts UK location + annual salary, leaves optional pay-data consent unticked by default, saves via `PATCH /api/account`, and shows the completed summary.
  - `/account/settings` edits profile fields, toggles optional pay-data consent, and deletes the account after password re-entry (testing both `authDeleted: true` consumer-only flow and `authDeleted: false` shared developer/admin flow).
- [ ] 8.2 Run `pnpm test:e2e` and confirm `e2e/consumer-profile.spec.ts`, `e2e/consumer-auth.spec.ts`, `e2e/consent.spec.ts`, and `e2e/affiliate-toast.spec.ts` all pass.

## 9. Verification & Review Gate

- [ ] 9.1 Run `pnpm lint:i18n` and `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage` with ≥80% per file across all four metrics, `pnpm test:e2e`, `pnpm test:rules`) and confirm zero errors and zero warnings.
- [ ] 9.2 Run `pnpm build` and verify `/salary/**` SSR HTML contains zero auth-dependent or host-dependent CTA/header markup while `/account/**` stays `ssr: false`.
- [ ] 9.3 Run a local emulator smoke test (`pnpm dev`):
  - Switch ON: navigate UK salary result → "Now what?" → sign up → `/account` onboarding (SOC job title + UK postcode/town + annual salary + optional consent) → edit in `/account/settings` → test consumer-only deletion (Auth user removed, `consumer_perk_claims` doc written with no raw email) and shared developer-account deletion (`api_accounts/{uid}` and Firebase Auth user preserved, `consumer_accounts/{uid}` deleted).
  - Switch OFF (`NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED=false pnpm dev`): verify no header links, no "Now what?" CTA on `/salary/software-engineer/uk`, and `DELETE /api/account` returns `404`.
- [ ] 9.4 Run `agy-pr-review -p -b main`, verify every finding against the code, fix all real critical issues and improvements (re-running `pnpm test:verify`), archive (`pnpm dlx @fission-ai/openspec archive consumer-profile --yes`), and re-run `pnpm test:verify` before pushing and opening the PR.
