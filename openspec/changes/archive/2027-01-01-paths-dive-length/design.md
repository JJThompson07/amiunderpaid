<!-- cspell:ignore dived unbuilt amiunderpaid unlinkable -->

# Design: Path Plan Length Pricing & Extensions (`paths-dive-length`)

> **Revised after the live run (§7, Josh, 1 Jan 2027):** plans are priced `2` credits up to `5` moves, then `1` more for every `5` (`{ base: 2, baseMoves: 5, stepMoves: 5, step: 1 }`, bands `1-5`, `6-10`, `11-15`), and there are no free rewrites: each rewrite costs the full price of the moves the plan covers. §7 supersedes the earlier bands (`1-3` … `14-15`) and the `rewritesUsed` rules in §1, §2 and §4.

## 1. Pre-Flight: Read-Only Production Count (`CODE_STANDARDS.md` §10)

### Why

Before implementing changes that read existing `dives`, `path_dive_jobs`, `keptPaths`, and `ai_usage_summaries` documents written on production since PR #261, Task 1.1 runs a **read-only** count against production Firestore (zero writes) to confirm the exact document counts and shapes in live data and record the output here.

### Expected Legacy Shapes (Zero Migration)

- Pre-change `StoredPathDiveDoc` documents lack `plannedMoves` and `rewritesUsed`:
  - `plannedMovesOf(dive)` defaults to `dive.socs.length` (fully planned).
  - `rewritesUsedOf(dive)` defaults to `Math.max(0, dive.versionCount - 1)`.
- Pre-change `StoredPathDiveVersion` documents lack `plannedMoves`:
  - `versionPlannedMoves(version)` defaults to `version.plan.moves.length`.
- Pre-change `StoredKeptPath` entries lack `plannedMoves` and `totalMoves`:
  - When `dived` is `true` and `plannedMoves` is absent, treat as `plannedMoves = path.steps.length`, `totalMoves = path.steps.length`.
- Pre-change `ai_usage_summaries` docs filed under `define_your_path_dive__flat__<period>` stay untouched in Firestore; new length-priced dives record under `define_your_path_dive__<band>__<period>` (`1-3`..`14-15`) and `define_your_path_dive__extend__<period>`. No row reads them: production has none (Task 1.1), so the admin page has no row for them (Josh, 1 Jan 2027).

**Pre-flight result (Task 1.1, 1 Jan 2027, project `amiunderpaid-5a509`, reads only, no writes):**

| Read                                                        | Count                                              |
| ----------------------------------------------------------- | -------------------------------------------------- |
| `collectionGroup('dives')`                                  | `0` (so `0` lacking `plannedMoves`/`rewritesUsed`) |
| `collectionGroup('path_dive_jobs')`                         | `0`                                                |
| `ai_usage_summaries` ids starting `define_your_path_dive__` | `0`                                                |

No plan has been made on production: consumer accounts are still switched off there, so no one could reach the dive since #261. The defaults for docs without the new fields stay as a guard (emulator data and any dive made between this merge and the switch flip), but no production doc needs them today.

## 2. Generalised Length-Priced `CreditCosts` & Admin Editing

### Price Shape (`shared/utils/credits.ts`)

Extend `CreditCosts` cleanly without a parallel pricing system:

```ts
export type LengthCreditCosts = {
  base: number;
  /** Moves covered by `base` (`3` for path plans). */
  baseMoves: number;
  /** Moves per additional step (`2` for path plans). */
  stepMoves: number;
  /** Credits added for each step beyond `baseMoves`. */
  step: number;
};

export type CreditCosts = number | Record<AiDepth, number> | LengthCreditCosts;
```

In `TOOL_CREDIT_COSTS`:

```ts
{
  id: 'define_your_path_dive',
  usesAi: true,
  label: 'Define Your Path: path plan',
  costs: { base: 2, baseMoves: 3, stepMoves: 2, step: 1 },
  comingSoon: false
}
```

