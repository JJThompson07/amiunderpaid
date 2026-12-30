<!-- cspell:ignore esco govuk licxocc occcode onet stfips unflags widcenter -->

# Proposal: Define Your Path — 1-Credit Unlock, Whole Tree, Filters & Chosen Path (Phase 6d-2a)

## Why

Phase **6d-1** (`paths-whole-tree-data`, shipped 30 Dec 2026) precomputed compact whole trees (`paths.tree`) and hard-requirement flags (`hasHardRequirement` / `h`) onto `uk_soc_skills` and `usa_soc_skills`. Phase **6d-2a** (`paths-unlock`, the first of two 6d-2 PRs behind `consumerAccountsEnabled`, `docs/user-login-feature/user-login-feature.md` "6d decisions" and "6d-2 decisions") activates the 1-credit unlock so signed-in UK and US (`usAccountsEnabled`) consumers can unlock every path for their job group, explore the whole tree via the generalised web (strongest 25 + **Show all**) and paged list, narrow routes freely with the five instant filters, see **why** a flagged job needs a licence/qualification, and save one chosen path onto their account and dashboard **Your next move** card.

## What Changes

1. **1-credit flat unlock, job-group inheritance & top-up return (`shared/utils/credits.ts`, `server/utils/consumer/credits.ts`, `server/utils/consumer/paths.ts`, `server/api/account/paths/unlock.post.ts`, `app/components/Account/Paths/LockedPanel.vue`, `app/components/Account/Credits/`):**
   - Generalise `CreditTool.costs` in `shared/utils/credits.ts` to `number | Record<AiDepth, number>` and update `creditCostFor(toolId, depth?)` and `CreditSpend.depth` (`AiDepth | null`) so flat-priced tools need no AI depth while depth-priced tools (`cv_reread`, `climb_*`, `make_your_case`) stay unchanged. Update `TOOL_CREDIT_COSTS` from `define_your_path: { base: 1, deeper: 2, deepest: 3 }` to two flat `1`-credit entries: `define_your_path` (`1`, `comingSoon: false` — the whole-tree unlock) and `define_your_path_dive` (`1`, `comingSoon: true` — reserved for 6d-3). Update `WhatCreditsAreForCard.vue`, `HistoryCard.vue`, and `app/pages/admin/consumer-credits.vue` for flat costs and flat spends (`depth === null`).
   - Store unlocks server-only under `consumer_accounts/{uid}/path_unlocks/{socCode}` (covered by `consumer_accounts/{uid}/{document=**}` `allow read, write: if false;` in `firestore.rules` and deleted automatically by `db.recursiveDelete` in `deleteConsumerAccount`). Each doc records `{ socCode, country, kind: 'paid' | 'free_from_tree', spendId, fromSocCode, treeSocs, unlockedAt, chosenPath }`.
   - Enforce job-group rules (`docs/user-login-feature/user-login-feature.md`): same job group keeps the unlock; moving to a group whose code sits in a **paid** unlock's `treeSocs` (`<= 96` today, up to `~140`) unlocks free (`kind: 'free_from_tree'`, `0` credits); any other group costs `1` credit via `writeCreditSpend`. Only a `kind: 'paid'` unlock passes on free unlocks: a free unlock never does (Josh, 30 Dec 2026: the jobs in the tree they paid for are all part of that first tree; once they move to a job outside it, the tree has changed and they pay). So a job reached only through a free tree costs `1` credit.
   - Guarantee idempotency inside one Firestore transaction on `path_unlocks/{socCode}`: double-clicks, two open tabs, or network retries see `unlockSnap.exists` and return success with **0** extra charges. When `creditsBalance < 1`, return HTTP `402` (`insufficient-credits`) and direct `"Top up"` to `/account/credits?returnTo=/account/paths#buy`, returning via `?toppedUp=` (`app/components/Account/CvReadPanel.vue` + `app/pages/account/credits.vue` flow).
   - Upgrade `AccountPathsLockedPanel` from `"Unlock all paths · coming soon"` into the live unlock panel showing the 1-credit CTA, live balance, verified-email gate, insufficient-credits Top-up link, and error state.

