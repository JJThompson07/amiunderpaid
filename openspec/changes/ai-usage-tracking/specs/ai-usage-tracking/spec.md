<!-- cspell:ignore Unlinkability unlinkable -->

## ADDED Requirements

### Requirement: Single shared action catalog driving usage tracking and admin UI

`CREDIT_TOOL_IDS` and `TOOL_CREDIT_COSTS` in `shared/utils/credits.ts` SHALL serve as the single catalog of every action that calls the AI or charges credits, with no duplicate tool list elsewhere. Each entry MUST declare `id`, `usesAi: boolean`, `label: string`, `costs: number | Record<AiDepth, number>` (`0` for free AI actions such as `'cv_score'`), and `comingSoon: boolean`. Both `/admin/ai-requests` and the editable price settings MUST build their rows and totals directly from `TOOL_CREDIT_COSTS` so adding a new tool entry surfaces it automatically without editing page code, while `WhatCreditsAreForCard.vue` renders only priced entries (`costs !== 0`).

#### Scenario: Action catalog covers paid AI, free AI, and charged non-AI actions in one list

- **WHEN** `TOOL_CREDIT_COSTS` is inspected
- **THEN** `'cv_reread'` (`usesAi: true`, `{ base: 1, deeper: 2, deepest: 3 }`), `'cv_score'` (`usesAi: true`, `costs: 0`), `'define_your_path'` (`usesAi: false`, `costs: 1`), and all upcoming tools each have one entry with `id`, `usesAi`, `label`, `costs`, and `comingSoon`
- **AND** `WhatCreditsAreForCard.vue` excludes `'cv_score'` (`costs === 0`) so `/account/credits` continues displaying the 7 priced tools unchanged

### Requirement: Model pricing table and immutable per-record cost calculation

`shared/utils/aiPricing.ts` SHALL store Anthropic's published USD prices per million tokens (`inputPerMTok`, `outputPerMTok`, `cacheWrite5mPerMTok`, `cacheWrite1hPerMTok`, `cacheReadPerMTok`) for every configured model (`claude-sonnet-5-5`, `claude-opus-5-5`, `claude-fable-5-2`) alongside `AI_MODEL_PRICING_CHECKED_AT` (`'2026-12-31'`).

- `getModelPrice(model)` MUST return `null` for an unknown model without throwing or guessing a fallback rate.
- `computeAiCostUsd(model, usage)` MUST compute cost from `input_tokens`, `output_tokens`, `cache_creation` (`ephemeral_5m_input_tokens` and `ephemeral_1h_input_tokens`, falling back to `cache_creation_input_tokens` at the 5m rate when `cache_creation` is absent), and `cache_read_input_tokens`, returning `null` for an unknown model.
- Each stored usage record MUST keep the `costUsd` and `pricingCheckedAt` computed when it was created so later price table updates never alter historical records.

#### Scenario: Cost is computed accurately across input, output, cache write, and cache read tokens

- **WHEN** `computeAiCostUsd` evaluates `claude-sonnet-5-5` with `1000` input, `500` output, `2000` 5-minute cache write, and `10000` cache read tokens
- **THEN** it computes `(1000 * 2 + 500 * 10 + 2000 * 2.5 + 10000 * 0.1) / 1_000_000` (`$0.013`)

#### Scenario: Unknown model returns null without failing

- **WHEN** `getModelPrice('claude-unknown-9')` or `computeAiCostUsd('claude-unknown-9', usage)` is called
- **THEN** both return `null` without throwing

### Requirement: Shared AI wrapper, unlinkable server-only records, and E2E skip

`server/utils/aiUsage.ts` MUST be the sole module in `server/**` invoking Anthropic `messages.create`, via `callTrackedAi(...)`, and MUST record every AI and non-AI tool use via `recordToolUsageQuietly(...)` into server-only Firestore collections `ai_usage_records` and `ai_usage_summaries` (both `allow read, write: if false;` in `firestore.rules`, verified by `tests/firestore.spec.ts`).

- **Fields per record:** `toolId`, `usesAi`, `model` (`null` when `!usesAi`), `depth` (`AiDepth | null`), `inputTokens`, `outputTokens`, `cacheWriteTokens`, `cacheReadTokens` (all `null` when `!usesAi`, `0` on pre-response AI errors), `costUsd` (`null` when `!usesAi` or unknown model), `pricingCheckedAt` (`null` when `!usesAi` or unknown model), `durationMs`, `outcome` (`'worked' | 'failed' | 'timed_out'`), `creditsCharged` (`0` for free reads, `cv_score`, `free_from_tree`, or any failed/timed-out call), `creditsFromFree` and `creditsBought` (how the charged credits split between the free pool and bought bundles, from the spend's ledger `allocations`), `incomeMinor` (`{ GBP, USD }`: what the bought credits actually earned, each allocation's bundle price per credit, before tax; `0` when all were free), `country` (`'uk' | 'usa'`), and `month` (`YYYY-MM` UTC).
- **Unknown cost is null, not zero:** a call that failed or timed out before Anthropic returned `usage` stores `null` tokens, `costUsd` and `pricingCheckedAt`. It counts as a request and in the outcome counts, never in the average, median or 90th-percentile cost.
- **Unlinkability:** Records MUST NOT store CV text, profile text, display/real names, email, `uid`, `targetId`/`cvId`, `socCode`, IP address, or any time finer than the UTC month (`month` only): with few users an hour or a day can be matched to a `credit_ledger` entry, and the privacy policy calls these figures anonymous.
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

### Requirement: Static enforcement test for AI calls and credit spends

`server/utils/tests/aiUsageEnforcement.spec.ts` MUST scan all non-test `.ts` files under `server/` and fail the test suite if:

