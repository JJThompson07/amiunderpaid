# jooble-api-fallback Specification

## Purpose

USA live job-market data from the Jooble API, the only USA live provider: fetching vacancies, parsing Jooble's free-text salaries, and staying within its daily request limit. When Jooble fails, the benchmark engine falls back to official BLS data.

## Requirements

### Requirement: Jooble API Job Data Fetching

The system SHALL fetch active job vacancies from the Jooble API using the extracted anchor phrase (see `search-relevance-and-specificity`) as the `keywords` query, not the full raw search title, and the provided location. Outbound HTTP requests to the Jooble API SHALL enforce an explicit timeout of 6,000 milliseconds (6 seconds) to prevent serverless function hangs, so a slow Jooble fails fast and the request falls back to official data.

#### Scenario: Successful job data retrieval

- **WHEN** the system requests jobs with a valid title and location in the USA region
- **THEN** it SHALL return a list of job objects matching the internal MarketJob interface.

#### Scenario: Querying with the anchor phrase rather than the full title

- **WHEN** the search title is `"Group Head of Finance"` (anchor extraction yields `"Head of Finance"`)
- **THEN** the system SHALL query Jooble with `keywords: "Head of Finance"`, not `"Group Head of Finance"`.

#### Scenario: Upstream request timeout triggers fallback

- **WHEN** the Jooble API does not respond within 6,000 milliseconds
- **THEN** the request SHALL abort with a timeout error, the endpoint SHALL return 503 `'Market data temporarily unavailable.'`, and the benchmark engine SHALL score from BLS baselines (`live: null`).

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

### Requirement: Server-Side Statistical Calculation for Jooble

The system SHALL calculate necessary statistics (mean, percentiles, histograms) dynamically from the fetched Jooble jobs, as Jooble does not provide pre-calculated histograms natively. When the histogram is requested independently of the job-listing search (e.g. via `server/api/market-data/salary.ts`), the system SHALL derive it from the same job-search response already fetched and cached for the equivalent job-listing request (`server/api/market-data/jobs.ts`) rather than issuing a second, independent Jooble API call for the same search. A live Jooble call SHALL only be made when no fresh cached job-search response exists for the equivalent request.

#### Scenario: Calculating histogram and mean for USA fallback

- **WHEN** job data is successfully fetched from Jooble
- **THEN** the system SHALL calculate the mean salary and generate histogram buckets to match the application's required `HistogramData` format.

#### Scenario: Histogram reused from an existing job-search cache entry

- **WHEN** a histogram is requested for a title/location combination that has a fresh, cached job-search response from an equivalent job-listing request served via Jooble
- **THEN** the system SHALL derive the histogram from that cached response's job data without making a second live Jooble API call.

#### Scenario: Histogram falls back to a live fetch on a cache miss

- **WHEN** a histogram is requested and no fresh cached job-search response exists for the equivalent request
- **THEN** the system SHALL fetch fresh data from Jooble using `extractSearchAnchorPhrase`, consistent with the equivalent job-listing request.

### Requirement: Jooble API Category Filtering via Keyword Enhancement

The Jooble fallback utility (`server/utils/jooble.ts` and `server/utils/fallback.ts`) SHALL accept an optional category parameter and incorporate the category context into the `keywords` field sent in the JSON POST body to Jooble for every USA live request (Jooble is the only USA live provider).

#### Scenario: Executing Jooble fallback with category

- **WHEN** a USA request specifies an industry category
- **THEN** the system SHALL forward the category to `fetchJoobleData` and append the category term to `keywords` to refine results within that industry.

### Requirement: Jooble Is the Sole USA Live Provider

USA live market data (`/api/market-data/jobs` and `/api/market-data/salary`) SHALL come from Jooble only. Our Jooble key allows 100 requests per day, so each cold search MUST cost at most one Jooble call per endpoint, and `salary.ts` MUST reuse a fresh `market_jobs_cache` entry instead of calling Jooble again. When Jooble fails (network error, HTTP error including an exhausted daily limit, or timeout), the endpoints SHALL return 503 `'Market data temporarily unavailable.'` and the benchmark engine SHALL score from BLS baselines (`live: null`).

#### Scenario: Jooble returns listings

- **WHEN** a USA search is not cached and Jooble returns listings
- **THEN** the response has `provider: 'jooble'` and is cached for `config.liveCachePrimaryTtlDays` days.

#### Scenario: Jooble returns zero listings

- **WHEN** a USA search is not cached and Jooble answers with zero listings
- **THEN** the endpoint SHALL return 200 with an empty `provider: 'jooble'` response cached for `config.liveCacheFallbackTtlHours` hours, so the jobs page renders `NoData` (`noindex`) rather than an error.

#### Scenario: Jooble fails or the daily limit is spent

- **WHEN** a USA search is not cached and the Jooble call throws
- **THEN** the endpoint SHALL return 503 with an opaque message, write nothing to the cache, and `computeBenchmark` SHALL fall back to BLS baselines.
