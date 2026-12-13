<!-- cspell:ignore ccount -->

## Context

Am I Underpaid (`.co.uk` for UK, `.com` for USA) and Benchmark My Role (`www.benchmarkmyrole.com`) are served from one Nuxt 4 app sharing a single Firebase project. Today:

- **Host routing** (`shared/utils/hostRouting.ts`) is the single source of truth for redirects. `nuxt.config.ts` compiles `PRODUCTION_HOSTS` directly into `nitro.vercel.config.routes` via `toVercelRoutes(PRODUCTION_HOSTS)` at build time (there is no separate checked-in generated Vercel route file), and `server/middleware/dev-host-routing.ts` evaluates `DEV_HOSTS` in local dev (`import.meta.dev`). On amiunderpaid hosts, `PORTAL_PATHS` (`/docs`, `/pricing`, `/playground`, `/dashboard`, `/login`, `/signup`) redirect to `www.benchmarkmyrole.com`; on `www.amiunderpaid.com`, `/explorer` redirects to `www.amiunderpaid.co.uk`. On `www.benchmarkmyrole.com`, `BMR_ALLOWLIST` allows only `api/developer(?:/|$)` and `api/__session$` under `/api`.
- **Sessions** (`nuxt.config.ts` `vuefire.auth.sessionCookie: true`): verified in `node_modules/nuxt-vuefire/dist/runtime/auth/api.session-verification.js` and `plugin-mint-cookie.client.js`. On auth state / ID token change, the client posts `{ token }` to `/api/__session`. The server handler calls `setCookie(event, '__session', cookie, { maxAge, secure: true, httpOnly: true, path: '/', sameSite: 'lax' })` with **no `Domain` attribute** (host-only cookie), and Firebase Auth's browser SDK persists tokens in origin-scoped IndexedDB. `shared/utils/hostRouting.ts` does not redirect `/api/__session` on `www.amiunderpaid.co.uk` or `www.amiunderpaid.com`, and `BMR_ALLOWLIST` allows `api/__session$` on `www.benchmarkmyrole.com`. Thus both hosts serve `/api/__session` and naturally maintain independent sessions.
- **Existing auth and email code:**
  - `app/composables/useDeveloperAccount.ts` creates Firebase users with email + password only and calls Firebase's client-side `sendEmailVerification(credential.user)`, then calls `POST /api/developer/account` to create `api_accounts/{uid}`.
  - `app/composables/useAuth.ts` wraps Firebase's client-side `sendPasswordResetEmail(auth, email)` and is used by `app/components/Modal/ForgotPassword.vue` (currently rendered inside `app/components/AmI/Form/Login.vue` for `/admin/login`).
  - `app/pages/auth/action.vue` is the target of Firebase's single project-wide Email Action URL (`https://amiunderpaid.com/auth/action`, which 307s to `https://www.amiunderpaid.com/auth/action`; checked 2026-12-13, correcting the `www.amiunderpaid.co.uk` value `openspec/specs/site-host-routing/spec.md` recorded on 2026-11-30). Today it forwards only `{ mode, oobCode }` to `/auth/verify-email` or `/auth/reset-password`, dropping `continueUrl`. `app/pages/auth/reset-password.vue` links only to `/` on success, and `app/pages/auth/verify-email.vue` shows tab-close instructions with no continue link.
  - `server/utils/emailTemplate.ts` already renders HTML-escaped branded emails (`renderBrandedEmail`) for both `'amiunderpaid'` and `'benchmarkmyrole'`, and `server/utils/api/billingEmails.ts` establishes the Resend pattern (`resendSender` returning `null` when `resendApiKey` is unset, `{ idempotencyKey }`, `offInEmulators` in `nuxt.config.ts`).
- **Firestore & layouts:** `firestore.rules` has `users/{uid}` (admin roles and retired recruiter fields) and server-only `api_accounts/{uid}` (developers). Consumer pages use `app/layouts/default.vue` (never branching on `$siteBrand`, `CODE_STANDARDS.md` §4). Note that `default.vue` and `app/components/AmI/NavBar.vue` call `useUserRole()`, which reads `users/{uid}` via client Firestore when a user signs in (falling back to `'user'` when the doc does not exist or on error).

## Goals / Non-Goals

**Goals:**

- Ship sub-phase **1a** as a small PR straight to `main` behind a single feature switch (`consumerAccountsEnabled` / `NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED`, off by default in production, returning real server-side 404s when off) so unfinished sub-phases deploy safely without a long-lived integration branch.
- Deliver UK consumer sign-up (email, password, non-unique display name; no real name asked), log in, log out, password reset, and email verification under `/account/*`.
- Deliver all auth emails (consumer verify/reset, developer verify, admin reset) through Resend using server-generated `firebase-admin` action links, retiring Firebase's built-in email sender everywhere.
- Share one Firebase Auth user per email with Benchmark My Role while keeping consumer data in its own server-only collection (`consumer_accounts/{uid}`) and per-host sessions strictly isolated.
- Automatically provision `consumer_accounts/{uid}` (`displayName: null`, `country: 'uk'`) on first sign-in for existing Firebase logins (e.g. Benchmark My Role developers) and prompt for their display name.
- Ensure `/auth/action`, `/auth/verify-email`, and `/auth/reset-password` safely return consumers to `www.amiunderpaid.co.uk` and developers to `www.benchmarkmyrole.com` using an allowlisted `continueUrl`.
- Meet every repo standard (`CODE_STANDARDS.md` §§2–11, 80% per-file coverage, Firestore rules tests, mocked Playwright e2e).

