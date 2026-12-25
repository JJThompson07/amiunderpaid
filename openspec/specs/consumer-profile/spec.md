# consumer-profile Specification

## Purpose

Defines the UK consumer profile fields, SOC role and UK geography normalisation, optional pay-data consent, post-hydration result-page CTA, UK-scoped header auth links, and UK GDPR account deletion.

## Requirements

### Requirement: Consumer profile fields with SOC and UK location normalisation

A signed-in UK consumer SHALL be able to store and update their profile in `consumer_accounts/{uid}` (added by `consumer-auth`) with `country` fixed to `'uk'` at launch, annual GBP `salary` (positive finite amount up to 10,000,000), their free-text `jobTitle` (trimmed, inner whitespace runs collapsed, 2–100 characters, containing at least one letter or digit, free of control characters, and never used as a lookup key or document ID), a server-verified UK SOC 2020 `socCode` and `matchedRole` (resolved from `uk_job_groups/{socCode}.group_name` and never accepted directly from the client), a work region (`location` and `locationGss`, restricted to the 12 UK regions and nations from `UK_REGIONS`), an optional home region (`homeLocation` and `homeLocationGss`, also restricted to the 12 UK regions and nations, or `null`) with a `liveWhereYouWork` flag (`boolean`, defaulting to `false`, clearing `homeLocation` / `homeLocationGss` to `null` when `true`), optional take-home settings (`studentLoan`: `'plan1' | 'plan2' | 'plan4' | 'plan5' | 'postgraduate' | null`; `pensionPct`: finite `0`–`100` stored exactly as entered, or `null`; `pensionMethod`: `'salary_sacrifice' | 'net_pay' | 'relief_at_source' | null`), an optional `defaultAiDepth` (`'base' | 'deeper' | 'deepest' | null`, defaulting to `null` until chosen), an optional `pdfName` (`"Name on your PDFs"`, trimmed, inner whitespace runs collapsed, `2–80` characters containing at least one letter or digit, free of control characters, or `null` to clear), and a `reportStyle` (`'bold' | 'light'`, defaulting to `'bold'` on creation and when missing from legacy docs). All profile updates MUST validate the caller's Firebase ID token, reject invalid inputs (including town/city/postcode locations, unrecognised region GSS codes, conflicting `liveWhereYouWork: true` with a non-null `homeRegionGss`, invalid `studentLoan`, out-of-range/non-numeric `pensionPct`, invalid `pensionMethod`, invalid `jobTitle`, malformed/unrecognised `socCode`, invalid `defaultAiDepth`, invalid `pdfName`, or invalid `reportStyle`) with HTTP 400, enforce per-IP rate limits, and remain gated by `consumerAccountsEnabled`. Reading a legacy document that has `socCode` and `jobTitle` without a stored `matchedRole` field MUST fall back to `jobTitle` for `matchedRole` on read without modifying Firestore. Reading a legacy document whose `location`/`locationGss` stores a UK town, district, county, or Northern Ireland town MUST resolve it to its UK region on read without modifying Firestore (and persist the resolved region on the user's next `PATCH /api/account` save), keeping `GET /api/account/pay` figures identical before and after conversion; country-level values (`'United Kingdom'`, `regionGss: null`) MUST read as `null`. `pdfName` MUST NEVER be sent to Anthropic or exposed on share images or public report links.

#### Scenario: Consumer completes profile with SOC role, UK location and annual salary

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in consumer submits a free-text `jobTitle` (`"  Senior   Platform Engineer "`), a recognised SOC code (`2134`), an annual salary (`45000`), and a UK work region (`E12000005` / `West Midlands`) via `PATCH /api/account`
- **THEN** the server stores `jobTitle` as `"Senior Platform Engineer"`, validates `2134` against `uk_job_groups` to store `matchedRole` (`"Programmers and software development professionals"`), stores `West Midlands` (`E12000005`), updates `consumer_accounts/{uid}` with `updatedAt`, and returns HTTP 200 with the updated profile

#### Scenario: Invalid salary, SOC code or unrecognised location is rejected