- any file other than `server/utils/aiUsage.ts` contains `.messages.create(`;
- any caller of `writeCreditSpend(` (outside `server/utils/consumer/credits.ts`) does not record its uses via `server/utils/aiUsage.ts` (directly or through its tracked AI wrapper) or passes a `toolId` literal missing from `CREDIT_TOOL_IDS`;
- `CREDIT_TOOL_IDS` and `TOOL_CREDIT_COSTS` do not match 1-to-1.

#### Scenario: Enforcement test catches an untracked AI call or spend caller

- **WHEN** `server/utils/tests/aiUsageEnforcement.spec.ts` runs against `server/`
- **THEN** `server/utils/aiUsage.ts` is the sole file calling `.messages.create(`, every `writeCreditSpend` caller is backed by `aiUsage.ts` tracking, and every `toolId` exists in `TOOL_CREDIT_COSTS`

### Requirement: Admin AI requests dashboard, running summary percentiles, and margin calculation

`/admin/ai-requests` (linked from `AmI/NavBar.vue`, backed by `GET /api/admin/ai-usage`) SHALL require `verifyAdmin(event)` first (`Cache-Control: no-store`) and MUST compute figures from `ai_usage_summaries` (`'total'` and current UTC month) without reading `ai_usage_records` on page visits.

- For every tool (and each `depth` of depth-priced tools) in `TOOL_CREDIT_COSTS`, `/admin/ai-requests` SHALL display this-month and total request counts, the share of charged credits that were free (welcome, goodwill) or bought, the average actual income per request (`incomeMinor`) and the margin on it, average cost, median and 90th-percentile cost (estimated from `costBuckets` on `ai_usage_summaries`), `"No AI cost"` for non-AI tools (`usesAi: false`), credit sale prices derived from `CREDIT_BUNDLES` (`10p` / `16.7p` in GBP; `13¢` / `23.3¢` in USD), and margin per request at cheapest and dearest credit prices (converting USD AI cost to GBP using `getLatestExchangeRate()` when available, or gracefully omitting GBP margin while preserving USD costs and US margins when ECB rates are unavailable).

#### Scenario: Admin overview aggregates running totals, percentiles, and margins without reading raw records

- **WHEN** an admin requests `GET /api/admin/ai-usage`
- **THEN** the handler verifies `verifyAdmin(event)` first, reads only `ai_usage_summaries`, `consumer_tool_settings/credit_prices`, recent `history`, and `getLatestExchangeRate()`, and returns per-tool/depth request counts, average/median/p90 cost, credit unit prices from `CREDIT_BUNDLES`, and margins (including `cv_score` with `$0` income and `define_your_path` with whole-credit margin and no AI cost)

### Requirement: Editable server-side tool credit prices with caching and audit history

Server-side credit prices SHALL live in `consumer_tool_settings/credit_prices` (`{ prices: Partial<Record<CreditToolId, { costs, promo? }>> }`, defaulting any missing doc, tool, or depth field to `TOOL_CREDIT_COSTS`), cached on the server for `60` seconds via `singleFlight` (`server/utils/consumer/creditPrices.ts`), and editable by admins via `PATCH /api/admin/ai-usage/prices` (`verifyAdmin(event)` first).

- Allowed values MUST be whole integers `>= 1` (flat for flat-priced tools, per depth for depth-priced tools); free tools (`costs === 0`) and invalid values MUST be rejected with HTTP `400`, and failed saves MUST display an error message on `/admin/ai-requests`.
- Every price update MUST preserve any existing `promo` field per tool, clear the server price cache immediately, and atomically append a `consumer_tool_settings/credit_prices/history/{id}` entry recording `changedAt`, `adminUid`, `adminEmail`, and `{ toolId, depth, previousCost, newCost }[]`.

#### Scenario: Admin updates a credit price, records history, and failed saves report errors

- **WHEN** an admin submits `{ prices: { cv_reread: { base: 1, deeper: 3, deepest: 3 } } }` to `PATCH /api/admin/ai-usage/prices`
- **THEN** `consumer_tool_settings/credit_prices` updates `cv_reread.costs.deeper` to `3` (preserving any `promo`), clears the server cache, and writes a history doc naming the admin and `{ toolId: 'cv_reread', depth: 'deeper', previousCost: 2, newCost: 3 }`
- **AND WHEN** a non-integer, `0`, negative number, or free tool id is submitted, or the save fails
- **THEN** the server returns `400` (or `503` on failure) without writing history, and `/admin/ai-requests` displays an alert error

### Requirement: A request is never charged more than the price the page showed

Every credit-charging request (`POST /api/account/cv/read`, `POST /api/account/paths/unlock`, and every later tool) MUST send the price its page showed (`expectedCost`). The server still decides the price itself (`getToolCreditCost`, never the request's figure, CODE_STANDARDS §9). When the current price is higher than `expectedCost`, it MUST refuse with HTTP `409` (`"The price has changed."`) before calling the AI or charging, and the page MUST reload the prices and show the new one, so the person chooses again. When the current price is the same or lower, it charges the current price. A request with no `expectedCost` (an old open page) is refused with `409` the same way.

#### Scenario: A price raised while the page was open is not charged

- **WHEN** the page showed `cv_reread` Deeper at `2` credits, an admin then raises it to `3`, and the person clicks Read
- **THEN** `POST /api/account/cv/read` with `expectedCost: 2` returns `409` without calling Anthropic or charging, and the panel shows `3 credits` after reloading the prices

#### Scenario: A price lowered while the page was open charges the lower price

- **WHEN** the page showed `define_your_path` at `2` credits and an admin lowers it to `1` before the click
- **THEN** the unlock charges `1` credit
