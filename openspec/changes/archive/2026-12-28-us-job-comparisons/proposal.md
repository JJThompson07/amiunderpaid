<!-- cspell:ignore mockups testid testids amiunderpaid jooble ashe -->

# Proposal: US Job Comparisons (Phase 10d)

## Why

Phase 9b (`jobs-and-salary-pages`) brought signed-in advert comparisons, summary counts, filters, sorts, and `"Jobs for you"` to UK users on `/jobs/.../uk/...` and `/salary/.../uk/...`. Phase 10a (`us-accounts-profile`) and 10b (`us-take-home-living`) added US accounts, US state take-home pay, Census state rent and home values, and saved-salary hydration on `/salary/.../usa/...`, while keeping job-advert comparisons and `"Jobs for you"` UK-only until 10d.

Phase 10d extends 9b's existing comparison pipeline—rather than duplicating it—so signed-in users see the four comparisons beside Jooble's US adverts on `/jobs/.../usa/...` and `/salary/.../usa/...`, UK and US residents can compare adverts in the other country as a move at today's ECB rate, `"Jobs for you"` opens for US users, hourly Jooble adverts compare on full-time yearly pay, and Jooble's weekly-pay parsing bug is fixed.

## What Changes

1. **Extend existing advert place & comparison pipeline (no duplicate `...Us` twins):**
   - Extend `shared/utils/usStates.ts` with `usStateByAbbr` so the 50 states + DC live in one canonical table (excluding territories).
   - Extend `resolveAdvertPlace` (`server/utils/consumer/resolveAdvertPlace.ts`) with a `country` argument (`'UK' | 'USA'`): US mode places `City, ST`, full state names, and `Washington DC` / `Washington, DC` -> DC (`US-DC`), leaves `"United States"` and territories (`PR`, `GU`, `VI`, etc.) unresolved, and keeps `"Remote"` as remote.
   - Extend `parseJobComparisonRequest`, `searchedSoc`, and `compareJobsForAccount` (`server/utils/consumer/jobComparisons.ts`) so `soc` accepts both UK (`^\d{4}$`) and 2018 US (`^\d{2}-\d{4}$`) codes via `isValidSocCode`, `searchedSoc` resolves via `resolveRole({ country: request.country })`, US states use `typicalPayForUs` and `getUsGeoEconomics` (cached per state, one read per distinct state/region in the request), and the US switch is checked in one place via `usAccountsActive` (returning `{ supported: false }` when off).
   - Extend `computeAdvertComparison` (`shared/utils/jobComparison.ts`) for UK and US take-home (`calculateTakeHome` vs `calculateUsTakeHome`), cross-country moves, ECB currency conversion, and hourly full-time normalization.

2. **Other-country adverts (cross-country & cross-border profiles):**
   - When the user lives in one country and views adverts in the other (`homeCountry !== requestCountry`), any placed advert in the other country counts as a move (`isMove = true`), using that country's take-home with the user's saved take-home settings for that country, through one shared helper `takeHomeSettingsFor(profile, country)` in `shared/utils/moneyAndPlace.ts`: the set saved for that country (UK student loan, pension % and method; US filing status and 401(k) %), with the home country's retirement percentage filling an empty one (UK `pensionPct` ↔ US `retirement401kPct`), filing status `single` when none is saved, and no UK student loan unless one is saved (Josh, 28 Dec 2026: their own saving carries across, so the other country's take-home isn't flattered), and that state's or region's rent. The salary page's own other-country take-home (10b's `savedSettingsFor`/`savedUsSettings` in `app/pages/salary/[title]/[country]/[[location]].vue`, which use the page's defaults today) follows the same helper, so the page and its job cards agree.
   - User pay and advert pay meet in the user's home currency (`homeCurrencyOf(account)`) at today's European Central Bank rate (`getLatestExchangeRate()`). If no rate is available within the 7-day fallback window, `compareJobsForAccount` fails closed with an opaque HTTP `503` from `getLatestExchangeRate()`, and `useJobComparisons` falls back to plain guest adverts (`status: 'error'`, `active: false`).
   - `SectionJobsComparedSummary.vue` on `/jobs` and the job carousel header on `/salary/...` (inside `<ClientOnly>`) display the ECB attribution line with the rate and date whenever figures were converted.

3. **Hourly pay & weekly pay fix (`server/utils/jooble.ts`):**
   - Fix `parseJoobleSalary` to multiply weekly pay (`week`, `weekly`, `wk`) by `52`. This also corrects annual figures, guest sorts, histograms, means, percentiles, and live benchmarks on public US `/jobs` and `/salary` pages as cached entries refresh naturally (no cache wipe, preserving the 100/day Jooble quota).
   - Add `SalaryPeriod` (`'year' | 'month' | 'week' | 'hour'`) and `salary_period?: SalaryPeriod` on `JobListing` (`shared/utils/market-data.ts`), populated in `processJoobleData` using shared `detectSalaryPeriod` (`shared/utils/jobComparison.ts`). Entries cached before 10d lack `salary_period` and are served and compared as stored, with no hourly note and no special handling: cached adverts live at most 7 days (`server/utils/marketCachePolicy.ts`) and US accounts stay off in production for longer than that, so none survive to go-live. Part-time hourly adverts (parsed at 1,040 hours) are doubled to full-time 2,080 hours in `compareJobsForAccount`.
   - Pass `salaryPeriod` and `contractTime` on `JobComparisonItem` so hourly adverts compare as full-time yearly pay (2,080h) and `<AmICardRole>` shows `[JOSH_WORDING: From {rate} an hour, full-time]` formatted in the advert's currency.

