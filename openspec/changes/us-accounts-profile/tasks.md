<!-- cspell:ignore mockups testid testids unscored amiunderpaid XUDLUSS iadb boeapps optgroup ccpa cpra uncomputable workRegionGss homeRegionGss payCurrency paidSalary homeSocCode homeMatchedRole salaryConversion usdPerGbp payBarLayout AmIChartBenchmarkBar googletagmanager mockup eurofxref csvdata upserting unclamped -->

# Tasks: US Accounts Profile, Cross-Currency Pay Check & Dashboard (Phase 10a)

> **Delivery:** one PR on `feat/us-accounts-profile` (cut from `docs/10-decisions`, shipping its 5 Phase 10 doc commits) into `main`, with zero production data writes or migrations. Execute Sections **0–9** in order.

## 0. Pre-Flight & Standards Setup (`CODE_STANDARDS.md` §10)

- [x] 0.1 Confirm the live ECB Data Portal response for `EXR/D.USD+GBP.EUR.SP00.A` (`format=csvdata`: `KEY`, `TIME_PERIOD`, `OBS_VALUE` columns; working-day cadence; no rows on weekends and TARGET closing days), re-read the ECB's reuse terms (cite the ECB, state the modification), and confirm zero user data is sent; and note verified behaviour in PR notes; confirm zero production Firestore documents are written or migrated in this change.

## 1. Feature Switch, Edge Routing & Auth Continue URLs

- [x] 1.1 Add `usAccountsEnabled` to `runtimeConfig.public` in `nuxt.config.ts` (`process.env.NUXT_PUBLIC_US_ACCOUNTS_ENABLED === 'true' || (isE2E && process.env.NUXT_PUBLIC_US_ACCOUNTS_ENABLED !== 'false')`) and update `scripts/dev-emulated.ts` to pass `NUXT_PUBLIC_US_ACCOUNTS_ENABLED` (`?? 'true'`). Update `server/utils/tests/publicRuntimeConfig.spec.ts` to add `'usAccountsEnabled'` to `PUBLIC_KEYS` and verify its off-by-default expression.
- [x] 1.2 Update `shared/utils/hostRouting.ts` (`buildRules`, `resolveHostRoute`, `toVercelRoutes`) to accept `{ usAccountsEnabled = false }` so `hosts.us` redirects `^/account(/.*)?$` and `^/r(/.*)?$` to `${uk}` when `false` and omits those redirects when `true`; pass `{ usAccountsEnabled: consumerAccountsAtBuild && usAccountsAtBuild }` from `nuxt.config.ts`.
- [x] 1.3 Update `server/middleware/consumer-account-gate.ts` and `server/middleware/dev-host-routing.ts` so:
  - when `consumerAccountsEnabled === true` and `usAccountsEnabled !== true`, requests on `PRODUCTION_HOSTS.us` (and `DEV_HOSTS.us` in dev/E2E) to `/account(/.*)?` or `/r(/.*)?` redirect at runtime with `REDIRECT_STATUS` to the `.co.uk` origin;
  - `dev-host-routing.ts` passes `{ usAccountsEnabled: consumerAccountsEnabled && usAccountsEnabled }` to `resolveHostRoute`.
- [x] 1.4 Update `shared/utils/authContinueUrl.ts`, `server/utils/authEmails.ts`, `server/api/account/verify-email.post.ts`, and `server/api/account/reset-password.post.ts` so when `usAccountsEnabled` is `true`, `www.amiunderpaid.com` (and `ami-us.localhost:3000` in dev) is an allowed consumer origin and verification/reset links initiated on `.com` return to `.com`.
- [x] 1.5 Update unit tests `shared/utils/tests/hostRouting.spec.ts`, `server/middleware/tests/consumer-account-gate.spec.ts`, `server/middleware/tests/dev-host-routing.spec.ts`, `shared/utils/tests/authContinueUrl.spec.ts`, and `server/utils/tests/authEmails.spec.ts` (if present) for both `usAccountsEnabled: false` and `usAccountsEnabled: true` at `>= 80%` per-file coverage.

## 2. US States, Exchange Rate Engine, Cron & Firestore Rules

