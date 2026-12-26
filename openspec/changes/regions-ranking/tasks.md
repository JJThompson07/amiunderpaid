<!-- cspell:ignore mockups testid testids unscored amiunderpaid NISRA mockup slugifiable uncomputable googletagmanager -->

# Tasks: Where Your Job Goes Furthest (Phase 9c)

> **Delivery:** one PR on `feat/regions-ranking` (cut from `docs/9c-decisions`, shipping its 9c decision doc commit) into `main`, UK-only (`country: 'uk'`), gated behind `consumerAccountsEnabled`, with zero production data writes. Execute Sections **0–7** in order.

## 0. Pre-Flight Verification (`CODE_STANDARDS.md` §10)

- [x] 0.1 Run a read-only check against production Firestore (or verify the latest synced economics docs without writing anything) to confirm all `12` UK regions (`E12000001`–`E12000009`, `W92000004`, `S92000003`, `N92000002`) still hold `uk_rents` documents (`last verified 2026-12-24 in 9a`), and record the confirmed months in the PR notes; confirm zero new user fields are stored so `app/pages/privacy-policy.vue` and `i18n/locales/*/privacy-policy.json` require no edits.
  - _2026-12-26: read-only check of production `uk_rents`: all 11 GB regions 2026-11, Northern Ireland 2026-09. Nothing new stored._

## 1. Shared Pure Ranking & Summary Calculation (`CODE_STANDARDS.md` §8)

- [x] 1.1 Create `shared/utils/regionsRanking.ts` (pure, zero I/O, country-parameterised) exporting:
  - Types `RegionPayInput` (`region: GbRegion`, `typicalPay: number | null`, `basis: RegionalBasis`, `rent: number | null`), `RegionsRankingRow` (`rank: number | null`, `region: GbRegion`, `typicalPay: number | null`, `basis: RegionalBasis`, `estimated: boolean`, `typicalTakeHomeMonthly: number | null`, `rentMonthly: number | null`, `leftAfterRent: number | null`, `yourPayThere: number | null`, `taxRegion: TaxRegion`, `isLiveRegion: boolean`, `isWorkRegion: boolean`), `RegionsRankingSummary`, and `RegionsRankingResponse` (`{ status: 'unsupported_country' } | { status: 'missing_salary' | 'missing_place' | 'missing_job_group' } | { status: 'ready'; country: ConsumerCountry; place: PlaceContext; jobTitle: string | null; socCode: string; matchedRole: string | null; salary: number; currentLeftAfterRent: number | null; inNorthernIreland: boolean; rows: RegionsRankingRow[]; summary: RegionsRankingSummary }`).
  - `computeRegionsRanking(inputs)`:
    - Returns `{ status: 'unsupported_country' }` when `country !== 'uk'`; `{ status: 'missing_salary' }` when `!(profile.salary > 0)`; `{ status: 'missing_place' }` when `placeContextOf(profile)` is `null`; `{ status: 'missing_job_group' }` when `!profile.socCode`.
    - Computes exact monthly take-home via `calculateTakeHome` (`shared/utils/takeHomePay.ts`) using saved `studentLoan`, `pensionPct ?? 0`, `pensionMethod ?? 'salary_sacrifice'`, and `taxRegionForGss(region.gss)` (`'scotland'` for `S92000003`, `'rUK'` for the other 10 GB regions) for BOTH `typicalTakeHomeMonthly` and `yourPayThere` (`ownTakeHome - rent`).
    - Never uses a UK-wide figure (`basis === 'national'` or `!(typicalPay > 0)` → `typicalPay: null`, `typicalTakeHomeMonthly: null`, `leftAfterRent: null`, while keeping `rentMonthly`, `yourPayThere`, tags, and `Jobs` eligibility).
    - Marks `estimated: true` when `basis === 'regional-estimated' || basis === 'regional-parent'`.
    - Handles missing rent (`!(rent > 0)` → `rentMonthly: null`, `leftAfterRent: null`, `yourPayThere: null`, `rank: null`).
    - Sorts ranked rows (`leftAfterRent !== null`) by exact `leftAfterRent` descending (breaking ties deterministically by `typicalPay` descending, `rentMonthly` ascending, then `GB_REGIONS` index), assigns standard competition ranks (`1, 1, 3` on exact `leftAfterRent` ties), and places unranked rows (`rank: null`) at the bottom (rows with `rentMonthly !== null` before rows with `rentMonthly === null`, then `GB_REGIONS` index).
    - Computes `currentLeftAfterRent` (`ownTakeHome(taxRegionForGss(place.living.gss)) - livingRent` when `livingRent > 0`, else `null`), `inNorthernIreland` (`place.living.gss === NORTHERN_IRELAND_GSS || place.work.gss === NORTHERN_IRELAND_GSS`), and `summary` (`moreCount` counts ranked rows where `Math.round(leftAfterRent) > Math.round(currentLeftAfterRent)`: whole pounds as shown, so the banner never disagrees with the table; `kind: 'some_more' | 'none_more' | 'no_figures' | 'no_current_rent' | 'no_figures_no_rent'`, `moreCount`, `bestRegion`, `bestLeftAfterRent`, `currentLeftAfterRent`, `inNorthernIreland`).
