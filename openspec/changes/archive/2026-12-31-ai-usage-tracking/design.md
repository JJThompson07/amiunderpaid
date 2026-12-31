<!-- cspell:ignore Unlinkability -->

# Design: AI Usage & Cost Tracking + Editable Credit Prices (`ai-usage-tracking`)

## 1. Model Pricing Table (`shared/utils/aiPricing.ts`)

Prices are in USD per 1,000,000 tokens, verified against Anthropic's published pricing (`platform.claude.com`) on **`2026-12-31`**:

| Model ID (`AI_DEPTH_MODELS`) | Input / MTok | Output / MTok | Cache Write (5m) / MTok | Cache Write (1h) / MTok | Cache Read / MTok  |
| ---------------------------- | ------------ | ------------- | ----------------------- | ----------------------- | ------------------ |
| `claude-sonnet-5-5` (Base)   | `$2.00`      | `$10.00`      | `$2.50` (`1.25×`)       | `$4.00` (`2.0×`)        | `$0.10` (`0.05×`)  |
| `claude-opus-5-5` (Deeper)   | `$4.00`      | `$20.00`      | `$5.00` (`1.25×`)       | `$8.00` (`2.0×`)        | `$0.20` (`0.05×`)  |
| `claude-fable-5-2` (Deepest) | `$8.00`      | `$40.00`      | `$10.00` (`1.25×`)      | `$16.00` (`2.0×`)       | `$0.20` (`0.025×`) |

- Export `AI_MODEL_PRICING_CHECKED_AT = '2026-12-31'` and `AI_MODEL_PRICING: Readonly<Record<string, AiModelPrice>>`.
- `getModelPrice(model: string): AiModelPrice | null` returns `null` for an unknown model (never throws, never guesses).
- `extractAiTokenUsage(usage)` reads `input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_creation?.ephemeral_5m_input_tokens`, `cache_creation?.ephemeral_1h_input_tokens`, and `cache_read_input_tokens`. When `usage.cache_creation` is absent, all `cache_creation_input_tokens` are priced at the 5-minute TTL rate (matching `cache_control: { type: 'ephemeral' }` used in `readWithAi.ts` and `scoreReadWithAi.ts`).
- `computeAiCostUsd(model, usage): number | null` returns `null` when `getModelPrice(model)` is `null`, otherwise exact USD float rounded to 8 decimal places (no floating-point noise).

## 2. Single Action Catalog (`shared/utils/credits.ts`)

Extend `CREDIT_TOOL_IDS` and `TOOL_CREDIT_COSTS` as the **single source of truth** (no twin list):

- Add `'cv_score'` to `CREDIT_TOOL_IDS`.
- Extend `CreditTool` with:
  - `usesAi: boolean`
  - `label: string`
  - `costs: number | Record<AiDepth, number>` (`0` for free tools like `cv_score`; positive integer or `{ base, deeper, deepest }` for paid tools).
- Entries:
  - `cv_reread`: `usesAi: true`, `label: 'CV read'`, `costs: { base: 1, deeper: 2, deepest: 3 }`, `comingSoon: false`
  - `cv_score`: `usesAi: true`, `label: 'CV score read'`, `costs: 0`, `comingSoon: false`
  - `define_your_path`: `usesAi: false`, `label: 'Define Your Path unlock'`, `costs: 1`, `comingSoon: false`
  - `define_your_path_dive`: `usesAi: true`, `label: 'Define Your Path: path plan'`, `costs: 1`, `comingSoon: true`
  - `climb_job_title`: `usesAi: true`, `label: 'Climb the Ladder: job title'`, `costs: { base: 1, deeper: 2, deepest: 3 }`, `comingSoon: true`
  - `climb_job_advert`: `usesAi: true`, `label: 'Climb the Ladder: job advert'`, `costs: { base: 3, deeper: 4, deepest: 5 }`, `comingSoon: true`
  - `climb_interview_prep`: `usesAi: true`, `label: 'Climb the Ladder: interview prep'`, `costs: { base: 3, deeper: 4, deepest: 5 }`, `comingSoon: true`
  - `make_your_case`: `usesAi: true`, `label: 'Make Your Case'`, `costs: { base: 10, deeper: 12, deepest: 15 }`, `comingSoon: true`
