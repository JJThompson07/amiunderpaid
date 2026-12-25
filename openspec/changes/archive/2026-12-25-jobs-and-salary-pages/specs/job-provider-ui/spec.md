<!-- cspell:ignore mockups testid testids amiunderpaid jooble ashe -->

## MODIFIED Requirements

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
