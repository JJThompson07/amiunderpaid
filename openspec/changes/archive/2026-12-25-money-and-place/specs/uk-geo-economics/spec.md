<!-- cspell:ignore mockups testid testids unscored amiunderpaid -->

# uk-geo-economics Specification Delta

## MODIFIED Requirements

### Requirement: Monthly economics refresh keeps the last good value

A monthly cron SHALL refresh CPIH and private rents independently. A source that fails to fetch, or whose parsed data fails shape validation, MUST leave its previously stored data unchanged and record a redacted `lastError` on its metadata document. `syncCpih` MUST store the full validated monthly CPIH series from ONS L522 (`1988` onwards) in `uk_economic_indicators/cpih.series` rather than truncating to the last 25 months.

#### Scenario: Rent file format changes

- **WHEN** the rents source parses fewer than the minimum expected areas
- **THEN** no `uk_rents` document is modified, the rents metadata records the error, CPIH still updates, and the summary email reports the failure

#### Scenario: Unauthorised cron call

- **WHEN** `/api/cron/sync-economics` is called without the correct `CRON_SECRET` bearer token
- **THEN** it responds 401 and performs no fetches

#### Scenario: CPIH sync retains full historical series back to 1988

- **WHEN** `syncCpih()` parses 467 monthly points from ONS L522
- **THEN** `uk_economic_indicators/cpih.series` stores all 467 points without slicing to 25 months

### Requirement: Geo-economics read model

`getGeoEconomics(location)` SHALL return the resolved location, the latest CPIH index with its 12-month change, and the average private rent for the most specific area that has one (local authority, then upper-tier area, then region), stating which area level the rent figure belongs to. `EngineEconomics` MUST also expose the resolved UK region (`regionGss` and `regionName`, path-only for ISR safety), and `getCpihSeries` MUST return the stored `series` and `latest` for server money-and-place calculations.

#### Scenario: Local authority without its own rent figure

- **WHEN** the resolved local authority has no `uk_rents` document but its region does
- **THEN** the rent returned is the region's figure, with `level: 'region'`

#### Scenario: EngineEconomics includes path-only regionGss and regionName

- **WHEN** `computeEconomics('Manchester', '2134', micro)` succeeds
- **THEN** `EngineEconomics` includes `regionGss: 'E12000002'` and `regionName: 'North West'`
