<!-- cspell:ignore mockups testid testids amiunderpaid jooble ashe -->

# Design: US Job Comparisons (Phase 10d)

## Context & Governing Constraints

- **Decisions:** `docs/user-login-feature/user-login-feature.md` ("Phase 10: US accounts", "Phase 10 decisions", "10b decisions", "10c decisions", and "10d decisions (Josh, 28 Dec 2026)"). All product decisions in 10d are settled.
- **Reuse, don't duplicate (Josh, 28 Dec 2026):** Extend 9b's existing modules (`resolveAdvertPlace`, `jobComparisons.ts`, `shared/utils/jobComparison.ts`, `useJobComparisons.ts`, `jobComparisonView.ts`, `AmICardRole.vue`, `ComparedSummary.vue`) rather than creating `...Us` twins or parallel helpers. Generalise UK-named helpers (`formatSignedPounds` -> `formatSignedCurrency`) and update callers and tests. Zero new production source files are introduced.
- **Speed (`CODE_STANDARDS.md` §7):** A comparison request reads only the docs needed for the states/regions present in the batch (once per distinct state/region, never a whole Firestore collection) and reuses existing 6-hour (`usEconomics.ts`, `economics.ts`, `baselines.ts`) and 1-hour (`exchangeRates.ts`) server caches.
- **Security & caching (`CODE_STANDARDS.md` §2, §9.3, §9.9):**
  - `/salary/**` (`swr`) and `/jobs/**` SSR HTML remain host-, query-, and user-blind; all personal comparison output renders post-hydration in `<ClientOnly>`.
  - `POST /api/account/job-comparisons` keeps `requireSiteRequest(event)` first, `requireConsumerAccountsEnabled()`, `limitConsumerByIp(event, 'jobComparisons')`, `requireConsumer(event)`, `Cache-Control: private, no-store`, the 200-item cap, and opaque errors.
  - Zero Reed or Jooble calls from comparisons or `/account/*`; nothing about an advert is persisted or logged.
  - `usAccountsActive` (`consumerAccountsEnabled && usAccountsEnabled`) gates US routes on the client (`useJobComparisons.ts`) and is checked in one place on the server (`compareJobsForAccount` in `server/utils/consumer/jobComparisons.ts`).

---

## Decision 1: Placing a US Advert (`shared/utils/usStates.ts` & `server/utils/consumer/resolveAdvertPlace.ts`)

### State Lookup Location

Extend `shared/utils/usStates.ts` (already the single canonical source of the 50 states + DC, excluding territories like `PR`, `GU`, `VI`, `AS`, `MP`) with `usStateByAbbr(abbr: string | null | undefined): UsState | null`:

- Built from the existing `STATES` array (`BY_ABBR` map keyed by uppercase 2-letter USPS code, e.g. `'CA' -> California`, `'DC' -> District of Columbia`).
- Requires exact uppercase 2-letter USPS code after trimming (`/^[A-Z]{2}$/`), so lowercase English words inside advert strings (`"in"`, `"or"`, `"me"`, `"ok"`, `"hi"`, `"ma"`, `"la"`) never falsely match Indiana, Oregon, Maine, Oklahoma, Hawaii, Massachusetts, or Louisiana.

### Extending `resolveAdvertPlace(locationName, country = 'UK')`

Keep the single function `resolveAdvertPlace(locationName: string | null | undefined, country: 'UK' | 'USA' = 'UK'): AdvertPlace` in `server/utils/consumer/resolveAdvertPlace.ts`:

1. Share the outer pipeline across both countries:
   - Empty/whitespace input -> `{ kind: 'unresolved' }`.
   - Split on `SEPARATORS` (`[,/()|;]|\s[-–—]\s`).
   - Run the country-specific place resolver; if a place resolves, return `{ kind: 'region', region: { gss, name } }` (place always wins over remote/hybrid words, matching 9b).
   - Otherwise, check `REMOTE.test(whole)` -> `{ kind: 'remote' }` or `{ kind: 'unresolved' }`.
