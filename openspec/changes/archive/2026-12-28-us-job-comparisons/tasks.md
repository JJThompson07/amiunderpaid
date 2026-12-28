<!-- cspell:ignore mockups testid testids amiunderpaid jooble ashe -->

# Tasks: US Job Comparisons (Phase 10d)

## 1. Shared State Lookup, Pay Period & Generalised Comparison Math

- [x] 1.1 Extend `shared/utils/usStates.ts` with `usStateByAbbr` and verify territories stay excluded
  - Add `usStateByAbbr(abbr: string | null | undefined): UsState | null` backed by the existing `STATES` table (requiring exact uppercase 2-letter USPS code so lowercase words like `"in"`, `"or"`, `"me"` never match).
  - Update `shared/utils/tests/usStates.spec.ts` to cover valid USPS abbreviations (`CA`, `DC`, `NY`), lowercase/invalid strings, and excluded territories (`PR`, `GU`, `VI`, `AS`, `MP`), confirming ≥80% per-file coverage.

- [x] 1.2 Add `SalaryPeriod` to `shared/utils/market-data.ts` and `detectSalaryPeriod` to `shared/utils/jobComparison.ts`
  - Add `export type SalaryPeriod = 'year' | 'month' | 'week' | 'hour';` and `salary_period?: SalaryPeriod` on `JobListing` in `shared/utils/market-data.ts` (keep types-only, no executable logic in coverage-excluded `market-data.ts`).
  - Add `detectSalaryPeriod(rawSalary: unknown): SalaryPeriod | null` in `shared/utils/jobComparison.ts` detecting `'month'`, `'week'` (`week`, `weekly`, `wk`), `'hour'` (`hour`, `hourly`, `hr`), or `'year'` (or `null` when empty/unpriced).

- [x] 1.3a Add `takeHomeSettingsFor(profile, country)` to `shared/utils/moneyAndPlace.ts`
  - Returns the take-home settings for `'uk'` or `'usa'`: the set saved for that country (UK `studentLoan`, `pensionPct`, `pensionMethod`; US `filingStatus`, `retirement401kPct`), with the home country's retirement percentage filling an empty one (UK `pensionPct` ↔ US `retirement401kPct`), filing status `single` when none is saved, and no UK student loan unless one is saved (Josh, 28 Dec 2026).
  - Use it wherever take-home settings are chosen for a country: the job comparisons (1.3) and the salary page (3.3). Don't copy the rule anywhere else.
  - Extend `shared/utils/tests/moneyAndPlace.spec.ts`: home country, other country with and without its own saved set, empty percentages both ways, no filing status, no student loan; ≥80% per-file coverage.

- [x] 1.3 Generalise `computeAdvertComparison` in `shared/utils/jobComparison.ts` for UK, US, cross-country ECB conversion, and hourly pay
  - Extend `ComparisonBaseline` (`homeCountry`, `homeCurrency`, `filingStatus`, `retirement401kPct`), `AdvertComparisonInput` (`advertCountry`, `advertCurrency`, `usdPerGbp`, `isHourly`, `remoteTypicalKey`), and `AdvertComparison` (`homeCurrency`, `advertCurrency`, `advertCountry`, `hourlyRate`, `takeHomeDiffMonthly: number | null`, `takeHomeReason: ComparisonReason | null`).
  - Update `computeAdvertComparison` so:
    - Same-country adverts keep 9b's `isMove` rule (`advertRegion.gss !== work.gss && advertRegion.gss !== living.gss`); placed other-country adverts (`advertCountry !== homeCountry`) always set `isMove = true`; remote adverts set `isMove = false`.
    - `netMonthlyFor` routes `'uk'` to `calculateTakeHome` and `'usa'` to `calculateUsTakeHome` (using `takeHomeSettingsFor(profile, targetCountry)` for both the home country and a cross-country move), then converts to `homeCurrency` via `convertCurrency`.
    - Unplaced cross-country adverts (`advertCountry !== homeCountry && placeKind === 'unresolved'`) set `takeHomeDiffMonthly: null` with `takeHomeReason: 'unplaced'` while still computing `payDiffAnnual` in `homeCurrency`.
    - Rents and typical pay convert from `advertCurrency` to `homeCurrency` at `usdPerGbp`, keeping existing `ComparisonReason` values (`'unplaced' | 'no_rent' | 'no_match' | 'no_figure'`).
    - Hourly adverts compute `hourlyRate = advertPayRaw / 2080` in `advertCurrency`.
  - Extend `shared/utils/tests/jobComparison.spec.ts` to cover `detectSalaryPeriod`, US same-state/move/remote/unplaced comparisons, cross-country UK-resident-on-US and US-resident-on-UK moves, cross-country unplaced adverts, remote with cross-country work place, hourly pay, and ≥80% per-file coverage.