**Non-Goals:**

- Turning `NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED` on in production (rollout step for Josh once the launch scope is complete).
- 1b features: salary, SOC-normalised job title, location, optional pay-data consent checkbox, "Now what?" CTA on cached `/salary/**` pages, public header auth links in `default.vue`/`AmI/NavBar.vue`, GDPR account deletion (`DELETE /api/account`), and privacy policy updates.
- Phases 2–8: CV upload/parsing, confirm form, CV score, full dashboard widgets, credits/Stripe, AI depth, My Next Move tools.
- USA consumer accounts (`www.amiunderpaid.com` redirects `/account/*` to `.co.uk` at the edge).

## Architecture Layer by Layer

### Layer 1: Edge, Host Routing & Feature-Switch Gate (`shared/utils/hostRouting.ts`, `nuxt.config.ts`, `server/middleware/consumer-account-gate.ts`, `server/routes/robots.txt.ts`)

- **`shared/utils/hostRouting.ts`**:
  - Add next to the existing `hosts.us` `/explorer` rule:
    ```ts
    // consumer accounts are UK-only at launch (Platform decision 7)
    { host: hosts.us, src: '^/account(/.*)?$', location: `${uk}/account$1` }
    ```
  - Behaviour verified: `/account` → `https://www.amiunderpaid.co.uk/account`, `/account/login?redirect=/account` → `https://www.amiunderpaid.co.uk/account/login?redirect=/account`, `/accountant` → `pass`.
  - On `hosts.bmr`, `/account` and `/account/*` are absent from `BMR_ALLOWLIST` so the existing catch-all redirects them to `https://www.amiunderpaid.co.uk$1`. `POST /api/developer/verify-email` is already matched by `api/developer(?:/|$)` in `BMR_ALLOWLIST`.
  - `/api/__session` passes on `hosts.uk`, `hosts.us`, and `hosts.bmr`.
  - `nuxt.config.ts` already passes `toVercelRoutes(PRODUCTION_HOSTS)` into `nitro.vercel.config.routes`, and `server/middleware/dev-host-routing.ts` already calls `resolveHostRoute(DEV_HOSTS, ...)`, so both Vercel Build Output routes and local dev (`ami-us.localhost:3000`) pick up the rule automatically on build/restart.
- **`nuxt.config.ts`**:
  - Add `CONSUMER_AUTH_ROUTE_RULES = { '/account/**': { ssr: false } }` alongside `DEVELOPER_AUTH_ROUTE_RULES` in both dev/e2e and production `routeRules`, ensuring `/account/**` is never ISR/SWR cached and never suffers Firebase Auth SSR hydration mismatches.
  - Register `consumerAccountsEnabled` in `runtimeConfig.public` (off by default in production; enabled in e2e builds unless explicitly disabled):
    ```ts
    public: {
      // ...existing public keys (firebaseProjectId, siteUrl, stripePublicKey, analytics id)
      consumerAccountsEnabled: process.env.NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED === 'true' ||
        (isE2E && process.env.NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED !== 'false');
    }
    ```
  - Update `server/utils/tests/publicRuntimeConfig.spec.ts` `PUBLIC_KEYS` allowlist to include `'consumerAccountsEnabled'`.
  - Update `scripts/dev-emulated.ts` (`emulatorEnv`) to default `NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED: env.NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED ?? 'true'` so `pnpm dev` enables consumer accounts locally while allowing `NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED=false pnpm dev` to verify the off state.
  - `pnpm dev:live` leaves it `false` unless explicitly opted in (`NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED=true pnpm dev:live`), keeping production-targeted runs safe.
- **`server/middleware/consumer-account-gate.ts`** (real server-side 404 when off):
  - Because `'/account/**': { ssr: false }` would otherwise serve a `200 OK` SPA shell before the browser runs client middleware, this Nitro server middleware intercepts requests before Nuxt renders the SPA shell.
  - Follows `server/middleware/admin-guard.ts` and `CODE_STANDARDS.md` §7 exactly:
    1. Read `loose = routedPathname(event, { strict: false })` (never 400s a stray `%` outside `/account`).
    2. If `loose !== '/account' && !loose.startsWith('/account/')`, return immediately.
    3. Decode strictly with `path = routedPathname(event)` (throws `400` on malformed escapes inside `/account`), re-check `path === '/account' || path.startsWith('/account/')`.
    4. If `useRuntimeConfig().public.consumerAccountsEnabled !== true`, throw `createError({ statusCode: 404, statusMessage: 'Page not found.' })`.
  - Catches `/account`, `/account/login`, `/account/signup`, `/account/settings`, and percent-encoded variants like `/%61ccount/login`, while leaving `/accountant` and `/auth/*` untouched.
- **`server/routes/robots.txt.ts`**:
  - Add `Disallow: /account/` alongside `Disallow: /admin/` and `Disallow: /auth/`.
  - `server/routes/sitemap.xml.ts` remains unchanged (never lists `/account/**`).

### Layer 2: Shared Pure Utilities (`shared/utils/`)