Pure helpers in `shared/utils/credits.ts`:

- `isLengthCreditCosts(value)`: type guard checking `base` and `step` are positive integers, `baseMoves` and `stepMoves` are positive integers.
- `lengthCostFor(price: LengthCreditCosts, moves: number): number`:
  - Throws if `!Number.isInteger(moves) || moves < 1`.
  - If `moves <= price.baseMoves`, returns `price.base`.
  - Otherwise `price.base + Math.ceil((moves - price.baseMoves) / price.stepMoves) * price.step`.
  - Produces exact table: `1–3 -> 2`, `4–5 -> 3`, `6–7 -> 4`, `8–9 -> 5`, `10–11 -> 6`, `12–13 -> 7`, `14–15 -> 8`.
- `creditCostFor(toolId, option?: AiDepth | number | null, costs: ToolCreditCostMap = DEFAULT_TOOL_COSTS): number`:
  - `number` → returns flat cost.
  - `Record<AiDepth, number>` → requires `isAiDepth(option)`, else throws `'This tool is priced by depth.'`.
  - `LengthCreditCosts` → requires `typeof option === 'number' && Number.isInteger(option) && option >= 1`, else throws `'This tool is priced by length.'`.
- `extendDiveCostFor(currentMoves: number, targetMoves: number, costs: ToolCreditCostMap = DEFAULT_TOOL_COSTS): number`:
  - `Math.max(0, creditCostFor('define_your_path_dive', targetMoves, costs) - creditCostFor('define_your_path_dive', currentMoves, costs))`.
