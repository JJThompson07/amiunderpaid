<!-- cspell:ignore unlinkable Unlinkability unbuilt -->

## MODIFIED Requirements

### Requirement: Single shared action catalog driving usage tracking and admin UI

`CREDIT_TOOL_IDS` and `TOOL_CREDIT_COSTS` in `shared/utils/credits.ts` SHALL serve as the single catalog of every action that calls the AI or charges credits, with no duplicate tool list elsewhere. Each entry MUST declare `id`, `usesAi: boolean`, `label: string`, `costs: number | Record<AiDepth, number> | LengthCreditCosts` (`0` for free AI actions such as `'cv_score'`), and `comingSoon: boolean`. Both `/admin/ai-requests` and the editable price settings MUST build their rows and totals directly from `TOOL_CREDIT_COSTS` so adding a new tool entry surfaces it automatically without editing page code, while `WhatCreditsAreForCard.vue` renders only priced entries (`costs !== 0`).

#### Scenario: Action catalog covers paid AI, free AI, and charged non-AI actions in one list

- **WHEN** `TOOL_CREDIT_COSTS` is inspected
- **THEN** `'cv_reread'` (`usesAi: true`, `{ base: 1, deeper: 2, deepest: 3 }`), `'cv_score'` (`usesAi: true`, `costs: 0`), `'define_your_path'` (`usesAi: false`, `costs: 1`), `'define_your_path_dive'` (`usesAi: true`, `{ base: 2, baseMoves: 5, stepMoves: 5, step: 1 }`), and all upcoming tools each have one entry with `id`, `usesAi`, `label`, `costs`, and `comingSoon`
- **AND** `WhatCreditsAreForCard.vue` excludes `'cv_score'` (`costs === 0`) so `/account/credits` continues displaying the 7 priced tools

### Requirement: Shared AI wrapper, unlinkable server-only records, and E2E skip

`server/utils/aiUsage.ts` MUST be the sole module in `server/**` invoking Anthropic `messages.create`, via `callTrackedAi(...)`, and MUST record every AI and non-AI tool use via `recordToolUsageQuietly(...)` into server-only Firestore collections `ai_usage_records` and `ai_usage_summaries` (both `allow read, write: if false;` in `firestore.rules`, verified by `tests/firestore.spec.ts`).

- **Fields per record:** `toolId`, `usesAi`, `model` (`null` when `!usesAi`), `depth` (`AiDepth | null`), `moves` (optional `number | null`, recording how many moves the AI wrote for path dives/extensions), `lengthBand` (optional `'1-5' | '6-10' | '11-15' | 'extend' | null`), `inputTokens`, `outputTokens`, `cacheWriteTokens`, `cacheReadTokens` (all `null` when `!usesAi`, `null` on pre-response AI errors), `costUsd` (`null` when `!usesAi` or unknown model), `pricingCheckedAt` (`null` when `!usesAi` or unknown model), `durationMs`, `outcome` (`'worked' | 'failed' | 'timed_out'`), `creditsCharged` (`0` for free reads, `cv_score`, `free_from_tree`, or any failed/timed-out call), `creditsFromFree` and `creditsBought` (how the charged credits split between the free pool and bought bundles, from the spend's ledger `allocations`), `incomeMinor` (`{ GBP, USD }`: what the bought credits actually earned, each allocation's bundle price per credit, before tax; `0` when all were free), `country` (`'uk' | 'usa'`), and `month` (`YYYY-MM` UTC).
- **Unknown cost is null, not zero:** a call that failed or timed out before Anthropic returned `usage` stores `null` tokens, `costUsd` and `pricingCheckedAt`. It counts as a request and in the outcome counts, never in the average, median or 90th-percentile cost.
- **Unlinkability:** Records MUST NOT store CV text, profile text, display/real names, email, `uid`, `targetId`/`cvId`, `socCode`, route SOC lists, IP address, or any time finer than the UTC month (`month` only): with few users an hour or a day can be matched to a `credit_ledger` entry, and the privacy policy calls these figures anonymous.
- **Non-blocking & non-failing:** Writing MUST skip immediately when `process.env.E2E === 'true'`, MUST be awaited with a short cap (`1500 ms`, after which the request goes on without it), and MUST catch and log any Firestore error with `redactCredentials` so a failed or slow write never fails the user's request. It MUST NOT rely on `event.waitUntil`: Nitro's Vercel entry doesn't pass a `waitUntil` to h3 (checked 31 Dec 2026, `nitropack/dist/presets/vercel/runtime/vercel.mjs`), so work left after the response can be cut off.

#### Scenario: Tracked AI call records every outcome without failing on write errors

