## MODIFIED Requirements

### Requirement: Profile onboarding on /account and full editing on /account/settings

When a signed-in consumer has completed their display name (added by `consumer-auth`) and has incomplete profile fields (`salary`, `socCode`/`jobTitle`, or `location` missing), `/account` MUST present a profile completion form including the optional pay-data consent tickbox; once complete, `/account` MUST display a summary of the saved profile beside the `"Your CVs"` card on desktop, a link to `/account/settings`, and a "What next" section with one "Check your pay" card linking to their UK salary result (no Phase 3 cards). The `"Your CVs"` card on `/account` MUST display the `"N of 10"` count, list saved CVs (highlighting the `"In use"` CV and linking each row to `/account/cvs?cv=<id>`), and provide `"Manage CVs"` (`/account/cvs`) and `"Upload a CV"` (`/account/cv`, showing the 10-CV limit message when 10 are already saved). `/account/settings` MUST allow editing display name, salary, job title (resolved to SOC), UK location, and optional pay-data consent, organised into Account, Profile, Privacy and data (holding the pay-data consent), and Delete account cards.

#### Scenario: Incomplete consumer lands on /account

- **WHEN** a verified consumer with a display name and no saved salary/role/location opens `/account`
- **THEN** `/account` displays the profile completion form pre-filled with any result-page selection carried in client state and saves via `PATCH /api/account`

#### Scenario: Completed consumer sees two-column dashboard and Check your pay link

- **WHEN** a signed-in consumer with a complete profile (`jobTitle`, `socCode`, `location`, `salary`) and saved CVs opens `/account`
- **THEN** `/account` shows the welcome banner, the profile summary beside the `"Your CVs"` card (showing `"N of 10"`, saved CVs with the `"In use"` badge, `"Manage CVs"`, and `"Upload a CV"`), and the "What next" "Check your pay" card linking to `/salary/<role-slug>/uk/<location-slug>` with their `gov_id` and `compare` salary query parameters, without any Phase 3 "coming soon" cards

#### Scenario: Consumer edits saved profile in settings

- **WHEN** a consumer updates their salary and location in the Profile card and toggles `"Add my anonymised data to help others check their pay."` in the Privacy and data card on `/account/settings`
- **THEN** each change persists via `PATCH /api/account` and displays a translated confirmation message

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
