<!-- cspell:ignore esco govuk licxocc occcode onet -->

# Tasks: Define Your Path — 1-Credit Unlock, Whole Tree, Filters & Chosen Path (Phase 6d-2a)

## 1. Flat Credit Pricing & Shared Filter Logic (`shared/utils/`)

- [x] 1.1 Generalise `shared/utils/credits.ts` (`CreditTool`, `CREDIT_TOOL_IDS`, `TOOL_CREDIT_COSTS`, `creditCostFor`):
  - Add `'define_your_path_dive'` to `CREDIT_TOOL_IDS`; change `CreditTool.costs` to `number | Record<AiDepth, number>`.
  - Update `TOOL_CREDIT_COSTS`: `'define_your_path'` becomes `{ id: 'define_your_path', costs: 1, comingSoon: false }` and `'define_your_path_dive'` becomes `{ id: 'define_your_path_dive', costs: 1, comingSoon: true }`; keep all depth-priced tools untouched.
  - Update `creditCostFor(toolId: CreditToolId, depth?: AiDepth | null): number` so flat tools ignore `depth` and depth-priced tools require valid `isAiDepth(depth)`.
  - Update `shared/utils/tests/credits.spec.ts` (`>= 80%` per-file coverage) covering flat `creditCostFor`, depth-tool validation errors, `TOOL_CREDIT_COSTS`, and `regenerationCostFor`.
- [x] 1.2 Extend `shared/utils/skills.ts` and `shared/utils/consumerAccount.ts`:
  - Add `HardRequirementKind`, `TreeRequirementReason` (`{ k, n, c?, u? }`), `TreeJobMeta.q?: TreeRequirementReason[]`, `SocSkillsDoc.requirementDetails?: TreeRequirementReason[]`, `CareerPathStepView.hardRequirements?: TreeRequirementReason[]`, `TreeJobView`, `UnlockedCareerPathTree`, and `SavedChosenPath`.
  - Extend `buildCareerPaths` to copy `node.requirementDetails` onto `tree.j[soc].q` only when `node.hasHardRequirement === true` and `node.requirementDetails?.length` (zero growth on unflagged jobs).
  - Generalise `CareerPathsResponse`'s `'ready'` variant with `unlocked: boolean`, `tree?: UnlockedCareerPathTree`, and `chosenPath?: CareerPathView | null` (present only when `unlocked === true`).
  - Add pure tree-filter functions in `shared/utils/skills.ts`: `PathTreeFilters`, `DEFAULT_PATH_FILTERS`, `evaluateTreeRoute`, `routePassesFilters`, `filterCareerPathTree`, `filterPreviewCounts`, and `chosenPathHiddenReasons` using only `tree.j` (`p`, `m`, `h`) and `tree.r[].o` (`CLOSE_OVERLAP = 0.3`).
  - Add optional `chosenPath?: CareerPathView | null` to `ConsumerAccountProfile` in `shared/utils/consumerAccount.ts`.
  - Extend `shared/utils/tests/skills.spec.ts` (`>= 80%` per-file coverage) covering `requirementDetails` propagation onto `tree.j[soc].q`, all 5 filters, preview counts, and hidden chosen-path reason extraction, on small hand-built trees (the dataset's filter counts are checked in the import's output, 5.2 and 6.2, not in unit tests).

## 2. Hard-Requirement Reason Data, Title-Matched Examples & US Exclusions (`scripts/`)

- [x] 2.1 Update `scripts/career-map/hardRequirements.ts`:
  - Add `'13-2072'`, `'31-1131'`, and `'13-2052'` with clear reasons to `US_STATE_LICENCE_EXCLUSIONS`.
  - Add `pickExampleLicence(groupTitle, counts)` reusing `roleTitleWords` (`../../shared/utils/skills`) so title-word-matching candidates win (preferring multi-state `>= 2` and mixed-case when available in US) ahead of frequency/order; apply the same title-match ordering to each UK SOC's matched RPR entries in `ukHardRequirements`.
  - Return structured `details: Map<string, TreeRequirementReason[]>` alongside `sources` on both `UsRequirementReport` and `UkRequirementReport`, tracking `changedExamples` for the dry run.
  - Extend `scripts/career-map/tests/hardRequirements.spec.ts` covering the 3 US exclusions, `pickExampleLicence` (UK pilots/security guards, US physician assistants/hairdressers/truck drivers), and structured `TreeRequirementReason[]` across all 6 kinds.
