# consumer-auth Specification

## Purpose

Consumer accounts on amiunderpaid (sub-phase 1a of the logged-in section): sign-up, login and settings at `/account/*`, a server-only `consumer_accounts/{uid}` profile, one Firebase login shared with BenchmarkMyRole with a session per site, and branded verification and password-reset emails for both sites sent through Resend. Everything consumer-facing stays behind the off-by-default `consumerAccountsEnabled` switch.

## Requirements

### Requirement: Feature switch gates all consumer account pages, routes and UI

The entire logged-in consumer accounts feature (1a and subsequent sub-phases) SHALL be controlled by a single runtime switch (`consumerAccountsEnabled`, backed by `NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED`) that defaults to `false` when unset in production. When the switch is `false`, requests to `/account` and `/account/**` MUST receive a real HTTP 404 from the server (matching the decoded routed path, including percent-encoded variants such as `/%61ccount/login`) as well as aborting with 404 on client-side navigation, all `/api/account/**` endpoints MUST reject requests with an opaque 404 before performing auth, rate-limit, email, or database work, and no link or button to `/account/*` SHALL render anywhere on the site. The existing project-wide Firebase email action pages (`/auth/action`, `/auth/verify-email`, `/auth/reset-password`), developer verification (`POST /api/developer/verify-email`), and admin password reset (`POST /api/auth/reset-password`) MUST remain available regardless of the switch because developers and admins rely on them in production.

#### Scenario: Consumer pages return a real HTTP 404 when the switch is off

- **WHEN** `consumerAccountsEnabled` is `false` and a client requests `/account`, `/account/login`, `/account/signup`, `/account/settings`, or `/%61ccount/login`
- **THEN** the server responds with HTTP 404 (not a 200 SPA shell and not a redirect to `/account/login`)

#### Scenario: Consumer API routes refuse when the switch is off

- **WHEN** `consumerAccountsEnabled` is `false` and a client calls `GET /api/account`, `POST /api/account`, `PATCH /api/account`, `POST /api/account/verify-email`, or `POST /api/account/reset-password` (with or without a bearer token)
- **THEN** the server responds with HTTP 404 and an opaque error message without accessing Firestore, Firebase Auth, or Resend

#### Scenario: Shared email action pages and live developer/admin auth email routes stay active when the switch is off

- **WHEN** `consumerAccountsEnabled` is `false` and a developer or admin triggers `POST /api/developer/verify-email`, `POST /api/auth/reset-password`, or opens `/auth/action` / `/auth/reset-password`
- **THEN** those endpoints and pages operate normally

### Requirement: Consumer sign-up with email, password and display name

A UK visitor SHALL be able to create a consumer account at `/account/signup` on `www.amiunderpaid.co.uk` using an email address, a password, and a display name. The sign-up form MUST NOT ask for a real name. Display names SHALL be non-unique personal labels between 2 and 50 characters after trimming leading and trailing whitespace, used to greet the user on their own pages. On sign-up, the system SHALL create the Firebase Auth user, request a branded Am I Underpaid verification email via `POST /api/account/verify-email` (delivered through Resend with a continue URL returning to `/account`), create the user's consumer profile in `consumer_accounts/{uid}` with `displayName`, `country: 'uk'`, `createdAt`, and `updatedAt`, and navigate to `/account` (or a validated same-site `?redirect=` path). All visible text MUST come from i18n files.

#### Scenario: Successful consumer sign-up

- **WHEN** a visitor submits a valid email, password, and display name (`"Alex Dev"`) at `/account/signup`
- **THEN** a Firebase Auth user is created, `POST /api/account/verify-email` sends an Am I Underpaid-branded verification email via Resend with a consumer continue URL, a `consumer_accounts/{uid}` profile is created with `displayName: "Alex Dev"` and `country: "uk"`, and the visitor lands on `/account`

#### Scenario: Duplicate display name is allowed

- **WHEN** a second visitor signs up with a different email and the same display name `"Alex"`
- **THEN** the account is created without a uniqueness conflict

#### Scenario: Invalid display name is rejected

- **WHEN** a visitor submits a display name shorter than 2 characters or longer than 50 characters after trimming
- **THEN** the request is rejected with a validation error and no consumer profile is created or modified

#### Scenario: Existing email address at sign-up

- **WHEN** a visitor submits an email that already has a Firebase Auth account (such as an existing Benchmark My Role developer)
- **THEN** sign-up displays an error guiding them to log in instead

### Requirement: Shared Firebase login with independent per-site sessions and consumer profile creation

