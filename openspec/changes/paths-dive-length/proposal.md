<!-- cspell:ignore dived diveable unbuilt amiunderpaid unlinkable -->

# Proposal: Define Your Path — Path Plan Length Pricing & Extensions (`paths-dive-length`)

## Why

The first live Opus 5.5 path-dive runs in PR #261 (task 3.8, 31 Dec 2026) cost `$0.064–$0.072` for a 3-move plan and `$0.183` for a 15-move plan. Each plan includes 2 free rewrites (`PAID_REPORT_MAX_REGENERATIONS = 2`), so a 15-move plan can cost around `42p` in all. At the flat `1` credit (`10p–16.7p` per credit in GBP), long plans lose money.

Josh's decisions (31 Dec 2026) settle the product rules:

1. **The user chooses how far to plan.** On a path of `N` moves (`1..15`, `PATH_DIVE_MAX_STEPS`), the user picks how many moves the plan covers from the first move onward (e.g. only the first `3` of `8`), and the moves after that stay unplanned.
2. **Price by the number of moves planned:** `2` credits for `1–5` moves, then `1` more credit for every `5` more moves (`6–10` → `3`, `11–15` → `4`). Josh's revision after the live run (1 Jan 2027, design §6) replaced the first bands (`2` credits for `1–3`, then `1` more for every `2`).
3. **Extending later costs the difference.** Someone who planned `5` moves of a `12`-move path can later extend it to more moves (e.g. all `12`). They pay the gap between the two prices at today's prices (`4 − 2 = 2` credits, never below `0`), and the plan then covers the new length.
4. **No free rewrites (Josh, 1 Jan 2027):** a plan is not a script to polish, so every new version of it costs the full price of the moves it covers, like a new plan of that length. `PAID_REPORT_MAX_REGENERATIONS` no longer applies to path plans; it stays for the other paid reports. The Define Your Path unlock (`1` flat credit) stays.

## What Changes

1. **Pre-flight production count (`CODE_STANDARDS.md` §10):**
   - Before any code change or migration assumption, run a **read-only** check against production Firestore counting real `dives`, `path_dive_jobs`, and `ai_usage_summaries` docs for `define_your_path_dive*`, and record the counts in `design.md` §1.
   - Pre-change plans written on production at `1` credit (without `plannedMoves`) count as fully planned (`socs.length` moves) with zero migration needed.

2. **Generalise the existing credit price shape (`shared/utils/credits.ts`, `shared/utils/aiUsage.ts`, `server/utils/consumer/creditPrices.ts`, `app/pages/admin/ai-requests.vue`):**
   - Generalise `CreditCosts` (do **not** build a second price system beside it) to include `LengthCreditCosts`: `{ base: number; baseMoves: number; stepMoves: number; step: number }`. Set `define_your_path_dive` in `TOOL_CREDIT_COSTS` to `{ base: 2, baseMoves: 5, stepMoves: 5, step: 1 }`.
   - Generalise `creditCostFor(toolId, option?, costs?)` (`option?: AiDepth | number | null`) and add pure helpers `lengthCostFor`, `diveLengthOptions`, and `extendDiveCostFor(currentMoves, targetMoves, costs)` (`Math.max(0, newPrice - oldPrice)`).
   - Generalise `fitsShape`, `resolveToolCosts`, `validateCreditPriceUpdate`, `changesBetween` (`CreditPriceChange` with optional `part?: 'base' | 'step' | null`), `buildAdminAiUsageRows`, and `app/pages/admin/ai-requests.vue` so admins can edit `base` (`1–5` moves) and `step` (`+ per 5 extra moves`) with next-UK-midnight scheduling (`pending`), Cancel, and price-change history.
   - Update `WhatCreditsAreForCard.vue` (via `toolPriceBounds` / range display) and `account.credits.tools` copy so `/account/credits` shows `"2–4 credits"` (computed from live `toolCosts.define_your_path_dive`) across all three depth tabs.

3. **Per-length AI cost & margin tracking (`shared/utils/aiUsage.ts`, `server/utils/aiUsage.ts`, `server/utils/aiUsageAdmin.ts`, `app/pages/admin/ai-requests.vue`):**
   - Add optional anonymous `moves?: number | null` (moves written by the AI call) and `lengthBand?: PathDiveLengthBand | 'extend' | null` (`'1-5' | '6-10' | '11-15' | 'extend'`) to `AiUsageRecord` and `summaryDocId` so `/admin/ai-requests` surfaces `avgCostUsd`, median/p90, actual `avgIncomeMinor`, and UK/US margins per length band and for extensions, while staying completely unlinkable (`month` only, no `uid`, no `socCode`, no route, no CV text). Prices are edited in two inputs: `base` on the `1–5` row and `step` on the `6–10` row.

