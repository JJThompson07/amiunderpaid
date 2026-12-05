# benchmark-engine Specification

## Purpose

The server-side benchmark engine (`server/utils/engine/`, `GET /api/engine/benchmark`): one place that resolves a job title to an official occupation, loads the government national and regional baselines, fetches the live salary distribution and scores the result. The results page and, later, the public API both use it.

## Requirements

### Requirement: Single server-side benchmark engine

The system SHALL assemble MCA inputs (role resolution, macro and micro baselines, live histogram) in one server-side engine under `server/utils/engine/`, and every consumer (the amiunderpaid results page and any future API route) MUST obtain those inputs from it rather than assembling them independently.

#### Scenario: Results page obtains its inputs from the engine

- **WHEN** a user loads `/salary/software-engineer/uk/london?compare=45000`
- **THEN** the page's baselines, resolution and live histogram come from one `GET /api/engine/benchmark` response, and the browser makes no direct search-index queries for baselines or role resolution

### Requirement: SOC-keyed role resolution cascade

The engine MUST resolve a role to an occupation code by this cascade, stopping at the first success: a supplied code that exists in `uk_job_groups` / `usa_job_groups`; an exact match of the lowercased title in that collection's `titles` synonyms; a fuzzy search over the country's job-title index; otherwise a generic fallback with no code. When the exact title is a synonym of more than one occupation group, the engine MUST prefer a group whose name contains every word of the title (compared by word stem, so plurals and forms like "nursing" match), then the group with the highest official employment (see `soc-industry-mapping`), then the lower code, and place a group with no employment figure after every group that has one. It MUST list the other groups as alternatives in the same order. The result MUST report the method used, a confidence value, and up to 5 alternatives with distinct occupation groups.

#### Scenario: Code supplied

- **WHEN** the engine is called with `soc=2134` for the UK
- **THEN** resolution is `method: 'soc'` with confidence `1` and no search-index query is made

#### Scenario: Exact synonym

- **WHEN** the engine is called with `title=Actuary` for the UK and `actuary` is in exactly one `uk_job_groups` document's `titles`
- **THEN** resolution is `method: 'synonym'` with that document's code

#### Scenario: Synonym shared by several groups

- **WHEN** the engine is called with `title=software engineer` for the UK, and `software engineer` is in the `titles` of both 1137 (IT directors, about 157,000 employed) and 2134 (programmers and software development professionals, about 516,000 employed)
- **THEN** resolution is `method: 'synonym'` with code `2134`, and `alternatives` lists `1137`

#### Scenario: Shared synonym, one group named after the title

- **WHEN** `accountant` is a synonym of 2421 (Chartered and certified accountants) and the more employed 4122 (Book-keepers, payroll managers and wages clerks)
- **THEN** resolution is code `2421`, because only its name contains the title

#### Scenario: Shared synonym, one group without an employment figure

- **WHEN** a title is a synonym of two groups, neither named after it, and only one of them has an employment figure
- **THEN** the group with the figure is chosen, whatever the codes' order

#### Scenario: Fuzzy match with ambiguity

- **WHEN** the title has no exact synonym and the fuzzy search returns hits spanning three occupation groups
- **THEN** resolution is `method: 'fuzzy'` with the best hit's code, and `alternatives` lists the other groups (at most 5)

#### Scenario: Unknown supplied code

- **WHEN** the engine is called with a `soc` that has no `uk_job_groups` document
- **THEN** it falls through to title resolution if a title was given, and otherwise returns `method: 'generic'`

### Requirement: Baselines read from the source of truth for one data year

The engine MUST read benchmark baselines from Firestore `salary_benchmarks` / `regional_salary_benchmarks`, MUST select exactly one data year per result as defined in `regional-benchmark-data`, and SHALL cache baselines in a bounded, expiring in-memory cache.

#### Scenario: Two data years present

- **WHEN** Firestore holds 2025 and 2026 national records for SOC 2134
- **THEN** `microNational` is the 2026 record and any regional figure returned is also 2026

#### Scenario: Cache stays bounded

- **WHEN** the engine has served more distinct (country, code, location) keys than the cache's maximum entry count
- **THEN** the cache's entry count does not exceed that maximum

### Requirement: UK regional modifier uses the regional all-roles median

For a UK request with a location, the engine MUST look up that location's all-roles regional median (the seeded regional records titled `All`) and pass it as `regionalMedianAllRoles`, so the regional modifier reflects the location rather than defaulting to 1.0.

#### Scenario: London request

- **WHEN** a UK request for location `London` is scored and the newest London all-roles median is 53,132 against a national median of 40,911
- **THEN** the regional modifier used for the score is 53,132 / 40,911 (≈1.30), not 1.0

