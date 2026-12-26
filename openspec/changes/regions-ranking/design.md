<!-- cspell:ignore mockups testid testids unscored amiunderpaid NISRA mockup slugifiable uncomputable googletagmanager -->

# Technical Design: Where Your Job Goes Furthest (Phase 9c)

## Context

Verified current state in the codebase (`docs/9c-decisions` after 9a `money-and-place` #231 and 9b `jobs-and-salary-pages` #232):

- `shared/utils/gbRegions.ts` exports `GB_REGIONS` (11 GB regions: England's 9 regions, Wales `W92000004`, Scotland `S92000003`, where `'East'` maps to `{ gss: 'E12000006', name: 'East of England' }`), `NORTHERN_IRELAND_GSS = 'N92000002'`, `ukRegionByGss`, and is browser-safe.
- `shared/utils/moneyAndPlace.ts` exports `placeContextOf`, `taxRegionForGss`, `SCOTLAND_REGION_GSS`, and `displayPounds`. `placeContextOf` returns `{ work, living, placeMode: 'both' | 'same' | 'fallback' }` or `null`.
- `shared/utils/takeHomePay.ts` exports `calculateTakeHome`, supporting `taxRegion: 'rUK' | 'scotland'`, `studentLoans`, `pensionPct`, and `pensionMethod`.
- `server/utils/engine/baselines.ts` exports `getRegionalOccupationPay(soc, regionGss)` returning `{ microNational, microRegional, regionalBasis, officialTitle, dataYear }` where `regionalBasis` is `'regional' | 'regional-estimated' | 'regional-parent' | 'national'`, cached in a bounded in-memory FIFO map (`BASELINE_CACHE_TTL_MS = 6h`, `BASELINE_CACHE_MAX_ENTRIES = 2000`).
- `server/api/explorer/regions.get.ts` already queries `getRegionalOccupationPay(soc, region.gss)` across `Object.values(GB_REGIONS)` and treats `regionalBasis === 'national'` as no regional data (`median: null`), and `i18n/locales/*/explorer.json` defines `explorer.basis.regional-estimated` and `explorer.basis.regional-parent` (plus `explorer.legend.estimated`).
- `server/utils/consumer/moneyAndPlace.ts` exports `typicalPayFor`, which **falls back to `microNational` (UK-wide)** — 9c MUST NOT call `typicalPayFor`.
- `server/utils/economics.ts` exports `getGeoEconomics(regionName)` with a 6-hour bounded cache (`ECONOMICS_CACHE_MAX_ENTRIES = 300`); 9a's pre-flight (24 Dec 2026) confirmed all 12 UK regions (`E12000001`–`E12000009`, `W92000004`, `S92000003`, `N92000002`) hold `uk_rents` documents in production Firestore.
- `server/utils/consumer/account.ts` provides `requireConsumerAccountsEnabled`, `limitConsumerByIp`, `requireConsumer`, `getConsumerAccount`, and `defineConsumerHandler`.
- `server/middleware/consumer-account-gate.ts` already returns HTTP `404` for all `/account/*` paths when `consumerAccountsEnabled !== true`.
- `shared/utils/hostRouting.ts` already redirects `amiunderpaid.com/account/*` to `amiunderpaid.co.uk/account/*` at the edge.
- `app/helpers/utility.ts` exports `buildConsumerJobsRoute({ jobTitle, matchedRole, location, country })` and `formatPounds`.
- `app/pages/account/living.vue` renders `living-jobs` (`"Jobs for you"`) at the bottom, matching `living.html` Screen 2's follow-on section. `e2e/money-and-place.spec.ts` currently asserts that `/account/living` renders only `['/account', '/account/settings#profile', '/account/progress', '/jobs/senior-finance-analyst/uk/south-east']` links.
- `app/components/AmI/Table.vue` renders a fixed `bg-slate-50` header without sticky column 2 (`Region`) or per-row living tint; modifying `AmITable.vue` for Screen 6's `bg-secondary-900` sticky header + sticky left `Region` column would add special-case props not needed anywhere else, so 9c uses a dedicated `AccountRegionsTable.vue` component (or direct table inside `/account/regions`).

## Goals / Non-Goals

**Goals:**

- Implement Phase 9c (`regions-ranking`) faithfully to `docs/user-login-feature/user-login-feature.md` ("Phase 9 decisions" 9c + "Missing figures" + "Checked while planning") and `docs/user-login-feature/private/mockups/living.html` (Screen 2 button + Screen 6 table).
- Justify a dedicated `regions-ranking` OpenSpec capability alongside the `money-and-place` delta (because `/account/regions`, `GET /api/account/regions-ranking`, and `shared/utils/regionsRanking.ts` introduce a distinct route, endpoint, ranking algorithm, and missing-figure contract on top of 9a's archived `money-and-place` capability).
- Keep the design cleanly country-parameterised (`country` passed at boundaries) while strictly UK-only (`country: 'uk'`) and gated behind `consumerAccountsEnabled`.

**Non-Goals:**

- No `"try another job"` selector (saved job group only).
- No house price column (monthly money after rent only).
- No Northern Ireland ASHE/NISRA occupation pay data.
- No US accounts / US states implementation (Phase 10).
- No new feature flag, no privacy policy edits (nothing new stored), and no analytics events on the table.

## Decisions

### 1. Dedicated Endpoint `GET /api/account/regions-ranking` vs Extending `GET /api/account/money-and-place`

**Decision:** Create a dedicated endpoint **`GET /api/account/regions-ranking`** (`server/api/account/regions-ranking.get.ts`, backed by `server/utils/consumer/regionsRanking.ts` and `shared/utils/regionsRanking.ts`) instead of adding the 11-region matrix to `GET /api/account/money-and-place`.

**Rationale:**

- `GET /api/account/money-and-place` runs on every `/account` dashboard visit (`MoneyCard.vue`) as well as `/account/living`. Adding 11 GB region baseline lookups + 11 region rent reads to `/account/money-and-place` would inflate dashboard latency and cold-cache Firestore queries even when the user never opens `/account/regions`.
- Separating the endpoints keeps `/account` and `/account/living` fast while allowing `/account/regions` to load its own data on demand and cache it per `uid` in `useRegionsRanking()` (`useState('consumer-regions-ranking', () => null)`), cleared alongside `clearMoneyAndPlace()` in `useConsumerAccount`.

**Security & `CODE_STANDARDS.md` §9.9 (`requireSiteRequest`):**

- `GET /api/account/regions-ranking` **does NOT need `requireSiteRequest(event)`**, under the same accepted §9.9 exception as `GET /api/account/pay` and `GET /api/account/money-and-place`:
  1. It takes **zero query parameters** and zero request-body inputs; every input (`salary`, `socCode`, `matchedRole`, `jobTitle`, `locationGss`, `homeLocationGss`, `liveWhereYouWork`, `studentLoan`, `pensionPct`, `pensionMethod`) is read from `consumer_accounts/{uid}` in Firestore.
  2. It serves **official ASHE Table 15 and ONS PIPR rent figures only** — zero Reed or Jooble data and zero calls to `computeBenchmark` / live job tiers.
  3. It enforces `requireConsumerAccountsEnabled()` (`404` when off), `limitConsumerByIp(event, 'regionsRankingRead')` (`60`/min in `CONSUMER_IP_LIMITS`), `requireConsumer(event)` (`401` when unauthenticated), `404` if no consumer account exists, `Cache-Control: private, no-store`, and opaque `503` via `defineConsumerHandler`.

### 2. Where Take-Home is Computed, Exact Math, and Deterministic Ranking / Tie-Breaking

**Decision:** Compute all take-home figures, rankings, and summary data **on the server** via a pure zero-I/O function `computeRegionsRanking(inputs)` in **`shared/utils/regionsRanking.ts`**, returning exact unrounded numbers to the browser; rounding (`formatPounds(displayPounds(value))`) happens strictly in the Vue presentation layer (`app/`).

**Rationale:**

- Server computation keeps regional pay and rent assembly atomic alongside tax calculation (`calculateTakeHome`), prevents client/server divergence, allows `computeRegionsRanking` to be unit-tested exhaustively in `shared/utils/tests/regionsRanking.spec.ts`, and allows `e2e/support/consumerCv.ts` to run the exact pure algorithm over fixture figures (matching `computeMoneyAndPlace` in 9a).
- Why exact math: `calculateTakeHome(...).netMonthly` returns exact pence (`Math.round(net / 12 * 100) / 100`); `leftAfterRent = typicalTakeHomeMonthly - rentAverage` and `yourPayThere = ownTakeHomeMonthly - rentAverage` are kept unrounded in the API JSON so ranking comparisons and summary counts never drift from rounded display values.

**Exact Ranking & Unranked Ordering Rules:**

- Iterate the 11 GB regions in canonical `GB_REGIONS` ONS order (`Object.values(GB_REGIONS)`):
  - `typicalPay`: if `regionalBasis !== 'national'` and `microRegional?.p50 > 0`, `{ annualPay: microRegional.p50, basis: regionalBasis }` (with `estimated: regionalBasis === 'regional-estimated' || regionalBasis === 'regional-parent'`); otherwise `null` (**never** use `microNational` / UK-wide pay).
  - `rent`: `geo?.rent?.average` when finite and `> 0`, else `null`.
  - `taxRegion`: `taxRegionForGss(region.gss)` — `'scotland'` for `S92000003`, `'rUK'` for the other 10 GB rows.
  - `typicalTakeHomeMonthly`: `typicalPay ? calculateTakeHome({ gross: typicalPay.annualPay, taxRegion, studentLoans, pensionPct, pensionMethod }).netMonthly : null`.
  - `leftAfterRent`: `typicalTakeHomeMonthly !== null && rent !== null ? typicalTakeHomeMonthly - rent.average : null`.
  - `yourPayThere`: `rent !== null ? calculateTakeHome({ gross: salary, taxRegion, studentLoans, pensionPct, pensionMethod }).netMonthly - rent.average : null` (computed even when `typicalPay === null`, never used for ranking).
- **Sorting:**
  - Partition into **ranked** (`leftAfterRent !== null`) and **unranked** (`leftAfterRent === null`).
  - **Ranked rows** sort by:
    1. `leftAfterRent` **descending** (exact float),
    2. `typicalPay.annualPay` **descending** (deterministic tie-breaker),
    3. `rent.average` **ascending**,
    4. Canonical `GB_REGIONS` index **ascending**.
  - **Rank assignment (`rank`):** Standard competition ranking (`1, 1, 3` when two ranked rows have strictly equal `leftAfterRent`, otherwise `index + 1`).
  - **Unranked rows** (`rank: null`) sort after all ranked rows:
    1. Rows with `rent !== null` (has `"Your pay there"`) before rows with `rent === null`,
    2. Canonical `GB_REGIONS` index **ascending**.

### 3. Keeping the 11 Regional Reads Cheap

**Decision:** Fetch the 11 GB regions in parallel via `Promise.all` calling `getRegionalOccupationPay(socCode, region.gss)` (`server/utils/engine/baselines.ts`) and `getGeoEconomics(region.name)` (`server/utils/economics.ts`), plus `getGeoEconomics(place.living.name)` only when `place.living.gss === NORTHERN_IRELAND_GSS` (so NI living rent is still fetched once for the user's current `now` baseline).

**Rationale:**

- Both underlying helpers already have 6-hour bounded in-memory caches (`BASELINE_CACHE_MAX_ENTRIES = 2000` for `(soc, regionGss)`, `ECONOMICS_CACHE_MAX_ENTRIES = 300` for regions). All 12 UK regions stay warm in `economics.ts` (`12 << 300`), and `baselines.ts` holds ~180 SOCs × 11 regions in memory (`2000` cap).
- This matches `server/api/explorer/regions.get.ts` (which fans `getRegionalOccupationPay` over `Object.values(GB_REGIONS)` in parallel) and `server/utils/consumer/jobComparisons.ts`, avoids duplicating Table 15 cascade logic, and requires zero new Firestore indexes or shared HTTP caching of personalised data.
- **Note on `explorer` cache:** Unlike `/api/explorer/regions`, `/api/account/regions-ranking` MUST NOT use `defineCachedEventHandler` because every response includes user-specific `yourPayThere`, `takeHome`, tags, and `summary` (`Cache-Control: private, no-store`).

### 4. Exact Wording of Every State (`[JOSH_WORDING]` Marked)

Mock-up copy from `docs/user-login-feature/private/mockups/living.html` and existing explorer/living keys are reused unmarked; all new wording is tagged `[JOSH_WORDING: ...]`:

- **Page header & navigation:**
  - Back link: `account.living.title` (`"How far your pay goes"`, linking to `/account/living`)
  - Page `<title>`: `account.regions.meta.title` = `"[JOSH_WORDING: Where your job goes furthest | Am I Underpaid]"`
  - Heading `<h1>`: `account.regions.title` = `"Where your job goes furthest"` (mockup)
  - Intro (using `matchedRole` — or `jobTitle` when `matchedRole` absent — since ASHE figures are for the matched job group): `account.regions.intro` = `"[JOSH_WORDING: {role} in each Great Britain region: typical pay, take-home, and what's left after average rent. Ranked by what's left.]"` (adapted from mockup `"Software developers in each region: typical pay, take-home, and what's left after average rent. Ranked by what's left."`)
  - Subtitle of user's own setup (mirrors `living.vue`): `account.living.subtitle.both` / `same` / `fallback` + `"Change"` (`/account/settings#profile`)
- **Preconditions (missing data):**
  - `missing_salary` / `missing_place`: reuse `account.money.card.no-salary-body` + `no-salary-link` / `no-place-body` + `no-place-link` (`/account/settings#profile`).
  - `missing_job_group`: `account.regions.no-job-group-body` = `"[JOSH_WORDING: Choose a matched job group for your role to see what it pays across Great Britain.]"` and CTA `account.regions.no-job-group-link` = `"[JOSH_WORDING: Add your job group]"` (`/account/settings#profile`).
- **Table headers, badges, cells:**
  - Headers: `#`, `Region`, `Typical pay`, `Take-home`, `Avg rent`, `Left after rent`, `Your pay there`, and blank action header (matching `living.html`).
  - Row tags: `"You live here"` (shown on `place.living.gss` when `placeMode === 'both'` or `'same'`; omitted when `placeMode === 'fallback'` so we don't falsely claim where they live when they only gave a work region), `"You work here"` (shown on `place.work.gss`). Row `place.living.gss` gets `bg-secondary-50` tint (including in `'fallback'` mode because living costs use it).
  - Estimated badge: `"Estimated"` (`explorer.legend.estimated` or `account.regions.estimated`), carrying tooltip/`title` + `aria-label` from `explorer.basis.regional-estimated` (`"Estimated from this region's average pay"`) or `explorer.basis.regional-parent` (`"Estimated from the wider occupation group in this region"`).
  - Missing pay or missing rent cell: `"No figure"` (`account.regions.no-figure`, mockup), with `–` (`account.regions.dash`) in dependent cells (`Take-home`, `Left after rent`, `Your pay there` if rent missing, and `#`).
  - Action link: `"Jobs"` (`account.regions.jobs`) with arrow icon, opening `buildConsumerJobsRoute({ jobTitle, matchedRole, location: region.name, country })`.
- **Summary banner states (`AccountRegionsSummaryBanner` or inside `regions.vue`):**
  1. **Some regions leave more (`moreCount > 0`, `currentLeftAfterRent !== null`):**
     - `moreCount` compares whole pounds (`Math.round` on both sides), as displayed, so a region showing the same amount as now is never counted (the 9b review lesson: a gain that rounds to £0 isn't a gain). Ranking stays on exact figures.
     - Banner tone: `'positive'` (`bg-positive-50 text-positive-700`).
     - Text (pluralised `count === 1` vs `count > 1`, from `living.html`): `"You have {now} a month after rent now. Typical pay for your job leaves more in {count} region, led by {region} ({amount}). | You have {now} a month after rent now. Typical pay for your job leaves more in {count} regions, led by {region} ({amount})."`
  2. **None leave more (`moreCount === 0`, `rankedCount > 0`, `currentLeftAfterRent !== null`):**
     - Banner tone: `'neutral'` (`bg-slate-50 text-slate-700`).
     - Text: `"[JOSH_WORDING: You have {now} a month after rent now. Typical pay for your job doesn't leave more in any region (highest is {region} at {amount}).]"`
  3. **All 11 GB regions have `"No figure"` (`rankedCount === 0`, `currentLeftAfterRent !== null`):**
     - Banner tone: `'neutral'`.
     - Text: `"[JOSH_WORDING: You have {now} a month after rent now. ONS doesn't publish a regional pay figure for your job group in any Great Britain region.]"`
  4. **Living region rent missing (`currentLeftAfterRent === null`):**
     - Banner tone: `'neutral'`.
     - If `rankedCount > 0`: `"[JOSH_WORDING: Typical pay for your job leaves most after rent in {region} ({amount}).]"`
     - Else: `"[JOSH_WORDING: ONS doesn't publish a regional pay figure for your job group in any Great Britain region.]"`
  5. **User lives or works in Northern Ireland (`inNorthernIreland: place.living.gss === NORTHERN_IRELAND_GSS || place.work.gss === NORTHERN_IRELAND_GSS`):**
     - Keeps their own `now` figure in the summary (from Northern Ireland rent + `'rUK'` tax bands when living in NI) and appends: `"[JOSH_WORDING: Northern Ireland isn't in the table because ONS publishes pay by job for Great Britain only.]"`
- **Footer note & `/account/living` button:**
  - Table footer: `"Ranked by what typical pay leaves after rent. \"Your pay there\" is what your own take-home would leave after that region's rent, if you could take your job with you. Take-home uses your student loan and pension, and Scottish tax bands in Scotland. \"Estimated\": ONS doesn't publish this job in that region, so it's worked out from the region's pay. \"No figure\": not even an estimate. Northern Ireland isn't listed: ONS's pay by job covers Great Britain only. Each \"Jobs\" link opens a job search there."` (from `living.html` Screen 6).
  - On `/account/living` follow-on section: `"Where your job goes furthest"` (`account.living.regions`) + hint `"[JOSH_WORDING: Compare typical pay and rent across Great Britain for your job]"` (`account.living.regions-hint`), rendered whenever `/account/living` is `ready` (even if `jobsRoute` is null).
  - Load error / retry: `"[JOSH_WORDING: We couldn't load regions for your job.]"` / `"Try again"`.

### 5. Sticky Header & Sticky Mobile `Region` Column Mechanics

To match `living.html` Screen 6 cleanly without bleed-through or z-index inversion on Chromium and Firefox:

- Scroll container: `overflow-auto bg-white shadow-sm max-h-[70vh] rounded-3xl` (inside `AccountPageShell` so the page itself never horizontally overflows at `390px`).
- Table: `w-full text-sm border-separate border-spacing-0`.
- `<thead>`:
  - Non-Region `<th>` cells: `sticky top-0 z-20 p-3 bg-secondary-900 text-white text-xs font-bold text-left whitespace-nowrap`.
  - `Region` `<th>`: `sticky top-0 left-0 z-30 p-3 bg-secondary-900 text-white text-xs font-bold text-left whitespace-nowrap` (highest z-index so it stays above both scrolling headers and scrolling `Region` body cells).
- `<tbody>`:
  - `Region` `<td>`: `sticky left-0 z-10 p-3 font-bold border-b border-slate-100 min-w-36` with explicit opaque background (`bg-secondary-50` for the living row, `bg-white` for all other rows) so scrolled columns never bleed through on mobile.

### 6. Phase 10 (US States) Readiness & UK-Specific Boundaries

`computeRegionsRanking` and `GET /api/account/regions-ranking` accept/inspect `country` (`account.country`) explicitly:

- When `account.country !== 'uk'`, `getConsumerRegionsRanking` returns `{ status: 'unsupported_country' }` (never hardcoding UK assumptions in shared response wrappers or `buildConsumerJobsRoute({ ..., country: profile.country })`).
- **Pieces that remain UK-specific in 9c (for Phase 10 to branch/parameterise):**
  1. Region list: `GB_REGIONS` (`11` GB regions, excluding `NORTHERN_IRELAND_GSS`) vs US states + DC.
  2. Official occupation pay source: `getRegionalOccupationPay` (ONS ASHE Table 15 by 4-digit UK SOC) vs BLS OEWS by state + US SOC.
  3. Rent source: `getGeoEconomics` (ONS PIPR regional monthly rents) vs US state rent dataset.
  4. Take-home tax rules: `calculateTakeHome` + `taxRegionForGss` (`'scotland'` vs `'rUK'`, UK NI, UK student loans) vs US federal/state tax rules.
  5. Route/host gating: `definePageMeta({ country: 'uk' })` on `app/pages/account/regions.vue` and `shared/utils/hostRouting.ts` redirecting `amiunderpaid.com/account/*` to `.co.uk`.
  6. Currency formatting: `formatPounds` (`£`, `en-GB`).

## Risks / Trade-offs

- **Cold-cache latency on first SOC lookup:** Calling `getRegionalOccupationPay` for 11 GB regions in parallel on an uncached SOC fires up to 44 small Firestore queries (`Promise.all`), taking a few hundred milliseconds on the first hit before warming the 6-hour in-memory cache (`baselines.ts`). Acceptable for an on-demand sub-page; if needed later, a single SOC-level cache wrapper can sit around the 11-region lookup without changing any API contract.
- **No `AmITable.vue` reuse:** Keeping `AccountRegionsTable.vue` separate avoids adding sticky-column and dark-header props to `AmITable.vue` for a single consumer screen, keeping existing `AmITable` callers untouched.
- **Missing-rent defensive branch:** Even though 9a's pre-flight (24 Dec 2026) verified all 12 UK regions hold `uk_rents` in production, local emulators or partial seed states may lack a rent doc; degrading missing-rent rows to unranked (`"No figure"` / `–`) prevents 503 crashes.

## Open Questions for Josh

- **Copy review (`[JOSH_WORDING]`):** Confirm the exact wording for the `"no regions leave more"`, `"all 11 regions have no figure"`, `"Northern Ireland user"` summary note, `"no matched job group"` prompt, and `/account/living` hint marked `[JOSH_WORDING: ...]` in §4.
- **Pre-flight re-check against production Firestore:** Implementation task 0.1 re-runs the read-only check on `uk_rents` for all 12 UK regions (last verified 24 Dec 2026 in 9a) before implementation begins.
