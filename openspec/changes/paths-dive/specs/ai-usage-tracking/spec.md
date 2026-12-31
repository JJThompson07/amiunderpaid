<!-- cspell:ignore unbuilt -->

## ADDED Requirements

### Requirement: Tracked Opus 5.5 path dives, free rewrites, and `expectedCost` check

`define_your_path_dive` (`comingSoon: false` in `TOOL_CREDIT_COSTS`) SHALL invoke Anthropic exclusively through `callTrackedAi` (`server/utils/aiUsage.ts`) at `depth: 'deeper'` (`claude-opus-5-5`, `AI_DEPTH_MODELS.deeper`) for `country: account.country`, recording every initial dive, free rewrite, failure, and timeout in `ai_usage_records` and `ai_usage_summaries` (`define_your_path_dive__flat__<period>`).

- **Initial dive:** `POST /api/account/paths/dive` MUST resolve `cost = await getToolCreditCost('define_your_path_dive')` once at start, refuse `isPriceAboveExpected(cost, expectedCost)` with HTTP `409` (`reason: 'price-changed'`, `{ cost }`) before calling Anthropic or writing a job doc, and record `creditsCharged: cost` (with free/bought `allocations` income) ONLY when the validated plan is committed; failed, timed-out, or invalid-output runs record `creditsCharged: 0`.
- **Free rewrites:** Rewrites (`rewrite: true`, up to `PAID_REPORT_MAX_REGENERATIONS = 2`) MUST call `callTrackedAi` with `toolId: 'define_your_path_dive'` and `NO_CHARGE` (`creditsCharged: 0`, zero credit deduction) so rewrite AI token costs still surface in `/admin/ai-requests`.

#### Scenario: Initial dive records Opus 5.5 cost and charged credits while a free rewrite records zero credits

- **WHEN** a verified consumer completes an initial path dive (`cost: 1`) and later triggers a free rewrite (`rewrite: true`)
- **THEN** `ai_usage_records` records two `define_your_path_dive` entries (`model: 'claude-opus-5-5'`, `depth: 'deeper'`), the first with `creditsCharged: 1` (and `allocations` income) and the rewrite with `creditsCharged: 0`, both aggregated under `define_your_path_dive__flat__total`

#### Scenario: Raised dive price since page load returns 409 without calling AI

- **WHEN** the page showed `define_your_path_dive` at `1` credit, an admin price change to `2` takes effect at UK midnight, and the consumer clicks `"How do I get here?"` with `expectedCost: 1`
- **THEN** `POST /api/account/paths/dive` returns HTTP `409` (`reason: 'price-changed'`, `{ cost: 2 }`) without starting a job, calling Anthropic, or charging credits
