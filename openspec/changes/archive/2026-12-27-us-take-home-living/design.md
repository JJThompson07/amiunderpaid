<!-- cspell:ignore mockups testid testids amiunderpaid acs1 B25064 B25077 CUUR0110SA0 CUUR0120SA0 CUUR0230SA0 CUUR0240SA0 CUUR0350SA0 CUUR0360SA0 CUUR0370SA0 CUUR0480SA0 CUUR0490SA0 PFML FAMLI TCI SDI FLI DBL filingStatus retirement401kPct usTakeHomePay usEconomics usStates usAccounts FICA Proc OASDI FIPS Mockup subline acsdt fips CUUR -->

# Technical Design: US Take-Home Pay, Rent, Home Values & Inflation by State (Phase 10b)

## 1. Pre-Flight Verification (`CODE_STANDARDS.md` §10)

### 1.1 Verified at Proposal Time (2026-12-27)

1. **Codebase files verified directly on disk:**
   - `shared/utils/takeHomePay.ts` (UK `TAX_YEARS['2026-27']`, `calculateTakeHome`), `shared/utils/usStates.ts` (`US_STATES` 50 states + DC, `US-AL`..`US-WY`, `US-DC`, `usStateByCode`, `usStateByName`), `shared/utils/usAccounts.ts` (`usAccountsActive`), `shared/utils/consumerAccount.ts`, `shared/utils/moneyAndPlace.ts`, `shared/utils/regionsRanking.ts`, `shared/utils/sanitize.ts` (`redactCredentials` already strips `key=`, `registrationkey=`, and echoed `key:<secret>`).
   - `server/utils/economics.ts` (`getGeoEconomics`, `getCpihSeries`), `server/utils/economicsSync.ts` (`runEconomicsSync`, `MIN_RENT_AREAS`, `uk_rents`, `uk_house_prices`, `uk_economic_indicators`), `server/api/cron/sync-economics.get.ts` (behind `verifyCronSecret`), `server/utils/industryTrendsSync.ts` (`BLS_URL` v2 POST client with `registrationkey: blsApiKey`), `server/utils/engine/baselines.ts` (`getMicroBaselines`, `regional_salary_benchmarks` / `salary_benchmarks`, 6h cache `BASELINE_CACHE_TTL_MS`), `server/utils/engine/economics.ts` (`computeEconomics`, `EngineEconomics`), `server/utils/engine/computeBenchmark.ts` (currently sets `economics` only for `country === 'UK'`), `server/utils/api/handlers/benchmark.ts` (`/v1/benchmark` rejects non-UK locations via `resolveUkLocation` and stays UK-only; `server/routes/tests/openapi.json.spec.ts` enforces OpenAPI parity).
   - `server/utils/consumer/moneyAndPlace.ts` (currently returns `{ status: 'coming_soon', place }` when `homeCountryOf(account) === 'usa'`), `server/utils/consumer/regionsRanking.ts` (returns `{ status: 'unsupported_country' }` when `homeCountryOf(stored) !== 'uk'`), `server/utils/consumer/jobComparisons.ts` (9b: returns `{ supported: false }` when `request.country !== 'UK' || homeCountryOf(account) !== 'uk'`, staying unchanged until 10d).
   - `app/pages/account/settings.vue` (`#take-home` currently gated on `homeCountryOf(profile) === 'uk'`), `app/pages/account/living.vue`, `app/pages/account/regions.vue`, `app/components/Account/Dashboard/MoneyCard.vue`, `app/components/Account/Money/PricesCard.vue` (currently hardcodes `£` prefix), `app/components/Account/Regions/Table.vue`, `app/helpers/regionsRankingView.ts` (`regionJobsRoute` delegates to `buildConsumerJobsRoute`, which already builds `/jobs/<title>/usa/<state>` and works with `server/utils/jooble.ts`), `app/pages/salary/[title]/[country]/[[location]].vue`, `app/components/Section/LivingCosts/*.vue`, `app/components/Section/Results/SavedSalaryBar.vue` (currently uses `formatPounds` and renders only when `country === 'UK'`), `app/composables/useLocationEngine.ts` (currently skips `loadSavedProfile` when `country.value !== 'UK'`), `app/pages/data-sources.vue`, `app/pages/privacy-policy.vue`.