Am I Underpaid and Benchmark My Role SHALL share one Firebase Auth login per email address, while each site keeps its own independent browser session (host-only `__session` cookie and origin-scoped client auth persistence). Consumer account data MUST live only in `consumer_accounts/{uid}`, never in `users` or `api_accounts`, and consumer `displayName` MUST be stored in `consumer_accounts/{uid}` rather than on the shared Firebase Auth user profile. The consumer login and password-reset screens MUST inform the user that the login and password are shared with Benchmark My Role.

When an existing Firebase Auth user who has no `consumer_accounts/{uid}` document (such as a Benchmark My Role developer, who signed up with email and password only) signs in at `/account/login`, the system SHALL perform an idempotent creation of `consumer_accounts/{uid}` on first sign-in with `displayName: null` and `country: 'uk'`, and `/account` MUST prompt them to set a display name until one is saved.

#### Scenario: Existing Benchmark My Role developer signs in on Am I Underpaid

- **WHEN** a user who already registered on `www.benchmarkmyrole.com` signs in at `https://www.amiunderpaid.co.uk/account/login`
- **THEN** sign-in succeeds, `consumer_accounts/{uid}` is created with `displayName: null` and `country: "uk"`, and `/account` prompts them to choose a display name

#### Scenario: Missing display name completed on first sign-in

- **WHEN** the signed-in user submits a valid display name in the missing-display-name prompt
- **THEN** `consumer_accounts/{uid}` is updated with the trimmed `displayName` and a new `updatedAt`, and the prompt clears to show their signed-in account home

#### Scenario: Independent sessions across sites

- **WHEN** a user signs in on `www.amiunderpaid.co.uk`
- **THEN** their session cookie and client auth state are scoped to `www.amiunderpaid.co.uk` and do not sign them in on `www.benchmarkmyrole.com` (and signing out on one host does not sign them out on the other)

#### Scenario: Retried profile creation is idempotent

- **WHEN** `POST /api/account` is called for a user who already has a `consumer_accounts/{uid}` document with a saved `displayName`
- **THEN** the existing document is returned unchanged with HTTP 200 and its `displayName` is not overwritten

### Requirement: Consumer login, logout and route protection

A consumer SHALL be able to sign in at `/account/login`, view `/account` and `/account/settings` while signed in, and sign out from `/account` or `/account/settings`. Signed-out visitors opening `/account` or `/account/settings` (when the feature switch is on) MUST be redirected to `/account/login` with `?redirect=` preserving their intended same-site path before page content renders. Any `?redirect=` query parameter MUST be restricted to safe same-site relative paths (rejecting external URLs and protocol-relative paths such as `//evil.com` or `/\evil.com`).

#### Scenario: Signed-out visitor visits /account

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-out visitor navigates to `/account/settings`
- **THEN** they are redirected to `/account/login?redirect=/account/settings` without `/account/settings` rendering first

#### Scenario: Open-redirect query parameter is ignored

- **WHEN** a visitor signs in at `/account/login?redirect=//evil.example/phish`
- **THEN** they are redirected to `/account`, not to `evil.example`

#### Scenario: Consumer signs out

- **WHEN** a signed-in consumer clicks Sign out on `/account` or `/account/settings`
- **THEN** Firebase Auth signs them out, their session on the consumer host ends, and they are navigated to `/account/login`

### Requirement: Branded auth emails via Resend with anti-enumeration and rate limits

All verification and password-reset emails across Am I Underpaid and Benchmark My Role (including admin password resets) SHALL be generated server-side using `firebase-admin` (`generateEmailVerificationLink` / `generatePasswordResetLink`), normalised onto `/auth/action` with an allowlisted `continueUrl`, rendered with site-specific branding (HTML-escaped plus a plain-text part, approved English copy kept in `server/utils/authEmails.ts`, like every server email), and sent through Resend using the server's private `resendApiKey`. Firebase's built-in email sender MUST NOT be used.

- Verification endpoints (`POST /api/account/verify-email`, `POST /api/developer/verify-email`) MUST verify the caller's Firebase ID token, enforce both per-IP and per-uid rate limits, derive brand and `continueUrl` server-side (never trusting client-supplied brand or arbitrary URLs), and skip sending if the user is already verified.
- Password-reset endpoints (`POST /api/account/reset-password`, `POST /api/auth/reset-password`) MUST validate the email format (`400` on invalid input), enforce both per-IP and per-email rate limits, swallow unknown-account errors without sending, and always respond with HTTP `200` so callers cannot enumerate registered accounts.
- Resend delivery failures MUST return an opaque HTTP `503`. Generated links and full email addresses MUST NEVER be logged in production. In local development (`import.meta.dev` only), when no Resend key is configured, the generated link MAY be logged to the server console for emulator testing.

#### Scenario: Unverified consumer resends verification email

