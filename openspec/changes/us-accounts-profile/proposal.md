<!-- cspell:ignore mockups testid testids unscored amiunderpaid XUDLUSS iadb boeapps optgroup ccpa cpra mockup eurofxref csvdata upserting unclamped -->

# Proposal: US Sign-Up, Profile, Cross-Currency Pay Check & Dashboard (Phase 10a)

## Why

Phase 10 ("US accounts") opens the logged-in Am I Underpaid consumer platform (`consumer_accounts`, `/account/*`) to US users on `www.amiunderpaid.com` and cross-border users who live in one country and work in another, superseding Platform decision 7 per `docs/user-login-feature/user-login-feature.md` ("Phase 10: US accounts" and "Phase 10 decisions", plus the `docs/10-decisions` commits) and `docs/user-login-feature/private/mockups/us-accounts.html`. Phase 10a ships first because US pay baselines (BLS OEWS by state in `regional_salary_benchmarks` and US occupation groups in `usa_job_groups`) are already in production, while US take-home/living costs (10b), US CV skills via O\*NET (10c), Jooble job comparisons (10d), and USD credits with Stripe Tax (10e) follow in separate sub-phases behind a dedicated feature switch.

## What Changes

- **Separate US accounts feature switch (`usAccountsEnabled`) & host routing:**
  - Add `runtimeConfig.public.usAccountsEnabled` in `nuxt.config.ts` using the same env/E2E pattern as `consumerAccountsEnabled` (`NUXT_PUBLIC_US_ACCOUNTS_ENABLED`, defaulting `false` in production, `true` in `E2E=true` unless `=== 'false'`, and `true` in `scripts/dev-emulated.ts`), effective only when `consumerAccountsEnabled` is also `true`.
  - Parameterise `shared/utils/hostRouting.ts` (`buildRules`, `resolveHostRoute`, `toVercelRoutes`) with `{ usAccountsEnabled }` so `www.amiunderpaid.com` redirects `/account/*` and `/r/*` to `www.amiunderpaid.co.uk` when off and serves them itself when on, backed by build-time Vercel config + runtime Nitro parity in `server/middleware/consumer-account-gate.ts` and `server/middleware/dev-host-routing.ts`.
  - Update `shared/utils/authContinueUrl.ts` and `server/utils/authEmails.ts` (`verify-email.post.ts`, `reset-password.post.ts`) so verification and password-reset links from `www.amiunderpaid.com` return to `www.amiunderpaid.com` when `usAccountsEnabled` is on.
  - Remove hardcoded `country: 'uk'` from account/public-report `definePageMeta` so `app/middleware/domain-routing.global.ts` resolves `en-US` on `www.amiunderpaid.com` and `en-GB` on `www.amiunderpaid.co.uk`. Show `"Now what?"` (`app/components/Account/NowWhatCta.vue`) on US salary pages and consumer header links (`app/components/Account/HeaderLinks.vue`) on `en-US` only when `consumerAccountsEnabled && usAccountsEnabled`.
- **US places, country derivation, dual job groups, pay currency & home-currency conversion:**
  - Add `shared/utils/usStates.ts` listing the 50 US states and District of Columbia (`US-AL`..`US-WY`, `US-DC`; excluding Puerto Rico, Guam, and US Virgin Islands).
  - Group `"Where you work"` and `"Where you live"` in `app/components/Account/ProfileForm.vue` into United States (when `usAccountsEnabled` is on) and United Kingdom.
  - Derive profile `country` (`'uk' | 'usa'`) server-side from `"Where you work"` (`server/utils/consumer/account.ts`), preserving existing UK profiles with zero migration.
  - Support US BLS SOC codes (`^\d{2}-\d{4}$`, `usa_job_groups`) alongside UK SOC 2020 (`^\d{4}$`, `uk_job_groups`) in `shared/utils/consumerAccount.ts`, `app/composables/useJobDictionary.ts`, `app/composables/useJobAutocomplete.ts`, and `app/components/Account/ProfileForm.vue`. When work and home are in different countries, match the job title in each country (`socCode`/`matchedRole` for work, `homeSocCode`/`homeMatchedRole` for home), each with its own inline `"Change"` picker.
  - Add `"Paid in"` (`payCurrency`: `'GBP' | 'USD'`, defaulting to the currency of where the user lives, changeable by the user), `paidSalary`, home-currency `salary` (confirmed or corrected by the user), and `salaryConversion` (`usdPerGbp`, `rateDate`, `calculatedAmount`). Enforce the rule that any converted, pre-filled, or external pay figure is only a starting value and is never saved as the user's salary without their confirmation.
