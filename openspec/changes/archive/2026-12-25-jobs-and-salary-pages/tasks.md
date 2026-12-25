<!-- cspell:ignore mockups testid testids unscored amiunderpaid ctyua ashe jooble ukgeo googletagmanager -->

# Tasks: Jobs and Salary Pages (Phase 9b)

## 1. Shared Data Types, Pure Helpers & Region Slug Fix

- [x] **1.1 Add `'east-of-england'` to `REED_LOCATION_MAP` and cover with unit tests**
  - Update `server/constants/locations.ts` to add `'east-of-england': 'East Anglia'` alongside `'east': 'East Anglia'` so `slugify('East of England')` resolves cleanly on `/jobs/.../uk/east-of-england`.
  - Update `server/constants/tests/locations.spec.ts` to assert all 12 UK regions from `UK_REGIONS` map cleanly via `REED_LOCATION_MAP`.

- [x] **1.2 Add `posted_at` to `JobListing` and build `buildConsumerJobsRoute` without `?compare` leaks**
  - Extend `JobListing` in `shared/utils/market-data.ts` with `posted_at?: string`.
  - Update `mapReedJobs` in `server/utils/reed.ts` (`ReedJobResponse` `date?: string` -> ISO `YYYY-MM-DD`) and `processJoobleData` in `server/utils/jooble.ts` (`updated` -> normalised ISO string), ignoring unparseable dates. Legacy cached `market_jobs_cache` docs without `posted_at` stay valid with zero extra API calls.
  - Update `buildConsumerSalaryRoute` in `app/helpers/utility.ts` so it never appends `?compare` when `consumerAccountsEnabled` is enabled, and add `buildConsumerJobsRoute(jobTitle, matchedRole, workRegionName, country)` producing `/jobs/<job-slug>/<country-lower>/<region-slug>`.
  - Update `server/utils/tests/reed.spec.ts`, `server/utils/tests/jooble.spec.ts` (create if missing), and `app/helpers/tests/utility.spec.ts` (update existing `?compare` assertion and cover `buildConsumerJobsRoute` including East of England, Scotland, Wales, Northern Ireland, and empty/fallback role names).

