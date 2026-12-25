<!-- cspell:ignore mockups testid testids amiunderpaid jooble ashe -->

# Proposal: Jobs and Salary Pages (Phase 9b)

## Why

Phase 9a (`money-and-place`) connected a signed-in UK user's saved job, salary, workplace region, optional home region, student loan plan, and pension settings into `/account` and `/account/living`. Today, however, those saved settings stop at the account boundary:

1. `/jobs/[title]/[country]/[[location]]` searches render raw Reed/Jooble job cards with no comparison against the user's saved salary, tax/take-home settings, home rent, or typical regional pay for the searched occupation, and drop the advert date returned by Reed (`date`) so listings cannot be sorted by newest. (The date drives the `Newest` sort only; it is not shown on cards.)
2. `/account/living` and the dashboard do not yet link the user into a tailored job search (`Jobs for you`) pre-filled with their job title and workplace region.
3. Every public `/salary/[title]/[country]/[[location]]` page is ISR-cached (`routeRules` in `nuxt.config.ts`) and reads comparison figures only from `?compare=` in the URL, which is cumbersome for signed-in users and would risk writing or leaking their saved salary into the address bar or URL-sharing if passed via `buildConsumerSalaryRoute`.

Phase 9b bridges the signed-in profile onto `/jobs` and `/salary/...` strictly inside `<ClientOnly>` / authenticated client state, keeping cached HTML host-blind and query-blind (Platform Decision 4), keeping Reed data strictly on the website (`CODE_STANDARDS.md` §9.9), and adding zero extra Reed or Jooble API calls.

## What Changes

1. **Signed-in job advert comparisons (`/jobs` & `/salary/...` cards):**
   - Add a `POST /api/account/job-comparisons` endpoint (strictly gated with `requireSiteRequest`, `consumerAccountsEnabled`, IP rate limiting, and Firebase ID token verification via `requireConsumer`) that computes per-listing comparisons for up to 200 items (`country`, `title`, optional `soc`, optional visit-only `overrideSalary`, and minimal `{ id, locationName, salaryMin, salaryMax }`) using server-only UK geography resolution (`resolveUkLocation`), regional rents (`getGeoEconomics`), and regional typical occupation pay (`getRegionalOccupationPay` with `includeLive: false`), without calling Reed/Jooble or persisting any Reed-derived data.
   - Compute take-home monthly difference, annual gross pay difference (`Pay`), post-rent monthly difference (`After rent`), and top-of-range vs typical pay for the **searched** job in the advert's region (`Against typical pay`). Follow the 9a Scottish tax rule: apply Scottish bands when the user would live in Scotland (their living region for no-move/remote adverts; the advert's region for a move advert). Show `–` plus a clear reason when a figure cannot be resolved; render no comparison and sort last when an advert has no salary.
   - Update `AmICardRole.vue` so UK `consumerAccountsEnabled` signed-in views with a salary render the uniform four-figure layout from Screen 4 of `docs/user-login-feature/private/mockups/living.html` without adding extra charts, tags, or badges. Reuse the same four-figure card presentation on both `/jobs` and `/salary/...` job carousels.
2. **`/jobs` summary, filters, sorting, and advert date (`posted_at`):**
   - Extend `JobListing` in `shared/utils/market-data.ts` with optional `posted_at?: string` populated by `mapReedJobs` (from Reed's `date` `DD/MM/YYYY`) and `processJoobleData` (from Jooble's `updated`), keeping legacy cached `market_jobs_cache` entries servable without extra API calls.
   - When signed in with a saved salary on `/jobs/.../uk/...`, render the `"Compared with you"` summary bar across both `Exact matches` and `Similar jobs`, filter pills (`All`, `Pays more`, `No move`, `Worth a move`), and four sorts (`Relevance` default, `Most money left after rent`, `Biggest pay rise`, `Newest`). Signed-out users and signed-in users without a saved salary see the exact existing `/jobs` UI and sorts.
3. **`"Jobs for you"` entry points and East of England route slug fix:**
   - Add `'east-of-england': 'East Anglia'` to `REED_LOCATION_MAP` in `server/constants/locations.ts` so all 12 UK regions resolve cleanly to `/jobs/<job-slug>/uk/<region-slug>`.
   - Add the `"Jobs for you"` link to `/account/living` (matching Screen 2's 9b slot while keeping 9c's `"Where your job goes furthest"` excluded) and to `AccountDashboardMoneyCard.vue`.
4. **Automatic saved-salary hydration on every UK `/salary/...` page:**
   - Stop emitting `?compare=` from `buildConsumerSalaryRoute` when `consumerAccountsEnabled` is enabled.
   - On `/salary/[title]/uk/[[location]]`, after client hydration and `authStateReady()` inside `<ClientOnly>`, automatically hydrate KPI summary, MCA score, market and government comparisons, living costs (using saved student loan, pension %, pension method, and home region), job cards, and negotiation from the signed-in account's saved profile, paired with the `"Using your saved salary"` bar and visit-only `"Try another figure"` toggle (Screen 5). Never write the saved salary to `?compare` in the address bar.
5. **Privacy policy note:**
   - Add a `consumerAccountsEnabled`-gated `[JOSH_WORDING]` disclosure note in Section 7 of `privacy-policy.json` explaining that the saved salary, home region, student loan and pension are read on our server, while signed in, to work out job advert comparisons and salary-page figures, and are never shared with job sites, put in cached pages or links, or tracked.

## Scope

- Phase 9b capabilities only (`consumerAccountsEnabled` feature flag, UK accounts and UK `/jobs/.../uk/...` & `/salary/.../uk/...` routes only).
- Country parameter threading (`country` passed into `POST /api/account/job-comparisons` and comparison helpers) where zero-cost so Phase 10 US accounts integrate cleanly.
- Mocked Playwright E2E coverage across Chromium and Firefox (desktop and 390px phone) and ≥80% per-file unit test coverage on all modified and new files.

## Non-Goals

- Phase 9c (`Where your job goes furthest` regions ranking and its link on `/account/living`).
- `"Other roles for you"` on `/account` (deferred until after 6a).
- Phase 10 US accounts, US living costs, or changes to US `/jobs/.../usa/...` and `/salary/.../usa/...` routes.
- Any new feature flag or production database migration.
- Changes to public `/v1/` API endpoints or ISR caching of user-specific HTML.