- **European Central Bank exchange rates & public attribution:**
  - Add `shared/utils/exchangeRate.ts`, `server/utils/exchangeRates.ts`, `server/api/cron/sync-exchange-rates.get.ts` (behind `verifyCronSecret`, registered in `vercel.json`), and `GET /api/account/exchange-rate` (authenticated, rate-limited, `Cache-Control: private, no-store`).
  - Store daily rates (`usdPerEur`, `gbpPerEur` and the derived `usdPerGbp`) in a new Firestore collection `ecb_exchange_rates` (`eurofxref-YYYY-MM-DD`, `allow read, write: if false` in `firestore.rules` with rules test), resolving weekends/holidays to the most recent published business day, falling back up to 7 calendar days on fetch outage before failing closed with opaque HTTP `503`.
  - Add the European Central Bank (`#ecb-fx`) card to `app/pages/data-sources.vue` (when `consumerAccountsEnabled && usAccountsEnabled`), name European Central Bank and the rate's date on every converted figure, and format every monetary figure by its currency (`formatCurrency`) rather than active locale.
- **Pay check (`GET /api/account/pay`), cross-country comparisons & reusable `AmIChartBenchmarkBar`:**
  - Extend `server/utils/consumer/pay.ts` to run `computeBenchmark` with `country: 'USA'` and `includeLive: false` against BLS state figures (`regional_salary_benchmarks`, national fallback when state missing). When `payCurrency !== workCurrency`, convert at today's European Central Bank rate, naming the rate and date. When work and home are in different countries, compute both comparisons (work place in its currency; home place for `homeSocCode` in home currency) plus a deterministic summary line (`"Well paid for the North West, but low for the same job in California."`).
  - Build a reusable, props-driven `app/components/AmI/Chart/BenchmarkBar.vue` (`role="meter"`, Tailwind utilities, i18n, adjacent unit tests) backed by pure `payBarLayout` in `shared/utils/consumerPay.ts` placing the 10th and 90th percentile marks inside the bar (`12%` and `88%`, typical at `50%`, falling back to quarters if 10th/90th unavailable), placing pay beyond either end past its mark with a callout line.
- **Salary history across currencies (`salary_history`):**
  - Store `currency` (`'GBP' | 'USD'`, legacy entries read as `'GBP'` without migration) and optional save-day FX metadata on `salary_history` entries (`server/utils/consumer/salaryHistoryStore.ts`, `salaryHistory.ts`).
  - Show chart and growth figures in `homeCurrency`, converting older entries saved in another currency at the rate on the day each was saved, with hollow/asterisked converted points and source/rate legend (`app/components/Account/Progress/SalaryChartCard.vue`, `app/composables/useProgressCharts.ts`, `shared/utils/progressView.ts`).
- **9a/9b/9c boundaries, CV profile/score compatibility & privacy policy:**
  - For users who LIVE in the US: `GET /api/account/money-and-place` returns `coming_soon`, `AccountDashboardMoneyCard.vue` shows `"US take-home, rent and house prices are coming soon."`, `/account/living` and `/account/regions` stay out of reach, and `jobComparisons` returns `{ supported: false }`. For users who LIVE in the UK and WORK in the US (Sam): 9a keeps working using UK tax rules and home-currency `salary` (`£`), omitting UK-only `"Jobs for you"` and non-UK `typicalPayFor`, and 9c supports `homeSocCode`.
  - Allow US BLS SOC codes (`usa_job_groups`) in `cvConfirm`/`experienceBand`/`versions.ts` so US users' career profiles, free CV score (`general` skills mode until 10c), and CV score reports continue working.
  - Update `app/pages/privacy-policy.vue` (`en-GB` and `en-US` in lockstep, `[JOSH_WORDING: ...]` until approved) for US users, US state privacy rights (e.g. California), new stored currency/conversion/job-group fields, and European Central Bank (stating no user data is sent).

## Scope & Non-Goals

