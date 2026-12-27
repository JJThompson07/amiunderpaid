<!-- cspell:ignore mockups testid testids unscored amiunderpaid XUDLUSS iadb boeapps CSVF VPD VFD Datefrom Dateto SeriesCodes UsingCodes optgroup ccpa cpra uncomputable workRegionGss homeRegionGss payCurrency paidSalary homeSocCode homeMatchedRole salaryConversion usdPerGbp payBarLayout AmIChartBenchmarkBar mockup eurofxref csvdata upserting unclamped LSEG BFIX upserts -->

# Technical Design: US Accounts Profile, Cross-Currency Pay Check & Dashboard (Phase 10a)

## 1. Pre-Flight Verification (`CODE_STANDARDS.md` §10)

Verified against live systems and the checked-out codebase on 2026-12-26:

1. **Exchange rate source: European Central Bank (Josh, 2026-12-26), not the Bank of England.**
   - **Why not the Bank of England:** Claude checked the Bank's legal page (https://www.bankofengland.co.uk/legal) on 2026-12-26. Database data is under the Open Government Licence by default, but "selected exchange rate data and series are excluded from this licence as they are reproduced by the Bank under licence from third parties", and its spot-rates page says LSEG and Bloomberg BFIX may be sources, with "Republication or redistribution of LSEG content … prohibited without the prior written consent of LSEG". XUDLUSS (a daily spot rate) is therefore not cleanly reusable on a commercial site. Josh chose the ECB instead.
   - **ECB terms of reuse** (https://www.ecb.europa.eu/services/disclaimer/html/index.en.html): users may make free use of the information; when reproduced it must appear accurately with the ECB cited as the source, and any modification must be stated explicitly. A pound/dollar rate derived from two euro rates is a modification, so every converted figure says it is worked out from the ECB's euro reference rates. The ECB strongly discourages using the rates for transactions, so they are shown as indicative.
   - **Request (checked live 2026-12-26):** `GET https://data-api.ecb.europa.eu/service/data/EXR/D.USD+GBP.EUR.SP00.A?startPeriod=2026-12-18&endPeriod=2026-12-26&format=csvdata` returned CSV with columns including `KEY`, `CURRENCY`, `TIME_PERIOD`, `OBS_VALUE`, e.g. `EXR.D.GBP.EUR.SP00.A,…,2026-12-23,0.8367` and `EXR.D.USD.EUR.SP00.A,…,2026-12-23,1.0678`, no key needed. The daily file `https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml` showed `2026-12-24`: USD `1.0695`, GBP `0.83718`.
   - **Unit & direction:** `usdPerGbp = usdPerEur / gbpPerEur` (US dollars per £1; 24 Dec: `1.0695 / 0.83718 ≈ 1.2775`), so `usdToGbp(usd, rate) = usd / rate`, `gbpToUsd(gbp, rate) = gbp * rate`, and the per-dollar display rate is `1 / rate`.
   - **Publication cadence & holidays:** the ECB updates the reference rates at about 16:00 CET on working days and publishes none on weekends or TARGET closing days (no rows for 19–20 Dec or 25–26 Dec 2026; 24 Dec was published). Any lookup for date `D` resolves to the most recent observation with `date <= D`.
2. **Codebase verification:**
   - `nuxt.config.ts` sets `nitro.vercel.config.routes: toVercelRoutes(PRODUCTION_HOSTS)` at build time and tests `runtimeConfig.public` keys in `server/utils/tests/publicRuntimeConfig.spec.ts`.
   - `shared/utils/gbRegions.ts` exports the 12 UK regions (`GB_REGIONS` + `NORTHERN_IRELAND_GSS`).
   - `shared/utils/govSpreadsheet.ts` and `server/utils/engine/baselines.ts` confirm both UK ASHE (via `scaleNational` when regional spread is suppressed) and US BLS OEWS (`regional_salary_benchmarks` / `salary_benchmarks`) populate `p10`, `p25`, `p50`, `p75`, and `p90` (`PercentileData`).
   - `app/helpers/utility.ts` currently exports `formatPounds` hardcoded to `en-GB` / `GBP` and `buildConsumerSalaryRoute` / `buildConsumerJobsRoute`.
   - `app/pages/account/*.vue` and `app/pages/r/[id].vue` currently set `definePageMeta({ country: 'uk', ... })`, which causes `app/middleware/domain-routing.global.ts` and `app/layouts/default.vue` to force `en-GB` and `.co.uk` canonical URLs even on `www.amiunderpaid.com`.
   - `server/utils/authEmails.ts` and `shared/utils/authContinueUrl.ts` currently accept/return only `.co.uk` and `.com` (`benchmarkmyrole`) consumer/developer origins.
   - `server/utils/cv/versions.ts`, `shared/utils/cvConfirm.ts`, `shared/utils/experienceBand.ts`, and `server/utils/skills.ts` assume 4-digit UK SOC codes (`uk_job_groups` / `uk_soc_skills`).
   - `server/utils/consumer/moneyAndPlace.ts`, `regionsRanking.ts`, and `jobComparisons.ts` contain UK-only assumptions (`typicalPayFor`, `account.country !== 'uk'`, `place.work.gss` in `typicalRegions`).
   - `e2e/consumer-profile.spec.ts` asserts that `/salary/software-engineer/usa?compare=70000` shows neither `now-what-cta` nor `consumer-header-links`.

## 2. Architecture & Decisions

### Decision 1: Combining `usAccountsEnabled` and `consumerAccountsEnabled` Across Build, Edge, Server, and Client

- **New switch:** `runtimeConfig.public.usAccountsEnabled` in `nuxt.config.ts`:
  ```ts
  usAccountsEnabled: process.env.NUXT_PUBLIC_US_ACCOUNTS_ENABLED === 'true' ||
    (isE2E && process.env.NUXT_PUBLIC_US_ACCOUNTS_ENABLED !== 'false');
  ```
- **Composition rule:** Export a small helper `isUsAccountsActive()` (`config.public.consumerAccountsEnabled === true && config.public.usAccountsEnabled === true`). When `consumerAccountsEnabled` is `false`, all consumer routes/APIs return `404` regardless of `usAccountsEnabled`. When `consumerAccountsEnabled` is `true` and `usAccountsEnabled` is `false`, behaviour is 100% UK-only as today.
- **How the host-level edge rule follows the switch (`shared/utils/hostRouting.ts`):**
  - `buildRules(hosts, options?: { usAccountsEnabled?: boolean })`, `resolveHostRoute(hosts, host, path, search = '', options?)`, and `toVercelRoutes(hosts, options?)` accept `{ usAccountsEnabled = false }`.
  - When `usAccountsEnabled` is `false`, `hosts.us` includes the `^/account(/.*)?$` and `^/r(/.*)?$` redirects to `https://www.amiunderpaid.co.uk`. When `true`, those two rules are omitted so `www.amiunderpaid.com` serves `/account/**` and `/r/**` itself.
  - **Build-time Vercel routes + Nitro runtime parity:**
    - At build time, `nuxt.config.ts` passes `usAccountsEnabled: consumerAccountsAtBuild && usAccountsAtBuild` to `toVercelRoutes(PRODUCTION_HOSTS, ...)`. On Vercel, `NUXT_PUBLIC_*` env vars apply at both build and runtime (a flip triggers/requires a redeploy so the public client payload updates anyway), keeping `.vercel/output/config.json` edge rules in sync.
    - Because `/account/**` (`ssr: false`) and `/r/**` (`Cache-Control: private, no-store`) are **uncached** routes (never ISR/swr per `CODE_STANDARDS.md` §2), `server/middleware/consumer-account-gate.ts` also checks `consumerAccountsEnabled === true && usAccountsEnabled !== true` on `PRODUCTION_HOSTS.us` / `DEV_HOSTS.us` for `/account(/.*)?` and `/r(/.*)?` and sends the same `REDIRECT_STATUS` (302) redirect to `www.amiunderpaid.co.uk` (and `server/middleware/dev-host-routing.ts` passes `isUsAccountsActive()` dynamically in dev).
  - **What the E2E build uses:** `ci.yml` runs `E2E=true pnpm run build` once, where `isE2E` sets both `consumerAccountsEnabled` and `usAccountsEnabled` to `true` by default so Playwright screens 1–4 run on `http://ami-us.localhost:3000`. In Playwright E2E, the switch-off UI/client test on `ami-us.localhost:3000` intercepts the SSR HTML payload via `page.route` to set `usAccountsEnabled: false` (verifying hidden `"Now what?"`, hidden header links, and UK-only profile dropdown), while unit/middleware tests (`hostRouting.spec.ts`, `consumer-account-gate.spec.ts`, `account.spec.ts`) verify the server-side 302 redirect and `400` US-place refusal when `usAccountsEnabled` is `false`.
- **Auth email continue URLs (`shared/utils/authContinueUrl.ts`, `server/utils/authEmails.ts`):**
  - Allow `www.amiunderpaid.com` (and `ami-us.localhost:3000` in dev) in `validateContinueUrl` when `usAccountsEnabled` is `true`, and derive `consumerOrigin(dev, requestHost, usAccountsEnabled)` in `verify-email.post.ts`, `reset-password.post.ts`, and `deliver()` so a US user signing up on `.com` verifies and resets back to `.com` instead of being bounced to `.co.uk`.

### Decision 2: US Places (`shared/utils/usStates.ts`) and Country Derivation

- **50 states + District of Columbia only:** Create `shared/utils/usStates.ts` (`US_STATES`, `UsState`, `isUsStateCode`, `usStateByCode`, `usStateByName`) using deterministic codes `US-AL` through `US-WY` and `US-DC` (alphabetical, excluding PR/GU/VI). Using `US-` prefixed USPS codes avoids any collision with UK ONS GSS codes (`E12000001`..`N92000002`) and maps unambiguously to BLS `searchLocation` (`state.name.toLowerCase()`).
- **Shared place lookup (`shared/utils/consumerAccount.ts`):** Add `resolvePlaceByCode(code, { allowUs })` and `placeCountryOf(code)` (`'usa'` for `US-*`, `'uk'` for `UK_REGIONS`). When `allowUs` is `false`, `US-*` resolves to `null` (refused with `400 invalid-location` / `invalid-home-location`).
- **Country derivation & legacy UK accounts:**
  - `ConsumerCountry = 'uk' | 'usa'`.
  - `country` on `consumer_accounts/{uid}` is always derived server-side from the work place (`placeCountryOf(locationGss) ?? 'uk'`), never accepted directly from clients (`country` in `PATCH` body remains rejected with `400`).
  - **Existing UK accounts:** Already store `country: 'uk'` and a UK `locationGss` (or `null`), with no `payCurrency`, `paidSalary`, `homeSocCode`, `homeMatchedRole`, or `salaryConversion`. On read, `toProfile` defaults `payCurrency` to `'GBP'`, `paidSalary` to `salary`, `homeSocCode: null`, `homeMatchedRole: null`, and `salaryConversion: null` — **zero Firestore migration needed**.
  - **Changing country:** When a user changes `"Where you work"` across countries (`uk` ↔ `usa`):
    - Server updates `country` to the new work country.
    - `ProfileForm.vue` keeps the user's free-text `jobTitle`, clears/re-resolves `socCode` in the new work country, updates `"Paid in"` default when the home country changes, if it was still on the previous home country's default (or lets user keep their override), and shows/hides the second `"Where you live"` job group and cross-currency confirmation box as needed.
    - On `PATCH`, if `socCode` is non-null, it MUST exist in the new work country's collection (`uk_job_groups` or `usa_job_groups`); a leftover code from the other country is rejected (`400 invalid-soc-code`).

### Decision 3: Data Model for Currencies, Converted Gross, Dual Job Groups & Rate Metadata

- **Profile (`consumer_accounts/{uid}` & `ConsumerAccountProfile`):**
  - `country`: `'uk' | 'usa'` (work country).
  - `socCode` & `matchedRole`: work-country job group (`uk_job_groups` 4-digit or `usa_job_groups` `XX-XXXX`).
  - `homeSocCode: string | null` & `homeMatchedRole: string | null`: home-country job group, stored ONLY when `placeMode === 'both'` AND `homeCountry !== workCountry`; cleared to `null` whenever work and home share a country or `liveWhereYouWork: true` or `homeRegionGss: null`.
  - `payCurrency: 'GBP' | 'USD'` (stored; defaults to the home currency (where the user lives) on first save, reads as `'GBP'` on legacy docs).
  - `paidSalary: number | null`: annual gross in `payCurrency` as entered by the user (`reads as salary` on legacy docs).
  - `salary: number | null`: **annual gross in `homeCurrency`** (derived from living place: `'USD'` if living in US, `'GBP'` if living in UK). Keeping `salary` in `homeCurrency` ensures 9a/9b/existing UK features continue reading `account.salary` in GBP without migration.
  - `salaryConversion: { usdPerGbp: number; rateDate: string; calculatedAmount: number } | null`: non-null whenever `payCurrency !== homeCurrency` and `salary !== null`, recording the ECB-derived `usdPerGbp` rate, its published date (`YYYY-MM-DD`), and the ECB-calculated integer amount (separate from `salary`, which preserves the user's confirmed or corrected figure!).
- **Confirmation invariant (inherited by all future phases):**
  - `PATCH /api/account` rejects (`400`, `reason: 'salary-confirmation-required'`) any update where `payCurrency !== homeCurrency` and `paidSalary`, `payCurrency`, or `homeRegionGss`/`liveWhereYouWork` changes without an explicit user-confirmed `salary` in the payload. Converted values, search pre-fills (`ConsumerProfilePrefill`), and future advert figures are always starting values only.
- **Salary history (`consumer_accounts/{uid}/salary_history`):**
  - Stored entry adds `currency?: 'GBP' | 'USD'` (legacy entries missing `currency` read as `'GBP'`), optional `fxUsdPerGbp?: number | null`, `fxRateDate?: string | null`, and optional `homeAmount?: number | null` / `homeCurrency?: 'GBP' | 'USD' | null` when saved cross-currency.
  - `amount` stores the paid amount in `entry.currency` (so each entry keeps the currency it was saved in, and existing £ entries stay untouched).
  - `GET /api/account/salary-history` enriches each entry with its view in the account's current `homeCurrency`:
    - If `entry.currency === homeCurrency`: `homeAmount = entry.amount`, `converted = false`, `rateUsed = null`.
    - If `entry.currency !== homeCurrency`: uses `entry.homeAmount` if `entry.homeCurrency === homeCurrency` and rate already captured (else converts `entry.amount` at the ECB rate on `entry.date.slice(0, 10)`, fetched via `getExchangeRateForDate`), returning `homeAmount`, `converted: true`, and `rateUsed: { usdPerGbp, date }`.
  - Chart (`useProgressCharts.ts`, `shared/utils/progressView.ts`) and growth percentage (`up X%`) use `homeAmount` in `homeCurrency`, rendering converted points with hollow circles (`symbol: 'emptyCircle'` / white fill with border in ECharts) and `*` labels + legend lines (`"* Saved in dollars: $92,000 on 14 Jun 2026 at $1 = £0.7815"`).
  - **Salary nudge:** Displays and takes input in `payCurrency`. If `payCurrency === homeCurrency`, works identically to today; if `payCurrency !== homeCurrency`, `"It hasn't changed"` records `'unchanged'` keeping current `paidSalary`/`salary`, while saving a changed `paidSalary` previews the ECB conversion and requires the user's confirmation of `salary` (or sends `confirmedHomeSalary` alongside `salary`) before `POST /api/account/salary-history` writes.

### Decision 4: European Central Bank Exchange Rates (`ecb_exchange_rates`)

- **Collection (`CODE_STANDARDS.md` §7):** `ecb_exchange_rates`, `allow read, write: if false;` in `firestore.rules` (with rules test in `tests/firestore.spec.ts`).
- **Deterministic doc IDs:** `eurofxref-YYYY-MM-DD` (e.g. `eurofxref-2026-12-23`), storing `{ source: 'ECB', date: 'YYYY-MM-DD', usdPerEur: number, gbpPerEur: number, usdPerGbp: number, updatedAt: string }`, where `usdPerGbp = usdPerEur / gbpPerEur` is derived only for dates on which both currencies have an observation.
- **Refresh strategy:**
  1. **Cron (`server/api/cron/sync-exchange-rates.get.ts`):** Registered in `vercel.json` (`"0 16 * * 1-5"` UTC, after the ECB's ~16:00 CET publication in both winter and summer time), protected by `verifyCronSecret(event)`. Fetches the last 30 days from the ECB Data Portal (`EXR/D.USD+GBP.EUR.SP00.A`, `format=csvdata`), validates the header columns and positive finite values, derives `usdPerGbp`, upserts `eurofxref-YYYY-MM-DD` docs in `ecb_exchange_rates`. On outage, logs redacted warning and emails support (using `Resend` like `sync-economics.get.ts` when `resendApiKey` is set), keeping last good rates intact.
  2. **On-demand read-through + bounded in-memory cache (`server/utils/exchangeRates.ts`):**
     - `getLatestExchangeRate()` checks a `1h` bounded in-memory cache, then queries `ecb_exchange_rates` (`.orderBy('date', 'desc').limit(1)` — single-field index, no composite index needed). If the newest stored date is missing or older than the latest date the ECB should have published (the previous working day, or today after 16:00 CET), fetches the last 14 days from ECB (5s timeout) and writes any new business-day docs to `ecb_exchange_rates`.
     - **Failure fallback:** If ECB fetch fails (network error, non-200, invalid CSV, empty rows), falls back to the latest stored doc in `ecb_exchange_rates` if its `date` is within **7 calendar days** of today (covers extended holiday closures/outages while disclosing the actual rate date). If no stored rate exists within 7 calendar days, throws an **opaque HTTP `503`** (`"Exchange rate data temporarily unavailable."` — never naming European Central Bank in `statusMessage`).
     - `getExchangeRateForDate(isoDate)` (for historical salary entries) queries `ecb_exchange_rates` for `.where('date', '<=', targetDate).orderBy('date', 'desc').limit(1)`. If the newest stored rate is older than `targetDate`'s weekday (a weekend takes Friday's), fetches `[targetDate - 14d, targetDate]` from ECB, stores those rows, and returns the most recent rate `<= targetDate`, so a holiday keeps the last published rate (cached in memory); if the fetch fails it falls back to a stored rate within `7` days, else an opaque `503`.
- **`GET /api/account/exchange-rate` (`requireSiteRequest` check per `CODE_STANDARDS.md` §9.9):**
  - Authenticated (`requireConsumer`), gated by `requireConsumerAccountsEnabled()` + `requireUsAccountsEnabled()` (`404` otherwise), per-IP rate-limited (`exchangeRateRead: 60`), `Cache-Control: private, no-store`, returns `{ source: 'ECB', usdPerGbp, date }`.
  - **Does NOT need `requireSiteRequest(event)`:** authenticated, rate-limited, carries zero Reed/Jooble data and zero search/benchmark output (serves only a single public daily FX rate for the profile form preview).

### Decision 5: The Pay Bar (`AmIChartBenchmarkBar`) & Percentiles (`p10`/`p50`/`p90`)

- **Percentile marks decision:** Use **`p10` (10th percentile), `p50` (Typical), and `p90` (90th percentile)** positioned inside the track at **`12%`, `50%`, and `88%`** (`minPct = 3%`, `maxPct = 97%`), matching `us-accounts.html` Screen 3.
  - **Why 10th/90th over quarters:** Both UK ASHE (`microRegional` / `microNational`) and US BLS (`microRegional` / `microNational`) hold `p10`, `p25`, `p50`, `p75`, `p90`. Using 10th–90th covers 80% of workers on the inner track while reserving the beyond-mark zones (`< 12%`, `> 88%`) for true top/bottom-decile pay (e.g. Sam in North West at `£74,800` vs `p90 = £68,000`).
  - **Graceful fallback:** If an occupation lacks `p10` or `p90` (`null`) while having `p25` and `p75`, `ConsumerPayComparison` falls back to `p25`/`p75` (`markKind: 'quartile'`, labelled `25th` / `75th`), or `markKind: 'none'` (omitting the bar and showing typical pay text) if neither pair brackets `p50`.
- **Pure maths (`shared/utils/consumerPay.ts`):**
  - Export `payBarLayout({ low, mid, high, salary, lowPct = 12, midPct = 50, highPct = 88, minPct = 3, maxPct = 97 })` returning `{ position: number; zone: 'below_low' | 'lower_half' | 'at_mid' | 'upper_half' | 'above_high' } | null` (with `payBarPosition` kept as a thin wrapper or updated directly).
  - Below `low`: `Math.max(minPct, lowPct - ((low - salary) / (mid - low)) * lowPct * 3)`.
  - Above `high`: `Math.min(maxPct, highPct + ((salary - high) / (high - mid)) * (100 - highPct) * 3)`.
- **Reusable component (`app/components/AmI/Chart/BenchmarkBar.vue`):**
  - Props-driven (`lowValue`, `midValue`, `highValue`, `salary`, `lowLabel`, `midLabel`, `highLabel`, `lowPct`, `midPct`, `highPct`, `trackClass`, `dotClass`, `formatter`, `belowLowText`, `aboveHighText`, `ariaLabel`), `<script setup lang="ts">`, explicit `defineProps`, Tailwind utilities only, `role="meter"`, and unit-tested in `app/components/AmI/Chart/tests/BenchmarkBar.spec.ts`.
  - Used by `Account/Dashboard/PayCard.vue` for **both** the work-place bar and the home-place bar (zero duplicated bar markup).
- **Future sharing with `AmIChartRange.vue` and `Section/Government/SalaryVisualizer.vue`:**
  - Both existing components stay untouched in 10a.
  - `AmIChartRange.vue` is a 0–100% single-value percentile meter with threshold-coloured dots (`mca` / `breakdown`) and no currency marks, so it should remain separate.
  - `Section/Government/SalaryVisualizer.vue` renders low–high government ranges with a moving average tick and hover tooltip; it **could** adopt `AmIChartBenchmarkBar` in a future refactor by passing `lowPct: 0, highPct: 100` (or internal marks) and adding an optional `midPct` / tooltip slot, without duplicating the positioning maths.

### Decision 6: Currency Formatting & 9a/9b/9c/CV/Reports Boundaries

- **Currency formatting by currency, never locale:**
  - Add `formatCurrency(amount: number | null, currency: ConsumerCurrency)` in `app/helpers/utility.ts` using `'en-US'` when `currency === 'USD'` (avoiding `US$142,000` that `'en-GB'` produces for USD!) and `'en-GB'` when `currency === 'GBP'` (`£74,800`), regardless of active i18n locale (`en-GB` / `en-US`).
  - Generalise `compactPounds` in `shared/utils/progressView.ts` to `compactCurrency(amount, currency)`.
- **9a / 9b / 9c UK assumptions & behaviour in 10a:**
  - **9a (`server/utils/consumer/moneyAndPlace.ts`, `AccountDashboardMoneyCard.vue`, `app/pages/account/living.vue`):**
    - `livingCountry === 'usa'`: `getConsumerMoneyAndPlace` returns `{ status: 'coming_soon', place }` (using `placeContextOf(account)`), `MoneyCard` renders `"Where you live: {state}"` and `"US take-home, rent and house prices are coming soon."`, and `/account/living` keeps the coming-soon notice with back link to `/account` (out of reach until 10b).
    - `livingCountry === 'uk'`, `workCountry === 'usa'` (Sam): `getConsumerMoneyAndPlace` uses UK `account.salary` (`£74,800`), UK `homeLocationGss`, UK `studentLoan`/`pensionPct`/`pensionMethod`, and passes `typicalPay: null` (never calling UK `typicalPayFor` with a US state or US SOC, since `"Your pay"` already compares both places in their own currencies and UK take-home/house-price ratios cannot consume USD BLS numbers). `MoneyCard.vue` and `living.vue` omit the UK-only `"Jobs for you"` link when `profile.country !== 'uk'`.
  - **9b (`server/utils/consumer/jobComparisons.ts`, `app/composables/useJobComparisons.ts`, `app/composables/useLocationEngine.ts`):**
    - US searches (`country === 'USA'`): returns `{ supported: false }` until 10d.
    - US-living users (`livingCountry === 'usa'`): `jobComparisons` returns `{ supported: false }` and `useLocationEngine` keeps `savedProfileState = 'off'` on `/salary/*/uk/*`.
    - UK-living, US-working users (Sam): on UK `/jobs/.../uk/...` pages, `jobComparisons.ts` treats `living` (`North West`) as the UK base region (`typicalRegions` omits `place.work.gss` when `workCountry !== 'uk'`, using `living` for remote adverts instead of passing `US-CA` into `typicalPayFor`).
  - **9c (`server/utils/consumer/regionsRanking.ts`, `app/pages/account/regions.vue`):**
    - US-living users (`livingCountry === 'usa'`): returns `{ status: 'unsupported_country' }` and `/account/regions` displays the coming-soon state back to `/account` until 10b.
    - UK-living, US-working users (Sam): uses `homeSocCode` (when matched) against the 11 GB regions and `account.salary` (`£74,800`), marking `"You live here"` on their UK home region without marking `"You work here"` (since the US state isn't in GB), or prompts to pick a UK job group if `homeSocCode` is null.
- **What a US user sees on CV profile, CV score, reports & credits until 10c/10e:**
  - `shared/utils/cvConfirm.ts`, `shared/utils/experienceBand.ts`, and `server/utils/cv/versions.ts` accept US BLS SOC codes (`^\d{2}-\d{4}$`, verified against `usa_job_groups`) on US accounts (`account.country === 'usa'`); `getTransferFactorForSocs` returns `MAX_TRANSFER` (`0.5`) when `fromSoc === toSoc` and `MIN_TRANSFER` (`0.1`) across distinct US SOC codes until 10c adds O\*NET.
  - `scoreVersion.ts` calls `getUkSocScoringContext`, which returns `{ hasUsableList: false }` for non-UK SOCs, so US users' free CV score automatically uses the existing `'general'` skills rating (`mode: 'general'`, median core count, no skills checklist, noting it is a general skills rating until 10c).
  - `/account/reports/cv_score`, PDF export, share image, and `/r/[id]` contain only 0–100 scores and area bars (no currency), so they work unchanged.
  - `/account/credits` continues showing GBP bundle prices (`£5` / `£10`) until 10e introduces USD and Stripe Tax.

### Decision 7: Exact Wording of Every New State (`[JOSH_WORDING]` Marked)

Mock-up text from `docs/user-login-feature/private/mockups/us-accounts.html` is used directly (unmarked); every new/adapted state string is marked `[JOSH_WORDING: ...]`:

- **Profile form (`ProfileForm.vue`):**
  - Changed after the mock-up (Josh, 26 Dec 2026), so marked: `"[JOSH_WORDING: We've assumed {currency} because you live in {place}. Change it if you're paid in another currency.]"`, and on `/account/signup` `"[JOSH_WORDING: Paid features are only available to people who live in the UK or the US.]"` (`"…who live in the UK."` while `usAccountsEnabled` is off).
  - Mockup copy (unmarked): `"Matched roles"`, `"You work and live in different countries, so we match your job in both to compare your pay with each."`, `"US jobs are matched to the US government's job groups (BLS), UK jobs to ONS's."`, `"Paid in"` (`"US dollars ($)"`, `"Pounds (£)"`), `"You live in {country}, so we'll show your money in {currency}"`, `"{paid} is about {converted} a year at today's rate, worked out from European Central Bank figures ({rateLine}, {date})."`, `"Your gross pay in {currency}"`, `"Change it if your pay slips say something different (for example, your employer converts at its own rate)."`.
  - Grouped select labels: `"United States"` / `"United Kingdom"` (unmarked, from mockup).
  - New badge & error/help strings:
    - Badge prefix: `"[JOSH_WORDING: US SOC {code}]"` / `"[JOSH_WORDING: UK SOC {code}]"` (adapted from mockup `"US SOC 15-1252"` / `"UK SOC 2134"`).
    - Missing confirmation / rate error: `"[JOSH_WORDING: Check your converted pay in {currency} before saving.]"` / `"[JOSH_WORDING: We couldn't fetch today's exchange rate right now. Try again shortly.]"`.
    - Second role missing/confirm prompt: `"[JOSH_WORDING: Choose the matched job group where you live to compare your pay there.]"`.
- **Dashboard `"Your pay"` card (`PayCard.vue`):**
  - Mockup copy (unmarked): `"Same job where you live"`, `"Above the 90th percentile: {amount}"`, `"Below the 10th percentile: {amount}"`, `"Well paid for {homeArea}, but low for the same job in {workArea}."`, `"US Bureau of Labor Statistics (OEWS, May {year}) for {area}"`, `"ONS ASHE {year} for {area}"`.
  - Cross-currency sub-line (adapted from mockup): `"Paid {paid}. Compared in {workCurrency} at today's rate: {rateLine} (worked out from European Central Bank figures, {date})."` and when paid in the work currency (`payCurrency === workCurrency` while `payCurrency !== homeCurrency`): `"[JOSH_WORDING: Paid {paid}. Saved as {home} using a rate worked out from European Central Bank figures for {date} ({rateLine}).]"`.
  - Remaining cross-country summary combinations (`summaryText` in `PayCard.vue` / `consumerPay.ts`):
    - Same-direction positive/negative & opposite directions: `"[JOSH_WORDING: Well paid for {homeArea} and well paid for the same job in {workArea}.]"`, `"[JOSH_WORDING: Low for {homeArea} and low for the same job in {workArea}.]"`, `"[JOSH_WORDING: Low for {homeArea}, though well paid for the same job in {workArea}.]"`, `"[JOSH_WORDING: In line with typical pay in both {homeArea} and {workArea}.]"`.
  - US national fallback badge: `"[JOSH_WORDING: US national figure]"` / `"[JOSH_WORDING: No state figure for {area}; showing US national pay instead.]"`.
  - Missing home job group on card: `"[JOSH_WORDING: Add a matched job group for where you live in settings to compare your pay there.]"`.
- **Money & place coming soon (`MoneyCard.vue`, `living.vue`, `regions.vue`):**
  - Mockup copy (unmarked): `"Where you live: {state}"`, `"US take-home, rent and house prices are coming soon."`.
  - `/account/living` & `/account/regions` out-of-reach copy: `"[JOSH_WORDING: How far your pay goes for US states is coming soon. We're adding US tax, rent, and house prices next.]"`, `"[JOSH_WORDING: Where your job goes furthest for US states is coming soon.]"`.
- **Salary history (`SalaryChartCard.vue`, `HistoryCard.vue`, `SalaryNudge.vue`):**
  - Mockup copy (unmarked): `"Shown in {currency}, because you live in {country}. Entries saved in {otherCurrency} are converted at the rate on the day you saved them."`, `"Saved in {currency}"`, `"* Saved in {otherCurrency}: {items}"` (each item `"{paid} on {date} at {rate}"`), `"Up {pct}% since {date}, measured in {currency}."` (and down/unchanged equivalents `[JOSH_WORDING: Down {pct}% since {date}, measured in {currency}.]`).
  - Nudge cross-currency confirmation note: `"[JOSH_WORDING: At today's rate, worked out from European Central Bank figures ({rate}, {date}), that's about {converted}. Confirm your gross in {currency}:]"`.
- **`/data-sources` & `/privacy-policy`:**
  - `/data-sources` `#ecb-fx`: `"[JOSH_WORDING: European Central Bank euro reference rates]"`, body saying the US dollar/pound rate is worked out from the ECB's daily euro rates and is indicative, cadence `"Working days"`, attribution `"European Central Bank euro foreign exchange reference rates; the US dollar/pound rate is calculated by us from the ECB's euro rates"`.
  - `/privacy-policy`: `[JOSH_WORDING: ...]` paragraphs covering US accounts on `amiunderpaid.com`, US state privacy rights (including California residents' rights to know, delete, correct, and that we do not sell or share personal information), stored `payCurrency`, `paidSalary`, converted gross, exchange rate + date, second matched job group, and that European Central Bank rate fetches send zero user data.