- **WHEN** a signed-in consumer submits an empty, single-character, over-100-character, punctuation-only, or control-character `jobTitle`, a non-positive salary, a salary exceeding 10,000,000, an unrecognised SOC code, an unknown field such as `matchedRole`, an invalid `defaultAiDepth` (`"max"`), an invalid `pdfName`, an invalid `reportStyle` (`"dark"`), an invalid `studentLoan` (`"plan9"`), an out-of-range `pensionPct` (`120` or `-1`), an invalid `pensionMethod` (`"cash"`), conflicting `{ liveWhereYouWork: true, homeRegionGss: 'E12000008' }`, or a non-region/unrecognised location (`Warwick`, `CV34 4AB`, `Atlantis`)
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

#### Scenario: Consumer sets and clears pdfName via PATCH /api/account

- **WHEN** a signed-in consumer submits `{ pdfName: "  Sam   Taylor  " }` and later `{ pdfName: null }` via `PATCH /api/account`
- **THEN** `consumer_accounts/{uid}.pdfName` updates to `"Sam Taylor"` and then back to `null`, while invalid strings (single character, over 80 characters, punctuation-only, or control characters) are rejected with HTTP 400

#### Scenario: Report style defaults to bold and persists bold or light via PATCH /api/account

- **WHEN** `GET /api/account` reads a new or legacy profile without a stored `reportStyle` field
- **THEN** the returned profile has `reportStyle: 'bold'`
- **AND WHEN** the consumer submits `{ reportStyle: 'light' }` and later `{ reportStyle: 'bold' }` via `PATCH /api/account`
- **THEN** `consumer_accounts/{uid}.reportStyle` persists `'light'` and then `'bold'`, while invalid values (`'dark'`, `null`, `123`) are rejected with HTTP 400

#### Scenario: Consumer sets work region, separate home region, and take-home settings

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in consumer submits `{ workRegionGss: 'E12000007', liveWhereYouWork: false, homeRegionGss: 'E12000008', studentLoan: 'plan2', pensionPct: 5, pensionMethod: 'salary_sacrifice' }` via `PATCH /api/account`
- **THEN** the server stores `location: 'London'`, `locationGss: 'E12000007'`, `liveWhereYouWork: false`, `homeLocation: 'South East'`, `homeLocationGss: 'E12000008'`, `studentLoan: 'plan2'`, `pensionPct: 5`, and `pensionMethod: 'salary_sacrifice'`

#### Scenario: Legacy town, postcode-derived, Northern Ireland, and country-level accounts convert on read

- **WHEN** `GET /api/account` reads legacy documents with `{ location: 'Reading', locationGss: 'E06000038' }`, `{ location: 'Warwick', locationGss: 'E07000222' }`, `{ location: 'Belfast', locationGss: 'N09000003' }`, or `{ location: 'United Kingdom', locationGss: 'K02000001' }`
- **THEN** the returned profiles expose `South East` (`E12000008`), `West Midlands` (`E12000005`), `Northern Ireland` (`N92000002`), and `null` (`null`) respectively without writing to Firestore, and `GET /api/account/pay` returns the identical benchmark figures as before

#### Scenario: Ticking "I live where I work" clears homeLocation and homeLocationGss

- **WHEN** a consumer with `homeLocation: 'South East'` submits `{ liveWhereYouWork: true }` via `PATCH /api/account`
- **THEN** `liveWhereYouWork` becomes `true` and `homeLocation` and `homeLocationGss` become `null`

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

