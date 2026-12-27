<!-- cspell:ignore Hmac acsdt fips CUUR -->

## MODIFIED Requirements

### Requirement: Consumer profile fields with SOC and UK location normalisation

A signed-in consumer SHALL be able to store and update their profile in `consumer_accounts/{uid}` with:

- **`country` (`'uk' | 'usa'`):** derived strictly by the server from `"Where you work"` (`'usa'` for a US state/DC, `'uk'` for a UK region or when unset), never accepted directly from the client.
- **Places (`location`/`locationGss`, `homeLocation`/`homeLocationGss`, `liveWhereYouWork`):** restricted to the `12` UK regions (`UK_REGIONS`) and, ONLY when `usAccountsEnabled` is `true`, the `50` US states plus District of Columbia (`US_STATES`, codes `US-AL`..`US-WY` and `US-DC`; excluding Puerto Rico, Guam, and US Virgin Islands). While `usAccountsEnabled` is `false`, any US place MUST be rejected with HTTP `400`.
- **Job groups (`socCode`/`matchedRole`, optional `homeSocCode`/`homeMatchedRole`):** `socCode` and `matchedRole` MUST be validated against `uk_job_groups` (`^\d{4}$`) when working in `'uk'` or `usa_job_groups` (`^\d{2}-\d{4}$`) when working in `'usa'`. When `"Where you work"` and `"Where you live"` are in different countries (`homeCountry !== workCountry`), `homeSocCode` and `homeMatchedRole` MUST be validated against the home country's job groups (`usa_job_groups` or `uk_job_groups`); when they share a country or `liveWhereYouWork` is `true` or `homeLocationGss` is `null`, `homeSocCode` and `homeMatchedRole` MUST be cleared to `null`. Client-supplied `matchedRole` or `homeMatchedRole` MUST be rejected (`400`).
- **Pay currency, home currency, and user-confirmed gross (`payCurrency`, `paidSalary`, `salary`, `salaryConversion`):** `payCurrency` (`'GBP' | 'USD'`, defaulting to the currency of where the user lives ("Where you live", or "Where you work" when unset or `liveWhereYouWork: true`; the server falls back to it when nothing is sent or stored), changeable by the user, restricted to `'GBP'` when `usAccountsEnabled` is `false`) and `paidSalary` (positive finite whole amount up to `10,000,000`) store the amount and currency as paid. `salary` stores the annual gross in the **home currency** (currency of `"Where you live"`, or `"Where you work"` when unset/`liveWhereYouWork: true`). Whenever `payCurrency !== homeCurrency`, saving MUST convert `paidSalary` at today's European Central Bank ECB-derived rate as a starting value only, store `salaryConversion: { usdPerGbp, rateDate, calculatedAmount }`, and keep the user's confirmed or corrected `salary`; the server MUST reject (`400`, `reason: 'salary-confirmation-required'`) any cross-currency change to `paidSalary`, `payCurrency`, `homeRegionGss`, or `liveWhereYouWork` that omits an explicit user-confirmed `salary`. Any salary figure from a conversion, search pre-fill, or future job advert is strictly a starting value and SHALL NEVER be saved as the user's salary without user confirmation.
- **US take-home settings (`filingStatus`, `retirement401kPct`):** Optional `filingStatus` (`'single' | 'head_of_household' | null`) and `retirement401kPct` (`0`–`100` finite number or `null`, accepting `''` on input to clear to `null`), stored alongside UK take-home fields (`studentLoan`, `pensionPct`, `pensionMethod`) so moving between UK and US preserves both sets without overwriting either; US take-home calculations use `filingStatus`/`retirement401kPct` and UK take-home calculations use `studentLoan`/`pensionPct`/`pensionMethod`. While `usAccountsEnabled` is `false`, any update sending `filingStatus` or `retirement401kPct` MUST be rejected with HTTP `400`.
- **Legacy UK profiles:** existing documents without `payCurrency`, `paidSalary`, `homeSocCode`, `homeMatchedRole`, `salaryConversion`, `filingStatus`, or `retirement401kPct` MUST read cleanly (`country: 'uk'`, `payCurrency: 'GBP'`, `paidSalary: salary`, `homeSocCode: null`, `homeMatchedRole: null`, `salaryConversion: null`, `filingStatus: null`, `retirement401kPct: null`) without modifying Firestore.