2. **External data & tax rules verified via web search (2026-12-27):**
   - **2026 Federal & FICA:** IRS Rev. Proc. 2025-32 standard deductions `$16,100` (`single`), `$24,150` (`head_of_household`) and 7 brackets (`10%`–`37%`); SSA 2026 OASDI wage base `$184,500` at `6.2%`; Medicare `1.45%` uncapped + `0.9%` additional Medicare above `$200,000`.
   - **401(k) state conformity catch:** Verified against NJ Division of Taxation (`N.J. Admin. Code § 18:35-2.5`) that **New Jersey excludes employee 401(k) elective deferrals** from NJ gross income tax (it taxes 403(b), 457(b), SEP/SIMPLE/HSA, not 401(k)), whereas **Pennsylvania** is the state that taxes traditional 401(k) elective deferrals on contribution (`3.07%`). Task 0.1 confirms every state's 401(k) rule.
   - **2026 mandatory employee state payroll taxes verified:** CA SDI (`1.30%`, uncapped), NJ TDI (`0.19%`) + FLI (`0.23%`) up to `$171,100` (+ check NJ employee SUI), NY PFL (`0.432%` up to `$95,348.76`) + NY DBL (`$0.60/wk`), WA PFML (`~0.807%`, 71.43% of `1.13%`, up to `$184,500`) + WA Cares (`0.58%` uncapped), MA PFML (`0.46%` max employee share up to `$184,500`), CO FAMLI (`0.44%` up to `$184,500`), CT Paid Leave (`0.50%` up to `$184,500`), OR Paid Leave (`0.60%` up to `$184,500`), RI TDI/TCI (`1.10%` up to `$100,000`), HI TDI (`0.5%` capped at `$7.50/wk` = `$390/yr`), MN PFML (`0.44%` up to `$184,500`, live Jan 1, 2026), ME PFML (`0.50%` up to `$184,500`), DE PFML (`0.40%` up to `$184,500`; Task 0.1 confirms small-employer applicability and whether AK/NJ/PA employee SUI deductions apply). MD FAMLI is delayed to Jan 1, 2027 (`$0` in 2026); DC PFL is 100% employer-paid (`$0` employee).
   - **Census Bureau ACS 1-year:** 2025 ACS 1-year estimates released Oct 29, 2026 (`https://api.census.gov/data/2025/acs/acs1?get=NAME,B25064_001E,B25077_001E&for=state:*&key=...`); returns a 2D JSON string array `[["NAME","B25064_001E","B25077_001E","state"], ...]` where `"state"` is the 2-digit FIPS code (`01`..`56`, plus `72` Puerto Rico which we exclude). **Summary file alternative:** `https://www2.census.gov/programs-surveys/acs/summary_file/<year>/table-based-SF/data/1YRData/` publishes table-based files (`B25064`, `B25077`, plus `Geos` geography definitions) with no API key required, but requires downloading/parsing multi-file archives and joining FIPS geographies vs one lightweight JSON API request using a free `CENSUS_API_KEY`.
   - **BLS CPI-U 9 Census divisions:** Confirmed exact series IDs (all base `Dec 2017 = 100`, not seasonally adjusted):
     - New England: `CUUR0110SA0` (CT, ME, MA, NH, RI, VT)
     - Middle Atlantic: `CUUR0120SA0` (NJ, NY, PA)
     - East North Central: `CUUR0230SA0` (IL, IN, MI, OH, WI)
     - West North Central: `CUUR0240SA0` (IA, KS, MN, MO, NE, ND, SD)
     - South Atlantic: `CUUR0350SA0` (DE, DC, FL, GA, MD, NC, SC, VA, WV)
     - East South Central: `CUUR0360SA0` (AL, KY, MS, TN)
     - West South Central: `CUUR0370SA0` (AR, LA, OK, TX)
     - Mountain: `CUUR0480SA0` (AZ, CO, ID, MT, NV, NM, UT, WY)
     - Pacific: `CUUR0490SA0` (AK, CA, HI, OR, WA)
       Confirmed that the Oct 1–Nov 12, 2025 federal funding lapse left October 2025 (`2025-10`) with no published index across these series.

### 1.1a Pre-flight results (Claude, 2026-12-27)