Incomplete profiles on `/account` MUST complete salary, `jobTitle`, `socCode`/`matchedRole`, `"Where you work"` (picked from the 12 UK regions, with optional `"I live where I work"` and `"Where you live"`), and optional `payDataConsent`. Complete profiles MUST render the dashboard on `/account` (greeting and `"Here's how we see you"` banner, conditional salary update nudge strip, CV score beside `"Your pay"`, `"How far your pay goes"`, `"Quick questions"` when open, compact `"Your profile"` beside `"Your CVs"`, `"Your next move"`, compact `"Your progress"` card linking to `/account/progress`, and compact `"Your reports"` card linking to `/account/reports`) without any Phase 6–8 tool cards. Saving salary at onboarding or changing salary in `/account/settings` MUST append a dated entry to `salary_history`. `/account/settings` MUST allow editing `"Where you work"`, `"I live where I work"`, and `"Where you live (optional)"` inside `#profile`, MUST include a `"Take-home pay"` section (`#take-home`) in the settings cards and side nav for optional `studentLoan`, `pensionPct`, and `pensionMethod` (saving via `PATCH /api/account`), MUST include an optional `"Name on your PDFs"` input in the Account card (saving via `PATCH /api/account` with a note that it is used on downloaded PDFs only, never shared publicly or sent to AI), and MUST include an `"AI depth"` section allowing the consumer to select `"Ask me each time"` (`null`), `Base`, `Deeper`, or `Deepest` (saving immediately via `PATCH /api/account`, reverting on failure, and linking to `/account/credits` for prices).

#### Scenario: Incomplete consumer lands on /account

- **WHEN** a verified consumer with a display name and no saved salary/role/location opens `/account`, types `"Senior Platform Engineer"` into the job title field, picks `"Programmers and software development professionals"` (`SOC 2134`) from the role suggestions (or uses pre-filled result-page selection from client state), selects a UK region and salary, and submits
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
- **THEN** `/account` shows the welcome banner, conditional salary nudge, CV score beside `"Your pay"`, `"How far your pay goes"`, compact `"Your profile"` beside `"Your CVs"`, `"Your next move"`, `"Your progress"` linking to `/account/progress`, and `"Your reports"` linking to `/account/reports`

#### Scenario: Consumer edits saved profile in settings

- **WHEN** a consumer updates their job title, salary, work/home regions, and take-home settings (`studentLoan`, `pensionPct`, `pensionMethod`) and toggles `"Add my anonymised data to help others check their pay."` on `/account/settings`
- **THEN** each change persists via `PATCH /api/account`, a changed salary records a `'settings'` `salary_history` entry, and a translated confirmation message displays

#### Scenario: Consumer sets and clears default AI depth in settings

- **WHEN** a consumer selects `Deeper` and later selects `"Ask me each time"` in the `"AI depth"` card on `/account/settings`
- **THEN** each change saves immediately via `PATCH /api/account` (`{ defaultAiDepth: 'deeper' }`, then `{ defaultAiDepth: null }`), shows confirmation, and links to `/account/credits` for prices

#### Scenario: Consumer sets Name on your PDFs in settings

- **WHEN** a consumer enters `"Sam Taylor"` in `"Name on your PDFs"` on `/account/settings` and saves
- **THEN** `PATCH /api/account` saves `pdfName: "Sam Taylor"` and displays confirmation without changing `displayName`

#### Scenario: Account home shows Career profile entry for confirmed and unconfirmed users

- **WHEN** a signed-in consumer with a complete profile opens `/account`
- **THEN** `/account` loads `GET /api/account/cv/versions` independently and shows the job group, experience band, effective years, skills count, and score in the banner and CV score card plus `"Career profile · Version N · <Band> band"` linking to `/account/profile` inside `"Your profile"` when confirmed, or prompts to upload a CV or enter manually via `/account/profile?mode=manual` in the banner and CV score card when no version exists

#### Scenario: Account home shows CV score summary and link on Career profile card

- **WHEN** a signed-in consumer with a confirmed and scored career profile opens `/account`
- **THEN** the CV score card displays their latest CV score ring out of 100, delta from the previous scored version (when one exists), and top fix, with `"See your full score"` linking to `/account/score`

### Requirement: Post-hydration "Now what?" CTA on cached UK salary result pages

On `/salary/**` result pages, the server-rendered HTML MUST remain identical regardless of sign-in state, query parameters, or request host. Only when `consumerAccountsEnabled` is `true` and the route's `country` parameter is `uk` (never derived from the request host), the page MUST render the "Now what?" call to action strictly inside `<ClientOnly>` after hydration: signed-out visitors see a prompt to create a free account (`/account/signup`, carrying the searched role title, and when resolved to a non-generic SOC group the `socCode` and `matchedRole`, plus resolved UK region from `economics.regionName`/`economics.regionGss` when available and `salary` in client state without adding salary to analytics events or URL query strings), and signed-in visitors see a link to `/account`. US result pages (`/salary/*/usa/**`) MUST NOT render the CTA.

