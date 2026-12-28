<!-- cspell:ignore mockups testid testids amiunderpaid jooble ashe -->

## MODIFIED Requirements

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

### Requirement: Advert date extraction (`posted_at`) and legacy cache compatibility

`JobListing` SHALL include optional `posted_at?: string` (populated from Reed `date` formatted `DD/MM/YYYY` converted to ISO `YYYY-MM-DD`, and Jooble `updated` normalised to ISO) and optional `salary_period?: SalaryPeriod` (`'year' | 'month' | 'week' | 'hour'`, populated by Jooble parsing). Pre-existing `market_jobs_cache` documents in Firestore that omit `posted_at` or `salary_period` MUST remain servable without triggering cache invalidation or extra Reed/Jooble API calls; legacy entries lacking `salary_period` SHALL detect the period from `raw_salary` (and annualise un-multiplied legacy weekly salaries × `52` during comparisons).

#### Scenario: Legacy cached listings sort cleanly under Newest without extra provider calls

- **WHEN** `market_jobs_cache` serves legacy listings lacking `posted_at` and `salary_period` alongside dated listings
- **THEN** no extra call is made to Reed or Jooble
- **AND** selecting `Newest` orders dated priced listings descending by `posted_at`, places undated priced listings next in relative relevance order, and places salary-less listings last
- **AND** legacy hourly and weekly adverts with `raw_salary` still compare accurately from full-time yearly pay.

### Requirement: Signed-in UK `/jobs` advert comparisons, summary bar, and filter pills

When `consumerAccountsEnabled` is `true` and (`country === 'uk'` OR (`country === 'usa'` and `usAccountsEnabled` is `true`)), and the visitor is signed in with a saved salary, `/jobs/[title]/[country]/[[location]]` SHALL compute per-advert comparisons strictly post-hydration via `POST /api/account/job-comparisons` (using `requireSiteRequest`, `requireConsumer`, `limitConsumerByIp`, `Cache-Control: private, no-store`, zero Reed/Jooble API calls, zero stored listings or comparisons, and `country` `'UK' | 'USA'`), returning:

- `"Compared with you"` summary above `Exact matches` and `Similar jobs` counting both tiers combined: count of adverts paying more than the user, biggest pay rise, and most money left after rent, all formatted in the user's home currency (`GBP` or `USD`);
- filter pills (`All` default, `Pays more`, `No move` matching adverts in the user's work or living place in the same country or Remote, and `Worth a move` matching move places with positive `afterRentDiffMonthly`) applied to both tiers;
- `Against typical pay` resolved against the **searched** job's SOC (via `resolveRole` on the server with `country: 'UK' | 'USA'`, accepting both `^\d{4}$` and `^\d{2}-\d{4}$` codes, never the user's saved job) in the advert's UK region or US state (or the user's work place in that country for Remote adverts, falling back to national pay when working in the other country);
- for UK regions: Scottish tax bands applied whenever the user would live in Scotland (current living region for no-move/remote adverts; advert region for move adverts), and Northern Ireland / missing-ASHE cells using UK-wide typical pay labelled `"Typical in the UK"`;
- for US adverts: `City, ST`, full state names, and `Washington DC` / `Washington, DC` resolved to the 50 states + DC (`US-DC` for DC), excluding US territories (`PR`, `GU`, `VI`, etc.) and `"United States"` as unplaced, using US take-home (state income tax and payroll taxes where they'd live), state ACS rent, and BLS typical pay (`typicalPayForUs`, falling back to US-wide typical pay labelled `"Typical in the US"`);
- for adverts in the other country (`homeCountry !== advertCountry`): every placed advert in the other country counts as a move (`isMove = true`), using that country's take-home (default settings) and that state's or region's rent, converting advert pay, rent, take-home, and typical pay into the user's home currency at today's European Central Bank rate (`getLatestExchangeRate`), and showing the ECB rate and date in `"Compared with you"`; when no ECB rate is available within 7 days, the server responds with opaque HTTP `503` and the page falls back to plain guest cards; when a cross-country advert is unplaced, `Take-home` shows `–` (`unplaced`) while `Pay` still compares;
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