- [x] 2.1 Create `shared/utils/usStates.ts` (browser-safe, exporting `US_STATES` — 50 states + DC only, codes `US-AL`..`US-WY` & `US-DC`, excluding PR/GU/VI — `US_STATE_BY_CODE`, `isUsStateCode`, `usStateByCode`, `usStateByName`) and `shared/utils/tests/usStates.spec.ts` (`>= 80%` per-file coverage).
- [x] 2.2 Create `shared/utils/exchangeRate.ts` (pure ECB Data Portal CSV parser and `usdPerGbp` derivation, business-day `YYYY-MM-DD` helpers, `convertCurrency(amount, from, to, usdPerGbp)`, `rateForDisplay(from, to, usdPerGbp)`) and `shared/utils/tests/exchangeRate.spec.ts` (`>= 80%` per-file coverage).
- [x] 2.3 Create `server/utils/exchangeRates.ts`:
  - Stores daily rates in `ecb_exchange_rates` with deterministic doc ids `eurofxref-YYYY-MM-DD` (`{ source: 'ECB', date, usdPerEur, gbpPerEur, usdPerGbp, updatedAt }`, `usdPerGbp = usdPerEur / gbpPerEur`, only for dates with both currencies).
  - `getLatestExchangeRate()` and `getExchangeRateForDate(date)` with bounded in-memory FIFO cache, ECB GET (`5s` timeout, CSV validation, zero user data sent), weekend/holiday resolution to the most recent published business day `<= targetDate`, and outage fallback to the last stored rate within `7` calendar days (else opaque HTTP `503` without naming ECB in `statusMessage`).
  - `syncExchangeRates()` fetching the last 30 days and upserting into `ecb_exchange_rates`.
- [x] 2.4 Create `server/api/cron/sync-exchange-rates.get.ts` calling `verifyCronSecret(event)` first (`server/utils/cronAuth.ts`), running `syncExchangeRates()`, alerting on failure via Resend (redacting any credentials), and register `{ "path": "/api/cron/sync-exchange-rates", "schedule": "0 16 * * 1-5" }` in `vercel.json`.
- [x] 2.5 Create `server/api/account/exchange-rate.get.ts` (`defineConsumerHandler`, `requireConsumerAccountsEnabled()`, `usAccountsEnabled` guard returning `404` when off, `limitConsumerByIp(event, 'exchangeRateRead')`, `requireConsumer`, `Cache-Control: private, no-store`, no `requireSiteRequest` per §9.9).
- [x] 2.6 Add `match /ecb_exchange_rates/{id} { allow read, write: if false; }` to `firestore.rules` and add rules coverage to `tests/firestore.spec.ts`.
- [x] 2.7 Write unit tests (`>= 80%` per-file coverage on all 4 metrics): `server/utils/tests/exchangeRates.spec.ts` (snapshot-cloning `fakeDb`, weekday/weekend/holiday resolution, 7-day outage fallback vs >7-day opaque `503`, malformed CSV rejection), `server/api/cron/tests/sync-exchange-rates.spec.ts` (auth `500`/`401`, success, outage summary), and `server/api/account/tests/exchangeRate.spec.ts` (switches off `404`, rate limit `429`, unauthenticated `401`, `Cache-Control`, opaque `503`).

## 3. Consumer Account Data Model, US Job Groups & Confirmation Invariant

- [x] 3.1 Update `shared/utils/consumerAccount.ts`:
  - `ConsumerCountry = 'uk' | 'usa'`, `CONSUMER_CURRENCIES = ['GBP', 'USD']`, `ConsumerCurrency = 'GBP' | 'USD'`.
  - `USA_SOC_CODE_PATTERN = /^\d{2}-\d{4}$/`, `isValidSocCode(value, country?)` (`^\d{4}$` for `'uk'`, `^\d{2}-\d{4}$` for `'usa'`), `isAnySocCode(value)`.
  - Add `homeSocCode`, `homeMatchedRole`, `payCurrency`, `paidSalary`, `salaryConversion` (`{ usdPerGbp, rateDate, calculatedAmount } | null`), and `defaultCurrencyForCountry(country)` / `homeCurrencyOf(profile)` helpers; update `ConsumerProfilePatch` and `ConsumerProfilePrefill` (`homeSocCode` optional).
