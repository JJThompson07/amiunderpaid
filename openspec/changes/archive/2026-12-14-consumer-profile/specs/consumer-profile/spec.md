<!-- cspell:ignore ccount tickbox -->

## Purpose

Defines the UK consumer profile fields, SOC role and UK geography normalisation, optional pay-data consent, post-hydration result-page CTA, UK-scoped header auth links, and UK GDPR account deletion.

## ADDED Requirements

### Requirement: Consumer profile fields with SOC and UK location normalisation

A signed-in UK consumer SHALL be able to store and update their profile in `consumer_accounts/{uid}` (added by `consumer-auth`) with `country` fixed to `'uk'` at launch, annual GBP `salary` (positive finite amount up to 10,000,000), a UK SOC 2020 `socCode` and canonical `jobTitle` (resolved against `uk_job_groups`), and a UK `location` and `locationGss` (resolved via the server's UK geography lookup without storing raw postcodes or street addresses). All profile updates MUST validate the caller's Firebase ID token, reject invalid inputs or unrecognised SOC/location values with HTTP 400, enforce per-IP rate limits, and remain gated by `consumerAccountsEnabled` (added by `consumer-auth`).

#### Scenario: Consumer completes profile with SOC role, UK location and annual salary

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in consumer submits a valid annual salary (`45000`), a recognised SOC code (`2134`), and a UK location (`CV34` or `Warwick`) via `PATCH /api/account`
- **THEN** the server validates `2134` against `uk_job_groups` to store the canonical occupation title, resolves the location to `Warwick` and its ONS GSS code, updates `consumer_accounts/{uid}` with `updatedAt`, and returns HTTP 200 with the updated profile

#### Scenario: Invalid salary, SOC code or unrecognised location is rejected

- **WHEN** a signed-in consumer submits a non-positive salary, a salary exceeding 10,000,000, an unrecognised SOC code, or a non-UK/unrecognised location (`Atlantis`)
- **THEN** `PATCH /api/account` responds with HTTP 400 and does not modify `consumer_accounts/{uid}`

#### Scenario: Country cannot be switched away from UK at launch

- **WHEN** a client sends `country: 'usa'` in a `PATCH /api/account` payload
- **THEN** the server rejects the request with HTTP 400 and `country` remains `'uk'`

### Requirement: Optional pay-data consent tickbox

Wherever pay details are saved without a CV upload (`/account` onboarding and `/account/settings`), the system MUST present the optional pay-data consent tickbox using the exact wording `"Add my anonymised data to help others check their pay."`, unticked by default, visually separate from any required tickbox, labelled `"Optional"`, and changeable at any time in `/account/settings`. Saving or changing the choice MUST record `payDataConsent` (`boolean`) and `payDataConsentAt` (ISO-8601 timestamp) on `consumer_accounts/{uid}`. Submitted profile data MUST NOT flow into website benchmarks or the BenchmarkMyRole API in 1b.

#### Scenario: Optional consent starts unticked and is saved only when chosen

- **WHEN** a consumer saves their salary, role, and location on `/account` without ticking the optional consent box
- **THEN** `payDataConsent` is stored as `false` and `payDataConsentAt` remains `null`

#### Scenario: Consumer opts in and later withdraws consent in settings

- **WHEN** a consumer enables `"Add my anonymised data to help others check their pay."` on `/account/settings` and later unticks it and saves
- **THEN** `payDataConsent` updates from `true` to `false` with `payDataConsentAt` recording when the change was made, and no shared benchmark dataset is modified

### Requirement: Profile onboarding on /account and full editing on /account/settings

When a signed-in consumer has completed their display name (added by `consumer-auth`) and has incomplete profile fields (`salary`, `socCode`/`jobTitle`, or `location` missing), `/account` MUST present a profile completion form including the optional pay-data consent tickbox; once complete, `/account` MUST display a summary of the saved profile with a link to `/account/settings`. `/account/settings` MUST allow editing display name, salary, job title (resolved to SOC), UK location, and optional pay-data consent.

#### Scenario: Incomplete consumer lands on /account

- **WHEN** a verified consumer with a display name and no saved salary/role/location opens `/account`
- **THEN** `/account` displays the profile completion form pre-filled with any result-page selection carried in client state and saves via `PATCH /api/account`

#### Scenario: Consumer edits saved profile in settings

- **WHEN** a consumer updates their salary and location on `/account/settings`
- **THEN** `PATCH /api/account` saves the updated fields and displays a translated confirmation message

### Requirement: Post-hydration "Now what?" CTA on cached UK salary result pages

On `/salary/**` result pages, the server-rendered HTML MUST remain identical regardless of sign-in state, query parameters, or request host. Only when `consumerAccountsEnabled` is `true` and the route's `country` parameter is `uk` (never derived from the request host), the page MUST render the "Now what?" call to action strictly inside `<ClientOnly>` after hydration: signed-out visitors see a prompt to create a free account (`/account/signup`, carrying searched role, location, and salary in client state without adding salary to analytics events or URL query strings), and signed-in visitors see a link to `/account`. US result pages (`/salary/*/usa/**`) MUST NOT render the CTA.

#### Scenario: UK salary result page renders "Now what?" CTA after hydration when enabled

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-out visitor views `/salary/software-engineer/uk?compare=45000`
- **THEN** the SSR HTML contains no auth-dependent content, and after hydration the "Now what?" CTA renders with a link to `/account/signup`

#### Scenario: US salary result page omits "Now what?" CTA

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor views `/salary/software-engineer/usa?compare=70000`
- **THEN** no "Now what?" CTA is rendered, regardless of which host served the request

#### Scenario: Switch off hides "Now what?" CTA

- **WHEN** `consumerAccountsEnabled` is `false`
- **THEN** `/salary/**` pages render no "Now what?" CTA in SSR or after hydration

### Requirement: UK-scoped consumer header links inside ClientOnly

When `consumerAccountsEnabled` is `true`, the global header (`default.vue` and `AmI/NavBar.vue`) MUST render consumer auth links inside `<ClientOnly>` using `useCurrentUser()`: **Log in** (`/account/login`) and **Sign up** (`/account/signup`) when signed out, and **My account** (`/account`) and **Sign out** when signed in (for non-admin sessions). Header links MUST be hidden when the resolved locale is `en-US` (keeping cached routes host-blind while hiding UK-only account links on US pages) and MUST NOT render anywhere when `consumerAccountsEnabled` is `false`.

#### Scenario: Signed-out UK visitor sees Log in and Sign up in header

- **WHEN** `consumerAccountsEnabled` is `true`, the page locale is `en-GB`, and the visitor is signed out
- **THEN** after hydration the header displays Log in (`/account/login`) and Sign up (`/account/signup`)

#### Scenario: Signed-in consumer sees My account and Sign out in header

- **WHEN** `consumerAccountsEnabled` is `true`, the page locale is `en-GB`, and a non-admin consumer is signed in
- **THEN** after hydration the header displays My account (`/account`) and Sign out

#### Scenario: US pages and disabled switch hide consumer header links

- **WHEN** `locale` is `en-US` (including `/salary/*/usa` and `www.amiunderpaid.com`) OR `consumerAccountsEnabled` is `false`
- **THEN** no consumer Log in, Sign up, or My account header links render

### Requirement: Header keeps every link reachable without overlap

The amiunderpaid header (`default.vue`) SHALL lay out the logo, navigation and account/admin controls in normal flow, so no item overlaps another at any width. From 1024px wide the full navigation and the consumer header links show in the header; below 1024px every navigation link and consumer header link is reachable from the menu button instead. No link SHALL be dropped at any width. A signed-in admin SHALL see the same site navigation as any visitor, plus an Admin dropdown listing the admin pages.

#### Scenario: Tablet width moves the links into the menu

- **WHEN** a visitor views a UK page at 900px wide with `consumerAccountsEnabled` on
- **THEN** the header shows the logo and the menu button with nothing overlapping, and the menu lists every navigation link and Log in / Sign up

#### Scenario: Admin keeps the site's pages

- **WHEN** an admin is signed in on a desktop-width page
- **THEN** the header shows the ordinary site navigation and an Admin dropdown with the admin pages

### Requirement: UK GDPR account deletion with conditional Auth retention

A signed-in consumer SHALL be able to permanently delete their Am I Underpaid consumer account from `/account/settings` after confirming their password (client re-authentication and server `auth_time` verification within 300 seconds). `DELETE /api/account` MUST:

- decide, before deleting anything, whether the Firebase Auth user must be kept, and fail without deleting anything if that check errors;
- recursively delete `consumer_accounts/{uid}` and every nested sub-collection;
- delete the Firebase Auth user **only** when no BenchmarkMyRole developer account (`api_accounts/{uid}`) and no admin role (`users/{uid}` `role === 'admin'` or Firebase Auth custom claim `admin === true`) is attached to that UID;
- sign the user out of the consumer session on completion.

#### Scenario: Consumer-only user deletes account

- **WHEN** a verified consumer with no `api_accounts/{uid}` document and no admin role re-authenticates with their password and confirms account deletion
- **THEN** `DELETE /api/account` deletes `consumer_accounts/{uid}` and all sub-collections, deletes the Firebase Auth user, and signs the user out

#### Scenario: User with a BenchmarkMyRole developer account deletes consumer account

- **WHEN** a user who also has an `api_accounts/{uid}` document deletes their consumer account
- **THEN** `DELETE /api/account` removes `consumer_accounts/{uid}` and all sub-collections and signs them out of Am I Underpaid, while preserving their Firebase Auth login and `api_accounts/{uid}` intact

#### Scenario: Admin user deletes consumer account

- **WHEN** a user with an admin custom claim (`admin: true`) or `users/{uid}` `role: 'admin'` deletes their consumer account
- **THEN** `DELETE /api/account` removes `consumer_accounts/{uid}` and all sub-collections and signs them out, while preserving their Firebase Auth login and admin role intact

#### Scenario: Stale authentication is rejected

- **WHEN** a caller invokes `DELETE /api/account` with an ID token whose `auth_time` is older than 300 seconds
- **THEN** the server responds with HTTP 403 and deletes no data or user record

#### Scenario: A failed keep-the-login check deletes nothing

- **WHEN** reading `api_accounts/{uid}`, `users/{uid}` or the Auth user's custom claims fails during `DELETE /api/account`
- **THEN** the server responds with an opaque HTTP 503, `consumer_accounts/{uid}` is untouched, and the request can be retried