#### Scenario: Consumer completes profile with SOC role, UK location and annual salary

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in consumer submits a free-text `jobTitle` (`"  Senior   Platform Engineer "`), a recognised SOC code (`2134`), an annual salary (`45000`), and a UK work region (`E12000005` / `West Midlands`) via `PATCH /api/account`
- **THEN** the server stores `jobTitle` as `"Senior Platform Engineer"`, validates `2134` against `uk_job_groups` to store `matchedRole` (`"Programmers and software development professionals"`), stores `West Midlands` (`E12000005`), updates `consumer_accounts/{uid}` with `updatedAt`, and returns HTTP 200 with the updated profile

#### Scenario: Invalid salary, SOC code or unrecognised location is rejected

- **WHEN** a signed-in consumer submits an empty, single-character, over-100-character, punctuation-only, or control-character `jobTitle`, a non-positive salary, a salary exceeding 10,000,000, an unrecognised SOC code, an unknown field such as `matchedRole`, an invalid `defaultAiDepth` (`"max"`), an invalid `pdfName`, an invalid `reportStyle` (`"dark"`), an invalid `studentLoan` (`"plan9"`), an out-of-range `pensionPct` (`120` or `-1`), an invalid `pensionMethod` (`"cash"`), an invalid `filingStatus` (`"married_joint"`), an out-of-range `retirement401kPct` (`120` or `-1`), conflicting `{ liveWhereYouWork: true, homeRegionGss: 'E12000008' }`, or a non-region/unrecognised location (`Warwick`, `CV34 4AB`, `Atlantis`)
- **THEN** `PATCH /api/account` responds with HTTP 400 and does not modify `consumer_accounts/{uid}`

#### Scenario: Country cannot be switched away from UK at launch

- **WHEN** `usAccountsEnabled` is `false` and a client sends `country: 'usa'` in a `PATCH /api/account` payload, or picks a US state as where they work
- **THEN** the server rejects the request with HTTP 400 and `country` remains `'uk'`

#### Scenario: Country cannot be set directly by the client

- **WHEN** a client sends `country: 'usa'` (or `country: 'uk'`) in a `PATCH /api/account` payload
- **THEN** the server rejects the request with HTTP 400 and `country` keeps the value derived from where the user works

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

#### Scenario: US consumer saves California work place, US SOC, and USD salary

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and a consumer saves `{ jobTitle: 'Software engineer', socCode: '15-1252', workRegionGss: 'US-CA', liveWhereYouWork: true, paidSalary: 142000, payCurrency: 'USD' }` via `PATCH /api/account`
- **THEN** the server validates `'15-1252'` against `usa_job_groups`, stores `country: 'usa'`, `location: 'California'`, `locationGss: 'US-CA'`, `payCurrency: 'USD'`, `paidSalary: 142000`, `salary: 142000`, `salaryConversion: null`, `homeSocCode: null`, and returns HTTP `200`

#### Scenario: Cross-country consumer saves dual job groups and confirmed converted gross

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and a consumer saves `{ jobTitle: 'Software engineer', socCode: '15-1252', workRegionGss: 'US-CA', liveWhereYouWork: false, homeRegionGss: 'E12000002', homeSocCode: '2134', paidSalary: 95000, payCurrency: 'USD', salary: 75000 }` when ECB ECB-derived calculates `£74,800`
- **THEN** the server validates `15-1252` in `usa_job_groups` and `2134` in `uk_job_groups`, derives `country: 'usa'`, keeps the user's confirmed/corrected `salary: 75000`, stores `paidSalary: 95000`, `payCurrency: 'USD'`, and `salaryConversion: { usdPerGbp, rateDate, calculatedAmount: 74800 }`, and appends the salary history entry