- [x] 1.2 Create `shared/utils/tests/regionsRanking.spec.ts` covering all branches at `>= 80%` per-file coverage on statements, branches, functions, and lines:
  - `11` GB rows only (asserting `NORTHERN_IRELAND_GSS` never appears in `rows`).
  - Descending `leftAfterRent` ranking order and deterministic tie-breaking + competition ranks (`1, 1, 3`).
  - `'regional-estimated'` and `'regional-parent'` rows ranked normally with `estimated: true` and preserved `basis`.
  - `'national'` / missing-pay rows never filled with UK-wide pay (`typicalPay: null`, `rank: null`, unranked at bottom, keeping `rentMonthly` and `yourPayThere`).
  - Missing-rent rows unranked at the bottom (`rentMonthly: null`, `leftAfterRent: null`, `yourPayThere: null`, `rank: null`).
  - Scottish tax bands (`'scotland'`) applied on `S92000003` for BOTH `typicalTakeHomeMonthly` and `yourPayThere`, alongside saved `studentLoan` and `pensionPct`/`pensionMethod`, and empty settings assuming none.
  - `yourPayThere` displayed on all rent-bearing rows and never influencing row ranking.
  - All summary states: `moreCount > 0` (`1` vs `many`), a region within a pound of now (e.g. `+0.40`) not counted, `moreCount === 0` (`none_more`), all `11` unranked (`no_figures`), missing current rent, and user living or working in Northern Ireland (`inNorthernIreland: true` keeping own `currentLeftAfterRent`).
  - Preconditions: `missing_salary`, `missing_place`, `missing_job_group`, and non-UK `unsupported_country`.
  - Verify with `pnpm vitest run shared/utils/tests/regionsRanking.spec.ts`.

## 2. Server Endpoint, Assembly & Tests (`CODE_STANDARDS.md` §7, §9.3–§9.4, §9.9)

- [x] 2.1 Add `regionsRankingRead: 60` to `CONSUMER_IP_LIMITS` in `server/utils/consumer/account.ts`.
- [x] 2.2 Create `server/utils/consumer/regionsRanking.ts` exporting `getConsumerRegionsRanking(account)`:
  - Checks `account.country === 'uk'`, `salary > 0`, `placeContextOf(account)`, and `account.socCode` before reading baselines/rents (never calling `typicalPayFor`, never calling Reed or live job boards).
  - Reads `Object.values(GB_REGIONS)` in parallel using `getRegionalOccupationPay(account.socCode, region.gss)` (`server/utils/engine/baselines.ts`) and `getGeoEconomics(region.name)` (`server/utils/economics.ts`), plus `getGeoEconomics(place.living.name)` when `place.living.gss === NORTHERN_IRELAND_GSS`.
  - Passes `{ regionalBasis, microRegional }` strictly (when `regionalBasis === 'national'` or `!microRegional?.p50`, passes `typicalPay: null` — never `microNational`), delegates to `computeRegionsRanking`, and lets unexpected Firestore/baseline errors throw so `defineConsumerHandler` answers with opaque `503`.
