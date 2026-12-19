## MODIFIED Requirements

### Requirement: Profile onboarding on /account and full editing on /account/settings

When a signed-in consumer has completed their display name (added by `consumer-auth`) and has incomplete profile fields (`salary`, `socCode`/`jobTitle`, or `location` missing), `/account` MUST present a profile completion form including the optional pay-data consent tickbox; once complete, `/account` MUST display a summary of the saved profile beside the CV card on desktop, a link to `/account/settings`, and a "What next" section with one "Check your pay" card linking to their UK salary result (no Phase 3 cards). `/account/settings` MUST allow editing display name, salary, job title (resolved to SOC), UK location, and optional pay-data consent, organised into Account, Profile, Privacy and data (holding the pay-data consent), and Delete account cards.

#### Scenario: Incomplete consumer lands on /account

- **WHEN** a verified consumer with a display name and no saved salary/role/location opens `/account`
- **THEN** `/account` displays the profile completion form pre-filled with any result-page selection carried in client state and saves via `PATCH /api/account`

#### Scenario: Completed consumer sees two-column dashboard and Check your pay link

- **WHEN** a signed-in consumer with a complete profile (`jobTitle`, `socCode`, `location`, `salary`) opens `/account`
- **THEN** `/account` shows the welcome banner, the profile summary and CV card, and the "What next" "Check your pay" card linking to `/salary/<role-slug>/uk/<location-slug>` with their `gov_id` and `compare` salary query parameters, without any Phase 3 "coming soon" cards

#### Scenario: Consumer edits saved profile in settings

- **WHEN** a consumer updates their salary and location in the Profile card and toggles `"Add my anonymised data to help others check their pay."` in the Privacy and data card on `/account/settings`
- **THEN** each change persists via `PATCH /api/account` and displays a translated confirmation message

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

## ADDED Requirements

### Requirement: Responsive multi-section account layout with isolated tinted backdrop

The consumer account pages (`/account`, `/account/settings`, `/account/cv`) SHALL render inside a `max-w-6xl` container over a tinted page background isolated from other default-layout pages. From 900px wide, `/account` SHALL show profile and CV cards side by side (3/5 and 2/5), and `/account/settings` SHALL show a sticky side menu beside cards with Area and Salary side by side; below 900px columns SHALL stack and the settings menu SHALL scroll horizontally as chips.

#### Scenario: Desktop width shows two-column account home and settings sidebar

- **WHEN** a signed-in consumer views `/account` or `/account/settings` at 1280px wide
- **THEN** `/account` renders the profile and CV cards side by side (`x` coordinates distinct on the same row), and `/account/settings` renders the sticky side menu beside the section cards with Area and Annual salary side by side

#### Scenario: Mobile width stacks cards and shows scrollable settings chips

- **WHEN** a signed-in consumer views `/account` or `/account/settings` at 390px wide
- **THEN** `/account` stacks welcome banner, profile card, CV card, and "What next" vertically, and `/account/settings` renders the section navigation as a horizontal row of chips above the stacked cards

#### Scenario: Tinted account background does not leak onto other default-layout pages

- **WHEN** a visitor opens `/`, `/about`, or `/account/login` using the default layout
- **THEN** the page keeps the existing default background without inheriting the consumer account pages' tinted wrapper