2. US place resolution (`resolveUsPlace(whole)`):
   - Handle Washington, DC explicitly before state names so `"Washington, DC"`, `"Washington DC"`, `"Washington, D.C."`, or `"Washington, DC, United States"` resolve to `US-DC` (`District of Columbia`), never Washington state (`US-WA`): match `/\bwashington[,\s]+d\.?c\.?\b/i` or bare `/^d\.?c\.?$/i` -> `usStateByCode('US-DC')`.
   - Split into tokens `[...parts.reverse(), whole]` (checking right-to-left so `"City, ST"` hits `ST` before any city name like `"New York"` or `"Kansas City"`):
     - Try `usStateByAbbr(token)` (strict uppercase 2-letter USPS code) first.
     - Then try `usStateByName(token)` (case-insensitive full state name or `"District of Columbia"`).
   - `"United States"`, `"USA"`, `"US"`, `"Nationwide"`, `"San Juan, PR"`, `"Puerto Rico"`, `"Guam"`, `"US Virgin Islands"` match neither `usStateByAbbr` nor `usStateByName` and fall through to `REMOTE.test(whole)` -> `{ kind: 'remote' }` when remote, else `{ kind: 'unresolved' }`.

---

## Decision 2: Pay Period, Hourly Full-Time Normalization & Weekly Pay Fix

### Weekly Pay Fix (`server/utils/jooble.ts`)

- In `shared/utils/jobComparison.ts` (tested in `jobComparison.spec.ts`, unlike coverage-excluded `market-data.ts`), add `detectSalaryPeriod(rawSalary: unknown): SalaryPeriod | null` (`'hour' | 'week' | 'month' | 'year'`), returning:
  - `'month'` when `str.includes('month')` or `/\bmo\b/.test(str)`
  - `'week'` when `str.includes('week')` or `/\bwk\b/.test(str)`
  - `'hour'` when `str.includes('hour')` or `/\bhr\b/.test(str)`
  - `'year'` otherwise when numbers exist (or `null` when empty/unpriced).
- In `shared/utils/market-data.ts` (types-only, excluded from Vitest coverage), add:
  ```ts
  export type SalaryPeriod = 'year' | 'month' | 'week' | 'hour';
  ```
  and optional `salary_period?: SalaryPeriod;` on `JobListing`.
- Update `parseJoobleSalary(salaryStr, jobType)` in `server/utils/jooble.ts` to use `detectSalaryPeriod(raw)` and return `{ min, max, raw, period }`:
  - `period === 'month'` -> multiply `min` and `max` by `12`.
  - `period === 'week'` -> multiply `min` and `max` by `52`.
  - `period === 'hour'` -> multiply `min` and `max` by `jobType === 'part-time' ? 1040 : 2080`.
- Update `processJoobleData` to set `salary_period: parsedSalary.period` on each mapped `JobListing` when `parsedSalary.period` is non-null.
- **Public US page effect:** Without wiping `market_jobs_cache` (respecting the 100/day Jooble key limit), newly fetched weekly Jooble adverts (`"$2,946.43 per week"` -> `$153,214.36/yr`) now pass `filterSanitySalaries` and sort/aggregate accurately in `buildTieredJobResponse` (`mean`, `histogram`, `percentiles`, `sampleSize`), guest sorts (`Highest Salary`, `Lowest Salary`), the `/salary` carousel, and the benchmark engine's live percentile, while preserving `raw_salary` for card display.

### Pay Period & Hourly Full-Time Comparison

- Entries cached before 10d lack `salary_period` and may hold un-multiplied weekly values. They stay servable, are compared as stored and get no hourly note. No legacy handling is added: cached adverts live at most 7 days (`server/utils/marketCachePolicy.ts`, `liveCachePrimaryTtlDays`), and US accounts stay off in production for longer, so none survive to go-live.
- In `app/composables/useJobComparisons.ts`, each `JobComparisonItem` carries `salaryPeriod: listing.salary_period ?? null` and `contractTime: listing.contract_time ?? null`.
- In `server/utils/consumer/jobComparisons.ts`, `parseJobComparisonRequest` validates these optional fields (`salaryPeriod` in `'year' | 'month' | 'week' | 'hour' | null`, `contractTime` bounded string).
- Before calling `computeAdvertComparison`, `compareJobsForAccount` doubles `salaryMin`/`salaryMax` when `item.salaryPeriod === 'hour' && item.contractTime === 'part-time'` (`1040`h → `2080`h full-time yearly pay), and passes `isHourly: item.salaryPeriod === 'hour'`, so `hourlyRate = isHourly ? advertPayRaw / 2080 : null` (in `advertCurrency`, after the doubling) and `<AmICardRole>` displays `[JOSH_WORDING: From {rate} an hour, full-time]` (e.g. `"From $25 an hour, full-time"`).

