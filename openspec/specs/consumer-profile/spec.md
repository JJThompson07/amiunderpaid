# consumer-profile Specification

## Purpose

Defines the UK consumer profile fields, SOC role and UK geography normalisation, optional pay-data consent, post-hydration result-page CTA, UK-scoped header auth links, and UK GDPR account deletion.

## Requirements

### Requirement: Consumer profile fields with SOC and UK location normalisation

A signed-in UK consumer SHALL be able to store and update their profile in `consumer_accounts/{uid}` (added by `consumer-auth`) with `country` fixed to `'uk'` at launch, annual GBP `salary` (positive finite amount up to 10,000,000), their free-text `jobTitle` (trimmed, inner whitespace runs collapsed, 2–100 characters, containing at least one letter or digit, free of control characters, and never used as a lookup key or document ID), a server-verified UK SOC 2020 `socCode` and `matchedRole` (resolved from `uk_job_groups/{socCode}.group_name` and never accepted directly from the client), and a UK `location` and `locationGss` (resolved via the server's UK geography lookup without storing raw postcodes or street addresses). All profile updates MUST validate the caller's Firebase ID token, reject invalid inputs (including invalid `jobTitle`, malformed/unrecognised `socCode`, or unrecognised `location`) with HTTP 400, enforce per-IP rate limits, and remain gated by `consumerAccountsEnabled` (added by `consumer-auth`). Reading a legacy document that has `socCode` and `jobTitle` without a stored `matchedRole` field MUST fall back to `jobTitle` for `matchedRole` on read without modifying Firestore.

#### Scenario: Consumer completes profile with SOC role, UK location and annual salary

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in consumer submits a free-text `jobTitle` (`"  Senior   Platform Engineer "`), a recognised SOC code (`2134`), an annual salary (`45000`), and a UK location (`CV34` or `Warwick`) via `PATCH /api/account`
- **THEN** the server stores `jobTitle` as `"Senior Platform Engineer"`, validates `2134` against `uk_job_groups` to store `matchedRole` (`"Programmers and software development professionals"`), resolves the location to `Warwick` and its ONS GSS code, updates `consumer_accounts/{uid}` with `updatedAt`, and returns HTTP 200 with the updated profile

#### Scenario: Invalid salary, SOC code or unrecognised location is rejected

- **WHEN** a signed-in consumer submits an empty, single-character, over-100-character, punctuation-only, or control-character `jobTitle`, a non-positive salary, a salary exceeding 10,000,000, an unrecognised SOC code, an unknown field such as `matchedRole`, or a non-UK/unrecognised location (`Atlantis`)
- **THEN** `PATCH /api/account` responds with HTTP 400 and does not modify `consumer_accounts/{uid}`

#### Scenario: Country cannot be switched away from UK at launch

- **WHEN** a client sends `country: 'usa'` in a `PATCH /api/account` payload
- **THEN** the server rejects the request with HTTP 400 and `country` remains `'uk'`

#### Scenario: Legacy profile without stored matchedRole reads safely without migration

- **WHEN** `GET /api/account` reads a stored document with `socCode: '2134'`, `jobTitle: 'Programmers and software development professionals'`, and no `matchedRole` field
- **THEN** the returned profile exposes `jobTitle: 'Programmers and software development professionals'` and `matchedRole: 'Programmers and software development professionals'` without writing to Firestore

### Requirement: Optional pay-data consent tickbox

Wherever pay details are saved without a CV upload (`/account` onboarding and `/account/settings`), the system MUST present the optional pay-data consent tickbox using the exact wording `"Add my anonymised data to help others check their pay."`, unticked by default, visually separate from any required tickbox, labelled `"Optional"`, and changeable at any time in `/account/settings`, where it sits in the Privacy and data card and saves as soon as it is changed. Saving or changing the choice MUST record `payDataConsent` (`boolean`) and `payDataConsentAt` (ISO-8601 timestamp) on `consumer_accounts/{uid}`. If saving fails, the tickbox MUST return to its saved state. Submitted profile data MUST NOT flow into website benchmarks or the BenchmarkMyRole API in 1b.

#### Scenario: Optional consent starts unticked and is saved only when chosen

- **WHEN** a consumer saves their salary, role, and location on `/account` without ticking the optional consent box
- **THEN** `payDataConsent` is stored as `false` and `payDataConsentAt` remains `null`

#### Scenario: Consumer opts in and later withdraws consent in settings

- **WHEN** a consumer ticks `"Add my anonymised data to help others check their pay."` in the Privacy and data card on `/account/settings` and later unticks it
- **THEN** each change saves immediately, `payDataConsent` updates from `true` to `false` with `payDataConsentAt` recording when the change was made, and no shared benchmark dataset is modified

#### Scenario: A failed consent save is undone on screen

- **WHEN** saving the consent change fails
- **THEN** an error message shows and the tickbox returns to its saved state

### Requirement: Profile onboarding on /account and full editing on /account/settings

When a signed-in consumer has completed their display name (added by `consumer-auth`) and has incomplete profile fields (`salary`, `jobTitle`, `socCode`, `matchedRole`, or `location` missing), `/account` MUST present a profile completion form including the optional pay-data consent tickbox; once complete, `/account` MUST display a summary of the saved profile beside the `"Your CVs"` card on desktop (showing the typed `jobTitle` as the headline with a `"Matched role"` tag, `matchedRole`, and `SOC <code>` beneath it), a link to `/account/settings`, and a "What next" section with one "Check your pay" card linking to their UK salary result (no Phase 3 cards). The `"Your CVs"` card on `/account` MUST display the `"N of 10"` count, list saved CVs (highlighting the `"In use"` CV and linking each row to `/account/cvs?cv=<id>`), and provide `"Manage CVs"` (`/account/cvs`) and `"Upload a CV"` (`/account/cv`, showing the 10-CV limit message when 10 are already saved). In both `/account` onboarding and `/account/settings`, typing in the free-text job title field MUST offer role-group suggestions that set the matched role without overwriting the typed title; a **"Matched role"** box MUST display the matched group name and SOC code with a **"Change"** button that opens an inline list of the closest role groups (with a search filter for other `uk_job_groups` groups); submitting without a matched role MUST resolve the title and open that same inline **"Change"** list automatically when the title is ambiguous or unmapped instead of opening a modal; editing the job title of a profile that already has a matched role MUST keep that match but ask whether it still applies (**Keep** or **Change**), and saving before they answer MUST open the inline list with the current match marked "Current" instead of saving; and a matched role (`socCode`) MUST be selected before saving. `/account/settings` MUST allow editing display name, salary, free-text job title, matched role, UK location, and optional pay-data consent, organised into Account, Profile, Privacy and data (holding the pay-data consent), and Delete account cards.

#### Scenario: Incomplete consumer lands on /account

- **WHEN** a verified consumer with a display name and no saved salary/role/location opens `/account`, types `"Senior Platform Engineer"` into the job title field, picks `"Programmers and software development professionals"` (`SOC 2134`) from the role suggestions (or uses pre-filled result-page selection from client state), fills area and salary, and submits
- **THEN** `/account` displays the profile completion form without overwriting `"Senior Platform Engineer"` when picking the matched role, shows `"Programmers and software development professionals"` and `"SOC 2134"` in the Matched role box, saves `{ jobTitle: 'Senior Platform Engineer', socCode: '2134', ... }` via `PATCH /api/account`, and then displays `"Senior Platform Engineer"` as the headline with the `"Matched role"` tag, `"Programmers and software development professionals"`, and `"SOC 2134"` beneath it

#### Scenario: Ambiguous title opens the inline Change list instead of a modal

- **WHEN** a consumer types an ambiguous job title without picking a suggestion and submits the profile form
- **THEN** no ambiguity modal opens; instead the inline `"Change"` role-group list opens automatically beneath the Matched role box, and selecting a role group from it sets the matched role without changing the typed title and completes the save

#### Scenario: Consumer changes the matched role via the inline Change list without changing their title

- **WHEN** a consumer clicks `"Change"` on the Matched role box in `/account/settings` and picks a different SOC unit group from the closest role groups (or searches for another group in the list)
- **THEN** the Matched role box updates to the newly selected group name and SOC code, the free-text job title remains unchanged, and saving persists the new `socCode` and `matchedRole` alongside the typed `jobTitle`

#### Scenario: Editing the job title asks whether the matched role still applies

- **WHEN** a consumer with a saved matched role (`SOC 2134`) edits their job title in `/account/settings`
- **THEN** the Matched role box keeps `SOC 2134` and asks whether it is still the right match; clicking **Keep** lets the save go through with `socCode: '2134'`, and saving without answering opens the inline `"Change"` list with the current match marked "Current" first, where picking any group completes the save without changing the typed title

#### Scenario: Completed consumer sees two-column dashboard and Check your pay link

- **WHEN** a signed-in consumer with a complete profile (`jobTitle`, `matchedRole`, `socCode`, `location`, `salary`) and saved CVs opens `/account`
- **THEN** `/account` shows the welcome banner, the profile summary (typed `jobTitle`, `"Matched role"` tag with `matchedRole` and `SOC <code>`) beside the `"Your CVs"` card (showing `"N of 10"`, saved CVs with the `"In use"` badge, `"Manage CVs"`, and `"Upload a CV"`), and the "What next" "Check your pay" card linking to `/salary/<typed-title-slug>/uk/<location-slug>` with `q` (the typed title), `gov_id` (`socCode`), and `compare` (`salary`) query parameters, without any Phase 3 "coming soon" cards

#### Scenario: Consumer edits saved profile in settings

- **WHEN** a consumer updates their job title, salary, and location in the Profile card and toggles `"Add my anonymised data to help others check their pay."` in the Privacy and data card on `/account/settings`
- **THEN** each change persists via `PATCH /api/account` and displays a translated confirmation message

### Requirement: Post-hydration "Now what?" CTA on cached UK salary result pages

On `/salary/**` result pages, the server-rendered HTML MUST remain identical regardless of sign-in state, query parameters, or request host. Only when `consumerAccountsEnabled` is `true` and the route's `country` parameter is `uk` (never derived from the request host), the page MUST render the "Now what?" call to action strictly inside `<ClientOnly>` after hydration: signed-out visitors see a prompt to create a free account (`/account/signup`, carrying the searched role title, and when resolved to a non-generic SOC group the `socCode` and `matchedRole`, plus `location` and `salary` in client state without adding salary to analytics events or URL query strings), and signed-in visitors see a link to `/account`. US result pages (`/salary/*/usa/**`) MUST NOT render the CTA.

#### Scenario: UK salary result page renders "Now what?" CTA after hydration when enabled

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-out visitor views `/salary/software-engineer/uk?compare=45000`
- **THEN** the SSR HTML contains no auth-dependent content, and after hydration the "Now what?" CTA renders with a link to `/account/signup` that pre-fills onboarding with `"Software Engineer"` as the job title and `"Programmers and software development professionals"` (`SOC 2134`) as the matched role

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

A signed-in consumer SHALL be able to permanently delete their Am I Underpaid consumer account from `/account/settings` after confirming their password (client re-authentication and server `auth_time` verification within 300 seconds; the delete confirmation warning MUST explicitly mention saved CVs as well as profile data). `DELETE /api/account` MUST:

- decide, before deleting anything, whether the Firebase Auth user must be kept, and fail without deleting anything if that check errors;
- recursively delete `consumer_accounts/{uid}` and every nested sub-collection (including `saved_cvs` and all stored CV read results);
- delete the Firebase Auth user **only** when no BenchmarkMyRole developer account (`api_accounts/{uid}`) and no admin role (`users/{uid}` `role === 'admin'` or Firebase Auth custom claim `admin === true`) is attached to that UID;
- sign the user out of the consumer session on completion.

#### Scenario: Consumer-only user deletes account

- **WHEN** a verified consumer with saved CVs and no `api_accounts/{uid}` document or admin role opens the delete modal, sees the warning naming saved CVs, re-authenticates with their password, and confirms account deletion
- **THEN** `DELETE /api/account` recursively deletes `consumer_accounts/{uid}` and its `saved_cvs` sub-collection, deletes the Firebase Auth user, and signs the user out

#### Scenario: User with a BenchmarkMyRole developer account deletes consumer account

- **WHEN** a user who also has an `api_accounts/{uid}` document deletes their consumer account
- **THEN** `DELETE /api/account` removes `consumer_accounts/{uid}` and all sub-collections (including `saved_cvs`) and signs them out of Am I Underpaid, while preserving their Firebase Auth login and `api_accounts/{uid}` intact

#### Scenario: Admin user deletes consumer account

- **WHEN** a user with an admin custom claim (`admin: true`) or `users/{uid}` `role: 'admin'` deletes their consumer account
- **THEN** `DELETE /api/account` removes `consumer_accounts/{uid}` and all sub-collections (including `saved_cvs`) and signs them out, while preserving their Firebase Auth login and admin role intact

#### Scenario: Stale authentication is rejected

- **WHEN** a caller invokes `DELETE /api/account` with an ID token whose `auth_time` is older than 300 seconds
- **THEN** the server responds with HTTP 403 and deletes no data or user record

#### Scenario: A failed keep-the-login check deletes nothing

- **WHEN** reading `api_accounts/{uid}`, `users/{uid}` or the Auth user's custom claims fails during `DELETE /api/account`
- **THEN** the server responds with an opaque HTTP 503, `consumer_accounts/{uid}` and its `saved_cvs` are untouched, and the request can be retried

### Requirement: Responsive multi-section account layout with isolated tinted backdrop

The consumer account pages (`/account`, `/account/settings`, `/account/cv`, `/account/cvs`) SHALL render inside a `max-w-6xl` container over a tinted page background isolated from other default-layout pages. From 900px wide, `/account` SHALL show profile and CV cards side by side (3/5 and 2/5), `/account/settings` SHALL show a sticky side menu beside cards with Area and Salary side by side, `/account/cv` SHALL show Confirm & save and Post-save AI read panels beside the CV card (2/3 and 1/3), and `/account/cvs` SHALL show the saved-CV list beside the sticky viewer (2/5 and 3/5); below 900px columns SHALL stack, the settings menu SHALL scroll horizontally as chips, and `/account/cvs` SHALL expand CVs inline as an accordion.

#### Scenario: Desktop width shows two-column account home and settings sidebar

- **WHEN** a signed-in consumer views `/account` or `/account/settings` at 1280px wide
- **THEN** `/account` renders the profile and CV cards side by side (`x` coordinates distinct on the same row), and `/account/settings` renders the sticky side menu beside the section cards with Area and Annual salary side by side

#### Scenario: Mobile width stacks cards and shows scrollable settings chips

- **WHEN** a signed-in consumer views `/account` or `/account/settings` at 390px wide
- **THEN** `/account` stacks welcome banner, profile card, CV card, and "What next" vertically, and `/account/settings` renders the section navigation as a horizontal row of chips above the stacked cards

#### Scenario: Tinted account background does not leak onto other default-layout pages

- **WHEN** a visitor opens `/`, `/about`, or `/account/login` using the default layout
- **THEN** the page keeps the existing default background without inheriting the consumer account pages' tinted wrapper