- **0.2 Census (done):** the API's data queries need a key (unkeyed, they redirect 302 to `https://api.census.gov/data/missing_key.html`). The table-based summary files don't: `https://www2.census.gov/programs-surveys/acs/summary_file/2025/table-based-SF/data/1YRData/acsdt1y2025-b25064.dat` and `-b25077.dat` are single pipe-delimited files of about 200 KB (`GEO_ID|B25064_E001|B25064_M001`), last modified 29 Oct 2026, with 52 state rows (`0400000US<fips>`: the 50 states, DC and Puerto Rico); California is rent $2,160 and home value $770,700; 2024 and 2023 exist at the same path and 2026 answers 404. The design's worry that they need multi-file archives and geography joins was wrong: the state FIPS is in `GEO_ID`. **Decision: read the summary files, not the API**, so there is no Census key, no new secret and no Vercel step.
- **0.3 BLS division CPI (done):** queried the BLS v2 API with the stored key for 2017–2026. `CUUR0210SA0` and `CUUR0220SA0` do not exist ("Series does not exist"); the Midwest divisions are `CUUR0230SA0` (East North Central) and `CUUR0240SA0` (West North Central), confirmed by the catalog's area names, and every reference in this change now uses them. All nine series start `2017-12`, run to `2026-11`, hold 107 months each, and miss only `2025-10` (returned as `-`).
- **0.1 State tax table (done):** the full record, with a source per state, is `research/us-state-tax-2026.md`. 41 states and DC tax wages. The state's own 2026 figures disagree with the Tax Foundation's February table in 11 places: Arkansas (top rate 3.7%, not 3.9%), California (2026 indexing), DC (its own $15,000 / $22,500 standard deduction), Georgia (4.99%, not 5.19%), Hawaii ($8,000 / $12,000 standard deduction), Maine (new 2% surcharge above $1M), Missouri (federal tax deduction capped at $5,000), North Dakota (2026 brackets), Utah (4.45%, not 4.5%), West Virginia (5% cut retroactive to January) and Oklahoma (head of household uses the joint schedule). The state figure is used in each. The research also found three employee payroll taxes the proposal missed: New Jersey's unemployment contribution (0.425% to $44,800), Pennsylvania's (0.07%, uncapped) and Oregon's statewide transit tax (0.1%). Pennsylvania is the only state that taxes 401(k) deferrals; New Jersey needs no special case. Figures that could only be confirmed from 2025 or a secondary source are marked in the record and listed as follow-ups. They are best estimates within one indexing step, which the page's "best estimates" line already covers.

### 1.2 Mandatory Section 0 Pre-Flight Tasks Before Implementation

Because network access during planning is summary-only and `BLS_API_KEY` lives in environment credentials, `tasks.md` Section 0 executes live verification **first**:

1. **Task 0.1 (State tax table verification):** Verify all 50 states + DC from each state's revenue/labor department page for 2026 (rates, brackets, standard deduction/personal exemption for `single` and `head_of_household`, ordinary-employee tax credits, 401(k) pre-tax treatment, any federal tax deduction, employee SDI/PFML/LTC/SUI payroll taxes, and `hasLocalIncomeTax` flag), cross-checked against `https://taxfoundation.org/data/all/state/state-income-tax-rates-2026/`, documenting every disagreement in Section 1.2 or PR notes before coding `shared/utils/usTakeHomePay.ts`.
2. **Task 0.2 (Census verification, done: the keyless summary files are used, §1.1a):** Originally planned as: Query `api.census.gov/data/2025/acs/acs1?get=NAME,B25064_001E,B25077_001E&for=state:*&key=...` with the real key, confirm the 2D array response shape, and confirm all 50 states + DC (51 rows, excluding FIPS `72` Puerto Rico) return positive numeric strings.
3. **Task 0.3 (BLS division CPI verification, done §1.1a):** Query `api.bls.gov/publicAPI/v2/timeseries/data/` for all 9 series (`2017`–`2026`) with `blsApiKey`, verify exact start month (`2017-12`), latest month, and exact list of missing interior months (confirming `2025-10`).

---

## 2. Decisions

### Decision 1: US Take-Home Calculation Structure, Tax Year Versioning & Date Selection

- **Separate module (`shared/utils/usTakeHomePay.ts`):** Do NOT fold US federal/FICA/51-jurisdiction tax rules into `shared/utils/takeHomePay.ts`. Keep UK (`takeHomePay.ts`) and US (`usTakeHomePay.ts`) independent pure modules beside each other in `shared/utils/`, sharing zero state logic.
- **Tax year table & date resolution:**
  - Mirror `TAX_YEARS` from `takeHomePay.ts`:
    ```ts
    export type UsTaxYear = '2026';
    export const CURRENT_US_TAX_YEAR: UsTaxYear = '2026';
    export const US_TAX_YEARS: Readonly<Record<UsTaxYear, UsTaxYearRates>> = { '2026': { ... } };
    ```
  - Adding a new tax year requires adding `'2027'` to `UsTaxYear` and `US_TAX_YEARS` (with updated IRS Rev. Proc., SSA wage base, state brackets/deductions/payroll rates, and source URLs), bumping `CURRENT_US_TAX_YEAR`, and adding unit tests.
  - **Which year applies on a given date:** `usTaxYearForDate(date: Date = new Date()): UsTaxYear` maps the UTC calendar year (`String(date.getUTCFullYear())`, matching US Jan 1–Dec 31 tax years) to a key in `US_TAX_YEARS`, falling back to `CURRENT_US_TAX_YEAR` when the date's year isn't defined yet. Calling `calculateUsTakeHome(input)` without `taxYear` defaults to `CURRENT_US_TAX_YEAR`.