- [x] 3.2 Update `server/utils/consumer/account.ts`:
  - Add `exchangeRateRead: 60` to `CONSUMER_IP_LIMITS`.
  - Update `toProfile` so legacy UK profiles missing new fields read cleanly (`country: 'uk'`, `payCurrency: 'GBP'`, `paidSalary: salary`, `homeSocCode: null`, `homeMatchedRole: null`, `salaryConversion: null`) with zero Firestore writes.
  - Add `resolvePlace(value, { allowUs })` accepting `UK_REGIONS` and (when `usAccountsActive` is `true`) `US_STATES`, refusing US places with `400` when `usAccountsEnabled` is `false`.
  - Derive `country` from work place (`locationGss`); add `resolveJobGroup(country, socCode)` querying `uk_job_groups` or `usa_job_groups`.
  - Validate `homeSocCode` against home country ONLY when `homeCountry !== workCountry` (clearing `homeSocCode`/`homeMatchedRole` to `null` otherwise).
  - Validate `payCurrency`, `paidSalary`, and user-confirmed `salary`; enforce `400 salary-confirmation-required` if `payCurrency !== homeCurrency` and `paidSalary`/`payCurrency`/`homeRegionGss`/`liveWhereYouWork` changes without an explicit confirmed `salary`; compute and store `salaryConversion` using `getLatestExchangeRate()`; record paid amount + currency + rate metadata in `salary_history` inside the transaction.
- [x] 3.3 Update `shared/utils/cvConfirm.ts`, `shared/utils/experienceBand.ts`, `server/utils/skills.ts`, and `server/utils/cv/versions.ts` so US accounts (`account.country === 'usa'`) validate `usa_job_groups` SOC codes (`^\d{2}-\d{4}$`) and keep career profile versions, band calculation (`0.5` same SOC, `0.1` distinct US SOC until 10c), and general-mode CV score + reports working.
- [x] 3.4 Update `shared/utils/tests/consumerAccount.spec.ts`, `server/utils/consumer/tests/account.spec.ts` (using snapshot-cloning `fakeDb`, covering `usAccountsEnabled` off vs on, UK legacy profile reads, country derivation, country switch, cross-country dual job groups, pay currency default/override, cross-currency conversion + user override kept, unconfirmed salary `400` rejection), and `server/utils/cv/tests/versions.spec.ts` at `>= 80%` per-file coverage.

## 4. Pay Check (`GET /api/account/pay`) & Reusable `AmIChartBenchmarkBar`

- [x] 4.1 Update `shared/utils/consumerPay.ts`:
  - Define `ConsumerPayComparison` (`salary`, `currency`, `comparedSalary`, `comparedCurrency`, `typicalPay`, `lowMark`, `highMark`, `markKind: 'decile' | 'quartile' | 'none'`, `difference`, `jobGroupName`, `areaName`, `accountLocation`, `basis`, `dataYear`, `source: 'ons' | 'bls'`, `fxUsed: { fromCurrency, toCurrency, usdPerGbp, rateDate } | null`) and `ConsumerPayReady` supporting `work: ConsumerPayComparison`, `home: ConsumerPayComparison | null`, `crossCountrySummary: ... | null`, `paidSalary`, `payCurrency`, `homeCurrency`, `salaryConversion`.
  - Implement `payBarLayout` (and update `payBarPosition`) with internal marks at `12%` and `88%` (typical at `50%`), unclamped past `12%` and `88%` up to `3%` / `97%`, returning `{ position, zone }` (or `null` if invalid).
- [x] 4.2 Update `server/utils/consumer/pay.ts` (`getConsumerPaySummary`):
  - Run `computeBenchmark` with `country: workCountry === 'usa' ? 'USA' : 'UK'` and `includeLive: false` against BLS state figures (`regional_salary_benchmarks`, national fallback when state missing) or ONS UK figures.
  - When `payCurrency !== workCurrency`, convert `paidSalary` at today's European Central Bank rate (`getLatestExchangeRate()`) and attach `fxUsed` (rate + date).
  - Prefer `p10`/`p90` (`markKind: 'decile'`), falling back to `p25`/`p75` (`markKind: 'quartile'`) or `'none'`.
  - When `homeCountry !== workCountry`, also compute `home` comparison in `homeCurrency` using `homeSocCode` (or `home: null` with `homeNeedsJobGroup: true` if unmatched) and build deterministic `crossCountrySummary`.