4. **Length choice UI on "How do I get here?" (`app/components/Account/Paths/DiveButton.vue`, `app/helpers/pathsView.ts`, `app/composables/usePathDive.ts`):**
   - On paths of `1–5` moves (every chosen path, which is at most `3` moves, and a Keep going chain of up to `5`), `DiveButton.vue` renders the single `"How do I get here?"` button at `base` credits (`2` credits).
   - On paths of `6+` moves (Keep going chains in `PathList.vue` / `KeepGoing.vue`), `DiveButton.vue` displays one choice per price step (`diveLengthOptions`: e.g. `First 5 moves · 2 credits`, `First 10 moves · 3 credits`, `All 12 moves · 4 credits`), defaulting to `5` moves (`options[0]`), and sends `{ socCode?, socs, segmentLengths, plannedMoves, expectedCost, rewrite: false, extend: false }` to `POST /api/account/paths/dive`.
   - On an already-dived path that is part-planned (`plannedMoves < totalMoves`), `DiveButton.vue` shows `"See your plan"` alongside `"Planned: first {planned} of {total} moves"`.

5. **Part-planned dives & extensions on server (`shared/utils/pathDive.ts`, `server/utils/consumer/pathDive.ts`, `server/utils/consumer/pathDiveStore.ts`, `server/utils/cv/prompt.ts`):**
   - Store `plannedMoves` on `StoredPathDiveDoc` (and stop storing `maxRegenerations` on it), `plannedMoves` (and `extendedFrom`) on `StoredPathDiveVersion`, `plannedMoves` / `previousPlannedMoves` / `isExtend` on `PathDiveJobDoc`, and `plannedMoves` / `totalMoves` on `StoredKeptPath` and `PathDiveSummary`. Missing fields on pre-change docs default to full length (`socs.length`).
   - **Only offered lengths:** the server accepts only the lengths the buttons offer (`isOfferedDiveLength`: a price-step stop or the whole route) for a first dive and an extension, so no extension is ever free (Josh, 1 Jan 2027).
   - **Initial dive (`plannedMoves: K`):** Server computes `cost = await getToolCreditCost('define_your_path_dive', K)`, enforces `isPriceAboveExpected(cost, expectedCost)` (`409` `'price-changed'`), locks `lockedPrice: cost`, sends only moves `1..K` to `callTrackedAi` (`AI_DEPTH_MODELS.deeper`, `PATH_DIVE_AI_TIMEOUT_MS = 240_000`, `PATH_DIVE_MAX_TOKENS = 32_000`), validates `parsePathDivePlan(parsed, socs.slice(0, K))`, charges `lockedPrice` only on ready, and keeps the full `N`-move route in `keptPaths` outside the `5`-path cap.
   - **Extending (`extend: true`, `plannedMoves: targetMoves`):** Server verifies `targetMoves > currentPlannedMoves && targetMoves <= dive.socs.length`, computes the gap at today's prices (`Math.max(0, cost(target) - cost(current))`), enforces `isPriceAboveExpected(cost, expectedCost)` (`409` `'price-changed'`), sends the existing earlier moves from `dive.versions/{favouriteVersion}` plus the new moves `currentPlannedMoves + 1 .. targetMoves` to `callTrackedAi`, validates only the new moves (`socs.slice(currentPlannedMoves, targetMoves)`), stitches `[...earlierMoves, ...newMoves]` into a new version (`versionCount + 1`) set as `favouriteVersion`, and updates `plannedMoves` and `paidCredits` on the dive and `plannedMoves` in `keptPaths`.
   - **Rewrites (`rewrite: true`):** Computes `cost = await getToolCreditCost('define_your_path_dive', dive.plannedMoves)`, enforces `isPriceAboveExpected(cost, expectedCost)` (`409` `'price-changed'`) and the balance (`402`), locks `lockedPrice: cost`, rewrites all `dive.plannedMoves` moves via `callTrackedAi`, and on ready charges `lockedPrice`, adds a version and adds the price to `paidCredits`. There is no limit on rewrites, and no `no-regenerations-left` refusal for path plans.
   - `PATCH /api/account/paths/dive/[id]` refuses setting `favouriteVersion` to an older shorter version (`version.plannedMoves !== dive.plannedMoves` → `400`).