#### Scenario: Cross-currency update without explicit salary confirmation is rejected

- **WHEN** `payCurrency !== homeCurrency` and a client sends `{ paidSalary: 95000, payCurrency: 'USD' }` without `salary`
- **THEN** `PATCH /api/account` responds with HTTP `400` (`reason: 'salary-confirmation-required'`) and writes nothing

#### Scenario: US places and US dollars are refused when usAccountsEnabled is false

- **WHEN** `usAccountsEnabled` is `false` and a client submits `workRegionGss: 'US-CA'`, `homeRegionGss: 'US-NY'`, `payCurrency: 'USD'`, `filingStatus: 'single'`, `retirement401kPct: 5`, or `country: 'usa'`
- **THEN** `PATCH /api/account` responds with HTTP `400` and `consumer_accounts/{uid}` is unchanged

#### Scenario: US territories are always rejected

- **WHEN** a client submits Puerto Rico, Guam, or US Virgin Islands in `workRegionGss`, `homeRegionGss`, or `location`
- **THEN** `PATCH /api/account` responds with HTTP `400`

#### Scenario: US take-home settings persist alongside UK settings across country moves

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true`, a consumer saves `{ studentLoan: 'plan2', pensionPct: 5, pensionMethod: 'salary_sacrifice' }` while living in the UK, moves home to California and saves `{ filingStatus: 'head_of_household', retirement401kPct: 6 }`
- **THEN** `consumer_accounts/{uid}` retains `studentLoan: 'plan2'`, `pensionPct: 5`, and `pensionMethod: 'salary_sacrifice'` alongside `filingStatus: 'head_of_household'` and `retirement401kPct: 6` without overwriting either set

### Requirement: Profile onboarding on /account and full editing on /account/settings

Incomplete profiles on `/account` MUST complete salary, `jobTitle`, `socCode`/`matchedRole`, `"Where you work"` (picked from the 12 UK regions, with optional `"I live where I work"` and `"Where you live"`), and optional `payDataConsent`. Complete profiles MUST render the dashboard on `/account` (greeting and `"Here's how we see you"` banner, conditional salary update nudge strip, CV score beside `"Your pay"`, `"How far your pay goes"`, `"Quick questions"` when open, compact `"Your profile"` beside `"Your CVs"`, `"Your next move"`, compact `"Your progress"` card linking to `/account/progress`, and compact `"Your reports"` card linking to `/account/reports`) without any Phase 6–8 tool cards. Saving salary at onboarding or changing salary in `/account/settings` MUST append a dated entry to `salary_history`. `/account/settings` MUST allow editing `"Where you work"`, `"I live where I work"`, and `"Where you live (optional)"` inside `#profile`, MUST include a `"Take-home pay"` section (`#take-home`) in the settings cards and side nav that follows where the user lives (`homeCountryOf(profile)`): showing optional `studentLoan`, `pensionPct`, and `pensionMethod` while living in the UK, and showing optional `filingStatus` (`Single` / `Head of household`, noting married filing jointly is omitted and empty assumes single) and `retirement401kPct` (`0`–`100%`, noting pre-tax income tax treatment and no US student loan setting) while living in the US (each saving via `PATCH /api/account`), MUST include an optional `"Name on your PDFs"` input in the Account card (saving via `PATCH /api/account` with a note that it is used on downloaded PDFs only, never shared publicly or sent to AI), and MUST include an `"AI depth"` section allowing the consumer to select `"Ask me each time"` (`null`), `Base`, `Deeper`, or `Deepest` (saving immediately via `PATCH /api/account`, reverting on failure, and linking to `/account/credits` for prices).

