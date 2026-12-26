<!-- cspell:ignore amiunderpaid eurofxref usdPerGbp usdPerEur gbpPerEur startPeriod endPeriod csvdata -->

# exchange-rates Specification

## Purpose

Defines how daily USD/GBP rates are derived from the European Central Bank's euro foreign exchange reference rates (US dollar and pound sterling against the euro, from the ECB Data Portal), stored in `ecb_exchange_rates`, refreshed by cron and on demand with weekend/holiday resolution and bounded outage fallback, served by the authenticated `GET /api/account/exchange-rate` preview endpoint, and attributed on `/data-sources`.

## ADDED Requirements

### Requirement: ECB reference rate ingestion, derivation, storage, and rules

The system SHALL fetch the ECB euro reference rates for USD and GBP (`EXR.D.USD.EUR.SP00.A` and `EXR.D.GBP.EUR.SP00.A`) from the ECB Data Portal (`https://data-api.ecb.europa.eu/service/data/EXR/D.USD+GBP.EUR.SP00.A?startPeriod=YYYY-MM-DD&endPeriod=YYYY-MM-DD&format=csvdata`), and for each date on which BOTH currencies have an observation derive `usdPerGbp = usdPerEur / gbpPerEur`, keeping full precision (rounding only on screen). It SHALL store each date in a dedicated server-only Firestore collection `ecb_exchange_rates` using deterministic document IDs `eurofxref-YYYY-MM-DD` containing `{ source: 'ECB', date: 'YYYY-MM-DD', usdPerEur: number, gbpPerEur: number, usdPerGbp: number, updatedAt: string }`. `firestore.rules` MUST enforce `allow read, write: if false;` on `ecb_exchange_rates/{id}`, verified by Firestore rules tests. Fetching rates MUST send zero user or personal data.

#### Scenario: A business-day CSV response is parsed, derived, and stored deterministically

- **WHEN** a fetch returns CSV rows `EXR.D.USD.EUR.SP00.A,…,2026-12-23,1.0678,…` and `EXR.D.GBP.EUR.SP00.A,…,2026-12-23,0.8367,…`
- **THEN** the server validates the header columns (`KEY`, `TIME_PERIOD`, `OBS_VALUE`) and positive finite values, and stores `ecb_exchange_rates/eurofxref-2026-12-23` with `usdPerEur: 1.0678`, `gbpPerEur: 0.8367`, `usdPerGbp: 1.0678 / 0.8367` and `date: '2026-12-23'`, without overwriting unaffected dates

#### Scenario: A date with only one currency is skipped

- **WHEN** a response holds a USD observation for a date but no GBP observation (or the reverse)
- **THEN** no document is written for that date

#### Scenario: Clients cannot read or write `ecb_exchange_rates` directly

- **WHEN** any authenticated or unauthenticated Firestore client attempts to read or write `ecb_exchange_rates/eurofxref-2026-12-23`
- **THEN** Firestore security rules deny the operation

### Requirement: Scheduled cron and on-demand lookup with weekend/holiday resolution and outage fallback

The system SHALL expose `GET /api/cron/sync-exchange-rates`, authenticated first via `verifyCronSecret(event)` (`500` when `CRON_SECRET` is unset, `401` when invalid) and registered in `vercel.json` (`crons`, on weekdays after the ECB's daily publication at about 16:00 CET). Rate lookups (`getLatestExchangeRate` and `getExchangeRateForDate`) MUST:

- Resolve any requested date (including weekends and TARGET closing days, when the ECB publishes no reference rate) to the most recent published observation with `date <= targetDate` (e.g. 26 Dec 2026 resolves to 24 Dec 2026).
- Cache recent and historical lookups in a bounded in-memory map, fetching missing windows on demand from the ECB Data Portal (`5s` timeout).
- When an ECB fetch fails (non-200, network error, timeout, malformed CSV, or no usable rows), fall back to the last stored rate in `ecb_exchange_rates` ONLY if its `date` is within `7` calendar days of `targetDate` (disclosing that rate's actual `date`); otherwise fail closed with an opaque HTTP `503` (never naming the ECB in `statusMessage`).

#### Scenario: Weekend or holiday lookup resolves to the last published rate

- **WHEN** a conversion runs on `2026-12-26` (a Saturday and a TARGET closing day) and the latest published observation is `2026-12-24`
- **THEN** `getLatestExchangeRate` and `getExchangeRateForDate('2026-12-26')` return the `2026-12-24` rate with `date: '2026-12-24'`

#### Scenario: ECB outage uses a recent stored fallback within 7 days or returns opaque 503

- **WHEN** the ECB fetch fails and `ecb_exchange_rates` holds a rate from `3` calendar days ago
- **THEN** the lookup returns that stored rate and its original `date`
- **AND WHEN** no stored rate exists within `7` calendar days
- **THEN** the server responds with an opaque HTTP `503` naming no provider

#### Scenario: Cron rejects unauthenticated requests

- **WHEN** `GET /api/cron/sync-exchange-rates` is called without a valid `Authorization: Bearer <CRON_SECRET>` header
- **THEN** the handler rejects with HTTP `401` (or `500` when `CRON_SECRET` is unset) before calling the ECB or Firestore

### Requirement: Authenticated preview endpoint and source attribution

The system SHALL expose `GET /api/account/exchange-rate` (`defineConsumerHandler`, `requireConsumerAccountsEnabled()`, gated on `usAccountsEnabled` returning `404` when off, per-IP rate limit `exchangeRateRead`, `requireConsumer`, `Cache-Control: private, no-store`) returning `{ source: 'ECB', usdPerGbp, date }` (without `requireSiteRequest` per `CODE_STANDARDS.md` §9.9: it is authenticated, rate-limited, and serves only a single public rate). Every converted figure shown to a user MUST name the European Central Bank and the rate's date and say the pound/dollar rate is worked out from the ECB's euro rates (the ECB's reuse terms require the ECB to be cited and any modification to be stated). Whenever `consumerAccountsEnabled && usAccountsEnabled` is `true`, `/data-sources` (`app/pages/data-sources.vue`) MUST include a European Central Bank card (`#ecb-fx`) citing the ECB as the source, stating that the US dollar/pound rate is calculated from the ECB's euro reference rates, and that the rates are indicative (the ECB discourages their use for transactions); when `usAccountsEnabled` is `false`, `/data-sources` MUST omit `#ecb-fx`.

#### Scenario: Authenticated consumer fetches the exchange rate preview when enabled

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and a signed-in user calls `GET /api/account/exchange-rate`
- **THEN** the server returns `{ source: 'ECB', usdPerGbp, date }` with `Cache-Control: private, no-store`
- **AND WHEN** `usAccountsEnabled` is `false`
- **THEN** `GET /api/account/exchange-rate` returns HTTP `404`

#### Scenario: Data sources lists the ECB only when the US accounts switch is on

- **WHEN** a visitor opens `/data-sources` with `consumerAccountsEnabled` and `usAccountsEnabled` both `true`
- **THEN** the page renders the European Central Bank card (`data-testid="data-source-ecb-fx"`) citing the ECB and stating the rate is derived from its euro reference rates
- **AND WHEN** `usAccountsEnabled` is `false`
- **THEN** no European Central Bank card renders on `/data-sources`
