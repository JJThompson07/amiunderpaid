<!-- cspell:ignore mockups testid testids unscored amiunderpaid ctyua ashe jooble ukgeo sublabel -->

# Design: Jobs and Salary Pages (Phase 9b)

## Context & Governing Constraints

- **Source of truth:** `docs/user-login-feature/user-login-feature.md` (Platform Decisions 1 & 4; Phase 9b decisions, 25 Dec 2026; Checked for 9b) and `docs/user-login-feature/private/mockups/living.html` (Screens 4 and 5).
- **Platform boundaries (`CODE_STANDARDS.md` & `AGENTS.md`):**
  - Cached `/salary/**` HTML remains strictly host-blind, query-blind, and user-blind (Decision 4). All saved profile data and comparison figures render exclusively inside `<ClientOnly>` after hydration.
  - Reed data stays on the website (`CODE_STANDARDS.md` §9.9). Any endpoint receiving Reed listings or returning Reed-derived comparisons calls `requireSiteRequest(event)` first, stores nothing Reed-derived, and adds **zero** Reed or Jooble API calls.
  - Nothing Reed- or user-specific is cached in `localStorage` or written to the address bar (`?compare` never holds the saved salary).
  - Analytics never tracks before consent, never sends salary, region, take-home, or comparison values, and sort/filter events (if emitted) contain only the option key.
  - Behind `consumerAccountsEnabled` and gated to `'UK'` only for 9b, while passing `country` explicitly at API/helper boundaries so Phase 10 (US accounts) plugs in cleanly.

---

## Decision 1: Where Advert Figures Are Computed & Security Model

### Decision

Compute per-advert comparisons on the server in a new endpoint **`POST /api/account/job-comparisons`**, delegating pure math to **`shared/utils/jobComparison.ts`**, invoked from the browser via **`app/composables/useJobComparisons.ts`** strictly after client auth hydration.

### Justification

1. `resolveUkLocation` (`shared/utils/ukGeo.ts`) loads full UK postcode/LAD/CTYUA/region datasets and is **strictly server-only** (`AGENTS.md` / prompt constraint: never import `ukGeo.ts` from `app/**`). An advert string such as `"Guildford, Surrey"`, `"Leeds"`, or `"Belfast"` cannot be mapped reliably to a UK region in the browser without shipping that dataset.
2. Regional rents (`uk_rents` via `getGeoEconomics`) and regional occupation benchmarks (`uk_regional_occupation_benchmarks` via `getRegionalOccupationPay`) are server-only Firestore collections.
3. Computing comparisons in one batched `POST` call (`items.length <= 200`, matching `/jobs` max 100 exact + 100 similar) keeps take-home, tax region, rent lookup, and ONS regional pay lookup in one deterministic pipeline (`shared/utils/jobComparison.ts`) shared cleanly between server tests and UI state.

### Endpoint Guard Stack & Contract (`server/api/account/job-comparisons.post.ts`)

Guards execute in this strict order:

1. Handler exported as `defineEventHandler(async (event) => { requireSiteRequest(event); ... })` so `server/utils/tests/siteRequestCallers.spec.ts` verifies `requireSiteRequest(event)` is first in the handler AST, preventing third-party sites from submitting arbitrary listings (`CODE_STANDARDS.md` §9.9).
2. `requireConsumerAccountsEnabled()`.
3. `limitConsumerByIp(event, 'jobComparisons')` using a new key `'jobComparisons'` added to `CONSUMER_RATE_LIMITS` in `server/utils/consumer/rateLimit.ts` (e.g., `120` requests / `15m`, accommodating pagination/re-searches/salary-try-another-figure interactively).
4. `const { uid } = await requireConsumer(event);` — verifies Firebase ID token; unauthenticated callers receive `401`.
5. Set `Cache-Control: private, no-store` on the response.
6. Validate request body with explicit schema/bounds:
   - `country`: `'UK' | 'USA'` (non-`'UK'` returns `{ supported: false, reason: 'unsupported_country', comparisons: {} }` with `200`, zero hard-coding inside consumer components so Phase 10 only adds a US branch).
   - `title`: non-empty trimmed string (`max 200` chars).
   - `soc`: optional string (`max 20` chars).
   - `overrideSalary`: optional finite positive number (`0 < overrideSalary <= 10_000_000`), used on `/salary/...` when the user tests `"Try another figure"` without saving it.
   - `items`: array of `{ id: string; locationName: string; salaryMin: number | null; salaryMax: number | null }`, `0 <= items.length <= 200`. Reject oversized/malformed payloads with opaque `400`.