- **WHEN** `callTrackedAi` executes a call that succeeds, times out (`APIConnectionTimeoutError` / `RequestTimeoutError`), fails at the provider, or fails output validation / credit commit (after receiving `usage`)
- **THEN** it records `'worked'` (with charged credits), `'timed_out'` (`0` credits), `'failed'` (`0` credits), or `'failed'` (`0` credits, retaining Anthropic's reported `usage` tokens and `costUsd`), respectively
- **AND WHEN** the Firestore batch write rejects
- **THEN** `recordToolUsageQuietly` logs a redacted error and `callTrackedAi` still resolves the caller's result or original AI error

#### Scenario: E2E server skips writing usage records to Firestore

- **WHEN** `process.env.E2E === 'true'` and `recordToolUsageQuietly` or `callTrackedAi` runs
- **THEN** zero writes are issued to `ai_usage_records` or `ai_usage_summaries`

#### Scenario: Client, signed-in user, and admin direct access to usage and settings collections is denied

- **WHEN** an unauthenticated user, a regular user, or an admin attempts to read or write `ai_usage_records`, `ai_usage_summaries`, `consumer_tool_settings`, or `consumer_tool_settings/{id}/history` via Firestore client rules
- **THEN** all operations are rejected (`assertFails`)

### Requirement: Admin AI requests dashboard, running summary percentiles, and margin calculation

`/admin/ai-requests` (linked from `AmI/NavBar.vue`, backed by `GET /api/admin/ai-usage`) SHALL require `verifyAdmin(event)` first (`Cache-Control: no-store`) and MUST compute figures from `ai_usage_summaries` (`'total'` and current UTC month) without reading `ai_usage_records` on page visits.

- For every tool (each `depth` of depth-priced tools, and each length band `'1-5'`, `'6-10'`, `'11-15'` plus `'extend'` of length-priced tools) in `TOOL_CREDIT_COSTS`, `/admin/ai-requests` SHALL display this-month and total request counts, the share of charged credits that were free (welcome, goodwill) or bought, the average actual income per request (`incomeMinor`) and the margin on it, average cost, median and 90th-percentile cost (estimated from `costBuckets` on `ai_usage_summaries`), `"No AI cost"` for non-AI tools (`usesAi: false`), credit sale prices derived from `CREDIT_BUNDLES` (`10p` / `16.7p` in GBP; `13¢` / `23.3¢` in USD), and margin per request at cheapest and dearest credit prices (converting USD AI cost to GBP using `getLatestExchangeRate()` when available, or gracefully omitting GBP margin while preserving USD costs and US margins when ECB rates are unavailable; for `'extend'`, showing actual earned income vs AI cost without a single fixed credit price).

#### Scenario: Admin overview aggregates running totals, percentiles, and margins without reading raw records

- **WHEN** an admin requests `GET /api/admin/ai-usage`
- **THEN** the handler verifies `verifyAdmin(event)` first, reads only `ai_usage_summaries`, `consumer_tool_settings/credit_prices`, recent `history`, and `getLatestExchangeRate()`, and returns per-tool/depth and per-length-band (`1-5`, `6-10`, `11-15` and `extend`) request counts, average/median/p90 cost, credit unit prices from `CREDIT_BUNDLES`, and margins (including `cv_score` with `$0` income, `define_your_path` with whole-credit margin and no AI cost, and each `define_your_path_dive` length band at its own credit price)

### Requirement: Editable server-side tool credit prices with caching and audit history

Server-side credit prices SHALL live in `consumer_tool_settings/credit_prices` (`{ prices: Partial<Record<CreditToolId, { costs, pending?, promo? }>> }`, a save becoming `pending` until the next UK midnight (below), defaulting any missing doc, tool, depth, or length field to `TOOL_CREDIT_COSTS`), cached on the server for `60` seconds via `singleFlight` (`server/utils/consumer/creditPrices.ts`), and editable by admins via `PATCH /api/admin/ai-usage/prices` (`verifyAdmin(event)` first).

- Allowed values MUST be whole integers `>= 1` (flat for flat-priced tools, per depth for depth-priced tools, and `{ base, step }` — normalized with `baseMoves`/`stepMoves` from `TOOL_CREDIT_COSTS` — for length-priced tools); free tools (`costs === 0`) and invalid values MUST be rejected with HTTP `400`, and failed saves MUST display an error message on `/admin/ai-requests`.
- Every price update MUST preserve any existing `promo` field per tool, clear the server price cache immediately, and atomically append a `consumer_tool_settings/credit_prices/history/{id}` entry recording `changedAt`, `adminUid`, `adminEmail`, and `{ toolId, depth, part?, previousCost, newCost }[]` (`part: 'base' | 'step'` for length-priced changes).
- On `/admin/ai-requests` a length-priced tool has two inputs: the `1-5` row holds `base` and the `6-10` row holds `step` (credits per further `stepMoves` moves). The `11-15` row shows the price that follows from them, and the `extend` row shows figures only.

#### Scenario: Admin updates a credit price, records history, and failed saves report errors

- **WHEN** an admin submits `{ prices: { cv_reread: { base: 1, deeper: 3, deepest: 3 } } }` to `PATCH /api/admin/ai-usage/prices`
- **THEN** `consumer_tool_settings/credit_prices` sets `cv_reread.pending` to `{ costs: { base: 1, deeper: 3, deepest: 3 }, from: <next UK midnight> }` (preserving `costs` and any `promo`), clears the server cache, and writes a history doc naming the admin and `{ toolId: 'cv_reread', depth: 'deeper', previousCost: 2, newCost: 3 }`
- **AND WHEN** an admin submits `{ prices: { define_your_path_dive: { base: 3, step: 2 } } }`
- **THEN** `define_your_path_dive.pending` becomes `{ costs: { base: 3, baseMoves: 5, stepMoves: 5, step: 2 }, from: <next UK midnight> }` and the history doc records `{ toolId: 'define_your_path_dive', depth: null, part: 'base', previousCost: 2, newCost: 3 }` and `{ toolId: 'define_your_path_dive', depth: null, part: 'step', previousCost: 1, newCost: 2 }`
- **AND WHEN** a non-integer, `0`, negative number, or free tool id is submitted, or the save fails
- **THEN** the server returns `400` (or `503` on failure) without writing history, and `/admin/ai-requests` displays an alert error

## REMOVED Requirements

### Requirement: Tracked Opus 5.5 path dives, free rewrites, and `expectedCost` check

**Reason**: Path plans no longer come with free rewrites (Josh, 1 Jan 2027): every new version is charged at the full price of the moves it covers.

**Migration**: Replaced by "Tracked Opus 5.5 path dives, paid rewrites, and `expectedCost` check" below, which keeps every other rule.

## ADDED Requirements

### Requirement: Tracked Opus 5.5 path dives, paid rewrites, and `expectedCost` check

`define_your_path_dive` (`comingSoon: false` in `TOOL_CREDIT_COSTS`) SHALL invoke Anthropic exclusively through `callTrackedAi` (`server/utils/aiUsage.ts`) at `depth: 'deeper'` (`claude-opus-5-5`, `AI_DEPTH_MODELS.deeper`) for `country: account.country`, recording every initial dive, extension, rewrite, failure, and timeout in `ai_usage_records` and `ai_usage_summaries` (`define_your_path_dive__<lengthBand>__<period>` for initial/rewrite calls across `'1-5'`, `'6-10'` and `'11-15'`, and `define_your_path_dive__extend__<period>` for extensions, with `moves` recording moves written by the AI).

- **Initial dive:** `POST /api/account/paths/dive` MUST resolve `cost = await getToolCreditCost('define_your_path_dive', plannedMoves)` once at start, refuse `isPriceAboveExpected(cost, expectedCost)` with HTTP `409` (`reason: 'price-changed'`, `{ cost }`) before calling Anthropic or writing a job doc, and record `creditsCharged: cost` (with free/bought `allocations` income) ONLY when the validated plan is committed; failed, timed-out, or invalid-output runs record `creditsCharged: 0`.
- **Extensions (`extend: true`):** MUST resolve the gap at today's prices `cost = extendDiveCostFor(currentPlannedMoves, targetMoves, prices)` (never below `0`), refuse `isPriceAboveExpected(cost, expectedCost)` with HTTP `409` (`reason: 'price-changed'`, `{ cost }`), record `lengthBand: 'extend'`, `moves: targetMoves - currentPlannedMoves`, and `creditsCharged: cost` ONLY when committed (`0` on failure/timeout).
- **Paid rewrites (Josh, 1 Jan 2027):** Rewrites (`rewrite: true`, no limit) MUST resolve `cost = await getToolCreditCost('define_your_path_dive', currentPlannedMoves)` once at start, refuse `isPriceAboveExpected(cost, expectedCost)` with HTTP `409` (`reason: 'price-changed'`, `{ cost }`), and call `callTrackedAi` with `toolId: 'define_your_path_dive'`, `moves: currentPlannedMoves`, and `lengthBand: lengthBandFor(currentPlannedMoves)`, recording `creditsCharged: cost` ONLY when committed (`0` on failure/timeout).

#### Scenario: Initial dive, rewrite, and extension each record Opus 5.5 cost and the credits charged

- **WHEN** a verified consumer completes an initial `5`-move dive of a `12`-move route (`cost: 2`), rewrites it (`rewrite: true`, `5` moves, `cost: 2`), and later extends to `12` moves (`cost: 2`, writing `7` new moves)
- **THEN** `ai_usage_records` records three `define_your_path_dive` entries (`model: 'claude-opus-5-5'`, `depth: 'deeper'`): the first two under `lengthBand: '1-5'` (`moves: 5`, `creditsCharged: 2` each, aggregated in `define_your_path_dive__1-5__total`) and the extension under `lengthBand: 'extend'` (`moves: 7`, `creditsCharged: 2`, aggregated in `define_your_path_dive__extend__total`)

#### Scenario: Raised dive price since page load returns 409 without calling AI

- **WHEN** the page showed `define_your_path_dive` for `12` moves at `4` credits (or extending `5 → 12` at `2` credits, or a rewrite of `5` moves at `2` credits), an admin price change takes effect at UK midnight raising it, and the consumer clicks start, extend or rewrite with the old `expectedCost`
- **THEN** `POST /api/account/paths/dive` returns HTTP `409` (`reason: 'price-changed'`, `{ cost }`) without starting a job, calling Anthropic, or charging credits