- **`shared/utils/consumerAccount.ts`** (shared by client and server):
  - `CONSUMER_DISPLAY_NAME_MIN = 2`, `CONSUMER_DISPLAY_NAME_MAX = 50`.
  - `ConsumerCountry = 'uk'` (extensible to `'uk' | 'usa'` in a future US change).
  - `ConsumerAccountProfile`:
    ```ts
    export type ConsumerAccountProfile = {
      uid: string;
      displayName: string | null;
      country: ConsumerCountry;
      createdAt: string;
      updatedAt: string;
    };
    ```
  - `normalizeDisplayName(value: unknown): string | null`: trims string, rejects non-strings, control characters, or trimmed lengths outside `[2, 50]`, returns normalized string or `null`.
  - `safeAccountRedirect(value: unknown, fallback = '/account'): string`: validates same-site relative redirect paths (`startsWith('/')`, rejects `//`, `/\`, tab/newline bypasses `/^\/[\t\n\r]*[/\\]/`, and avoids redirecting back to `/account/login` or `/account/signup`).
- **`shared/utils/authContinueUrl.ts`** (shared by `/auth/*` pages, `server/utils/authEmails.ts`, and composables):
  - `validateContinueUrl(raw: unknown, dev = false): string | null`: parses `raw` with `new URL(...)`, checks `url.origin` against allowed production origins (`https://www.amiunderpaid.co.uk`, `https://www.benchmarkmyrole.com`) plus dev origins (`http://localhost:3000`, `http://127.0.0.1:3000`, `http://ami-uk.localhost:3000`, `http://bmr.localhost:3000`) ONLY when `dev === true` (`import.meta.dev`, `CODE_STANDARDS.md` §9.5), and requires `url.pathname` to start with `/` and not start with `/auth/` (preventing redirect loops). Returns `url.toString()` or `null`.
  - `buildContinueUrl(origin: string, path: string, dev = false): string | null`: builds `${origin}${path}` and runs it through `validateContinueUrl` so neither server nor client ever accepts a disallowed URL.

### Layer 3: Firestore Data Model & Security Rules (`firestore.rules`)

- **Collection:** `consumer_accounts/{uid}` (doc ID = Firebase Auth `uid`).
- **1a document shape:**
  ```json
  {
    "displayName": "Alex Dev",
    "country": "uk",
    "createdAt": "2026-12-13T10:00:00.000Z",
    "updatedAt": "2026-12-13T10:00:00.000Z"
  }
  ```
  - `displayName` is `null` when created on first sign-in for an existing Firebase login (e.g. a Benchmark My Role developer).
  - `country` is fixed to `'uk'` at launch (Platform decision 7).
  - `displayName` is stored **only** in `consumer_accounts/{uid}`, never written to Firebase Auth `user.displayName` (Decision D2).
- **Fields explicitly deferred to 1b (not created or accepted by 1a):**
  - `salary` (`number | null`), `jobTitle` (`string | null`), `socCode` (`string | null`), `location` (`string | null`), `payDataConsent` (`boolean`), `payDataConsentAt` (`string | null`), plus `DELETE /api/account` for GDPR deletion.
- **Fields and sub-collections deferred to later phases:**
  - `consumer_accounts/{uid}/cv_versions/*` (Phase 2), credits balance & ledger / Stripe customer ID / promo grant flag (Phase 5), `defaultAiDepth` (Phase 5b).
- **Security rules (`firestore.rules`):**
  ```firestore
  // Am I Underpaid consumer accounts (openspec consumer-auth): server-only; read and written
  // exclusively through /api/account/** so future credits, consent flags and profile writes
  // cannot be tampered with from the client SDK
  match /consumer_accounts/{uid} {
    allow read, write: if false;
    match /{document=**} {
      allow read, write: if false;
    }
  }
  ```
  - Tested in `tests/firestore.spec.ts` for owner, another user, admin, and unauthenticated contexts on both `consumer_accounts/{uid}` and a nested sub-collection document.

### Layer 4: Server Email Delivery & API Routes (`server/utils/`, `server/api/`)

#### 4a. Shared Resend transport & Auth emails (`server/utils/resend.ts`, `server/utils/authEmails.ts`)

- **`server/utils/resend.ts`**:
  - Extracts `SendEmail`, `EmailMessage`, and `resendSender(apiKey, label)` from `server/utils/api/billingEmails.ts` into one shared module. (Implementation: `billingEmails.ts` imports it but does not re-export it, because Nuxt's server auto-import warned about the duplicate export; `server/api/stripe/webhook.post.ts` imports `resendSender` from `server/utils/resend.ts` directly.) Returns `null` when `apiKey` is unset; wraps `new Resend(apiKey).emails.send(message, { idempotencyKey })` and throws on `{ error }`.
- **`server/utils/authEmails.ts`**:
  - **Implementation deviation:** the copy lives in `server/utils/authEmails.ts` (`AUTH_EMAIL_COPY`, `AUTH_EMAIL_FOOTER`) in English, like every other server email (api-billing-emails D5), not in `i18n/locales/*/email.json`. That file holds the client app's negotiation email, and the locale files aren't loaded in Nitro handlers. The text is Josh's approved wording (2026-12-13), and the unit tests assert it. Renders HTML via `renderBrandedEmail` (`server/utils/emailTemplate.ts`, which runs `escapeHtml` on every heading, paragraph, CTA label, CTA URL, and brand name), and builds a matching plain-text `text` part using `getBrandName(brand)`.
  - **Action link generation & normalisation (`rewriteAuthActionLink`):**
    - Calls `getAuth().generateEmailVerificationLink(email, actionCodeSettings)` or `getAuth().generatePasswordResetLink(email, actionCodeSettings)` with `{ url: continueUrl }` (when a continue URL is set).
    - **Honouring vs. rewriting the Action URL:** In production Firebase, `generateEmailVerificationLink` / `generatePasswordResetLink` uses the Firebase Console's configured Action URL (`https://amiunderpaid.com/auth/action?mode=...&oobCode=...&apiKey=...&continueUrl=...`). However, in the local Firebase Auth emulator (`pnpm dev`), the emulator ignores Console templates and returns `http://127.0.0.1:9099/emulator/action?mode=...&oobCode=...&continueUrl=...`, which would bypass our Nuxt `/auth/action` pages. Therefore `rewriteAuthActionLink(generatedLink, actionOrigin, dev)` parses `mode`, `oobCode`, and (validated) `continueUrl` from the generated URL and normalises it to `${actionOrigin}/auth/action?mode=...&oobCode=...[&continueUrl=...]` (dropping Firebase's `apiKey` query parameter, which our `/auth/*` pages do not use). In production `actionOrigin` is `https://www.amiunderpaid.co.uk`; in dev (`import.meta.dev === true`) it uses the local consumer origin (`http://ami-uk.localhost:3000` or the current local origin).
  - **Sending & logging rules:**
    - Sender addresses (`AUTH_FROM[brand]`) are populated ONLY after Task 1.2 confirms verified domains in Resend (placeholder constants until verified; billing already uses `BenchmarkMyRole <billing@benchmarkmyrole.com>`).
    - Idempotency key: `auth-${kind}-${brand}-${sha256(actionLink).slice(0, 16)}`. (Implementation: the planned per-address, per-minute key was dropped after review. Every send makes a new link, and Resend answers `409` to a reused key whose content changed, so a resend within the same minute would have failed. A retry of the same send still shares the key; double-clicks are covered by the per-uid/per-email rate limits.)
    - When `deps.send === null`:
      - If `isDev` (`import.meta.dev === true`, where `resendApiKey` is blanked by `offInEmulators`), log the generated action link to the server console (`console.info('[dev auth email]', kind, brand, actionLink)`) so local emulator testing works end-to-end without sending real email.
      - If `!isDev` (production misconfiguration: `RESEND_API_KEY` unset), throw opaque `500` (`CODE_STANDARDS.md` §9.4) — never silently pretend an email was sent in production.
    - When Resend fails/throws: log a redacted diagnostic (`redactCredentials(...)`) containing **neither the action link nor the full email address**, and throw opaque `503` (`'Temporarily unavailable. Please retry shortly.'`, `CODE_STANDARDS.md` §9.3–§9.4). A failed reset send also alerts support first (Josh confirmed the `503` on 2026-12-13, after review).
    - On `generatePasswordResetLink` throwing `auth/user-not-found`: swallow silently, send nothing, and return `{ ok: true }` (no account enumeration).
  - **Rate limits for auth emails (via `checkRateLimit` in `server/utils/api/rateLimit.ts`):**
    - Verification email: per-IP (e.g. `10` / min) **and** per-uid (`3` / 15 min, keyed `uid:verify-email:${uid}`).
    - Password reset: per-IP (e.g. `10` / min) **and** per-normalised-email (`3` / 15 min, keyed `email:reset-password:${sha256(normalisedEmail)}` so raw email addresses are never stored in Redis keys).

#### 4b. Consumer utilities & routes (`server/utils/consumer/account.ts`, `server/api/account/**`, `server/api/developer/verify-email.post.ts`, `server/api/auth/reset-password.post.ts`)

- **`server/utils/consumer/account.ts`** (mirrors `server/utils/api/developer.ts`):
  - `CONSUMER_ACCOUNTS_COLLECTION = 'consumer_accounts'`.
  - `CONSUMER_IP_LIMITS = { create: 10, read: 60, update: 20, verifyEmail: 10, resetPassword: 10 } as const`.
  - `requireConsumerAccountsEnabled()`: checks `useRuntimeConfig().public.consumerAccountsEnabled === true`, throwing opaque `404` (`'Not found.'`) when off. Called **first** in every `/api/account/**` handler.
  - `requireConsumer(event)`: mirrors `requireDeveloper(event)` in `server/utils/api/developer.ts` — extracts `Authorization: Bearer <token>`, calls `getAuth().verifyIdToken(token)` (imported from `firebase-admin/auth`), returns `{ uid, emailVerified, email }`, throws opaque `401` (`'Sign in to continue.'`).
  - `limitConsumerByIp(event, route, now)`: enforces `CONSUMER_IP_LIMITS[route]` via `checkRateLimit`, sets `Retry-After`, throws opaque `429`.
  - `defineConsumerHandler(handler)`: passes through h3 errors, logs unexpected errors via `redactCredentials(...)`, throws opaque `503`.
  - `getConsumerAccount`, idempotent `createConsumerAccount` (Firestore `doc(uid).create(...)` catching gRPC `ALREADY_EXISTS` code `6`), `updateConsumerDisplayName` (`404` when doc missing, updates `displayName` + `updatedAt`).
- **Consumer endpoints under `server/api/account/`** (ALL call `requireConsumerAccountsEnabled()` first):
  - `POST /api/account` (`index.post.ts`): `requireConsumerAccountsEnabled()` → `limitConsumerByIp('create')` → `requireConsumer` → optional `{ displayName }` validation (`400` if present and invalid) → `createConsumerAccount` → `201`/`200` `{ profile, created }`.
  - `GET /api/account` (`index.get.ts`): `requireConsumerAccountsEnabled()` → `limitConsumerByIp('read')` → `requireConsumer` → `getConsumerAccount` → `{ profile }` or `404`.
  - `PATCH /api/account` (`index.patch.ts`): `requireConsumerAccountsEnabled()` → `limitConsumerByIp('update')` → `requireConsumer` → `{ displayName }` validation (`400`) → `updateConsumerDisplayName` → `{ profile }` or `404`.
  - `POST /api/account/verify-email` (`verify-email.post.ts`): `requireConsumerAccountsEnabled()` → `limitConsumerByIp('verifyEmail')` → `requireConsumer` → if `emailVerified` return `200 { sent: false, alreadyVerified: true }` → per-uid rate limit → `sendVerificationEmail({ brand: 'amiunderpaid', email, continueUrl: consumerAccountUrl, ... })` → `200 { sent: true }`.
  - `POST /api/account/reset-password` (`reset-password.post.ts`): `requireConsumerAccountsEnabled()` → `limitConsumerByIp('resetPassword')` → validate `{ email }` (`400` on invalid email) → per-hashed-email rate limit → `sendPasswordResetEmail({ brand: 'amiunderpaid', email, continueUrl: consumerLoginUrl, ... })` → always `200 { ok: true }`.
- **Live developer & admin auth email endpoints (NOT gated by `requireConsumerAccountsEnabled()`):**
  - `POST /api/developer/verify-email` (`server/api/developer/verify-email.post.ts`): wrapped in `defineDeveloperHandler`, calls `limitByIp(event, 'verifyEmail')` (added to `DEVELOPER_IP_LIMITS` in `server/utils/api/developer.ts`) → `requireDeveloper(event)` → if `emailVerified` return `200 { sent: false, alreadyVerified: true }` → per-uid rate limit → `sendVerificationEmail({ brand: 'benchmarkmyrole', email, continueUrl: developerDashboardUrl, ... })` → `200 { sent: true }`.
  - `POST /api/auth/reset-password` (`server/api/auth/reset-password.post.ts`): used by `useAuth().resetPassword(email)` on `/admin/login`. Rate-limited per IP and per hashed email; validates `{ email }` (`400`); always the `amiunderpaid` brand (implementation: the planned `isDeveloperHost` branch was dropped, because `/api/auth/*` isn't on the BenchmarkMyRole allowlist and is only served on amiunderpaid, where the admin login lives), no `continueUrl` for admin (so `/auth/reset-password` keeps its existing `/` fallback); calls `sendPasswordResetEmail(...)`; always returns `200 { ok: true }` (fixing account enumeration on `/admin/login` too).

### Layer 5: Client Composable & Middleware (`app/composables/`, `app/middleware/`)

- **`app/middleware/consumer-enabled.ts`**:
  - Client-side companion to `server/middleware/consumer-account-gate.ts`: checks `useRuntimeConfig().public.consumerAccountsEnabled === true`, calling `abortNavigation(createError({ statusCode: 404, statusMessage: 'Page not found', fatal: true }))` when off so SPA navigations to `/account/*` also 404.
- **`app/middleware/consumer.ts`**:
  - Mirrors `app/middleware/developer.ts`: awaits `getCurrentUser()`; if falsy, returns `navigateTo({ path: '/account/login', query: { redirect: to.fullPath } })`.
- **`app/composables/useConsumerAccount.ts`**:
  - Reactive state from `useCurrentUser()` (`CODE_STANDARDS.md` §3); `useFirebaseAuth()` only for SDK calls (`createUserWithEmailAndPassword`, `signInWithEmailAndPassword`, `signOut`) and `authStateReady()`. Does **not** import Firebase's `sendEmailVerification` or `sendPasswordResetEmail`.
  - Global reactive profile cache via `useState<ConsumerAccountProfile | null>('consumerProfile', () => null)`.
  - Methods:
    - `signUp(email, password, displayName)`: validates `displayName` locally first, calls `createUserWithEmailAndPassword`, calls `ensureAccount(displayName)` (`POST /api/account`), calls `resendVerification()` (`POST /api/account/verify-email`), caches `profile`.
    - `signIn(email, password)`: calls `signInWithEmailAndPassword`, calls `ensureAccount()` (`POST /api/account` with no `displayName`, idempotent), caches `profile`.
    - `signOut()`: calls `firebaseSignOut(auth)` and clears `consumerProfile` state.
    - `loadProfile()`: calls `GET /api/account`; on `404` falls back to `ensureAccount()` (`POST /api/account`), caches and returns `profile`.
    - `updateDisplayName(displayName)`: calls `PATCH /api/account`, updates cached `profile`.
    - `resendVerification()`: calls `POST /api/account/verify-email` with Bearer ID token.
    - `refreshVerification()`: calls `user.value.reload()` + `user.value.getIdToken(true)`, returns `user.value.emailVerified`.
    - `sendPasswordReset(email)`: calls `POST /api/account/reset-password` with `{ email }`.
    - `errorMessage(error)`: maps Firebase auth error codes (`auth.errors.*`) and HTTP status codes (`account.consumer.errors.*`) to translated strings.
- **`app/composables/useDeveloperAccount.ts`**:
  - Replaces client-side `sendEmailVerification(credential.user)` / `sendEmailVerification(user.value)` with `call('verify-email', { method: 'POST' })` (`POST /api/developer/verify-email` with Bearer ID token). Removes the `sendEmailVerification` import from `firebase/auth`.
- **`app/composables/useAuth.ts`**:
  - Replaces client-side `sendPasswordResetEmail(auth, email)` with `$fetch('/api/auth/reset-password', { method: 'POST', body: { email } })` (optional `endpoint` argument defaulting to `'/api/auth/reset-password'`, so `ModalForgotPassword` can target `'/api/account/reset-password'` on consumer login and `'/api/auth/reset-password'` on admin login). Removes the `sendPasswordResetEmail` import from `firebase/auth`.

### Layer 6: Components & Pages (`app/components/`, `app/pages/`)

- **Components (`app/components/Account/`):**
  - `AccountAuthForm.vue`: handles `mode: 'login' | 'signup'`. Uses `default` layout styling (Tailwind v4 utilities, `AmIButton` / form inputs). In `signup` mode shows Display Name (with `[JOSH_WORDING]` placeholder helper note explaining why we ask for a display name and not a real name), Email, Password. In `login` mode shows Email, Password, a `[JOSH_WORDING]` notice explaining that one login is shared with Benchmark My Role, and a "Forgot password?" button opening `ModalForgotPassword` with `endpoint="/api/account/reset-password"` and a shared-password notice. Switches between `/account/login` and `/account/signup` preserving validated `?redirect=`.
  - `AccountVerifyEmail.vue`: mirrors `DeveloperVerifyEmail.vue`, bound to `useConsumerAccount()`. Shown on `/account` and `/account/settings` when `user && !user.emailVerified`.
  - `AccountDisplayNamePrompt.vue`: shown prominently on `/account` when `profile && !profile.displayName` (existing Benchmark My Role developer / admin first sign-in), saving via `PATCH /api/account`.
- **Modified `app/components/Modal/ForgotPassword.vue`:**
  - Accepts optional `endpoint` prop (default `'/api/auth/reset-password'`) and optional `note` prop (so `/account/login` can pass the `[JOSH_WORDING]` shared-password notice while `/admin/login` stays unchanged). Calls `useAuth().resetPassword(resetEmail.value, props.endpoint)`.
- **Pages (`app/pages/account/`):**
  - All four pages use the `default` layout (zero `$siteBrand` branching, `CODE_STANDARDS.md` §4), declare `definePageMeta({ country: 'uk', middleware: [...] })` with `'consumer-enabled'` first, and set `useSeoMeta({ robots: 'noindex, nofollow', ... })`.
  - `app/pages/account/login.vue` — `middleware: ['consumer-enabled']`; renders `<AccountAuthForm mode="login" />`; redirects already-signed-in users to `safeAccountRedirect(route.query.redirect)`.
  - `app/pages/account/signup.vue` — `middleware: ['consumer-enabled']`; renders `<AccountAuthForm mode="signup" />`; redirects already-signed-in users to `safeAccountRedirect(route.query.redirect)`.
  - `app/pages/account/index.vue` — `middleware: ['consumer-enabled', 'consumer']`; loads profile via `loadProfile()`, shows `<AccountVerifyEmail>` if unverified, `<AccountDisplayNamePrompt>` if `!profile.displayName`, otherwise renders minimal 1a signed-in home (greeting with `profile.displayName`, link to `/account/settings`, Sign out button).
  - `app/pages/account/settings.vue` — `middleware: ['consumer-enabled', 'consumer']`; shows `<AccountVerifyEmail>` if unverified, read-only email + verification status, Display Name edit form (`PATCH /api/account`), Password reset section (including the `[JOSH_WORDING]` shared-password notice + button calling `sendPasswordReset(user.email)`), and Sign out button.
- **Modified Firebase action pages (`app/pages/auth/`):**
  - `app/pages/auth/action.vue`: forward `continueUrl` (when string) alongside `mode` and `oobCode` to `/auth/verify-email` and `/auth/reset-password`; use `$t('account.action.loading')`.
  - `app/pages/auth/verify-email.vue`: validate `route.query.continueUrl` with `validateContinueUrl(raw, import.meta.dev)`; use `$t('account.email-verification.loading')`; on success keep existing close-tab steps and render a validated `<a :href="safeContinueUrl">` button when present.
  - `app/pages/auth/reset-password.vue`: validate `route.query.continueUrl` with `validateContinueUrl(raw, import.meta.dev)`; switch raw `getAuth()` to `useFirebaseAuth()`; display the `[JOSH_WORDING]` shared-password notice; on success link to `safeContinueUrl` when valid, otherwise fall back to `navigateTo('/')` so admin flow and `e2e/reset-password.spec.ts` keep passing.

### Layer 7: i18n, Privacy Policy Hand-off & Copy Placeholders

- Extend `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json` in lockstep (verified by `pnpm lint:i18n`). The auth email copy is server-side (see Layer 4's implementation deviation), so `email.json` is unchanged.
- **Josh wording placeholders (flagged in Task 1.4):**
  - Display-name personal-data helper note on `/account/signup` and `AccountDisplayNamePrompt.vue`.
  - Shared-login / shared-password notice on `/account/login`, `ModalForgotPassword` (consumer mode), `/account/settings` password-reset section, and `/auth/reset-password`.
  - Resend auth email subjects, headings, paragraphs, and CTA labels (in `server/utils/authEmails.ts`, see above).
- **Privacy policy hand-off for 1b (`CODE_STANDARDS.md` §9.8):**
  - `i18n/locales/en-GB/privacy-policy.json` section 4 (`cookies.body.4`) already discloses sign-in session storage (`"and, if you sign in, your sign-in session. These are not used for tracking."`).
  - 1b updates section 1, adds the consumer accounts section, and broadens Resend in section 3 from developer emails to account emails on both sites before public links and the "Now what?" CTA ship.

## Decisions

### D1. Server-only `consumer_accounts/{uid}` (`allow read, write: if false`) vs. client Firestore reads

- **Decision:** Server-only, accessed exclusively through `/api/account/**` with Firebase ID token verification.
- **Rationale:** Matches `api_accounts/{uid}` and `CODE_STANDARDS.md` §7. Later phases add credits balances, promo flags, Stripe customer IDs, consent audit fields, and CV version sub-collections under `consumer_accounts/{uid}`. Keeping the collection server-only from day one avoids a brittle client-side field denylist and keeps client pages free of direct Firestore SDK dependencies.
- **Alternative rejected:** Client `isOwner(uid)` reads/writes on `consumer_accounts/{uid}`.

### D2. Store `displayName` exclusively in `consumer_accounts/{uid}`, not on Firebase Auth `user.displayName`

- **Decision:** Keep `displayName` solely in `consumer_accounts/{uid}`.
- **Rationale:** Platform decision 3 requires that deleting a consumer account in 1b removes all consumer data while preserving the Firebase Auth user if a developer account or admin role is attached. Keeping `displayName` out of Firebase Auth ensures zero consumer personal data remains on the shared Auth record after deletion and avoids dual-source-of-truth drift.

### D3. Non-unique display name (2–50 chars, trimmed)

- **Decision:** Display names are non-unique personal labels (2–50 chars after trim), confirmed with Josh.
- **Rationale:** The display name only greets the signed-in user on their own pages (never a public handle). No uniqueness index or reservation collection is needed.

### D4. Server-generated action links normalised onto `/auth/action` with allowlisted `continueUrl`

- **Decision:** Generate verification and password-reset links on the server with `firebase-admin` (`getAuth().generateEmailVerificationLink` / `generatePasswordResetLink`), passing `{ url: continueUrl }`, and normalise the returned URL onto `${actionOrigin}/auth/action?mode=...&oobCode=...[&continueUrl=...]` before embedding it in the Resend email. `/auth/action` forwards `continueUrl` to `/auth/verify-email` and `/auth/reset-password`, which validate it via `shared/utils/authContinueUrl.ts`.
- **Rationale:** Production Firebase already builds links against the project's Action URL (`https://amiunderpaid.com/auth/action`, the US apex, which 307s to www), whereas the local Firebase Auth emulator returns `http://127.0.0.1:9099/emulator/action` (which would bypass our Nuxt `/auth/*` pages). Normalising onto `${actionOrigin}/auth/action` makes production and emulator flows identical, drops the unused `apiKey` query parameter, and keeps `/auth/action` + allowlisted `continueUrl` as the single safe return path for both `www.amiunderpaid.co.uk` and `www.benchmarkmyrole.com` without expanding `BMR_ALLOWLIST` or risking open redirects.

### D5. Unlinked from public header in 1a; non-blocking verification banner

- **Decision:** Leave `app/layouts/default.vue` and `app/components/AmI/NavBar.vue` unchanged in 1a; allow unverified users onto `/account` and `/account/settings` with an `AccountVerifyEmail` banner (confirmed with Josh).
- **Rationale:** Public discovery waits for 1b when the privacy policy is updated and GDPR account deletion ships. Non-blocking verification mirrors `DeveloperVerifyEmail` on `/dashboard`.

### D6. Client-only rendering (`ssr: false`) for `/account/**`

- **Decision:** Add `'/account/**': { ssr: false }` to `nuxt.config.ts` `routeRules` (both dev/e2e and production).
- **Rationale:** Matches `/admin/**` and `DEVELOPER_AUTH_ROUTE_RULES`. Guarantees zero ISR/SWR caching on authenticated routes and clean Firebase Auth hydration.

### D7. Reuse existing Redis rate limiter (`server/utils/api/rateLimit.ts`)

- **Decision:** Use `checkRateLimit` from `server/utils/api/rateLimit.ts` for `/api/account/**`, `/api/developer/verify-email`, and `/api/auth/reset-password` per-IP, per-uid, and per-hashed-email limits.
- **Rationale:** Backed by Upstash Redis across Vercel serverless instances with an automatic fail-open in-memory fallback when Redis is unset.

### D8. Single public runtimeConfig feature switch with server-side 404 gate

- **Decision:** Place the feature switch in `runtimeConfig.public.consumerAccountsEnabled` (`NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED`, off by default in production, enabled in `pnpm dev` and `E2E=true`), enforced on the server by `server/middleware/consumer-account-gate.ts` (real HTTP 404 on `/account` and `/account/**` using `routedPathname`) and `requireConsumerAccountsEnabled()` (opaque 404 on every `/api/account/**` route), plus `app/middleware/consumer-enabled.ts` on client-side SPA navigation.
- **Rationale:** A client-only middleware on an `ssr: false` route still returns HTTP `200` with the SPA shell from the server; the Nitro middleware ensures production returns a genuine HTTP `404`. Keeping the boolean in `runtimeConfig.public` gives server handlers, page middleware, and future 1b–8 UI one shared source of truth with zero drift. Updating `server/utils/tests/publicRuntimeConfig.spec.ts` keeps the C4 public-config guard honest.
- **Reuse in later sub-phases:** 1b ("Now what?" CTA inside `<ClientOnly>` on cached `/salary/**`, header links, profile/deletion routes) and Phases 2–8 reuse the same switch, middleware, and `requireConsumerAccountsEnabled()`. Note that cached ISR `/salary/**` pages bake `runtimeConfig.public` into their payload until redeploy/purge when Josh flips the production env var at rollout.
- **Live routes remain active:** `/auth/action`, `/auth/verify-email`, `/auth/reset-password`, `POST /api/developer/verify-email`, and `POST /api/auth/reset-password` are live for developers and admins today and are NOT gated by `consumerAccountsEnabled`.

### D9. Branded auth emails via Resend with per-site endpoints (`server/utils/authEmails.ts`)

- **Decision:** Replace Firebase's built-in email sender everywhere with Resend via one shared `server/utils/authEmails.ts` utility (using a shared `server/utils/resend.ts` sender also used by `billingEmails.ts`, `renderBrandedEmail` from `server/utils/emailTemplate.ts`, and approved English copy kept in `server/utils/authEmails.ts`). Expose thin site-specific endpoints rather than one host-sniffing endpoint:
  - Verification: `POST /api/account/verify-email` (behind `requireConsumerAccountsEnabled()`, consumer brand) and `POST /api/developer/verify-email` (live, developer brand).
  - Password reset: `POST /api/account/reset-password` (behind `requireConsumerAccountsEnabled()`, consumer brand, `/account/login` continue URL) and `POST /api/auth/reset-password` (live, admin login).
- **Rationale:**
  1. `BMR_ALLOWLIST` already allows `api/developer(?:/|$)` and redirects all other `/api/*` paths on `www.benchmarkmyrole.com` to `www.amiunderpaid.co.uk`. Putting developer verification at `/api/developer/verify-email` works on `www.benchmarkmyrole.com` with zero edge-routing expansion.
  2. Separate consumer vs. developer/admin endpoints cleanly isolate the `requireConsumerAccountsEnabled()` gate so production developer verification and admin password reset keep working while the consumer switch is off.
  3. Brand and `continueUrl` are fixed by the server per endpoint (never accepted from client request bodies), eliminating spoofing and open-redirect vectors.
- **Alternative rejected:** One unified `/api/auth/verify-email` endpoint accepting a client-supplied `brand` or reading the `Host` header. Would require expanding `BMR_ALLOWLIST`, would complicate gating consumer vs. developer traffic behind `consumerAccountsEnabled`, and could break on preview hosts / `localhost` where the host doesn't identify the brand.

## Risks / Trade-offs

- **Resend verified domains & sending addresses:** Resend rejects emails sent from unverified domains. **Mitigation:** Pre-flight Task 1.2 confirms verified domains in Resend and locks in the approved `From` addresses for both Am I Underpaid and Benchmark My Role before implementation.
- **Firebase Console Authorized Domains (`auth/unauthorized-continue-uri`):** `generateEmailVerificationLink` / `generatePasswordResetLink` with `{ url: continueUrl }` rejects domains not listed in Firebase Console → Authentication → Settings → Authorized domains. **Mitigation:** Pre-flight Task 1.1 verifies both production domains (`www.amiunderpaid.co.uk`, `www.benchmarkmyrole.com`) and the Email Action URL before implementation.
- **`useUserRole()` client Firestore read on `default` layout:** Because consumer pages use `app/layouts/default.vue`, signing in triggers `useUserRole()`'s `getDoc(doc(db, 'users', uid))`. In production/emulators this succeeds cleanly (`isOwner` is allowed on `users/{uid}`). In Playwright e2e, unmocked Firestore WebChannel calls could stall. **Mitigation:** `e2e/consumer-auth.spec.ts` aborts Firestore requests alongside Google Analytics / Google Tag Manager so `useUserRole` falls back immediately with zero live traffic.
- **Transient failure between Firebase `createUserWithEmailAndPassword` and `POST /api/account`:** If the network drops mid-signup, the user exists in Firebase Auth without a consumer doc. **Mitigation:** `loadProfile()` catches `404` and calls idempotent `POST /api/account`, creating the doc with `displayName: null` and showing `AccountDisplayNamePrompt` to self-heal.
- **Developer portal E2E mock update:** Switching `useDeveloperAccount.ts` from Firebase's `sendEmailVerification` to `POST /api/developer/verify-email` changes the network request `e2e/developer-portal.spec.ts` intercepts. **Mitigation:** Task 9.2 updates `mockDeveloperApi` in `e2e/developer-portal.spec.ts` to handle `POST /api/developer/verify-email`, ensuring zero regression on existing developer portal tests.
