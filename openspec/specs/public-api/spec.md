# public-api Specification

## Purpose

The public BenchmarkMyRole API on its own host (`api.benchmarkmyrole.com/v1`): the benchmark, role search and geo endpoints, one response envelope with consistent errors and data attribution, no live provider data (Reed's terms of use), and fuzzy role resolutions fed to the suggestion queue.

## Requirements

### Requirement: Versioned API on its own host

The public API SHALL be served only at `https://api.benchmarkmyrole.com/v1/...`. `/v1/**` and `/openapi.json` on the amiunderpaid sites and `www.benchmarkmyrole.com` MUST return a JSON 404, and any other path on the API host SHALL redirect to the developer documentation.

#### Scenario: API path requested on the consumer site

- **WHEN** a client requests `https://www.amiunderpaid.co.uk/v1/benchmark?role=actuary&location=leeds`
- **THEN** the response is a JSON 404 and no engine work is performed

#### Scenario: OpenAPI document

- **WHEN** a client requests `https://api.benchmarkmyrole.com/openapi.json`
- **THEN** the OpenAPI document is returned without authentication

### Requirement: Benchmark endpoint

`GET /v1/benchmark` SHALL accept a role as `soc` or free-text `role`, a required UK `location` (place name or postcode), and optional `salary`, `strict`, `student_loan`, `tax_region`, `pension` and `pension_method`. It SHALL return the resolved role with its resolution method and confidence, national and regional pay with the regional `basis`, the regional modifier and geo-economic context, plus the MCA score and take-home pay when `salary` is supplied.

`pension` is the employee contribution as a percentage of gross salary (a number from 0 to 100). `pension_method` is `salary_sacrifice`, `net_pay` or `relief_at_source`, and defaults to `salary_sacrifice`. `data.takeHome` SHALL include `pensionMethod`, `pension` (taken from pay), `pensionContribution` (paid into the pension) and `pensionReliefClaimable`.

#### Scenario: Free-text role with salary

- **WHEN** an authenticated client calls `/v1/benchmark?role=software%20developer&location=M1&salary=52000`
- **THEN** the response is 200 with `data.role.resolution.method`, `data.pay.regional` for North West with `data.pay.regionalBasis`, `data.score.mca` and `data.takeHome.net`

#### Scenario: Non-UK location

- **WHEN** the location does not resolve to a UK place or postcode
- **THEN** the response is 422 with error code `unsupported_country`

#### Scenario: Strict mode with a fuzzy match

- **WHEN** `strict=true` and the role resolves only by fuzzy search
- **THEN** the response is 422 with error code `role_unresolved` and up to 5 alternatives in the error details

#### Scenario: Pension without a method

- **WHEN** a client sends `salary=65000&student_loan=plan1&pension=5` for an English location
- **THEN** `data.takeHome.pensionMethod` is `salary_sacrifice` and `data.takeHome.netMonthly` rounds to 3603

#### Scenario: Invalid pension

- **WHEN** `pension` is not a number from 0 to 100, or `pension_method` is not one of the three methods
- **THEN** the response is 400 `invalid_request` naming the parameter

#### Scenario: Method without a pension

- **WHEN** `pension_method` is sent without `pension`
- **THEN** take-home is calculated with no pension

### Requirement: Role search and geo endpoints

`GET /v1/roles/search?q=` SHALL return up to 10 ranked SOC candidates with title, method and confidence. Candidates from an exact synonym shared by several occupation groups SHALL be ordered the way the engine's role resolution orders them: groups named after the title first, then most employed, then by code. `GET /v1/geo/{location}/economics` SHALL return the location, CPIH and rent fields of the geo-economics read model for a UK location, and 404 `not_found` for an unresolvable one.

#### Scenario: Unknown geography

- **WHEN** a client calls `/v1/geo/atlantis/economics`
- **THEN** the response is 404 with error code `not_found`

#### Scenario: Shared synonym in role search

- **WHEN** a client calls `/v1/roles/search?q=software%20engineer` and the title is a synonym of 1137 and 2134
- **THEN** the `2134` candidate is listed before the `1137` candidate

### Requirement: Consistent envelope, errors and attribution

Every v1 success MUST use the envelope `{ data, meta }`, with `meta` carrying the request id, API version, data year and the list of data sources with their licences. Every v1 error MUST use `{ error: { code, message, requestId } }`, with a message that names no provider, index or internal collection. Every response MUST carry an `X-Request-Id` header.

#### Scenario: Government data attribution

- **WHEN** a benchmark response includes ONS figures
- **THEN** `meta.sources` lists the ONS datasets used with the Open Government Licence v3.0

### Requirement: No live provider data

The v1 API MUST NOT call Reed or return data derived from it: Reed's terms of use allow only the amiunderpaid website's job and search results to use it. The benchmark SHALL skip the live tier entirely, scoring from official data alone, and there MUST be no configuration that turns it on. The developer playground, which runs the same handler, follows the same rule.

#### Scenario: A benchmark request

- **WHEN** a v1 benchmark request is served, by key or from the playground
- **THEN** no Reed call is made or reserved, the response contains no `live` field, and `meta.sources` lists no listing provider

### Requirement: Fuzzy API resolutions feed the suggestion queue

When a v1 request resolves a role by fuzzy search, the system SHALL record the free-text term and the chosen code in `job_suggestions` with `source: 'api'`, incrementing an existing pending suggestion for the same term, code and country rather than duplicating it. The increment and the label follow the benchmark-engine spec's "Suggestions record their source": an API match never relabels a suggestion that the site or a user made.

#### Scenario: Repeated fuzzy term

- **WHEN** two API requests resolve `devops wizard` by fuzzy match to the same code
- **THEN** one pending suggestion exists with `source: 'api'` and `count: 2`

#### Scenario: Fuzzy term the site already suggested

- **WHEN** a pending suggestion for `devops wizard` has `source: 'site'` and an API request resolves the same term to the same code
- **THEN** its count goes up by one and its `source` stays `site`
