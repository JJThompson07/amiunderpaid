<!-- cspell:ignore CUUR cuur acsdt fips CUUR -->

## Purpose

US state housing statistics (Census Bureau ACS 1-year median gross rent and median home value) and monthly BLS CPI-U inflation across the nine US Census divisions, stored in server-only Firestore collections and refreshed by the economics cron.

## ADDED Requirements

### Requirement: Keyless Census source and server-only US geo-economics collections

The system SHALL read Census Bureau ACS 1-year figures from the Census Bureau's public table-based summary files (`https://www2.census.gov/programs-surveys/acs/summary_file/<year>/table-based-SF/data/1YRData/acsdt1y<year>-b25064.dat` and `-b25077.dat`), which need no API key, so no Census credential is added to `runtimeConfig`, and MUST store each US source dataset in its own Firestore collection with deterministic code-based document IDs that include the data year:

- `us_state_housing`: one document per state and ACS year (`<stateCode>-<year>` lowercased, e.g. `us-ca-2025`, `us-dc-2025`) storing Census Bureau ACS 1-year median gross rent (`B25064_001E`) and median home value (`B25077_001E`) for the 50 states and District of Columbia.
- `us_cpi_divisions`: one document per BLS division series and year (`<seriesId>-<year>` lowercased, e.g. `cuur0490sa0-2026`) storing monthly CPI-U All Items not seasonally adjusted observations from December 2017 onwards across all nine Census divisions (`CUUR0110SA0`, `CUUR0120SA0`, `CUUR0230SA0`, `CUUR0240SA0`, `CUUR0350SA0`, `CUUR0360SA0`, `CUUR0370SA0`, `CUUR0480SA0`, `CUUR0490SA0`).
- `us_economic_indicators`: per-source metadata (`acs-housing`, `bls-cpi`) recording latest period/year, count, `updatedAt`, and redacted `lastError`.

All three collections MUST have `allow read, write: if false;` in `firestore.rules` with emulator rules tests in `tests/firestore.spec.ts`.

#### Scenario: Client or admin SDK direct read or write is denied

- **WHEN** an unauthenticated user, signed-in consumer, or admin attempts to read or write `us_state_housing`, `us_cpi_divisions`, or `us_economic_indicators` via the client Firestore SDK
- **THEN** Firestore denies every read and write

#### Scenario: Census figures come from the keyless summary files

- **WHEN** `syncUsHousing` runs
- **THEN** it downloads `acsdt1y<year>-b25064.dat` and `acsdt1y<year>-b25077.dat`, reads the state rows (`GEO_ID` `0400000US<fips>`, e.g. `0400000US06` for California) from the pipe-delimited files, ignores Puerto Rico (`0400000US72`) and every other geography, and sends no key

### Requirement: Resilient monthly US housing and division CPI sync

The scheduled economics sync (`GET /api/cron/sync-economics`, gated by `verifyCronSecret`) SHALL refresh US housing (`syncUsHousing`) and US division CPI (`syncUsCpi`) independently alongside UK sources, failing closed per source without altering stored figures on error and redacting any credential (`registrationkey=`, echoed BLS keys) via `redactCredentials` before logging, persisting `lastError`, or emailing alerts:

- `syncUsHousing` MUST find the newest published ACS 1-year vintage by probing downwards from `currentYear - 1` (`404` steps back, at most three years; any other non-200 such as `5xx`/`429` fails immediately), MUST check each file's header names the expected column (`B25064_E001`, `B25077_E001`), validate that all `51` jurisdictions (50 states + DC) return positive rent and home-value numbers (`MIN_US_STATES = 51`), and leave stored documents untouched if fewer than `51` states validate.
- `syncUsCpi` MUST fetch all nine division series via `config.blsApiKey` from `2017` to the current year, validate that every division parses at least `MIN_US_CPI_MONTHS = 12` valid `YYYY-MM` observations, and leave stored documents untouched on failure.

#### Scenario: Census failure or partial state response keeps stored housing data

- **WHEN** a Census summary file returns a non-200 other than `404`, has an unexpected header, OR holds fewer than `51` valid state/DC rows
- **THEN** `syncUsHousing` writes nothing to `us_state_housing`, records a redacted `lastError` on `us_economic_indicators/acs-housing`, and does not stop `syncUsCpi` or UK sources from updating

#### Scenario: BLS error with echoed key is redacted before logging or persistence

- **WHEN** the BLS CPI request fails with an error containing `registrationkey=<secret>` or `The key:<secret> provided`
- **THEN** `syncUsCpi` redacts the key via `redactCredentials` before logging or saving `us_economic_indicators/bls-cpi.lastError`, and leaves `us_cpi_divisions` unchanged

### Requirement: US state geo-economics and division CPI read models

The server SHALL expose bounded-cache read models (`server/utils/usEconomics.ts`):

- `getUsGeoEconomics(stateCode)` returning the newest stored year's `rent` (`medianGrossRent`, `year`), `homeValue` (`medianHomeValue`, `year`), and the state's Census division latest CPI + 12-month change (or `null` when missing).
- `getUsDivisionCpiSeries(stateCode)` returning the state's Census division definition (`divisionId`, `divisionName`, `seriesId`, member `states`) and its chronological monthly CPI series (`2017-12` onwards) plus `latest` point.
- `getAllUsStateRents()` returning the newest stored year's rent per state code for ranking all 50 states and DC in one cached query.

#### Scenario: State maps deterministically to its Census division

- **WHEN** `getUsDivisionCpiSeries('US-CA')` is called
- **THEN** it resolves to the Pacific division (`CUUR0490SA0`: Alaska, California, Hawaii, Oregon, Washington) and returns its chronological CPI points starting from `2017-12`
