# live-job-search Specification

## Purpose

Enables users to search, browse, and filter live market job openings without requiring a salary input, displaying segregated Exact Matches and Similar Roles with multi-criteria salary sorting and SEO-optimised structured metadata.

## Requirements

### Requirement: Dedicated Job Search Routes and Landing Experience

The system SHALL provide a job search landing route at `/jobs` and dynamic routes at `/jobs/[title]/[country]` and `/jobs/[title]/[country]/[location]` that display live job openings for the role and location. Landing copy MUST reference only the live providers for the active region (Reed for the UK; Jooble for the USA; never Adzuna). On client mount, the results page SHALL strip transient search-form query parameters from the URL while keeping any active sort parameter.

#### Scenario: User visits /jobs landing page

- **WHEN** a user navigates to `/jobs`
- **THEN** the system SHALL render the job search form with title, location, schedule, contract type, and industry selector, with the salary input omitted.

#### Scenario: User executes a job search

- **WHEN** a user enters a job title (e.g., "Software Engineer") and optional region on `/jobs` and submits the search
- **THEN** the system SHALL navigate to `/jobs/software-engineer/[country]/[location]` and fetch live market roles
- **AND** once mounted on the client, the page SHALL replace the URL to strip transient search form query parameters (`q`, `gov_id`, `schedule`, `contract`, `category`, `period`) to leave a clean path.

#### Scenario: User visits or sorts with an active sort parameter

- **WHEN** a user visits a jobs results page with a `sort` query parameter or changes the sort mode
- **THEN** the system SHALL retain the `sort` query parameter in the URL while ensuring all transient search-form parameters are stripped.

#### Scenario: Regional copy on UK job search landing page

- **WHEN** a user visits `/jobs` in the UK (`en-GB`) locale
- **THEN** the landing subheading and value-prop copy SHALL reference Reed
- **AND** MUST NOT reference Adzuna or Jooble.

#### Scenario: Regional copy on US job search landing page

- **WHEN** a user visits `/jobs` in the US (`en-US`) locale
- **THEN** the landing subheading and value-prop copy SHALL reference Jooble
- **AND** MUST NOT reference Adzuna or Reed.

### Requirement: Search Form Job Mode

The shared search form (`BaseSearchForm.vue`) SHALL support a `'jobs'` mode that omits the salary input and salary converter controls, displays an actionable "Find Jobs" submit button, and navigates to the `/jobs/...` route structure.

#### Scenario: BaseSearchForm rendered in jobs mode

- **WHEN** `BaseSearchForm` is mounted with `mode="jobs"`
- **THEN** the salary number input field and salary converter modal trigger SHALL NOT be rendered
- **AND** the submit button SHALL display localized copy for searching jobs (e.g. "Find Jobs")
- **AND** submitting the form SHALL navigate to `/jobs/:titleSlug/:countrySlug/:locationSlug`.

### Requirement: Dual-Tier Job Listing Presentation

The job search results page SHALL partition live job results into two distinct, vertically sequenced sections:

1. **Exact Matches**: Roles matching Tier 1 criteria (exact title match).
2. **Similar Roles**: Related roles matching Tier 2 criteria (anchor phrase / broader keywords), excluding any listing already present in Exact Matches.

#### Scenario: Both exact and similar roles are returned

- **WHEN** the market data API returns both `results` (Tier 1) and `similarResults` (Tier 2)
- **THEN** the page SHALL render an "Exact Matches" section containing the Tier 1 listings
- **AND** render a separate "Similar Roles" section below containing the Tier 2 listings.

#### Scenario: Only similar roles are returned

- **WHEN** Tier 1 exact matches return zero listings but Tier 2 similar roles return listings
- **THEN** the page SHALL display the "Similar Roles" section with a clear notice that exact matches were unavailable.

#### Scenario: No jobs found

- **WHEN** both Tier 1 and Tier 2 return zero listings
- **THEN** the page SHALL display a user-friendly no-data state with suggestions to broaden the search parameters.