2. **Whole tree unlocked via extended `GET /api/account/paths` (`server/utils/consumer/paths.ts`, `server/utils/engine/baselines.ts`):**
   - Extend `GET /api/account/paths` (`getConsumerPaths`) rather than adding a parallel endpoint: `1` cached `getSocSkills(account.socCode)` read plus `1` `path_unlocks/{socCode}` read (plus a `kind == 'paid'` `path_unlocks` query only when the job has no unlock doc of its own). The GET is **read-only**: it works out a free unlock from the paid docs' `treeSocs` and writes nothing. The `free_from_tree` doc is written only by a POST (the unlock, or the first chosen-path save).
   - When locked: `getConsumerPaths` sets `unlocked: false` and returns only the free `5` paths, `moreRoutes`, and `moreEndJobs` — **zero `tree`, zero locked routes, and zero `chosenPath`** leave the server (preserving 6d-1 isolation).
   - When unlocked (or free because a paid tree holds the job): `getConsumerPaths` sets `unlocked: true`, `freeFromTree`, `chosenPath`, and `tree` (`stored.tree.j` + `stored.tree.r`), with live regional `typicalPay` / `typicalPayNational` only for the jobs drawn first: the strongest `25` routes under the default filters plus the chosen path (about `18`–`31` jobs).
   - **Typical pay loads only for the jobs on screen** (`CODE_STANDARDS.md` §7, data loads instantly). The filters and the ranking use the stored `p` on each `tree.j` entry, so live pay is only needed for what's drawn. New `GET /api/account/paths/pay?socs=` returns `typicalPay` / `typicalPayNational` for jobs that come into view (a filter change, **Show all**, **Show 20 more**), only for SOCs in the caller's own unlocked tree (`400` otherwise, `403` `'paths-locked'` when locked), and `useCareerPaths` keeps what it has fetched. A whole tree cold was up to `308` Firestore queries (`77` UK SOCs × `4`); the first view is now at most about `31` jobs.
   - Share the 3-digit parent lookups in `server/utils/engine/baselines.ts`: cache each parent's regional and national query under its own key (`28` unique parents across the largest UK tree's `77` jobs, each read ~3× today), and raise `BASELINE_CACHE_MAX_ENTRIES` from `2000` to `10000`, sized from the keys it has to hold: `412 × 11 + 412 = 4,944` UK job keys, about `104 × 12 = 1,248` UK parent keys, and room for US job-and-state keys. `5000` would be full with UK alone. Zero new composite indexes.

3. **Five instant filters in `shared/utils/` (`shared/utils/skills.ts`, `app/components/Account/Paths/PathFilters.vue`, `privacy-policy.json`):**
   - Add pure filtering helpers to `shared/utils/skills.ts` (`PathTreeFilters`, `DEFAULT_PATH_FILTERS`, `routePassesFilters`, `filterCareerPathTree`, `filterPreviewCounts`, `chosenPathHiddenReasons`) evaluated strictly from `tree.j`'s `{ p, m, h }` and `tree.r[].o` (`CLOSE_OVERLAP = 0.30`):
     - Biggest pay cut on the way (`'any' | 0.1 | 0.2 | 0.3 | 0.4`), Same pay or more at the end, No managing people, Fewer big changes (`<= 1` move below `0.30`), No hard requirements.
   - Reuse the exact filter predicate inside `scripts/import-esco-skills.ts` (`TREE_FILTERS`) and verify unit tests match the `6d decisions` / 6d-1 filter counts.
   - Show live count (`"{routes} paths, to {jobs} different jobs"`, noting when filters hide the chosen path), filter previews (`"would leave N"`), zero-result empty state with **"Undo last filter change"** + **"Clear all filters"**, and a pinned hidden chosen path with specific reasons + one-click `"Turn off {filter}"` buttons (board 8, case 2).
   - **Persistence proposal:** Remember active filters in `localStorage` (`paths_filters`) alongside `viewMode` and `webDirection` inside `useCareerPaths`'s post-mount `synced` guard (`CODE_STANDARDS.md` §2 — never in `useState` init), updating `privacy-policy.json` (`cookies.body.4-accounts`) under `consumerAccountsEnabled` (`CODE_STANDARDS.md` §9.8).