- **Inputs & outputs:**
  - Input: `{ gross: number; state: string; taxYear?: UsTaxYear; filingStatus?: UsFilingStatus; retirement401kPct?: number }`. Unrecognised `state` throws or falls back? Throw a clear `Error` on unknown state code (`!isUsStateCode(state)`) so bugs never silently use wrong taxes; clamp `retirement401kPct` to `[0, 100]` (`0` when omitted/NaN/negative), default `filingStatus` to `'single'`.
  - Output (`UsTakeHome`): `{ taxYear, stateCode, stateName, filingStatus, gross, retirement401kPct, retirement401k, federalIncomeTax, socialSecurity, medicare, stateIncomeTax, statePayrollTax, taxes401k, hasLocalIncomeTax, net, netMonthly, marginalRate, sources }`.
  - At `retirement401kPct: 100`, federal and conforming state income taxes drop to `$0`, FICA (`socialSecurity`, `medicare`) and state payroll taxes still calculate on full gross (and PA state income tax still calculates on full gross), and `net` clamps at `Math.max(0, pennies(gross - federalIncomeTax - socialSecurity - medicare - stateIncomeTax - statePayrollTax - retirement401k))`.
- **Coverage:** `shared/utils/usTakeHomePay.ts` is logic-bearing and MUST NOT be added to `coverage.exclude` in `vitest.config.ts`. Unit tests (`shared/utils/tests/usTakeHomePay.spec.ts`) verify every single state (50 + DC) at three salaries against hand-worked figures plus all federal/FICA/401(k) edges (`>= 80%` per-file on all 4 metrics).

### Decision 2: US Geo-Economics Collections, Keys, Sync & Ranking Read Cost

- **Collections & deterministic doc IDs (`CODE_STANDARDS.md` §7):**
  - `us_state_housing`: doc ID `${stateCode.toLowerCase()}-${year}` (e.g. `us-ca-2025`, `us-dc-2025`), storing `{ stateCode, fips, name, year, medianGrossRent, medianHomeValue, source, updatedAt }`.
  - `us_cpi_divisions`: doc ID `${seriesId.toLowerCase()}-${year}` (e.g. `cuur0490sa0-2026`), storing `{ divisionId, divisionName, seriesId, states, year, months: [{ month, index }], updatedAt }`.
  - `us_economic_indicators`: metadata docs `'acs-housing'` and `'bls-cpi'`, storing `{ source, year / latestMonth, count, updatedAt, lastError, lastErrorAt }`, matching `uk_economic_indicators`.
  - All three collections get `allow read, write: if false;` in `firestore.rules` with emulator tests in `tests/firestore.spec.ts`.
- **Credentials & error redaction (`CODE_STANDARDS.md` §9.1–9.2, §9.6):**
  - No Census credential (summary files, §1.1a). Read `config.blsApiKey` via `useRuntimeConfig()`.
  - Pass every caught error through `redactCredentials` (`shared/utils/sanitize.ts`) before logging, storing `lastError`, or emailing alerts.