- `diveLengthOptions(totalMoves: number, costs: ToolCreditCostMap = DEFAULT_TOOL_COSTS): { moves: number; credits: number }[]`:
  - Returns one option per price tier up to `totalMoves` (Josh's decision: no duplicate-price stops, so every extension is a paid step up):
    - If `totalMoves <= price.baseMoves`: `[{ moves: totalMoves, credits: price.base }]`.
    - Otherwise, stops at `price.baseMoves`, `price.baseMoves + price.stepMoves`, ... while `< totalMoves`, then `{ moves: totalMoves, credits: lengthCostFor(price, totalMoves) }`.
    - Example for `totalMoves = 8`: `[{ moves: 3, credits: 2 }, { moves: 5, credits: 3 }, { moves: 7, credits: 4 }, { moves: 8, credits: 5 }]`.
- `isOfferedDiveLength(totalMoves: number, moves: number): boolean`: `true` only when `moves` is one of `diveLengthOptions(totalMoves)`'s stops. It depends only on `baseMoves`/`stepMoves`, which admins can't change (`fitsShape` keeps the defaults), so it reads `TOOL_CREDIT_COSTS`. The server accepts only these lengths for a first dive and an extension (Josh, 1 Jan 2027): otherwise a forged request could buy `4` moves of an `8`-move route (`3` credits) and extend to `5` for `0`, an AI call nobody pays for.
- `lengthCostBounds(price: LengthCreditCosts, maxMoves: number): { min: number; max: number }` for `WhatCreditsAreForCard.vue` (`min = price.base`, `max = lengthCostFor(price, maxMoves)`, rendering `"2–8 credits"` dynamically from `toolCosts`).
- `fitsShape(value, fallback)` in `resolveToolCosts`: accepts saved `LengthCreditCosts` when `base` and `step` are whole integers `>= 1` and `baseMoves === fallback.baseMoves && stepMoves === fallback.stepMoves`, keeping defaults otherwise.

### Saved Prices, Midnight Scheduling, History & Admin Table (`shared/utils/aiUsage.ts`, `server/utils/consumer/creditPrices.ts`, `app/pages/admin/ai-requests.vue`)

- **Length bands (`PATH_DIVE_LENGTH_BANDS`):**
  `['1-3', '4-5', '6-7', '8-9', '10-11', '12-13', '14-15'] as const` derived from `baseMoves = 3`, `stepMoves = 2`, `PATH_DIVE_MAX_STEPS = 15`.
  Each band maps to a representative move count (`bandMaxMoves`, e.g. `3, 5, 7, 9, 11, 13, 15`) and a summary slice key (`'1-3'` .. `'14-15'`), plus `'extend'` for extension AI calls.
- **`summaryDocId(toolId, slice, period)`:**
  - Depth tool: `${toolId}__${depth}__${period}` (unchanged).
  - Length tool: `${toolId}__${lengthBand ?? '1-3'}__${period}` (including `'extend'` → `define_your_path_dive__extend__${period}`).
  - Flat/free tool: `${toolId}__flat__${period}` (unchanged).
- **`validateCreditPriceUpdate` & `changesBetween`:**
  - For a `LengthCreditCosts` tool (`define_your_path_dive`), accepts `{ base, step }` (or full `{ base, baseMoves, stepMoves, step }` matching the tool's `baseMoves`/`stepMoves`) where `base` and `step` are whole integers `1..1000`, normalizing to `{ base, baseMoves: tool.costs.baseMoves, stepMoves: tool.costs.stepMoves, step }`.
  - `changesBetween` emits up to 2 `CreditPriceChange` items with `depth: null, part: 'base' | 'step'` when `base` or `step` differs (keeping `depth` for depth-priced tools and existing history docs).
  - Next-UK-midnight `pending` and `Cancel` work identically via the existing `StoredToolCreditPrice.pending` object!
- **Admin rows (`AdminAiUsageRow` & `/admin/ai-requests`):**
  - `buildAdminAiUsageRows` expands a length-priced tool into its `7` band rows (`lengthBand: '1-3' .. '14-15'`, each with `currentCost = lengthCostFor(costs, bandMaxMoves)` and `pending` derived from `pending.costs`), plus `1` `'extend'` row, figures only (`editable: null`) (Josh, 1 Jan 2027):
    - `1-3` row carries the editable `base` input (`Base · 1–3 moves`).
    - `4-5` row carries the editable `step` input (`Step · +2 moves`), while `4-5`..`14-15` each display their computed `currentCost` (`now 3`, `now 4`, ..., `now 8`), pending midnight change (`4 from ...`), and UK/US margins at that band's price!
    - The `'extend'` row displays extension call counts, average/median/p90 AI cost, credits earned, and average earned income vs AI cost (omitting fixed single-price theoretical margin since extensions vary in step count).
    - Cancel button on any band row cancels the tool's pending `define_your_path_dive` price update, matching depth-priced tools.

## 3. Anonymous Per-Length AI Usage Records (`shared/utils/aiUsage.ts`, `server/utils/aiUsage.ts`)

- Extend `AiUsageRecord` with optional:
  - `moves?: number | null` (the number of moves the AI wrote in this call: `plannedMoves` for initial/rewrite, `targetMoves - currentPlannedMoves` for extend; `null` for non-dive tools).
  - `lengthBand?: PathDiveLengthBand | 'extend' | null` (band of `plannedMoves` for initial/rewrite, `'extend'` for extensions; `null` for non-dive tools).
- `callTrackedAi` accepts optional `moves?: number | null` and `lengthBand?: PathDiveLengthBand | 'extend' | null` and passes them to `recordToolUsageQuietly`, which writes them to `ai_usage_records` and routes `summaryDocId` to the band's summary doc (`define_your_path_dive__<band>__<period>` or `define_your_path_dive__extend__<period>`).
- Still 100% unlinkable: no `uid`, no `socCode`, no `diveId`, no route, no CV text, and `month` (`YYYY-MM` UTC) remains the finest timestamp.

## 4. Dive Request, Partial Planning & Extensions (`shared/utils/pathDive.ts`, `server/utils/`)

### Request Shape (`PathDiveRequest`)

```ts
export type PathDiveRequest = {
  socCode: string | null;
  socs: string[];
  segmentLengths: number[];
  /** How many moves from the start the plan covers (`1..socs.length`); defaults to `socs.length` when omitted. */
  plannedMoves: number;
  expectedCost: unknown;
  rewrite: boolean;
  extend: boolean;
};
```

Validation in `parsePathDiveRequest`:

- Reject `rewrite && extend` (`400`).
- If `plannedMoves !== undefined`: must be an integer `1 <= plannedMoves <= socs.length` and `isOfferedDiveLength(socs.length, plannedMoves)` (`400` otherwise). If `undefined`: defaults to `socs.length` (only when `!extend`; `extend: true` requires explicit `plannedMoves`).

### Firestore Docs (`server/utils/consumer/pathDiveStore.ts`)

- `PathDiveJobDoc` adds:
  - `plannedMoves: number` (total target planned moves after this job completes)
  - `previousPlannedMoves: number | null` (non-null when `isExtend === true`)
  - `isExtend: boolean`
- `StoredPathDiveDoc` adds:
  - `plannedMoves?: number` (missing on pre-change docs → `dive.socs.length`)
  - `rewritesUsed?: number` (missing on pre-change docs → `Math.max(0, dive.versionCount - 1)`)
- `StoredPathDiveVersion` adds:
  - `plannedMoves?: number` (missing → `version.plan.moves.length`)
  - `extendedFrom?: number | null` (non-null when created by an extension)
- `StoredKeptPath` adds:
  - `plannedMoves?: number`
  - `totalMoves?: number`

### Start & Commit Flows (`server/utils/consumer/pathDive.ts`)

1. **Initial dive (`!rewrite && !extend`):**
   - `dive` must not exist (`409` `'dive-already-exists'`).
   - `cost = await getToolCreditCost('define_your_path_dive', request.plannedMoves, { db, now: new Date(now) })`.
   - `isPriceAboveExpected(cost, request.expectedCost)` → `409` `'price-changed'` with `{ cost }`.
   - Balance `< cost` → `402` `'insufficient-credits'`.
   - AI receives `moves` sliced to `socs.slice(0, plannedMoves)` (plus gaps context).
   - `parsePathDivePlan(parsed, route.socs.slice(0, plannedMoves))`.
   - Commit sets `plannedMoves`, `rewritesUsed: 0`, `versionCount: 1`, `favouriteVersion: 1`, and updates `keptPaths` (`dived: true, diveId, plannedMoves, totalMoves: route.socs.length`).

2. **Rewrite (`rewrite === true`):**
   - `dive` must exist (`404` `'dive-not-found'`).
   - `const currentPlanned = dive.plannedMoves ?? dive.socs.length;`
   - `const rewritesUsed = dive.rewritesUsed ?? Math.max(0, dive.versionCount - 1);`
   - If `rewritesUsed >= PAID_REPORT_MAX_REGENERATIONS` → `409` `'no-regenerations-left'`.
   - `cost = 0` (`NO_CHARGE`).
   - AI rewrites `currentPlanned` moves (`route.socs.slice(0, currentPlanned)`).
   - Commit increments `versionCount` AND `rewritesUsed`, writes `versions/{nextVersion}` with `plannedMoves: currentPlanned`, leaves `favouriteVersion` unchanged (DivePlanView switches to the new version for comparison).
   - `callTrackedAi` records `moves: currentPlanned`, `lengthBand: lengthBandFor(currentPlanned)`, `creditsCharged: 0`.

3. **Extend (`extend === true`):**
   - `dive` must exist (`404` `'dive-not-found'`).
   - Verify `dive.socs` & `dive.segmentLengths` match request (`400` otherwise).
   - `const currentPlanned = dive.plannedMoves ?? dive.socs.length;`
   - Require `request.plannedMoves > currentPlanned && request.plannedMoves <= dive.socs.length` and `isOfferedDiveLength(dive.socs.length, request.plannedMoves)` (`400` otherwise).
   - Resolve `prices = await getToolCreditPrices({ db, now: new Date(now) })`.
   - `cost = extendDiveCostFor(currentPlanned, request.plannedMoves, prices)` (always `>= 0`).
   - `isPriceAboveExpected(cost, request.expectedCost)` → `409` `'price-changed'` with `{ cost }`.
   - If `cost > 0`, balance `< cost` → `402` `'insufficient-credits'`.
   - Load `baseVersion = versions/{dive.favouriteVersion}` (`currentPlanned` moves).
   - AI receives:
     - `country`, `startJob`
     - `existingMoves`: moves `1..currentPlanned` (titles, `roughTime`, and actions from `baseVersion.plan.moves`) so the new moves build cleanly on what the user already has
     - `moves`: new moves `currentPlanned + 1 .. request.plannedMoves` (with national pay change, hard requirements, skill gaps)
     - `profile`: anonymised confirmed profile if `aiProfileConsentAt` is set
   - Prompt guidance (`buildPathDivePrompt` + extension mode / `buildPathDiveExtendPrompt` sharing the same rules): instructs the AI to continue seamlessly after `existingMoves` without repeating them, return `totalTime` covering the full `1..plannedMoves` plan so far, and populate `moves` with ONLY the new moves `currentPlanned + 1 .. request.plannedMoves` (with at least 1 watch-out across those moves).
   - Validate AI reply with `parsePathDivePlan(parsed, route.socs.slice(currentPlanned, request.plannedMoves))`.
   - Combine `combinedPlan = { totalTime: newPlan.totalTime, totalTimeNote: newPlan.totalTimeNote, moves: [...baseVersion.plan.moves, ...newPlan.moves] }`.
   - Final commit transaction re-verifies `dive.plannedMoves` hasn't changed (`dive-changed`), charges `cost` (if `cost > 0`, via `writeCreditSpend` with `toolId: 'define_your_path_dive', depth: null`), increments `versionCount` (`nextVersion`), updates `plannedMoves: request.plannedMoves`, `favouriteVersion: nextVersion`, `paidCredits: dive.paidCredits + cost`, and leaves `rewritesUsed` **unchanged**; writes `versions/{nextVersion}` (`plannedMoves: request.plannedMoves`, `extendedFrom: currentPlanned`); updates `keptPaths` (`plannedMoves: request.plannedMoves, totalMoves: dive.socs.length`); touches `reports/path_{socCode}.updatedAt`.
   - `callTrackedAi` records `moves: request.plannedMoves - currentPlanned`, `lengthBand: 'extend'`, `creditsCharged: cost`.

4. **Timeout & Token Check:**
   - Initial 15-move dive: verified `78 s` (`< 240 s`), `8,457` output tokens (`26%` of `32,000`).
   - Extension (at most 12 new moves, e.g. 3 → 15): fewer output tokens than a 15-move initial dive; extra `existingMoves` input is ~`1k–3k` tokens (well under model context limits and `240 s` client timeout).
   - Toast ETA (`pathDiveSecondsLeft(stage, movesToWrite)`): uses `movesToWrite` (`plannedMoves - (previousPlannedMoves ?? 0)`), not `socs.length`, so a 3-move dive or 5-move extension estimates ~`32–40 s` accurately instead of a 15-move wait.

5. **Favourite version validation (`PATCH /api/account/paths/dive/[id]`):**
   - Refuses setting `favouriteVersion` to a version whose `plannedMoves !== dive.plannedMoves` (`400`), preventing the report or PDF from accidentally reverting to a shorter pre-extension version.

## 5. UI: Picker, Plan Page, Report, PDF & Privacy

- **`DiveButton.vue`:**
  - When `!state` is `'start'` (and `route.socs.length > baseMoves`): shows price-step length buttons (`diveLengthOptions(route.socs.length, toolCosts)`), defaulting to `options[0].moves` (`3`), each showing moves + credit cost, and updates the `"How do I get here?"` button's cost badge.
  - When `state.kind === 'ready'` and `dive.plannedMoves < dive.totalMoves`: renders `"See your plan"` + badge/caption `"Planned: first {planned} of {total} moves"`.
- **Toast (`ToastPathDive.vue`):**
  - `writing-title` notes extension when `job.isExtend` (or `"Writing your plan to {job}"`), and `secondsLeft` uses `job.movesToWrite`.
- **Plan page (`DivePlanView.vue`):**
  - Shows `"Covers moves 1 to {planned} of {total}"` when part-planned, and `"About {time} for these {count} moves"` instead of `"in all"`.
  - `focusMoveIndexFor(socs, currentSocCode, plannedMoves)`:
    - Returns `{ index, reached, needsExtension }`.
    - When user is at `socs[plannedMoves - 1]` (last planned move) or later while `plannedMoves < socs.length`, `needsExtension: true` so the focus panel shows `"You've finished the planned moves so far — extend your plan for {nextJob}"` and surfaces the Extend CTA.
  - Unplanned moves (`index >= plan.moves.length`) sit in a clearly marked `"Not planned yet"` list showing move number, title, group title, and `"Not planned yet"` pill.
  - `"Extend your plan"` section (shown whenever `dive.plannedMoves < dive.steps.length`): renders price-step targets above `dive.plannedMoves` with exact gap prices at today's `toolCosts` (`extendDiveCostFor`), handles `409 price-changed` (reloads credits + shows updated gap price) and `402` (`insufficient-credits`), and disables while `busy`/`extending`/`rewriting`.
  - Versions switcher: shows all versions (`dive.versions`), tagging earlier shorter versions with their move count (`"Version 1 · 3 moves"`), and disables / hides `"Make this your favourite"` when viewing a version shorter than `dive.plannedMoves` (`version.plannedMoves < dive.plannedMoves`).
- **Report & PDF (`PathPlanSummary.vue`, `shared/utils/reportPdfLayout.ts`, `PathPdfPages.vue`, `server/utils/reports/pdf.ts`):**
  - `ReportPathPlan` includes `plannedMoves` and `totalMoves` (number of steps in the route).
  - When `plannedMoves < totalMoves`, `PathPlanSummary.vue` displays `"Covers moves 1 to {planned} of {total}"` and `"Moves {from} to {total} are not planned yet"` + `"Extend your plan"` link to `/account/paths/plan/${plan.diveId}`.
  - `pathReportPdfLayout` adds `PdfPlanItem` `{ kind: 'unplanned', title, detail }` after the last planned move when `chosenPlan.plan.moves.length < detail.chosenPath.steps.length`, drawn cleanly by `drawPathPlan` in `pdf.ts` and `PathPdfPages.vue`.
  - `buildPathShareImageModel`, `getPublicPathData`, `resolvePublicReport`, `ShareModal.vue`, and `/r/[id]` never read or render `chosenPlan`, `keptPlans`, `plannedMoves`, or any plan state.

## 6. Live Run (tasks.md 5.2, 1 Jan 2027)

Eight live calls to `claude-opus-5-5` with the job's own settings (`max_tokens` 32,000, cached system prompt, `json_schema` output, `effort: medium`, 240 s timeout, no retries), approved by Josh. The route is the 15-move UK finance route from paths-dive's live run, with no profile: each band plans its first moves and sends the rest as `laterMoves`, and the extension sends the 3-move plan as `existingMoves` and asks for moves 4 to 8 with the extension rules in the prompt. Every plan ended `end_turn` and passed `parsePathDivePlan`, and the extension wrote only the new moves, building on the first three. The eight calls cost $1.006 in all.

| Band       | Moves written | Price   | Time | Output tokens (of 32,000) | Cost   | Pence at $1.2707 |
| ---------- | ------------- | ------- | ---- | ------------------------- | ------ | ---------------- |
| 1–3        | 3             | 2       | 28 s | 2,793 (9%)                | $0.067 | 5.2p             |
| 4–5        | 5             | 3       | 42 s | 4,352 (14%)               | $0.098 | 7.7p             |
| 6–7        | 7             | 4       | 49 s | 5,195 (16%)               | $0.116 | 9.1p             |
| 8–9        | 9             | 5       | 52 s | 5,925 (19%)               | $0.131 | 10.3p            |
| 10–11      | 11            | 6       | 57 s | 6,698 (21%)               | $0.147 | 11.6p            |
| 12–13      | 13            | 7       | 64 s | 7,289 (23%)               | $0.160 | 12.6p            |
| 14–15      | 15            | 8       | 77 s | 8,738 (27%)               | $0.189 | 14.9p            |
| Extend 3→8 | 5 (new)       | 3 (gap) | 44 s | 4,137 (13%)               | $0.097 | 7.7p             |

Pence use the ECB reference rates for 31 Dec 2026 (USD 1.0585, GBP 0.8330 to the euro). The system prompt was 1,643 tokens (1,758 with the extension rules), written to the cache on each call. The stop rules from paths-dive still hold with room to spare: the longest plan took 77 s and used 27% of `PATH_DIVE_MAX_TOKENS`.

## 7. Revision After the Live Run: Bands of Five, Paid Rewrites (Josh, 1 Jan 2027)

Josh's decisions from the §6 table: a plan is not a script to polish, so it has **no free rewrites**, and with each request a single AI call the longest plan costs us about `15p`, so the bands can be wider.

- **Price:** `define_your_path_dive.costs = { base: 2, baseMoves: 5, stepMoves: 5, step: 1 }`: `1–5` moves `2` credits, `6–10` `3`, `11–15` `4`. `PATH_DIVE_LENGTH_BANDS = ['1-5', '6-10', '11-15']`; the admin page edits `base` on the `1-5` row and `step` on the `6-10` row. The offered lengths are `5`, `10` and the whole route, so a chosen path (at most `3` moves) never shows a length choice; only Keep going chains of `6+` moves do.
- **Rewrites:** `startPathDive` prices a rewrite like a first plan of the plan's current length (`getToolCreditCost('define_your_path_dive', plannedMovesOf(dive))`), with the same `409 price-changed` and `402` checks and `lockedPrice`; the commit charges it, refuses it with `dive-changed` if the plan's length changed meanwhile, and adds it to `paidCredits`. There is no limit. `rewritesUsed`, `rewritesUsedOf`, `maxRegenerations` on the dive doc, `rewritesLeft` on the detail and the `no-regenerations-left` refusal for dives are gone. The plan page shows `"Write it again · {count} credits"` at `creditCostFor(plannedMoves)` with its own Top up link on a `402`.
- **Extensions** stay at the gap: `1` credit a step of `5` moves.
- **Margins** at ECB `$1.2707` to the pound, one AI call per request (from §6; `10` moves estimated between the `9`- and `11`-move runs):

| Band      | Price   | AI cost      | Kept from £10 pack (10p a credit) | Kept from £5 pack (16.7p a credit) |
| --------- | ------- | ------------ | --------------------------------- | ---------------------------------- |
| 1–5       | 2       | 7.7p         | 12.3p (61%)                       | 25.7p (77%)                        |
| 6–10      | 3       | about 10.9p  | 19.1p (64%)                       | 39.2p (78%)                        |
| 11–15     | 4       | 14.9p        | 25.1p (63%)                       | 51.9p (78%)                        |
| Extend +5 | 1 (gap) | about 7.7–8p | about 2p                          | about 9p                           |

- **e2e:** the mock's Keep going from Chief executive gains a three-move hop (`2425 → 2431 → 2134`), so a 6-move chain offers `First 5 moves · 2 credits` and `All 6 moves · 3 credits`.