---

## Decision 3: Server Orchestration, Switch Gating & Speed (`server/utils/consumer/jobComparisons.ts`)

1. **Single switch check:** Inside `compareJobsForAccount(account, request)`:
   ```ts
   const homeCountry = homeCountryOf(account);
   const requestCountry: ConsumerCountry = request.country === 'USA' ? 'usa' : 'uk';
   if (
     (requestCountry === 'usa' || homeCountry === 'usa') &&
     !usAccountsActive(useRuntimeConfig().public)
   ) {
     return { supported: false };
   }
   ```
   Wait: note that in 9b/10a, Sam (`country: 'usa'`, `homeLocationGss: 'E12000002'`, `homeCountry: 'uk'`) could exist only when US accounts are active, so gating `requestCountry === 'usa' || homeCountry === 'usa'` behind `usAccountsActive` keeps US completely inert when `usAccountsEnabled` is `false` (and when `account.country === 'usa'` on a UK request with `usAccountsActive` false, `place` already uses `saved.living` cleanly, or if `usAccountsEnabled` is off, US accounts aren't live anyway). Let's check existing test in `jobComparisons.spec.ts` ("compares from home for someone living in the UK and working in the US"): in that test we stub `useRuntimeConfig` with `usAccountsEnabled: true` alongside a dedicated test verifying `usAccountsEnabled: false` returns `{ supported: false }` for US searches and US residents!
2. **SOC validation & resolution:**
   - `parseJobComparisonRequest` validates `soc` using `isValidSocCode(soc, input.country === 'USA' ? 'usa' : 'uk')` (`^\d{4}$` for UK, `^\d{2}-\d{4}$` for USA).
   - `searchedSoc(request)` calls `resolveRole({ country: request.country, title: request.title, soc: request.soc ?? undefined })` once per page (when `!request.socResolved`), passing `request.country`.
3. **Batched, cached data reads (never whole collections):**
   - **Rents:**
     - `rentRegions` collects `[place.living.gss, place.living.name]` plus every unique `advertPlace.region` from the batch.
     - For each unique key in `rentRegions`, read `getUsGeoEconomics(gss)` when `gss` is a US state (`isUsStateCode(gss)` -> 1 cached state housing query) or `getGeoEconomics(name)` when UK (1 cached region read). Note: when `homeCountry !== requestCountry`, `place.living` uses `homeCountry`'s reader and `advertRegions` use `requestCountry`'s reader!
   - **Typical pay:**
     - For remote adverts (`placeKind === 'remote'`): `remoteTypicalRegion` is `saved.work` if `saved.work` belongs to `requestCountry`, else `saved.living` if `saved.living` belongs to `requestCountry`, else national sentinel `{ gss: '__national__', name: '' }`.
     - For each unique key in `typicalRegions` (advert states/regions + `remoteTypicalRegion` when needed), call `typicalPayForUs(soc, name)` when `requestCountry === 'usa'` or `typicalPayFor(soc, gss)` when `requestCountry === 'uk'`. Both read only that occupation + area and cache for 6 hours.
   - **Exchange rate (`homeCurrency !== requestCurrency`):**
     - Call `await getLatestExchangeRate()` (`server/utils/exchangeRates.ts`, 1h cache) once when `homeCurrency !== requestCurrency`.
     - If no rate exists (ECB outage and stored rate > 7 days old), `getLatestExchangeRate()` throws opaque HTTP `503` (`Exchange rate data temporarily unavailable.`), which `defineConsumerHandler` passes to the client. `useJobComparisons` catches it and sets `status: 'error'` / `active: false`, leaving adverts in their normal plain state (never mixing currencies).
   - **Override salary currency:**
     - On `/salary/...`, `overrideSalary` arrives from `SavedSalaryBar` in `requestCurrency` (`GBP` on `/salary/.../uk/...`, `USD` on `/salary/.../usa/...`). When `homeCurrency !== requestCurrency` and `request.overrideSalary` is present, convert `overrideSalary` from `requestCurrency` to `homeCurrency` at `rate.usdPerGbp` so all comparison arithmetic stays in `homeCurrency`.

---

## Decision 4: Unified Comparison Math (`shared/utils/jobComparison.ts`)

Extend `computeAdvertComparison` (one function, no `...Us` twin):

1. **Currencies & conversion:**
   - `baseline` carries `homeCountry: ConsumerCountry`, `homeCurrency: Currency`, `filingStatus?: UsFilingStatus | null`, `retirement401kPct?: number | null`.
   - `input` carries `advertCountry: ConsumerCountry`, `advertCurrency: Currency`, `usdPerGbp?: number | null`, `isHourly?: boolean`, `remoteTypicalKey?: string`.
   - `toHome(amount, fromCurrency)` returns `amount` when `fromCurrency === baseline.homeCurrency`, else `convertCurrency(amount, fromCurrency, baseline.homeCurrency, usdPerGbp)`.
2. **Move classification (`isMove`):**
   - `unresolved` -> `isMove = null`.
   - `remote` -> `isMove = false` (`"No move: same rent"`).
   - `region` when `advertCountry === homeCountry` -> `isMove = advertRegion.gss !== work.gss && advertRegion.gss !== living.gss` (same as 9b).
   - `region` when `advertCountry !== homeCountry` -> `isMove = true` **always** (`"If you moved to {regionName}"`), even if a cross-border user works remotely for that place, because they live in the other country (`homeCountry`) and moving to the advert's place changes their tax system and rent.
3. **Take-home calculation (`netMonthlyFor`):**
   - Target country for the advert is `advertCountry` when `isMove === true`, else `homeCountry` (for no-move/remote, or same-country unresolved).
   - **Cross-country unresolved (`advertCountry !== homeCountry && placeKind === 'unresolved'`):** We do not know which US state or UK tax region (`rUK`/`scotland`) applies, so `takeHomeDiffMonthly` is `null` with `takeHomeReason: 'unplaced'` (card band shows `'–'` with neutral tone and the unplaced reason), while `payDiffAnnual` still compares converted advert pay vs user salary.
   - **Settings used:** When the target country matches `homeCountry`, use the user's saved settings for that country (`studentLoan`/`pensionPct`/`pensionMethod` for UK; `filingStatus`/`retirement401kPct` for US). When moving to the other country (`targetCountry !== homeCountry`), use the user's saved take-home settings for that country, through one shared helper `takeHomeSettingsFor(profile, country)` in `shared/utils/moneyAndPlace.ts`: the set saved for that country (UK student loan, pension % and method; US filing status and 401(k) %), with the home country's retirement percentage filling an empty one (UK `pensionPct` ↔ US `retirement401kPct`), filing status `single` when none is saved, and no UK student loan unless one is saved (Josh, 28 Dec 2026: their own saving carries across, so the other country's take-home isn't flattered). The salary page's other-country take-home (`savedSettingsFor`/`savedUsSettings`) switches from the page's defaults to the same helper, so `SavedSalaryBar`, `SectionLivingCosts` and the job cards agree.
   - Convert `advertNetMonthly` from `targetCurrency` to `baseline.homeCurrency`, then `takeHomeDiffMonthly = advertNetMonthlyHome - currentNetMonthlyHome`.
4. **After rent & Typical pay:**
   - When `isMove === true`, convert `advertRent` from `advertCurrency` to `homeCurrency`, `currentRent` is already in `homeCurrency`, and `afterRentDiffMonthly = (advertNetMonthlyHome - advertRentHome) - (currentNetMonthlyHome - currentRentHome)` (`'no_rent'` if either rent is missing).
   - `typicalAnnual` and `typicalDiffAnnual`: look up `typicalByRegion[typicalKey]`, convert `typicalAnnual` from `advertCurrency` to `homeCurrency`, and compute `typicalDiffAnnual = advertPayHome - typicalAnnualHome`.
   - Existing `ComparisonReason` union (`'unplaced' | 'no_rent' | 'no_match' | 'no_figure'`) covers every missing figure without adding new values.

---

## Decision 5: UI, `"Jobs for you"`, i18n & Privacy Policy

1. **Composable (`app/composables/useJobComparisons.ts`):**
   - `eligible()` returns `true` for `'UK'` when `consumerAccountsEnabled === true`, and for `'USA'` when `usAccountsActive(config.public)` is `true` (and `!!user.value`).
   - Replace hardcoded `SOC_CODE` regex with `isValidSocCode(pageSoc, routeCountry === 'USA' ? 'usa' : 'uk')`.
   - Key `match` by `country` as well as `title` and `inputSoc`.
   - Expose `currency`, `advertCurrency`, and `rate` on `JobComparisonBaseline`.
2. **Card & Summary (`app/helpers/jobComparisonView.ts`, `AmICardRole.vue`, `ComparedSummary.vue`, `salary/[title]/[country]/[[location]].vue`):**
   - Rename `formatSignedPounds` -> `formatSignedCurrency(value, currency)` using `formatCurrency` + `displayNumber`.
   - `advertCardFigures` formats comparison figures in `comparison.homeCurrency`, adds `typical-us` alongside `typical-uk`, adds `unplaced-us` (`"Can't place this advert in a state"`) when `advertCountry === 'usa'`, formats `hourlyNote` (`"From $25 an hour, full-time"`) in `comparison.advertCurrency` when `hourlyRate !== null`, and supports `band.value = '–'` with `band.tone = 'missing'` when `takeHomeDiffMonthly === null`.
   - `AmICardRole.vue` renders `figures.hourlyNote` cleanly (`data-testid="role-hourly-note"`) inside the `Pay` row.
   - `SectionJobsComparedSummary.vue` formats `baseline.salary`, `biggestPayRise`, and `mostAfterRent` in `baseline.currency` and renders the ECB rate line (`data-testid="jobs-compared-rate"`) when `baseline.rate` is present.
   - `app/pages/salary/[title]/[country]/[[location]].vue` renders the same ECB rate line (`data-testid="salary-jobs-rate"`) inside `<ClientOnly>` above the job carousel when `comparedJobs.active.value && comparedJobs.baseline.value?.rate` is present.
3. **`"Jobs for you"` (`MoneyCard.vue` & `app/pages/account/living.vue`):**
   - Remove the `"until 10d"` comments and guards. Enable `jobsRoute = buildConsumerJobsRoute(profile.value)` whenever `ready` / `shown` is present and `profile.value?.country === 'uk' || usAccountsActive(config)` (covering Maya in California -> `/jobs/software-developer/usa/california`, Sam working in California -> `/jobs/software-engineer/usa/california`, and US-living UK-working -> `/jobs/.../uk/...`).
4. **i18n & Privacy Policy (`app/pages/privacy-policy.vue`, `i18n/locales/{en-GB,en-US}/*.json`):**
   - Keep `en-GB` and `en-US` in lockstep, marking new wording with `[JOSH_WORDING: ...]`.
   - In `app/pages/privacy-policy.vue`, use `usAccountsOn ? 'privacy-policy.consumers.body.11-us' : 'privacy-policy.consumers.body.11'` so US wording appears only when `usAccountsActive` is `true`, disclosing server-side reading of saved salary, regions/states, UK/US take-home settings, and ECB rate conversion on UK and US salary pages and job-advert comparisons—and confirming nothing personal is sent to Reed, Jooble, or any other job site, put in cached pages or links, or tracked.

## Risks / Trade-offs

- **Weekly pay before the fix:** entries cached before 10d keep un-multiplied weekly `salary_min`/`salary_max` on public US pages until they expire (at most 7 days), rather than purging the cache and spending the 100/day Jooble quota. Signed-in comparisons aren't adjusted for them: US accounts stay off in production for longer than the cache lives.
- **Cross-country `"Try another figure"`:** Typing a figure in the page's currency on another country's salary page converts at today's ECB rate to `homeCurrency` for advert comparisons; because it is visit-only and clearly labelled on `SavedSalaryBar`, this matches 10a/10b's conversion model.