- [x] 2.3 Create `server/api/account/regions-ranking.get.ts` using `defineConsumerHandler`:
  - Calls `requireConsumerAccountsEnabled()`, `await limitConsumerByIp(event, 'regionsRankingRead')`, `const { uid } = await requireConsumer(event)`, `await getConsumerAccount(uid)` (`404` if missing).
  - Sets `Cache-Control: private, no-store`, reads zero query parameters, and returns `getConsumerRegionsRanking(account)` (no `requireSiteRequest` per `CODE_STANDARDS.md` §9.9 exception matching `GET /api/account/pay` and `GET /api/account/money-and-place`, documented in handler comments).
- [x] 2.4 Create `server/utils/consumer/tests/regionsRanking.spec.ts` (using snapshot-cloning `fakeDb` matching `server/utils/consumer/tests/credits.spec.ts` when testing account store integration, plus mocked `getRegionalOccupationPay` / `getGeoEconomics` asserting zero `typicalPayFor` / live calls, no UK-wide fill on `national`, NI rent read when living in NI, and preconditions) and `server/api/account/tests/regionsRanking.spec.ts` (testing switch-off `404`, rate limit `429`, auth `401`, missing account `404`, `Cache-Control: private, no-store`, zero query params read, and opaque `503` naming nothing internal). Update `server/middleware/tests/consumer-account-gate.spec.ts` to include `'/account/regions'`. Verify `>= 80%` per-file coverage via `pnpm vitest run server/utils/consumer/tests/regionsRanking.spec.ts server/api/account/tests/regionsRanking.spec.ts server/middleware/tests/consumer-account-gate.spec.ts`.

## 3. Internationalisation (`CODE_STANDARDS.md` §6)

- [ ] 3.1 Update `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json` in lockstep (reusing `explorer.basis.regional-estimated` and `explorer.basis.regional-parent` from `i18n/locales/*/explorer.json`, keeping `living.html` mockup text unmarked, and marking all new unapproved wording with `[JOSH_WORDING: ...]`). Include keys for:
  - `account.living.regions` (`"Where your job goes furthest"`) and `account.living.regions-hint` (`"[JOSH_WORDING: Compare typical pay and rent across Great Britain for your job]"`).
  - `account.regions.*`: `meta.title` (`[JOSH_WORDING: ...]`), `back` (`"How far your pay goes"`), `title` (`"Where your job goes furthest"`), `intro` (`[JOSH_WORDING: ...]`), `no-job-group-body` & `no-job-group-link` (`[JOSH_WORDING: ...]`), `columns.*` (`rank: "#"`, `region: "Region"`, `typical-pay: "Typical pay"`, `take-home: "Take-home"`, `avg-rent: "Avg rent"`, `left-after-rent: "Left after rent"`, `your-pay-there: "Your pay there"`), `tags.live` (`"You live here"`), `tags.work` (`"You work here"`), `estimated` (`"Estimated"`), `no-figure` (`"No figure"`), `dash` (`"–"`), `jobs` (`"Jobs"`), `summary.some` (singular/plural), `summary.none` (`[JOSH_WORDING: ...]`), `summary.no-figures` (`[JOSH_WORDING: ...]`), `summary.no-current-rent` (`[JOSH_WORDING: ...]`), `summary.ni-note` (`[JOSH_WORDING: ...]`), `footer`, `load-error` (`[JOSH_WORDING: ...]`), and `retry` (`"Try again"`).