## 2. Server Jooble Weekly Fix, US Place Resolution & Comparison Endpoint

- [x] 2.1 Fix weekly pay in `parseJoobleSalary` and set `salary_period` in `processJoobleData` (`server/utils/jooble.ts`)
  - Update `parseJoobleSalary` to use `detectSalaryPeriod`, multiply weekly pay (`week`, `weekly`, `wk`) by `52`, and return `period`.
  - Update `processJoobleData` to set `salary_period` on mapped `JobListing` objects when `period` is non-null.
  - Extend `server/utils/tests/jooble.spec.ts` with tests for weekly salary strings (`"$2,946.43 per week"`, `"$1,200 weekly"`, `"$800/wk"`), `salary_period` output, and `buildTieredJobResponse` inclusion of annualised weekly salaries (verifying ≥80% per-file coverage).

- [x] 2.2 Generalise `resolveAdvertPlace` in `server/utils/consumer/resolveAdvertPlace.ts` for UK and US
  - Add `country: 'UK' | 'USA' = 'UK'` parameter to `resolveAdvertPlace`, sharing the separator-splitting and remote-detection pipeline across both countries.
  - Implement US resolution (`usStateByAbbr`, `usStateByName`, explicit `Washington DC` / `Washington, D.C.` -> `US-DC` check before Washington state, right-to-left token checking on `City, ST` so city names never shadow `ST`).
  - Leave `"United States"`, `"USA"`, territories (`Puerto Rico`, `San Juan, PR`, `Guam`, `US Virgin Islands`), and unrecognised strings unresolved (`{ kind: 'unresolved' }`), and keep `"Remote"` / `"Remote, US"` as `{ kind: 'remote' }`.
  - Extend `server/utils/consumer/tests/resolveAdvertPlace.spec.ts` covering `City, ST`, full state names, `Washington DC` / `Washington, D.C.` vs `Washington`, hybrid+city, territories, `United States`, `Remote`, and ≥80% per-file coverage.

