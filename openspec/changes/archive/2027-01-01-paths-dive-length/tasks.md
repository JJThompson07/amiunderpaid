<!-- cspell:ignore dived unbuilt amiunderpaid unlinkable -->

# Tasks: Path Plan Length Pricing & Extensions (`paths-dive-length`)

## 1. Pre-Flight Read-Only Production Audit (`CODE_STANDARDS.md` §10)

- [x] 1.1 **Read-only production count (no writes, no migration):**
  - Run a read-only check against production Firestore (e.g. a small read-only script or `firebase-admin` inspection) counting:
    - existing `dives` documents (`collectionGroup('dives')`) and whether any lack `plannedMoves` or `rewritesUsed`;
    - existing `path_dive_jobs` documents (`collectionGroup('path_dive_jobs')`);
    - existing `ai_usage_summaries` documents with id starting `define_your_path_dive__`.
  - Record the exact counts in `openspec/changes/paths-dive-length/design.md` §1 before starting Task 2. Confirm zero writes were issued.

## 2. Shared Pricing, Usage, Dive & PDF Models (`shared/utils/`)

- [x] 2.1 Generalise `shared/utils/credits.ts` and `shared/utils/tests/credits.spec.ts` (`>= 80%` per-file coverage):
  - Add `LengthCreditCosts` (`{ base, baseMoves, stepMoves, step }`) to `CreditCosts` (reuse, no second price system) and set `define_your_path_dive.costs` in `TOOL_CREDIT_COSTS` to `{ base: 2, baseMoves: 3, stepMoves: 2, step: 1 }`.
  - Add `isLengthCreditCosts`, `lengthCostFor`, `lengthCostBounds`, `diveLengthOptions(totalMoves, costs?)`, `isOfferedDiveLength(totalMoves, moves)`, and `extendDiveCostFor(currentMoves, targetMoves, costs?)` (`Math.max(0, newCost - oldCost)`).
  - Generalise `creditCostFor(toolId, option?, costs?)` (`option?: AiDepth | number | null`), `toolCostAtDepth`, `fitsShape`, and `resolveToolCosts` to handle `LengthCreditCosts` cleanly.
  - Unit test every move count `1..15`, `diveLengthOptions` (`1–3`, `4`, `5`, `8`, `15` moves), `extendDiveCostFor` (positive gap, same-band `0`, price-lowered clamp at `0`), `isOfferedDiveLength` (`3`, `5`, `7`, `8` offered on an `8`-move route; `4` and `6` refused), `resolveToolCosts` with valid/invalid length shapes, and `creditCostFor` errors when length is missing/invalid.
- [x] 2.2 Generalise `shared/utils/aiUsage.ts` and `shared/utils/tests/aiUsage.spec.ts` (`>= 80%` per-file coverage):
  - Add `PATH_DIVE_LENGTH_BANDS` (`'1-3' | '4-5' | '6-7' | '8-9' | '10-11' | '12-13' | '14-15'`), `lengthBandFor(moves)`, `lengthBandMaxMoves(band)`, and optional `moves?: number | null` + `lengthBand?: PathDiveLengthBand | 'extend' | null` on `AiUsageRecord`.
  - Generalise `summaryDocId(toolId, slice, period)` to accept `AiDepth | PathDiveLengthBand | 'extend' | null` so depth tools file under `<depth>`, length tools file under `<band>` or `'extend'`, and flat/free tools file under `'flat'`.
  - Generalise `validateCreditPriceUpdate` (validating `{ base, step }` whole integers `1..1000` for length-priced tools, normalizing `baseMoves`/`stepMoves` from `TOOL_CREDIT_COSTS`), `CreditPriceChange` (optional `part?: 'base' | 'step' | null`), `AdminAiUsageRow` (adding `lengthBand` / `isExtend` / `editable: 'flat' | 'depth' | 'length_base' | 'length_step' | null`), and `buildAdminAiUsageRows` (expanding `define_your_path_dive` into 7 band rows, the `base` input on `1-3` and the `step` input on `4-5`, plus 1 `extend` row (`editable: null`), from `TOOL_CREDIT_COSTS`).
  - Unit test length-band mapping, summary doc IDs, validation of `{ base, step }` updates, and `buildAdminAiUsageRows` with custom saved/pending `base` and `step` prices.
