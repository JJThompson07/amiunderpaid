<!-- cspell:ignore Anesthetists esco isco oews onet Pediatric precomputes servicers WCAG -->

# Design: Define Your Path (Phase 6b)

## Context

Phase **6a** (`job-links`) stored within-country `links` (up to `10` closest jobs at `overlap >= 0.1`), `nationalPay`, `payYear`, and `isUmbrella` (`302` US umbrella codes) on `uk_soc_skills` (`412` units + summary) and `usa_soc_skills` (`1,111` groups + summary). Phase **6a+** (`other-roles`) added cleaned, ESCO-matched `titleGroups` onto both collections and established the `GET /api/account/other-roles` + `useOtherRoles` + `typicalPaysFor` + `resolveWorkComparisonSalary` patterns. Phase **6b** (`define-your-path`) precomputes each job's 3-move career paths at import, exposes `GET /api/account/paths` (returning only the free `5` paths and locked counts), and builds `/account/paths` with a drop-in `AccountPathsPathList` component that Phase **6c** will reuse as its `"show as list"` view.

Verified baseline measurements on `.emulator-seed/uk_soc_skills.ndjson` and `.emulator-seed/usa_soc_skills.ndjson` (checked 29 Dec 2026):

- **Link graph & reach:** `24` UK jobs and `59` US jobs have `links: []`. Under the rating & pay-dip filters below, **zero** jobs with `links.length > 0` collapse to `0` valid paths (`26` UK and `74` US jobs have `1`–`4` valid routes; median `95` UK / `103` US valid routes across median `18` UK / `20` US distinct end jobs).
- **Oddities reproduced & resolved on real seed data:**
  1. **End-pay dips:** `29-1141` Registered Nurses (`$97,550`) → `29-1151` Nurse Anesthetists (`$236,590`) → `29-1071` Physician Assistants (`$135,880`). Dropping routes where `endPay < maxWayPay` removes this cleanly.
  2. **Nursing-Assistant intermediate pay dips:** `29-1141` (`$97,550`) → `31-1131` Nursing Assistants (`$42,260`, `-57%`) → `29-9093` Surgical Assistants (`$66,800`) → `29-1151` (`$236,590`). Capping the pay term of routes where any intermediate step's `nationalPay < startPay * 0.8` keeps `-57%` detours out of the free 5 without dropping them (Josh: never drop them; a user filter for the biggest pay cut they'd take comes in 6c), while leaving realistic small steps unaffected (`2134` Programmers `£59,863` → `2137` Network `£56,591`, `-5.5%`; `2237` Nurses `£44,601` → `2232` Community nurses `£42,504`, `-4.7%`).
  3. **Null-pay noise (`5243` TV, video and audio servicers) vs `3415` Musicians:** `2133` → `2124` → `5243` (`nationalPay: null`) reached `2134`'s top 5 when `null` end pay defaulted to `gain = 0%` (`pay = +0.286`). Setting `pay = -0.5` when `startPay` exists and `endPay === null` drops `5243` out of `2134`'s top 5 (`0.275` vs `0.430`) while letting `3415` Musicians (whose only link is null-pay `3413`) keep its single valid path.
  4. **Chefs leaning to weak-fit director routes:** With additive `0.6 * fit + 0.4 * pay`, `+162%` pay (`+0.40` flat) let `0.11`–`0.15` chains (`5434` Chefs → `1222` → `1221` → `1258` Directors in consultancy) take all 5 slots. Gating positive pay by `fitGate = clamp((weakest - 0.12) / 0.23, 0, 1)` puts `1222` Restaurant managers (`+1.9%`, `0.21`) #1 ahead of `5435` Cooks (`-21.6%`) and drops weak director chains.
  5. **Group display titles:** `titleGroups[0].titles[0]` can be niche (`"Pediatric Physician Assistant"` on `29-1071`, `"Auditing Clerk"` on `43-3031`, `"Care aide"` on `6135`, `"Head chef"` on `5434`). Selecting by non-generic shared words with `doc.title` fixes `5434` (`"Chef"`), `6135` (`"Home care worker"`), `1150` (`"Retail manager"`), `13-1161` (`"Market Research Analyst"`), and `13-1081` (`"Logistician"`) without downgrading to `"Manager"` or `"Nun"`.

