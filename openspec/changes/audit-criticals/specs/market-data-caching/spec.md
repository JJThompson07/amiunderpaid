## ADDED Requirements

### Requirement: Live search options are allowlisted

Live market searches MUST accept only `full-time`, `part-time` or `all` as the job type, and `permanent`, `contract`, `temp` or `all` as the contract type. Any other value MUST be treated as the default (`full-time`, `permanent`) before it reaches a provider call or a cache key.

#### Scenario: Unknown value

- **WHEN** a request to the live jobs or salary endpoint passes `jobType=a/b/c` or `contractType=xyz`
- **THEN** the search runs as `full-time` / `permanent`, and the cache key contains only allowlisted values

#### Scenario: Allowed value

- **WHEN** a request passes `jobType=part-time&contractType=contract`
- **THEN** the search and its cache key use those values, with the same key as before this change
