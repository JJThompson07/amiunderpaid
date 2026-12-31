<!-- cspell:ignore unlinkable -->

# Proposal: AI Usage & Cost Tracking + Editable Credit Prices (`ai-usage-tracking`)

## Why

Before shipping Phase **6d-3** ("How do I get here?" AI dive), we need real cost and margin visibility on every AI call and credit-charged tool (`docs/user-login-feature/user-login-feature.md`, **"6d-3 decisions (Josh, 31 Dec 2026)"**). As Josh put it: _"we need it to be affordable so people make requests, but we also need to make a profit from each request"_.

Today, `readCvWithAi` (`server/utils/cv/readWithAi.ts`) and `scoreReadWithAi` (`server/utils/cv/scoreReadWithAi.ts`) call Anthropic without recording token usage, cost, duration, or failure rates; `define_your_path` (`server/utils/consumer/paths.ts`) spends credits without tracking usage alongside AI tools; and tool credit prices are hardcoded in `TOOL_CREDIT_COSTS` (`shared/utils/credits.ts`), requiring a deploy to adjust if margins prove thin.

## What Changes

1. **Single shared action catalog (`shared/utils/credits.ts`):**
   - Extend `CREDIT_TOOL_IDS` and `TOOL_CREDIT_COSTS` so one list drives usage tracking, admin summaries, editable prices, and `/account/credits`: add `usesAi: boolean` and `label: string` to `CreditTool`, and add `'cv_score'` (`usesAi: true`, `costs: 0`, `comingSoon: false`) so free AI reads are tracked alongside paid AI tools and charged non-AI actions (`define_your_path`).
   - Keep `WhatCreditsAreForCard.vue` rendering only priced tools (`costs !== 0`) so users see no change at launch.
   - Add `creditUnitPrices(currency)` and `resolveToolCosts(overrides?)` pure helpers derived from `CREDIT_BUNDLES` and `TOOL_CREDIT_COSTS`.

2. **Anthropic model pricing table (`shared/utils/aiPricing.ts`):**
   - Store per-million-token USD prices (input, output, 5-minute cache write, 1-hour cache write, cache read) for `claude-sonnet-5-5`, `claude-opus-5-5`, and `claude-fable-5-2`, verified against Anthropic's published pricing (`platform.claude.com`) with `AI_MODEL_PRICING_CHECKED_AT = '2026-12-31'`.
   - Export `getModelPrice(model)` (returning `null` for unknown models) and `computeAiCostUsd(model, usage)` (returning `null` for unknown models without throwing). Every usage record stores its computed `costUsd` and `pricingCheckedAt` at write time so future price edits never rewrite history.

