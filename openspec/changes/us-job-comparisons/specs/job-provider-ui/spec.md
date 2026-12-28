<!-- cspell:ignore mockups testid testids amiunderpaid jooble ashe -->

## MODIFIED Requirements

### Requirement: Reed Job Listing Rendering

The frontend SHALL render the shared `<AmICardRole>` component for Reed and Jooble job listings on both `/jobs` and `/salary/...` (displaying up to 10 highest-salary jobs on salary results pages). When a signed-in comparison (`AdvertComparison`) is present on a priced advert (UK adverts when `consumerAccountsEnabled` is `true`; US adverts and cross-country adverts when `usAccountsEnabled` is also `true`), `<AmICardRole>` MUST display the exact four-figure comparison layout from Screen 4 in the same order on both `/jobs` and `/salary/...`—monthly take-home difference in the top green/red/neutral band (or `–` when a cross-country advert is unplaced) beside the advertised pay range (or single figure), `Pay` a year (with `[JOSH_WORDING: From {rate} an hour, full-time]` in the advert's currency when hourly), `After rent` a month with `"No move: same rent"` or `"If you moved to <area>"` (or `–` with reason), and `Against typical pay` with typical regional/state/national pay beneath (`"Typical in the UK"` or `"Typical in the US"` when national, or `–` with reason)—formatted in the user's home currency (`GBP` or `USD`), with zero extra charts, tags, or badges. When comparisons on a `/salary/...` page converted advert figures at today's European Central Bank rate, the salary-page job section MUST display the ECB attribution line (rate and date) inside `<ClientOnly>`. Adverts without a salary and visitors without a signed-in comparison MUST keep the existing `<AmICardRole>` card layout unchanged. Salary pages MUST NOT render the `/jobs` summary bar, filters, or 9b sort selector.

#### Scenario: Rendering Reed jobs

- **WHEN** the provider is Reed or Jooble and job listings are available for a signed-out visitor
- **THEN** the system SHALL display up to 10 jobs with the highest salaries on the salary page using the existing `<AmICardRole>` card layout, formatted correctly and linking directly to the listing URL.

#### Scenario: Uniform four-figure card for signed-in UK consumer across `/jobs` and `/salary/...`

- **WHEN** `consumerAccountsEnabled` (and `usAccountsEnabled` for US adverts or US residents) is `true` and a signed-in user with an effective salary views priced Reed or Jooble adverts on `/jobs` or `/salary/...`
- **THEN** `<AmICardRole>` renders the take-home monthly band (green when positive, red when negative, neutral at zero, or `–` when cross-country unplaced) beside the advertised salary range, followed in order by `Pay` (including the hourly full-time note when hourly), `After rent`, and `Against typical pay` in the user's home currency
- **AND** on `/salary/...` when converted across currencies, the job section shows the ECB rate and date inside `<ClientOnly>` while omitting the `/jobs` summary, filter pills, and sort dropdown.

#### Scenario: Priced advert with single salary vs advert with no salary

- **WHEN** one advert specifies only a single salary and another specifies no salary (`null`)
- **THEN** the single-salary card displays the figure beside the take-home difference and renders all four comparison rows cleanly
- **AND** the salary-less card displays zero comparison rows.
