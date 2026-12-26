<!-- cspell:ignore mockups testid testids unscored amiunderpaid NISRA mockup slugifiable uncomputable googletagmanager -->

# Proposal: Where Your Job Goes Furthest (Phase 9c)

## Why

Phase 9c (`regions-ranking`) completes Phase 9 ("Your money and place") ahead of Phase 10 and Phases 6–8, per `docs/user-login-feature/user-login-feature.md` ("Phase 9 decisions", the 9c block and its "Missing figures" point, plus "Checked while planning" and Platform decisions). Signed-in UK users can already see how their pay goes where they live (`/account/living`, 9a) and compare individual job adverts (`/jobs` and `/salary`, 9b), but cannot yet compare all Great Britain regions side by side to see where typical pay for their saved job group leaves the most money after average private rent — or what their own pay would leave there if they could take their job with them.

## What Changes

- **New account page `/account/regions` (`app/pages/account/regions.vue`):**
  - Reached from the `"Where your job goes furthest"` button added to `/account/living` (`app/pages/account/living.vue`, matching `living.html` Screen 2), gated behind `consumerAccountsEnabled`, `country: 'uk'`, and `middleware: ['consumer-enabled', 'consumer']`, inside `AccountPageShell` with `noindex, nofollow` metadata.
  - Requires a saved salary, saved work region, and matched job group (`socCode`); missing salary or place renders the same prompts `/account/living` shows, and a missing job group renders a clear prompt linking to `/account/settings#profile`.
  - Summary banner above the table comparing against what the user has now (own take-home minus rent where they live): how many GB regions' typical pay leaves more and which leads, plus explicit states when none leave more, when all GB regions lack a figure, when current living rent is missing, and when the user lives or works in Northern Ireland (keeping their own `now` figures in the summary).
  - Ranked table of the 11 GB regions (`GB_REGIONS` in `shared/utils/gbRegions.ts` — England's 9 regions, Wales, Scotland; Northern Ireland excluded because ASHE Table 15 covers Great Britain only):
    - Columns in order: `#` (rank), `Region`, `Typical pay`, `Take-home`, `Avg rent`, `Left after rent` (ranking key, descending), `Your pay there` (own take-home minus that region's rent; shown even on unranked rows, never used for ranking), and `Jobs` link.
    - Never fills a missing region with the UK-wide figure (`microNational`). Regions with `regional-estimated` or `regional-parent` figures are ranked normally and tagged `"Estimated"` with the public explorer's reason wording (`explorer.basis.regional-estimated` / `explorer.basis.regional-parent`). Regions with no pay figure (`national` or `<= 0`) or no rent figure sit unranked (`#` = `–`) at the bottom, keeping their available figures (`Avg rent`, `Your pay there`, tags, `Jobs` link).
    - Take-home uses the user's saved `studentLoan`, `pensionPct`, and `pensionMethod`, and applies Scottish tax bands (`taxRegionForGss`) on the Scotland row (`S92000003`) for both `Take-home` and `Your pay there`.
    - `"You live here"` and `"You work here"` tags on the user's GB regions, with the living row tinted (`bg-secondary-50`).
    - Each `Jobs` link opens `/jobs/<slug of typed job title, falling back to matched role>/uk/<region slug>` via `buildConsumerJobsRoute` (`app/helpers/utility.ts`).
    - Header row bold white on `bg-secondary-900`, sticky while scrolling vertically; `Region` column sticky on the left while scrolling sideways on a phone. Exact figures throughout; rounding only for display.
- **New server endpoint `GET /api/account/regions-ranking` (`server/api/account/regions-ranking.get.ts`), server assembly (`server/utils/consumer/regionsRanking.ts`), and pure calculation module (`shared/utils/regionsRanking.ts`):**
  - Authenticated (`requireConsumer`), per-IP rate-limited (`regionsRankingRead`), `consumerAccountsEnabled`-gated, zero query parameters, `Cache-Control: private, no-store`, opaque `503` on store/data failures, zero Reed/live job-board calls.
  - Takes `country` explicitly at module/API boundaries so Phase 10 (US states) can plug in later without migrating the contract.
- **New client composable `useRegionsRanking` (`app/composables/useRegionsRanking.ts`):**
  - Per-`uid` `useState` cache, cleared alongside `clearMoneyAndPlace()` in `useConsumerAccount` when profile/salary/places/take-home change or on sign-out/account deletion.
- **i18n & Tests:**
  - `en-GB` and `en-US` translations in lockstep (`i18n/locales/*/account.json`), with new unapproved copy marked `[JOSH_WORDING: ...]`.
  - Unit tests (`>= 80%` per-file coverage on all 4 metrics) and Playwright E2E tests (mocked endpoints only, Chromium + Firefox, desktop `1280×900` + phone `390×844`, cookie banner declined + GA/GTM blocked).

## Scope & Non-Goals

- **In Scope (9c only):** `/account/regions`, `GET /api/account/regions-ranking`, `"Where your job goes furthest"` button on `/account/living`, 11 GB regions table, missing-figure rules, Scotland tax rule, summary states, tags, Jobs links, unit tests, and E2E tests.
- **Non-Goals (explicitly excluded):**
  - No `"try another job"` box (saved job only).
  - No house price column (monthly money left after rent only).
  - No Northern Ireland occupation pay data from NISRA.
  - No US accounts / US states implementation (Phase 10).
  - No new feature switch (uses existing `consumerAccountsEnabled`).
  - No analytics events on the table (CODE_STANDARDS §9.8).
  - No privacy policy changes (nothing new is stored).
  - No production data writes or migrations.

## Capabilities

### New Capabilities

- `regions-ranking`: Authenticated UK consumer regional ranking page (`/account/regions`), `GET /api/account/regions-ranking` endpoint, pure `shared/utils/regionsRanking.ts` ranking/summary calculation, missing-figure handling (no UK-wide fill, `"Estimated"` tagging, `"No figure"` unranked rows, Northern Ireland exclusion with summary retention), and sticky table UI.

### Modified Capabilities

- `money-and-place`: Update `/account/living` requirement so the bottom follow-on section renders the `"Where your job goes furthest"` link to `/account/regions` (replacing the 9a/9b exclusion of Phase 9c links).

## Impact

- **New runtime dependencies:** None.
- **Branch & PR delivery:** One PR on `feat/regions-ranking` (cut from `docs/9c-decisions`, shipping its 9c decision doc commit) into `main`, UK-only (`country: 'uk'`), gated behind `consumerAccountsEnabled`.
- **Privacy & analytics:** Zero new stored user fields (no privacy policy changes) and zero analytics events on the table.
- **Existing tests updated for `/account/living` link addition:** `e2e/money-and-place.spec.ts` (allow `/account/regions` in the `/account/living` link check) and `server/middleware/tests/consumer-account-gate.spec.ts` (add `/account/regions` to the switch-off 404 test cases).