#### Scenario: UK salary result page renders "Now what?" CTA after hydration when enabled

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-out visitor views `/salary/software-engineer/uk?compare=45000`
- **THEN** the SSR HTML contains no auth-dependent content, and after hydration the "Now what?" CTA renders with a link to `/account/signup` that pre-fills onboarding with `"Software Engineer"` as the job title and `"Programmers and software development professionals"` (`SOC 2134`) as the matched role

#### Scenario: UK location search pre-fills onboarding work region

- **WHEN** a visitor views `/salary/software-engineer/uk/manchester?compare=45000` (where `economics.regionGss` is `'E12000002'`, `'North West'`) and clicks Sign up on `"Now what?"`
- **THEN** onboarding pre-fills `"Where you work"` as `North West` (`E12000002`)

#### Scenario: US salary result page omits "Now what?" CTA

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor views `/salary/software-engineer/usa?compare=70000`
- **THEN** no "Now what?" CTA is rendered, regardless of which host served the request

#### Scenario: Switch off hides "Now what?" CTA

- **WHEN** `consumerAccountsEnabled` is `false`
- **THEN** `/salary/**` pages render no "Now what?" CTA in SSR or after hydration

### Requirement: UK-scoped consumer header links inside ClientOnly

When `consumerAccountsEnabled` is `true`, the global header (`default.vue`, `AmI/NavBar.vue`, and `Account/HeaderLinks.vue`) MUST render consumer auth links inside `<ClientOnly>` using `useCurrentUser()`: **Log in** (`/account/login`) and **Sign up** (`/account/signup`) when signed out, and the **credits balance pill** (`/account/credits`), **My account** (`/account`), and **Sign out** when signed in (for non-admin sessions). Header links and the credits pill MUST be hidden when the resolved locale is `en-US` (keeping cached routes host-blind while hiding UK-only account links on US pages) and MUST NOT render anywhere when `consumerAccountsEnabled` is `false`.

#### Scenario: Signed-out UK visitor sees Log in and Sign up in header

- **WHEN** `consumerAccountsEnabled` is `true`, the page locale is `en-GB`, and the visitor is signed out
- **THEN** after hydration the header displays Log in (`/account/login`) and Sign up (`/account/signup`) with no credits pill

#### Scenario: Signed-in consumer sees My account and Sign out in header

- **WHEN** `consumerAccountsEnabled` is `true`, the page locale is `en-GB`, and a non-admin consumer is signed in
- **THEN** after hydration the header displays the credits pill linking to `/account/credits`, My account (`/account`), and Sign out

#### Scenario: US pages and disabled switch hide consumer header links

- **WHEN** `locale` is `en-US` (including `/salary/*/usa` and `www.amiunderpaid.com`) OR `consumerAccountsEnabled` is `false`
- **THEN** no consumer Log in, Sign up, credits pill, or My account header links render

### Requirement: Header keeps every link reachable without overlap

The amiunderpaid header (`default.vue`) SHALL lay out the logo, navigation and account/admin controls in normal flow, so no item overlaps another at any width. From 1024px wide the full navigation and the consumer header links show in the header; below 1024px every navigation link and consumer header link is reachable from the menu button instead. No link SHALL be dropped at any width. A signed-in admin SHALL see the same site navigation as any visitor, plus an Admin dropdown listing the admin pages.

#### Scenario: Tablet width moves the links into the menu

- **WHEN** a visitor views a UK page at 900px wide with `consumerAccountsEnabled` on
- **THEN** the header shows the logo and the menu button with nothing overlapping, and the menu lists every navigation link and Log in / Sign up

#### Scenario: Admin keeps the site's pages

- **WHEN** an admin is signed in on a desktop-width page
- **THEN** the header shows the ordinary site navigation and an Admin dropdown with the admin pages

### Requirement: UK GDPR account deletion with conditional Auth retention

