## MODIFIED Requirements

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
