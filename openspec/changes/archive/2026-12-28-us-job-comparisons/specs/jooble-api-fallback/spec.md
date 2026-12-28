## MODIFIED Requirements

### Requirement: Jooble Salary Parsing

The system SHALL parse the unstructured `salary` string provided by Jooble and normalize it into numeric `minimumSalary` and `maximumSalary` values while preserving the original string as `raw_salary` and setting `salary_period` (`'year' | 'month' | 'week' | 'hour'`) in `processJoobleData`:

- If the string is a range (e.g., "$97k - $206k"), the system SHALL use the top/maximum value.
- If the string indicates a monthly value (e.g., "$5,000 per month"), the system SHALL multiply it by `12` to derive the annual equivalent.
- If the string indicates a weekly value (e.g., "$2,946.43 per week", "$1,200 weekly", "$800/wk"), the system SHALL multiply it by `52` to derive the annual equivalent.
- If the string indicates an hourly value (e.g., "$25 / hour"), the system SHALL multiply it by `2,080` (`1,040` for `part-time` searches) to derive the annual equivalent.
- If the string is a single annual value (e.g., "$200k"), it SHALL be normalized to a standard numeric format.

Public US `/jobs` and `/salary` pages SHALL use the resulting annual figures for guest salary sorting, sanity filtering, means, histograms, percentiles, sample sizes, and live benchmark tiers on fresh Jooble fetches without invalidating existing cached documents.

#### Scenario: Normalizing various Jooble salary strings

- **WHEN** the Jooble API returns jobs with `"$2,946.43 per week"`, `"$5,000 per month"`, `"$25 / hour"`, and `"$200k"`
- **THEN** `parseJoobleSalary` SHALL multiply weekly pay by `52`, monthly pay by `12`, hourly full-time pay by `2,080`, and record `salary_period` (`'week'`, `'month'`, `'hour'`, `'year'`) on the mapped listings
- **AND** public US `/jobs` and `/salary` stats and guest salary sorts reflect the annualised weekly figures on fresh fetches.
