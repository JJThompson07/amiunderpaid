<!-- cspell:ignore mockups testid testids amiunderpaid optgroup workRegionGss homeRegionGss payCurrency paidSalary homeSocCode homeMatchedRole salaryConversion usdPerGbp -->

# consumer-profile Specification (Delta)

## MODIFIED Requirements

### Requirement: Consumer profile fields with SOC, UK/US places, dual job groups, and currency confirmation

A signed-in consumer SHALL be able to store and update their profile in `consumer_accounts/{uid}` with:

- **`country` (`'uk' | 'usa'`):** derived strictly by the server from `"Where you work"` (`'usa'` for a US state/DC, `'uk'` for a UK region or when unset), never accepted directly from the client.
- **Places (`location`/`locationGss`, `homeLocation`/`homeLocationGss`, `liveWhereYouWork`):** restricted to the `12` UK regions (`UK_REGIONS`) and, ONLY when `usAccountsEnabled` is `true`, the `50` US states plus District of Columbia (`US_STATES`, codes `US-AL`..`US-WY` and `US-DC`; excluding Puerto Rico, Guam, and US Virgin Islands). While `usAccountsEnabled` is `false`, any US place MUST be rejected with HTTP `400`.
- **Job groups (`socCode`/`matchedRole`, optional `homeSocCode`/`homeMatchedRole`):** `socCode` and `matchedRole` MUST be validated against `uk_job_groups` (`^\d{4}$`) when working in `'uk'` or `usa_job_groups` (`^\d{2}-\d{4}$`) when working in `'usa'`. When `"Where you work"` and `"Where you live"` are in different countries (`homeCountry !== workCountry`), `homeSocCode` and `homeMatchedRole` MUST be validated against the home country's job groups (`usa_job_groups` or `uk_job_groups`); when they share a country or `liveWhereYouWork` is `true` or `homeLocationGss` is `null`, `homeSocCode` and `homeMatchedRole` MUST be cleared to `null`. Client-supplied `matchedRole` or `homeMatchedRole` MUST be rejected (`400`).
- **Pay currency, home currency, and user-confirmed gross (`payCurrency`, `paidSalary`, `salary`, `salaryConversion`):** `payCurrency` (`'GBP' | 'USD'`, defaulting to the work place's currency, changeable by the user, restricted to `'GBP'` when `usAccountsEnabled` is `false`) and `paidSalary` (positive finite whole amount up to `10,000,000`) store the amount and currency as paid. `salary` stores the annual gross in the **home currency** (currency of `"Where you live"`, or `"Where you work"` when unset/`liveWhereYouWork: true`). Whenever `payCurrency !== homeCurrency`, saving MUST convert `paidSalary` at today's European Central Bank ECB-derived rate as a starting value only, store `salaryConversion: { usdPerGbp, rateDate, calculatedAmount }`, and keep the user's confirmed or corrected `salary`; the server MUST reject (`400`, `reason: 'salary-confirmation-required'`) any cross-currency change to `paidSalary`, `payCurrency`, `homeRegionGss`, or `liveWhereYouWork` that omits an explicit user-confirmed `salary`. Any salary figure from a conversion, search pre-fill, or future job advert is strictly a starting value and SHALL NEVER be saved as the user's salary without user confirmation.
- **Legacy UK profiles:** existing documents without `payCurrency`, `paidSalary`, `homeSocCode`, `homeMatchedRole`, or `salaryConversion` MUST read cleanly (`country: 'uk'`, `payCurrency: 'GBP'`, `paidSalary: salary`, `homeSocCode: null`, `homeMatchedRole: null`, `salaryConversion: null`) without modifying Firestore.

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

- **WHEN** `usAccountsEnabled` is `false` and a client submits `workRegionGss: 'US-CA'`, `homeRegionGss: 'US-NY'`, `payCurrency: 'USD'`, or `country: 'usa'`
- **THEN** `PATCH /api/account` responds with HTTP `400` and `consumer_accounts/{uid}` is unchanged

#### Scenario: US territories are always rejected

- **WHEN** a client submits Puerto Rico, Guam, or US Virgin Islands in `workRegionGss`, `homeRegionGss`, or `location`
- **THEN** `PATCH /api/account` responds with HTTP `400`

### Requirement: Profile onboarding on /account and full editing on /account/settings

Incomplete profiles on `/account` and `#profile` on `/account/settings` MUST render grouped `"Where you work"` and `"Where you live"` selects (United Kingdom regions, plus United States 50 states + DC when `usAccountsEnabled` is `true`), `"Paid in"` currency selection (defaulting to the work place's currency with an explanatory note and changeable by the user), dual `"Matched roles"` (`US SOC` and `UK SOC`, each with its own inline `"Change"` picker) when work and home are in different countries, and the European Central Bank conversion confirmation box (`"Your gross pay in {currency}"`, showing today's rate and date) whenever `payCurrency !== homeCurrency`. All monetary amounts MUST be formatted according to their own currency (`formatCurrency`) rather than active page locale.

#### Scenario: Cross-country profile form shows two matched roles and conversion box

- **WHEN** a user selects California (`US-CA`) as `"Where you work"`, unticks `"I live where I work"`, selects North West (`E12000002`) as `"Where you live"`, enters `"Software engineer"` and `$95,000` paid in `USD`
- **THEN** the form displays both `"US SOC 15-1252"` and `"UK SOC 2134"` each with its own `"Change"` button, displays the European Central Bank conversion rate and date (`$1 = £...`), and allows editing `"Your gross pay in pounds"` before saving

### Requirement: Post-hydration "Now what?" CTA on cached UK and US salary result pages

On `/salary/**` result pages, SSR HTML MUST remain host-blind and auth-blind. When `consumerAccountsEnabled` is `true` and (`country === 'UK'` OR (`country === 'USA'` and `usAccountsEnabled` is `true`)), the page MUST render `<AccountNowWhatCta>` strictly inside `<ClientOnly>` after hydration, carrying the searched title, non-generic `socCode`/`matchedRole`, resolved region/state code (`workRegionGss`), and `salary` in client state (never saved without user confirmation, never in URLs or analytics). When `usAccountsEnabled` is `false`, `/salary/*/usa/**` MUST NOT render `"Now what?"`.

#### Scenario: US salary result page renders "Now what?" CTA when usAccountsEnabled is true and hides it when off

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and a visitor opens `/salary/software-engineer/usa/california?compare=142000`
- **THEN** SSR HTML has zero CTA, and after hydration `"Now what?"` renders linking to `/account/signup` and pre-filling California (`US-CA`), `15-1252`, and `$142,000` in client state
- **AND WHEN** `usAccountsEnabled` is `false`
- **THEN** no `"Now what?"` CTA renders on `/salary/software-engineer/usa/california`

### Requirement: UK and US consumer header links inside ClientOnly

When `consumerAccountsEnabled` is `true`, `AccountHeaderLinks` MUST render inside `<ClientOnly>` on `en-GB` pages, and on `en-US` pages ONLY when `usAccountsEnabled` is `true`; when `usAccountsEnabled` is `false`, `en-US` pages MUST hide consumer header links.

#### Scenario: Header links appear on US site only when usAccountsEnabled is true

- **WHEN** `locale` is `en-US` and `consumerAccountsEnabled` is `true`
- **THEN** consumer header links render when `usAccountsEnabled` is `true` and remain hidden when `usAccountsEnabled` is `false`

### Requirement: Automatic post-hydration saved-profile comparisons on UK `/salary/...` pages and clean account links

`buildConsumerSalaryRoute` MUST use `profile.country` (`'uk'` or `'usa'`) without ever adding `?compare`. On `/salary/[title]/uk/[[location]]`, post-hydration saved-profile hydration MUST continue working for UK-living consumers (`homeCountry === 'uk'`, including cross-border users working in the US and paid in `$` using their confirmed `£` gross and UK home region) and MUST remain `'off'` for US-living consumers (`homeCountry === 'usa'`).

#### Scenario: US account links to US salary check without ?compare

- **WHEN** a US consumer (`country: 'usa'`, `socCode: '15-1252'`, `location: 'California'`) views `/account`
- **THEN** `"Check your pay"` targets `/salary/software-engineer/usa/california` with `gov_id=15-1252` and zero `compare` query parameter