A signed-in consumer SHALL be able to permanently delete their consumer account from `/account/settings` after password re-authentication (`auth_time` within 300s; warning naming profile data, home region, take-home settings, salary history, saved CVs, confirmed career profile versions, and saved reports/public links, plus an explicit remaining-credits warning `"You have {count} credits. Deleting your account removes them, and they can't be refunded."` whenever `creditsBalance > 0`). `DELETE /api/account` MUST check developer/admin status first, delete every `public_report_links` document belonging to `uid`, recursively delete `consumer_accounts/{uid}` (including `homeLocation`, `homeLocationGss`, `liveWhereYouWork`, `studentLoan`, `pensionPct`, `pensionMethod`, `saved_cvs`, `cv_versions`, `salary_history`, `credit_ledger`, `reports`, and `reports/*/versions`), preserve `consumer_email_claims/{emailHmac}` so one-time per-email offers do not repeat, delete the Firebase Auth user only when no `api_accounts/{uid}` or admin role exists, and sign the user out (clearing all client `useState` stores including salary history, credits, reports, and money-and-place state).

#### Scenario: Consumer with remaining credits sees the non-refundable credits warning on delete

- **WHEN** a verified consumer with `64` credits opens the delete modal in `/account/settings`
- **THEN** the modal displays `"You have 64 credits. Deleting your account removes them, and they can't be refunded."` before they confirm deletion
- **AND WHEN** a consumer has `0` credits
- **THEN** the remaining-credits warning line is omitted

#### Scenario: Consumer-only user deletes account

- **WHEN** a verified consumer with saved CVs, credits, home region, take-home settings, and no `api_accounts/{uid}` document or admin role opens the delete modal, re-authenticates with their password, and confirms account deletion
- **THEN** `DELETE /api/account` recursively deletes `consumer_accounts/{uid}` and its sub-collections (`saved_cvs`, `cv_versions`, `salary_history`, `credit_ledger`, `reports`), retains `consumer_email_claims/{emailHmac}`, deletes the Firebase Auth user, and signs the user out while clearing `useMoneyAndPlace` client state

#### Scenario: User with a BenchmarkMyRole developer account deletes consumer account

- **WHEN** a user who also has an `api_accounts/{uid}` document deletes their consumer account
- **THEN** `DELETE /api/account` removes `consumer_accounts/{uid}` and all sub-collections (including `saved_cvs`, `cv_versions`, `salary_history`, `credit_ledger`, `reports`), retains `consumer_email_claims/{emailHmac}`, and signs them out of Am I Underpaid, while preserving their Firebase Auth login and `api_accounts/{uid}` intact

#### Scenario: Admin user deletes consumer account

- **WHEN** a user with an admin custom claim (`admin: true`) or `users/{uid}` `role: 'admin'` deletes their consumer account
- **THEN** `DELETE /api/account` removes `consumer_accounts/{uid}` and all sub-collections (including `saved_cvs`, `cv_versions`, `salary_history`, `credit_ledger`, `reports`) and signs them out, while preserving their Firebase Auth login and admin role intact

#### Scenario: Stale authentication is rejected

- **WHEN** a caller invokes `DELETE /api/account` with an ID token whose `auth_time` is older than 300 seconds
- **THEN** the server responds with HTTP 403 and deletes no data or user record

#### Scenario: A failed keep-the-login check deletes nothing

- **WHEN** reading `api_accounts/{uid}`, `users/{uid}` or the Auth user's custom claims fails during `DELETE /api/account`
- **THEN** the server responds with an opaque HTTP 503, `consumer_accounts/{uid}` and its sub-collections (`saved_cvs`, `cv_versions`, `salary_history`, `credit_ledger`, `reports`) are untouched, and the request can be retried

#### Scenario: Deleting account removes cv_versions alongside saved_cvs and profile

- **WHEN** a consumer with `saved_cvs` and `cv_versions` confirms account deletion
- **THEN** `DELETE /api/account` recursively deletes `consumer_accounts/{uid}`, `saved_cvs`, and `cv_versions`

#### Scenario: Deleting account removes salary_history alongside cv_versions, saved_cvs, and profile