7. Read the user's saved consumer profile + latest salary (`getConsumerAccount(uid)` / `getConsumerSalary(uid)`), wrapped cleanly in opaque `503` handling (`CODE_STANDARDS.md` §9.3–9.4 — never expose provider/Firestore details in `statusMessage`). If the user has no effective salary (`overrideSalary` absent and saved salary `<= 0` or missing), return `{ supported: true, hasSalary: false, baseline: null, comparisons: {} }`.
8. **Zero external job-provider calls and zero persistence:** The endpoint NEVER calls Reed or Jooble and NEVER writes any Reed listing, `locationName`, or derived comparison into Firestore, logs, or analytics.

---

## Decision 2: Searched Job SOC Resolution & Regional Typical Pay on `/jobs`

### Decision

Resolve the **searched** job's SOC code inside `POST /api/account/job-comparisons` using `resolveRole({ country: 'UK', title, soc })` (`server/utils/engine/resolveRole.ts`) only when the request carries no `soc`, and query `getRegionalOccupationPay(resolvedSoc, regionGss)` (`server/utils/engine/baselines.ts`, official ASHE only, no live job-board data) through 9a's `typicalPayFor` fallback once per distinct resolved GB region in the batch.

### Justification

- `/jobs/[title]/[country]/[[location]].vue` currently calls `fetchJobs` (`/api/market-data/jobs`), which does not run `benchmark.get.ts` or return a SOC match on cache miss, whereas `resolveRole` is already lightweight, cached/in-memory/Firestore-backed, and runs **no** Reed/Jooble calls (`useJobs` optionally forwards `cachedGovIdCode` as `soc` when available, otherwise `resolveRole` maps `title` identically to the salary engine).
- **Resolve once per page, not per request.** `resolveRole` has no cache and its fuzzy tier is an Algolia search, so the response returns `resolvedSoc` (or `null`), and `useJobComparisons` sends it back as `soc` on every later call for that page (re-sorts, filters, "Try another figure"). The first call also uses `cachedGovIdCode` from `useJobs` as `soc` when present, so most pages make no Algolia call at all. A page that resolved to `null` sends `soc: null` with a `socResolved: true` flag so it isn't retried.
- By batching distinct `regionGss` values in the request (at most 11 GB regions + `'N92000002'`), `POST /api/account/job-comparisons` executes at most **12 `getGeoEconomics` calls and 11 `getRegionalOccupationPay` calls** (both 6-hour LRU cached in memory), taking single-digit milliseconds after warm-up and avoiding N+1 queries across 200 adverts.

### Edge Cases for `Against typical pay` & Reason Wording

When `Against typical pay` cannot be computed, the card keeps its fourth row, displays `–` as the value, and shows an explicit `[JOSH_WORDING]` reason beneath:

1. **Unmatched search title (`resolvedSoc === null`):**
   - `Against typical pay`: `–`
   - Reason: `[JOSH_WORDING: "No typical pay match for this search"]`
2. **No regional figure (Northern Ireland, or a GB region where ASHE Table 15 has no cell for that SOC):**
   - Use the UK-wide figure for the searched job, exactly as 9a's `typicalPayFor` does (`server/utils/consumer/moneyAndPlace.ts`, which falls back to `microNational` from `getRegionalOccupationPay` in `server/utils/engine/baselines.ts`). Josh, 25 Dec 2026: the numbers must agree across the site.
   - Subtext: `[JOSH_WORDING: "Typical in the UK: {£X}"]`. Rent in `N92000002` still resolves via `uk_rents/N92000002`, so `After rent` is computed normally.
   - Only when there is no UK-wide figure either: `–` with `[JOSH_WORDING: "No official figure for this job"]`.
3. **Advert place cannot be placed in any UK region (`unresolved`):**
   - Applies to strings such as `"United Kingdom"`, `"England"`, `"Great Britain"`, `"Nationwide"`, `"Multiple Locations"`, empty strings, or unrecognised place names.
   - `Against typical pay`: `–`
   - Reason: `[JOSH_WORDING: "Can't place this advert in a region"]`

---

## Decision 3: Advert Location Classification, Tax Rule & Four-Figure Math (`shared/utils/jobComparison.ts`)

### Place Classification Rules (Server helper `server/utils/consumer/resolveAdvertPlace.ts`)

Given `locationName: string`:

