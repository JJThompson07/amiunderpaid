<!-- cspell:ignore mockups testid testids unscored amiunderpaid tickbox -->

# Proposal

## Why

Phase 5a (`credits`, #228) introduced Am I Underpaid credit balances, bundles, welcome grants, receipts, and refunds, while keeping credit spending disabled and locking CV reads after the one free first read. Consumers now need to spend credits on AI CV reads (both unread CVs after the free read and re-reads of already-read CVs), choose and save an optional default AI depth, top up smoothly back to the CV they were reading when short on credits, and see those spends in their credit history (`docs/user-login-feature/user-login-feature.md`, "5b decisions (Josh, 23 Dec 2026)").

## What Changes

### Scope

- **Shared credit pricing, regeneration cost helper & free-first spend planner (`shared/utils/credits.ts`):**
  - Add pure `creditCostFor(toolId, depth)` (`cv_reread`: `1/2/3`) and `regenerationCostFor(toolId, paidDepth, requestedDepth)` (free at same or weaker depth; difference only at stronger depth, ready for Phases 6–8).
  - Add pure `planCreditSpend(balance, entries, cost)` enforcing free-first (welcome + goodwill credits = `balance - sum(active bundle remainingCredits)`), then oldest bought bundle (`remainingCredits` lowered so any spend makes that bundle non-refundable per 5a).
  - Extend `CreditLedgerEntry` and `CreditHistoryEntry` with `'spend'` metadata (`toolId`, `depth`, `targetId`, `targetName`, `allocations`) and add `safeConsumerReturnPath(value)` restricting top-up returns strictly to site-relative `/account/...` paths (no full URLs, no open redirects).
- **Atomic spend-on-success CV reading (`server/api/account/cv/read.post.ts`, `server/utils/consumer/credits.ts`, `server/utils/cv/saved.ts`):**
  - Keep the free first CV read free once per email (`consumer_email_claims` + `freeCvReadUsedAt`) at any depth.
  - Route subsequent CV reads (both never-read CVs and re-reading an already-read CV) through the paid path inside `acquireCvReadLock(uid)` (`limitConsumerByIp` + `limitConsumerByUser`): check balance before calling Anthropic (`402`, `reason: 'insufficient-credits'`), run `readCvWithAi`, and only on success commit the `spend` ledger entry, bundle `remainingCredits` updates, `creditsBalance` deduction, saved CV `read`, and optional `defaultAiDepth` in one Firestore transaction (re-checking balance inside the transaction and charging nothing on AI failure or short balance).
- **Checkout `returnTo` round-trip (`server/api/account/credits/checkout.post.ts`, `app/pages/account/credits.vue`):**
  - Accept optional validated `returnTo` (`/account/...` only, `400` on invalid) in `POST /api/account/credits/checkout`, forward it through `success_url` / `cancel_url`, and navigate back from `/account/credits` with `toppedUp=<credits>` once webhook fulfilment is confirmed.
- **Default AI depth (`shared/utils/consumerAccount.ts`, `server/utils/consumer/account.ts`, `app/pages/account/settings.vue`):**
  - Add `defaultAiDepth: AiDepth | null` (`null` until chosen) on `consumer_accounts/{uid}` and `PATCH /api/account`.
  - Add `"AI depth"` settings card (`Ask me each time` / `Base` / `Deeper` / `Deepest`), saving immediately on selection and linking to `/account/credits`.
- **Shared CV read panel & History (`app/components/Account/CvReadPanel.vue`, `CvUpload.vue`, `SavedCvDetail.vue`, `HistoryCard.vue`, `admin/consumer-credits.vue`):**
  - Update `CvReadPanel.vue` (shared by `/account/cv` post-save and `/account/cvs`, for both unread and already-read CVs) to match `docs/user-login-feature/private/mockups/spending.html`: free-first state (no prices, `"Read my CV"`), paid state (`1/2/3` prices per depth, `"Read with AI · N credits"`, `"You have M credits"`), default pre-selection with `"Your default"` tag, `"Make this my default"` tickbox shown only when selection differs from default, affordable depths selectable while unaffordable depths disable the button with `"You need X credits, you have Y."` + `"Top up"` returning to `/account/cvs?cv={id}`, back-from-top-up banner, and failed-read banner (`"We couldn't read your CV just now. No credits were taken."` + `"Try again"`).
  - Render `'spend'` entries in `app/components/Account/Credits/HistoryCard.vue` (`"CV read · {depth}"`, date + CV name, `−N`) and `/admin/consumer-credits`.
- **Regeneration spec requirement, i18n & privacy disclosures:**
  - Record the Phase 6–8 paid report regeneration allowance rule (2 free regenerations per paid report; stronger depth costs the difference) in `openspec/specs/credits/spec.md` without building Phase 6–8 report UI.
  - Update `i18n/locales/{en-GB,en-US}/account.json` (replacing `account.cv.read.used` `"coming soon"` copy) and `privacy-policy.json` (`[JOSH_WORDING: ...]`, gated behind `consumerAccountsEnabled`) for spends in the ledger and saved `defaultAiDepth`.

### Non-Goals

- Phase 6–8 tools (`Define Your Path`, `Climb the Ladder`, `Make Your Case`) and their report regeneration UIs.
- Any separate spending switch (everything stays behind `consumerAccountsEnabled`).
- Any live Stripe, Anthropic, or production database writes.

## Capabilities

### Modified Capabilities

- `credits`: Add `'spend'` ledger entries and free-first/oldest-bundle deduction (`planCreditSpend`), `creditCostFor` and `regenerationCostFor` helpers, validated `returnTo` checkout round-trip, `'spend'` rendering in History, and the Phase 6–8 paid report regeneration allowance requirement.
- `cv-ai-reading`: Transition from `"coming soon"` after the free first read to paid CV reads (`1/2/3` credits by depth) on both unread and already-read CVs, charging atomically only after AI succeeds, enforcing `insufficient-credits` (`402`) before AI and inside the transaction, and supporting `defaultAiDepth`, `"Make this my default"`, and Top up return flow.
- `consumer-profile`: Add `defaultAiDepth` (`'base' | 'deeper' | 'deepest' | null`) to `ConsumerAccountProfile` and `PATCH /api/account`, plus the `"AI depth"` section on `/account/settings`.
- `privacy-disclosures`: Disclose credit spend entries in `credit_ledger` and stored `defaultAiDepth` under Am I Underpaid Accounts when `consumerAccountsEnabled` is `true` (`[JOSH_WORDING: ...]`), hidden when `false`.

## Impact

- **New runtime dependencies:** None.
- **Branch & PR delivery:** One PR on `feat/spend-credits` cut from `docs/5b-decisions` into `main`, UK-only (`country: 'uk'`), gated behind `consumerAccountsEnabled`.
- **Database / rules:** No `firestore.rules` syntax change needed (`credit_ledger` and `consumer_accounts/{uid}` are already server-only); verify no client access regressions.
- **Tests:** Unit tests (`>= 80%` per-file coverage across all 4 metrics) for `shared/utils/credits.ts`, `server/utils/consumer/credits.ts`, `server/utils/consumer/account.ts`, `server/utils/cv/saved.ts`, `server/api/account/cv/read.post.ts`, `server/api/account/credits/checkout.post.ts`, `app/composables/useCvUpload.ts`, `app/composables/useConsumerCredits.ts`, and `app/components/Account/CvReadPanel.vue` (via `@vue/test-utils` per `CODE_STANDARDS.md` §8); mocked-endpoint Chromium + Firefox e2e tests (`e2e/spend-credits.spec.ts` plus updated `e2e/support/consumerCv.ts`, `e2e/cv-upload.spec.ts`, and `e2e/saved-cvs.spec.ts`).