- [x] 2.3 Generalise `shared/utils/pathDive.ts` and `shared/utils/tests/pathDive.spec.ts` (`>= 80%` per-file coverage):
  - Extend `PathDiveRequest` and `parsePathDiveRequest` with `plannedMoves` (`1..socs.length` and `isOfferedDiveLength(socs.length, plannedMoves)`, defaulting to `socs.length` when `!extend`) and `extend: boolean` (mutually exclusive with `rewrite`, requiring explicit `plannedMoves` when `extend: true`).
  - Extend `PathDiveJobView` (`plannedMoves`, `previousPlannedMoves`, `isExtend`, `movesToWrite`), `PathDiveVersionView` (`plannedMoves`, `extendedFrom`), `PathDiveDetailResponse` (`plannedMoves`, `rewritesUsed`), and `PathDiveSummary` (`plannedMoves`, `totalMoves`).
  - Update `focusMoveIndexFor(socs, currentSocCode, plannedCount?)` to return `{ index, reached, needsExtension }` when `currentSocCode` reaches or passes the last planned move on a part-planned path.
  - Unit test `parsePathDiveRequest` (`plannedMoves` bounds, `extend` + `rewrite` conflict, `extend` missing `plannedMoves`) and `focusMoveIndexFor` across full, part-planned (`needsExtension` at `plannedCount - 1`), and reached states.
- [x] 2.4 Generalise `shared/utils/skills.ts` (`CareerPathsResponse.dives` summary type with `plannedMoves` and `totalMoves`), `shared/utils/reports.ts` (`ReportPathPlan` with `plannedMoves` and `totalMoves`), `shared/utils/reportPdfLayout.ts` (`PdfPlanItem` `'unplanned'` variant, `PATH_PLAN_PDF`, `planItemHeight`, `pathReportPdfLayout` adding unplanned moves notice when `chosenPlan` is part-planned), and update `shared/utils/tests/{skills,pathReport,reportPdfLayout}.spec.ts` (`>= 80%` per-file coverage).

## 3. Server Pricing, Usage Tracking, Partial/Extend Dives & PDF (`server/`)

- [x] 3.1 Generalise `server/utils/consumer/creditPrices.ts` and `server/utils/consumer/tests/creditPrices.spec.ts` (`>= 80%` per-file coverage):
  - Update `changesBetween` to emit `part: 'base' | 'step'` changes for `LengthCreditCosts`, preserve existing `pending` / next-UK-midnight / Cancel / history behaviour, and verify `getToolCreditCost('define_your_path_dive', moves)` and `isPriceAboveExpected(cost, expectedCost)` for length-priced initial dives and extension gaps.
- [x] 3.2 Generalise `server/utils/aiUsage.ts`, `server/utils/aiUsageAdmin.ts`, and `server/utils/tests/{aiUsage,aiUsageAdmin,aiUsageEnforcement}.spec.ts` (`>= 80%` per-file coverage):
  - Pass optional `moves` and `lengthBand` from `callTrackedAi` to `recordToolUsageQuietly` (still unlinkable: no `uid`, `socCode`, route, or CV text; `month` only).
  - Update `getAdminAiUsage` to read `ai_usage_summaries` for all `PATH_DIVE_LENGTH_BANDS` plus `'extend'` dynamically from `TOOL_CREDIT_COSTS`.
  - Verify `aiUsageEnforcement.spec.ts` passes cleanly.
- [x] 3.3 Generalise `server/utils/cv/prompt.ts` and `server/utils/cv/tests/prompt.spec.ts` (`>= 80%` per-file coverage):
  - Support extension instructions (either via a parameter on `buildPathDivePrompt` or a shared helper) instructing Opus 5.5 to read `existingMoves` for continuity, return updated `totalTime` and `totalTimeNote` covering all planned moves so far, and output ONLY the new moves in `moves` (with at least 1 honest watch-out across the new moves).
