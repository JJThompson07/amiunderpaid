# reed-api-fallback Specification

## Purpose

UK live job-market data from the Reed.co.uk Jobseeker API, the only UK live provider: fetching vacancies, computing salary statistics from them, and routing UK and USA market-data requests to their providers. When the live provider fails, the benchmark engine falls back to official ONS or BLS data, never to another job board.

## Requirements

### Requirement: Reed API Job Data Fetching

The system SHALL fetch active job vacancies from the Reed.co.uk API using the provided job title and location, as the sole live provider for UK traffic. Outbound HTTP requests to the Reed API SHALL enforce an explicit timeout of 6,000 milliseconds (6 seconds) to prevent serverless function hangs, so a degraded Reed fails fast and the request falls back to official data. The initial (Tier 1) query SHALL quote the full search title OR'd with the extracted anchor phrase (see `search-relevance-and-specificity`) — e.g. `"${title}" OR "${anchorPhrase}"` — for exact-phrase matching, or just the quoted full title alone when anchor extraction is a no-op. A Tier 2 unquoted full-title search SHALL run alongside Tier 1 on every search (two calls per search), and the two result sets SHALL be merged through the same domain-token relevance filter and IQR salary outlier trimming.

#### Scenario: Successful job data retrieval

- **WHEN** the system requests jobs with a valid title and location for the UK region
- **THEN** it SHALL return a list of job objects containing `minimumSalary` and `maximumSalary`.

#### Scenario: Tier 1 combines the full title and anchor phrase via OR

- **WHEN** the search title is `"Group Head of Finance"` (anchor extraction yields `"Head of Finance"`, distinct from the full title)
- **THEN** the system SHALL query Reed with `keywords: '"Group Head of Finance" OR "Head of Finance"'`.

#### Scenario: Both tiers run on every search

- **WHEN** an uncached UK search runs
- **THEN** the system SHALL make the Tier 1 quoted call and the Tier 2 unquoted call, and merge their results through the same domain-token relevance filter and IQR salary outlier trimming.

#### Scenario: Upstream request timeout triggers fallback

- **WHEN** the Reed API does not respond within 6,000 milliseconds
- **THEN** the request SHALL abort with a timeout error, the endpoint SHALL return 503 (opaque message, §9.3), and the benchmark engine SHALL score from official ONS baselines (`live: null`).

### Requirement: Server-Side Statistical Calculation

Since the Reed API does not provide pre-calculated histograms, the system SHALL calculate the necessary statistics (mean, the p10/p25/p50/p75/p90 percentiles and the sample size, all from the same sanitised and outlier-trimmed salaries) and generate a histogram structure from the aggregated minimum and maximum salaries of the fetched jobs. Percentiles SHALL be null when fewer than 5 salaries remain after trimming. When the histogram is requested independently of the job-listing search (e.g. via `server/api/market-data/salary.ts`), the system SHALL derive it from the same job-search response already fetched and cached for the equivalent job-listing request (`server/api/market-data/jobs.ts`) rather than issuing a second, independent Reed API call for the same search. A live Reed call SHALL only be made when no fresh cached job-search response exists for the equivalent request, and concurrent requests for the same search on one server instance SHALL share a single in-flight Reed search.

#### Scenario: Calculating histogram and mean

- **WHEN** job data is successfully fetched from Reed
- **THEN** the system SHALL calculate the mean salary and generate histogram buckets to match the application's required `HistogramData` format.

#### Scenario: Calculating percentiles

- **WHEN** a Reed search yields 40 salaries after sanitising and trimming
- **THEN** the response SHALL include p10, p25, p50, p75 and p90 computed from those 40 salaries and `sampleSize: 40`

#### Scenario: Too few salaries for percentiles

- **WHEN** a Reed search yields 3 salaries after trimming
- **THEN** percentiles SHALL be null and `sampleSize` SHALL be 3

#### Scenario: Histogram reused from an existing job-search cache entry

- **WHEN** a histogram is requested for a title/location/filter combination that has a fresh, cached job-search response from an equivalent job-listing request
- **THEN** the system SHALL derive the histogram from that cached response's job data without making a second live Reed API call.

#### Scenario: Concurrent cold requests for the same search

- **WHEN** the listings request and the histogram request for the same uncached search arrive concurrently on one instance
- **THEN** exactly one Reed search (two tier calls) SHALL be made and both requests SHALL be answered from its result

#### Scenario: Histogram falls back to a live fetch on a cache miss

- **WHEN** a histogram is requested and no fresh cached job-search response exists for the equivalent request
- **THEN** the system SHALL fetch fresh data from Reed using the same job/contract type filters the equivalent job-listing request would use, not empty or default filters.

### Requirement: Reed API Category Filtering via Keyword Enhancement

The Reed utility (`server/utils/reed.ts`) SHALL accept an optional category parameter, turn the category tag into a plain-language keyword, and fold it into the `keywords` query sent to the Reed.co.uk API.

#### Scenario: Executing Reed fallback with category

- **WHEN** a UK market-data request specifies an industry category (e.g. `it-jobs`)
- **THEN** the system SHALL forward the category to `fetchReedData` and append the category term to `keywords` to refine results within that industry.

### Requirement: Geographic API Routing

The `market-data` API Gateway SHALL route job and salary requests dynamically based on the target region:

- UK Traffic: Routes exclusively to the Reed API. When Reed returns zero results or fails, the system MUST NOT query another job board and SHALL fall back to official ONS data.
- USA Traffic: Routes exclusively to the Jooble API, falling back to official BLS data when Jooble fails. When Jooble answers with zero results, the system SHALL return an empty result, not an error.

#### Scenario: UK Geographic Routing

- **WHEN** a user requests market data for the UK (`country: gb`)
- **THEN** the system SHALL fetch from Reed and return the results with `provider: 'reed'`.

#### Scenario: UK Geographic Routing when Reed returns zero results or fails

- **WHEN** a user requests market data for the UK (`country: gb`) and Reed returns 0 results or encounters an upstream error
- **THEN** the system MUST NOT call Adzuna or any other secondary job board
- **AND** a zero-result response SHALL be returned as an empty `provider: 'reed'` result cached for `config.liveCacheFallbackTtlHours` hours, while an upstream error SHALL return 503 (opaque message, §9.3)
- **AND** the benchmark engine SHALL compute the result from official ONS baselines alone (`live: null`).

#### Scenario: USA Geographic Routing

- **WHEN** a user requests market data for the USA (`country: us`)
- **THEN** the system SHALL fetch from Jooble only and return the results with `provider: 'jooble'`.