- `WhatCreditsAreForCard.vue` filters `PRICED_CREDIT_TOOLS` (`costs !== 0`) so `/account/credits` keeps showing the exact 7 priced tools unchanged at launch.
- `creditUnitPrices(currency)` derives cheapest and dearest bundle price per credit directly from `CREDIT_BUNDLES` (`10p` & `16.67p` / `16.7p` for `GBP`; `12.99¢` / `13¢` & `23.3¢` / `23¢` for `USD`).
- `creditCostFor(toolId, depth?, overrides?)` resolves from `overrides[toolId]` when supplied, falling back to `TOOL_CREDIT_COSTS`.

## 3. Shared AI Wrapper, Retries & Non-Blocking Usage Recording (`server/utils/aiUsage.ts`)

### Why only the final SDK call can be seen

Inspecting `node_modules/@anthropic-ai/sdk/client.mjs` (`retryRequest`, lines 680–795): when `new Anthropic({ maxRetries: 1 })` receives a retryable failure (`429`, `5xx`, `529`, or connection timeout), the SDK cancels `response.body`, waits, and retries internally before resolving `messages.create(...)` with the final `Message` or throwing the final `APIError`. Intermediate failed attempts are neither returned nor exposed with `usage`, and Anthropic error responses carry no `usage`. Therefore, `callTrackedAi` records one outcome per logical call (`worked`, `failed`, or `timed_out`), capturing the final response's `usage` and the full elapsed `durationMs` across any SDK retry.

### Shared wrapper design

- `server/utils/aiUsage.ts` exports:
  1. `callTrackedAi<T>(options, parseAndCommit)`:
     - The **only** function in `server/**` allowed to invoke `client.messages.create(params)`.
     - Requires `toolId: CreditToolId`, `model: string`, `depth: AiDepth | null`, `country: ConsumerCountry`, `client: Pick<Anthropic, 'messages'>`, `params: MessageCreateParamsNonStreaming`, and optional `now`.
     - Measures `durationMs = Math.max(0, Date.now() - startedAt)`.
     - On `messages.create` error: classifies `APIConnectionTimeoutError` / `RequestTimeoutError` as `'timed_out'`, all other errors as `'failed'`, records `creditsCharged: 0`, `null` token counts and `costUsd: null` (unknown, not free), and rethrows via the caller's error mapper (or lets caller catch).
     - On `messages.create` success: extracts token counts and `costUsd = computeAiCostUsd(model, message.usage)`. Calls `parseAndCommit(message)` which validates output (`stop_reason === 'end_turn'`, schema check) and executes any atomic persistence / credit spend, returning `{ value: T, creditsCharged: number }`.
     - If `parseAndCommit` throws (invalid output, `402`, `403`, or DB failure), records `outcome: 'failed'`, `creditsCharged: 0`, **preserving the real `usage` tokens and `costUsd`** Anthropic billed, and rethrows.
     - If `parseAndCommit` returns `{ value, creditsCharged }`, records `outcome: 'worked'`, `creditsCharged`, tokens, and `costUsd`.
  2. `recordToolUsageQuietly(record, { db? })`:
     - **E2E skip (`CODE_STANDARDS.md` §10):** `if (process.env.E2E === 'true') return;` at the top so e2e builds (which carry production credentials) never write to production `ai_usage_records` or `ai_usage_summaries`.
     - **Non-blocking & non-failing:** builds a Firestore `WriteBatch` committing:
       - `ai_usage_records/{autoId}` (random doc id)
       - `ai_usage_summaries/{summaryId(toolId, depth, month)}` (`set(..., { merge: true })` with `FieldValue.increment`)
       - `ai_usage_summaries/{summaryId(toolId, depth, 'total')}` (`set(..., { merge: true })` with `FieldValue.increment`)
     - Runs inside `try { ... } catch (err) { console.error('AI usage record failed:', redactCredentials(...)); }`.
     - **Awaited with a cap, not `waitUntil`:** the batch is awaited with a `1500 ms` cap (`Promise.race`), after which the request carries on and the late write is left to finish or fail on its own. `event.waitUntil` is not used: Nitro's Vercel entry (`nitropack/dist/presets/vercel/runtime/vercel.mjs`) passes no `waitUntil` to h3, so a promise left after the response can be frozen with the function (31 Dec 2026 pre-flight; the 6d-3 dive will check `@vercel/functions` on a preview deploy). One small batch after an AI call of several seconds adds little.