1. **Remote check (runs only when no place resolves):** Run the UK geo resolution in step 2 first. If a place resolves (e.g. `"London (hybrid, remote)"` → London: hybrid means going into the office), use it. Only when no place resolves and `locationName` matches `/\b(remote|work from home|working from home|wfh|home[- ]?based)\b/i` is the advert classed as remote:
   - Classification: `'remote'`
   - `isMove = false` (no move)
   - Effective living region for tax: user's current living region (`livingRegionGss`: `homeRegionGss` when set and `!liveWhereWork`, otherwise `workRegionGss`)
   - Effective region for `Against typical pay`: user's **work** region (`workRegionGss`)
   - `After rent` sublabel: `"No move: same rent"` (i18n)
   - `afterRentDiffMonthly = takeHomeDiffMonthly` (rent cancels to £0 difference even if `uk_rents` has any gap)
2. **UK geo resolution (runs first):** Trim `locationName` and call `resolveUkLocation(candidate)` (with country `'UK'`). If null, try splitting on `,` / `/` / `(` and taking the first resolving token (e.g. `"Reading, Berkshire"` -> `"Reading"` -> South East; `"Bristol (Hybrid)"` -> `"Bristol"` -> South West), rejecting bare country/multi-region terms (`"United Kingdom"`, `"UK"`, `"England"`, `"Nationwide"`, `"Great Britain"`).
   - If resolved to a `regionGss` (one of the 12 UK regions `E12000001..E12000009`, `W92000004`, `S92000003`, `N92000002`):
     - Classification: `'region'`
     - `isMove = advertRegionGss !== workRegionGss && advertRegionGss !== livingRegionGss` (note: matching **either** where they live OR where they work counts as No move per Phase 9b prompt: `"No move (where they live or work, or remote)"`)
     - Effective tax region:
       - If `!isMove`: user's current `livingRegionGss` (`'scotland'` iff `livingRegionGss === 'S92000003'`, else `'rUK'`).
       - If `isMove`: `advertRegionGss` (`'scotland'` iff `advertRegionGss === 'S92000003'`, else `'rUK'`).
     - `After rent` sublabel: `"No move: same rent"` if `!isMove`, else `"If you moved to {advertRegionName}"`.
     - If `!isMove`: `afterRentDiffMonthly = takeHomeDiffMonthly` (same living rent before and after).
     - If `isMove`: fetch `advertRent = regionRentMonthly(advertRegionGss)` and `currentRent = regionRentMonthly(livingRegionGss)`. If either is missing (`null`), `After rent` shows `–` with `[JOSH_WORDING: "No rent figure published for this move"]`. Otherwise `afterRentDiffMonthly = (advertNetMonthly - advertRent) - (currentNetMonthly - currentRent)`.
     - `Against typical pay`: look up typical annual pay for searched `soc` in `advertRegionGss`.
   - If unresolved (`null`):
     - Classification: `'unresolved'`
     - `isMove = null` (neither `No move` nor `Worth a move` filter matches)
     - Effective tax region: falls back to user's current `livingRegionGss` so `Take-home` and `Pay` still calculate cleanly.
     - `After rent`: `–` with `[JOSH_WORDING: "Can't place this advert in a region"]`
     - `Against typical pay`: `–` with `[JOSH_WORDING: "Can't place this advert in a region"]`

### Four Figures & Card Order (`AmICardRole.vue`)

When `advert.salaryMax == null || advert.salaryMax <= 0` (no salary on the advert — note `salaryMin` only without `salaryMax` should normalize `effectiveTop = Math.max(salaryMin ?? 0, salaryMax ?? 0)` cleanly, and if `<= 0` it has no salary):