- [x] 2.2 Update `scripts/import-esco-skills.ts`:
  - Replace duplicated `routeFacts` with `evaluateTreeRoute` from `../shared/utils/skills`.
  - Wire `requirements.details` into `withScoringView`, `buildImportPayload`, and `buildUsImportPayload`, printing the `q` tree-size growth, US exclusion effect, and **every changed example licence** in `ukRequirementLines` / `usRequirementLines`.
  - Update `scripts/tests/import-esco-skills.spec.ts` keeping `"runs under plain tsx"` relative-import verification passing.

## 3. Server Endpoints, Pay Caching & Firestore Security (`server/`, `tests/firestore.spec.ts`)

- [x] 3.1 Update `server/utils/engine/baselines.ts` and `server/utils/engine/tests/baselines.spec.ts` (`>= 80%` per-file coverage):
  - Raise `BASELINE_CACHE_MAX_ENTRIES` from `2000` to `10000` (UK job keys `4,944` + UK parent keys about `1,248` + US room) and cache each 3-digit parent's regional and national query under its own key, so siblings share one parent read (zero new composite indexes). Test that siblings read their parent once and that a parent failure isn't cached.
- [x] 3.2 Generalise `server/utils/consumer/credits.ts` (`CreditSpend.depth: AiDepth | null`) and `server/utils/consumer/account.ts` (`CONSUMER_IP_LIMITS.pathsUnlock`, `CONSUMER_IP_LIMITS.pathsChosen`, `CONSUMER_USER_LIMITS.pathsUnlock`, `toProfile` default `chosenPath: null`); update `server/utils/consumer/tests/{credits,account}.spec.ts` (`>= 80%`).
- [x] 3.3 Generalise `server/utils/consumer/paths.ts` and `server/utils/consumer/tests/paths.spec.ts` (`>= 80%` per-file coverage):
  - Implement `PATH_UNLOCKS_COLLECTION = 'path_unlocks'` under `consumer_accounts/{uid}`.
  - Extend `getConsumerPaths(uid, account)`: enforce `tree` + `chosenPath` omission when locked, treat the job as unlocked **without writing** when a `kind: 'paid'` unlock's `treeSocs` contains `account.socCode` (a free unlock never passes one on; test a job reached only through a free tree stays locked), and price only the strongest `25` default-filter routes + the chosen path with `typicalPaysFor` (test that a `77`-job tree prices only those jobs).
  - Implement `getConsumerPathPays(uid, account, socs)` for `GET /api/account/paths/pay` (`403` locked, `400` for a SOC outside the caller's tree).
  - Implement `unlockConsumerPaths(uid, { email, emailVerified })`: single Firestore transaction checking `unlockSnap.exists` (no double-charge on double-click/two tabs/retry), then `free_from_tree` from a paid unlock only, else charging `1` credit via reused `writeCreditSpend` (`402` `'insufficient-credits'` on short balance).
  - Implement `saveConsumerChosenPath(uid, input)` (validate `socs` against `own.paths.tree.r` or `{ clear: true }`; in one transaction create the `free_from_tree` doc first when the job is free from a paid tree and has none yet; save onto `path_unlocks/{socCode}.chosenPath`, keeping per-tree chosen paths across group switches) and `getDashboardChosenPath(uid, account)`.
- [x] 3.4 Wire handlers (`>= 80%` per-file coverage):
  - Update `server/api/account/paths.get.ts`, `server/api/account/index.get.ts`, `server/api/account/index.patch.ts`, and `server/api/account/tests/{paths,account}.spec.ts`.
  - Create `server/api/account/paths/unlock.post.ts`, `server/api/account/paths/chosen.post.ts` and `server/api/account/paths/pay.get.ts` (new route handler files — required by Nitro file-based routing, cannot live inside `paths.get.ts`) with full switch, rate-limit, verified-email/auth checks and unit tests in `server/api/account/tests/paths.spec.ts`.
- [x] 3.5 Add `path_unlocks` seed + deny-all assertions for `consumer_accounts/{uid}/path_unlocks/{socCode}` (owner, another user, admin, signed-out) in `tests/firestore.spec.ts`.

## 4. Client State, Credits Views, Generalised Web/List, Filters & Dashboard (`app/`, `i18n/`)

- [x] 4.1 Extend `app/helpers/pathsView.ts` and `app/helpers/tests/pathsView.spec.ts` (`>= 80%` per-file coverage):
  - Add `selectWebRoutes` (top `25` + always-drawn `chosenPath` + `showAll`), `formatHardRequirementReason(reason, t)` using i18n keys (`CODE_STANDARDS.md` §6), and chosen/filter formatting helpers.
- [x] 4.2 Generalise `app/composables/useCareerPaths.ts` and `app/composables/tests/useCareerPaths.spec.ts` (`>= 80%` per-file coverage):
  - Add `unlockPaths()`, `saveChosenPath(socs)`, `clearChosenPath()`, and a `pays` map that fetches only the SOCs it lacks via `GET /api/account/paths/pay` when filters, Show all or Show 20 more reveal new jobs syncing `useConsumerCredits().setBalance()` and `useConsumerAccount().profile`, plus `localStorage`-backed `filters` (`PATH_FILTERS_STORAGE_KEY`) read cleanly in the browser `synced` guard (`CODE_STANDARDS.md` §2 — outside `useState` init).
- [x] 4.3 Update credits and admin displays:
  - `app/components/Account/Credits/WhatCreditsAreForCard.vue` (`1 credit` for `define_your_path` live and `define_your_path_dive` `"Coming soon"` across depth tabs).
  - `app/components/Account/Credits/HistoryCard.vue` (render flat tool spends without a trailing depth label).
  - `app/pages/admin/consumer-credits.vue` (clear label for `define_your_path` spends).
- [x] 4.4 Update `/account/paths` and create `PathFilters.vue`:
  - `app/components/Account/Paths/LockedPanel.vue`: replace coming-soon badge with 1-credit Unlock CTA, live balance, email-verification warning, and `"Top up"` link carrying `returnTo: '/account/paths'`.
  - Create `app/components/Account/Paths/PathFilters.vue` (new component — justified to keep 422-line `app/pages/account/paths.vue` focused and handle responsive desktop bar vs board 4 phone filters drawer): 5 filters with `"would leave N"` previews, active chips, and empty-state undo/clear.
  - Generalise `app/components/Account/Paths/PathWeb.vue` (`:min-zoom="0.05"`, `"Showing the 25 strongest of N"` + `Show all` / `Top 25`, always-drawn `chosenPath`, licence badge on flagged boxes, unlocked chooser calling `saveChosenPath`).
  - Generalise `app/components/Account/Paths/PathList.vue` (`LIST_PAGE_SIZE = 20` + `"Show 20 more"`, `"Choose this path"` button on unlocked rows, structured `formatHardRequirementReason` line + official source link on flagged steps).
  - Generalise `app/components/Account/Paths/ChosenPathPanel.vue` (saved status, replace/clear actions, pinned hidden-by-filter banner with blocking reason + `"Turn off {filter}"` buttons).
  - Wire everything in `app/pages/account/paths.vue` including `?toppedUp=` success banner.
- [x] 4.5 Generalise `app/components/Account/Dashboard/NextMove.vue` and `app/pages/account/index.vue` (`Your next move` card shows `profile.chosenPath` when present on the active unlocked tree, board 1).
- [x] 4.6 Update `i18n/locales/en-GB/{account,privacy-policy}.json` and `i18n/locales/en-US/{account,privacy-policy}.json` in lockstep (`[JOSH_WORDING: ...]`, `'@'` written as `{'@'}`, US `"license"` vs UK `"licence"`).

## 5. E2E & Local Verification (Pre-Merge)

- [x] 5.1 Extend `e2e/support/consumerCv.ts`, `e2e/define-your-path.spec.ts`, `e2e/credits.spec.ts`, and `e2e/spend-credits.spec.ts` (mocked endpoints only; Cookie banner answered `"Decline"` and awaited before bottom clicks; desktop & `390×844` phone in `chromium` & `firefox`):
  - Before unlock CTA + balance, insufficient-credits top-up round trip from `/account/paths` to `/account/credits` and back with `?toppedUp=`, 1-credit unlock (no double charge on double-click), free-from-tree & same-group re-checks.
  - All 5 filters + previews + empty-state Undo, remembered filters across reload + client-side navigation (`navigateClientSide`, verifying `CODE_STANDARDS.md` §2), pinned hidden chosen path + turn-off button.
  - Web top-25 + Show all + Back to 25 + zoom/pan + always-drawn chosen path; List 20-item `"Show 20 more"`; hard-requirement reason line & link; saving/replacing chosen path on web/list and seeing it on `/account` dashboard (`NextMove`).
  - Updated `credits` page `What credits are for` assertions (7 tool rows, `1 credit` flat for both `define_your_path` tools).
- [x] 5.2 Re-import locally into the emulators (`pnpm import:esco:emulator --execute` and `pnpm import:esco:usa:emulator --execute`) check its printed filter counts match 6d-1's (UK `60 / 93 / 129 / 153`, `93`, `123`, `13`, `117`; US `61 / 98 / 140 / 187`, `154`, `244`, `51`, `157`, with US No hard requirements rising to `157` after the 3 exclusions), and run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage >= 80%`, `pnpm test:e2e`, `pnpm test:rules`).
- [x] 5.3 Run `agy-pr-review -p -b main`, fix every real finding as its own commit, re-run `pnpm test:verify`, and confirm `[APPROVE AND MERGE]`. (Do NOT archive yet: rollout tasks in Section 6 run post-merge per `AGENTS.md` Phase 3 step 5.)

## 6. Post-Merge Production Rollout & Follow-Up Archive (`CODE_STANDARDS.md` §10)

- [ ] 6.1 **Wait for Josh to merge the 6d-2a PR to `main`** (code only; production data stays untouched until Josh's sign-off).
- [ ] 6.2 **Pre-flight read-only dry run against production:** Run `pnpm import:esco:production` and `pnpm import:esco:usa:production` (without `--execute`), printing `tree` byte growth from `q`, `batchDocs` counts (`<= 4 MiB` JSON per batch), **every changed example licence** (UK and US), the effect of the 3 US exclusions (`13-2072`, `31-1131`, `13-2052`, `13-2070`), any changed free `5`, and the five filters' counts against 6d-1's (5.2).
- [ ] 6.3 **Josh's go-ahead:** Present the Section 6.2 dry-run output to Josh and obtain explicit approval before writing production.
- [ ] 6.4 **Production re-import:** Run `pnpm import:esco:production --execute` and `pnpm import:esco:usa:production --execute` (`batchDocs` at `4 MiB` JSON per batch).
- [ ] 6.5 **Refresh emulator seed:** Run `pnpm seed:pull` to update `.emulator-seed/` with `requirementDetails` and `tree.j[soc].q`, and verify `pnpm seed:emulator`.
- [ ] 6.6 **Follow-up archive PR:** Archive `paths-unlock` (`pnpm dlx @fission-ai/openspec archive paths-unlock --yes`), sync `openspec/specs/`, run `pnpm test:verify` and `agy-pr-review -p -b main`, and open the archive PR (`AGENTS.md` Phase 3 step 5).