### Call-site wiring

1. `readCvWithAi` (`server/utils/cv/readWithAi.ts`):
   - Accepts optional `{ client, now, country, commit }` in its options argument.
   - `server/api/account/cv/read.post.ts` resolves `cost = isFreeRead ? 0 : await getToolCreditCost('cv_reread', depth)` **before** the balance check and refuses with `409` when `cost` is above the body's `expectedCost` (§8), and passes `country: profile.country` and `commit` (running `claimFreeCvReadAndSaveResult` or `spendCreditsAndSaveCvRead` with that exact `cost` and returning `creditsCharged`).
2. `scoreReadWithAi` (`server/utils/cv/scoreReadWithAi.ts`):
   - Accepts optional `{ client, now, country }` and calls `callTrackedAi` with `toolId: 'cv_score'`, `depth: 'base'`, `creditsCharged: 0`.
   - `scoreProfile` (`server/utils/cv/scoreVersion.ts`) passes `country: args.account.country ?? 'uk'` when calling `readScoring` (and skips `scoreReadWithAi` when `args.previous?.hash === hash`, so unchanged-hash cache hits write no AI record).
3. `unlockConsumerPaths` (`server/utils/consumer/paths.ts`):
   - Resolves `const cost = await getToolCreditCost('define_your_path', null, { db, now })` **before** `db.runTransaction(...)`.
   - On transaction commit: if `alreadyUnlocked` is `true`, skips recording (idempotent no-op); if `free_from_tree`, records `creditsCharged: 0`; if `paid`, records `creditsCharged: cost` — via `recordToolUsageQuietly` with `usesAi: false`, `model: null`, `depth: null`, null token/cost fields, `outcome: 'worked'`, `country: account.country`.

## 4. Unlinkability, Collection Schema & Summary Percentiles

### `ai_usage_records/{autoId}`

- Contains **no** `uid`, `email`, `displayName`, `targetId`, `cvId`, `socCode`, `ip`, or CV/profile text.
- **Month only:** `month` (`YYYY-MM`, UTC) is the only time stored. With few users an hour or a day could be matched to a `credit_ledger` or `saved_cvs` timestamp, which would make the figures linkable to a person.
- **Free or bought:** `creditsFromFree`, `creditsBought` and `incomeMinor` (`{ GBP, USD }`) come from the spend's `allocations` (`writeCreditSpend` in `server/utils/consumer/credits.ts` already writes them on the ledger entry): each `purchase` allocation earns its bundle's `amountMinor / credits` in the bundle's currency, and a `free` one (welcome, goodwill) earns nothing. The summaries add them up, so the admin page shows what requests actually earned beside the bundle-price margins.
- **Unknown cost:** a call that failed or timed out before `usage` came back stores `null` tokens and `costUsd`, so it adds to `count` and the outcome counts but not to `costCount`, the averages or `costBuckets`.
- Non-AI records (`usesAi: false`) omit/null `model`, `depth`, `inputTokens`, `outputTokens`, `cacheWriteTokens`, `cacheReadTokens`, `costUsd`, and `pricingCheckedAt`.