- [ ] 3.2 Run `pnpm lint:i18n` and confirm zero missing or mismatched keys between `en-GB` and `en-US`.

## 4. Client Composable & Cache Invalidation (`CODE_STANDARDS.md` §3, §8)

- [ ] 4.1 Create `app/composables/useRegionsRanking.ts` using `useState('consumer-regions-ranking', () => null)` keyed by `user.value?.uid`, `useCurrentUser()`, `freshIdToken`, `loadRegionsRanking(force?)`, `clearRegionsRanking()`, and `errorMessage` (matching `app/composables/useMoneyAndPlace.ts`).
- [ ] 4.2 Create `app/composables/tests/useRegionsRanking.spec.ts` (required by `scripts/structure-lint.ts`) covering per-`uid` isolation, cached vs `force` reloads, `clearRegionsRanking`, signed-out `401` guard, and `errorMessage`, at `>= 80%` per-file coverage.
- [ ] 4.3 Update `app/composables/useConsumerAccount.ts` and `app/composables/useSalaryHistory.ts` so `signOut`, `deleteAccount`, non-report `updateProfile` patches, and salary history writes call `clearRegionsRanking()` alongside `clearMoneyAndPlace()`. Update `app/composables/tests/useConsumerAccount.spec.ts` and `app/composables/tests/useSalaryHistory.spec.ts` to assert `clearRegionsRanking()` is called, maintaining `>= 80%` per-file coverage, and verify with `pnpm vitest run app/composables/tests/`.

## 5. UI Components & Pages (`CODE_STANDARDS.md` §2, §4, §5, §6, §9.8)

- [ ] 5.1 Update `app/pages/account/living.vue` so the bottom follow-on section renders `"Where your job goes furthest"` (`data-testid="living-regions-link"`) linking to `/account/regions` alongside `"Jobs for you"` (keeping `"Where your job goes furthest"` visible when `ready` is true even if `jobsRoute` is null).
- [ ] 5.2 Create `app/components/Account/Regions/Table.vue` (or render inside `app/pages/account/regions.vue` with a focused `AccountRegionsTable` component) implementing `living.html` Screen 6:
  - Scroll wrapper `overflow-auto bg-white shadow-sm max-h-[70vh] rounded-3xl` and `<table class="w-full text-sm border-separate border-spacing-0">`.
  - Bold white header on `bg-secondary-900` sticky at top (`sticky top-0 z-20`, with `Region` header `sticky top-0 left-0 z-30 bg-secondary-900`), columns in exact order: `#`, `Region`, `Typical pay`, `Take-home`, `Avg rent`, `Left after rent`, `Your pay there`, and blank Jobs column header.
  - `Region` body cell `sticky left-0 z-10 min-w-36` with opaque `bg-secondary-50` when `row.isLiveRegion` and `bg-white` otherwise; living row tinted `bg-secondary-50`.
  - `"You live here"` tag on `row.isLiveRegion && place.placeMode !== 'fallback'` and `"You work here"` tag on `row.isWorkRegion`.
  - `"Estimated"` badge on `row.estimated` carrying `title` and `aria-label` from `$t(\`explorer.basis.${row.basis}\`)`.
  - `"No figure"` when `row.typicalPay === null` (or `row.rentMonthly === null` in `Avg rent`), `–` in uncomputable cells and `#`, keeping `Avg rent` and `Your pay there` on missing-pay rows.
  - Rounding for display only via `formatMoney` / `formatPounds(displayPounds(...))`.
  - Each row's `Jobs` link built with `buildConsumerJobsRoute({ jobTitle, matchedRole, location: row.region.name, country })` (`app/helpers/utility.ts`).
  - Zero house price column, zero `"try another job"` box, zero Bold/Light toggle, and zero analytics events.
