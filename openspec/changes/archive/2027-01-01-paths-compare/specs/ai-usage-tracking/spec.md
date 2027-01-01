<!-- cspell:ignore unlinkable Unlinkability unbuilt -->

## MODIFIED Requirements

### Requirement: Single shared action catalog driving usage tracking and admin UI

`CREDIT_TOOL_IDS` and `TOOL_CREDIT_COSTS` in `shared/utils/credits.ts` SHALL serve as the single catalog of every action that calls the AI or charges credits, with no duplicate tool list elsewhere. Each entry MUST declare `id`, `usesAi: boolean`, `label: string`, `purpose: string`, `where: string`, `costs: number | Record<AiDepth, number> | LengthCreditCosts` (`0` for free AI actions such as `'cv_score'`), and `comingSoon: boolean`. Both `/admin/ai-requests` and the editable price settings MUST build their rows and totals directly from `TOOL_CREDIT_COSTS` so adding a new tool entry surfaces it automatically without editing page code, while `WhatCreditsAreForCard.vue` renders only priced entries (`costs !== 0`).

#### Scenario: Action catalog covers paid AI, free AI, and charged non-AI actions in one list

- **WHEN** `TOOL_CREDIT_COSTS` is inspected
- **THEN** `'cv_reread'` (`usesAi: true`, `{ base: 1, deeper: 2, deepest: 3 }`), `'cv_score'` (`usesAi: true`, `costs: 0`), `'define_your_path'` (`usesAi: false`, `costs: 1`), `'define_your_path_dive'` (`usesAi: true`, `{ base: 2, baseMoves: 5, stepMoves: 5, step: 1 }`), `'define_your_path_compare'` (`usesAi: true`, `costs: 1`), and all upcoming tools each have one entry with `id`, `usesAi`, `label`, `purpose`, `where`, `costs`, and `comingSoon`
- **AND** `WhatCreditsAreForCard.vue` excludes `'cv_score'` (`costs === 0`) so `/account/credits` displays the `8` priced tools

### Requirement: Admin AI requests dashboard, running summary percentiles, and margin calculation

`/admin/ai-requests` (linked from `AmI/NavBar.vue`, backed by `GET /api/admin/ai-usage`) SHALL require `verifyAdmin(event)` first (`Cache-Control: no-store`) and MUST compute figures from `ai_usage_summaries` (`'total'` and current UTC month) without reading `ai_usage_records` on page visits.

- For every tool (each `depth` of depth-priced tools, and each length band `'1-5'`, `'6-10'`, `'11-15'` plus `'extend'` of length-priced tools) in `TOOL_CREDIT_COSTS`, `/admin/ai-requests` SHALL display `"What it's for"` (`purpose`) and `"Where on the site"` (`where`) alongside this-month and total request counts, the share of charged credits that were free (welcome, goodwill) or bought, the average actual income per request (`incomeMinor`) and the margin on it, average cost, median and 90th-percentile cost (estimated from `costBuckets` on `ai_usage_summaries`), `"No AI cost"` for non-AI tools (`usesAi: false`), credit sale prices derived from `CREDIT_BUNDLES` (`10p` / `16.7p` in GBP; `13¢` / `23.3¢` in USD), and margin per request at cheapest and dearest credit prices (converting USD AI cost to GBP using `getLatestExchangeRate()` when available, or gracefully omitting GBP margin while preserving USD costs and US margins when ECB rates are unavailable; for `'extend'`, showing actual earned income vs AI cost without a single fixed credit price).

#### Scenario: Admin overview aggregates running totals, percentiles, and margins without reading raw records

- **WHEN** an admin requests `GET /api/admin/ai-usage`
- **THEN** the handler verifies `verifyAdmin(event)` first, reads only `ai_usage_summaries`, `consumer_tool_settings/credit_prices`, recent `history`, and `getLatestExchangeRate()`, and returns per-tool/depth and per-length-band (`1-5`, `6-10`, `11-15` and `extend`) rows carrying `purpose`, `where`, request counts, average/median/p90 cost, credit unit prices from `CREDIT_BUNDLES`, and margins (including `cv_score` with `$0` income, `define_your_path` with whole-credit margin and no AI cost, `define_your_path_compare` at its flat credit price, and each `define_your_path_dive` length band at its own credit price)

## ADDED Requirements

### Requirement: Tracked Sonnet 5.5 detailed path comparisons, paid rewrites, and `expectedCost` check

`define_your_path_compare` (`comingSoon: false` in `TOOL_CREDIT_COSTS`) SHALL invoke Anthropic exclusively through `callTrackedAi` (`server/utils/aiUsage.ts`) at `depth: 'base'` (`claude-sonnet-5-5`, `AI_DEPTH_MODELS.base`) for `country: account.country`, recording every initial comparison, paid rewrite, failure, and timeout in `ai_usage_records` and `ai_usage_summaries` (`define_your_path_compare__flat__<period>`, with `depth: 'base'` on the record).

- `POST /api/account/paths/compare` MUST resolve `cost = await getToolCreditCost('define_your_path_compare')` once at start (for both initial comparisons and `rewrite: true`), refuse `isPriceAboveExpected(cost, expectedCost)` with HTTP `409` (`reason: 'price-changed'`, `{ cost }`) before calling Anthropic or writing a job doc, and record `creditsCharged: cost` (with free/bought `allocations` income) ONLY when the validated comparison is committed; failed, timed-out, or invalid-output runs record `creditsCharged: 0`.

#### Scenario: Detailed comparison and paid rewrite record Sonnet 5.5 cost and charged credits

- **WHEN** a verified consumer completes an initial detailed comparison (`cost: 1`) and later rewrites it (`rewrite: true`, `cost: 1`)
- **THEN** `ai_usage_records` records two `define_your_path_compare` entries (`model: 'claude-sonnet-5-5'`, `depth: 'base'`, `creditsCharged: 1` each), aggregated under `define_your_path_compare__flat__total`

#### Scenario: Raised comparison price since page load returns 409 without calling AI

- **WHEN** the page showed `define_your_path_compare` at `1` credit, an admin price change takes effect at UK midnight raising it to `2`, and the user clicks compare or rewrite with `expectedCost: 1`
- **THEN** `POST /api/account/paths/compare` returns HTTP `409` (`reason: 'price-changed'`, `{ cost: 2 }`) without starting a job, calling Anthropic, or charging credits
