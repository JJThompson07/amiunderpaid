## MODIFIED Requirements

### Requirement: Profile onboarding on /account and full editing on /account/settings

Incomplete profiles on `/account` MUST complete salary, `jobTitle`, `socCode`/`matchedRole`, `location`, and optional `payDataConsent`. Complete profiles MUST render the dashboard on `/account` (greeting and `"Here's how we see you"` banner, conditional salary update nudge strip, CV score beside `"Your pay"`, `"Quick questions"` when open, compact `"Your profile"` beside `"Your CVs"`, `"Your next move"`, and the compact `"Your progress"` card linking to `/account/progress`) without any Phase 5+ credits UI or tool cards. Saving salary at onboarding or changing salary in `/account/settings` MUST append a dated entry to `salary_history`.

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

#### Scenario: Account home shows Career profile entry for confirmed and unconfirmed users

- **WHEN** a signed-in consumer with a complete profile opens `/account`
- **THEN** `/account` loads `GET /api/account/cv/versions` independently and shows the job group, experience band, effective years, skills count, and score in the banner and CV score card plus `"Career profile · Version N · <Band> band"` linking to `/account/profile` inside `"Your profile"` when confirmed, or prompts to upload a CV or enter manually via `/account/profile?mode=manual` in the banner and CV score card when no version exists

#### Scenario: Account home shows CV score summary and link on Career profile card

- **WHEN** a signed-in consumer with a confirmed and scored career profile opens `/account`
- **THEN** the CV score card displays their latest CV score ring out of 100, delta from the previous scored version (when one exists), and top fix, with `"See your full score"` linking to `/account/score`

### Requirement: UK GDPR account deletion with conditional Auth retention

A signed-in consumer SHALL be able to permanently delete their consumer account from `/account/settings` after password re-authentication (`auth_time` within 300s; warning naming profile data, salary history, saved CVs, and confirmed career profile versions). `DELETE /api/account` MUST check developer/admin status first, recursively delete `consumer_accounts/{uid}` (including `saved_cvs`, `cv_versions`, and `salary_history`), delete the Firebase Auth user only when no `api_accounts/{uid}` or admin role exists, and sign the user out (clearing all client `useState` stores including salary history).

#### Scenario: Consumer-only user deletes account

- **WHEN** a verified consumer with saved CVs and no `api_accounts/{uid}` document or admin role opens the delete modal, sees the warning naming salary history, saved CVs, and confirmed career profile versions, re-authenticates with their password, and confirms account deletion
- **THEN** `DELETE /api/account` recursively deletes `consumer_accounts/{uid}` and its sub-collections (`saved_cvs`, `cv_versions`, `salary_history`), deletes the Firebase Auth user, and signs the user out

#### Scenario: User with a BenchmarkMyRole developer account deletes consumer account

- **WHEN** a user who also has an `api_accounts/{uid}` document deletes their consumer account
- **THEN** `DELETE /api/account` removes `consumer_accounts/{uid}` and all sub-collections (including `saved_cvs`, `cv_versions`, and `salary_history`) and signs them out of Am I Underpaid, while preserving their Firebase Auth login and `api_accounts/{uid}` intact

#### Scenario: Admin user deletes consumer account

- **WHEN** a user with an admin custom claim (`admin: true`) or `users/{uid}` `role: 'admin'` deletes their consumer account
- **THEN** `DELETE /api/account` removes `consumer_accounts/{uid}` and all sub-collections (including `saved_cvs`, `cv_versions`, and `salary_history`) and signs them out, while preserving their Firebase Auth login and admin role intact

#### Scenario: Stale authentication is rejected

- **WHEN** a caller invokes `DELETE /api/account` with an ID token whose `auth_time` is older than 300 seconds
- **THEN** the server responds with HTTP 403 and deletes no data or user record

#### Scenario: A failed keep-the-login check deletes nothing

- **WHEN** reading `api_accounts/{uid}`, `users/{uid}` or the Auth user's custom claims fails during `DELETE /api/account`
- **THEN** the server responds with an opaque HTTP 503, `consumer_accounts/{uid}` and its sub-collections (`saved_cvs`, `cv_versions`, `salary_history`) are untouched, and the request can be retried

#### Scenario: Deleting account removes cv_versions alongside saved_cvs and profile

- **WHEN** a consumer with `saved_cvs` and `cv_versions` confirms account deletion
- **THEN** `DELETE /api/account` recursively deletes `consumer_accounts/{uid}`, `saved_cvs`, and `cv_versions`

#### Scenario: Deleting account removes salary_history alongside cv_versions, saved_cvs, and profile

- **WHEN** a consumer with `saved_cvs`, `cv_versions`, and `salary_history` confirms account deletion
- **THEN** `DELETE /api/account` recursively deletes `consumer_accounts/{uid}`, `saved_cvs`, `cv_versions`, and `salary_history`

### Requirement: Responsive multi-section account layout with isolated tinted backdrop

Consumer account pages (`/account`, `/account/progress`, `/account/settings`, `/account/cv`, `/account/cvs`, `/account/profile`, `/account/score`) SHALL render inside `AccountPageShell` (`max-w-6xl`, isolated tinted backdrop). From `900px` wide, `/account` shows Banner, optional salary nudge strip, Score | Pay (`grid-cols-2`), Quick questions (full width when present), Profile | CVs (`3/5 + 2/5`), Your next move (`grid-cols-3`), and Your progress (charts `grid-cols-2`); `/account/progress` shows CV score | Salary (`grid-cols-2`) and Your career | History (`grid-cols-2`); `/account/settings` shows sticky side nav + cards; `/account/cv` shows `2/3 + 1/3`; `/account/cvs` shows `2/5 + 3/5`; and `/account/profile` shows `2/3` sections + `1/3` sticky Experience band and Save panels; below `900px` columns stack.

#### Scenario: Desktop width shows two-column account home and settings sidebar

- **WHEN** a signed-in consumer views `/account`, `/account/progress`, or `/account/settings` at `1280px` wide
- **THEN** `/account` renders CV score beside Your pay and Your profile beside Your CVs (`x` coordinates distinct on the same row), `/account/progress` renders CV score chart beside Salary chart and Your career beside History, and `/account/settings` renders the sticky side menu beside the section cards with Area and Annual salary side by side

#### Scenario: Mobile width stacks cards and shows scrollable settings chips

- **WHEN** a signed-in consumer views `/account`, `/account/progress`, or `/account/settings` at `390px` wide
- **THEN** `/account` stacks welcome banner, salary nudge (when due), CV score, Your pay, Quick questions (when present), Your profile, Your CVs, Your next move, and Your progress vertically in order, `/account/progress` stacks CV score chart, Salary chart, Your career, and History vertically in order, and `/account/settings` renders the section navigation as a horizontal row of chips above the stacked cards

#### Scenario: Tinted account background does not leak onto other default-layout pages

- **WHEN** a visitor opens `/`, `/about`, or `/account/login` using the default layout
- **THEN** the page keeps the existing default background without inheriting the consumer account pages' tinted wrapper

#### Scenario: Career profile page uses two-column desktop layout and stacks on mobile

- **WHEN** a signed-in consumer views `/account/profile` at `1280px` wide and then at `390px` wide
- **THEN** desktop places the career sections beside the sticky Experience band and Save profile sidebar, and mobile stacks them vertically inside `AccountPageShell`
