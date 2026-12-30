<!-- cspell:ignore Counselors esco govuk licxocc occcode onet popstate stfips Unflags widcenter -->

# Design: Define Your Path — 1-Credit Unlock, Whole Tree, Filters & Chosen Path (Phase 6d-2a)

## Context & Verified Measurements (30 Dec 2026)

Measured directly against `.emulator-seed/uk_soc_skills.ndjson` (`412` units, `388` with trees), `.emulator-seed/usa_soc_skills.ndjson` (`1,111` groups, `1,052` with trees / `776` non-umbrella), `WID28LicenseSTallExport202410.mdb`, and the `281`-entry RPR snapshot:

- **Distinct tree SOCs vs Web nodes:**
  - UK trees reach median `28` (`p90` `47`, max `77`) distinct step SOCs across median `49` (`p90` `77`, max `108` for `7220`) deduplicated web boxes (`'move:soc'`).
  - US trees reach median `31` (`p90` `57`, max `96`) distinct step SOCs across median `54` (`p90` `88`, max `138` boxes / `327` lines for `47-2152`).
- **Adding structured `requirementDetails` (`TreeRequirementReason[]`) on flagged `tree.j[soc].q`:**
  - **UK:** tree median grows `15.13 KB` -> **`15.87 KB`** (`+0.74 KB`), `p90` `26.38` -> `27.34 KB`, max `40.15` -> **`40.61 KB`**; max total doc `219.0 KB` (`< 25%` of `MAX_DOC_BYTES = 900 KiB`).
  - **US:** tree median grows `22.38 KB` -> **`22.53 KB`** (`+0.15 KB`), `p90` `33.52` -> `33.81 KB`, max `44.89` -> **`44.89 KB`**; max total doc `113.4 KB`.
- **Adding Josh's 3 US exclusions (`13-2072`, `31-1131`, `13-2052`) to `US_STATE_LICENCE_EXCLUSIONS`:**
  - Unflags `13-2052 Personal Financial Advisors`, `13-2072 Loan Officers`, `31-1131 Nursing Assistants`, plus umbrella `13-2070 Credit Counselors and Loan Officers` (since `1` of its `2` members dropped). US flagged groups drop `133` -> **`129`** (`91` detailed + `38` umbrella).
  - US `"No hard requirements"` median routes left rises `147` -> **`157`** (`3` non-umbrella jobs with `0` remaining).
- **`typicalPaysFor` read counts on large trees (`server/utils/engine/baselines.ts`):**
  - Currently `getRegionalOccupationPay(soc, regionGss)` runs `4` equality queries per uncached UK SOC (`salary_benchmarks(code)`, `uk_regional_occupation_benchmarks(code, region)`, `uk_regional_occupation_benchmarks(parent, region)`, `salary_benchmarks(parent)`), and `getMicroBaselines('USA', soc, state)` runs `2` per uncached US SOC.
  - On UK's largest `77`-SOC tree (`1121`), there are only **`28` unique 3-digit parents** — uncached calls currently repeat parent queries `~3×`, issuing `308` queries (`560` for `140` SOCs).
  - On US's largest `96`-SOC tree (`47-2152`), cold calls issue `192` queries (`280` for `140` SOCs).
  - **Design choice 1, pay only for the jobs on screen:** the filters and ranking use the stored `p` on `tree.j`, so live pay is needed only for drawn jobs. `GET /api/account/paths` prices the strongest `25` routes under `DEFAULT_PATH_FILTERS` plus the chosen path (about `18`–`31` jobs, at most `31 × 4 = 124` queries cold), and `GET /api/account/paths/pay?socs=` prices jobs as they come into view. A whole `77`-job tree is never priced in one request.
  - **Design choice 2, shared parent lookups:** No composite index is deployed (`firebase.json` has zero `firestore.indexes.json`), so avoid `in` + multiple-equality queries that could fail in production (`CODE_STANDARDS.md` §10). Instead, cache each 3-digit parent's regional and national query under its own key in `server/utils/engine/baselines.ts` (the whole largest tree: `308 -> 210` queries), and raise `BASELINE_CACHE_MAX_ENTRIES` from `2000` to `10000`: `412 × 11 + 412 = 4,944` UK job keys plus about `104 × 12 = 1,248` UK parent keys already passes `5000` before any US key. **0 Firestore reads warm.**

## Decisions Layer by Layer

### 1. Flat 1-Credit Tool Pricing (`shared/utils/credits.ts`, `server/utils/consumer/credits.ts`)