## Goals / Non-Goals

**Goals:**

- Keep `GET /api/account/paths` fast (`CODE_STANDARDS.md` §7): `1` account read + `1` cached `getSocSkills` read (`0` warm) + `typicalPaysFor` for only the distinct step SOCs in the free `5` (`0` warm). Zero live link traversal, zero Reed/Jooble calls (`CODE_STANDARDS.md` §9.9), zero locked routes sent to the browser.
- Reuse existing helpers (`socConnectionsFor` / `withScoringView` in `scripts/import-esco-skills.ts`, `words`/`sharedWords` in `scripts/career-map/map.ts`, `typicalPaysFor` in `server/utils/consumer/moneyAndPlace.ts`, `resolveWorkComparisonSalary` in `server/utils/consumer/pay.ts`, `formatMoney` in `app/helpers/moneyAndPlaceView.ts`, `AccountPageShell` and dashboard card styles). Note: `buildLadder` and `buildBranches` in `scripts/career-map/map.ts` sort flat lists / single-hop overlaps and were already superseded for links by `socConnectionsFor`, so neither fits 3-move DFS traversal.
- Build `AccountPathsPathList` as a self-contained, props-driven component so Phase **6c** drops it directly into `"show as list"`.

**Non-Goals:**

- Phase **6c** interactive web, `"show as list"` switch, or filters; Phase **6d** 1-credit unlock, full tree, CV skill gaps, or 5c report; Phase **6e** save/compare; `"no job yet"` starting point; learning skills from CVs; AI calls.

## Decisions Layer by Layer

### 1. Pure Route Builder, Rating, Display Title & Shading (`shared/utils/skills.ts`)

All pure helpers stay in `shared/utils/skills.ts` using relative imports only (`CODE_STANDARDS.md` §8: `scripts/import-esco-skills.ts` runs under plain `tsx`) and `T[]` array types (`CODE_STANDARDS.md` §11):

- **Constants:**
  - `PATH_MAX_MOVES = 3`, `PATH_FREE_MAX = 5`, `PATH_MAX_PER_END_JOB = 2`, `PATH_MAX_PER_FIRST_STEP = 2` (added after the 6.2 dry run, 2026-12-29)
  - `PATH_FIT_CAP = 0.35`, `PATH_PAY_GATE_FLOOR = 0.12`, `PATH_WAY_DIP_TOLERANCE = 0.2`
  - `PATH_POSITIVE_PAY_CAP = 0.5`, `PATH_NEGATIVE_PAY_FLOOR = 0.35`, `PATH_UNKNOWN_END_PAY_PENALTY = -0.5`
  - `PATH_SKILLS_WEIGHT = 0.6`, `PATH_PAY_WEIGHT = 0.4`
  - `PATH_STRONG_SCORE = 0.65`, `PATH_GOOD_SCORE = 0.40`
- **Group display title picker (`pickGroupDisplayTitle(groupTitle, titleGroups)` + shared `roleTitleWords` helper):**
  - Export `roleTitleWords(text)` and `pickGroupDisplayTitle(groupTitle, titleGroups)` in `shared/utils/skills.ts`, and have `scripts/career-map/map.ts`'s `byLikeness` import `roleTitleWords` instead of keeping a duplicate `words()` function.
  - `pickGroupDisplayTitle`: collect all non-empty strings across `titleGroups.flatMap((g) => g.titles)`. If empty, return `groupTitle`. Return an exact singular/plural case-insensitive match to `groupTitle` immediately; otherwise score each candidate by `domainShared * 2 + totalShared + jaccard`, skipping candidates that are a single generic role noun (`manager`, `director`, `officer`, `worker`, `clerk`, `assistant`, `specialist`, `supervisor`, `technician`, `operator`, `coordinator`, `representative`, `associate`, `aide`, `attendant`, `professional`, `official`, `proprietor`) when `groupTitle` has multiple words, and skipping candidates with `domainShared === 0 && totalShared < 2`. If nothing beats `0`, return `all[0]`.
