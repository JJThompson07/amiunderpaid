<!-- cspell:ignore mockups testid testids unscored -->

## MODIFIED Requirements

### Requirement: Consumer profile fields with SOC and UK location normalisation

A signed-in UK consumer SHALL be able to store and update their profile in `consumer_accounts/{uid}` (added by `consumer-auth`) with `country` fixed to `'uk'` at launch, annual GBP `salary` (positive finite amount up to 10,000,000), their free-text `jobTitle` (trimmed, inner whitespace runs collapsed, 2–100 characters, containing at least one letter or digit, free of control characters, and never used as a lookup key or document ID), a server-verified UK SOC 2020 `socCode` and `matchedRole` (resolved from `uk_job_groups/{socCode}.group_name` and never accepted directly from the client), a UK `location` and `locationGss` (resolved via the server's UK geography lookup without storing raw postcodes or street addresses), and an optional `defaultAiDepth` (`'base' | 'deeper' | 'deepest' | null`, defaulting to `null` until chosen). All profile updates MUST validate the caller's Firebase ID token, reject invalid inputs (including invalid `jobTitle`, malformed/unrecognised `socCode`, unrecognised `location`, or invalid `defaultAiDepth`) with HTTP 400, enforce per-IP rate limits, and remain gated by `consumerAccountsEnabled` (added by `consumer-auth`). Reading a legacy document that has `socCode` and `jobTitle` without a stored `matchedRole` field MUST fall back to `jobTitle` for `matchedRole` on read without modifying Firestore.

#### Scenario: Consumer completes profile with SOC role, UK location and annual salary

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in consumer submits a free-text `jobTitle` (`"  Senior   Platform Engineer "`), a recognised SOC code (`2134`), an annual salary (`45000`), and a UK location (`CV34` or `Warwick`) via `PATCH /api/account`
- **THEN** the server stores `jobTitle` as `"Senior Platform Engineer"`, validates `2134` against `uk_job_groups` to store `matchedRole` (`"Programmers and software development professionals"`), resolves the location to `Warwick` and its ONS GSS code, updates `consumer_accounts/{uid}` with `updatedAt`, and returns HTTP 200 with the updated profile

#### Scenario: Invalid salary, SOC code or unrecognised location is rejected

- **WHEN** a signed-in consumer submits an empty, single-character, over-100-character, punctuation-only, or control-character `jobTitle`, a non-positive salary, a salary exceeding 10,000,000, an unrecognised SOC code, an unknown field such as `matchedRole`, an invalid `defaultAiDepth` (`"max"`), or a non-UK/unrecognised location (`Atlantis`)
- **THEN** `PATCH /api/account` responds with HTTP 400 and does not modify `consumer_accounts/{uid}`

#### Scenario: Country cannot be switched away from UK at launch

- **WHEN** a client sends `country: 'usa'` in a `PATCH /api/account` payload
- **THEN** the server rejects the request with HTTP 400 and `country` remains `'uk'`

#### Scenario: Legacy profile without stored matchedRole reads safely without migration

- **WHEN** `GET /api/account` reads a stored document with `socCode: '2134'`, `jobTitle: 'Programmers and software development professionals'`, and no `matchedRole` field
- **THEN** the returned profile exposes `jobTitle: 'Programmers and software development professionals'` and `matchedRole: 'Programmers and software development professionals'` without writing to Firestore

#### Scenario: Consumer updates or clears defaultAiDepth via PATCH /api/account

- **WHEN** a signed-in consumer sends `{ defaultAiDepth: 'deeper' }` and later sends `{ defaultAiDepth: null }` via `PATCH /api/account`
- **THEN** `consumer_accounts/{uid}.defaultAiDepth` updates to `'deeper'` and then back to `null` (`"Ask me each time"`)

### Requirement: Profile onboarding on /account and full editing on /account/settings

Incomplete profiles on `/account` MUST complete salary, `jobTitle`, `socCode`/`matchedRole`, `location`, and optional `payDataConsent`. Complete profiles MUST render the dashboard on `/account` (greeting and `"Here's how we see you"` banner, conditional salary update nudge strip, CV score beside `"Your pay"`, `"Quick questions"` when open, compact `"Your profile"` beside `"Your CVs"`, `"Your next move"`, and the compact `"Your progress"` card linking to `/account/progress`) without any Phase 5+ credits UI or tool cards. Saving salary at onboarding or changing salary in `/account/settings` MUST append a dated entry to `salary_history`. `/account/settings` MUST also include an `"AI depth"` section allowing the consumer to select `"Ask me each time"` (`null`), `Base`, `Deeper`, or `Deepest` (saving immediately via `PATCH /api/account`, reverting on failure, and linking to `/account/credits` for prices).

#### Scenario: Incomplete consumer lands on /account

- **WHEN** a verified consumer with a display name and no saved salary/role/location opens `/account`, types `"Senior Platform Engineer"` into the job title field, picks `"Programmers and software development professionals"` (`SOC 2134`) from the role suggestions (or uses pre-filled result-page selection from client state), fills area and salary, and submits
- **THEN** `/account` displays the profile completion form without overwriting `"Senior Platform Engineer"` when picking the matched role, shows `"Programmers and software development professionals"` and `"SOC 2134"` in the Matched role box, saves `{ jobTitle: 'Senior Platform Engineer', socCode: '2134', ... }` via `PATCH /api/account` (recording the initial `'onboarding'` `salary_history` entry), and then displays the completed dashboard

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
- **THEN** `/account` shows the welcome banner, conditional salary nudge when due, CV score beside `"Your pay"`, compact `"Your profile"` beside `"Your CVs"`, `"Your next move"`, and `"Your progress"` linking to `/account/progress`

#### Scenario: Consumer edits saved profile in settings

- **WHEN** a consumer updates their job title, salary, and location in the Profile card and toggles `"Add my anonymised data to help others check their pay."` in the Privacy and data card on `/account/settings`
- **THEN** each change persists via `PATCH /api/account`, a changed salary records a `'settings'` `salary_history` entry, and a translated confirmation message displays

#### Scenario: Consumer sets and clears default AI depth in settings

- **WHEN** a consumer selects `Deeper` and later selects `"Ask me each time"` in the `"AI depth"` card on `/account/settings`
- **THEN** each change saves immediately via `PATCH /api/account` (`{ defaultAiDepth: 'deeper' }`, then `{ defaultAiDepth: null }`), shows confirmation, and links to `/account/credits` for prices

#### Scenario: Account home shows Career profile entry for confirmed and unconfirmed users

- **WHEN** a signed-in consumer with a complete profile opens `/account`
- **THEN** `/account` loads `GET /api/account/cv/versions` independently and shows the job group, experience band, effective years, skills count, and score in the banner and CV score card plus `"Career profile · Version N · <Band> band"` linking to `/account/profile` inside `"Your profile"` when confirmed, or prompts to upload a CV or enter manually via `/account/profile?mode=manual` in the banner and CV score card when no version exists

#### Scenario: Account home shows CV score summary and link on Career profile card

- **WHEN** a signed-in consumer with a confirmed and scored career profile opens `/account`
- **THEN** the CV score card displays their latest CV score ring out of 100, delta from the previous scored version (when one exists), and top fix, with `"See your full score"` linking to `/account/score`