- **WHEN** a consumer with `saved_cvs`, `cv_versions`, and `salary_history` confirms account deletion
- **THEN** `DELETE /api/account` recursively deletes `consumer_accounts/{uid}`, `saved_cvs`, `cv_versions`, and `salary_history`

#### Scenario: Deleting account removes credit_ledger while retaining once-per-email claims

- **WHEN** a consumer with `saved_cvs`, `cv_versions`, `salary_history`, `credit_ledger`, and a `consumer_email_claims/{emailHmac}` record confirms account deletion
- **THEN** `DELETE /api/account` recursively deletes `consumer_accounts/{uid}`, `saved_cvs`, `cv_versions`, `salary_history`, and `credit_ledger`, while keeping `consumer_email_claims/{emailHmac}`

#### Scenario: Deleting account removes reports, report versions, and public report links

- **WHEN** a consumer with saved reports and an active public link `/r/<id>` confirms account deletion
- **THEN** `DELETE /api/account` deletes `public_report_links/<id>` alongside `consumer_accounts/{uid}` (`reports`, `versions`, `saved_cvs`, `cv_versions`, `salary_history`, `credit_ledger`) while keeping `consumer_email_claims/{emailHmac}`, and `/r/<id>` immediately returns opaque `404`

### Requirement: Responsive multi-section account layout with isolated tinted backdrop

Consumer account pages (`/account`, `/account/living`, `/account/progress`, `/account/credits`, `/account/reports`, `/account/reports/[id]`, `/account/settings`, `/account/cv`, `/account/cvs`, `/account/profile`, `/account/score`) SHALL render inside `AccountPageShell` (`max-w-6xl`, isolated tinted backdrop). From `900px` wide, `/account` shows Banner, optional salary nudge strip, Score | Pay (`grid-cols-2`), How far your pay goes, Quick questions (full width when present), Profile | CVs (`3/5 + 2/5`), Your next move (`grid-cols-3`), Your progress (charts `grid-cols-2`), and Your reports; `/account/living` shows the 2×2 breakdown cards (`grid-cols-2`, `min-w-0`); `/account/progress` shows CV score | Salary (`grid-cols-2`) and Your career | History (`grid-cols-2`); `/account/credits` shows Balance gauge | Buy credits (`1/3 + 2/3` via `grid-cols-3`), What credits are for, and History; `/account/settings` shows sticky side nav + cards (including `#take-home`); `/account/cv` shows `2/3 + 1/3`; `/account/cvs` shows `2/5 + 3/5`; `/account/profile` shows `2/3` sections + `1/3` sticky Experience band and Save panels; and `/account/reports` / `/account/reports/[id]` use `min-w-0` grid cards; below `900px` columns stack.

#### Scenario: Desktop width shows two-column account home and settings sidebar

- **WHEN** a signed-in consumer views `/account`, `/account/living`, `/account/progress`, `/account/credits`, or `/account/settings` at `1280px` wide
- **THEN** `/account` renders CV score beside Your pay and Your profile beside Your CVs (`x` coordinates distinct on the same row), `/account/living` renders the 2×2 breakdown cards, `/account/progress` renders CV score chart beside Salary chart and Your career beside History, `/account/credits` renders Balance gauge beside Buy credits (`1/3 + 2/3`), and `/account/settings` renders the sticky side menu beside the section cards with Where you work beside Annual salary

#### Scenario: Mobile width stacks cards and shows scrollable settings chips

- **WHEN** a signed-in consumer views `/account`, `/account/living`, `/account/progress`, `/account/credits`, or `/account/settings` at `390px` wide
- **THEN** `/account` stacks welcome banner, salary nudge (when due), CV score, Your pay, How far your pay goes, Quick questions (when present), Your profile, Your CVs, Your next move, Your progress, and Your reports vertically in order, `/account/living` stacks its four cards vertically with no horizontal overflow, `/account/progress` stacks CV score chart, Salary chart, Your career, and History vertically in order, `/account/credits` stacks Balance gauge, Buy credits, What credits are for, and History vertically in order, and `/account/settings` renders the section navigation as a horizontal row of chips above the stacked cards

#### Scenario: Tinted account background does not leak onto other default-layout pages

