## Why

Am I Underpaid is adding a logged-in consumer experience (CV upload and scoring, career paths, pay negotiation reports, and job matching — `docs/user-login-feature/user-login-feature.md`). Sub-phase **1a** builds the authentication foundation and minimal consumer account shell so a UK user can create an account with an email address and display name (no real name asked), sign in, sign out, verify their email, and reset their password — sharing one Firebase Auth login with Benchmark My Role while keeping consumer data and sessions strictly separated, and delivering all auth emails through Resend with proper site branding.

## What Changes

- **Single feature switch (`consumerAccountsEnabled` / `NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED`)** so each sub-phase ships as a small PR straight to `main` with zero unfinished surface area in production:
  - Registered in `nuxt.config.ts` under `runtimeConfig.public.consumerAccountsEnabled`, off (`false`) by default and unset in production, following the existing `apiCheckoutEnabled` precedent (`CODE_STANDARDS.md` §9.2).
  - Turned on automatically in `pnpm dev` (`scripts/dev-emulated.ts`) and e2e builds (`E2E=true`), while overridable to `'false'` for testing the disabled state.
  - When off: a Nitro server middleware (`server/middleware/consumer-account-gate.ts`, using `routedPathname`) returns a real HTTP **404** for `/account` and `/account/**` (preventing `ssr: false` from serving a `200` SPA shell), `app/middleware/consumer-enabled.ts` also guards client-side navigation with 404, every `/api/account/**` route refuses with an opaque 404 (via `requireConsumerAccountsEnabled()`), and no link or button to consumer accounts renders anywhere.
  - Later sub-phases (1b's "Now what?" CTA, header links, profile/deletion, and Phases 2–8) reuse this same switch; turning it on in production is Josh's final rollout step, not part of 1a.
- **Branded auth emails via Resend (`server/utils/authEmails.ts`), replacing Firebase's built-in sender across both sites:**
  - Server-side link generation with `firebase-admin` `getAuth().generateEmailVerificationLink` and `generatePasswordResetLink`, normalised onto `/auth/action` with validated `continueUrl`, rendered through `renderBrandedEmail` (`server/utils/emailTemplate.ts`) with HTML escaping and a plain-text part, copy stored in `i18n/locales/*/email.json`, and sent through Resend (`resendApiKey` in private `runtimeConfig`, reusing the `send` dependency / `null`-when-unset / idempotency-key pattern from `server/utils/api/billingEmails.ts`).
  - Covers consumer verification & password reset (branded Am I Underpaid), Benchmark My Role developer verification (branded BenchmarkMyRole), and admin password reset (`ModalForgotPassword` on `/admin/login`), retiring Firebase's built-in email sender everywhere.
  - **Verification endpoints:** `POST /api/account/verify-email` (behind `requireConsumerAccountsEnabled()`, consumer brand) and `POST /api/developer/verify-email` (live, not gated by the consumer switch, developer brand, already allowlisted on `www.benchmarkmyrole.com` via `api/developer(?:/|$)`). Both verify Firebase ID tokens and rate-limit per IP and per uid; brand and `continueUrl` are derived server-side, never trusted from the client.
  - **Password reset endpoints:** `POST /api/account/reset-password` (behind `requireConsumerAccountsEnabled()`, consumer brand, `/account/login` continue URL) and `POST /api/auth/reset-password` (live, not gated, used by admin login `ModalForgotPassword` / `useAuth`). Unauthenticated, rate-limited per IP and per hashed email, swallowing unknown-account errors and always answering `200` (no account enumeration).
  - Opaque errors (`CODE_STANDARDS.md` §9.3); Resend errors return `503`; action links and full email addresses are never logged in production. Under `pnpm dev` (`import.meta.dev`, where `resendApiKey` is blanked by `offInEmulators`), the generated link is logged to the server console so emulator testing works end-to-end.
- **Consumer auth pages under `/account/*`** on `www.amiunderpaid.co.uk` (default layout, client-rendered via `ssr: false`, `definePageMeta({ country: 'uk' })`, `robots: 'noindex, nofollow'`, gated by `server/middleware/consumer-account-gate.ts` and `app/middleware/consumer-enabled.ts`):
  - `/account/signup`: sign up with email, password, and a non-unique display name (2–50 chars, trimmed; never asks for real name).
  - `/account/login`: log in with email and password, plus password reset via modal; includes a notice that one login is shared with Benchmark My Role (and resetting the password changes it on both sites).
  - `/account`: signed-in consumer landing (guarded by `app/middleware/consumer.ts`), showing an email-verification banner when unverified (matching the developer portal's non-blocking banner pattern), a display-name completion prompt when `displayName` is missing (e.g. an existing Benchmark My Role developer signing in on Am I Underpaid for the first time), and a minimal signed-in home with links to settings and sign-out.
  - `/account/settings`: view and update display name, check email verification status / resend, trigger a password reset email (noting the shared password with Benchmark My Role), and sign out.
  - Public header (`app/layouts/default.vue` and `app/components/AmI/NavBar.vue`) stays untouched in 1a: `/account/*` is reachable by direct URL only until 1b ships the updated privacy policy, GDPR account deletion, and "Now what?" entry point.
- **New server-only Firestore collection `consumer_accounts/{uid}`** (Platform decision 3):
  - Never uses `users` (admin roles / retired recruiter fields) or `api_accounts` (Benchmark My Role developers).
  - Locked down in `firestore.rules` with `allow read, write: if false` (document and nested sub-collections), with rules unit tests in `tests/firestore.spec.ts`.
  - 1a stores only the fields 1a needs: `displayName` (`string | null`), `country` (`'uk'`, fixed at launch per Platform decision 7), `createdAt` (ISO-8601), `updatedAt` (ISO-8601). `displayName` lives exclusively in `consumer_accounts/{uid}` (not on Firebase Auth's `user.displayName`), so 1b's consumer account deletion can wipe all consumer data without touching a shared developer/admin Firebase login.
- **New authenticated consumer profile endpoints under `/api/account/**`** (Firebase ID token verified via `getAuth().verifyIdToken(token)`, Redis-backed per-IP rate limiting via `checkRateLimit`, opaque error messages per `CODE_STANDARDS.md` §9.3–§9.4):
  - `POST /api/account`: idempotent creation of `consumer_accounts/{uid}` (with optional `displayName` on sign-up, or `displayName: null` on first sign-in for an existing Firebase user), returning the profile (`201` created, `200` existing).
  - `GET /api/account`: returns the signed-in caller's consumer profile (`404` when none exists yet).
  - `PATCH /api/account`: validates and updates `displayName` (2–50 chars after trim), updating `updatedAt`.
- **New consumer composable `app/composables/useConsumerAccount.ts` and route middleware `app/middleware/consumer.ts`**:
  - Uses Vuefire's `useCurrentUser()` for all reactive UI state (`CODE_STANDARDS.md` §3); `useFirebaseAuth()` only for SDK action calls and `authStateReady()`.
- **Multi-site Firebase email-action return flow (`/auth/action`, `/auth/verify-email`, `/auth/reset-password`):**
  - `app/pages/auth/action.vue` preserves `continueUrl` when forwarding to `/auth/verify-email` and `/auth/reset-password`.
  - A new shared helper `shared/utils/authContinueUrl.ts` validates `continueUrl` against an explicit origin allowlist (`www.amiunderpaid.co.uk`, `www.benchmarkmyrole.com`, plus local dev hosts gated by `import.meta.dev`) to prevent open redirects, so both consumers and developers land back on their own site.
- **UK-only edge routing (`shared/utils/hostRouting.ts`)**:
  - Adds a `hosts.us` rule redirecting `/account` and `/account/*` to `https://www.amiunderpaid.co.uk/account$1` (preserving query string), next to the existing `/explorer` rule, while not matching `/accountant`.
  - Adds explicit test assertions confirming `/api/__session` passes on amiunderpaid hosts as well as `www.benchmarkmyrole.com`, and `/account/*` on `www.benchmarkmyrole.com` redirects to `www.amiunderpaid.co.uk`.
  - Edge routes are compiled automatically into Vercel Build Output config by `nuxt.config.ts` (`nitro.vercel.config.routes: toVercelRoutes(PRODUCTION_HOSTS)` — no checked-in generated file to regenerate separately).
- **Search-engine hygiene:** Adds `Disallow: /account/` to `server/routes/robots.txt.ts` (and keeps `/account/**` out of `server/routes/sitemap.xml.ts`).
- **i18n:** Extends `i18n/locales/en-GB/account.json`, `i18n/locales/en-US/account.json`, `i18n/locales/en-GB/email.json`, and `i18n/locales/en-US/email.json` with all consumer-auth and email-template strings. Any user-facing copy needing Josh's voice (display-name personal-data note, shared-login/password notice, and Resend email subjects/bodies) uses clearly marked `[JOSH_WORDING]` placeholders flagged for Josh's approval before merge.

## Scope

Sub-phase **1a** from `docs/user-login-feature/user-login-feature.md`: feature switch (`consumerAccountsEnabled`), consumer sign-up (email, password, display name), log in, log out, password reset, email verification, Resend-backed branded auth emails across both sites (retiring Firebase's built-in sender), shared Firebase login with Benchmark My Role, first-sign-in consumer profile creation and missing-display-name prompt, UK-only `/account/*` host routing, server-only `consumer_accounts` collection and rules, and multi-site `continueUrl` handling on `/auth/*`.

## Non-goals

- **Turning the switch on in production:** `NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED` stays unset (`false`) in production across 1a; enabling it is a later rollout step for Josh once the launch scope is ready.
- **Deferred to 1b:** profile fields (`salary`, `jobTitle` / canonical SOC code, `location`, optional `payDataConsent` checkbox), the "Now what?" call to action on cached `/salary/**` result pages, consumer header/navbar entry links in `app/layouts/default.vue` / `app/components/AmI/NavBar.vue`, GDPR account deletion (`DELETE /api/account`), and the privacy policy update (noting for 1b that `privacy-policy.json` already discloses sign-in session storage in section 4, and 1b will update section 1, add the consumer accounts section, and broaden Resend's description in section 3 from developer emails to account emails on both sites).
- **Deferred to Phase 2–8:** CV upload/reading, confirm form, CV score, full dashboard widgets, Stripe credits/bundles, AI depth settings, and My Next Move tools.
- **Out of scope:** adding a "Forgot password?" UI to the developer portal's `DeveloperAuthForm.vue` (though `server/utils/authEmails.ts` and `/auth/reset-password` support `benchmarkmyrole` if added later), and USA consumer accounts (UK-only at launch per Platform decision 7).

## Capabilities

### New Capabilities

- `consumer-auth`: Consumer account feature switch, authentication, minimal `consumer_accounts/{uid}` profile shell, display-name completion for shared Firebase logins, `/account/*` pages, `/api/account/**` and `/api/auth/reset-password` endpoints, Resend-backed branded auth emails, and validated multi-site `continueUrl` handling for Firebase email action links.

### Modified Capabilities

- `site-host-routing`: Adds UK-only edge routing for `/account` and `/account/*` on `www.amiunderpaid.com` → `www.amiunderpaid.co.uk`, and confirms `/api/__session` passes on amiunderpaid hosts.
- `firestore-rules`: Adds explicit server-only `allow read, write: if false` rules for `consumer_accounts/{uid}` and its nested sub-collections.
- `developer-portal`: Moves developer email verification from Firebase's built-in sender to `POST /api/developer/verify-email` (Resend, BenchmarkMyRole branding) with a `www.benchmarkmyrole.com/dashboard` `continueUrl`.

## Impact

- **New runtime dependencies:** None. Reuses existing `firebase`, `firebase-admin`, `vuefire`, `nuxt-vuefire`, `resend`, `@upstash/redis` (via `server/utils/api/rateLimit.ts`), and `@nuxtjs/i18n`.
- **New files:**
  - `shared/utils/authContinueUrl.ts` (+ `shared/utils/tests/authContinueUrl.spec.ts`)
  - `shared/utils/consumerAccount.ts` (+ `shared/utils/tests/consumerAccount.spec.ts`)
  - `server/utils/resend.ts` (+ `server/utils/tests/resend.spec.ts`) — shared Resend `SendEmail` / `resendSender` transport used by both `authEmails.ts` and `billingEmails.ts`
  - `server/utils/authEmails.ts` (+ `server/utils/tests/authEmails.spec.ts`) — server-side link generation, `/auth/action` normalisation, i18n template rendering, HTML escaping, plain-text part, dev-only console logging, and Resend delivery
  - `server/utils/consumer/account.ts` (+ `server/utils/consumer/tests/account.spec.ts`)
  - `server/middleware/consumer-account-gate.ts` (+ `server/middleware/tests/consumer-account-gate.spec.ts`) — real server-side 404 on `/account` and `/account/**` when `consumerAccountsEnabled` is off
  - `server/api/account/index.get.ts`, `index.post.ts`, `index.patch.ts`, `verify-email.post.ts`, `reset-password.post.ts` (+ `server/api/account/tests/account.spec.ts`, `server/api/account/tests/authEmails.spec.ts`)
  - `server/api/developer/verify-email.post.ts` (+ tests in `server/api/developer/tests/developer.spec.ts`)
  - `server/api/auth/reset-password.post.ts` (+ `server/api/auth/tests/resetPassword.spec.ts`)
  - `app/composables/useConsumerAccount.ts` (+ `app/composables/tests/useConsumerAccount.spec.ts`)
  - `app/middleware/consumer-enabled.ts` (+ `app/middleware/tests/consumer-enabled.spec.ts`)
  - `app/middleware/consumer.ts` (+ `app/middleware/tests/consumer.spec.ts`)
  - `app/components/Account/AuthForm.vue`, `app/components/Account/VerifyEmail.vue`, `app/components/Account/DisplayNamePrompt.vue`
  - `app/pages/account/login.vue`, `app/pages/account/signup.vue`, `app/pages/account/index.vue`, `app/pages/account/settings.vue`
  - `e2e/consumer-auth.spec.ts`
- **Modified files:**
  - `shared/utils/hostRouting.ts` (+ `shared/utils/tests/hostRouting.spec.ts`)
  - `nuxt.config.ts` (`runtimeConfig.public.consumerAccountsEnabled`, `routeRules` for `'/account/**': { ssr: false }`)
  - `server/utils/tests/publicRuntimeConfig.spec.ts` (adds `consumerAccountsEnabled` to `PUBLIC_KEYS`)
  - `server/utils/api/billingEmails.ts` (imports shared `resendSender` / `SendEmail` from `server/utils/resend.ts`)
  - `server/utils/api/developer.ts` (adds `verifyEmail` per-IP bucket to `DEVELOPER_IP_LIMITS`)
  - `scripts/dev-emulated.ts` (+ `scripts/tests/dev-emulated.spec.ts`)
  - `firestore.rules` (+ `tests/firestore.spec.ts`)
  - `server/routes/robots.txt.ts` (+ `server/routes/tests/robots.txt.spec.ts`)
  - `app/composables/useAuth.ts` (+ `app/composables/tests/useAuth.spec.ts`)
  - `app/composables/useDeveloperAccount.ts` (+ `app/composables/tests/useDeveloperAccount.spec.ts`)
  - `app/components/Modal/ForgotPassword.vue`
  - `app/pages/auth/action.vue`, `app/pages/auth/verify-email.vue`, `app/pages/auth/reset-password.vue`
  - `i18n/locales/en-GB/account.json`, `i18n/locales/en-US/account.json`, `i18n/locales/en-GB/email.json`, `i18n/locales/en-US/email.json`
  - `e2e/developer-portal.spec.ts` (mocks `POST /api/developer/verify-email`)
- **External pre-flight (verified before implementation/rollout):** Confirm verified sending domains & approved `From` addresses in Resend (for both amiunderpaid and benchmarkmyrole), confirm Firebase Console Email Action URL (`https://amiunderpaid.com/auth/action`, checked 2026-12-13; the server rewrites links onto `https://www.amiunderpaid.co.uk/auth/action` either way) and Authorized Domains (`www.amiunderpaid.co.uk`, `www.benchmarkmyrole.com`, `localhost`), and verify `POST /api/__session` sets a host-only `__session` cookie on `ami-uk.localhost:3000` / `www.amiunderpaid.co.uk`.