- **Finding newest ACS year & failing closed:**
  - `syncUsHousing(now)` downloads `acsdt1y<year>-b25064.dat` and `acsdt1y<year>-b25077.dat`, probing `currentUtcYear - 1` down to `currentUtcYear - 3`: on `404` steps back one year; any other non-200 status, or a header without the expected column (`B25064_E001`, `B25077_E001`), throws immediately without touching stored data. Reads the state rows (`GEO_ID` `0400000US<fips>`) and validates all `51` US_STATES (`MIN_US_STATES = 51`) have positive finite integers (ignoring Puerto Rico, `72`).
  - `syncUsCpi(now)` fetches all 9 division series (`2017`..`currentYear`) in one BLS v2 POST request using `blsApiKey`, validates `REQUEST_SUCCEEDED` and `>= MIN_US_CPI_MONTHS` (`12`) per series, groups points by division & year, and writes `us_cpi_divisions` + `us_economic_indicators/bls-cpi`.
  - **Cron integration:** Extend `runEconomicsSync` (`server/utils/economicsSync.ts`) so `GET /api/cron/sync-economics` runs `[syncCpih(), syncRents(), syncHousePrices(now), syncUsHousing(now), syncUsCpi(now)]` independently (`Promise.all` with per-source error capture). One failing source never blocks or rolls back any other source. Update `sendSummaryEmail` in `sync-economics.get.ts` to format `'us-housing'` and `'us-cpi'` results (and check `{ error }` on Resend's response or delegate to `supportAlert`).
- **How many BLS reads `regionsRanking` costs & caching:**
  - Naive per-state `getMicroBaselines('USA', soc, state)` across 51 states would execute `51 × 2 = 102` Firestore queries.
  - Instead, add `getUsOccupationPayByState(soc: string)` in `server/utils/engine/baselines.ts`:
    - Runs **1 query** `.collection('regional_salary_benchmarks').where('country', '==', 'USA').where('id_code', '==', soc)` (~54–108 docs covering all states across years) + **1 query** `.collection('salary_benchmarks').where('country', '==', 'USA').where('id_code', '==', soc)` (to pin to `nationalDoc.year`), using existing equality-only indexes (no composite index needed).
    - Maps each `searchLocation` (`state.name.toLowerCase()`) to `p50`, excluding Puerto Rico/territories and never substituting national pay.
    - Cached 6 hours in `baselines.ts`'s bounded FIFO cache (`BASELINE_CACHE_TTL_MS`), paired with `getAllUsStateRents()` in `server/utils/usEconomics.ts` (1 query on `us_state_housing` for newest year, cached 6 hours).
    - **Cost per ranking:** **3 Firestore queries (~160 doc reads) cold**, **0 reads warm** within 6 hours.

### Decision 3: Shared Economics Types Without UK Field Leakage & Public API Isolation

- **`shared/utils/moneyAndPlace.ts` discriminated union:**
  - Introduce `CountryMoneyAndPlaceReady = UkMoneyAndPlaceReady | UsMoneyAndPlaceReady` discriminated by `country: 'uk' | 'usa'` and `currency: 'GBP' | 'USD'`:
    - `UkMoneyAndPlaceReady` (`country: 'uk'`, `currency: 'GBP'`): keeps existing `UkTakeHomeSummary` (`taxRegion`, `studentLoan`, `pensionPct`, `pensionMethod`, `pensionReliefClaimable`, `assumedNone`, `atTypicalMonthly`) and `UkHousePriceSummary` (`average`, `month`, `ratio`, `withinGuide`, `lenderMax`, `atTypicalRatio`).
    - `UsMoneyAndPlaceReady` (`country: 'usa'`, `currency: 'USD'`): uses `UsTakeHomeSummary` (`monthly`, `taxYear`, `stateCode`, `stateName`, `filingStatus`, `retirement401kPct`, `assumedDefaults`, `taxes401k`, `hasLocalIncomeTax`, `atTypicalMonthly`), `UsRentSummary` (`average`, `year`, `share`, `withinGuide`, `leftAfterRent`, `atTypicalShare`), `UsHomeValueSummary` (`average`, `year`, `ratio`, `atTypicalRatio` — **NO `lenderMax` and NO `withinGuide`**), and `cpiScope: { divisionId: string; divisionName: string; states: string[] } | null`.
  - In `MoneyAndPlaceSummary`:
    - Extend `trailing` house variant for US: `{ kind: 'house'; ratio: number; withinGuide: boolean | null }` (always `null` for US so the UI renders `"Typical home values where you live are {ratio}× your salary."` with no lender multiple).
- **`server/utils/engine/economics.ts` discriminated union:**
  - `EngineEconomics = UkEngineEconomics | UsEngineEconomics`:
    - `UkEngineEconomics`: keeps every existing field (`country: 'UK'`, `regionGss`, `regionName`, `taxRegion`, `cpih`, `rent`, `housePrice`, `atRoleMedian`, `payChangeYoY`, `payYear`) — backward compatible with all UK consumers and `e2e/living-costs.spec.ts`.
    - `UsEngineEconomics`: `country: 'USA'`, `stateCode`, `stateName`, `taxYear`, `hasLocalIncomeTax`, `taxes401k`, `cpi: { divisionName: string; states: string[]; month: string; annualChangePct: number | null } | null`, `rent: { year: number; average: number; stateName: string } | null`, `homeValue: { year: number; average: number; stateName: string } | null`, `atRoleMedian: { annualPay: number; basis: 'regional' | 'national'; takeHomeMonthly: number; rentShareOfTakeHome: number | null; homeValueToEarnings: number | null } | null`, `payChangeYoY`, `payYear`.
    - Zero UK fields (`taxRegion`, `gss`, `cpih`, `lenderMax`) exist on `UsEngineEconomics`.
  - In `server/utils/engine/computeBenchmark.ts`: compute `economics` when `input.includeEconomics && location`: call `computeEconomics` (UK) when `country === 'UK'`, and `computeUsEconomics` (USA) when `country === 'USA'` and `usStateByName(location)` resolves.
  - **Public API `/v1/benchmark` (`server/utils/api/handlers/benchmark.ts`):** Stays 100% UK-only and unchanged (`resolveUkLocation` refuses US locations with `unsupported_country`, `computeBenchmark` is called with `country: 'UK'` and without `includeEconomics`, and `public/benchmarkmyrole-openapi.json` stays untouched so `server/routes/tests/openapi.json.spec.ts` remains green).
  - **9b `server/utils/consumer/jobComparisons.ts`:** Untouched in 10b (`{ supported: false }` for US searches and US residents until 10d).

### Decision 4: Missing Data States & Cross-Country Flows

- **Missing CPI month (October 2025 funding lapse):**
  - In `computePayVsPrices` (`shared/utils/moneyAndPlace.ts`), when `targetMonth` (`previousMonth`, `sinceMonth`, or `latestMonth`) lies strictly inside `[seriesStart, cpiLatest.month]` (`seriesStart < targetMonth < cpiLatest.month`) and `months.get(targetMonth)` is absent:
    - Pick the nearest published point in `points` by absolute calendar-month distance (`|monthsBetween|`), excluding the other endpoint's month when `previousMonth !== latestMonth`, and breaking ties in favour of the **earlier** month (so `2025-10` resolves to `2025-09` when `latestMonth` is `2026-10`, or `2025-11` if the other endpoint is `2025-09`).
    - Expose `startMonthSubstituted` / `endMonthSubstituted` (or `sinceMonthSubstituted` on `no_rise`) alongside the actual `cpihStartMonth` / `cpihEndMonth` and original salary months so `PricesCard.vue` shows a clear note naming both months.
  - Salaries predating `2017-12` return `{ status: 'too_old', seriesStart: '2017-12' }`.
- **No US figures stored yet (before the first sync after merge):** `computeUsEconomics` returns `null` when the state has no rent, no home value and no division CPI stored, so public US salary pages render no Living costs section rather than four empty cards, and the cached HTML never holds one. The account pages (behind `usAccountsEnabled`) show their per-card "No figure" states.
- **State without rent or home value:**
  - On `money-and-place` and `LivingCosts`: `rent: null` / `homeValue: null` renders `"No figure published for this state yet."` without throwing `503`.
  - On `regions-ranking`: a state missing `rent` degrades to unranked at the bottom (`rank: null`, `"No figure"` for `Typical rent`, `–` for `Left after rent` and `Your pay there`) without throwing `503`.
- **Job without a BLS figure:**
  - On `money-and-place` and `LivingCosts`: BLS `microRegional` missing falls back to `microNational` (marked `national: true`, `"across the US"`); if both are absent, `typicalPay: null` / `atRoleMedian: null` omits typical-pay comparison lines without failing.
  - On `regions-ranking`: NEVER falls back to US-wide national pay; any state lacking a BLS figure (`p50 <= 0` or absent) shows `"No figure"`, `–` for `Take-home`, `Left after rent`, and `#`, and sorts unranked at the bottom while retaining `Typical rent`, `Your pay there`, tags, and `Jobs` link.
- **Cross-country combinations:**
  - **Lives & works in US:** full US 10b flow in `USD`.
  - **Lives in US, works in UK:** `money-and-place` computes US living costs in confirmed `USD` with `typicalPay: null` (never mixing UK ASHE `£` into `$`), omits `"Jobs for you"`; `regions-ranking` ranks the 51 US states using `homeSocCode` (or `missing_job_group` prompt if unset).
  - **Lives in UK, works in US (Sam):** UK 9a/9c unchanged in `£`, omits `"Jobs for you"`.
  - **Public salary pages (`SavedSalaryBar` & `useLocationEngine`):**
    - On `/salary/[title]/usa/[state]`: `SectionLivingCostsSection` renders for ALL visitors (signed out or in, even when account switches are off) using path-only typical pay (`single`, `0%` 401(k)).
    - Post-hydration `SavedSalaryBar` & visitor figures render inside `<ClientOnly>` when `consumerAccountsEnabled && (country === 'UK' || usAccountsOn)`:
      - When `homeCountry === pageCountry`: uses `savedProfile.salary` (in `pageCurrency`), saved take-home settings for that country, and saved home living costs alongside page area.
      - When `homeCountry !== pageCountry`: uses `savedProfile.paidSalary` directly if `savedProfile.payCurrency === pageCurrency`, else converts `savedProfile.paidSalary` at today's European Central Bank rate via `GET /api/account/exchange-rate` (naming the rate & date on `SavedSalaryBar`); omits cross-country home living costs and uses default take-home settings for the page's country.
      - Never writes salary to `?compare` or `localStorage`.

### Decision 5: US Take-Home Settings Coexistence (`consumerAccount.ts`, `settings.vue`)

- Add `filingStatus: UsFilingStatus | null` (`'single' | 'head_of_household' | null`) and `retirement401kPct: number | null` to `ConsumerAccountProfile` and `ConsumerProfilePatch`.
- Existing UK fields (`studentLoan`, `pensionPct`, `pensionMethod`) and US fields coexist independently on `consumer_accounts/{uid}`. Moving countries leaves the other country's saved settings intact in Firestore; each country's calculations and `#take-home` UI read the fields matching `homeCountryOf(profile)`.
- Extract/share `normalizePercentage(value)` between `normalizePensionPct` and `normalizeRetirement401kPct` so validation logic is never duplicated (`CODE_STANDARDS` / `code_quality`).
- `DELETE /api/account` recursively removes `consumer_accounts/{uid}`, wiping both sets of settings.

### Decision 6: Exact Wording of Every New State (`[JOSH_WORDING: ...]`)

Mock-up text from `docs/user-login-feature/private/mockups/us-living.html` is used directly (unmarked); every new/adapted string is marked `[JOSH_WORDING: ...]`:

- **Settings (`app/components/Account/UsTakeHomeForm.vue`, `settings.vue`):**
  - Mockup unmarked: `"Take-home settings"` / `"Take-home pay"`, `"Used for take-home on your dashboard, How far your pay goes and salary pages. Take-home uses {state}'s income tax, because that's where you live."`, `"How you file"` (`"Single"`, `"Head of household"`), `"Married filing jointly depends on your partner's income too, so it isn't offered. We work out take-home as if you filed single."`, `"401(k)"`, `"Taken before income tax, not before Social Security and Medicare. Leave it empty if you don't pay into one."`, `"US student loans aren't taken from your pay, so there's no student loan setting here."`, `"Save"`.
  - New errors/state: `"[JOSH_WORDING: Enter a 401(k) percentage between 0 and 100%, or leave it empty.]"`, `"[JOSH_WORDING: Choose Single or Head of household.]"`, `"[JOSH_WORDING: Take-home uses {state}'s income tax, assuming single and no 401(k) when left empty.]"`, `"[JOSH_WORDING: {state} taxes 401(k) contributions, so your 401(k) doesn't lower state income tax here.]"`.
- **How far your pay goes (`MoneyCard.vue`, `living.vue`, `PricesCard.vue`):**
  - Mockup unmarked: `"Take-home"`, `"After federal and {state} income tax, Social Security, Medicare, {payroll} and a {pct}% 401(k). Filing as {status}."`, `"On typical pay for your job in {state} ({typical}) it would be {amount}, {difference} more."`, `"City and county income taxes aren't included."`, `"Rent where you live"`, `"Typical rent in {state}: {amount} a month (Census Bureau, {year})."`, `"Leaves you {amount} a month after rent. On typical pay for your job it would take {pct}%."`, `"Home values where you live"`, `"Typical home value in {state}: {amount} (Census Bureau, {year}). This is what owners say their home is worth, not a sale price."`, `"On typical pay for your job it's {ratio}×."`, `"{previous} ({previousMonth}) → {latest} ({latestMonth}): {nominal}. Prices in the {division} division ({states}) rose {cpih}% over the same months (BLS CPI)."`, `"In {month} money, you now earn about {amount}."`, `"Sources: BLS Occupational Employment and Wage Statistics, Census Bureau American Community Survey, BLS Consumer Price Index, IRS and {state} tax figures. Averages for the whole state, not your street."`, `"These are best estimates worked out from these sources' statistics. Your own results may differ."` (used beside sources on **both UK and US** `/account/living` and `Section/LivingCosts/Section.vue`!).
  - New/adapted `[JOSH_WORDING: ...]`:
    - US MoneyCard home-value subline: `"[JOSH_WORDING: Home value vs pay]"` / `"[JOSH_WORDING: Owner-reported]"` (no lender multiple).
    - US summary house clause: `"[JOSH_WORDING: Typical home values where you live are {ratio}× your salary.]"`.
    - US take-home detail variants (no 401k / assumed defaults / local tax warning): `"[JOSH_WORDING: After federal and {state} income tax, Social Security and Medicare{payroll}. We've assumed single and no 401(k).]"`, `"[JOSH_WORDING: Local income taxes aren't included, so take-home there may be lower.]"`.
    - Missing interior CPI month (e.g. Oct 2025): `"[JOSH_WORDING: No CPI figure was published for {requestedMonth}, so {usedMonth} is used instead.]"`.
    - US `regions-hint` on `/account/living`: `"[JOSH_WORDING: Typical pay for your job, take-home and rent in every state]"`.
- **Where your job goes furthest (`regions.vue`, `Table.vue`):**
  - Mockup unmarked: `"{role} in each state: typical pay, take-home, and what's left after typical rent. Ranked by what's left."`, `"You have {now} a month after rent now. Typical pay for your job leaves more in {count} state(s), led by {region} ({amount})."`, `"State"`, `"City income tax not included"`, `"These are best estimates worked out from BLS, Census Bureau and tax figures. Your own results may differ."`.
  - New/adapted `[JOSH_WORDING: ...]`:
    - Footer adapted for filing status: `"[JOSH_WORDING: Ranked by what typical pay leaves after rent. \"Your pay there\" is what your own take-home would leave after that state's rent, if you could take your job with you. Take-home uses each state's income tax and payroll taxes, your 401(k) and filing status; city and county income taxes aren't included. Each \"Jobs\" link opens a job search there.]"`.
    - No-figure / none-more summary variants for US: `"[JOSH_WORDING: You have {now} a month after rent now. BLS doesn't publish state pay figures for your job.]"`, `"[JOSH_WORDING: Typical rent]"`.
- **Public US salary pages (`LivingCosts/*`, `SavedSalaryBar.vue`):**
  - Mockup unmarked: `"Living costs in {area}"`, `"Home value vs pay"`, `"Prices ({division} division)"`, `"Take-home is for a single filer with no 401(k) unless you're signed in. Sources: BLS, Census Bureau, IRS and state tax figures."`, `"These are best estimates worked out from these sources' statistics. Your own results may differ."`, `"Using your saved salary: {salary}"`.
  - New/adapted `[JOSH_WORDING: ...]`:
    - Signed-in US SavedSalaryBar detail & cross-currency note: `"[JOSH_WORDING: With your 401(k) and filing status, for take-home.]"`, `"[JOSH_WORDING: Converted from {paid} at today's rate, worked out from European Central Bank figures ({rate}, {date}).]"`.
    - US card source datasets: `"[JOSH_WORDING: IRS and {state} tax figures]"`, `"[JOSH_WORDING: Census Bureau ACS 1-year]"`, `"[JOSH_WORDING: BLS CPI-U ({division}) and OEWS]"`.
- **`/data-sources` & `/privacy-policy`:**
  - `/data-sources` `#census-acs`, `#bls-cpi`, `#us-tax-rates`: `[JOSH_WORDING: ...]` describing Census Bureau ACS (`B25064_001E`, `B25077_001E`, yearly, public domain), BLS CPI-U by 9 Census divisions (monthly, Dec 2017 = 100, public domain), and IRS Rev. Proc. 2025-32 / SSA / state revenue & labor departments (each tax year, public domain).
  - `/privacy-policy` US block: `[JOSH_WORDING: ...]` covering `filingStatus`, `retirement401kPct`, and that zero user data is sent to the Census Bureau, BLS, IRS, or state tax sources.

## 3. Risks & Trade-offs

- **51-state tax table accuracy:** Tax changes enacted late in 2025/2026 can differ between summary aggregators and state revenue department instructions; Task 0.1 mitigates this by reading each state's revenue/labor department directly and recording any discrepancy against Tax Foundation 2026 before implementation.
- **October 2025 CPI gap:** Nearest-month substitution keeps real-pay comparisons working across `2025-10` without fabricating an interpolated index, and discloses the exact month substituted.
- **ACS 1-year release lag:** Yearly ACS 1-year estimates publish ~9–10 months after year-end; probing downwards (`currentYear - 1` back 3 years) guarantees the newest available vintage is ingested automatically on the next monthly cron without manual edits.