- No comparison rows are rendered (matches today's salary-less card state). Sorts last under every signed-in sort, including `Relevance` and `Newest` (Josh, 25 Dec 2026).

When a priced advert (`effectiveTop > 0`) is shown to a signed-in UK user with an effective salary `baselineSalary > 0`:

1. **Main band (Row 1 — Monthly take-home difference):**
   - `advertNetMonthly = calculateTakeHome(effectiveTop, advertTaxRegion, studentLoan, pensionPct, pensionMethod).monthlyTakeHome`
   - `currentNetMonthly = calculateTakeHome(baselineSalary, currentTaxRegion, studentLoan, pensionPct, pensionMethod).monthlyTakeHome`
   - `takeHomeDiffMonthly = Math.round(advertNetMonthly - currentNetMonthly)`
   - Band styling follows `living.html` Screen 4:
     - `takeHomeDiffMonthly > 0`: green band (`+£310` with `a month take-home` under it, as Screen 4)
     - `takeHomeDiffMonthly < 0`: red band (`−£140`, `a month take-home`)
     - `takeHomeDiffMonthly === 0`: neutral band (`£0`, `a month take-home`)
   - Beside the main figure in the same band: the formatted advert range (`£52k–£58k`) or single salary (`£52k`). Note: fix the pre-existing `hasRange` array truthiness check in `AmICardRole.vue` line 154 (`Boolean(props.salaryMin && props.salaryMax && props.salaryMax !== props.salaryMin)`) while updating the component.
2. **Row 2 (`Pay`):**
   - `payDiffAnnual = Math.round(effectiveTop - baselineSalary)` (comparing top of advert range against user's salary; formatted `+{£6,000}/yr` / `-{£2,000}/yr` / `£0/yr`).
3. **Row 3 (`After rent`):**
   - Value: formatted `afterRentDiffMonthly` (`+£310 a month`, `−£260 a month`, `£0 a month`, wording as Screen 4) or `–`.
   - Subtext: `"No move: same rent"` (no-move/remote), `"If you moved to {regionName}"` (move), or `[JOSH_WORDING]` reason when `–`.
4. **Row 4 (`Against typical pay`):**
   - When `typicalAnnual > 0`: `typicalDiffAnnual = Math.round(effectiveTop - typicalAnnual)` (`+£6,000 above` / `-£3,000 below` / `[JOSH_WORDING: "Same as typical"]`) and subtext `Typical: {£52,000}/yr in {regionName}` (or `{workRegionName}` for Remote).
   - When unavailable: `–` + exact `[JOSH_WORDING]` reason from Decision 2.

No extra charts, tags, or badges are added to the card. On `/jobs` and `/salary/...` job carousels, the **exact same `<AmICardRole>` layout** renders these 4 figures. The advert date (`posted_at`) is used only by the `Newest` sort and is NOT shown on the card: Screen 4 has no date line, and Josh decided no extra tags.

---

## Decision 4: Advert Date (`posted_at`) & Legacy `market_jobs_cache` Docs

### Decision

Add optional `posted_at?: string` (ISO `YYYY-MM-DD` or ISO timestamp) to `JobListing` in `shared/utils/market-data.ts`:

- **Reed (`server/utils/reed.ts`):** Extend `ReedJobResponse` with optional `date?: string` (Reed API 1.0 `DD/MM/YYYY`, e.g. `"21/09/2021"`). Parse strictly with `/^(\d{2})\/(\d{2})\/(\d{4})$/` into `YYYY-MM-DD` (`posted_at`), ignoring invalid dates.
- **Jooble (`server/utils/jooble.ts`):** Normalize `job.updated` via `Date.parse` into ISO `YYYY-MM-DDTHH:mm:ss.sssZ` (or `YYYY-MM-DD`) when valid, assigning `posted_at`.
- **Fallback (`server/utils/fallback.ts`):** Leave `posted_at` undefined on static fallback items (safe optional type).
- **Legacy `market_jobs_cache` documents:** Existing cached documents stored in Firestore before 9b deployed have no `posted_at` field. They remain valid and servable with **zero cache invalidation** (so 9b causes zero extra Reed or Jooble calls). Under the `newest` sort in `sortListings`:
  - Items with valid `posted_at` are sorted descending by timestamp (`Date.parse(b.posted_at) - Date.parse(a.posted_at)`).
  - Undated items (`!posted_at`) sort after dated items, keeping their relevance order.
  - **Adverts with no salary sort last under every signed-in sort** (`Relevance`, `Most money left after rent`, `Biggest pay rise`, `Newest`), after all priced adverts, each group keeping that sort's order (Josh, 25 Dec 2026). Signed out, or signed in without a saved salary, the order is exactly as today.

---

## Decision 5: `/jobs` Summary, Filters, Sorts & URL Hygiene

When `consumerAccountsEnabled && country === 'UK' && signedInWithSalary`:

1. **`"Compared with you"` summary card** above `Exact matches` / `Similar jobs` (always visible on signed-in `/jobs` with a saved salary, across **both** tiers combined):
   - `"Pay more than you"`: count of priced adverts where `payDiffAnnual > 0` (`X pay more than you` / total priced count or across results).
   - `"Biggest pay rise"`: max positive `payDiffAnnual` (a year, as Screen 4's `+£10,000 a year`) across priced adverts (or `–` when none pay more).
   - `"Most money left after rent"`: max positive `afterRentDiffMonthly` across adverts with resolved `afterRentDiffMonthly` (or `–` when none beat current).
2. **Filter pills** (using `AmI` buttons / pill controls matching `living.html` Screen 4):
   - `all` (`All`, default)
   - `pays_more` (`Pays more`): `payDiffAnnual > 0`
   - `no_move` (`No move`): `placeKind === 'remote'` or `isMove === false`
   - `worth_move` (`Worth a move`): `isMove === true && afterRentDiffMonthly !== null && afterRentDiffMonthly > 0`
   - Filters apply identically inside both `Exact matches` and `Similar jobs` (showing an empty-state reset prompt `[JOSH_WORDING]` if a filter hides all results).
3. **Sort dropdown (`JobSortMode`):**
   - Signed out OR signed in without a saved salary: unchanged (`relevance`, `salary_max`, `salary_min`).
   - Signed in with saved salary (`UK`):
     - `relevance` (`Relevance`, default)
     - `after_rent` (`Most money left after rent`) — descending by `afterRentDiffMonthly` (items missing `afterRentDiffMonthly` e.g. unresolved place sort after resolved priced items; salary-less last)
     - `biggest_rise` (`Biggest pay rise`) — descending by `payDiffAnnual` (salary-less last)
     - `newest` (`Newest`) — descending by `posted_at` timestamp (undated after dated; salary-less last)
   - Because comparisons load client-side post-hydration, default sort on SSR is `relevance` (host/user-blind), preventing any SSR/client mismatch, and `?sort=` keeps working cleanly without carrying any salary or region.
4. **URL & Analytics rule:** Never write user salary, region, or comparison figures to the URL or GA4 events. Sort/filter interactions only track the option key (`sort` / `filter`) after explicit analytics consent, never salaries/regions/amounts.

---

## Decision 6: Salary Pages (`/salary/...`) Post-Hydration Profile Loading Without Layout Flash

### Decision

1. **Remove `?compare=` emission for signed-in flows:**
   - Update `buildConsumerSalaryRoute` (`app/helpers/utility.ts`) to omit `?compare` whenever `consumerAccountsEnabled` is active (or accept an explicit flag defaulting to omitting `?compare` so signed-in account links never leak salary into URLs).
   - Update `useLocationEngine.ts` watcher (`lines 409–416`): introduce `savedSalaryActive: Ref<boolean>` (true whenever the signed-in UK profile's saved salary is loaded). While `savedSalaryActive.value` is true (or during visit-only `"Try another figure"` override when signed in), **NEVER** call `navigateTo({ query: { ...compare } })`.
   - When signed out, `?compare=` behaves identically to today.
2. **Atomic post-hydration apply (`<ClientOnly>` + `authStateReady()`):**
   - On `/salary/[title]/[country]/[[location]].vue`, SSR renders with `userSalary = 0` (cached, query-blind, user-blind per Platform Decision 4 and `CODE_STANDARDS.md` §2).
   - Inside `onMounted` (`useLocationEngine` / page hydration coordinator), when `consumerAccountsEnabled && country === 'UK'`:
     - Wait for `await auth?.authStateReady()`. If `currentUser.value` exists:
       1. Fetch `GET /api/account` (the profile read; `server/api/account/index.get.ts`) and `GET /api/account/money-and-place` (or a single combined read / parallel `Promise.all` with `useJobComparisons`) **before** setting reactive salary/settings refs.
       2. Also check if the user already has a saved salary (`savedSalary > 0`). If so, apply **`userSalary` (`effectiveSalary = tryAnotherSalary ?? savedSalary`), `savedStudentLoan`, `savedPensionPct`, `savedPensionMethod`, `homeRegionGss`, `homeRegionName`, and job card comparisons in a single synchronous tick**, preventing partial intermediate recalculations across KPI, MCA, Market, Government, Living costs, Negotiation, and Job cards.
   - **Preventing layout jump / signed-out flash:**
     - Reserve the fixed-height `<ClientOnly>` `"Using your saved salary"` slot (shown as a lightweight neutral skeleton placeholder ONLY when `currentUser.value` is truthy while profile fetch is in flight, hidden immediately if no saved salary exists) so once hydrated, cards and sections update in place without inserting an unexpected banner above the fold later.
     - Note: if an anonymous user lands on `/salary/...`, `currentUser.value` is null immediately or on `authStateReady()` so zero extra banner space is left behind.
3. **`"Try another figure"` interaction (Screen 5):**
   - Clicking `"Try another figure"` opens an inline input pre-filled/focused for a visit-only annual salary (`overrideSalary` held in page/composable state, not saved to Firestore, not saved to `localStorage`, and never written to `?compare`).
   - Submitting a positive number recomputes KPI, MCA, Market, Government, Living costs, Negotiation, and re-runs `POST /api/account/job-comparisons` with `overrideSalary`, updating the bar text cleanly (`"Trying £X/yr (your saved salary is £Y/yr)"` with `"Use your saved £Y"` reset button — `[JOSH_WORDING]`).
4. **Living costs integration (`Section/LivingCosts/` & `useLivingCosts.ts`):**
   - Extend `SectionLivingCostsSection.vue` / `useLivingCosts.ts` to accept optional signed-in defaults (`studentLoan`, `pensionPct`, `pensionMethod`, `homeRegionGss`, `homeRegionName`, `homeRentMonthly`, `homeHousePrice`).
   - When signed in with saved settings on `/salary/...`, initialize/use the account's saved student loan & pension **instead of** overwriting browser `localStorage` (`useLivingCosts` reads/writes `localStorage` only for signed-out / manual edits when no saved account settings override is active), and display the home-region comparison figure beside the page's location figure (`RentBurden` / `HousePrice`) using data already returned from `/api/account/money-and-place` (or a thin region economics lookup) inside `<ClientOnly>`.

---

## Decision 7: `"Jobs for you"` Entry Points & East of England Slug Fix

1. **`REED_LOCATION_MAP` fix (`server/constants/locations.ts`):**
   - `UK_REGIONS` names `E12000006` `"East of England"`, whose `slugify()` output is `'east-of-england'`. Today `REED_LOCATION_MAP` only has `'east': 'East Anglia'`. Add `'east-of-england': 'East Anglia'` (keeping `'east': 'East Anglia'` for backward compatibility) so `/jobs/<role>/uk/east-of-england` works just like the other 11 regions.
2. **Entry point placement:**
   - **`/account/living`** (`app/pages/account/living.vue`): render `"Jobs for you"` inside the bottom action block shown in Screen 2 of `living.html` (`9b`'s link only; do **not** render 9c's `"Where your job goes furthest"` link yet).
   - **`AccountDashboardMoneyCard.vue`**: render `"Jobs for you"` as a secondary link alongside `"See the full picture"` when the user has a saved job (`buildConsumerJobsRoute(jobTitle, matchedRole, workRegionName)`). Leaving `AccountDashboardNextMove.vue`'s 3-column grid intact avoids disrupting the deferred `"Other roles for you"` card (`what-next-jobs`).

---

## Decision 8: Phase 10 (US Accounts) Readiness & UK-Specific Boundaries

Per prompt instruction, keep Phase 10 easy to extend without widening 9b's scope:

- **Country-parameterized now:** `POST /api/account/job-comparisons` takes `{ country }` (`'UK' | 'USA'`); `useJobComparisons` and `resolveAdvertPlace` accept `country`; `/jobs` and `/salary/...` gate on `country === 'UK'`.
- **Currently UK-specific (clearly isolated for Phase 10):**
  - `resolveUkLocation` (`shared/utils/ukGeo.ts`) & `GB_REGIONS` / `NORTHERN_IRELAND_GSS`
  - `calculateTakeHome` (`'rUK' | 'scotland'`, Student Loan Plans 1/2/4/5/PG, UK NI & pension methods)
  - `uk_rents` & `uk_regional_occupation_benchmarks` (ASHE Table 15)
  - `REED_LOCATION_MAP` and Reed (`date` `DD/MM/YYYY`) provider fields

---

## Open Questions for Josh

1. **`[JOSH_WORDING]` copy review:** All new strings not taken verbatim from `living.html` Screens 4–5 (specifically the `"–"` reason captions, `"Same as typical"` / zero-diff labels, empty-filter message, `"Trying £X/yr..."` reset text, and Privacy Policy Section 7 job-comparison note) will be marked `[JOSH_WORDING: ...]` in `en-GB.json` and `en-US.json` for approval before merge.
2. **Resolved (Josh, 25 Dec 2026):** adverts with no salary sort last under every signed-in sort, including `Relevance` and `Newest`.
3. **Resolved (Josh, 25 Dec 2026):** Northern Ireland, or a region with no ASHE cell for the job, uses the UK-wide figure, labelled "Typical in the UK", as 9a does.
