# uk-geo-economics Specification

## Purpose

UK location and local-economics data. Locations resolve without network calls, every seeded location is resolvable, and monthly refreshes of economic indicators and house prices keep the last good value on failure, all served from one geo-economics read model.

## Requirements

### Requirement: UK location resolution without network calls

The system SHALL resolve a UK place name from `ONS_LOCATIONS`, a postcode outcode, or a full postcode to `{ name, gss, level, regionGss, regionName }` using a committed static lookup, and MUST NOT call any external service at request time to do so. Unrecognised input MUST resolve to null.

#### Scenario: Place name

- **WHEN** `resolveUkLocation('Warwickshire')` is called
- **THEN** it returns Warwickshire's GSS code with region West Midlands (`E12000005`)

#### Scenario: Full postcode

- **WHEN** `resolveUkLocation('cv34 4ab')` is called
- **THEN** it resolves via outcode `CV34` to its local authority and region

#### Scenario: Unknown input

- **WHEN** `resolveUkLocation('Atlantis')` is called
- **THEN** it returns null

### Requirement: Every seeded UK location is resolvable

The lookup generator MUST fail if any `ONS_LOCATIONS` entry cannot be matched to a GSS code and region, so the committed lookup always covers every location the site offers.

#### Scenario: A location has no match

- **WHEN** the generator cannot match an `ONS_LOCATIONS` entry
- **THEN** it exits non-zero, listing the unmatched entries, and writes no output file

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

### Requirement: Monthly house price refresh

The monthly economics sync SHALL ingest the newest available HM Land Registry UK House Price Index file, keeping the latest average price per area, and MUST apply the same keep-last-good behaviour as the other sources: if the file cannot be found within the last 4 months, or fails shape validation, no stored house price is changed and the error is recorded and reported.

#### Scenario: Current month not yet published

- **WHEN** the sync runs on 2026-11-20 and the newest published file is 2026-08
- **THEN** the 2026-08 file is ingested and `uk_economic_indicators/house-prices.month` is `2026-08`

#### Scenario: Columns reordered

- **WHEN** the file's columns are reordered but still named `Date`, `AreaCode` and `AveragePrice`
- **THEN** ingestion succeeds

### Requirement: House price in the geo-economics read model

`getGeoEconomics(location)` SHALL include the average house price for the most specific area that has one (local authority, then upper-tier area, then region), with its month and area level.

#### Scenario: Region fallback

- **WHEN** the resolved local authority and upper-tier area have no house price record but the region does
- **THEN** the region's average price is returned with `level: 'region'`