- **WHEN** an unverified consumer clicks "Resend verification email"
- **THEN** the client calls `POST /api/account/verify-email` with their Bearer ID token, the server generates a verification link with a consumer continue URL and sends an Am I Underpaid-branded email via Resend, and a confirmation status message is displayed

#### Scenario: Unverified consumer checks status after verifying in another tab

- **WHEN** an unverified consumer clicks "I've verified my email" after completing verification
- **THEN** their Firebase Auth state and ID token refresh, and the verification banner disappears

#### Scenario: Password reset does not reveal whether an email is registered

- **WHEN** a visitor submits an unregistered email address to `POST /api/account/reset-password` or `POST /api/auth/reset-password`
- **THEN** the server sends no email and responds with HTTP 200 identical to a registered email

#### Scenario: Resend failure returns opaque 503

- **WHEN** Resend rejects or fails an auth email send request
- **THEN** the endpoint responds with HTTP 503 and an opaque error message, without logging the generated link or full email address

### Requirement: Consumer settings management

From `/account/settings`, a signed-in consumer SHALL be able to view their email address and verification status (with resend/refresh when unverified), update their display name, trigger a password reset email via `POST /api/account/reset-password` (with a notice that resetting changes the shared Benchmark My Role password too), and sign out.

#### Scenario: Consumer updates display name in settings

- **WHEN** a signed-in consumer saves a new valid display name on `/account/settings`
- **THEN** `PATCH /api/account` updates `displayName` and `updatedAt` in `consumer_accounts/{uid}` and confirms the update

### Requirement: Multi-site email action links return users to their originating site

Because both sites share `/auth/action` on `www.amiunderpaid.co.uk` as their email action handler, `/auth/action` SHALL preserve the `continueUrl` query parameter when forwarding to `/auth/verify-email` and `/auth/reset-password`. Both handler pages MUST validate `continueUrl` against an explicit origin allowlist (`https://www.amiunderpaid.co.uk` and `https://www.benchmarkmyrole.com` in production; plus local dev hosts in dev mode only) and safe non-`/auth/` paths before rendering a return link. Invalid or untrusted `continueUrl` values MUST be ignored.

#### Scenario: Consumer completes password reset

- **WHEN** a consumer opens a password-reset link carrying `continueUrl=https://www.amiunderpaid.co.uk/account/login` and saves their new password
- **THEN** `/auth/action` forwards `continueUrl` to `/auth/reset-password`, and the success screen offers a link back to `https://www.amiunderpaid.co.uk/account/login`

#### Scenario: Developer verifies email via shared action URL

- **WHEN** a developer opens a verification link carrying `continueUrl=https://www.benchmarkmyrole.com/dashboard`
- **THEN** `/auth/action` forwards `continueUrl` to `/auth/verify-email`, verification succeeds, and the success screen offers a link back to `https://www.benchmarkmyrole.com/dashboard`

#### Scenario: Untrusted continueUrl is rejected

- **WHEN** a visitor opens `/auth/verify-email?mode=verifyEmail&oobCode=valid&continueUrl=https://evil.example/steal`
- **THEN** the untrusted `continueUrl` is discarded and no link to `evil.example` is rendered

### Requirement: Authenticated consumer API endpoints with opaque errors

All authenticated endpoints under `/api/account/**` MUST verify the caller's Firebase ID token from the `Authorization: Bearer <token>` header, apply per-IP rate limiting, validate input server-side, and return opaque error messages (`400` invalid input, `401` unauthenticated, `404` disabled feature or profile not found on `GET`/`PATCH`, `429` rate limited with `Retry-After`, `503` unexpected downstream outage) without exposing provider names, country routing details, or internal error messages.

#### Scenario: Missing or invalid bearer token

- **WHEN** `consumerAccountsEnabled` is `true` and a client calls `GET /api/account`, `POST /api/account`, `PATCH /api/account`, or `POST /api/account/verify-email` without a valid Firebase ID token
- **THEN** the server responds with HTTP 401 and an opaque error message

#### Scenario: Rate limit exceeded

- **WHEN** an IP exceeds the per-minute request limit on `/api/account`
- **THEN** the server responds with HTTP 429, a `Retry-After` header, and an opaque error message

### Requirement: Consumer account pages are unlinked from the public header and excluded from search indexing in 1a

In 1a, `/account/*` pages SHALL use the default consumer layout without adding public sign-in or sign-up links to the global header (`default.vue` / `AmI/NavBar.vue`), SHALL NOT be listed in any sitemap, SHALL emit `noindex, nofollow` robots metadata, and SHALL be disallowed in `/robots.txt` (`Disallow: /account/`).

#### Scenario: Search engine crawls robots.txt

- **WHEN** a crawler requests `/robots.txt`
- **THEN** the response includes `Disallow: /account/`
