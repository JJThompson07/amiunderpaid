<!-- cspell:ignore mockups testid testids unscored amiunderpaid -->

# Technical Design

## Context

Verified current state in the codebase (`docs/9-decisions` after `5c` `report-framework` #230):

- `shared/utils/gbRegions.ts` exports `GB_REGIONS` (11 GB regions, where `'East'` maps to `{ gss: 'E12000006', name: 'East of England' }`), `NORTHERN_IRELAND_GSS = 'N92000002'`, and `asheRegionName`. It is browser-safe (`ukGeo.ts` imports the ~120 KB `shared/data/uk-geo.json` and is SERVER-ONLY).
- `shared/data/uk-geo.json` `regions` and `places` contain all 12 canonical UK regions and nations (`E12000001`–`E12000009`, `W92000004`, `S92000003`, `N92000002`), and `resolveUkLocation(name)` resolves every one of the 12 region names (including `'East of England'`, `'Wales'`, `'Scotland'`, `'Northern Ireland'`) to `{ level: 'region', gss, regionGss: gss, regionName }`.
- `shared/utils/consumerAccount.ts` and `server/utils/consumer/account.ts` currently store `location` and `locationGss` on `consumer_accounts/{uid}` via `resolveUkLocation(normalizeLocationInput(input.location))`. `server/utils/consumer/pay.ts` (`getConsumerPaySummary`) and `app/helpers/utility.ts` (`buildConsumerSalaryRoute`) read `account.location`.
- `server/utils/engine/baselines.ts` (`getMicroBaselines`, `getRegionalOccupationPay`) resolves `location` via `resolveUkLocation(location)?.regionGss`: the 11 GB regions query `uk_regional_occupation_benchmarks` (ASHE Table 15), and Northern Ireland (`N92000002`) falls back to `basis: 'national'`.
- `server/utils/economics.ts` (`getGeoEconomics`) reads `uk_economic_indicators/cpih`, `uk_rents`, and `uk_house_prices` with a 6-hour bounded in-memory cache (`ECONOMICS_CACHE_TTL_MS`).
- `server/utils/economicsSync.ts` (`syncCpih`) already fetches and parses the entire ONS L522 CPIH timeseries (`CPIH_URL`), then slices `points.slice(-CPIH_SERIES_MONTHS)` (`CPIH_SERIES_MONTHS = 25`) when writing `uk_economic_indicators/cpih.series`.
- `shared/utils/takeHomePay.ts` (`calculateTakeHome`) computes annual/monthly net pay, income tax (`taxRegion: 'rUK' | 'scotland'`), NI, student loans (`'plan1' | 'plan2' | 'plan4' | 'plan5' | 'postgraduate'`), and pension (`pensionPct`, `pensionMethod: 'salary_sacrifice' | 'net_pay' | 'relief_at_source'`, `pensionReliefClaimable`).
- `app/composables/useLivingCosts.ts` reads/writes `living_costs_student_loan`, `living_costs_pension_pct`, and `living_costs_pension_method` in `window.localStorage` for public `/salary/**` pages.
- `server/utils/consumer/salaryHistory.ts` and `salaryHistoryStore.ts` manage `consumer_accounts/{uid}/salary_history` (`onboarding | settings | nudge | unchanged | backfill`, max `100` entries).
- `app/pages/account/index.vue` renders inside `AccountPageShell` in order: `Banner` -> `SalaryNudge` (conditional) -> `ScoreCard | PayCard` (`min-[900px]:grid-cols-2`) -> `QuickQuestions` (conditional) -> `Profile | CVs` (`min-[900px]:grid-cols-5`) -> `NextMove` -> `ProgressCard` -> `ReportsCard`.
- `app/pages/account/settings.vue` uses a sticky left side nav + section cards (`#account`, `#profile`, `#privacy`, `#ai-depth`, `#danger`).
- `server/utils/consumer/account.ts` (`deleteConsumerAccount`) calls `db.recursiveDelete(ref)` on `consumer_accounts/{uid}` (removing the account doc and all sub-collections, including `salary_history`).

### Pre-flight verification (run 24 Dec 2026 against production Firestore)

A read-only query against production Firestore confirmed:

1. **All 12 UK regions have both `uk_rents` and `uk_house_prices`:**
   - `E12000001` (North East): rent `2026-11` (£797), house price `2026-10` (£168,230)
   - `E12000002` (North West): rent `2026-11` (£982), house price `2026-10` (£221,120)
   - `E12000003` (Yorkshire and The Humber): rent `2026-11` (£880), house price `2026-10` (£210,967)
   - `E12000004` (East Midlands): rent `2026-11` (£928), house price `2026-10` (£242,256)
   - `E12000005` (West Midlands): rent `2026-11` (£990), house price `2026-10` (£251,745)
   - `E12000006` (East of England): rent `2026-11` (£1,305), house price `2026-10` (£337,904)
   - `E12000007` (London): rent `2026-11` (£2,351), house price `2026-10` (£536,220)
   - `E12000008` (South East): rent `2026-11` (£1,453), house price `2026-10` (£377,805)
   - `E12000009` (South West): rent `2026-11` (£1,256), house price `2026-10` (£300,049)
   - `W92000004` (Wales): rent `2026-11` (£849), house price `2026-10` (£217,440)
   - `S92000003` (Scotland): rent `2026-11` (£1,017), house price `2026-10` (£199,316)
   - `N92000002` (Northern Ireland): rent `2026-09` (£874; PIPR lags NI by 2 months), house price `2026-10` (£207,272)
2. **`uk_economic_indicators/cpih`:** currently `latest: { month: '2026-11', index: 144.4 }`, `series` length `25` starting at `2024-11` (`134.6`).
3. **`consumer_accounts` count:** `0` documents in production (`consumerAccountsEnabled` is `false`).

## Goals / Non-Goals

**Goals:**

- Implement Phase 9a (`money-and-place`) faithfully to `docs/user-login-feature/user-login-feature.md` and `docs/user-login-feature/private/mockups/living.html` (Screens 1–3).
- Keep all consumer routes/APIs UK-only (`country: 'uk'`), behind `consumerAccountsEnabled`, in the account's single style (no Bold/Light toggle), and phone-safe (`min-w-0`, stacked below `900px`).

**Non-Goals (explicitly deferred to 9b / 9c):**

- Job advert comparisons, `"Jobs for you"`, and using saved salary/settings on public `/salary/**` pages (9b).
- `"Where your job goes furthest"` regional ranking table (9c).
- Any new feature switch or production data migration script.

## Decisions

### 1. Canonical 12 UK regions (`shared/utils/gbRegions.ts`)

Add a browser-safe `UK_REGIONS` constant (ordered consistently with ONS/GB_REGIONS + Northern Ireland), `UkRegion`, `UkRegionGss`, `UK_REGION_BY_GSS`, `ukRegionByGss(gss)`, and `ukRegionByName(name)` to `shared/utils/gbRegions.ts`. Client components (`AccountProfileForm.vue`, `settings.vue`, `living.vue`) import `UK_REGIONS` from `shared/utils/gbRegions.ts` — **never** `shared/utils/ukGeo.ts` (`uk-geo.json` stays server-only).

### 2. Stored shape, validation, and legacy town conversion

#### Stored fields on `consumer_accounts/{uid}` & `ConsumerAccountProfile`

- **Work region (kept fields, repurposed to region-only):**
  - `location: string | null` — canonical region display name (e.g. `'London'`, `'South East'`, `'East of England'`, `'Northern Ireland'`), or `null`.
  - `locationGss: string | null` — canonical region GSS code (`E12000001`–`E12000009`, `W92000004`, `S92000003`, `N92000002`), or `null`.
  - **Why keep `location` / `locationGss` rather than adding separate `workRegionGss` fields and retiring them:** `server/utils/consumer/pay.ts`, `buildConsumerSalaryRoute`, `isConsumerProfileComplete`, and the profile summary already read `location` and `locationGss`. Keeping them as the canonical work region guarantees one source of truth with zero field drift.
- **Home region & same-place flag (new fields):**
  - `homeLocation: string | null` — canonical region display name, or `null` when unset or when `liveWhereYouWork` is `true`.
  - `homeLocationGss: string | null` — canonical region GSS code, or `null`.
  - `liveWhereYouWork: boolean` — defaults to `false` on new and legacy accounts.
    - When `liveWhereYouWork === true`: `homeLocation` and `homeLocationGss` are cleared to `null`; living costs use the work region and the UI shows `"Where you live and work: {workRegion}"`.
    - When `liveWhereYouWork === false` and `homeLocationGss !== null`: both places are explicitly set; living costs use `homeLocation` and the UI shows `"Where you live: {homeRegion}"`.
    - When `liveWhereYouWork === false` and `homeLocationGss === null` (e.g. legacy account or optional `"Where you live"` left unselected): living costs fall back to the work region and say so (`"Using where you work: {workRegion} (no home region set)"`).
- **Take-home settings (new fields, all optional):**
  - `studentLoan: StudentLoanPlan | null` — `'plan1' | 'plan2' | 'plan4' | 'plan5' | 'postgraduate' | null` (defaults to `null`).
  - `pensionPct: number | null` — finite number `0 <= n <= 100` stored exactly as entered, or `null` (defaults to `null`).
  - `pensionMethod: PensionMethod | null` — `'salary_sacrifice' | 'net_pay' | 'relief_at_source' | null` (defaults to `null`; treated as `'salary_sacrifice'` when `pensionPct > 0` and unset).

#### Validation in `PATCH /api/account` (`server/utils/consumer/account.ts`)

- `workRegionGss`: accepts `null` (clears `location` and `locationGss`) or a valid 12-region GSS code (`ukRegionByGss`), setting `{ location: region.name, locationGss: region.gss }`. Rejects any town GSS or unknown string with HTTP `400` (`reason: 'invalid-location'`).
- `location` (backwards-compatible key for callers): accepts `null` or an exact 12-region name (`ukRegionByName` — e.g. `'South East'`, `'East of England'`) or 12-region GSS code; **rejects** towns (`'Reading'`, `'Warwick'`), counties (`'Warwickshire'`), and postcodes (`'CV34 4AB'`) with HTTP `400` (`reason: 'invalid-location'`). Reject sending both `workRegionGss` and `location` if they disagree.
- `liveWhereYouWork`: boolean (`400` otherwise). When `true`, clears `homeLocation: null, homeLocationGss: null` (and rejects a payload that sends both `liveWhereYouWork: true` and a non-null `homeRegionGss`).
- `homeRegionGss`: accepts `null` (clears `homeLocation` and `homeLocationGss`) or a valid 12-region GSS code, setting `{ homeLocation: region.name, homeLocationGss: region.gss }`, and sets `liveWhereYouWork: false` unless explicitly incompatible (`liveWhereYouWork: true` in same payload -> `400`).
- `studentLoan`: accepts `null`, `'none'` (normalised to `null`), or a valid `StudentLoanPlan` (`400` otherwise, `reason: 'invalid-student-loan'`).
- `pensionPct`: accepts `null`, `''` (normalised to `null`), or a finite number in `[0, 100]` stored exactly (`400` for negative, `> 100`, `NaN`, non-number strings, `reason: 'invalid-pension-pct'`).
- `pensionMethod`: accepts `null` or one of `PENSION_METHODS` (`400` otherwise, `reason: 'invalid-pension-method'`).

#### Existing accounts: town → region on read + persist on next save (no migration script)

- **Why on-read + save normalisation instead of a one-off migration script:**
  1. Pre-flight verified `consumer_accounts` currently holds `0` documents in production. Any existing town-shaped accounts exist only in local emulator snapshots, tests, or accounts created before 9a is turned on.
  2. Just like `readMatchedRole` in `server/utils/consumer/account.ts`, `toProfile(uid, data)` resolves any legacy `location` / `locationGss` to its UK region synchronously via `resolveStoredWorkRegion(data.location, data.locationGss)`:
     - If `ukRegionByGss(data.locationGss)` exists -> return that region `{ name, gss }`.
     - Else `resolveUkLocation(data.location)` -> if `regionGss` maps via `ukRegionByGss`, return that region `{ name, gss }` (covers towns like `'Reading'`, district/postcode-derived places like `'Warwick'` / `'E07000222'`, counties like `'Warwickshire'`, and NI towns like `'Belfast'` -> `'Northern Ireland'` / `'N92000002'`).
     - Else (e.g. country-level `'United Kingdom'` with `regionGss: null` or `null`/`undefined`) -> return `{ name: null, gss: null }`.
  3. On the next `PATCH /api/account` write for that user, `updateConsumerProfile` persists the resolved region `location` and `locationGss` alongside the update so the stored document catches up cleanly without touching production in bulk.
  4. **Pay-check equivalence:** `getRegionalOccupationPay` (`server/utils/engine/baselines.ts`) already resolves `location` via `resolveUkLocation(location)?.regionGss`:
     - `'Reading'` (`E06000038`) -> `'E12000008'` (`South East`) -> identical Table 15 percentiles as `'South East'`.
     - `'Warwick'` (`E07000222`) -> `'E12000005'` (`West Midlands`) -> identical Table 15 percentiles as `'West Midlands'`.
     - `'Belfast'` (`N09000003`) -> `'N92000002'` (`Northern Ireland`) -> not in `TABLE_15_REGIONS`, identical `basis: 'national'` fallback as `'Northern Ireland'`.

### 3. Where the figures are worked out & relationship to `useLivingCosts.ts`

- **Server computation (`GET /api/account/money-and-place`) + shared pure engine (`shared/utils/moneyAndPlace.ts`):**
  - `ukGeo.ts` is server-only, and `uk_rents`, `uk_house_prices`, `uk_economic_indicators`, and `uk_regional_occupation_benchmarks` are `allow read, write: if false;` in `firestore.rules`.
  - Working the figures out in `GET /api/account/money-and-place` (backed by `server/utils/consumer/moneyAndPlace.ts` and `shared/utils/moneyAndPlace.ts`) keeps personal data off ISR-cached routes (Platform decision 1, `CODE_STANDARDS.md` §2), avoids exposing raw regional tables to unauthenticated reads, and reuses the server's 6-hour baseline and geo-economics caches.
  - Like `GET /api/account/pay` (`CODE_STANDARDS.md` §9.9), `GET /api/account/money-and-place` takes **zero query parameters**, reads only from `consumer_accounts/{uid}` and `consumer_accounts/{uid}/salary_history`, runs `computeBenchmark` / `getRegionalOccupationPay` with `includeLive: false` (zero Reed calls), verifies the Firebase ID token (`requireConsumer`), enforces `limitConsumerByIp(event, 'moneyAndPlaceRead')` (`60`/min) and `requireConsumerAccountsEnabled()`, and returns `Cache-Control: private, no-store`.
  - Client state lives in `useMoneyAndPlace()` (`app/composables/useMoneyAndPlace.ts`), keyed by `uid` in `useState`, cleared by `useConsumerAccount()` on `signOut`, `deleteAccount`, and `updateProfile` (for non-report-only fields), and by `useSalaryHistory().write()` when salary history changes.
- **Relationship to `useLivingCosts.ts` browser storage:**
  - In 9a, `useLivingCosts.ts` (`localStorage` keys `living_costs_student_loan`, `living_costs_pension_pct`, `living_costs_pension_method`) remains strictly for public `/salary/**` pages.
  - Signed-in account views (`MoneyCard.vue`, `/account/living`, `/account/settings`) use **only** the account's Firestore-saved `studentLoan`, `pensionPct`, and `pensionMethod` via `/api/account` and `/api/account/money-and-place`, never reading or mutating `useLivingCosts.ts`'s `localStorage` keys. This prevents cross-user leakage on shared browsers and keeps settings consistent across devices. (9b will wire account settings onto `/salary/**` pages.)

### 4. Scotland tax bands rule

- Under HMRC Scottish Income Tax rules (`gov.uk/scottish-income-tax`), income tax bands follow **where you live** (sole/main residence), not your employer's office.
- Accordingly, `taxRegion` for take-home is determined by `effectiveHomeRegionGss` (`homeLocationGss` when `!liveWhereYouWork && homeLocationGss`, otherwise `workRegionGss`):
  - `effectiveHomeRegionGss === SCOTLAND_GSS` (`'S92000003'`) → `'scotland'`
  - Otherwise → `'rUK'`
- When a user works in Scotland and ticks `"I live where I work"` or leaves `"Where you live"` empty, `effectiveHomeRegionGss` is `'S92000003'`, so Scottish tax bands apply. When someone lives in Scotland and works in London, Scottish bands apply to both their salary and the London job's typical pay comparison so the monthly take-home difference reflects their real tax position. When someone works in Scotland and lives in North East, rUK bands apply. The Take-home card states which tax bands were used (`Scottish income tax bands` vs `Income tax for England, Wales and Northern Ireland`).

### 5. Pay vs prices & extending the stored CPIH series (`server/utils/economicsSync.ts`)

- **Extend stored CPIH series:** In `server/utils/economicsSync.ts`, remove `CPIH_SERIES_MONTHS = 25` and store the entire parsed `points` array from `parseCpih()` (ONS L522 goes back to `1988-01`, ~467 monthly points, ~15 KB JSON — ~1.5% of Firestore's 1 MiB doc limit). Because `syncCpih()` already fetches and parses the full ONS L522 JSON, storing all points adds **zero extra HTTP requests** and **zero extra cron runtime**, fitting well within Vercel cron limits.
- **Maths (compound Fisher formula matching `living.html`):**
  - Take the two newest entries `[latest, previous]` from `salary_history` (`sortSalaryEntries`).
  - **No rise (Josh, 24 Dec 2026, Claude review):** if `latest.amount === previous.amount` (e.g. an `'unchanged'` answer to the yearly nudge), the card does not show a 0% "rise". Walk back through the run of entries with the same amount to the oldest one, `since`: the month the current salary started. Return `status: 'no_rise'` with `sinceMonth`, `cpihChangePct` from `since` to `cpihLatest` (prices up to the latest published month, not to the latest entry), `realChangePct = (1 / (cpihLatest.index / start.index) - 1) * 100` (how much less the pay buys) and `verdict: 'behind'` when prices rose (`'in_line'` if they didn't). Wording: `"No rise since {sinceMonth}. Prices have gone up {cpihChangePct}% since then, so your pay buys {abs(realChangePct)}% less."` If `since` predates the series, `status: 'too_old'`; if `since` is the latest published month or later, `status: 'not_published_yet'`. This works even when every entry has the same amount (onboarding then `'unchanged'`), so no earlier different salary is needed.
  - Let `latestMonth = latest.date.slice(0, 7)` and `previousMonth = previous.date.slice(0, 7)`.
  - If `< 2` entries: `status: 'needs_previous'` (UI shows inline `"Add your previous salary"` form: £ amount + `YYYY-MM` month strictly earlier than `latestMonth`, calling `POST /api/account/salary-history` with `{ action: 'previous', salary, month }`).
  - If `latestMonth === previousMonth`: `status: 'same_month'` (two updates in the same month have no elapsed inflation window yet).
  - Look up `start = cpihSeries.find(p => p.month === previousMonth)`. If missing:
    - If `previousMonth < cpihSeries[0].month`: `status: 'too_old'` (explains CPIH series starts at `cpihSeries[0].month`).
    - Else: `status: 'unavailable'`.
  - Look up `end = cpihSeries.find(p => p.month === latestMonth)`:
    - **ONS 1–2 month publication lag:** When `latestMonth > cpihLatest.month` (e.g. a user signs up in `2026-12` while `cpih.latest` is `2026-11`), if `previousMonth < cpihLatest.month`, fall back to `cpihLatest` as `end` and set `endMonthLag: true` so the UI says `"Prices rose X% up to {cpihLatestMonth} (latest CPIH published)"`. If `previousMonth >= cpihLatest.month`, return `status: 'not_published_yet'`.
  - Formulas:
    - `nominalChangePct = ((latest.amount / previous.amount) - 1) * 100`
    - `cpihChangePct = ((end.index / start.index) - 1) * 100`
    - `realChangePct = ((latest.amount / previous.amount) / (end.index / start.index) - 1) * 100`
    - `latestInPreviousMoney = latest.amount / (end.index / start.index)`, exact; displayed to the nearest £100 when `>= 1000`, else to the pound (`£58,000 / 1.034 = £56,092.84`, shown as `£56,100` as in `living.html`).
    - `verdict`: `'beat'` (`realChangePct > 1e-9`), `'in_line'` (within `1e-9` of 0, floating-point noise only), `'behind'` (`realChangePct < -1e-9`). All exact; see §6.

### 6. Yardsticks & deterministic summary-line rules (`shared/utils/moneyAndPlace.ts`)

Recognised yardsticks (constant exports):

- `RENT_GUIDE_SHARE = 0.3` (`30%` of monthly take-home)
- `MORTGAGE_SALARY_MULTIPLE = 4.5` (lenders' usual `4.5×` annual salary)
- CPIH inflation (`realChangePct > 0` / `=== 0` / `< 0`)

No overall score or grade/label is computed or shown. **Exact values, rounding for display only (Josh, 24 Dec 2026):** nothing is rounded when stored or calculated. Take-home, rent share, left after rent, the house price ratio, the lender figure, the pay and price changes and previous-period money are all returned exact, and every guide and verdict compares exact values (only floating-point noise below 1e-9 counts as equal for inflation). The card and page round for display through `displayPct`, `displayNumber` and `displayPounds` in `shared/utils/moneyAndPlace.ts`, which never show -0. A saved pension % is stored exactly as entered. Damaged stored figures (a zero or non-finite rent, house price, typical pay, CPIH index or salary entry, or a malformed month) drop out as "no figure" rather than dividing by zero. The summary line is returned as structured parts and worded by the client through i18n (CODE_STANDARDS §6), not as server-built English. The summary banner (`buildMoneyAndPlaceSummary`) joins deterministic clauses strictly from the figures and yardsticks:

1. **Pay clause** (when `typicalPay !== null`; `areaPhrase = workBasis === 'national' ? 'across the UK' : 'in ' + workRegionName`):
   - `salary > typicalPay` → `"paid above typical for your job {areaPhrase}"` (`payOk = true`)
   - `salary === typicalPay` → `"paid in line with typical for your job {areaPhrase}"` (`payOk = true`)
   - `salary < typicalPay` → `"paid below typical for your job {areaPhrase}"` (`payOk = false`)
2. **Rent clause** (when `rentShare !== null`; the server returns the exact `share` and the client shows `rentPct = displayPct(share)`; within the guide is judged on the exact share, so `30.04%` shows as `30%` but is over the guide):
   - `rentShare <= 0.3` → `"rent where you live takes {rentPct}% of your take-home, within the 30% guide"` (`rentOk = true`)
   - `rentShare > 0.3` → `"rent where you live takes {rentPct}% of your take-home"` (`rentOk = false`)
3. **Combining Pay + Rent clauses:**
   - Both present & `payOk === rentOk` → `"You're {payClause}, and {rentClause}."` (e.g. `"You're paid below typical for your job in London, and rent where you live takes 44% of your take-home."` — matches `living.html`).
   - Both present & `payOk !== rentOk` → `"You're {payClause}, though {rentClause}."`
   - Pay only → `"You're {payClause}."`
   - Rent only → capitalised `"Rent where you live takes {rentPct}% of your take-home{, within the 30% guide}."`
4. **Trailing yardstick sentence:**
   - When Pay vs prices has `status === 'no_rise'` and `verdict === 'behind'` → `"You've had no rise since {sinceMonth}, and prices are up {cpihChangePct}%."`
   - When Pay vs prices has `status === 'ready'`:
     - `'beat'` → `"Your last rise beat inflation."`
     - `'in_line'` → `"Your pay kept pace with inflation."`
     - `'behind'` → `"Your pay fell behind inflation."`
   - Otherwise, if `housePriceRatio !== null`:
     - `housePriceRatio <= 4.5` → `"Average house prices where you live are {ratio}× your salary, within lenders' usual 4.5× guide."`
     - `housePriceRatio > 4.5` → `"Average house prices where you live are {ratio}× your salary, above lenders' usual 4.5× guide."`
5. **Summary banner tone:**
   - `'warning'` (`bg-warning-50 text-warning-800`) when any stretched signal holds: `payOk === false || rentOk === false || inflationVerdict === 'behind'`.
   - `'positive'` (`bg-positive-50 text-positive-700`) when at least one signal exists and none are stretched (`payOk !== false && rentOk !== false && inflationVerdict !== 'behind'`, and if neither pay nor rent nor inflation exists then `housePriceRatio <= 4.5`).
   - `'neutral'` (`bg-slate-50 text-slate-700`) otherwise.

### 7. Missing regional data fallback (defensive)

Although pre-flight confirmed all 12 UK regions currently hold both `uk_rents` and `uk_house_prices` in production, if `rent === null` or `housePrice === null` (e.g. unseeded local emulator), `GET /api/account/money-and-place` returns `null` for that field rather than failing `503`. The card renders `–` with `"No figure"`, the full page renders `"No figure published for this region yet."`, and the summary line omits that clause. (Only a Firestore read failure throws opaque `503`.)

### 8. Dashboard card states & layout (`app/pages/account/index.vue`, `app/pages/account/living.vue`)

- On `/account`, `AccountDashboardMoneyCard` sits immediately after the `ScoreCard | PayCard` grid (before `QuickQuestions`, `Profile | CVs`, `NextMove`, `ProgressCard`, `ReportsCard`) inside `v-if="complete"`.
- `AccountDashboardMoneyCard` handles all 4 states from `living.html` Screen 1 (`ready` with both places, `ready` with `"I live where I work"`, `ready` with no home region falling back to work region, `missing_place`, `missing_salary`) plus loading and isolated `503` + `"Try again"`.
- `/account/living` (`app/pages/account/living.vue`) uses `AccountPageShell` and white `bg-white shadow-sm rounded-3xl` cards (`min-w-0` on all grid children so nothing overflows on a 390px phone). No Bold/Light toggle, no 9b/9c links.

## Risks / Trade-offs

- **Pre-existing tests using town inputs (`'Warwick'`, `'CV34'`):** Retiring towns in favour of the 12 UK regions means unit and e2e tests that submit `'Warwick'` or `'CV34'` to `PATCH /api/account` or `AccountProfileForm` must be updated to submit region GSS codes/names and assert towns are rejected (`400`) while legacy town docs still convert on read.
- **Pre-sync CPIH window:** Until the first `sync-economics` run after this change merges (or the monthly 20th cron), production `uk_economic_indicators/cpih.series` still holds 25 months (`2024-11`..`2026-11`). Older entries gracefully display the `too_old` message until that sync runs.

## Open Questions for Josh

- **Triggering economics sync after merge:** Removing the 25-month slice takes effect on the next `syncCpih()` run; confirm you'd like to run `/api/admin/sync-economics` once after merge (or wait for the 20th cron) to populate the 1988–2024 CPIH history in production.
- **Cross-border Scotland/England work vs home tax bands:** Design Decision 4 follows HMRC's residence rule (tax follows `"Where you live"` when set, and `"Where you work"` when `"I live where I work"` is ticked or no home region is set — so working in Scotland with no separate English/Welsh/NI home region uses Scottish bands). Flag if you instead expected tax to always follow `"Where you work"`.