3. **One shared AI call & usage recording helper (`server/utils/aiUsage.ts`):**
   - Introduce `callTrackedAi(...)` as the **only** place in `server/**` calling `messages.create`, used by both `readCvWithAi` (`server/utils/cv/readWithAi.ts`) and `scoreReadWithAi` (`server/utils/cv/scoreReadWithAi.ts`, wired with `country` via `server/utils/cv/scoreVersion.ts` and `commit` via `server/api/account/cv/read.post.ts`), and `recordToolUsageQuietly(...)` for non-AI charged actions (`unlockConsumerPaths` in `server/utils/consumer/paths.ts` / `server/api/account/paths/unlock.post.ts`).
   - Record one unlinkable doc per use in `ai_usage_records` and increment running totals (including a sparse cost histogram for median and 90th percentile without reading `ai_usage_records`) in `ai_usage_summaries`.
   - Store only `toolId`, `usesAi`, `model`, `depth`, token counts (`inputTokens`, `outputTokens`, `cacheWriteTokens`, `cacheReadTokens`), `costUsd`, `pricingCheckedAt`, `durationMs`, `outcome` (`'worked' | 'failed' | 'timed_out'`), `creditsCharged`, `creditsFromFree`, `creditsBought`, `incomeMinor` (what bought credits actually earned, from the spend's allocations), `country` and `month` (the only time stored) — **never** CV text, names, emails, user ids, target ids, or a finer time.
   - Skip recording when `process.env.E2E === 'true'` (`CODE_STANDARDS.md` §10); never fail the user's request (awaited with a `1500 ms` cap, not `event.waitUntil`, which Nitro's Vercel entry doesn't wire; `try/catch` logging via `redactCredentials`). A failure before `usage` comes back records an unknown (`null`) cost, kept out of the averages.
   - Enforce coverage with a static test (`server/utils/tests/aiUsageEnforcement.spec.ts`) checking every `messages.create` and `writeCreditSpend` caller in `server/**`.

4. **Editable server-side credit prices (`server/utils/consumer/creditPrices.ts`, `consumer_tool_settings/credit_prices`):**
   - Store editable per-tool credit prices in one server-only Firestore doc `consumer_tool_settings/credit_prices` (falling back to `TOOL_CREDIT_COSTS` defaults when the doc or any tool/depth field is missing, and shaped per tool as `{ costs, promo? }` so promotional prices in `BACKLOG.md` can be added later without moving prices).
   - Cache prices briefly on the server (`60s` TTL via `singleFlight`, cleared on admin update). Resolve the request's credit cost once before checking balance / calling AI (`server/api/account/cv/read.post.ts`, `server/utils/consumer/paths.ts`) so in-flight requests keep their starting price and balance check + charge match.
   - Return `toolCosts` on `GET /api/account/credits` (`server/api/account/credits/index.get.ts`) and expose `toolCosts` / `costFor` in `app/composables/useConsumerCredits.ts` so `WhatCreditsAreForCard.vue`, `CvReadPanel.vue` (via `CvUpload.vue` and `SavedCvDetail.vue`), and `app/pages/account/paths.vue` show live prices.
   - **A change starts the next day** (Josh, 31 Dec 2026): a saved price is pending until the next midnight UK time and then applies on both sites with nothing to run; until then the admin page shows it with its date and it can be edited or cancelled (design §9).
   - **Never charge more than the page showed:** the safety net for a page open over midnight: every charging request sends `expectedCost`; a higher current price is refused with `409` before the AI call or charge and the page shows the new price (design §8).
   - Record every price change in `consumer_tool_settings/credit_prices/history/{id}` with `changedAt`, `adminUid`, `adminEmail`, and `{ toolId, depth, previousCost, newCost }[]`.

5. **Admin page & endpoints (`/admin/ai-requests`, `server/api/admin/ai-usage/`):**
   - Add `GET /api/admin/ai-usage` and `PATCH /api/admin/ai-usage/prices` (each calling `await verifyAdmin(event)` first, `CODE_STANDARDS.md` §7), reading only `ai_usage_summaries`, `consumer_tool_settings/credit_prices`, recent `history`, and `getLatestExchangeRate()`.
   - Add `app/pages/admin/ai-requests.vue` (linked from `app/components/AmI/NavBar.vue` and `i18n/locales/{en-GB,en-US}/navbar.json`) built dynamically from `TOOL_CREDIT_COSTS`, showing this-month and total requests, average/median/90th-percentile cost, bundle credit sale prices (`10p` & `16.7p` UK, `13¢` & `23.3¢` / `23¢` US), UK & US margins at cheapest/dearest prices, inline credit price editing (`>= 1` whole numbers, error banner on failure), and price change history.

6. **Firestore rules & privacy disclosures (`firestore.rules`, `tests/firestore.spec.ts`, `app/pages/privacy-policy.vue`, `i18n/locales/*/privacy-policy.json`):**
   - Lock `ai_usage_records`, `ai_usage_summaries`, and `consumer_tool_settings` (including `history` subcollection) to `allow read, write: if false;` in `firestore.rules` with tests in `tests/firestore.spec.ts`.
   - Add `privacy-policy.consumers.body.13` (`[JOSH_WORDING: ...]`) in both `en-GB` and `en-US` behind `consumerAccountsEnabled` explaining anonymous AI and tool usage figures.

## Scope

- `shared/utils/credits.ts`, new `shared/utils/aiPricing.ts`, new `shared/utils/aiUsage.ts` + tests under `shared/utils/tests/`
- New `server/utils/aiUsage.ts`, new `server/utils/consumer/creditPrices.ts` + tests
- `server/utils/cv/{readWithAi,scoreReadWithAi,scoreVersion}.ts`, `server/api/account/cv/read.post.ts`, `server/utils/consumer/paths.ts`, `server/api/account/paths/unlock.post.ts`, `server/api/account/credits/index.get.ts`, `server/utils/consumer/credits.ts` + tests
- New `server/api/admin/ai-usage/index.get.ts`, new `server/api/admin/ai-usage/prices.patch.ts` + tests (`handlers-verify-admin.spec.ts` + unit tests)
- New `server/utils/tests/aiUsageEnforcement.spec.ts`
- `app/composables/useConsumerCredits.ts`, `app/components/Account/Credits/WhatCreditsAreForCard.vue`, `app/components/Account/CvReadPanel.vue`, `app/components/Account/CvUpload.vue`, `app/components/Account/SavedCvDetail.vue`, `app/pages/account/{cvs,paths}.vue`, `app/components/AmI/NavBar.vue`, `app/pages/privacy-policy.vue`, new `app/pages/admin/ai-requests.vue` + tests
- `i18n/locales/{en-GB,en-US}/{navbar,privacy-policy}.json`
- `firestore.rules`, `tests/firestore.spec.ts`, `e2e/{credits,spend-credits,paths-unlock,cv-upload}.spec.ts`, `e2e/support/consumerCv.ts`

## Non-goals

- Choosing or changing any launch credit prices (settings doc starts with today's defaults).
- Promotional credit prices with an end date (logged in `BACKLOG.md`; only the doc shape leaves room for `promo`).
- Phase **6d-3** itself ("How do I get here?" AI dive — will call `callTrackedAi` from day one).
- An e2e test for `/admin/ai-requests` (none exists for other `/admin/*` pages).

## Capabilities

### New Capabilities

- `ai-usage-tracking`: Model pricing table, shared AI/non-AI usage recording helper, unlinkable records & running summary percentiles, static enforcement test, editable server-side credit prices with history, and `/admin/ai-requests` dashboard.

### Modified Capabilities

- `credits`: Extend `TOOL_CREDIT_COSTS` (`usesAi`, `label`, `cv_score`), derive `creditUnitPrices`, resolve live prices from `consumer_tool_settings/credit_prices`, and include `toolCosts` in `GET /api/account/credits`.
- `cv-ai-reading`: Record CV AI read usage (worked, failed, timed out; free and paid) via shared helper and display live `cv_reread` prices in `CvReadPanel.vue`.
- `cv-score`: Record Base-depth CV scoring AI reads via shared helper (`creditsCharged: 0`, skipped when `scoreProfile` reuses an unchanged-hash read).
- `dashboard`: `POST /api/account/paths/unlock` reads live `define_your_path` price from the settings doc, shows it on `LockedPanel.vue`, and records non-AI uses via the shared helper.
- `privacy-disclosures`: Disclose anonymous AI and tool usage figures in Section 7 when `consumerAccountsEnabled` is `true` (`en-GB` and `en-US`, `[JOSH_WORDING: ...]`).

## Impact

- **New files (and why each could not extend an existing file):**
  - `shared/utils/aiPricing.ts` & `shared/utils/aiUsage.ts`: Pure Anthropic token pricing, cost histogram percentiles, and shared usage/admin types (`shared/utils/credits.ts` is already 498 lines).
  - `server/utils/aiUsage.ts`: Single server module owning `messages.create`, `ai_usage_records`, and `ai_usage_summaries` so the enforcement test has one unambiguous target.
  - `server/utils/consumer/creditPrices.ts`: Server settings reader, 60s `singleFlight` cache, and transactional admin update + history (`server/utils/consumer/credits.ts` is already 773 lines).
  - `server/api/admin/ai-usage/index.get.ts` & `prices.patch.ts`: Nitro file-based routing requires one file per HTTP endpoint/method under `server/api/admin/`.
  - `app/pages/admin/ai-requests.vue`: Nuxt file-based routing for `/admin/ai-requests`.
  - `server/utils/tests/aiUsageEnforcement.spec.ts`: Static enforcement spec analogous to `server/api/admin/tests/handlers-verify-admin.spec.ts`.
- **Untouched:** Production Firestore data (no migration, no post-merge rollout tasks; archive is part of this PR per `AGENTS.md` Phase 3 step 5).