4. **UI, `"Jobs for you"`, and generalisation:**
   - Enable `useJobComparisons.ts` on US routes when `usAccountsActive` is true, using `isValidSocCode` for `soc` and adding `currency`, `advertCurrency`, and `rate` on `JobComparisonBaseline`.
   - Generalise `app/helpers/jobComparisonView.ts` (`formatSignedPounds` -> `formatSignedCurrency`), `SectionJobsComparedSummary.vue`, and `AmICardRole.vue` to format amounts in `homeCurrency`, show `"Typical in the US: ..."`, show state/region-aware `unplaced` reasons, show the hourly note, and show `'–'` for `Take-home` when a cross-country advert is unplaced.
   - Enable `"Jobs for you"` on `AccountDashboardMoneyCard.vue` and `app/pages/account/living.vue` for US workers and cross-country profiles when `usAccountsActive` is true, removing the `"until 10d"` guards. US saved-salary hydration on `/salary/.../usa/...` (already shipped in 10b) now hydrates the Jooble job carousel cards too.

5. **i18n & Privacy Policy:**
   - Add `[JOSH_WORDING: ...]` keys to `i18n/locales/en-GB/*.json` and `i18n/locales/en-US/*.json` in lockstep (writing `@` as `{'@'}`).
   - Extend 9b's gated Section 7 privacy note (`privacy-policy.consumers.body.11` -> `body.11-us` when `usAccountsOn`) in `app/pages/privacy-policy.vue` and `privacy-policy.json` to cover US salary pages, US states, US take-home settings, and ECB conversion while stating saved details are never sent to Reed or Jooble, cached publicly, put in links, or tracked.

**New files justification:** Zero new production source files are needed; every change extends an existing shared, server, composable, helper, component, or page module (only existing test files and `e2e/jobs-and-salary-pages.spec.ts` are extended).

## Capabilities

### New Capabilities

<!-- None: 10d extends existing capabilities to US accounts and cross-country adverts. -->

### Modified Capabilities

- `live-job-search`: Extend signed-in `/jobs` sorting, summary bar, filter pills, ECB conversion line, hourly full-time comparison, legacy `salary_period` fallback, and cross-country move handling to `/jobs/.../usa/...` when `usAccountsActive` is true.
- `jooble-api-fallback`: Fix `parseJoobleSalary` weekly multiplier (× 52) and populate `salary_period` in `processJoobleData`, correcting public US `/jobs` and `/salary` stats and guest sorts on fresh fetches.
- `job-provider-ui`: Extend `<AmICardRole>` four-figure comparison layout to Jooble US adverts and cross-country adverts with home-currency formatting, hourly note, `"Typical in the US"`, unplaced cross-country band `'–'`, and ECB rate attribution on salary-page carousels.
- `consumer-profile`: Extend post-hydration US `/salary/.../usa/...` pages to hydrate Jooble carousel job cards alongside `SavedSalaryBar`, and enable `"Jobs for you"` on `AccountDashboardMoneyCard` for US users when `usAccountsActive` is true.
- `dashboard`: Enable `"Jobs for you"` on `AccountDashboardMoneyCard.vue` for US workers and cross-country users when `usAccountsActive` is true.
- `money-and-place`: Enable `"Jobs for you"` on `/account/living` for US workers and US residents when `usAccountsActive` is true.
- `privacy-disclosures`: Extend Section 7's gated job-comparison & salary-page disclosure (`body.11-us`) to US users, US states, US take-home settings, and ECB rate conversion when `usAccountsActive` is true.

## Scope

- Phase 10d (`consumerAccountsEnabled && usAccountsEnabled` via `usAccountsActive` for US routes and US profiles; `consumerAccountsEnabled` unchanged for UK-only flows).
- Zero new Jooble or Reed API calls; zero changes to cached `/salary/**` or `/jobs/**` SSR HTML (all personal comparison output stays in `<ClientOnly>`).
- Zero data import or post-merge rollout steps (Phase 4 archive ships in the same PR per `AGENTS.md` Phase 3 step 5).

## Non-Goals

- Adding an advert by hand on the account (deferred in `docs/user-login-feature/BACKLOG.md`).
- `"Other roles for you"` on `/account` (deferred until after 6a).
- Credits in dollars / Stripe Tax (Phase 10e).
- Raising the 100-request/day Jooble key limit (handled with Jooble support before US go-live).
- Invalidating existing `market_jobs_cache` entries (weekly fix takes effect as entries expire naturally).

## Impact

- **Shared:** `shared/utils/usStates.ts`, `shared/utils/market-data.ts`, `shared/utils/jobComparison.ts`, plus tests.
- **Server:** `server/utils/jooble.ts`, `server/utils/consumer/resolveAdvertPlace.ts`, `server/utils/consumer/jobComparisons.ts`, plus tests (`server/api/account/job-comparisons.post.ts` keeps its existing guard stack and delegates cleanly).
- **Client:** `app/composables/useJobComparisons.ts`, `app/helpers/jobComparisonView.ts`, `app/components/AmI/Card/Role.vue`, `app/components/Section/Jobs/ComparedSummary.vue`, `app/components/Account/Dashboard/MoneyCard.vue`, `app/pages/account/living.vue`, `app/pages/salary/[title]/[country]/[[location]].vue`, `app/pages/privacy-policy.vue`, `i18n/locales/{en-GB,en-US}/{card,sections,privacy-policy}.json`, plus unit and mocked Playwright E2E tests (`e2e/jobs-and-salary-pages.spec.ts`).