- Extend `CREDIT_TOOL_IDS` with `'define_your_path_dive'`, change `CreditTool.costs` to `number | Record<AiDepth, number>`, and update `TOOL_CREDIT_COSTS`:
  - `define_your_path`: `costs: 1`, `comingSoon: false` (whole-tree unlock).
  - `define_your_path_dive`: `costs: 1`, `comingSoon: true` (`"How do I get here?"`, 6d-3).
- `creditCostFor(toolId, depth?)`: returns `tool.costs` when `typeof tool.costs === 'number'`, otherwise requires valid `depth` (`isAiDepth(depth)`) and returns `tool.costs[depth]` (throwing if missing/invalid).
- `CreditSpend.depth` becomes `AiDepth | null` (`writeCreditSpend` writes `depth: null` for flat tools; `parseLedgerEntry` already reads `depth: isAiDepth(raw.depth) ? raw.depth : null`).
- `WhatCreditsAreForCard.vue` shows flat tools' price (`1 credit`) unchanged across `Base`/`Deeper`/`Deepest` tabs and updates footer wording; `HistoryCard.vue` omits the `· {depth}` suffix when `entry.depth === null`; `app/pages/admin/consumer-credits.vue` formats `'define_your_path'` spends cleanly.

### 2. Server-Only Unlocks, Anti-Double-Charge & Chosen Path Storage (`server/utils/consumer/paths.ts`)

- **Collection:** `consumer_accounts/{uid}/path_unlocks/{socCode}` (doc id = validated `socCode`, e.g. `2134` or `15-1252`). Covered automatically by `match /consumer_accounts/{uid} { match /{document=**} { allow read, write: if false; } }` in `firestore.rules` and deleted automatically by `db.recursiveDelete(ref)` in `deleteConsumerAccount`.
- **Document schema:**
  ```ts
  export type StoredChosenPath = StoredCareerPath & { chosenAt: string };

  export type StoredPathUnlockDoc = {
    socCode: string;
    country: ConsumerCountry;
    kind: 'paid' | 'free_from_tree';
    spendId: string | null;
    fromSocCode: string | null;
    /** Distinct step SOCs of the unlocked tree (<= ~140); allows O(1) free-from-tree checks. */
    treeSocs: string[];
    unlockedAt: string;
    chosenPath: StoredChosenPath | null;
  };
  ```
- **Unlock & Idempotent Transaction (`unlockConsumerPaths` via `POST /api/account/paths/unlock`):**
  1. Gates: `requireConsumerAccountsEnabled()`, `limitConsumerByIp('pathsUnlock')`, `requireConsumer`, `emailVerified === true` (`403` `'email-verification-required'`), `limitConsumerByUser('pathsUnlock')`.
  2. Read `own = await getSocSkills(account.socCode)` (cached). Refuse missing job group (`400`) or `no_links` (`400`).
  3. Generate `spendId = newCreditSpendId(db, uid)` before `runTransaction` (reused `writeCreditSpend` + `creditSpendRefs` from `server/utils/consumer/credits.ts` — no second ledger code path).
  4. Inside `db.runTransaction` (all reads before writes):
     - Read `accountSnap`, `ledgerSnap`, `unlockRef` (`path_unlocks/{socCode}`), `paidUnlocksSnap` (`path_unlocks` where `kind == 'paid'`), and `spendRef`.
     - If `unlockSnap.exists`: **already unlocked** -> return unlocked state with `alreadyUnlocked: true`, `creditsBalance: balanceOf(account)`, **0 writes, 0 credits deducted** (prevents double-charge across double-clicks, concurrent tabs, and transaction contention retries).
     - Else if a **paid** doc in `paidUnlocksSnap` has `treeSocs.includes(account.socCode)` (a free unlock never passes on free unlocks, Josh 30 Dec 2026): create `path_unlocks/{socCode}` with `kind: 'free_from_tree'`, `fromSocCode: match.socCode`, `spendId: null`, `treeSocs`, `chosenPath: null` — **0 credits deducted**.
     - Else: call `writeCreditSpend(tx, refs, { account, ledger }, { toolId: 'define_your_path', depth: null, cost: creditCostFor('define_your_path'), targetId: own.soc, targetName: own.title, at })`. If `null` -> throw `402` (`data: { reason: 'insufficient-credits' }`) with zero writes; otherwise create `path_unlocks/{socCode}` with `kind: 'paid'`, `spendId`, `fromSocCode: null`, `treeSocs`, `chosenPath: null`.
  5. Return hydrated unlocked `CareerPathsResponse` + `creditsBalance` + `alreadyUnlocked` / `freeFromTree`.