- [x] 2.3 Generalise `parseJobComparisonRequest`, `searchedSoc`, and `compareJobsForAccount` in `server/utils/consumer/jobComparisons.ts`
  - Update `parseJobComparisonRequest` to validate `soc` with `isValidSocCode(soc, input.country === 'USA' ? 'usa' : 'uk')` and validate optional item fields `salaryPeriod` and `contractTime`.
  - Update `searchedSoc` to call `resolveRole({ country: request.country, title: request.title, soc: request.soc ?? undefined })`.
  - Update `compareJobsForAccount`:
    - Check `usAccountsActive(useRuntimeConfig().public)` in this single server location when `requestCountry === 'usa' || homeCountry === 'usa'`, returning `{ supported: false }` when false.
    - Deduplicate rent reads (`getUsGeoEconomics(stateCode)` for US states, `getGeoEconomics(name)` for UK regions) and typical-pay reads (`typicalPayForUs(soc, stateName)` for US, `typicalPayFor(soc, gss)` for UK) once per distinct state/region in the request (never reading a whole collection).
    - Fetch `await getLatestExchangeRate()` only when `homeCurrency !== requestCurrency` (if unavailable, let `getLatestExchangeRate()`'s opaque HTTP `503` propagate cleanly); convert `request.overrideSalary` from `requestCurrency` to `homeCurrency` when present.
    - Double part-time hourly adverts (`item.salaryPeriod === 'hour' && item.contractTime === 'part-time'` -> `× 2` to 2,080h full-time). Entries cached before 10d (no `salary_period`) are compared as stored, with no special handling (cached adverts live at most 7 days, and US accounts stay off for longer).
    - Include `currency`, `advertCurrency`, and `rate` in `you` (`JobComparisonBaselineView`).
  - Update `server/utils/consumer/tests/jobComparisons.spec.ts` (replace old "US searches not supported" expectations with US & cross-country coverage, `usAccountsEnabled: false` gating, `2018` SOC validation, single-read-per-state batching, ECB conversion, opaque 503 when rate is unavailable, part-time hourly doubling, other-country take-home through `takeHomeSettingsFor`) and `server/api/account/tests/jobComparisons.spec.ts` (verify 503 on missing rate and US request pass-through).

## 3. Client Composable, Generalised View Helpers, Cards & `"Jobs for you"`

- [x] 3.1 Generalise `useJobComparisons` (`app/composables/useJobComparisons.ts`) for US routes and pay period
  - Update `eligible()` to enable US routes when `usAccountsActive(config.public)` is `true` (keeping `consumerAccountsEnabled` for UK).
  - Replace hardcoded `SOC_CODE` check with `isValidSocCode(pageSoc, routeCountry === 'USA' ? 'usa' : 'uk')` and include `country` in the cached `match` key.
  - Send `salaryPeriod: listing.salary_period ?? null` and `contractTime: listing.contract_time ?? null` on each item.
  - Extend `JobComparisonBaseline` with `currency`, `advertCurrency`, and `rate`.
  - Update `app/composables/tests/useJobComparisons.spec.ts` (replace old US `'off'` expectation with `usAccountsEnabled: true` vs `false`, US SOC codes, `salaryPeriod` / `contractTime` on listings with and without `salary_period`, and error fallback when ECB 503 occurs).

- [x] 3.2 Generalise `app/helpers/jobComparisonView.ts` (`formatSignedPounds` -> `formatSignedCurrency`, `advertCardFigures`)
  - Rename `formatSignedPounds` to `formatSignedCurrency(value: number, currency: Currency)` using `formatCurrency` and `displayNumber` (updating all callers: `jobComparisonView.ts`, `ComparedSummary.vue`, `jobComparisonView.spec.ts`).
  - Update `advertCardFigures` to format `band`, rows, `pay-note`, and `typicalAnnual` in `comparison.homeCurrency`, handle `takeHomeDiffMonthly === null` (`band.value = '–'`, `tone = 'missing'`, `reason`), select `typical-us` vs `typical-uk` from `comparison.advertCountry`, select `reason.unplaced_us` vs `reason.unplaced` when `advertCountry === 'usa'`, and populate `hourlyNote` (`"From $25 an hour, full-time"` formatted cleanly in `comparison.advertCurrency` when `hourlyRate !== null`).
  - Update `app/helpers/tests/jobComparisonView.spec.ts` to cover USD, GBP, cross-country conversions, hourly note (whole and fractional cents), `"Typical in the US"`, and missing band `'–'`, achieving ≥80% per-file coverage.

- [x] 3.3 Update `AmICardRole.vue`, `SectionJobsComparedSummary.vue`, and `app/pages/salary/[title]/[country]/[[location]].vue`
  - Update `app/components/AmI/Card/Role.vue` to render `figures.hourlyNote` (`data-testid="role-hourly-note"`) and support `figures.band.tone === 'missing'` (`–` + `figures.band.reason`), keeping Screen 4's exact card layout with no extra charts, tags, or badges.
  - Update `app/components/Section/Jobs/ComparedSummary.vue` to format `baseline.salary`, `biggestPayRise`, and `mostAfterRent` using `formatCurrency` / `formatSignedCurrency` in `baseline.currency`, and render the ECB attribution line (`data-testid="jobs-compared-rate"`) using `rateForDisplay` and `formatShortDate` whenever `baseline.rate` is present.
  - Update `app/pages/salary/[title]/[country]/[[location]].vue` to render the ECB attribution line (`data-testid="salary-jobs-rate"`) inside `<ClientOnly>` above the job carousel whenever `comparedJobs.active.value && comparedJobs.baseline.value?.rate` is present, keeping `/salary/**` SSR HTML user- and query-blind.
  - In the same page, switch the other-country take-home from the page's defaults to `takeHomeSettingsFor(profile, pageCountry)` (`savedSettingsFor` and `savedUsSettings`, plus whatever feeds `SectionResultsSavedSalaryBar` and `SectionLivingCosts` the UK settings), so a UK resident on a US page and a US resident on a UK page see take-home with their own saving carried across, matching the job cards. Add an e2e check that a UK resident with a 5% pension sees a US salary page's take-home with a 5% 401(k) (no test expects the old defaults today; checked 28 Dec 2026).
  - Update `app/components/AmI/Card/tests/Role.spec.ts` to verify USD cards, hourly full-time note, missing `'–'` band, and unchanged guest/salary-less rendering.

- [x] 3.4 Enable `"Jobs for you"` for US users on `AccountDashboardMoneyCard.vue` and `app/pages/account/living.vue`
  - Remove the `"until 10d"` comments and UK-only guards in `app/components/Account/Dashboard/MoneyCard.vue` and `app/pages/account/living.vue` so `jobsRoute = buildConsumerJobsRoute(profile.value)` renders whenever `ready` / `shown` is ready and `profile.value?.country === 'uk' || usAccountsActive(config)` (covering US workers, UK workers, and cross-country profiles).
  - Verify `buildConsumerJobsRoute` (`app/helpers/utility.ts`) and `app/helpers/tests/utility.spec.ts` cover US state routes (`/jobs/software-developer/usa/california`, `/jobs/.../usa/district-of-columbia`).

## 4. i18n, Privacy Policy & Unit Verification

- [x] 4.1 Add i18n keys in `en-GB` and `en-US` in lockstep and extend Privacy Policy disclosure
  - Update `i18n/locales/en-GB/card.json` and `i18n/locales/en-US/card.json` in lockstep: add `card.role.compare.typical-us`, `card.role.compare.hourly-note`, and `card.role.compare.reason.unplaced_us` marked `[JOSH_WORDING: ...]`.
  - Update `i18n/locales/en-GB/sections.json` and `i18n/locales/en-US/sections.json` in lockstep: add `sections.jobs.compared.rate` (with currency names `GBP`/`USD`) marked `[JOSH_WORDING: ...]`.
  - Update `i18n/locales/en-GB/privacy-policy.json`, `i18n/locales/en-US/privacy-policy.json`, and `app/pages/privacy-policy.vue`: add `privacy-policy.consumers.body.11-us` (`[JOSH_WORDING: ...]`, escaping any `@` as `{'@'}`) and render `usAccountsOn ? 'privacy-policy.consumers.body.11-us' : 'privacy-policy.consumers.body.11'` so US wording appears only when `usAccountsActive` is `true` while `body.11` stays UK-only when off.
  - Update `app/pages/tests/privacy-policy.spec.ts` to assert `body.11` when `usAccountsEnabled` is `false` and `body.11-us` when both switches are `true`.

## 5. E2E Tests & Final Verification

- [x] 5.1 Extend Playwright E2E tests in `e2e/jobs-and-salary-pages.spec.ts` (mocked endpoints only)
  - Update the existing `'a US salary page uses the saved salary in dollars signed in'` assertion (`mocks.bodies` now receives the `POST /api/account/job-comparisons` request when `usAccountsEnabled` is `true`, while staying `0` when `usAccountsEnabled` is `false`).
  - Add E2E tests (desktop `1280x800` and phone `390x844`, declining the cookie banner, aborting Google Analytics/GTM requests, checking zero horizontal overflow and clean URLs):
    - Signed-in US user (Maya, California, `$142,000`, `single`, `5%` 401(k)) on `/jobs/software-developer/usa/california`: `City, ST`, state name, `Washington DC` -> DC, `Remote` -> `"No move: same rent"`, `"United States"` & `"San Juan, PR"` -> `–`, hourly advert (`$60 / hour` -> `"From $60 an hour, full-time"`), `"Compared with you"` summary in `$`, filters (`All`, `Pays more`, `No move`, `Worth a move`), and sorts (`Relevance`, `Most money left after rent`, `Biggest pay rise`, `Newest` with salary-less last).
    - Signed-in US user on `/salary/software-developer/usa/california`: `SavedSalaryBar` + Jooble carousel cards with four-figure comparisons in `$`, and `"Try another figure"` recalculating both without touching the URL.
    - Cross-country comparisons (UK resident on `/jobs/.../usa` and `/salary/.../usa`, and US resident on `/jobs/.../uk`): advert counts as a move in home currency with ECB rate & date line, cross-country unplaced shows `–` band, and 503 missing-rate falls back to plain guest cards.
    - `"Jobs for you"` on Maya's `/account/living` and `/account` `MoneyCard` linking to `/jobs/software-developer/usa/california`, and US comparisons staying `'off'` when `usAccountsEnabled` is `false` via `switchUsAccountsOff`.

- [x] 5.2 Run full quality gate (`pnpm test:verify`), Antigravity PR review, and archive OpenSpec change
  - Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage` with ≥80% per-file across all 4 metrics, `pnpm test:e2e`, `pnpm test:rules`) and resolve any failures.
  - Run `agy-pr-review -p -b main`, verify any findings against the code, fix real critical/improvement findings in dedicated commits, re-run `pnpm test:verify`, and confirm `[APPROVE AND MERGE]`.
  - Archive and sync specs (`pnpm dlx @fission-ai/openspec archive us-job-comparisons --yes`) in the same PR (no post-merge rollout steps exist), run `pnpm test:verify`, and confirm clean git status.