- [ ] 5.3 Create `app/pages/account/regions.vue` (`definePageMeta({ country: 'uk', middleware: ['consumer-enabled', 'consumer'] })`, `AccountPageShell`, `useSeoMeta({ title: () => t('account.regions.meta.title'), robots: 'noindex, nofollow' })`):
  - Back link to `/account/living`, heading, intro (`matchedRole` falling back to `jobTitle`), user setup subtitle with `"Change"` (`/account/settings#profile`), loading/error/retry states, missing-salary/missing-place/missing-job-group prompts linking to `/account/settings#profile`, summary banner (handling `some_more`, `none_more`, `no_figures`, `no_current_rent`, and `inNorthernIreland`), `AccountRegionsTable`, and sources footer.
  - Reload when `useRegionsRanking()` is cleared after profile/salary changes (matching `living.vue` watcher pattern).
- [ ] 5.4 Run `pnpm lint` (spellcheck, `pnpm typecheck`, Prettier, `structure-lint`, `check-standards`, ESLint) and confirm exit code `0`.

## 6. Playwright E2E Tests (Mocked Endpoints Only, `CODE_STANDARDS.md` §10)

- [ ] 6.1 Update `e2e/support/consumerCv.ts` to compute and mock `GET /api/account/regions-ranking` via `computeRegionsRanking` over fixed GB regional pay + rent fixtures (including estimated rows and a no-figure row, plus a Northern Ireland living/working case), and update `e2e/money-and-place.spec.ts` to include `/account/regions` in the `/account/living` link allowlist.
- [ ] 6.2 Create `e2e/regions-ranking.spec.ts` running on `chromium` and `firefox` at desktop (`1280×900`) and mobile (`390×844`), with mocked endpoints only, cookie banner **Declined**, and `google-analytics.com`/`googletagmanager.com` aborted (asserting zero GA/GTM requests):
  - Navigate from `/account/living` (`living-regions-link`) to `/account/regions`.
  - Verify `11` GB rows in descending `Left after rent` order, exact column headers, and zero Northern Ireland row.
  - Verify an `"Estimated"` row is ranked normally and exposes the explorer basis text, and a `"No figure"` row sits unranked at the bottom (`–` rank, `No figure`, never UK-wide pay) while keeping `Avg rent`, `Your pay there`, and `Jobs` link.
  - Verify Scottish tax bands on the Scotland row differ from rUK for `Your pay there`, `"You live here"` / `"You work here"` tags and living-row tint, and `Jobs` link `href` per region (typed title + matched-role fallback).
  - Verify summary banner states: some regions leave more, none leave more, and user living/working in Northern Ireland keeping their own summary figure.
  - Verify missing salary, missing place, and missing job group prompts linking to `/account/settings#profile`.
  - Verify vertical sticky `bg-secondary-900` header on scroll and (at `390×844` phone) horizontal sticky `Region` column on table scroll with zero page-level horizontal overflow (`scrollWidth <= clientWidth`).
- [ ] 6.3 Run `pnpm test:e2e` and confirm all Chromium, Firefox, and SSR specs pass.

## 7. Final Verification Gate (`AGENTS.md` §3 Phase 3–4, §5)

- [ ] 7.1 Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage` with `>= 80%` per-file coverage on all 4 metrics, `pnpm test:e2e`, and `pnpm test:rules`) and confirm exit code `0`.
- [ ] 7.2 Confirm `agy-pr-review` is installed (`command -v agy-pr-review`), run `agy-pr-review -p -b main`, verify every finding against the code, fix real critical/improvement findings as separate commits per `AGENTS.md` §4, and re-run `pnpm test:verify` and re-review until `[APPROVE AND MERGE]` with no critical issues or improvements open.
- [ ] 7.3 Archive `regions-ranking` and sync specs (`pnpm dlx @fission-ai/openspec archive regions-ranking --yes`), run `pnpm test:verify` again, commit per `AGENTS.md` §4, push `feat/regions-ranking`, and open one PR into `main` (including the `docs/9c-decisions` doc commit) with the `AGENTS.md` §5 Verification section.