- [x] 3.4 Generalise `server/utils/consumer/pathDiveStore.ts`, `server/utils/consumer/pathDive.ts`, `server/utils/consumer/paths.ts`, and `server/utils/consumer/tests/{pathDive,paths}.spec.ts` (`>= 80%` per-file coverage):
  - **Grandfathered plans:** Default missing `plannedMoves` to `dive.socs.length` / `path.steps.length` and missing `rewritesUsed` to `Math.max(0, dive.versionCount - 1)` everywhere read (`getPathDive`, `setPathDiveFavourite`, `startPathDive`, `divesOf`, `readFavouritePlan`).
  - **Initial dive (`plannedMoves`):** Resolve `cost = await getToolCreditCost('define_your_path_dive', request.plannedMoves)`, enforce `409` `'price-changed'`, send only `socs.slice(0, plannedMoves)` to `callTrackedAi` (`moves: plannedMoves`, `lengthBand: lengthBandFor(plannedMoves)`), validate `parsePathDivePlan(parsed, route.socs.slice(0, plannedMoves))`, charge `lockedPrice` only on ready, store `plannedMoves` and `rewritesUsed: 0`, and keep the full `N`-move route in `keptPaths` with `plannedMoves` and `totalMoves`.
  - **Rewrite:** Check `rewritesUsed < PAID_REPORT_MAX_REGENERATIONS` (`2`), rewrite `currentPlanned` moves at `0` credits (`moves: currentPlanned`, `lengthBand: lengthBandFor(currentPlanned)`), increment `rewritesUsed` and `versionCount`.
  - **Extend (`extend: true`):** Validate `targetMoves > currentPlanned && targetMoves <= dive.socs.length` and `isOfferedDiveLength(dive.socs.length, targetMoves)` (`400` otherwise, tested with a `4`-move start and a `4 → 5` extension) and route match (`400`), compute gap `cost = extendDiveCostFor(currentPlanned, targetMoves, prices)` (`>= 0`), enforce `isPriceAboveExpected(cost, expectedCost)` (`409` `'price-changed'`), check balance (`402` if `cost > 0`), send `existingMoves` (from `favouriteVersion`) + new moves `currentPlanned + 1 .. targetMoves` to `callTrackedAi` (`moves: targetMoves - currentPlanned`, `lengthBand: 'extend'`), validate `parsePathDivePlan(parsed, route.socs.slice(currentPlanned, targetMoves))`, stitch `[...earlierMoves, ...newMoves]` into new version (`versionCount + 1`), set `favouriteVersion` to it, update `plannedMoves`, `paidCredits`, and `keptPaths` without changing `rewritesUsed`, and charge `cost` in the commit transaction only on ready (`0` charge on any failure/timeout).
  - **Favourite version:** In `setPathDiveFavourite`, refuse setting `favouriteVersion` to a version whose `plannedMoves !== dive.plannedMoves` (`400`).
  - **Paths & report reads (`paths.ts`):** Update `divesOf` to include `plannedMoves` and `totalMoves`; ensure `readFavouritePlan` attaches `plannedMoves` and `totalMoves` to `ReportPathPlan`; ensure `getPublicPathData` remains completely free of dive/length fields.
  - **Unit tests:** Cover initial partial dives (3 of 8), `409 price-changed` on start and extend, extend writing only new moves + combining versions + preserving `rewritesUsed` + setting favourite, `0`-credit rewrite after extend covering full new length, refusing shorter version as favourite (`400`), grandfathered pre-change dive doc without `plannedMoves`/`rewritesUsed`, and zero charge on extension AI failure/timeout.
- [x] 3.5 Generalise `server/utils/reports/pdf.ts` (`drawPathPlan`, `planLines`, `planLinesHeight`) and `server/utils/reports/tests/{pdf,store}.spec.ts` (`>= 80%` per-file coverage):
  - Render the `PdfPlanItem` `'unplanned'` notice cleanly in `drawPathPlan` when `chosenPlan` is part-planned; verify `resolvePublicReport` exposes zero plan or `plannedMoves` fields.

