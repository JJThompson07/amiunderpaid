## MODIFIED Requirements

### Requirement: Jooble API Category Filtering via Keyword Enhancement

The Jooble fallback utility (`server/utils/jooble.ts` and `server/utils/fallback.ts`) SHALL accept an optional category parameter and incorporate the category context into the `keywords` field sent in the JSON POST body to Jooble for every USA live request (Jooble is the only USA live provider).

#### Scenario: Executing Jooble fallback with category

- **WHEN** a USA request specifies an industry category
- **THEN** the system SHALL forward the category to `fetchJoobleData` and append the category term to `keywords` to refine results within that industry.

## ADDED Requirements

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
