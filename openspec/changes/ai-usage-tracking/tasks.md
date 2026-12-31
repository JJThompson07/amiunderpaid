<!-- cspell:ignore unlinkable -->

# Tasks: AI Usage & Cost Tracking + Editable Credit Prices (`ai-usage-tracking`)

## 1. Shared Pricing, Catalog & Usage Types (`shared/utils/`)

- [x] 1.1 Create `shared/utils/aiPricing.ts` with `AI_MODEL_PRICING_CHECKED_AT = '2026-12-31'`, `AI_MODEL_PRICING` (`claude-sonnet-5-5`, `claude-opus-5-5`, `claude-fable-5-2` input, output, 5m/1h cache write, and cache read USD per MTok from Anthropic's published pricing), `getModelPrice(model)` (returning `null` for unknown models), `extractAiTokenUsage(usage)`, and `computeAiCostUsd(model, usage)`.
  - Add `shared/utils/tests/aiPricing.spec.ts` (`>= 80%` per-file coverage) covering all three models, 5m vs 1h cache writes, cache reads, missing `cache_creation` fallback, and unknown model returning `null`.
- [x] 1.2 Extend `shared/utils/credits.ts`:
  - Add `'cv_score'` to `CREDIT_TOOL_IDS` and `TOOL_CREDIT_COSTS` (`usesAi: true`, `label: 'CV score read'`, `costs: 0`, `comingSoon: false`).
  - Add `usesAi: boolean` and `label: string` to every entry in `TOOL_CREDIT_COSTS` (`define_your_path` has `usesAi: false`; all CV/Climb/Case/Dive tools have `usesAi: true`).
  - Export `ToolCreditCostMap`, `DEFAULT_TOOL_COSTS`, `PRICED_CREDIT_TOOLS` (filtering out `costs === 0`), `resolveToolCosts(overrides?)`, `creditCostFor(toolId, depth?, overrides?)`, `toolCostAtDepth(tool, depth, overrides?)`, and `creditUnitPrices(currency)` (deriving cheapest/dearest minor units per credit from `CREDIT_BUNDLES`).
  - Update `shared/utils/tests/credits.spec.ts` (`>= 80%` per-file coverage) covering `cv_score` free pricing, `usesAi` / `label` fields, `resolveToolCosts`, `creditCostFor` with overrides, and `creditUnitPrices('GBP' | 'USD')`.
- [x] 1.3 Create `shared/utils/aiUsage.ts` defining shared usage types (`AiUsageOutcome`, `AiUsageRecord`, `AiUsageSummaryDoc`, `ToolCreditPriceHistoryEntry`, `AdminAiUsageRow`, `AdminAiUsageResponse`, `UpdateCreditPricesRequest`), `COST_BUCKET_BOUNDS_USD`, `costBucketIndex(costUsd)`, `percentileFromCostBuckets(buckets, quantile)`, and `validateCreditPriceUpdates(body, tools)` (validating whole integers `>= 1`, rejecting free tools, unknown tools, and flat/depth shape mismatches).
  - Add `shared/utils/tests/aiUsage.spec.ts` (`>= 80%` per-file coverage) covering bucket mapping, median/p90 estimation, and price update validation.

## 2. Server AI Wrapper, Usage Recording & Editable Settings (`server/utils/`)

- [x] 2.1 Create `server/utils/aiUsage.ts`:
  - Implement `AI_USAGE_RECORDS_COLLECTION = 'ai_usage_records'` and `AI_USAGE_SUMMARIES_COLLECTION = 'ai_usage_summaries'`.
  - Implement `monthUtc(date)` (`YYYY-MM`, the only time stored), `summaryDocId(toolId, depth, period)`, `recordToolUsageQuietly(input, deps)` (skipping when `process.env.E2E === 'true'`, batch-writing `ai_usage_records` + monthly & `'total'` `ai_usage_summaries` via `FieldValue.increment`, awaited with a `1500 ms` cap and never through `event.waitUntil` (design §3), catching & logging failures via `redactCredentials`).
  - Implement `incomeFromAllocations(allocations, purchases)`: `creditsFromFree`, `creditsBought` and `incomeMinor` (`{ GBP, USD }`) from a spend's ledger `allocations` (design §4).
  - Implement `callTrackedAi(options, parseAndCommit)` as the **only** `messages.create` caller in `server/**`, measuring `durationMs`, extracting usage/cost via `shared/utils/aiPricing.ts`, classifying `'worked' | 'failed' | 'timed_out'` (preserving real token usage/cost even when `parseAndCommit` rejects invalid output or fails credit commit, with `creditsCharged: 0`), and recording via `recordToolUsageQuietly`.
  - Add `server/utils/tests/aiUsage.spec.ts` (`>= 80%` per-file coverage) testing: cost calculation from usage, every outcome (`worked`, `failed`, `timed_out`, invalid output / commit failure preserving tokens with `0` credits), non-AI recording, failed Firestore write not breaking the read, a slow write cut off at the cap, `process.env.E2E === 'true'` skip, `null` cost on a failure before `usage` (kept out of the averages), income from free and bought allocations, and unlinkable payload (no uid/email/CV text, month only).
- [x] 2.2 Create `server/utils/consumer/creditPrices.ts`:
  - Implement `CONSUMER_TOOL_SETTINGS_COLLECTION = 'consumer_tool_settings'`, `CREDIT_PRICES_DOC_ID = 'credit_prices'`, `CREDIT_PRICES_HISTORY_SUBCOLLECTION = 'history'`, `CREDIT_PRICES_CACHE_TTL_MS = 60_000`.
  - Implement `getToolCreditPrices({ db, now })` using `singleFlight` + 60s cache, merging `consumer_tool_settings/credit_prices` with `TOOL_CREDIT_COSTS` defaults when the doc or any tool/depth field is missing (and never caching Firestore read errors).
  - Implement `getToolCreditCost(toolId, depth?, opts)` and `clearToolCreditPricesCache()`.
  - Implement next-day prices (design §9): `nextUkMidnight(now)` (`Europe/London`, both sides of the clock change), `resolveToolCosts(doc, now)` using `pending` once `now >= from`, the cache holding the raw doc, folding a started `pending` into `costs` on the next save, and `cancelPendingToolCreditPrice(toolId, admin, { db, now })`.
  - Implement `updateToolCreditPrices(body, admin, { db, now })` inside a Firestore transaction, writing `pending` (never `costs` directly): validates integer `>= 1` values, preserves any existing `promo` field per tool, computes `{ toolId, depth, previousCost, newCost }[]`, writes `history` with `adminUid`, `adminEmail`, `changedAt`, and `changes`, and clears the cache.
  - Add `server/utils/consumer/tests/creditPrices.spec.ts` (`>= 80%` per-file coverage) covering a save applying only from the next UK midnight (including the clock-change nights), a cached doc switching at midnight, cancelling and editing a pending price, defaults when doc/fields missing, 60s cache hit & expiry, cache error non-caching, validation errors, `promo` preservation, and transactional update + history logging.

## 3. Wire AI Calls, Credit Spends & Enforcement Test (`server/`)

- [x] 3.1 Update `readCvWithAi` (`server/utils/cv/readWithAi.ts`) and `POST /api/account/cv/read` (`server/api/account/cv/read.post.ts`):
  - Replace direct `reader.messages.create` in `readCvWithAi` with `callTrackedAi` (`toolId: 'cv_reread'`), accepting `{ client, now, country, commit }` options while keeping `Promise<CvReadData>` return type.
  - In `read.post.ts`, resolve `cost = isFreeRead ? 0 : await getToolCreditCost('cv_reread', depth)` once before the balance check, refuse with `409` (`"The price has changed."`) before the AI call when `cost` is above the body's `expectedCost` or it's missing (design §8), and pass `country: profile.country` and `commit` (calling `claimFreeCvReadAndSaveResult` or `spendCreditsAndSaveCvRead` with that exact `cost`) to `readCvWithAi`.
  - Update `server/utils/cv/tests/readWithAi.spec.ts` and `server/api/account/cv/tests/read.spec.ts` (`>= 80%` per-file coverage) verifying recorded usage on free/paid/failed/timed-out reads, an in-flight price change not altering the request's starting `cost`, and `409` with no AI call when the price is above `expectedCost` (and the lower price charged when below).
- [x] 3.2 Update `scoreReadWithAi` (`server/utils/cv/scoreReadWithAi.ts`) and `scoreProfile` (`server/utils/cv/scoreVersion.ts`):
  - Replace direct `reader.messages.create` in `scoreReadWithAi` with `callTrackedAi` (`toolId: 'cv_score'`, `depth: 'base'`, `creditsCharged: 0`), accepting `{ client, now, country }`.
  - Pass `country: args.account.country ?? 'uk'` from `scoreProfile` into `readScoring` (no AI call or usage record on unchanged-hash cache hits).
  - Update `server/utils/cv/tests/scoreReadWithAi.spec.ts` and `server/utils/cv/tests/scoreVersion.spec.ts` (`>= 80%` per-file coverage).
- [x] 3.3 Update `unlockConsumerPaths` (`server/utils/consumer/paths.ts`) and `POST /api/account/paths/unlock` (`server/api/account/paths/unlock.post.ts`):
  - Resolve `cost = await getToolCreditCost('define_your_path', null, { db, now })` once before `db.runTransaction(...)`, and refuse with `409` when it's above the body's `expectedCost` or that's missing (design §8; the body is no longer ignored).
  - Record non-AI uses via `recordToolUsageQuietly` (`usesAi: false`, `creditsCharged: cost` for paid unlock, `0` for `free_from_tree`, skipping `alreadyUnlocked` retries).
  - Update `server/utils/consumer/tests/paths.spec.ts` and `server/api/account/tests/paths.spec.ts` (`>= 80%` per-file coverage).
- [x] 3.4 Update `getConsumerCredits` (`server/utils/consumer/credits.ts` & `server/api/account/credits/index.get.ts`) to include `toolCosts` from `getToolCreditPrices()`; update `server/utils/consumer/tests/credits.spec.ts` and `server/api/account/credits/tests/credits.spec.ts` (`>= 80%`).
- [x] 3.5 Create `server/utils/tests/aiUsageEnforcement.spec.ts` scanning all non-test `.ts` files under `server/`:
  - Fails if any file other than `server/utils/aiUsage.ts` calls `.messages.create(`.
  - Fails if any `writeCreditSpend(` caller file (outside `credits.ts`) lacks usage recording via `server/utils/aiUsage.ts` (directly or via `readCvWithAi`) or passes a `toolId` absent from `CREDIT_TOOL_IDS`.
  - Fails if `CREDIT_TOOL_IDS` and `TOOL_CREDIT_COSTS` diverge.

## 4. Admin API Endpoints, Security Rules & Rules Tests (`server/api/admin/ai-usage/`, `firestore.rules`, `tests/`)

- [x] 4.1 Create `server/api/admin/ai-usage/index.get.ts` (`await verifyAdmin(event)` first, `Cache-Control: no-store`):
  - Reads `ai_usage_summaries` for `'total'` and current UTC month (never reads `ai_usage_records`), `getToolCreditPrices()`, recent `consumer_tool_settings/credit_prices/history` (`limit(50)`), and `getLatestExchangeRate()` (falling back to `usdPerGbp: null` if unavailable).
  - Builds rows dynamically from `TOOL_CREDIT_COSTS` (`AI_DEPTHS` for depth-priced tools, single row for flat/free tools) with sums, averages, median, p90, and `creditUnitPrices` from `CREDIT_BUNDLES`.
- [x] 4.2 Create `server/api/admin/ai-usage/prices.patch.ts` (`await verifyAdmin(event)` first, resolving admin email via `getAuth(useAdminApp()).getUser(uid)` with `null` fallback):
  - Calls `updateToolCreditPrices(...)`, returning `400` on invalid values and opaque `503` on unexpected failures.
- [x] 4.3 Add unit tests in `server/api/admin/ai-usage/tests/ai-usage.spec.ts` (`>= 80%` per-file coverage) covering `verifyAdmin` gating, summary aggregation, ECB fallback, price update validation & history, and verify `server/api/admin/tests/handlers-verify-admin.spec.ts` passes.
- [x] 4.4 Update `firestore.rules` adding `allow read, write: if false;` for `ai_usage_records/{id}`, `ai_usage_summaries/{id}`, and `consumer_tool_settings/{id}` (with `{document=**}`), and add deny-all tests for signed-out, regular user, and admin contexts in `tests/firestore.spec.ts`.

## 5. Client Price Display, Admin Page & Privacy Policy (`app/`, `i18n/`, `e2e/`)

- [x] 5.1 Update `app/composables/useConsumerCredits.ts` to expose `toolCosts` and `costFor(toolId, depth?)` (falling back to `DEFAULT_TOOL_COSTS` when absent), and update `app/composables/tests/useConsumerCredits.spec.ts` (`>= 80%` per-file coverage).
- [x] 5.2 Update price displays to read live `toolCosts` without changing launch appearance:
  - `app/components/Account/Credits/WhatCreditsAreForCard.vue`: iterate `PRICED_CREDIT_TOOLS` and display live `toolCostAtDepth(tool, depth, toolCosts)`.
  - `app/components/Account/CvReadPanel.vue`: accept optional `costs` prop (`Record<AiDepth, number> | null`), defaulting to `creditCostFor('cv_reread', option)`; update `app/components/Account/CvUpload.vue`, `app/components/Account/SavedCvDetail.vue`, and `app/pages/account/cvs.vue` (`loadCredits(true)`) to pass live `toolCosts.cv_reread`; verify `app/components/Account/tests/CvReadPanel.spec.ts`.
  - `app/pages/account/paths.vue`: replace constant `UNLOCK_COST` with `costFor('define_your_path')` and call `loadCredits(true)` on mount.
  - Every charging request sends `expectedCost` (the price shown); on `409` the page reloads prices with `loadCredits(true)` and shows the new one with `[JOSH_WORDING: The price has changed. It's now {cost} credits.]` in both locales (design §8).
- [x] 5.3 Create `app/pages/admin/ai-requests.vue` (`middleware: 'admin'`, hardcoded English per `CODE_STANDARDS.md` §6, using `useAdminFetch()`) and add link to `app/components/AmI/NavBar.vue` + `"ai-requests": "AI Requests"` to `i18n/locales/{en-GB,en-US}/navbar.json`.
  - Dynamically renders rows from `TOOL_CREDIT_COSTS` (this month & total requests, outcomes, free vs bought credits, average actual income and its margin, avg/median/p90 cost, UK & US bundle credit prices and margins, inline integer `>= 1` editors for priced tools that save a price from the next midnight UK time, the pending price with its date and a Cancel button, `"Free"` for `cv_score`, inline error banner on failed save, and price-change history).
- [x] 5.4 Update `app/pages/privacy-policy.vue` (`consumers.body` paragraph `13`, rendered only while `consumerAccountsEnabled` is `true`) and `i18n/locales/{en-GB,en-US}/privacy-policy.json` with `[JOSH_WORDING: ...]` copy (using `{'@'}` if any `@` appears) disclosing anonymous AI and tool usage figures.
- [x] 5.5 Update mocked e2e specs (`e2e/support/consumerCv.ts`, `e2e/credits.spec.ts`, `e2e/spend-credits.spec.ts`, `e2e/paths-unlock.spec.ts`, `e2e/cv-upload.spec.ts`) to cover live `toolCosts` overrides on `/account/credits`, `/account/cvs`, `/account/paths`, a `409` price change on a read and an unlock (the new price shown, nothing charged), and the privacy policy paragraph (do NOT add an e2e test for `/admin/ai-requests`).

## 6. Verification & Archive (`AGENTS.md` Phase 3 & Phase 4)

- [ ] 6.1 Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage >= 80%` per file, `pnpm test:e2e`, `pnpm test:rules`) and confirm all checks pass.
- [ ] 6.2 Run `agy-pr-review -p -b main`, address any real findings as their own commits, re-run `pnpm test:verify`, and confirm `[APPROVE AND MERGE]`.
- [ ] 6.3 Archive `ai-usage-tracking` (`pnpm dlx @fission-ai/openspec archive ai-usage-tracking --yes`), diff `openspec/specs/` word-for-word against `main`, re-run `pnpm test:verify`, commit, and open the PR (no production data changes, so archive ships in this PR).