### `ai_usage_summaries/{toolId}__{depthOrFlat}__{period}`

- `period` is either `'total'` or `'YYYY-MM'` (UTC).
- Updated atomically via `FieldValue.increment(...)` in the same `WriteBatch` as `ai_usage_records` (zero reads before write, zero transaction contention):
  - `toolId`, `depth` (`AiDepth | null`), `period`, `month` (`string | null`)
  - `count`, `workedCount`, `failedCount`, `timedOutCount`, `paidCount`, `creditsSum`, `creditsFromFreeSum`, `creditsBoughtSum`, `incomeMinorSum.GBP`, `incomeMinorSum.USD`, `durationSumMs`
  - For AI uses with known price: `costCount`, `costSumUsd`, `inputTokensSum`, `outputTokensSum`, `cacheWriteTokensSum`, `cacheReadTokensSum`
  - **Sparse cost histogram (`costBuckets`):** fixed `COST_BUCKET_BOUNDS_USD` (~47 edges from `$0` to `$5+`: `$0.001` steps up to `$0.01`, `$0.005` up to `$0.05`, `$0.01` up to `$0.20`, `$0.05` up to `$0.50`, then `$0.60, $0.80, $1.00, $1.50, $2.00, $5.00, +Inf`). Each record increments `costBuckets.<index>` by `1`.
- Pure helper `percentileFromCostBuckets(buckets, quantile)` in `shared/utils/aiUsage.ts` computes median (`0.5`) and `p90` (`0.9`) directly from the ~47-bucket summary with zero `ai_usage_records` reads!

## 5. Editable Credit Prices (`consumer_tool_settings/credit_prices`) & Caching

- **Firestore document:** `consumer_tool_settings/credit_prices` (server-only in `firestore.rules`, covered by `match /consumer_tool_settings/{id} { allow read, write: if false; match /{document=**} { allow read, write: if false; } }`):
  ```ts
  type StoredToolCreditPrice = {
    costs: number | Record<AiDepth, number>;
    /** A saved change, from the next midnight UK time after the save (Josh, 31 Dec 2026). */
    pending?: { costs: number | Record<AiDepth, number>; from: string } | null;
    promo?: { costs: number | Record<AiDepth, number>; endsAt: string } | null;
  };
  type StoredCreditPricesDoc = {
    prices: Partial<Record<CreditToolId, StoredToolCreditPrice>>;
    updatedAt: string;
    updatedByUid: string;
    updatedByEmail: string | null;
  };
  ```
- **Defaults & shape:** Missing doc, missing tool key, or missing depth key falls back to `TOOL_CREDIT_COSTS`. Keeping `costs` nested inside `{ costs, promo? }` allows future promotional prices with an end date (`BACKLOG.md`) without migrating prices.
- **Caching (`server/utils/consumer/creditPrices.ts`):** `getToolCreditPrices()` uses `singleFlight` + a `60_000 ms` in-memory TTL cache (and `clearToolCreditPricesCache()` called immediately after admin save and in tests). Firestore read errors throw (`503`) rather than caching or silently falling back to stale defaults.
- **Client propagation:**
  - `GET /api/account/credits` attaches `toolCosts` (from `getToolCreditPrices()`).
  - `useConsumerCredits()` exposes `toolCosts` and `costFor(toolId, depth?)` (defaulting to `TOOL_CREDIT_COSTS` before load or when omitted by legacy mocks).
  - `WhatCreditsAreForCard.vue`, `CvReadPanel.vue` (receiving `costs` from `CvUpload.vue` / `SavedCvDetail.vue`), and `app/pages/account/paths.vue` read live prices from `useConsumerCredits()`, and `paths.vue` / `cvs.vue` / `CvUpload.vue` call `loadCredits(true)` on mount (matching `credits.vue`, `index.vue`, `settings.vue`) so client navigation sees fresh prices.
