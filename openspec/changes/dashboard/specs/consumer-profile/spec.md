## MODIFIED Requirements

### Requirement: Profile onboarding on /account and full editing on /account/settings

Incomplete profiles on `/account` MUST complete salary, `jobTitle`, `socCode`/`matchedRole`, `location`, and optional `payDataConsent`. Complete profiles MUST render the Phase 4a dashboard on `/account` (greeting and `"Here's how we see you"` banner, CV score beside `"Your pay"`, `"Quick questions"` when open, compact `"Your profile"` beside `"Your CVs"`, and `"Your next move"` with `"Improve your CV score"` / `"Get your free CV score"`, `"Check your pay in full"`, and `"Jobs that match you"` coming soon) without any Phase 5+ credits UI or Phase 4b history/metrics/timeline/nudge sections.

#### Scenario: Incomplete consumer lands on /account

- **WHEN** a verified consumer with a display name and no saved salary/role/location opens `/account`, types `"Senior Platform Engineer"` into the job title field, picks `"Programmers and software development professionals"` (`SOC 2134`) from the role suggestions (or uses pre-filled result-page selection from client state), fills area and salary, and submits
- **THEN** `/account` displays the profile completion form without overwriting `"Senior Platform Engineer"` when picking the matched role, shows `"Programmers and software development professionals"` and `"SOC 2134"` in the Matched role box, saves `{ jobTitle: 'Senior Platform Engineer', socCode: '2134', ... }` via `PATCH /api/account`, and then displays the completed dashboard with `"Senior Platform Engineer"` (`profile-summary-job-title`), `"Matched role"` / `"Programmers and software development professionals"` / `"SOC 2134"` (`profile-summary-matched-role`), and salary (`profile-summary-salary`) inside `"Your profile"`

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
- **THEN** `/account` shows the welcome banner, CV score beside `"Your pay"`, compact `"Your profile"` (typed `jobTitle`, `"Matched role"` tag with `matchedRole` and `SOC <code>`, area, and salary) beside `"Your CVs"` (showing `"N of 10"`, saved CVs with the `"In use"` badge, `"Manage CVs"`, and `"Upload a CV"`), and `"Your next move"` containing `"Get your free CV score"` (or `"Improve your CV score"`), `"Check your pay in full"` linking to `/salary/<typed-title-slug>/uk/<location-slug>` with `q` (the typed title), `gov_id` (`socCode`), and `compare` (`salary`) query parameters, and `"Jobs that match you"` (`"Coming soon"`)

#### Scenario: Consumer edits saved profile in settings

- **WHEN** a consumer updates their job title, salary, and location in the Profile card and toggles `"Add my anonymised data to help others check their pay."` in the Privacy and data card on `/account/settings`
- **THEN** each change persists via `PATCH /api/account` and displays a translated confirmation message

#### Scenario: Account home shows Career profile entry for confirmed and unconfirmed users

- **WHEN** a signed-in consumer with a complete profile opens `/account`
- **THEN** `/account` loads `GET /api/account/cv/versions` independently and shows the job group, experience band, effective years, skills count, and score in the banner and CV score card plus `"Career profile · Version N · <Band> band"` linking to `/account/profile` inside `"Your profile"` when confirmed, or prompts to upload a CV or enter manually via `/account/profile?mode=manual` in the banner and CV score card when no version exists

#### Scenario: Account home shows CV score summary and link on Career profile card

- **WHEN** a signed-in consumer with a confirmed and scored career profile opens `/account`
- **THEN** the CV score card displays their latest CV score ring out of 100, delta from the previous scored version (when one exists), and top fix, with `"See your full score"` linking to `/account/score`

### Requirement: Responsive multi-section account layout with isolated tinted backdrop

Consumer account pages (`/account`, `/account/settings`, `/account/cv`, `/account/cvs`, `/account/profile`, `/account/score`) SHALL render inside `AccountPageShell` (`max-w-6xl`, isolated tinted backdrop). From `900px` wide, `/account` shows Score | Pay (`grid-cols-2`), Quick questions (full width when present), Profile | CVs (`3/5 + 2/5`), and Your next move (`grid-cols-3`); `/account/settings` shows sticky side nav + cards; `/account/cv` shows `2/3 + 1/3`; `/account/cvs` shows `2/5 + 3/5`; and `/account/profile` shows `2/3` sections + `1/3` sticky Experience band and Save panels; below `900px` columns stack.

#### Scenario: Desktop width shows two-column account home and settings sidebar

- **WHEN** a signed-in consumer views `/account` or `/account/settings` at `1280px` wide
- **THEN** `/account` renders CV score beside Your pay and Your profile beside Your CVs (`x` coordinates distinct on the same row), and `/account/settings` renders the sticky side menu beside the section cards with Area and Annual salary side by side

#### Scenario: Mobile width stacks cards and shows scrollable settings chips

- **WHEN** a signed-in consumer views `/account` or `/account/settings` at `390px` wide
- **THEN** `/account` stacks welcome banner, CV score, Your pay, Quick questions (when present), Your profile, Your CVs, and Your next move vertically in order, and `/account/settings` renders the section navigation as a horizontal row of chips above the stacked cards

#### Scenario: Tinted account background does not leak onto other default-layout pages

- **WHEN** a visitor opens `/`, `/about`, or `/account/login` using the default layout
- **THEN** the page keeps the existing default background without inheriting the consumer account pages' tinted wrapper

#### Scenario: Career profile page uses two-column desktop layout and stacks on mobile

- **WHEN** a signed-in consumer views `/account/profile` at `1280px` wide and then at `390px` wide
- **THEN** desktop places the career sections beside the sticky Experience band and Save profile sidebar, and mobile stacks them vertically inside `AccountPageShell`