## 4. Admin UI, Consumer UI, Toast & i18n (`app/`, `i18n/`)

- [x] 4.1 Generalise `app/pages/admin/ai-requests.vue`:
  - Render the `7` length-band rows and the `extend` row for `define_your_path_dive`, with inline integer `>= 1` editors for `base` on the `1–3` row and `step` (`+2 moves`) on the `4–5` row only, computed `currentCost` and `pending` Midnight notices per band, Cancel support, and history formatting for `'base'` and `'step'` changes.
- [x] 4.2 Generalise `app/components/Account/Credits/WhatCreditsAreForCard.vue` (and add/update component tests):
  - Display the live length-based range (e.g. `2–8 credits`) for `define_your_path_dive` across all depth tabs using `toolCosts`.
- [x] 4.3 Generalise `app/helpers/pathsView.ts`, `app/composables/usePathDive.ts`, `app/composables/useCareerPaths.ts`, and `app/helpers/tests/pathsView.spec.ts` + `app/composables/tests/{usePathDive,useCareerPaths}.spec.ts` (`>= 80%` per-file coverage):
  - Update `StartDiveInput` (`plannedMoves`, `extend`), `usePathDive.startDive` (sending `plannedMoves`, `extend`, and the matching `expectedCost` for initial or extension price), `secondsLeft` (using `job.movesToWrite`), and `markDived` (storing `plannedMoves` and `totalMoves`).
  - Update `diveButtonState` / `PathDiveSummary` handling for part-planned paths.
- [x] 4.4 Generalise `app/components/Account/Paths/DiveButton.vue` and `app/components/Account/Paths/tests/DiveButton.spec.ts`:
  - For paths of `4+` moves (both tree routes and Keep going chains), display price-step length choices (`First 3 moves · 2 credits`, ..., `All N moves · X credits`), defaulting to `3` moves, updating the `"How do I get here?"` button's cost badge, and passing `plannedMoves` to `startDive`.
  - For already-dived part-planned paths, show `"See your plan"` alongside `"Planned: first {planned} of {total} moves"`.
  - Verify `Toast/PathDive.vue` + `app/components/Toast/tests/PathDive.spec.ts` work for partial dives and extensions (`movesToWrite` ETA, `isExtend` copy).
- [x] 4.5 Generalise `app/components/Account/Paths/DivePlanView.vue` and `app/pages/account/paths/plan/[id].vue` (and add/update component tests):
  - Display `"Covers moves 1 to {planned} of {total}"` and part-planned `totalTime` copy when `plannedMoves < steps.length`.
  - Handle `focus.needsExtension` when user reaches the end of planned moves (`account.socCode` matches Move K while `K < N`), prompting to extend.
  - Render unplanned moves (`index >= plan.moves.length`) in a `"Not planned yet"` section.
  - Render `"Extend your plan"` with price-step target choices and gap prices (`extendDiveCostFor`), handling `409 price-changed` (reload credits + show updated gap price) and `402` (`Top up`), disabled while `busy`/`extending`/`rewriting`.
  - Label older shorter versions in the version switcher (`"Version {n} · {moves} moves"`) and hide/disable `"Make this your favourite"` for versions shorter than `dive.plannedMoves`.
- [x] 4.6 Generalise `app/components/Account/Reports/{PathPlanSummary,PathPdfPages}.vue` and `app/components/Account/Reports/tests/ReportsComponents.spec.ts`:
  - Show planned coverage and remaining unplanned moves + `"Extend your plan"` link on `PathPlanSummary.vue` (and unplanned notice on `PathPdfPages.vue` matching `pdf.ts`).
  - Confirm `app/helpers/tests/shareImage.spec.ts` asserts `buildPathShareImageModel` ignores `chosenPlan` / `keptPlans` / `plannedMoves`.