**US accounts (10a):** Incomplete profiles on `/account` and `#profile` on `/account/settings` MUST render grouped `"Where you work"` and `"Where you live"` selects (United Kingdom regions, plus United States 50 states + DC when `usAccountsEnabled` is `true`), `"Paid in"` currency selection (defaulting to the currency of where the user lives, with a note naming that place, and changeable by the user; once a salary is saved it keeps its currency through a move, so moving to the other country shows the conversion box instead of relabelling the amount, and the server refuses a currency change sent without an amount with `salary-confirmation-required`), dual `"Matched roles"` (`US SOC` and `UK SOC`, each with its own inline `"Change"` picker) when work and home are in different countries, and the European Central Bank conversion confirmation box (`"Your gross pay in {currency}"`, showing today's rate and date) whenever `payCurrency !== homeCurrency`. All monetary amounts MUST be formatted according to their own currency (`formatCurrency`) rather than active page locale.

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

#### Scenario: Sign-up says who the paid features are for

- **WHEN** a visitor opens `/account/signup`
- **THEN** the form says paid features are only available to people who live in the UK or the US, or in the UK only while `usAccountsEnabled` is `false`

#### Scenario: "Paid in" starts on the currency of where the user lives

- **WHEN** a user picks California (`US-CA`) as `"Where you work"` and North West (`E12000002`) as `"Where you live"`
- **THEN** `"Paid in"` shows `Pounds (£)` with a note that it was assumed because they live in North West, no conversion box shows, and choosing `US dollars ($)` shows the conversion box

#### Scenario: Cross-country profile form shows two matched roles and conversion box

- **WHEN** a user selects California (`US-CA`) as `"Where you work"`, unticks `"I live where I work"`, selects North West (`E12000002`) as `"Where you live"`, enters `"Software engineer"` and `$95,000` paid in `USD`
- **THEN** the form displays both `"US SOC 15-1252"` and `"UK SOC 2134"` each with its own `"Change"` button, displays the European Central Bank conversion rate and date (`$1 = £...`), and allows editing `"Your gross pay in pounds"` before saving

#### Scenario: US resident sees filing status and 401(k) % in settings without student loan

- **WHEN** Maya (lives in California) opens `/account/settings`
- **THEN** `#take-home` displays `"How you file"` (`Single`, `Head of household`), `"401(k)"` `%`, the note that US student loans aren't taken from pay so no student loan setting appears, and saves `{ filingStatus, retirement401kPct }` via `PATCH /api/account`

### Requirement: UK GDPR account deletion with conditional Auth retention

A signed-in consumer SHALL be able to permanently delete their consumer account from `/account/settings` after password re-authentication (`auth_time` within 300s; warning naming profile data, home region, take-home settings, salary history, saved CVs, confirmed career profile versions, and saved reports/public links, plus an explicit remaining-credits warning `"You have {count} credits. Deleting your account removes them, and they can't be refunded."` whenever `creditsBalance > 0`). `DELETE /api/account` MUST check developer/admin status first, delete every `public_report_links` document belonging to `uid`, recursively delete `consumer_accounts/{uid}` (including `homeLocation`, `homeLocationGss`, `liveWhereYouWork`, `studentLoan`, `pensionPct`, `pensionMethod`, `filingStatus`, `retirement401kPct`, `saved_cvs`, `cv_versions`, `salary_history`, `credit_ledger`, `reports`, and `reports/*/versions`), preserve `consumer_email_claims/{emailHmac}` so one-time per-email offers do not repeat, delete the Firebase Auth user only when no `api_accounts/{uid}` or admin role exists, and sign the user out (clearing all client `useState` stores including salary history, credits, reports, and money-and-place state).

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

### Requirement: Automatic post-hydration saved-profile comparisons on UK `/salary/...` pages and clean account links

When `consumerAccountsEnabled` is `true`, account links generated by `buildConsumerSalaryRoute` (`/account` `"Check your pay"`, `"Your next move"`, etc.) MUST NOT include `?compare` in the URL query string. On any `/salary/[title]/uk/[[location]]` page, and on any `/salary/[title]/usa/[[location]]` page when `usAccountsEnabled` is also `true`, after client hydration and Firebase Auth readiness (`authStateReady()`), if a signed-in user has a saved salary:

- The page SHALL hydrate KPI summary, MCA score, Market and Government comparisons, Living costs (using saved take-home settings and home region/state when the page's country matches where the user lives), job cards (UK only until 10d, with the shared four-figure `<AmICardRole>` comparisons), and Negotiation automatically in a single client state update inside `<ClientOnly>`, while keeping a reserved banner slot when authenticated so the layout does not visibly jump.
- When the page's country differs from where the user lives (`homeCountry !== pageCountry`), the page MUST resolve the salary shown in the page's currency following 10a's currency rules (`paidSalary` directly when `payCurrency === pageCurrency`, else `paidSalary` converted at today's European Central Bank rate, naming the rate and date on the bar) and MUST NOT apply the other country's take-home settings or home living-costs figures to this page.
- The page SHALL display the `"Using your saved salary"` bar (`SavedSalaryBar`) formatted in the page's currency (`formatCurrency`) with `"Try another figure"` (stacked cleanly beneath the bar text on narrow viewports).
- Entering a figure via `"Try another figure"` MUST update all salary-dependent sections (and UK job cards) for that visit only, MUST NOT save to Firestore or `localStorage`, and MUST NOT write the saved or typed figure into `?compare`.
- `/account`'s `"How far your pay goes"` card (`AccountDashboardMoneyCard.vue`) SHALL also expose a secondary `"Jobs for you"` link to `/jobs/<job-slug>/uk/<work-region-slug>` when `profile.country === 'uk'` and a job title or matched role is saved.
- While `usAccountsEnabled` is `false`, `SavedSalaryBar` MUST NOT render on US salary pages (`/salary/*/usa/**`).

**US accounts (10a & 10b):** `buildConsumerSalaryRoute` MUST use `profile.country` (`'uk'` or `'usa'`) without ever adding `?compare`. On `/salary/[title]/uk/[[location]]`, post-hydration saved-profile hydration works for UK-living consumers (and cross-country US-living consumers via currency conversion when `usAccountsEnabled` is `true`). On `/salary/[title]/usa/[[location]]`, post-hydration saved-profile hydration works when `usAccountsEnabled` is `true` and stays `'off'` when `usAccountsEnabled` is `false`.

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

#### Scenario: US account links to US salary check without ?compare

- **WHEN** a US consumer (`country: 'usa'`, `socCode: '15-1252'`, `location: 'California'`) views `/account`
- **THEN** `"Check your pay"` targets `/salary/software-engineer/usa/california` with `gov_id=15-1252` and zero `compare` query parameter

#### Scenario: Signed-in US resident opens a US salary page and sees SavedSalaryBar and own figures after hydration

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and Maya (California, `$142,000`, `single`, `5%` 401(k)) opens `/salary/software-developer/usa/california` without `?compare`
- **THEN** SSR HTML has zero personal data, and after hydration `SavedSalaryBar` displays `"Using your saved salary: $142,000"`, Living costs shows Maya's take-home (`$7,731`), rent share (`28%`), and home value ratio (`5.6×`), and `window.location.search` contains no `?compare`

#### Scenario: Cross-country visitor on a US salary page follows 10a currency rules

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and Sam (lives in North West UK, works in California, paid `$95,000`, confirmed `£74,800`) opens `/salary/software-developer/usa/california`
- **THEN** after hydration `SavedSalaryBar` uses `$95,000` (Sam's `payCurrency` matches USD) without applying UK student loan/pension or North West rent/home-value figures to California
- **AND WHEN** a UK-living user paid `£58,000` (`payCurrency: 'GBP'`) opens `/salary/software-developer/usa/california`
- **THEN** after hydration `SavedSalaryBar` converts `£58,000` to USD at today's European Central Bank rate and names the rate and date on the bar