- **Route rating (`rateCareerPath(startPay, steps)`):**
  1. Let `prevPays = steps.slice(0, -1).map((s) => s.nationalPay).filter((p): p is number => p !== null)`.
  2. Drop (`return null`) if `endPay !== null && prevPays.some((p) => p > endPay)` (end pays less than a step on the way).
  3. `wayDip = startPay !== null && startPay > 0 && prevPays.length > 0 ? Math.min(...prevPays) / startPay - 1 : 0` (never a reason to drop the route).
  4. `weakest = Math.min(...steps.map((s) => s.overlap))`
  5. `gain = startPay !== null && startPay > 0 && endPay !== null && endPay > 0 ? (endPay - startPay) / startPay : null`
  6. `fit = Math.min(1, weakest / PATH_FIT_CAP)`
  7. `fitGate = clamp((weakest - PATH_PAY_GATE_FLOOR) / (PATH_FIT_CAP - PATH_PAY_GATE_FLOOR), 0, 1)`
  8. `pay = gain === null ? (startPay !== null && startPay > 0 ? PATH_UNKNOWN_END_PAY_PENALTY : 0) : gain >= 0 ? Math.min(1, gain / PATH_POSITIVE_PAY_CAP) : Math.max(-1, gain / PATH_NEGATIVE_PAY_FLOOR)`
  9. `payTerm = pay >= 0 ? pay * fitGate : pay * fit`; if `wayDip < -PATH_WAY_DIP_TOLERANCE`, `payTerm = Math.min(payTerm, Math.max(-1, wayDip / PATH_NEGATIVE_PAY_FLOOR) * fit)`
  10. `score = clamp(PATH_SKILLS_WEIGHT * fit + PATH_PAY_WEIGHT * payTerm, 0, 1)`
  11. `label = score >= PATH_STRONG_SCORE ? 'strong' : score >= PATH_GOOD_SCORE ? 'good' : 'possible'`
- **Tree builder (`buildCareerPaths(startSoc, nodesBySoc)`):**
  - DFS over `links` up to depth `PATH_MAX_MOVES` (`3`), avoiding any `soc` already in `visited` (starting with `startSoc`). Skip any step where `nodesBySoc.get(step.soc)?.isUmbrella === true` as an invariant guard (6a already excludes them from `links`).
  - Rate every enumerated route with `rateCareerPath`, sort by `b.score - a.score || b.weakestOverlap - a.weakestOverlap || (b.nationalGainPct ?? -Infinity) - (a.nationalGainPct ?? -Infinity) || a.steps.length - b.steps.length || endSocA.localeCompare(endSocB) || chainA.localeCompare(chainB)`.
  - Pick up to `PATH_FREE_MAX` (`5`) routes in order with `(endCounts.get(endSoc) ?? 0) < PATH_MAX_PER_END_JOB` (`2`) and `(firstCounts.get(firstSoc) ?? 0) < PATH_MAX_PER_FIRST_STEP` (`2`). The 6.2 production dry run found all 5 free routes starting with the same move for 102 UK and 227 US jobs, and 3+ routes tied at the top for 51 UK and 203 US jobs (then ordered by job code), so the first-move cap and the fit/pay tie-breaks were added before the production write. A second pass without the first-move cap fills any place still empty (a job with one or two first moves), so every job keeps its free `5`: afterwards only 21 UK and 25 US jobs have all 5 on one first move, each with no other first move to offer.
  - Compute `moreRoutes = valid.length - free.length` and `moreEndJobs = new Set(valid.filter((r) => !pickedSet.has(r)).map((r) => r.endSoc)).size`.