#### Scenario: Location without regional data

- **WHEN** a UK request names a location with no seeded regional all-roles record
- **THEN** `regionalMedianAllRoles` is null and the modifier is 1.0, as today

### Requirement: Live tier failure does not fail the benchmark

If the live market histogram is unavailable (every provider failed), the engine MUST still return resolution and baselines, with `live: null`, and SHALL compute the score from the remaining tiers.

#### Scenario: All live providers fail

- **WHEN** the live histogram lookup returns a 503
- **THEN** the engine responds 200 with `live: null` and a score computed with zero live jobs

### Requirement: Engine endpoint validates input with opaque errors

`GET /api/engine/benchmark` MUST reject a missing or unsupported country, or a request with neither title nor code, with a 400 whose message names no provider, index or collection.

#### Scenario: No role given

- **WHEN** the endpoint is called with `country=UK` and neither `title` nor `soc`
- **THEN** it responds 400 with a generic validation message

### Requirement: Suggestions record their source

Every new `job_suggestions` document MUST carry a `source` field identifying its origin (`site` for automatic matches from the results page, `user` for user-submitted corrections, `api` for public API fuzzy matches), and the admin suggestions list SHALL display it. A document from before the field existed reads as `site`. Recording a suggestion, whether creating it or repeating it, SHALL go through one shared function (`recordSuggestion`); the admin's approve and reject act on documents directly. Repeating a pending suggestion SHALL increment its count atomically, so concurrent requests are all counted, and its `source` SHALL become the strongest seen: `user` over `site` over `api`. A change of label SHALL re-read it in a transaction, so a concurrent write can't leave it weaker.

#### Scenario: Automatic match recorded

- **WHEN** the results page records an automatic title→code match that has no pending suggestion yet
- **THEN** the created `job_suggestions` document has `source: 'site'` and `count: 1`

#### Scenario: Users confirm an API match

- **WHEN** a pending suggestion has `source: 'api'` and a user then picks the same match in the ambiguity flow
- **THEN** its count goes up by one and its `source` becomes `user`, and a later API or automatic match of it leaves `source: 'user'`

### Requirement: UK regional occupation cascade with stated basis

For a UK request whose location resolves to a GB region, the engine MUST derive regional occupation pay by this cascade, using a single data year: the 4-digit SOC regional median; else the 4-digit regional mean scaled by the occupation's national median/mean ratio; else the 3-digit parent's regional median scaled by the national 4-digit/3-digit median ratio; else no regional figure. The engine MUST report which step produced the figure as `basis` (`regional`, `regional-estimated`, `regional-parent` or `national`).

#### Scenario: Published regional median

- **WHEN** Table 15 publishes a London median for SOC 2433
- **THEN** that median is the regional figure and `basis` is `regional`

#### Scenario: Only a mean is published

- **WHEN** the North East row for SOC 1111 has a mean but no median, and the national SOC 1111 median and mean are both known
- **THEN** the regional figure is the mean × national median/mean and `basis` is `regional-estimated`

#### Scenario: Northern Ireland

- **WHEN** a UK request's location resolves to Northern Ireland
- **THEN** no regional figure is produced, `basis` is `national`, and scoring proceeds as it does today

### Requirement: UK economics block at the role's typical pay

For UK requests with a resolved location, the engine SHALL return an `economics` block containing CPIH, area rent, area house price, the role's year-on-year median pay change, and take-home pay, rent share of take-home and house-price-to-earnings computed at the role's median pay for the area (regional figure where available, otherwise national). The block MUST depend only on the role, location and data, never on the requesting user's salary.

#### Scenario: Same path, different salaries

- **WHEN** the engine is called twice for the same role and location with different `salary` values
- **THEN** the `economics` blocks are identical

### Requirement: Live weighting and confidence count priced listings

The live tier's weight and the confidence score MUST be based on the number of listings that had a salary and were used for the live percentile, not on every relevant listing.

#### Scenario: Few priced listings among many

- **WHEN** a live search returns 160 relevant listings, of which 4 have a salary
- **THEN** the live tier is weighted and scored for confidence as a 4-listing sample

### Requirement: UK regional confidence needs regional data

A UK benchmark MUST receive the regional-data confidence credit only when a regional occupation baseline was used.

#### Scenario: National-only UK result

- **WHEN** a UK benchmark has a national occupation baseline but no regional one
- **THEN** its confidence score does not include the regional credit

### Requirement: Live percentile at a single salary bucket

When every priced listing falls in one salary bucket, a salary equal to that bucket's value MUST score the 50th percentile.

#### Scenario: Salary at the only bucket

- **WHEN** the live histogram is a single bucket at 50,000 and the salary is 50,000
- **THEN** the live percentile is 50
