## MODIFIED Requirements

### Requirement: Role search and geo endpoints

`GET /v1/roles/search?q=` SHALL return up to 10 ranked SOC candidates with title, method and confidence. Candidates from an exact synonym shared by several occupation groups SHALL be ordered the way the engine's role resolution orders them: groups named after the title first, then most employed, then by code. `GET /v1/geo/{location}/economics` SHALL return the location, CPIH and rent fields of the geo-economics read model for a UK location, and 404 `not_found` for an unresolvable one.

#### Scenario: Unknown geography

- **WHEN** a client calls `/v1/geo/atlantis/economics`
- **THEN** the response is 404 with error code `not_found`

#### Scenario: Shared synonym in role search

- **WHEN** a client calls `/v1/roles/search?q=software%20engineer` and the title is a synonym of 1137 and 2134
- **THEN** the `2134` candidate is listed before the `1137` candidate
