# job-provider-ui Specification

## Purpose

Adjusts frontend UI elements, including job listings and section titles, to the live job-board provider (Reed for the UK, Jooble for the USA) that served the request.

## Requirements

### Requirement: Dynamic Job Section Titles

The frontend SHALL determine the data provider from the API response (`reed` or `jooble`) and display the appropriate attribution title and link for the job listings section. In local development environments, a toggle control MUST be provided to manually switch the data provider.

#### Scenario: Displaying Adzuna title

- **WHEN** any results page renders a job listings section
- **THEN** the section title SHALL NOT be "Jobs by adzuna" and SHALL NOT link to Adzuna, because no response can carry `provider: 'adzuna'` (legacy cached documents with that provider are treated as cache misses).

#### Scenario: Displaying Reed title

- **WHEN** the jobs data indicates it was sourced from Reed
- **THEN** the section title SHALL be "Jobs By Reed" and link to `https://www.reed.co.uk`.

#### Scenario: Displaying Jooble title

- **WHEN** the jobs data indicates it was sourced from Jooble
- **THEN** the section title SHALL be "Jobs By Jooble" and link to `https://jooble.org`.

#### Scenario: Displaying Developer Toggle

- **WHEN** the application is running in development mode (`import.meta.dev` is true)
- **THEN** the search results UI SHALL display a toggle button allowing the developer to switch the provider override between `'Auto'` and `'Reed'` in the UK, or `'Auto'` and `'Jooble'` in the USA
- **AND** selecting an option SHALL trigger a re-fetch of the data using the newly selected provider mode.

### Requirement: Reed Job Listing Rendering

The frontend SHALL render the shared `<AmICardRole>` component for Reed and Jooble job listings on both `/jobs` and `/salary/...` (displaying up to 10 highest-salary jobs on salary results pages). When a signed-in UK comparison (`AdvertComparison`) is present on a priced advert, `<AmICardRole>` MUST display the exact four-figure comparison layout from Screen 4 in the same order on both `/jobs` and `/salary/...`—monthly take-home difference in the top green/red/neutral band beside the advertised pay range (or single figure), `Pay` a year, `After rent` a month with `"No move: same rent"` or `"If you moved to <region>"` (or `–` with reason), and `Against typical pay` with typical regional pay beneath (or `–` with reason)—with zero extra charts, tags, or badges. Adverts without a salary and visitors without a signed-in comparison MUST keep the existing `<AmICardRole>` card layout unchanged. Salary pages MUST NOT render the `/jobs` summary bar, filters, or 9b sort selector.

#### Scenario: Rendering Reed jobs

- **WHEN** the provider is Reed and job listings are available for a signed-out visitor
- **THEN** the system SHALL display up to 10 jobs with the highest salaries on the salary page using the existing `<AmICardRole>` card layout, formatted correctly and linking directly to the Reed job URL.

#### Scenario: Uniform four-figure card for signed-in UK consumer across `/jobs` and `/salary/...`

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK user with an effective salary views priced Reed adverts on `/jobs` or `/salary/...`
- **THEN** `<AmICardRole>` renders the take-home monthly band (green when positive, red when negative, neutral at `£0`) beside the salary range, followed in order by `Pay`, `After rent`, and `Against typical pay`
- **AND** no extra charts, tags, or badges are added
- **AND** the salary page omits the `"Compared with you"` summary, filter pills, and 9b sort dropdown.

#### Scenario: Priced advert with single salary vs advert with no salary

- **WHEN** one Reed advert specifies only a single salary `£52,000` and another specifies no salary (`null`)
- **THEN** the single-salary card displays `£52k` beside the take-home difference and renders all four comparison rows cleanly
- **AND** the salary-less card displays zero comparison rows.

### Requirement: View more roles link beneath the job listings carousel

The job listings section on the salary and benchmark results pages SHALL display a "View more roles" link positioned beneath the job listings carousel, right-aligned, whenever the carousel has at least one listing. The link SHALL navigate to the `/jobs` search results route for the same title, country, and (when present) location as the results page currently being viewed.

#### Scenario: Results page has job listings

- **WHEN** a user views the salary or benchmark results page for a title/country (optionally with a location) and the job listings carousel renders at least one listing
- **THEN** a "View more roles" link is shown beneath the carousel, right-aligned, that navigates to `/jobs/[title]/[country]` or `/jobs/[title]/[country]/[location]` for that same title, country, and location

#### Scenario: Results page has no job listings

- **WHEN** a user views the salary or benchmark results page and the job listings carousel has no listings to display
- **THEN** the "View more roles" link is not rendered

### Requirement: Data Sources Page Update

The "Data sources" page SHALL describe the active live job-board intelligence providers (Reed for the UK; Jooble for the USA) alongside official government statistics (ONS and BLS), with no reference to Adzuna.

#### Scenario: Updating data source tiles

- **WHEN** a user visits the "Data sources" page
- **THEN** the live market intelligence tile SHALL reference Reed in `en-GB` and Jooble in `en-US`
- **AND** the page SHALL contain no mention of Adzuna.
