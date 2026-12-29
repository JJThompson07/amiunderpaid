<!-- cspell:ignore Anesthetists esco isco oews onet precomputes servicers -->

# Proposal: Define Your Path (Phase 6b)

## Why

Phase **6b** (`define-your-path`, `docs/user-login-feature/user-login-feature.md`, "6b decisions (Josh, 29 Dec 2026)") gives any signed-in UK or US consumer whose profile has a matched job group (`socCode`) a free `/account/paths` page showing their **5 strongest career paths** (routes of up to `3` moves along Phase **6a**'s skill links) as a compact, expandable ranked list, plus a blurred preview with the locked route and end-job counts. Every route, rating, and display title is precomputed offline during `scripts/import-esco-skills.ts`, so requests read a single cached skills doc plus regional official typical pay (`ASHE` / `BLS OEWS`) — never walking links live, never sending locked paths to the browser, and never touching job adverts (`CODE_STANDARDS.md` §7, §9.9).

## What Changes

- **Pure route builder, rating, group display-title picker, and pay-shading helpers (`shared/utils/skills.ts`):**
  - **Precomputed route enumeration (`buildCareerPaths`):** Starting from each job's stored `links`, enumerate simple (cycle-free) routes of `1`–`3` moves (`PATH_MAX_MOVES = 3`). US umbrella groups (`isUmbrella: true`, `302` codes) remain excluded as link targets and therefore never appear as any step, while umbrella sources that carry outgoing links still produce leaf-only routes.
  - **Route filtering & rating (`rateCareerPath`, pure and unit-tested):**
    - **Drop end-pay dips:** Reject any route whose end job's `nationalPay` is lower than any intermediate step's `nationalPay` (e.g. `29-1141` Registered Nurses → `29-1151` Nurse Anesthetists `$236,590` → `29-1071` Physician Assistants `$135,880`).
    - **Rank big pay dips on the way lower, never drop them (Josh, 29 Dec 2026):** When any step on the way pays more than `PATH_WAY_DIP_TOLERANCE` (`0.2`, i.e. `> 20%`) below the starting job's `nationalPay`, the route's pay term is capped at `Math.max(-1, wayDip / PATH_NEGATIVE_PAY_FLOOR) * fit`, so it stays in the tree and the locked counts but rarely reaches the free 5. This keeps out of the free 5 detours like `29-1141` (`$97,550`) → `31-1131` Nursing Assistants (`$42,260`, `-57%`) → `29-1151`, while leaving modest sideways steps unaffected (`2134` Programmers `£59,863` → `2137` IT network professionals `£56,591`, `-5.5%`). Checked on `.emulator-seed/`: every sample job's free 5 is identical to dropping the routes, while `15-1252` keeps `312` routes (not `13`) and `29-1141` keeps `250` (not `13`). The user's own limit ("the biggest pay cut I'd take on the way", 10/20/30/40%) is a Phase **6c** filter, not part of 6b.
    - **Eliminate missing-pay noise (`5243` TV, video and audio servicers) without breaking `3415` Musicians:** When the starting job has `nationalPay` and the end job has `nationalPay === null`, score pay at `PATH_UNKNOWN_END_PAY_PENALTY` (`-0.5`) instead of pretending `gain = 0%` (`+0.286` in the early draft). That keeps `2133` → `2124` → `5243` out of `2134`'s top 5 (`0.275` vs `0.430`) while keeping `3415` Musicians' single route (`3413`) alive instead of showing `no_links`. When the starting job itself lacks `nationalPay` (`21` UK docs), `pay = 0` so routes rank purely on skills.
    - **Route score (`0.6` skills + `0.4` pay, gating positive pay by fit so Chefs don't lean to weak-fit director routes):** Using `weakest = min(step.overlap)`:
      - `fit = Math.min(1, weakest / 0.35)` (`PATH_FIT_CAP = 0.35`)
      - `fitGate = clamp((weakest - 0.12) / (0.35 - 0.12), 0, 1)` (`PATH_PAY_GATE_FLOOR = 0.12`)
      - `pay`: for `gain >= 0`, `Math.min(1, gain / 0.5)`; for `gain < 0`, `Math.max(-1, gain / 0.35)`; for `gain === null`, `startPay ? -0.5 : 0`
      - `score = clamp(0.6 * fit + 0.4 * (pay >= 0 ? pay * fitGate : pay * fit), 0, 1)`
        Gating positive pay by `fitGate` stops weak `0.10`–`0.15` chains (`5434` Chefs → `1222` → `1221` → `1258` Directors in consultancy at `+162%`) from dominating `1222` Restaurant managers (`+1.9%`, `0.21`), while penalising negative `gain` cleanly drops `-22%` `5435` Cooks and `-23%` `15-1253` QA below upward progressions.
    - **Tie-break & spread:** Sort by `score` descending; on a tie the closer `weakestOverlap`, then the bigger pay rise (no end pay last), then **fewest moves**, then destination `soc` and chain string ascending. Select up to `PATH_FREE_MAX = 5` paths with at most `PATH_MAX_PER_END_JOB = 2` ending at the same `soc` and, while other first moves can fill the places, at most `PATH_MAX_PER_FIRST_STEP = 2` starting with the same move (added after the 6.2 dry run), and count the remaining valid routes (`moreRoutes`) and their distinct end jobs (`moreEndJobs`).
    - **Labels & reason inputs:** `PATH_STRONG_SCORE = 0.65` (`'strong'`), `PATH_GOOD_SCORE = 0.40` (`'good'`), below `0.40` (`'possible'`), checked across all `412` UK (`15%` Strong / `35%` Good / `51%` Possible) and `1,111` US (`39%` Strong / `31%` Good / `30%` Possible) groups. Each path carries `weakestOverlap` (`>= 0.30` strong skills carry-over, `>= 0.20` good, `< 0.20` stretch) and the endpoint computes regional pay gain over the user's salary so the reason line (`"Skills carry over well · pay up 64%"`) always matches the displayed numbers.
  - **Group display title picker (`pickGroupDisplayTitle`, reused with `scripts/career-map/map.ts`):** Pick the title across `titleGroups` sharing the most non-generic words with `doc.title` (rejecting single-word generic nouns like `"Manager"`, and keeping `titleGroups[0].titles[0]` when no words match rather than shortest-string accidents like `"Nun"` for `2463` Clergy); fall back to `doc.title` when `titleGroups` is empty.
  - **Pay-shading helper (`payShadeLevel` & `maxFreePathPay` in `shared/utils/skills.ts`):** Quantise a step's `typicalPay` from `0` (at/below user pay, or missing pay — plain) to `4` (best-paid job across the free paths — darkest primary) across equal quarters of `(maxPay - basePay)`.
- **Precomputed storage & offline import (`scripts/import-esco-skills.ts`, `shared/utils/skills.ts`, `server/utils/skills.ts`):**
  - Store `paths?: SocCareerPathsSummary` (`free` up to `5` paths with embedded step `{ soc, title, groupTitle, overlap }` + `score`, `label`, `weakestOverlap`, `nationalGainPct`; plus `moreRoutes` and `moreEndJobs`) on each `uk_soc_skills` / `usa_soc_skills` doc, rebuilt automatically whenever `import:esco` runs after links or `salary_benchmarks` pay change.
  - **Doc-size impact & 6d path:** Verified across `.emulator-seed/`: storing `paths` adds `~1.0–1.5 KB` on average (max `~2.0 KB`), keeping the largest UK doc at `~200 KB` (`2129`) and US at `~90 KB` (`15-1299`), well inside `MAX_DOC_BYTES = 900 KiB` and `BATCH_BYTES = 8 MiB`. Storing only the free `5` + counts on `SocSkillsDoc` guarantees free reads never load or send locked routes; later Phase **6d** can write the full compact tree (`~1.4–1.9 KB` avg, `<= 25 KB` max) to a dedicated server-only collection (`uk_soc_trees` / `usa_soc_trees`) read only after credit unlock.
  - Extend `renderSummary` and `renderUsSummary` in `scripts/import-esco-skills.ts` to report kept route/end-job counts, label counts (`Strong` / `Good` / `Possible`), largest doc KB, and the free `5` for fixed UK (`2134`, `5434`, `2237`, `4122`, `6135`, `2463`) and US (`15-1252`, `35-1011`, `35-2014`, `29-1141`, `43-3031`, `31-1120`, `27-2041`) sample jobs for Josh to review before `--production --execute`.
- **Authenticated endpoint (`GET /api/account/paths`, `server/utils/consumer/paths.ts`, `server/utils/consumer/account.ts`):**
  - Signed-in (`requireConsumer`), feature-gated (`requireConsumerAccountsEnabled`), rate-limited (`pathsRead: 60`), `Cache-Control: private, no-store`, zero query params, zero Reed/Jooble calls, opaque errors (`CODE_STANDARDS.md` §9.3–§9.4).
  - **Exact Firestore read budget:** `1` account read (`consumer_accounts/{uid}`) + **`1` cached skills doc read** (`getSocSkills(account.socCode)`, `0` warm) + `typicalPaysFor` (`server/utils/consumer/moneyAndPlace.ts`) across the distinct step SOCs in the free `5` (`<= 15`, median `6`–`7`, **`0` reads warm** in `baselines.ts`'s 6h cache). Never walks links live.
  - Handles `missing_job_group`, `coming_soon` (US when `usAccountsEnabled` is `false`), US umbrella groups with outgoing links (returns leaf-only steps; umbrella groups never appear as steps), `no_links` (`links.length === 0` or missing `paths`), and missing user salary (`userPay: null`, `gainOverUserPct: null`) or missing step typical pay.
- **Page, reusable list component, dashboard entry points, composable & i18n:**
  - `app/pages/account/paths.vue` (`/account/paths`), `app/components/Account/Paths/PathList.vue` (reusable by Phase **6c**'s `"show as list"` view: compact rows shortening `> 3`-move routes, CSS-grid expand/collapse per `CODE_STANDARDS.md` §5, `aria-expanded` button, one open at a time starting on row `0`, `motion-reduce:transition-none`, desktop left-to-right / phone top-to-bottom arrows starting from `"You now"` with saved `jobTitle`, pay-shaded steps with figures and legend, reusing `formatMoney` from `app/helpers/moneyAndPlaceView.ts`), and `app/components/Account/Paths/LockedPanel.vue` (blurred non-real placeholder rows, `moreRoutes` + `moreEndJobs` count, `"Unlock all paths – coming soon"` with no button).
  - No-links empty state with the honest note (skills added over time, no CV-learning mention) and `/account/profile` skills link; zero tree or unlock panel.
  - Dashboard entry points: `"Define Your Path"` card in `app/components/Account/Dashboard/NextMove.vue` (keeping `what-next-jobs` untouched) and `"See where these roles lead"` link on `app/components/Account/Dashboard/OtherRolesCard.vue` when `ready`.
  - `app/composables/useCareerPaths.ts` (wired into `clearCareerPaths()` in `useConsumerAccount.ts` and `useSalaryHistory.ts`), `app/helpers/pathsView.ts`, `en-GB` & `en-US` i18n (`[JOSH_WORDING: ...]`, literal `@` as `{'@'}`).

## Scope

Phase **6b** (`define-your-path`) from `docs/user-login-feature/user-login-feature.md`: `shared/utils/skills.ts`, `scripts/career-map/map.ts`, `scripts/import-esco-skills.ts`, `server/utils/skills.ts`, `server/utils/consumer/account.ts`, `server/utils/consumer/paths.ts`, `server/api/account/paths.get.ts`, `app/helpers/pathsView.ts`, `app/composables/useCareerPaths.ts`, `app/composables/useConsumerAccount.ts`, `app/composables/useSalaryHistory.ts`, `app/components/Account/Paths/PathList.vue`, `app/components/Account/Paths/LockedPanel.vue`, `app/pages/account/paths.vue`, `app/components/Account/Dashboard/NextMove.vue`, `app/components/Account/Dashboard/OtherRolesCard.vue`, `app/pages/account/index.vue`, `i18n/locales/en-GB/account.json`, `i18n/locales/en-US/account.json`, unit tests (`>= 80%` per file), mocked Playwright e2e (`e2e/define-your-path.spec.ts`), and post-merge production import + `seed:pull` + archive PR.

## Non-goals

- Interactive drag/zoom web, `"show as list"` toggle, and optional filters (Phase **6c**).
- 1-credit unlock, `> 3`-move detail, CV skill-gap breakdown, saved comparisons, or 5c report export (Phases **6d**–**6e**).
- Users with no saved job yet (`socCode === null` start-from-skills tree — its own later change).
- Learning each job's skills from users' CVs.
- AI calls, Reed/Jooble calls, or new Firestore collections / `firestore.rules` changes.

## Capabilities

### New Capabilities

- _(None — extends `skills-data-import` and `dashboard`.)_

### Modified Capabilities

- `skills-data-import`: Adds pure route enumeration, rating (`rateCareerPath`, `buildCareerPaths`), display-title selection (`pickGroupDisplayTitle`), and pay-shading (`payShadeLevel`) in `shared/utils/skills.ts`; precomputes and stores `paths` (`free` top 5 + `moreRoutes` + `moreEndJobs`) on `uk_soc_skills` and `usa_soc_skills` in `scripts/import-esco-skills.ts`; and extends `renderSummary`/`renderUsSummary` with path/label stats and sample free-5 output.
- `dashboard`: Adds `GET /api/account/paths`, `useCareerPaths`, `/account/paths` (`PathList`, `LockedPanel`, no-links state), the `"Define Your Path"` card in `AccountDashboardNextMove`, and `"See where these roles lead"` in `AccountDashboardOtherRolesCard` (UK and US behind `usAccountsEnabled`).

## Impact

- **Dependencies (`package.json`):** None.
- **New files (and why each could not extend an existing file):**
  - `server/utils/consumer/paths.ts` (+ `server/utils/consumer/tests/paths.spec.ts`): Consumer domain modules under `server/utils/consumer/` are split one per feature (`pay.ts`, `moneyAndPlace.ts`, `regionsRanking.ts`, `otherRoles.ts`); keeping path hydration separate avoids mixing it with `otherRoles.ts`.
  - `server/api/account/paths.get.ts` (+ `server/api/account/tests/paths.spec.ts`): Nitro file-based routing maps each `/api/account/*` endpoint to its own file (`other-roles.get.ts`, `pay.get.ts`, `regions-ranking.get.ts`).
  - `app/composables/useCareerPaths.ts` (+ `app/composables/tests/useCareerPaths.spec.ts`): Each `/account` endpoint has its own `useState`-backed composable (`useOtherRoles.ts`, `useConsumerPay.ts`, `useRegionsRanking.ts`) with per-`uid` isolation and a required sibling test (`scripts/structure-lint.ts`).
  - `app/helpers/pathsView.ts` (+ `app/helpers/tests/pathsView.spec.ts`): Each account view keeps its presentation helpers in its own `app/helpers/<feature>View.ts` (`moneyAndPlaceView.ts`, `regionsRankingView.ts`, `cvScoreView.ts`), reusing `formatMoney` from `moneyAndPlaceView.ts` without mixing path shading classes or reason strings into `moneyAndPlaceView.ts`.
  - `app/components/Account/Paths/PathList.vue`: Explicitly isolated as a drop-in component so Phase **6c** can reuse it unchanged as its `"show as list"` view.
  - `app/components/Account/Paths/LockedPanel.vue`: Isolates the blurred placeholder preview so Phase **6d** can replace it cleanly with the 1-credit unlock action.
  - `app/pages/account/paths.vue`: Nuxt file-based routing maps `/account/paths` to its own page file (`living.vue`, `regions.vue`, `progress.vue`).
  - `e2e/define-your-path.spec.ts`: Keeps Phase 6b Playwright tests separate from `e2e/other-roles.spec.ts` and `e2e/dashboard.spec.ts`, reusing `e2e/support/consumerCv.ts`.
- **Modified files:**
  - `shared/utils/skills.ts`, `shared/utils/tests/skills.spec.ts`
  - `scripts/career-map/map.ts`, `scripts/career-map/tests/careerMap.spec.ts`
  - `scripts/import-esco-skills.ts`, `scripts/tests/import-esco-skills.spec.ts`
  - `server/utils/skills.ts`, `server/utils/tests/skills.spec.ts`
  - `server/utils/consumer/account.ts`
  - `app/composables/useConsumerAccount.ts`, `app/composables/tests/useConsumerAccount.spec.ts`
  - `app/composables/useSalaryHistory.ts`, `app/composables/tests/useSalaryHistory.spec.ts`
  - `app/components/Account/Dashboard/NextMove.vue`
  - `app/components/Account/Dashboard/OtherRolesCard.vue`
  - `app/pages/account/index.vue`
  - `i18n/locales/en-GB/account.json`, `i18n/locales/en-US/account.json`
  - `e2e/support/consumerCv.ts`
- **Untouched:** `firestore.rules`, `nuxt.config.ts`, `vitest.config.ts`, `what-next-jobs` in `NextMove.vue`, Reed/Jooble providers.