- **WHEN** a visitor opens `/`, `/about`, or `/account/login` using the default layout
- **THEN** the page keeps the existing default background without inheriting the consumer account pages' tinted wrapper

#### Scenario: Career profile page uses two-column desktop layout and stacks on mobile

- **WHEN** a signed-in consumer views `/account/profile` at `1280px` wide and then at `390px` wide
- **THEN** desktop places the career sections beside the sticky Experience band and Save profile sidebar, and mobile stacks them vertically inside `AccountPageShell`

#### Scenario: Report pages render inside AccountPageShell on desktop and stack cleanly on mobile

- **WHEN** a signed-in consumer views `/account/reports` and `/account/reports/cv_score` at `1280px` and `390px` wide
- **THEN** desktop renders multi-column report dashboard cards and mobile stacks every card vertically inside `AccountPageShell` without horizontal overflow

### Requirement: Automatic post-hydration saved-profile comparisons on UK `/salary/...` pages and clean account links

When `consumerAccountsEnabled` is `true`, account links generated by `buildConsumerSalaryRoute` (`/account` `"Check your pay"`, `"Your next move"`, etc.) MUST NOT include `?compare` in the URL query string. On any `/salary/[title]/uk/[[location]]` page, after client hydration and Firebase Auth readiness (`authStateReady()`), if a signed-in UK user has a saved salary:

- The page SHALL hydrate KPI summary, MCA score, Market and Government comparisons, Living costs (using saved take-home settings and home region), Reed/Jooble job cards (with the shared four-figure `<AmICardRole>` comparisons), and Negotiation automatically in a single client state update inside `<ClientOnly>`, while keeping a reserved banner slot when authenticated so the layout does not visibly jump.
- The page SHALL display the `"Using your saved salary"` bar with `"Try another figure"` (stacked cleanly beneath the bar text on narrow viewports).
- Entering a figure via `"Try another figure"` MUST update all salary-dependent sections and job cards for that visit only, MUST NOT save to Firestore or `localStorage`, and MUST NOT write the saved or typed figure into `?compare`.
- `/account`'s `"How far your pay goes"` card (`AccountDashboardMoneyCard.vue`) SHALL also expose a secondary `"Jobs for you"` link to `/jobs/<job-slug>/uk/<work-region-slug>` when a job title or matched role is saved.
- US salary pages (`/salary/*/usa/**`) MUST remain completely unchanged.

#### Scenario: Signed-in UK user opens any `/salary/.../uk/...` page without `?compare`

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK user with salary `£58,000`, `studentLoan: 'plan2'`, `pensionPct: 5`, and `homeLocation: 'South East'` navigates to `/salary/data-analyst/uk/manchester`
- **THEN** SSR HTML remains identical to signed-out output with zero salary or profile data
- **AND** after hydration, the `"Using your saved salary"` bar renders inside `<ClientOnly>`, KPI summary, MCA score, Market/Government comparisons, Living costs, Negotiation, and job cards reflect `£58,000` + saved settings + South East home region, and `window.location.search` contains no `?compare`.

#### Scenario: "Try another figure" recalculates the visit without mutating account or URL

- **WHEN** the signed-in consumer clicks `"Try another figure"`, enters `70000`, and applies it
- **THEN** KPI summary, MCA score, comparisons, Living costs, Negotiation, and job cards recalculate against `£70,000` (and can be reset to the saved salary via the reset action)
- **AND** no `PATCH /api/account` request is made and `window.location.search` remains free of `?compare`.

#### Scenario: Account link to Check your pay never exposes salary in URL

- **WHEN** a signed-in UK user clicks `"Check your pay"` on `/account` when `consumerAccountsEnabled` is `true`
- **THEN** the target path is `/salary/<role-slug>/uk/<work-region-slug>` with no `compare` query parameter.

#### Scenario: Dashboard MoneyCard includes "Jobs for you" link alongside "See the full picture"

- **WHEN** a complete UK consumer with `jobTitle: 'Product Manager'` and `location: 'London'` views `/account`
- **THEN** `AccountDashboardMoneyCard` renders `"Jobs for you"` pointing to `/jobs/product-manager/uk/london` alongside `"See the full picture"`.