4. **Generalised Web & paged List over the whole tree (`PathWeb.vue`, `PathList.vue`, `pathsView.ts`, `paths.vue`):**
   - **Web:** Draw the strongest `25` passing routes by default (always including the saved `chosenPath` even if ranked outside top `25` or hidden by active filters), displaying `"Showing the 25 strongest of {count}"` with **Show all** and a way back to **Top 25** (board 8, case 4). Lower `PathWeb`'s `:min-zoom` from `0.2` to `0.05` so `Fit` cleanly frames up to `~140` boxes (`138` max US), and re-fit on 25 ↔ Show all switches.
   - **List:** Render passing routes strongest first in `20`-route pages (`"Show 20 more"`, board 3), following board 4's filter bar/drawer layout on `390px` phones.

5. **Why a move needs a licence — structured data, better examples & 3 US exclusions (`shared/utils/skills.ts`, `scripts/career-map/hardRequirements.ts`, `scripts/import-esco-skills.ts`):**
   - Store `requirementDetails?: TreeRequirementReason[]` on `SocSkillsDoc` and `q?: TreeRequirementReason[]` on flagged `TreeJobMeta` entries (`{ k, n, c?, u? }` with kinds `'state' | 'federal' | 'rpr_licence' | 'rpr_title' | 'govuk_licence' | 'professional_body'`) so **zero English sentences are rendered from data** (`CODE_STANDARDS.md` §6): every line is formatted from `en-GB` / `en-US` i18n keys. Measured on `.emulator-seed/`: `q` adds only **`+0.74 KB` median (`+0.46 KB` max) UK** and **`+0.15 KB` median (`0.00 KB` max) US**, keeping max doc sizes at `219.0 KB` UK / `113.4 KB` US.
   - Pick each job's example licence (`pickExampleLicence`) by preferring licences whose name shares group-title domain words (`roleTitleWords`, favouring multi-state titles in US) before frequency/order — fixing `29-1071 Physician Assistants` (`Physician` -> `Physician Assistant`), `39-5012 Hairdressers` (`Barber` -> `Cosmetologist`), `23-1011 Lawyers` (`Attorney` -> `Lawyer`), `3511 Aircraft pilots` (`Aerobatic Pilot` -> `Air Traffic Controller`), and `9231 Security guards` (`Cash and Valuables in Transit Operative` -> `Security Guard`). Print every changed example licence in the dry run.
   - Add Josh's three exclusions (`13-2072` Loan Officers, `31-1131` Nursing Assistants, `13-2052` Personal Financial Advisors) with reasons to `US_STATE_LICENCE_EXCLUSIONS` in `scripts/career-map/hardRequirements.ts` (measured effect: unflags those `3` plus umbrella `13-2070` -> `129` US groups flagged; US `No hard requirements` median rises `147` -> `157`, `3` jobs at `0`).
   - Show the short hard-requirement reason line (and source link) on every flagged step in `PathList.vue` and `ChosenPathPanel.vue`, and a clear licence indicator in `PathWeb.vue` boxes (board 8, case 3).

6. **One saved chosen path & dashboard Your next move card (`server/api/account/paths/chosen.post.ts`, `ChosenPathPanel.vue`, `NextMove.vue`, `app/pages/account/index.vue`):**
   - Replace 6c's visit-only chooser with server-persisted saving (`POST /api/account/paths/chosen`, validated against `own.paths.tree.r` on the server): `"Choose this path"` from any unlocked row in `PathList.vue` or `"Done"` in `PathWeb.vue`'s step-by-step chooser (generalised over unlocked tree routes), one per unlocked tree, choosing another replaces it, plus `"Clear"`.
   - Hydrate `profile.chosenPath` (`1` single-doc `path_unlocks/{socCode}` read + `typicalPaysFor` for `<= 3` steps) inside `GET /api/account` and `PATCH /api/account` so `AccountDashboardNextMove.vue` displays the saved chosen path only while that unlocked tree is current (`6d-2 decisions` recommendation), syncing live across profile changes without breaking `/account`'s read budget.

## Scope