- **In Scope (10a only):** `usAccountsEnabled` switch & routing, US 50 states + DC, dual job groups, pay/home currencies, European Central Bank rate sync + API + `/data-sources`, `GET /api/account/pay` US & cross-country comparisons, `AmIChartBenchmarkBar`, cross-currency `salary_history`, 9a/9b/9c US-living boundaries, US SOC support in CV profile/score, privacy policy updates, unit tests (`>= 80%` per-file), Firestore rules test, and mocked Playwright E2E tests.
- **Non-Goals (explicitly excluded):**
  - US take-home tax calculation, US rent, US house prices, and US CPI (Phase 10b).
  - US CV skills and O\*NET integration (Phase 10c).
  - Jooble advert comparisons and US `"Jobs for you"` comparisons (Phase 10d).
  - Credits in USD and Stripe Tax (Phase 10e).
  - Modifying `AmIChartRange.vue` or `Section/Government/SalaryVisualizer.vue`.
  - Any production Firestore write or data migration.

## Capabilities

### New Capabilities

- `exchange-rates`: European Central Bank euro reference rate ingestion (USD/GBP derived from the ECB's euro rates) (`ecb_exchange_rates`), scheduled cron (`sync-exchange-rates`), on-demand weekend/holiday lookup with 7-day outage fallback, authenticated `GET /api/account/exchange-rate`, and `/data-sources` attribution.

### Modified Capabilities

- `site-host-routing`: Parameterise `hosts.us` `/account/**` and `/r/**` redirects behind `usAccountsEnabled` (build-time edge rules + runtime Nitro parity) and support `www.amiunderpaid.com` auth email origins/continue URLs.
- `consumer-profile`: Country derived from work place, 50 US states + DC, US BLS SOC + cross-country dual job groups, `payCurrency`, confirmed home-currency `salary` + `salaryConversion`, `"always confirms salary"` invariant, `"Now what?"` & header links on US pages behind `usAccountsEnabled`, and currency-based formatting.
- `dashboard`: US BLS state pay check (`includeLive: false`), cross-currency conversion at today's ECB rate, dual-place comparisons + summary line, reusable `AmIChartBenchmarkBar` with 10th/90th inside marks (`12%`/`88%`) showing pay beyond ends, and US-living `"coming soon"` money card state.
- `dashboard-history`: Per-entry saved `currency` (legacy entries as `'GBP'`), home-currency conversion at save-day ECB rate, converted point markers/legend on `/account/progress`, and currency-aware salary nudge.
- `money-and-place`: Explicit US-living `"coming soon"` state (excluding `/account/living` until 10b) and UK-living cross-border handling (`account.salary` in GBP, no UK-only `"Jobs for you"` when working in US).
- `regions-ranking`: Explicit US-living out-of-reach state and UK-living cross-border support using `homeSocCode`.
- `privacy-disclosures`: US users, US state privacy rights (e.g. California), new currency/conversion/job-group fields, and European Central Bank disclosure (zero user data sent), gated behind `consumerAccountsEnabled && usAccountsEnabled`.
- `cv-confirm-form`: Accept US BLS SOC codes (`usa_job_groups`) on US accounts and remove hardcoded `country: 'uk'` page meta from shared account pages so locale follows host.

## Impact

- **New runtime dependencies:** None (the ECB Data Portal uses standard `fetch` + CSV parsing).
- **Branch & PR delivery:** One PR on `feat/us-accounts-profile` (cut from `docs/10-decisions`, carrying its 5 doc commits) into `main`, with zero production data writes or migrations.
- **Existing tests affected:**
  - `server/utils/tests/publicRuntimeConfig.spec.ts` (register `usAccountsEnabled` in `PUBLIC_KEYS` and safe-off regex).
  - `e2e/consumer-profile.spec.ts` (update the `"a US result shows neither 'Now what?' nor the account links"` test so it asserts `"Now what?"` and header links appear on US pages when `usAccountsEnabled` is on and stay hidden when off).
  - `shared/utils/tests/consumerPay.spec.ts` (update for new `payBarLayout` / inside-bar 12%–88% scale).
  - `shared/utils/tests/hostRouting.spec.ts`, `server/middleware/tests/consumer-account-gate.spec.ts`, `server/utils/consumer/tests/account.spec.ts`, `server/utils/consumer/tests/pay.spec.ts`, `server/utils/consumer/tests/salaryHistory.spec.ts`, `app/composables/tests/useJobDictionary.spec.ts`, `app/composables/tests/useJobAutocomplete.spec.ts`, `tests/firestore.spec.ts`.