- [x] **1.3 Implement pure advert comparison & sort/filter logic in `shared/utils/jobComparison.ts`**
  - Define types (`AdvertComparison`, `JobComparisonSummary`, `JobSignedInFilter = 'all' | 'pays_more' | 'no_move' | 'worth_move'`, `SignedInJobSortMode = 'relevance' | 'after_rent' | 'biggest_rise' | 'newest'`) and pure computation helpers:
    - `computeAdvertComparison` (top-of-range vs saved/override salary, single-figure support, unpriced adverts -> `null` comparison, Scottish tax rule: living region for no-move/remote adverts, advert region for move adverts; Remote adverts = `"No move: same rent"` + work region typical pay; Northern Ireland or a missing ASHE cell -> UK-wide typical pay labelled "Typical in the UK" (9a's `typicalPayFor` fallback), `–` only when no UK figure exists; unresolved region `–` for `After rent` and `Against typical pay`; missing SOC match -> `–` with explicit reason key).
    - `computeJobComparisonSummary` (`paysMoreCount`, `biggestPayRise` = largest positive yearly `payDiffAnnual`, `mostAfterRentLeft` combined across both `exact` and `similar` listings).
    - `filterComparedListings` (`all`, `pays_more`, `no_move`, `worth_move`) and signed-in ordering helpers keeping salary-less adverts last under every signed-in sort (including `relevance` and `newest`) and undated adverts after dated ones on `newest`.
  - Add comprehensive unit tests in `shared/utils/tests/jobComparison.spec.ts` achieving ≥80% across statements, branches, functions, and lines (cover no-move, move, remote, a hybrid advert naming a place (classed by the place, not remote), unresolved, Northern Ireland (UK-wide typical pay), single-figure salary, salary-less advert, Scottish tax for stay vs move-to-Scotland, no SOC match, missing ASHE figure, summary counts across both tiers, every filter, and every sort including legacy undated listings).

## 2. Server Endpoint (`POST /api/account/job-comparisons`)

- [x] **2.1 Implement server-only advert place resolver (`server/utils/consumer/resolveAdvertPlace.ts`)**
  - Resolve `locationName` via `resolveUkLocation` FIRST (with comma/bracket token fallback and explicit rejection of UK/England/Great Britain/Nationwide country-wide strings), then, only when no place resolves, detect Remote keywords (`remote`, `work from home`, `working from home`, `wfh`, `home-based`), returning `kind: 'remote' | 'region' | 'unresolved'` and `regionGss` / `regionName`.
  - Add `server/utils/consumer/tests/resolveAdvertPlace.spec.ts` (≥80% all 4 metrics).

- [x] **2.2 Implement `POST /api/account/job-comparisons` handler & rate limit**
  - Register `jobComparisons` in `CONSUMER_RATE_LIMITS` (`server/utils/consumer/rateLimit.ts`).
  - Create `server/api/account/job-comparisons.post.ts` exported directly with `defineEventHandler(async (event) => { requireSiteRequest(event); ... })` so `siteRequest` runs first.
  - Enforce `requireConsumerAccountsEnabled()`, `limitConsumerByIp(event, 'jobComparisons')`, `requireConsumer(event)`, `Cache-Control: private, no-store`, bounded body validation (`items <= 200`, `country`), opaque `400`/`503` error handling (`CODE_STANDARDS.md` §9.3–9.4), `country !== 'UK'` graceful `{ supported: false }` return, zero Reed/Jooble API calls, zero Firestore/log writes of listings or derived comparisons.
  - Resolve the searched `title` via `resolveRole` only when the request has no `soc` (and no `socResolved: true`), return `resolvedSoc` so the client reuses it, look up typical pay through 9a's `typicalPayFor` (UK-wide fallback), batch unique `regionGss` lookups via `getGeoEconomics` and `getRegionalOccupationPay(..., includeLive: false)`, read user profile/salary (`getConsumerAccount`), and map comparisons with `computeAdvertComparison`.
  - Add tests that a page's second call sends `soc` and makes no `resolveRole` call, and that a request with `soc` never calls Algolia.
  - Update `server/utils/tests/siteRequestCallers.spec.ts` to include `/api/account/job-comparisons` and `app/composables/useJobComparisons.ts` (`useSiteFetchHeaders()`).
  - Add `server/api/account/tests/job-comparisons.post.spec.ts` using `fakeDb` with snapshot cloning (`server/utils/consumer/tests/credits.spec.ts` pattern) asserting auth, `requireSiteRequest`, rate limit, opaque 503 on Firestore error, zero Reed calls, `overrideSalary`, UK vs non-UK handling, and ≥80% per-file coverage.

## 3. Client Composables & `"Jobs for you"` Account Integration

- [x] **3.1 Create `app/composables/useJobComparisons.ts` and integrate with `useJobSearchEngine.ts`**
  - _Done as a separate layer: `useJobComparisons` takes the raw exact/similar listings and owns the signed-in sort, filter and summary, so `useJobSearchEngine` (and its guest sorts and `?sort=`) is unchanged. The signed-in sort is page state, never written to the URL._
  - Implement `useJobComparisons` calling `$fetch('/api/account/job-comparisons', { method: 'POST', headers: useSiteFetchHeaders(), body })` only on client after auth when `consumerAccountsEnabled && country === 'UK' && user.value`, deduplicating in-flight requests, sending `cachedGovIdCode` or the first response's `resolvedSoc` as `soc` on every later call for the page (so a page makes at most one Algolia search), and exposing `comparisonsById`, `summary`, `hasSalary`, `pending`, `error`, and `refreshComparisons`.
  - Update `app/composables/useJobSearchEngine.ts` to forward `cachedGovIdCode` from `useJobs`, manage `signedInSortMode` & `signedInFilter`, filter/sort both `exactMatches` and `similarMatches` identically (placing salary-less listings last, dated listings before undated under `newest`, and default `'relevance'` when signed out or without saved salary), and never write salary or region into URL query params.
  - Add `app/composables/tests/useJobComparisons.spec.ts` and extend `app/composables/tests/useJobSearchEngine.spec.ts` (≥80% per-file coverage across all sorts, filters, summary across both tiers, signed-out invariance, and legacy undated items).

- [x] **3.2 Add `"Jobs for you"` links on `/account/living` and `AccountDashboardMoneyCard.vue`**
  - _Neither file has a unit-test harness (`app/components/**` and `app/pages/**` are outside `coverage.include`, and no page or Dashboard component has a spec), so per CODE_STANDARDS §8 no new harness was added for two links. The destination, East of England slug and null cases are unit-tested in `buildConsumerJobsRoute` (`app/helpers/tests/utility.spec.ts`); the links themselves are checked in e2e (7.1). Both pages are already behind the accounts switch and sign-in._
  - Update `app/pages/account/living.vue` to display `"Jobs for you"` linking to `buildConsumerJobsRoute(...)` in the Screen 2 9b action block (keep 9c's `"Where your job goes furthest"` omitted).
  - Update `app/components/Account/Dashboard/MoneyCard.vue` to include `"Jobs for you"` alongside `"See the full picture"` when a saved job is present (`AccountDashboardNextMove.vue` unchanged).
  - Update/add unit tests (`app/components/Account/Dashboard/tests/MoneyCard.spec.ts`, `app/pages/account/tests/living.spec.ts`) checking link destination, East of England slug, `consumerAccountsEnabled` gating, and signed-out safety.

## 4. Shared Four-Figure Job Card (`AmICardRole.vue`) & `/jobs` Signed-In UI

- [x] **4.1 Update `AmICardRole.vue` with the uniform 4-figure signed-in comparison layout**
  - Fix pre-existing array truthiness `hasRange` bug in `app/components/AmI/Card/Role.vue`.
  - Add an optional `comparison?: AdvertComparison | null` prop (no date prop: the card shows no date). When `comparison` is present on a priced UK advert, replace the `%` chip with Screen 4's exact four rows (`monthly take-home diff` in green/red/neutral band + salary range, `Pay`, `After rent`, `Against typical pay`), keeping `"–"` + reason when unavailable, using `min-w-0` for 390px phone stacking, and adding zero extra charts, tags, or badges.
  - When `comparison` is absent/null (signed out, no saved salary, salary-less advert, or US routes), keep today's exact `AmICardRole.vue` presentation.
  - Update `app/components/AmI/Card/tests/Role.spec.ts` to verify all 4 rows, green/red/neutral states, single-figure vs range salary, `–` reason rendering, salary-less card invariance, and signed-out invariance (≥80% per-file coverage).

- [x] **4.2 Render `"Compared with you"` summary, filter pills, and 9b sort selector on `/jobs`**
  - _`app/components/Section/Jobs/ComparedSummary.vue`. Sort and filter send no analytics event (none existed for the guest sort either), so nothing about them can leak._
  - Create or update `app/components/Section/Jobs/SignedInSummary.vue` (or integrate cleanly on `app/pages/jobs/[title]/[country]/[[location]].vue`) wrapped in `<ClientOnly>` when `consumerAccountsEnabled && country === 'UK' && hasSalary`: shows `"Compared with you"` totals across Exact matches + Similar jobs, `All` / `Pays more` / `No move` / `Worth a move` filters, and `Relevance` / `Most money left after rent` / `Biggest pay rise` / `Newest` sort select (`min-w-0`, phone stacking per `living.html` Screen 4).
  - Verify analytics: consent guard respected; if sort/filter interactions emit an analytics event, send **only** the option key (no salary, region, or comparison values).
  - Update `app/pages/jobs/[title]/[country]/[[location]].vue` to pass `comparison` into `<AmICardRole>`.

## 5. Salary Pages (`/salary/...`) Saved-Profile Hydration & Shared Cards

- [x] **5.1 Add atomic post-hydration saved-profile loading and `"Try another figure"` on `/salary/...`**
  - _The saved profile is 9a's `GET /api/account/money-and-place` reading (salary, take-home settings, places, and their own region's rent and house price) through `useMoneyAndPlace`, so no second profile call and no account creation on a salary page. A salary saved without a work place (an incomplete profile: onboarding asks for both) is not applied; the page then works from `?compare` as signed out._
  - _The bar is `app/components/Section/Results/SavedSalaryBar.vue`; its typed-figure parsing is `parseTypedSalary` in `app/helpers/jobComparisonView.ts` (unit-tested). Changing take-home settings on the page while signed in lasts the visit, like a typed figure._
  - Update `app/composables/useLocationEngine.ts`:
    - When `consumerAccountsEnabled && country === 'UK'`, wait for `authStateReady()` on client mount, load saved account profile (`salary`, `studentLoan`, `pensionPct`, `pensionMethod`, `workRegionGss`, `homeRegionGss`) and apply all values in a single state update without triggering `navigateTo({ query: { compare } })`.
    - Add `overrideSalary` (visit-only state for `"Try another figure"` + `"Use your saved ..."` reset; never persisted and never written to URL).
    - Expose `savedProfileState` cleanly to KPI, MCA, Market, Government, Living costs, Negotiation, and Job cards.
  - Update `app/composables/useLivingCosts.ts` and `app/components/Section/LivingCosts/` (`Section.vue`, `RentBurden.vue`, `HousePrice.vue`) so signed-in account settings override `localStorage` without overwriting guest `localStorage`, and home-region rent/house-price figures render beside the page's region inside `<ClientOnly>`.
  - Update `app/components/Section/Reed/JobListing.vue`, `app/components/Section/Jooble/JobListing.vue`, and `app/pages/salary/[title]/[country]/[[location]].vue` to pass `comparison` from `useJobComparisons` (with `overrideSalary` when testing another figure) into `<AmICardRole>` — reusing the exact 4-figure card without summary, filters, or new sorts.
  - Render `<ClientOnly>` `"Using your saved salary"` bar (`min-w-0`, phone-stacked `"Try another figure"` per `living.html` Screen 5) with reserved placeholder height while authenticated profile loads so layout does not jump; leave US routes (`/salary/.../usa/...`) untouched.
  - Update `app/composables/tests/useLocationEngine.spec.ts` and `app/composables/tests/useLivingCosts.spec.ts` (≥80% per-file coverage: saved salary auto-applied, URL never contains saved salary, `"Try another figure"` updates values cleanly without persisting, signed-out `?compare` preserved).

## 6. i18n, Privacy Policy & Specs Check

- [x] **6.1 Add i18n keys (`en-GB` & `en-US` in lockstep) and Privacy Policy disclosure**
  - _The locales are per-namespace files (`i18n/locales/<locale>/{account,card,sections,living-costs,privacy-policy}.json`), and the privacy policy is i18n `privacy-policy.consumers.body.11`, rendered by `app/pages/privacy-policy.vue` inside the existing switch-gated consumer section (there is no `app/assets/data/privacy-policy.json`)._
  - Add all new user-facing keys to `i18n/locales/en-GB.json` and `i18n/locales/en-US.json` in lockstep, marking new wording not taken verbatim from `living.html` with `[JOSH_WORDING: ...]`.
  - Add `[JOSH_WORDING: ...]` disclosure sentence inside Section 7 of `app/assets/data/privacy-policy.json` (`consumerAccountsEnabled`-gated where applicable) saying the saved salary, home region, student loan and pension are read on our server, while signed in, to work out job advert comparisons and salary-page figures, and are never sent to job sites, put in cached pages or links, or tracked.

## 7. E2E Tests & Final Verification

- [x] **7.1 Update impacted existing tests and add Playwright E2E specs for Screens 4 & 5**
  - _`e2e/money-and-place.spec.ts` needed no change (it doesn't assert the link set). The comparison mock places adverts from a fixed table: `resolveAdvertPlace`'s geography JSON doesn't load under Playwright, and the function has its own unit tests._
  - Update `e2e/consumer-profile.spec.ts` (where `?compare` on dashboard/account link was asserted) and `e2e/money-and-place.spec.ts` (allow the new `"Jobs for you"` link on `/account/living`).
  - Add `e2e/jobs-and-salary-pages.spec.ts` using **mocked endpoints only**, declining the cookie banner, aborting `googletagmanager.com` / `google-analytics.com` requests (`CODE_STANDARDS.md` §10), running across Chromium and Firefox on desktop (`1280x800`) and phone (`390x844`, checking zero horizontal overflow):
    - Screen 4 `/jobs/.../uk/...`: signed out (unchanged), signed in without salary (unchanged), signed in with saved salary (4-figure cards, remote no-move, move with rent diff, Northern Ireland with "Typical in the UK", hybrid advert classed by its place, salary-less card last, `"Compared with you"` summary across both tiers, `Pays more` / `No move` / `Worth a move` filters, `Newest` / `Biggest pay rise` / `Most money left after rent` sorts).
    - Screen 5 `/salary/.../uk/...`: saved salary auto-hydrates KPI/Living costs/job cards without `?compare` in URL; `"Try another figure"` updates figures visit-only without modifying URL; US route unchanged.
    - `/account/living` and `/account` `"Jobs for you"` link routes cleanly to `/jobs/<role>/uk/<region>`.

- [x] **7.2 Run full quality gate (`pnpm test:verify`) and Antigravity PR review**
  - _`pnpm test:verify` exit 0; `agy-pr-review -p -b main` four runs, the last APPROVE AND MERGE with 0 critical and 0 improvements; every finding fixed or logged (see the PR)._
  - Confirm `pnpm lint`, `pnpm test:coverage` (≥80% per file on all four metrics across every new/modified file), `pnpm test:e2e`, and `pnpm test:rules` pass in a single `pnpm test:verify` run.
  - Run `agy-pr-review -p -b main`, resolve any valid critical/improvement findings in dedicated commits, re-run `pnpm test:verify`, and verify clean status before archiving specs in Phase 4.