- **Pay shading (`maxFreePathPay`, `payShadeLevel`):**
  - `maxFreePathPay(paths, basePay)`: returns the highest step `typicalPay` across all steps of the free paths if `> (basePay ?? 0)`, else `null`.
  - `payShadeLevel(pay, basePay, maxPay): 0 | 1 | 2 | 3 | 4`: if `pay === null || maxPay === null`, return `0`; let `floor = basePay ?? 0`; if `pay <= floor || maxPay <= floor`, return `0`; `ratio = Math.min(1, (pay - floor) / (maxPay - floor))`; return `ratio <= 0.25 ? 1 : ratio <= 0.5 ? 2 : ratio <= 0.75 ? 3 : 4`.

### 2. Precomputed Storage, Doc Size & 6d Full-Tree Path (`shared/utils/skills.ts`, `scripts/import-esco-skills.ts`, `server/utils/skills.ts`)

- **Stored shape on `SocSkillsDoc`:**
  ```ts
  export type StoredCareerPathStep = {
    soc: string;
    title: string;
    groupTitle: string;
    overlap: number;
  };

  export type StoredCareerPath = {
    steps: StoredCareerPathStep[];
    score: number;
    label: PathRatingLabel;
    weakestOverlap: number;
    nationalGainPct: number | null;
  };

  export type SocCareerPathsSummary = {
    free: StoredCareerPath[];
    moreRoutes: number;
    moreEndJobs: number;
  };
  ```
  Added as optional `paths?: SocCareerPathsSummary` on `SocSkillsDoc` inside `withScoringView` (right after `links` and `titleGroups` are attached, using `pickGroupDisplayTitle` for every step's `title`).
- **Doc size & rebuilds:**
  - Verified against `.emulator-seed/`: `paths` adds `~1.0–1.5 KB` average (max `~2.0 KB`), keeping max doc size at `~200 KB` UK (`2129`) and `~90 KB` US (`15-1299`), under `MAX_DOC_BYTES` (`900 KiB`) and `BATCH_BYTES` (`8 MiB`).
  - Because `withScoringView` runs on every `import:esco` and `import:esco:usa` execution, `paths` rebuilds automatically whenever links or `salary_benchmarks` national pay change.
- **How Phase 6d unlocks the full tree without exposing locked paths in 6b:**
  - `uk_soc_skills` / `usa_soc_skills` store only `paths.free` (at most `5` paths) plus `moreRoutes` and `moreEndJobs`. The locked routes are **never stored on the public/free skills doc**.
  - When Phase **6d** ships the 1-credit unlock, `scripts/import-esco-skills.ts` writes the full compact tree (all valid chains `[{ s: socs, sc: score, w: weakestOverlap }]`, measured `1.4–1.9 KB` typical, max `18 KB` UK / `25 KB` US) to separate server-only collections (`uk_soc_trees` / `usa_soc_trees`, `allow read, write: if false` in `firestore.rules`), read by the server **only** after verifying the credit spend / saved 5c report unlock.
- **Dry-run reporting (`scripts/import-esco-skills.ts`):**
  - Add `pathSummaryLines(docs, sampleSocs)` printed by `renderSummary` (UK samples: `2134`, `5434`, `2237`, `4122`, `6135`, `2463`) and `renderUsSummary` (US samples: `15-1252`, `35-1011`, `35-2014`, `29-1141`, `43-3031`, `31-1120`, `27-2041`) showing median/max kept routes & end jobs, `Strong` / `Good` / `Possible` label totals across all free `5`s, largest doc KB, and the exact free `5` chains + scores + labels for Josh's pre-production sign-off.
- **Server read helper (`server/utils/skills.ts`):**
  - Extend `SocLinksResult` (or add `getSocPaths(soc, options?)` delegating to `getSocSkills`) to return `{ soc, country, title, nationalPay, hasLinks: links.length > 0, paths: doc.paths ?? { free: [], moreRoutes: 0, moreEndJobs: 0 } }` from the single `2000`-entry 6h cache.

### 3. Authenticated Endpoint (`GET /api/account/paths`) & Read Budget

- **Route & guards:** `server/api/account/paths.get.ts` mirrors `other-roles.get.ts`: `defineConsumerHandler`, `requireConsumerAccountsEnabled()`, `limitConsumerByIp(event, 'pathsRead')` (`60/min` in `CONSUMER_IP_LIMITS`), `requireConsumer`, `getConsumerAccount(uid)`, `setResponseHeader(event, 'Cache-Control', 'private, no-store')`. Zero query params, zero Reed/Jooble calls, opaque 401/404/429/503 (`CODE_STANDARDS.md` §9.3–§9.4).
- **Exact Firestore read budget (`server/utils/consumer/paths.ts`):**
  1. `1` read: `consumer_accounts/{uid}` (via `getConsumerAccount`).
  2. `1` cached read (`0` warm): `getSocSkills(account.socCode)`.
     - Missing `socCode` or missing doc → `{ status: 'missing_job_group' }`.
     - `account.country === 'usa' && !usAccountsActive(useRuntimeConfig().public)` → `{ status: 'coming_soon' }`.
     - `!doc.links?.length || !doc.paths || doc.paths.free.length === 0` → `{ status: 'no_links', country: account.country, jobGroupTitle: doc.title }` (covers both `links: []` jobs and pre-import docs).
     - US umbrella `socCode` with outgoing `links` (`15-1250`) → continues cleanly, because all steps in `doc.paths.free` are non-umbrella leaf jobs.
  3. In parallel:
     - `typicalPaysFor(account.country, place.work, distinctStepSocs)` (`0` reads warm in `baselines.ts` 6h cache; when cold, `1` regional+national lookup per distinct step SOC in the free `5`, median `6`–`7`, max `15`, reusing `typicalPayFor` / `typicalPayForUs`). If `place === null`, `pays` is empty (`typicalPay: null` on steps, never crashing).
     - `resolveWorkComparisonSalary(account, salary)` when `account.salary !== null && account.salary > 0` (`userPay = compared.compared`), else `userPay = null`.
  4. Hydrate each step's `typicalPay`, `typicalPayNational`, `payChangeFromPrev`, `payChangePctFromPrev` (chained from `userPay` when available, else previous step), `endPay`, and `gainOverUserPct` (`endPay !== null && userPay !== null && userPay > 0 ? (endPay - userPay) / userPay : null`), returning `{ status: 'ready', country, currency, workAreaName, jobTitle: account.jobTitle || doc.title, jobGroupTitle: doc.title, userPay, paths, moreRoutes: doc.paths.moreRoutes, moreEndJobs: doc.paths.moreEndJobs }`.

### 4. UI, Reusable `PathList`, Shading, Dashboard Entry Points & i18n

- **`app/composables/useCareerPaths.ts`:** Per-`uid` `useState`, `clears` counter race-guard, `freshIdToken`, `useCurrentUser()`, `clearCareerPaths()` wired into `useConsumerAccount.ts` and `useSalaryHistory.ts`.
- **`app/helpers/pathsView.ts`:** Reuses `formatMoney` from `app/helpers/moneyAndPlaceView.ts` for step/end pay, maps `payShadeLevel` (`0..4`) to static Tailwind utility classes (`bg-white border-slate-200 text-slate-900` → `bg-primary-50` → `bg-primary-100` → `bg-primary-200` → `bg-primary-700 border-primary-800 text-white` for WCAG AA contrast) + marker dot classes, builds the reason string (`weakestOverlap` skills tier + regional `gainOverUserPct`), formats step deltas (`+£4,500 (+7%)`), and builds shortened row step summaries when `steps.length > 3` (`[first, '+N more', last]`).
- **`app/components/Account/Paths/PathList.vue`:** Self-contained component designed for **6c** reuse:
  - Shading key above the list (`Your pay` plain → `Best-paid path` darkest primary).
  - Compact row `<button type="button" :aria-expanded="openIndex === index">` per path (`openIndex` starts at `0`, one open at a time, toggling closes on re-tap).
  - Row summary: rating pill (`Strong` / `Good` / `Possible`), move count, single-line route (`steps.length > 3` shortened with `+N more`, end job bold), end pay, gain over user pay, and pay-shaded step markers.
  - Expanded panel using CSS Grid (`grid-rows-[0fr]` / `grid-rows-[1fr]` with `transition-all duration-300 ease-in-out motion-reduce:transition-none` and `overflow-hidden`, `CODE_STANDARDS.md` §5): reason line, `"You now"` narrow box (`userJobTitle` + `userPay`), and step boxes with move number, display title, small group underneath, typical pay figure, and change from previous step, connected by `ArrowRightIcon` (`hidden md:block`) / `ArrowDownIcon` (`md:hidden`).
- **`app/components/Account/Paths/LockedPanel.vue`:** Rendered only when `moreRoutes > 0`. Contains `3` non-interactive `aria-hidden="true"` `blur-xs` placeholder skeleton rows (zero real job titles or SOC codes in HTML/props), the route/end-job count (`"{routes} more paths, to {jobs} different jobs"`), and `"Unlock all paths – coming soon"` with no button.
- **`app/pages/account/paths.vue`:** `definePageMeta({ middleware: ['consumer-enabled', 'consumer'] })`, `AccountPageShell`, back link to `/account`, loading/error/retry, `missing_job_group`, `coming_soon`, `no_links` (honest note that job skills are too specialised yet and skills are added over time, plus `/account/profile` skills link, zero tree/locked panel), and `ready` (`PathList` + `LockedPanel` + ONS/BLS official-pay source footer).
- **Dashboard entry points:**
  - `app/components/Account/Dashboard/NextMove.vue`: Add `showPaths` prop (true when `complete && profile?.socCode && (profile.country === 'uk' || usAccountsOn)` in `app/pages/account/index.vue`), rendering `<NuxtLink to="/account/paths" data-testid="what-next-paths">` with `RouteIcon`, `"Define Your Path"`, short body, and `"Free"` badge; grid uses `min-[900px]:grid-cols-2 lg:grid-cols-4` when `showPaths` is true (`min-[900px]:grid-cols-3` otherwise), keeping `what-next-jobs` untouched.
  - `app/components/Account/Dashboard/OtherRolesCard.vue`: Render `"See where these roles lead"` `<NuxtLink to="/account/paths" data-testid="other-roles-paths">` when `ready` is non-null.
- **i18n (`i18n/locales/en-GB/account.json` & `i18n/locales/en-US/account.json`):** Every new visual string added to both locales, marked `[JOSH_WORDING: ...]`, any `@` written as `{'@'}` (`CODE_STANDARDS.md` §6).

## Risks / Trade-offs

- **Pre-import window after merge:** Until the post-merge production import runs (`pnpm import:esco:production --execute` and `pnpm import:esco:usa:production --execute`), `uk_soc_skills` / `usa_soc_skills` docs lack `paths`. `getConsumerPaths` returns `no_links` when `paths` is absent, avoiding crashes, and the production import + `seed:pull` + archive follow in the post-merge rollout (`AGENTS.md` Phase 3.5).
- **Big dips on the way are ranked lower, not dropped (Josh, 29 Dec 2026):** dropping steps `< 0.8 * startPay` would have cut `15-1252` to `13` routes and `29-1141` to `13` (from `312` and `250`), and left `122` US jobs under `10`. Capping the pay term instead gives the same free 5 for every sample job; across all jobs `132` of `1,440` free 5s differ, mostly director-level jobs that had under `5` routes and now show more pay-cut moves rated `Possible`. The user's own limit on the pay cut they'd take on the way is a Phase **6c** filter.
- **Cold-cache `typicalPaysFor` fan-out:** A cold-instance request calls `typicalPayFor` / `typicalPayForUs` in parallel for up to `15` distinct step SOCs (median `6`–`7`), sharing `baselines.ts`'s 6-hour `2000`-entry cache with zero composite-index queries (`0` reads warm).