- **Extended `GET /api/account/paths` (`getConsumerPaths`):**
  - Reads `own = await getSocSkills(account.socCode)` (`1` cached doc) and `unlockSnap = await pathUnlocks(db, uid).doc(account.socCode).get()` (`1` direct doc read).
  - If `!unlockSnap.exists`, queries `path_unlocks` where `kind == 'paid'`; if any paid unlock's `treeSocs` includes `account.socCode`, the job counts as unlocked (`freeFromTree: true`, `chosenPath: null`) **without writing anything**: a GET stays read-only. The `free_from_tree` doc is created by `POST /api/account/paths/unlock` or by the first `POST /api/account/paths/chosen` save (inside its transaction, `create` so concurrent tabs don't clash).
  - **Locked (`!unlock`):** returns `{ ..., unlocked: false, paths: free5, moreRoutes, moreEndJobs }` — **`tree` and `chosenPath` are omitted** (`server/utils/consumer/tests/paths.spec.ts` asserts this).
  - **Unlocked:** returns `stored.tree` as `UnlockedCareerPathTree` (`tree.j` keeps `{ t, g, p, m, h, q? }`), plus `pays: Record<soc, { typicalPay, typicalPayNational }>` from one `typicalPaysFor` call over only the jobs in the strongest `25` routes under `DEFAULT_PATH_FILTERS` and the chosen path's steps; hydrates `chosenPath` (or `null`), sets `moreRoutes: 0, moreEndJobs: 0`, and returns `{ ..., unlocked: true, freeFromTree, tree, pays, chosenPath }`.
- **Pay for jobs that come into view (`GET /api/account/paths/pay?socs=` -> `getConsumerPathPays`):** same gates as `GET /api/account/paths` (`pathsRead` limit, `no-store`). Refuses a locked job group (`403` `'paths-locked'`) and any SOC not in `own.paths.tree.j` (`400`), dedupes, caps at the tree's size, and returns `{ pays }` from `typicalPaysFor`. `useCareerPaths` merges the results into one `pays` map and asks only for SOCs it hasn't got when filters, **Show all** or **Show 20 more** reveal new jobs; a job whose pay is still loading shows a placeholder, never the stored `p`.
- **Chosen path save (`POST /api/account/paths/chosen` -> `saveConsumerChosenPath`) & Dashboard (`GET/PATCH /api/account`):**
  - Accepts `{ socs: string[] }` or `{ clear: true }`. In one transaction, verifies `path_unlocks/{socCode}` exists, or creates it as `kind: 'free_from_tree'` when a paid unlock's `treeSocs` holds the job (`403` `'paths-locked'` otherwise) and verifies `socs` matches a route in `own.paths.tree.r` (`400` if invalid). Reconstructs `StoredChosenPath` from `own.paths.tree` + `rateCareerPath` and updates `path_unlocks/{socCode}.chosenPath` (preserving any `chosenPath` stored on other `path_unlocks/{otherSoc}` trees!).
  - `GET /api/account` and `PATCH /api/account` call `getDashboardChosenPath(uid, profile)` (`1` direct read on `path_unlocks/{socCode}` + `typicalPaysFor` for at most `3` steps when `chosenPath !== null`), attaching `profile.chosenPath` (`CareerPathView | null`) only when the current `socCode` has an active unlocked `chosenPath`.

### 3. Five Pure Filters (`shared/utils/skills.ts`), Browser Memory & UI (`PathFilters.vue`)

- **Types & functions in `shared/utils/skills.ts`:**
  - `PayCutLimit = 'any' | 0.1 | 0.2 | 0.3 | 0.4`
  - `PathTreeFilters = { maxPayCut: PayCutLimit; samePayOrMore: boolean; noManagement: boolean; fewerBigChanges: boolean; noHardRequirements: boolean }`
  - `evaluateTreeRoute(route, jobs, startPay)` computes `{ maxDip, gain, managing, bigChanges, hard }` using only `{ p, m, h }` and `route.o` (`CLOSE_OVERLAP = 0.30`). Note: `scripts/import-esco-skills.ts`'s `TREE_FILTERS` calls this exact helper instead of duplicating `routeFacts`.
  - `routePassesFilters(route, filters, jobs, startPay): boolean`
  - `filterCareerPathTree(tree, filters, startPay, payOf?)` returns matching routes (`StoredTreeRoute[]`), total end-job count (`distinctEndJobs`), and hydrated `CareerPathView[]` slice/builder.
  - `filterPreviewCounts(tree, filters, startPay)` returns `{ maxPayCut: Record<PayCutLimit, number>, samePayOrMore: number, noManagement: number, fewerBigChanges: number, noHardRequirements: number }` (`"would leave N"` when toggled/selected alongside the other active filters).
  - `chosenPathHiddenReasons(steps, route, filters, jobs, startPay)` returns structured `PathHiddenReason[]` naming blocking steps (`soc`, `title`, filter key) so the pinned card prints e.g. `"Technology director manages people"` + `"Turn off No managing people"`.