### Requirement: Multi-Criteria Salary and Relevance Sorting

The job search page SHALL provide sorting controls that allow users to reorder job listings. When signed out or signed in without a saved salary (`hasSalary === false`), or on US job searches (`/jobs/.../usa/...`) while `usAccountsEnabled` is `false`, the sort options MUST remain unchanged:

- **Most Relevant** (Default order based on search relevance).
- **Highest Salary** (Descending order based on `salary_max || salary_min`).
- **Lowest Salary** (Ascending order based on `salary_min || salary_max`).

When `consumerAccountsEnabled` is `true` and (`country === 'uk'` OR (`country === 'usa'` and `usAccountsEnabled` is `true`)), and the visitor is signed in with a saved salary (and, for cross-currency comparisons, today's European Central Bank exchange rate is available), the sort options MUST replace the guest salary sorts with:

- **Relevance** (First, default).
- **Most money left after rent** (Descending order based on computed `afterRentDiffMonthly`, placing unresolved-place items after resolved priced items).
- **Biggest pay rise** (Descending order based on computed annual `payDiffAnnual`).
- **Newest** (Descending order based on `posted_at`, placing undated legacy cached items after dated items in relative relevance order).

Under every signed-in comparison sort, adverts with no salary (`salaryMax` and `salaryMin` absent or non-positive) MUST sort last, and the selected sort order SHALL apply to both the Exact Matches list and Similar Roles list simultaneously while preserving the separation between the two sections.

#### Scenario: User sorts by Highest Salary

- **WHEN** a signed-out visitor (or signed-in user without a saved salary) selects the "Highest Salary" sort option
- **THEN** listings in the "Exact Matches" section SHALL be reordered with the highest maximum salary first
- **AND** listings in the "Similar Roles" section SHALL independently be reordered with the highest maximum salary first
- **AND** the "Exact Matches" section SHALL remain positioned above the "Similar Roles" section.

#### Scenario: Signed-in UK user with a saved salary sees 9b sort options with salary-less adverts last

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK user opens `/jobs/software-engineer/uk/london` OR `usAccountsEnabled` is also `true` and a signed-in US user opens `/jobs/software-developer/usa/california` and selects `Most money left after rent`, `Biggest pay rise`, or `Newest`
- **THEN** both `Exact matches` and `Similar jobs` reorder independently according to the chosen metric
- **AND** adverts without a salary always appear last in both sections
- **AND** no salary, region/state, or comparison value is written to the URL or analytics payload (only the sort option key when analytics consent is granted).

### Requirement: Structured Metadata and SEO Optimization

The job search results page SHALL emit SEO metadata (`useSeoMeta`) including localized title, description, Open Graph tags, canonical URL, and JSON-LD structured data (`BreadcrumbList` and `ItemList` containing `JobPosting` schema). Meta descriptions MUST reference only the live providers for the targeted region (Reed for UK; Jooble for USA; never Adzuna).

#### Scenario: SEO metadata generation for job search page

- **WHEN** a search page `/jobs/[title]/[country]/[[location]]` is rendered
- **THEN** the page SHALL render structured JSON-LD breadcrumbs and job listing schemas
- **AND** set robots to `index, follow` when job listings exist, and `noindex` when zero listings exist.

#### Scenario: Localized SEO description for UK job search pages

- **WHEN** SEO metadata is generated for UK (`gb`) job search pages (`/jobs` or `/jobs/[title]/uk`)
- **THEN** meta and OG description tags SHALL mention Reed
- **AND** MUST NOT mention Adzuna or Jooble.

#### Scenario: Localized SEO description for US job search pages

- **WHEN** SEO metadata is generated for US (`us`) job search pages (`/jobs` or `/jobs/[title]/usa`)
- **THEN** meta and OG description tags SHALL mention Jooble
- **AND** MUST NOT mention Adzuna or Reed.

### Requirement: Jobs Page Industry Comes From the Search Request

The jobs results page SHALL take its industry only from the industry the user selected in the search form (`?category=` resolved through `getIndustryByTag`), and SHALL NOT derive an industry from SOC codes or from the first listing's category label.

#### Scenario: User searched with an industry selected

- **WHEN** a jobs search is executed with `category=it-jobs`
- **THEN** the page's industry is `IT & Communications` and the category is passed to the live provider as a keyword filter.

#### Scenario: User searched without an industry

- **WHEN** a jobs search is executed with no `category`
- **THEN** the page's industry is `null`, regardless of what category labels the returned listings carry.

### Requirement: Advert date extraction (`posted_at`) and legacy cache compatibility

`JobListing` SHALL include optional `posted_at?: string` (populated from Reed `date` formatted `DD/MM/YYYY` converted to ISO `YYYY-MM-DD`, and Jooble `updated` normalised to ISO) and optional `salary_period?: SalaryPeriod` (`'year' | 'month' | 'week' | 'hour'`, populated by Jooble parsing). Pre-existing `market_jobs_cache` documents in Firestore that omit `posted_at` or `salary_period` MUST remain servable without triggering cache invalidation or extra Reed/Jooble API calls; entries lacking `salary_period` SHALL be compared as stored, with no hourly note.

#### Scenario: Legacy cached listings sort cleanly under Newest without extra provider calls

- **WHEN** `market_jobs_cache` serves legacy listings lacking `posted_at` and `salary_period` alongside dated listings
- **THEN** no extra call is made to Reed or Jooble
- **AND** selecting `Newest` orders dated priced listings descending by `posted_at`, places undated priced listings next in relative relevance order, and places salary-less listings last
- **AND** listings lacking `salary_period` compare as stored, with no hourly note.

### Requirement: Signed-in UK `/jobs` advert comparisons, summary bar, and filter pills

When `consumerAccountsEnabled` is `true` and (`country === 'uk'` OR (`country === 'usa'` and `usAccountsEnabled` is `true`)), and the visitor is signed in with a saved salary, `/jobs/[title]/[country]/[[location]]` SHALL compute per-advert comparisons strictly post-hydration via `POST /api/account/job-comparisons` (using `requireSiteRequest`, `requireConsumer`, `limitConsumerByIp`, `Cache-Control: private, no-store`, zero Reed/Jooble API calls, zero stored listings or comparisons, and `country` `'UK' | 'USA'`), returning:

- `"Compared with you"` summary above `Exact matches` and `Similar jobs` counting both tiers combined: count of adverts paying more than the user, biggest pay rise, and most money left after rent, all formatted in the user's home currency (`GBP` or `USD`);
- filter pills (`All` default, `Pays more`, `No move` matching adverts in the user's work or living place in the same country or Remote, and `Worth a move` matching move places with positive `afterRentDiffMonthly`) applied to both tiers;
- `Against typical pay` resolved against the **searched** job's SOC (via `resolveRole` on the server with `country: 'UK' | 'USA'`, accepting both `^\d{4}$` and `^\d{2}-\d{4}$` codes, never the user's saved job) in the advert's UK region or US state (or the user's work place in that country for Remote adverts, falling back to national pay when working in the other country);
- for UK regions: Scottish tax bands applied whenever the user would live in Scotland (current living region for no-move/remote adverts; advert region for move adverts), and Northern Ireland / missing-ASHE cells using UK-wide typical pay labelled `"Typical in the UK"`;
- for US adverts: `City, ST`, full state names, and `Washington DC` / `Washington, DC` resolved to the 50 states + DC (`US-DC` for DC), excluding US territories (`PR`, `GU`, `VI`, etc.) and `"United States"` as unplaced, using US take-home (state income tax and payroll taxes where they'd live), state ACS rent, and BLS typical pay (`typicalPayForUs`, falling back to US-wide typical pay labelled `"Typical in the US"`);
- for adverts in the other country (`homeCountry !== advertCountry`): every placed advert in the other country counts as a move (`isMove = true`), using that country's take-home with the user's saved settings for that country (`takeHomeSettingsFor`, the home retirement percentage filling an empty one) and that state's or region's rent, converting advert pay, rent, take-home, and typical pay into the user's home currency at today's European Central Bank rate (`getLatestExchangeRate`), and showing the ECB rate and date in `"Compared with you"`; when no ECB rate is available within 7 days, the server responds with opaque HTTP `503` and the page falls back to plain guest cards; when a cross-country advert is unplaced, `Take-home` shows `–` (`unplaced`) while `Pay` still compares;
- for hourly adverts: comparisons compute from full-time yearly pay (`2,080` hours, normalizing part-time hourly adverts `× 2`) and the card shows `[JOSH_WORDING: From {rate} an hour, full-time]` in the advert's currency;
- `"–"` with an explicit `[JOSH_WORDING]` reason (`unplaced`, `no_rent`, `no_match`, `no_figure`) when a figure cannot be resolved;
- an advert whose place resolves is classed by that place even when it also says remote or hybrid; only an advert with no resolvable place and a remote keyword is classed as remote;
- adverts with no salary after all priced adverts under every signed-in sort, including `Relevance` and `Newest`.

Signed-out visitors, signed-in users without a saved salary, and US `/jobs/.../usa/...` routes while `usAccountsEnabled` is `false` MUST render identically to today with no `"Compared with you"` summary or filter pills.

#### Scenario: Signed-in UK user sees summary, filters, remote no-move, and move-to-Scotland tax calculation

- **WHEN** a signed-in UK user working in Manchester (`rUK`) with saved salary `£48,000` searches `/jobs/software-engineer/uk` with results in Exact matches and Similar jobs covering Manchester, Edinburgh (`Scotland`), a Remote advert, and a Northern Ireland advert
- **THEN** `"Compared with you"` summarises pays-more count, biggest pay rise, and most money left after rent across both tiers combined
- **AND** the Edinburgh move advert uses Scottish income tax bands, Manchester and Remote render `"No move: same rent"` (with Remote typical pay using Manchester), and Northern Ireland computes `After rent` and compares `Against typical pay` with the UK-wide figure, labelled "Typical in the UK".

#### Scenario: Signed-in US user sees US place resolution, state tax, hourly full-time note, and summary on /jobs/.../usa

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and Maya (California, `$142,000`, `single`, `5%` 401(k)) views `/jobs/software-developer/usa/california` with adverts in `Los Angeles, CA`, `Austin, TX` (hourly `$60 / hour`), `Washington DC`, `Remote`, `United States`, and `San Juan, PR`
- **THEN** `Los Angeles, CA` and `Remote` count as `No move: same rent`, `Austin, TX` counts as a move to Texas using Texas take-home (`$60 * 2080 = $124,800`), Texas rent, and displays `"From $60 an hour, full-time"`, `Washington DC` resolves to District of Columbia, `United States` and `San Juan, PR` show `–` (`unplaced`) for `After rent` and `Against typical pay`, and `"Compared with you"` summarises both tiers in `$`.

#### Scenario: UK resident viewing US adverts sees cross-country moves in pounds with ECB rate, or falls back on missing rate

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and a UK resident (`£58,000`, South East) views `/jobs/software-developer/usa`
- **THEN** placed US adverts count as moves with US take-home and state rent, every figure displays in `£` converted at today's ECB rate, `"Compared with you"` cites the European Central Bank rate and date, and an unplaced `"United States"` advert displays `–` for `Take-home`, `After rent`, and `Against typical pay` while comparing `Pay` in `£`
- **AND WHEN** today's ECB rate is unavailable (503)
- **THEN** `/jobs` leaves the advert cards in their normal plain state with no mixed currencies.

#### Scenario: US routes and disabled accounts stay unchanged

- **WHEN** `usAccountsEnabled` is `false` and a signed-in user visits `/jobs/software-engineer/usa` OR `consumerAccountsEnabled` is `false`
- **THEN** `/jobs` renders no `"Compared with you"` summary, no filter pills, and no advert comparison call (`POST /api/account/job-comparisons` returns `{ supported: false }` for US searches if called directly).