6. **Part-planned plan page, report, PDF, privacy boundaries & i18n (`app/components/Account/Paths/DivePlanView.vue`, `app/components/Account/Reports/`, `shared/utils/reportPdfLayout.ts`, `server/utils/reports/pdf.ts`, `i18n/`, `e2e/`):**
   - `focusMoveIndexFor(socs, currentSocCode, plannedCount)` returns `needsExtension: true` when the user's `socCode` reaches the last planned move (`plannedCount < socs.length`), prompting them to extend right in the focus panel.
   - `DivePlanView.vue` shows planned coverage (`"Covers moves 1 to {planned} of {total}"`), lists unplanned moves clearly as `"Not planned yet"`, offers `"Extend your plan"` with price-step gap choices (and `409 price-changed` / `402` handling), shows `"Write it again · {count} credits"` at the plan's full price with its own Top up link on a `402`, and labels any older shorter versions in the version switcher as read-only history.
   - `PathPlanSummary.vue`, `pathReportPdfLayout`, `PathPdfPages.vue`, and `drawPathReportPdf` clearly show planned moves and note remaining unplanned moves (`"Moves {from} to {total} are not planned yet"`) with an extend link on the report page. Share images (`buildPathShareImageModel`) and public links (`/r/[id]`, `getPublicPathData`) continue to expose **zero** dive data (including zero mention of planned move counts).
   - Update `i18n/locales/{en-GB,en-US}/{account,privacy-policy}.json` in lockstep (`[JOSH_WORDING: ...]`).
   - Update unit tests (`>= 80%` per-file coverage) and mocked e2e tests (`e2e/paths-dive.spec.ts`, `e2e/credits.spec.ts`, `e2e/support/{pathDiveMock,consumerCv}.ts`).

## Scope

- `shared/utils/{credits,aiUsage,pathDive,skills,reports,reportPdfLayout}.ts` + tests
- `server/utils/{aiUsage,aiUsageAdmin}.ts`, `server/utils/consumer/{creditPrices,pathDive,pathDiveStore,paths}.ts`, `server/utils/cv/prompt.ts`, `server/utils/reports/pdf.ts` + tests
- `app/pages/admin/ai-requests.vue`, `app/pages/account/paths/plan/[id].vue`
- `app/composables/{useConsumerCredits,usePathDive,useCareerPaths}.ts`, `app/helpers/pathsView.ts` + tests
- `app/components/Account/Credits/WhatCreditsAreForCard.vue`, `app/components/Account/Paths/{DiveButton,PathList,DivePlanView}.vue`, `app/components/Toast/PathDive.vue`, `app/components/Account/Reports/{PathReport,PathPlanSummary,PathPdfPages}.vue` + tests
- `i18n/locales/{en-GB,en-US}/{account,privacy-policy}.json`
- `e2e/{paths-dive,credits}.spec.ts`, `e2e/support/{pathDiveMock,consumerCv}.ts`

## Non-goals

- Changing the Define Your Path unlock price (`1` flat credit) or `PAID_REPORT_MAX_REGENERATIONS` (`2`) for the other paid reports.
- Allowing arbitrary mid-band move picks (e.g. `3` moves when `1–5` share one price) or `0`-credit extensions inside a price band.
- Retroactively migrating or repricing existing `1`-credit production dives.
- Enabling `usAccountsEnabled` in production.

## Capabilities

### Modified Capabilities

- `credits`: Generalise `CreditCosts` (`LengthCreditCosts`) and `creditCostFor` for `define_your_path_dive` (`{ base: 2, baseMoves: 5, stepMoves: 5, step: 1 }`), update `/account/credits` display, define extension gap pricing, and charge path-plan rewrites at full price instead of the free regenerations.
- `ai-usage-tracking`: Record anonymous `moves` and `lengthBand` (`1-5`, `6-10`, `11-15` and `extend`), expose per-length summaries and editable `base`/`step` prices on `/admin/ai-requests`, and enforce `expectedCost` `409` checks on initial dives, rewrites and extensions.
- `dashboard`: Support `plannedMoves` and `extend` on dive endpoints, price-step length choices on `DiveButton.vue`, part-planned progress/unplanned moves/extension controls on `/account/paths/plan/[id]`, and grandfathered full-route treatment for pre-change dives.
- `reports`: Render part-planned move counts and unplanned-move notices on `PathPlanSummary.vue` and `drawPathReportPdf` / `PathPdfPages.vue`, while keeping share images and `/r/[id]` completely free of plan or length status.
- `privacy-disclosures`: Update Section 7 (`consumers.body.12` and `consumers.body.13`) in both locales for part-planned paths, extensions, paid rewrites, and move counts on anonymous usage records.

## Impact

- Reuses the existing `TOOL_CREDIT_COSTS`, `consumer_tool_settings/credit_prices`, `callTrackedAi`, `ai_usage_summaries`, `path_dive_jobs/current`, `dives/{diveId}`, and `reportPdfLayout` infrastructure without introducing parallel pricing or dive collections.
- Preserves 100% backward compatibility with existing production `dives`, `keptPaths`, and `credit_prices` documents.