- `shared/utils/{credits,skills,consumerAccount}.ts` + `shared/utils/tests/{credits,skills}.spec.ts`
- `scripts/career-map/hardRequirements.ts`, `scripts/import-esco-skills.ts` + `scripts/career-map/tests/hardRequirements.spec.ts`, `scripts/tests/import-esco-skills.spec.ts`
- `server/utils/engine/baselines.ts`, `server/utils/consumer/{credits,account,paths}.ts` + `server/utils/engine/tests/baselines.spec.ts`, `server/utils/consumer/tests/{credits,paths,account}.spec.ts`
- `server/api/account/{index.get.ts,index.patch.ts,paths.get.ts}` + new `server/api/account/paths/{unlock.post.ts,chosen.post.ts,pay.get.ts}` + `server/api/account/tests/{paths,account}.spec.ts`
- `app/composables/useCareerPaths.ts`, `app/helpers/pathsView.ts` + `app/composables/tests/useCareerPaths.spec.ts`, `app/helpers/tests/pathsView.spec.ts`
- `app/components/Account/Credits/{WhatCreditsAreForCard,HistoryCard}.vue`, `app/pages/admin/consumer-credits.vue`, `app/components/Account/Dashboard/NextMove.vue`, `app/pages/account/index.vue`
- `app/components/Account/Paths/{LockedPanel,PathWeb,PathList,ChosenPathPanel}.vue`, `app/pages/account/paths.vue`, plus new `app/components/Account/Paths/PathFilters.vue`
- `i18n/locales/{en-GB,en-US}/{account,privacy-policy}.json`, `tests/firestore.spec.ts`
- `e2e/support/consumerCv.ts`, `e2e/{define-your-path,credits,spend-credits}.spec.ts`
- Post-merge rollout tasks (`--production` dry run, Josh's go-ahead, `--production --execute` via `batchDocs` `4 MiB`, `pnpm seed:pull`, follow-up archive PR).

## Non-goals

- Phase **6d-2b**: essential-skills country summary docs, CV & job-to-job skill gaps, Keep going, and saving the 5c report / PDF / share image.
- Phase **6d-3**: `"How do I get here?"` AI dive, background job / Vercel execution, dive toast, and violet/plum theme colours.
- Enabling US consumer accounts in production (`usAccountsEnabled` stays `false`, though US code and data ship cleanly).

## Capabilities

### Modified Capabilities

- `credits`: Flat 1-credit pricing support in `TOOL_CREDIT_COSTS` / `creditCostFor` / `writeCreditSpend` (`define_your_path` live `1` credit unlock + `define_your_path_dive` `1` credit coming soon) and credits page / history formatting.
- `dashboard`: Extended `GET /api/account/paths` (locked boundary + unlocked whole tree + `free_from_tree`), `POST /api/account/paths/unlock` + top-up return, `POST /api/account/paths/chosen`, 5 browser filters (remembered on device) with previews/undo/pinned hidden chosen path, generalised top-25 + Show all web and 20-item paged list, licence reason lines, and dashboard **Your next move** card.
- `skills-data-import`: Structured `TreeRequirementReason[]` on `TreeJobMeta.q` & `SocSkillsDoc.requirementDetails`, group-title-matched example licence selection, and 3 new `US_STATE_LICENCE_EXCLUSIONS` (`13-2072`, `31-1131`, `13-2052`).
- `privacy-disclosures`: Disclose browser-stored `paths_filters` alongside view/layout choices in `cookies.body.4-accounts` and server-stored `path_unlocks` / saved chosen paths in Section 7 (`consumers.body`).

## Impact

- **New files (and why each could not extend an existing file):**
  - `server/api/account/paths/unlock.post.ts`, `server/api/account/paths/chosen.post.ts` & `server/api/account/paths/pay.get.ts`: Nitro file-based routing maps one HTTP route+method per handler file; none of them can reside in `server/api/account/paths.get.ts`.
  - `app/components/Account/Paths/PathFilters.vue`: `app/pages/account/paths.vue` is already `422` lines; isolating the 5 filter controls, `"would leave N"` previews, active chips, phone filter panel/drawer, and empty-state undo into a dedicated component keeps `paths.vue` concise without bloating `PathWeb.vue` or `PathList.vue`.
- **Untouched:** `app/assets/css/main.css` (no violet/plum theme yet), `server/utils/skills.ts`, `firestore.rules` (`consumer_accounts/{uid}/{document=**}` already denies all client access to `path_unlocks`), `vitest.config.ts`.