- [x] 4.7 Update `i18n/locales/en-GB/{account,privacy-policy}.json` and `i18n/locales/en-US/{account,privacy-policy}.json` in lockstep (`[JOSH_WORDING: ...]`, `t(key, named, count)` plurals, `{'@'}`):
  - Add/update all `account.credits.tools` footer/range strings, `account.paths.dive` length choices, part-planned notices, extend controls, and `privacy-policy.consumers.body.{12,13}` (noting part-planned paths, extensions, versions beyond 3 when extended, and move counts on anonymous usage records).
  - Verify multi-tenant UK (`uk` / `GBP` / `en-GB`) and US (`usa` / `USD` / `en-US`) rendering without changing `usAccountsEnabled` (`false` in production).

## 5. Mocked E2E, Live Billed Smoke & Final Verification

- [x] 5.1 Update `e2e/support/{pathDiveMock,consumerCv}.ts`, `e2e/credits.spec.ts`, and `e2e/paths-dive.spec.ts` (mocked endpoints only, desktop `1280×900` & phone `390×844` in `chromium` & `firefox`):
  - Update existing dive and `/account/credits` price assertions from `1 credit` to the length-priced values (`2–8 credits` on `/account/credits`, `2 credits` for 1–3 moves, `3` for 4–5, `4` for 6–7, `5` for 8–9, etc.).
  - Cover choosing a partial length (e.g. first `3` of `4+` moves, including Keep going) with each choice's price shown before starting.
  - Cover raised price `409` (`price-changed`) on initial dive AND on extension.
  - Cover extending a part-planned path: paying the gap price, toast progress, new version becoming favourite, remaining free rewrites preserved (`rewritesLeft` unchanged), unplanned moves filled in, and then rewriting the extended plan for `0` credits.
  - Cover part-planned path display in `/account/reports/path_{socCode}` and PDF preview, while `/r/[id]` and share modal show zero plan or length info.
- [x] 5.2 **WAIT FOR JOSH'S APPROVAL BEFORE RUNNING:** With Josh's explicit go-ahead, run one billed live Opus 5.5 call per length band (`1–3`, `4–5`, `6–7`, `8–9`, `10–11`, `12–13`, `14–15`) plus one extension (`3 → 8` moves) using `scripts/model-harness/` or a one-off local check, recording output tokens, duration, and USD cost in `design.md` (never in automated tests).
- [x] 5.2b **Pricing check with Josh before the PR:** straight after 5.2, show Josh a table per length band and for the extension: AI cost per plan in USD and pence, the worst case with both free rewrites (superseded by 5.2c: there are none), what 1 credit brings in from each pack (`10p` for £10/100, `16.7p` for £5/30), and the margin at that band's price. Suggest any price change from those numbers. Josh decides; a change he makes goes into `TOOL_CREDIT_COSTS` or onto `/admin/ai-requests` before the PR is opened.
- [x] 5.2c **Josh's revision (1 Jan 2027, design §7):** price plans `2` credits up to `5` moves and `1` more for every `5` (`{ base: 2, baseMoves: 5, stepMoves: 5, step: 1 }`, bands `1-5`, `6-10`, `11-15`), and drop the free rewrites: a rewrite costs the full price of the moves the plan covers (`409 price-changed`, `402`, charged on ready, no limit). Update the proposal, the delta specs (REMOVED and ADDED where a scenario about free rewrites goes), `design.md` §7, the server, the plan page (`"Write it again · {count} credits"` with its own Top up), the i18n and privacy wording in both locales, the unit tests and the e2e (a 6-move Keep going chain in the mock).
- [x] 5.3 Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage >= 80%` per file, `pnpm test:e2e`, `pnpm test:rules`) and confirm 100% pass.
- [x] 5.4 Run `agy-pr-review -p -b main`, fix every real finding as its own commit, re-run `pnpm test:verify`, and confirm `[APPROVE AND MERGE]`.
- [x] 5.5 Archive `paths-dive-length` (`pnpm dlx @fission-ai/openspec archive paths-dive-length --yes`), diff `openspec/specs/` word-for-word against `main` (`git diff main --word-diff=plain -- openspec/specs`) to confirm zero unintended rule deletions, re-run `pnpm test:verify`, commit, and open the PR.