- [x] 4.3 Create `app/components/AmI/Chart/BenchmarkBar.vue` (reusable props-driven `<script setup lang="ts">` with explicit `defineProps`, Tailwind utilities only, i18n strings, `role="meter"`, inside marks, beyond-mark callout line) and `app/components/AmI/Chart/tests/BenchmarkBar.spec.ts` (mirroring `app/components/AmI/Input/tests/RangeSlider.spec.ts`, testing below-low, at-low, between, at-mid, between, at-high, above-high, invalid marks, and custom props). Leave `AmIChartRange.vue` and `Section/Government/SalaryVisualizer.vue` untouched.
- [x] 4.4 Update `shared/utils/tests/consumerPay.spec.ts` (below, at, and above each mark + edge clamping + invalid marks) and `server/utils/consumer/tests/pay.spec.ts` + `server/api/account/tests/pay.spec.ts` (US state BLS, US national fallback, cross-currency conversion at today's ECB rate, cross-country dual comparisons, missing home job group, legacy UK profile parity, opaque `503` on rate/baseline failure) at `>= 80%` per-file coverage.

## 5. Salary History Across Currencies & 9a/9b/9c Boundaries

- [x] 5.1 Update `shared/utils/salaryHistory.ts`, `server/utils/consumer/salaryHistoryStore.ts`, and `server/utils/consumer/salaryHistory.ts`:
  - Persist `currency` (`'GBP' | 'USD'`, legacy docs read as `'GBP'`), optional `fxUsdPerGbp`, `fxRateDate`, `homeAmount`, `homeCurrency` on `salary_history` entries.
  - On `GET /api/account/salary-history`, convert any entry whose `currency !== currentHomeCurrency` at the entry's saved-day ECB rate (`getExchangeRateForDate`), returning `homeAmount`, `converted`, and `rateUsed`.
  - Support `confirmHomeSalary` on `POST /api/account/salary-history` when `payCurrency !== homeCurrency` (enforcing user confirmation on `save`, while `unchanged` keeps existing confirmed values).
- [x] 5.2 Update `shared/utils/progressView.ts` (`compactCurrency` replacing/generalising `compactPounds`, `salaryChartPoints` using `homeAmount`, `converted`, `paidAmount`, `currency`, `rateUsed`), `app/composables/useProgressCharts.ts`, and `app/composables/useSalaryHistory.ts`.
- [x] 5.3 Update `server/utils/consumer/moneyAndPlace.ts`, `shared/utils/moneyAndPlace.ts`, `server/utils/consumer/regionsRanking.ts`, `shared/utils/regionsRanking.ts`, and `server/utils/consumer/jobComparisons.ts`:
  - US-living users (`livingCountry === 'usa'`): `getConsumerMoneyAndPlace` returns `{ status: 'coming_soon', place }`; `getConsumerRegionsRanking` returns `{ status: 'unsupported_country' }`; `compareJobsForAccount` returns `{ supported: false }`.
  - UK-living, US-working users: `moneyAndPlace.ts` keeps 9a working using `account.salary` (GBP) and `typicalPay: null` (avoiding US BLS/US SOC mix); `regionsRanking.ts` resolves `homeSocCode` against GB regions; `jobComparisons.ts` excludes `US-*` work codes from UK `typicalRegions`.
- [x] 5.4 Update unit tests (`shared/utils/tests/salaryHistory.spec.ts`, `shared/utils/tests/progressView.spec.ts`, `server/utils/consumer/tests/salaryHistoryStore.spec.ts`, `server/utils/consumer/tests/salaryHistory.spec.ts`, `server/api/account/tests/salaryHistory.spec.ts`, `server/utils/consumer/tests/moneyAndPlace.spec.ts`, `server/utils/consumer/tests/regionsRanking.spec.ts`, `server/utils/consumer/tests/jobComparisons.spec.ts`, `app/composables/tests/useSalaryHistory.spec.ts`, `app/composables/tests/useProgressCharts.spec.ts`) at `>= 80%` per-file coverage.

## 6. Client Composables, Currency Formatting, Components & Pages

- [x] 6.1 Add `formatCurrency(amount, currency)` in `app/helpers/utility.ts` (formatting by currency — `'en-US'` for `'USD'`, `'en-GB'` for `'GBP'` — never by active locale) and update `app/helpers/tests/utility.spec.ts` (`>= 80%` coverage).
- [x] 6.2 Update `app/composables/useJobDictionary.ts` and `app/composables/useJobAutocomplete.ts` so `resolveJobId`, `searchJobGroups`, `suggestRoleGroups`, and role-group autocomplete accept an explicit `country` (`'UK' | 'USA'`, searching `usa_job_groups` for US and `job_titles`/`uk_job_groups` for UK) rather than assuming `useRegion()`. Update `app/composables/tests/useJobDictionary.spec.ts` and `app/composables/tests/useJobAutocomplete.spec.ts` (`>= 80%` coverage).
- [x] 6.3 Update `app/components/Account/ProfileForm.vue`:
  - Grouped `"Where you work"` and `"Where you live"` selects (`United States` 50 states + DC behind `usAccountsEnabled`, `United Kingdom` 12 regions).
  - Match job title in work country (`socCode`), and when work & home countries differ, match in BOTH countries (`socCode` + `homeSocCode`), showing `"Matched roles"` with individual `"Change"` pickers (`US SOC ...` / `UK SOC ...`).
  - `"Paid in"` selector defaulting to the currency of where the user lives (Josh, 26 Dec 2026) with assumption helper note, changeable by user.
  - When `payCurrency !== homeCurrency`, fetch `GET /api/account/exchange-rate`, show ECB conversion box (`"$95,000 is about £74,800 a year at today's rate, worked out from European Central Bank figures ($1 = £0.7874, ...)."`), pre-fill editable `"Your gross pay in {currency}"`, and send confirmed `salary` with `paidSalary` and `payCurrency` on save.
- [x] 6.4 Update `app/components/Account/Dashboard/PayCard.vue` (`Account/Dashboard/PayCard.vue`), `MoneyCard.vue`, `SalaryNudge.vue`, `app/components/Account/Progress/SalaryChartCard.vue`, `HistoryCard.vue`, `app/pages/account/index.vue`, `living.vue`, `regions.vue`, `progress.vue`, `settings.vue`, `login.vue`, `signup.vue`, `profile.vue`, `score.vue`, `cv.vue`, `cvs.vue`, `credits.vue`, `reports/index.vue`, `reports/[id].vue`, and `app/pages/r/[id].vue`:
  - Remove hardcoded `country: 'uk'` from `definePageMeta` so locale follows host (`en-US` on `.com`, `en-GB` on `.co.uk`).
  - `PayCard.vue` renders `<AmIChartBenchmarkBar>` for work comparison (and second `<AmIChartBenchmarkBar>` + `"Same job where you live"` + summary banner when cross-country), ECB FX rate/date line when converted, and BLS / ONS source lines.
  - `MoneyCard.vue` shows US-living `"coming soon"` state and omits `"Jobs for you"` when `country !== 'uk'`; `living.vue` and `regions.vue` show US-living coming-soon notice back to `/account` and guard `jobsRoute` to `country === 'uk'`.
  - `SalaryChartCard.vue` renders hollow/asterisked converted points with currency-formatted labels, original amount/currency/date/ECB rate legend, and home-currency growth percentage.
  - `HistoryCard.vue` and `SalaryNudge.vue` format by entry/`payCurrency` (with cross-currency confirmation in `SalaryNudge.vue`).
  - `account/index.vue` summary card shows both matched roles (when cross-country) and `paidSalary` + converted `salary` in `homeCurrency`, and passes `profile.country` to `buildConsumerSalaryRoute`.
- [x] 6.5 Update `app/components/Account/HeaderLinks.vue`, `app/components/Account/NowWhatCta.vue`, `app/pages/salary/[title]/[country]/[[location]].vue`, and `app/composables/useLocationEngine.ts`:
  - `HeaderLinks.vue` shows consumer links on `en-US` when `consumerAccountsEnabled && usAccountsEnabled`.
  - `NowWhatCta` renders on `/salary/*/usa/**` inside `<ClientOnly>` when `consumerAccountsEnabled && usAccountsEnabled`, passing `workRegionGss` (`usStateByName(matchedLocation || location)?.code`), `socCode`, `matchedRole`, `title`, and `salary`.
  - `useLocationEngine.ts` keeps UK `/salary/.../uk/...` saved-salary hydration working for UK-living users (including Sam) and stays `'off'` for US-living users.
- [x] 6.6 Update `app/pages/data-sources.vue` (add `#ecb-fx` card behind `consumerAccountsEnabled && usAccountsEnabled` citing the ECB, saying the US dollar/pound rate is worked out from its euro reference rates and is indicative) and `app/pages/privacy-policy.vue` (gate US privacy / ECB paragraphs behind `consumerAccountsEnabled && usAccountsEnabled`).
- [x] 6.7 Verify `app/composables/useAnalyticsConsent.ts` and all updated `/account/**` page titles emit zero salary, currency, place, or exchange-rate fields to analytics or `document.title` (`CODE_STANDARDS.md` §9.8), and run `pnpm lint` (`exit code 0`).

## 7. Internationalisation (`CODE_STANDARDS.md` §6)

- [x] 7.1 Update `i18n/locales/en-GB/` and `i18n/locales/en-US/` (`account.json`, `data-sources.json`, `privacy-policy.json`) in lockstep for every UI string, keeping `us-accounts.html` mockup text unmarked and marking all new unapproved strings `[JOSH_WORDING: ...]`.
- [x] 7.2 Run `pnpm lint:i18n` and confirm zero missing or mismatched keys.

## 8. Playwright E2E Tests (Mocked Endpoints Only, `CODE_STANDARDS.md` §10)

- [ ] 8.1 Update `e2e/consumer-profile.spec.ts` (update the US result test so `"Now what?"` & header links appear when `usAccountsEnabled` is on and disappear when off) and `e2e/support/consumerCv.ts` as needed.
- [ ] 8.2 Create `e2e/us-accounts-profile.spec.ts` running on `chromium` and `firefox` at desktop (`1280×900`) and phone (`390×844`) with mocked Firebase/Algolia/BLS/ECB/API endpoints, cookie banner **Declined**, and GA/GTM requests aborted (`page.route`):
  - **Screen 1 (Jordan, US-only):** sign up / onboard on `http://ami-us.localhost:3000`, pick California + Software engineer (`US SOC 15-1252`), verify `"Paid in"` defaults to `US dollars ($)`, save `$142,000`.
  - **Screen 2 (Sam, cross-currency & dual job groups):** pick California work + North West home, verify both `"US SOC 15-1252"` and `"UK SOC 2134"` with separate `"Change"` pickers, enter `$95,000`, verify European Central Bank conversion preview (`$1 = £...` + date), edit/confirm gross `£74,800`, verify confirmed gross is kept on save.
  - **Screen 3 (Dashboard `"Your pay"` & `"How far your pay goes"`):** verify Jordan sees `$142,000` BLS California bar and `"US take-home, rent and house prices are coming soon."` (plus `/account/living` and `/account/regions` out of reach); verify Sam sees `£74,800`, work bar in `$`, home bar in `£` with `"Above the 90th percentile: £74,800"`, cross-country summary line, and working UK 9a `"How far your pay goes"`.
  - **Screen 4 (Salary history across currencies):** verify Sam's `/account/progress` salary chart plots all points in `£` with converted `$` entries marked `*`, legend citing `$92,000` / `$95,000` + ECB rates/dates, and growth summary `"Up ...% since ..., measured in pounds."`.
  - **Switch-off behaviour on `amiunderpaid.com`:** with `usAccountsEnabled` off in client payload on `http://ami-us.localhost:3000`, verify `/salary/software-engineer/usa` shows neither `"Now what?"` nor `consumer-header-links`, and `ProfileForm` hides US states.
- [ ] 8.3 Run `pnpm test:e2e` and confirm Chromium, Firefox, and SSR suites pass.

## 9. Final Verification Gate (`AGENTS.md` §3 Phase 3–4, §5)

- [ ] 9.1 Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage` with `>= 80%` per-file coverage on all 4 metrics, `pnpm test:e2e`, and `pnpm test:rules`) and confirm exit code `0`.
- [ ] 9.2 Confirm `agy-pr-review` is installed (`command -v agy-pr-review`), run `agy-pr-review -p -b main`, verify every finding against the code, fix real critical/improvement findings as separate commits per `AGENTS.md` §4, and re-run `pnpm test:verify` and re-review until `[APPROVE AND MERGE]` with no critical issues or improvements open.
- [ ] 9.3 Archive `us-accounts-profile` and sync specs (`pnpm dlx @fission-ai/openspec archive us-accounts-profile --yes`), run `pnpm test:verify` again, commit per `AGENTS.md` §4, push `feat/us-accounts-profile`, and open one PR into `main` (including the 5 `docs/10-decisions` doc commits) with the `AGENTS.md` §5 Verification section.