- **History:** Every admin price update runs in a Firestore transaction on `consumer_tool_settings/credit_prices`, computes changed `{ toolId, depth, previousCost, newCost }[]`, preserves any existing `promo` field, and creates `consumer_tool_settings/credit_prices/history/{autoId}` with `{ changedAt, adminUid, adminEmail, changes }`.

## 6. Static Enforcement Test (`server/utils/tests/aiUsageEnforcement.spec.ts`)

Walks all non-test `.ts` files under `server/` (skipping `tests/` directories and `*.spec.ts`):

1. Asserts `.messages.create(` appears **only** in `server/utils/aiUsage.ts`.
2. Finds every file calling `writeCreditSpend(` (outside `server/utils/consumer/credits.ts`):
   - Extracts every `toolId: '...'` literal and asserts it exists in `CREDIT_TOOL_IDS`.
   - Asserts the file (or its caller, e.g. `server/api/account/cv/read.post.ts` for `saved.ts`) imports and invokes either `callTrackedAi` (directly or via `readCvWithAi` / `scoreReadWithAi`) or `recordToolUsageQuietly`.
3. Asserts `CREDIT_TOOL_IDS` and `TOOL_CREDIT_COSTS` match 1-to-1 and every non-`comingSoon` tool in `TOOL_CREDIT_COSTS` is accounted for in `server/`.

## 7. Admin UI (`/admin/ai-requests`)

- Route: `app/pages/admin/ai-requests.vue` (`definePageMeta({ middleware: 'admin' })`), linked from `app/components/AmI/NavBar.vue` (`t('navbar.ai-requests')`).
- Fetches `GET /api/admin/ai-usage` via `useAdminFetch()`.
- Dynamically renders rows from `response.rows` (generated server-side from `TOOL_CREDIT_COSTS` + `AI_DEPTHS`): changing `TOOL_CREDIT_COSTS` updates the admin table, editor, and totals with zero page edits.
- Displays: summary totals (this month / all time requests & AI spend, pricing verified date, bundle sale prices `10p` / `16.7p` and `13¢` / `23.3¢`), per-tool/depth table (requests, outcomes, avg / median / p90 AI cost in USD or `"No AI cost"`, UK & US margins at cheapest & dearest bundle prices, inline integer `>= 1` price inputs for priced tools), Save button (`PATCH /api/admin/ai-usage/prices`) with explicit error alert on failure, and recent price-change history table.

## 8. Never Charging More Than the Page Showed

A price can still change while a page is open: one loaded before midnight UK time and clicked after a pending price starts (§9). Every charging request sends `expectedCost`, the price the page showed. The server works the price out itself as before and compares: a current price above `expectedCost` is refused with `409` (`"The price has changed."`) before the AI call or the charge; the same or lower is charged at the current price. A missing `expectedCost` is refused the same way, so an old open page can't be charged a raised price. The pages (`CvReadPanel.vue` through `CvUpload.vue` / `SavedCvDetail.vue`, and `app/pages/account/paths.vue`) send it, and on `409` reload prices with `loadCredits(true)` and show the new figure. `expectedCost` is only compared, never charged (CODE_STANDARDS §9: the server never takes a price from a request).

## 9. Price Changes Start the Next Day

A save writes the tool's `pending` price with `from` set to the next `00:00` in `Europe/London` after the save (computed with `Intl`, so it's right either side of the clock change); `costs` stays as it is. `resolveToolCosts(doc, now)` uses `pending.costs` once `now >= pending.from`, so the switch needs no cron, and the 60 s cache keeps the raw doc so a cached copy still switches on time. The next save after `from` folds the old `pending` into `costs` in the same transaction. Until `from` the admin page shows both prices and offers Cancel. History entries carry `effectiveFrom`. The `409` check (§8) remains for a page loaded before midnight and clicked after it. The same `{ costs, from }` shape is what a later promotional price (`BACKLOG.md`) can add an end date to.