- **Persistence (`useCareerPaths.ts`, `privacy-policy.json`):**
  - Store `filters` in `localStorage` under `PATH_FILTERS_STORAGE_KEY = 'paths_filters'` alongside `viewMode` and `webDirection` inside the existing `typeof window !== 'undefined' && !synced.value` guard (`CODE_STANDARDS.md` §2). Active filters stay clearly shown as removable chips above the results, and `privacy-policy.json` `cookies.body.4-accounts` + `consumers.body` disclose both the remembered filter preference (`no consent needed`, `CODE_STANDARDS.md` §9.8) and server-stored unlocks / chosen path.

### 4. Web Top-25 + Show All, Paged List & Licence Reasons

- **Generalised Web (`PathWeb.vue`, `pathsView.ts`):**
  - `selectWebRoutes(filteredRoutes, pinnedChosenPath, showAll)`: returns `{ routes: CareerPathView[], showingCount: number, totalCount: number, showAllAvailable: boolean }`, capping non-pinned routes at `WEB_DEFAULT_LIMIT = 25` when `!showAll` while always ensuring a saved `chosenPath` (even if outside top 25 or hidden by filters) is present so Vue Flow draws it cleanly.
  - Add `:min-zoom="0.05"` on `<VueFlow>` so `Fit` fits up to `138` nodes (`47-2152`) without clipping; watch `routes` + `showAll` to re-run `updateNodeInternals()` and `openFitted()`.
  - Generalise web chooser (`startChoosing`, `allowedNextNodeIds`, `canStopChosenPath`): when unlocked, pass `filteredRoutes` (plus current `chosenPath` if editing) so `"Done"` calls `POST /api/account/paths/chosen`.
- **Generalised List (`PathList.vue`, `paths.vue`):**
  - Paginate `filteredRoutes` in chunks of `LIST_PAGE_SIZE = 20` (`visibleCount`, `"Show 20 more"` button, resetting on filter/selection change).
  - Each step card (`PathList.vue`, `ChosenPathPanel.vue`) displays its structured `TreeRequirementReason[]` worded via i18n (`account.paths.requirements.*`) with its official source link when `q?.length`, and `PathList` shows `"Choose this path"` / `"Your chosen path"` on each unlocked row.
- **Structured `TreeRequirementReason` (`scripts/career-map/hardRequirements.ts`, `shared/utils/skills.ts`):**
  - `TreeRequirementReason = { k: 'state' | 'federal' | 'rpr_licence' | 'rpr_title' | 'govuk_licence' | 'professional_body'; n: string; c?: number; u?: string }` attached to `SocSkillsDoc.requirementDetails` and `TreeJobMeta.q`.
  - `pickExampleLicence(groupTitle, counts)` matches non-filler/non-generic word stems (`roleTitleWords`) first, preferring multi-state titles when `maxCount >= 2` and mixed-case over ALL-CAPS before count desc; `ukHardRequirements` sorts a SOC's RPR reasons by the same title match against the UK unit title so the best-matching licence appears first.
  - `US_STATE_LICENCE_EXCLUSIONS` adds `'13-2072'`, `'31-1131'`, `'13-2052'` with clear reasons.

## Risks / Trade-offs

- **Pre-re-import production window:** Until Section 6's post-merge production re-import runs (`pnpm import:esco:production --execute` & `--usa`), existing 6d-1 production docs lack `tree.j[soc].q` (they have `h: boolean` and English `requirementSources`). Guard all readers with optional chaining (`q ?? []`) so unlocking before re-import still works gracefully without crashing.
- **140-node full web layout in `"Show all"`:** Drawing up to `138` boxes and `327` lines works smoothly in Vue Flow at `:min-zoom="0.05"` because `nodesDraggable`, `nodesConnectable`, and `elementsSelectable` are `false`, while the default `25`-route view (`~18`–`31` boxes) keeps initial open snappy on phones.
