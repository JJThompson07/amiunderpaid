<!-- cspell:ignore mockups testid testids unscored amiunderpaid tickbox hmac unrefunded -->

# Technical Design

## Context

Verified current state on `docs/5b-decisions` (post-`credits` PR #228):

- **Credits ledger & balance (`shared/utils/credits.ts`, `server/utils/consumer/credits.ts`):**
  - `consumer_accounts/{uid}` stores `creditsBalance`, `creditsGaugeFull`, `creditsLastTopUpAt`, `welcomeCreditsGrantedAt`, and `welcomeCreditsCheckedAt`.
  - `consumer_accounts/{uid}/credit_ledger/{entryId}` stores `'welcome' | 'purchase' | 'goodwill' | 'refund'` entries (`parseLedgerEntry` already preserves unknown string `kind`s, and `computeCreditGauge` ignores negative amounts when computing `full`).
  - Purchases store `remainingCredits` (initialized to `amount`), and `isPurchaseRefundable` requires `entry.remainingCredits === entry.amount && balance >= entry.amount` within 14 days.
  - `fakeDb` in `server/utils/consumer/tests/credits.spec.ts` clones snapshots at read time and retries transactions on contention.
- **CV read endpoint & stores (`server/api/account/cv/read.post.ts`, `server/utils/cv/saved.ts`, `server/utils/cv/errors.ts`, `app/helpers/cvErrorMessage.ts`):**
  - `read.post.ts` enforces `requireConsumerAccountsEnabled()`, `limitConsumerByIp(event, 'cvRead')`, `requireConsumer`, `emailVerified`, `limitConsumerByUser(event, uid, 'cvRead')`, and `acquireCvReadLock(uid)` (`cv-read-lock:<uid>`).
  - `getConsumerAccount(uid, { email })` overlays `consumer_email_claims/{emailHmac}.freeCvReadUsed` onto `profile.freeCvReadUsedAt`.
  - Previously `profile.freeCvReadUsedAt !== null` threw `cvError('free-read-already-used')` and `account.cv.read.used` showed `"coming soon"`.
- **Shared CV read panel & parents (`app/components/Account/CvReadPanel.vue`, `CvUpload.vue`, `SavedCvDetail.vue`, `app/pages/account/cvs.vue`, `app/pages/account/cv.vue`):**
  - `CvReadPanel.vue` is used in `CvUpload.vue` (post-save on `/account/cv`) and `SavedCvDetail.vue` (on `/account/cvs`). Previously `SavedCvDetail.vue` hid `CvReadPanel` via `v-else` whenever `cv.read !== null`.
- **Checkout & settings (`server/api/account/credits/checkout.post.ts`, `app/pages/account/credits.vue`, `app/pages/account/settings.vue`, `shared/utils/consumerAccount.ts`, `server/utils/consumer/account.ts`):**
  - `checkout.post.ts` returns `{ url }` with `success_url` / `cancel_url` pointing to `/account/credits`.
  - `credits.vue` polls `GET /api/account/credits?sessionId=...` until `checkoutFulfilled` is returned by the webhook.

## Goals / Non-Goals

**Goals:**

- Charge `1 / 2 / 3` credits (`base / deeper / deepest`) for every CV AI read after the once-per-email free first read — both unread CVs and re-reads of already-read CVs.
- Deduct free credits (welcome + goodwill) before bought bundles in oldest-first order, updating `remainingCredits` atomically with `creditsBalance` and the saved CV `read` only after Anthropic succeeds.
- Support optional `defaultAiDepth` (`null` until chosen) via `"Make this my default"` on `CvReadPanel.vue` and `"AI depth"` in `/account/settings`.
- Enable smooth Top up return round-trips back to the CV being read via server-validated `/account/...` `returnTo` paths.
- Provide pure, unit-tested cost and regeneration-difference helpers (`creditCostFor`, `regenerationCostFor`) and document the Phase 6–8 regeneration rule in `credits/spec.md`.

**Non-Goals:**

- Phase 6–8 tool flows or regeneration UIs.
- Any separate spending switch outside `consumerAccountsEnabled`.
- Production database writes or live Stripe/Anthropic calls.

## Decisions

### 1. Pure Pricing, Regeneration Helper, Return Path & Free-First Spend Planner (`shared/utils/credits.ts`)

- **Cost & regeneration helpers:**
  - `creditCostFor(toolId: CreditToolId, depth: AiDepth): number` reads `TOOL_CREDIT_COSTS` (`cv_reread`: `1/2/3`, etc.). Both server handlers and `CvReadPanel.vue` use it; the server never trusts a client-supplied price.
  - `regenerationCostFor(toolId: CreditToolId, paidDepth: AiDepth, requestedDepth: AiDepth): number` returns `Math.max(0, creditCostFor(toolId, requestedDepth) - creditCostFor(toolId, paidDepth))` (returns `0` at same or weaker depth; positive upgrade difference when stronger).
- **Free-first, oldest-bundle allocation (`planCreditSpend(balance, entries, cost)`):**
  - Given current `balance`, parsed `entries`, and integer `cost > 0`:
    1. If `balance < cost` or `!Number.isInteger(cost)` or `cost <= 0`, return `null`.
    2. Identify active unrefunded purchase entries (`kind === 'purchase' && refundedAt === null && (remainingCredits ?? 0) > 0`), sorted **oldest first** (`a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)`).
    3. Compute `bundleTotal = sum(active.remainingCredits)` and `freePool = Math.max(0, balance - bundleTotal)` (covering welcome, goodwill, and any future positive grant kinds such as referral).
    4. Draw `fromFree = Math.min(cost, freePool)`. Record `{ sourceId: 'free', kind: 'free', amount: fromFree }` if `fromFree > 0`.
    5. For any `remaining = cost - fromFree` left, iterate `activePurchases` oldest first: `take = Math.min(remaining, purchase.remainingCredits)`, append `{ sourceId: purchase.id, kind: 'purchase', amount: take }`, and record `{ id: purchase.id, remainingCredits: purchase.remainingCredits - take }`.
    6. Return `{ balanceAfter: balance - cost, allocations, bundleUpdates }`.
  - Because `isPurchaseRefundable` requires `remainingCredits === amount`, spending even 1 credit from a bundle makes that bundle non-refundable while keeping untouched newer bundles and untouched bundles behind free credits refundable.
- **Spend ledger entry shape & history exposure:**
  - Extend `CreditLedgerEntry` with:
    - `toolId: CreditToolId | null`
    - `depth: AiDepth | null`
    - `targetId: string | null` (saved CV id in 5b; report id in Phases 6–8)
    - `targetName: string | null` (saved CV name at the time of spend)
    - `allocations: CreditSpendAllocation[] | null` (`{ sourceId: string; kind: 'free' | 'purchase'; amount: number }[]`)
  - Expose `toolId`, `depth`, and `targetName` on `CreditHistoryEntry` (omitting `targetId` and `allocations` from the public client history view while keeping `allocations` in Firestore and admin inspection).
- **Validated return path (`safeConsumerReturnPath(value)`):**
  - Accepts only relative `/account` paths (`typeof value === 'string'`, length `1..200`, no control chars, no `\\`, not starting with `//`, matching `^\/account(?:\/|$|\?)`, and rejecting `/account/login`, `/account/signup`, and `/account/credits` loops). Returns `null` otherwise.

### 2. Spend Transaction, Concurrency, Idempotency & Short-Balance Handling (`server/api/account/cv/read.post.ts`, `server/utils/consumer/credits.ts`, `server/utils/cv/saved.ts`)

- **Free vs paid split (`read.post.ts`):**
  - Inside `acquireCvReadLock(uid)` (`cv-read-lock:<uid>`), `profile = await getConsumerAccount(uid, { email })` already reflects `consumer_email_claims/{emailHmac}.freeCvReadUsed`.
  - `isFreeRead = profile.freeCvReadUsedAt === null`.
  - Free first read (`isFreeRead === true`): stays free at any depth. After `readCvWithAi`, calls `claimFreeCvReadAndSaveResult(uid, cvId, { data: cv, depth, readAt }, { email, makeDefault })`. If `claimFreeCvReadAndSaveResult` returns `false` (a concurrent same-email account claimed it meanwhile), throws `free-read-already-used` rather than silently charging credits that were never priced on the `"Read my CV"` screen.
  - Paid read (`isFreeRead === false`): computes `cost = creditCostFor('cv_reread', depth)` (`1 / 2 / 3`).
- **Pre-AI & transactional balance checks:**
  1. Before calling `getSavedCvForServer` or `readCvWithAi`, check `await getCurrentCreditsBalance(uid, { email, emailVerified }) < cost`. Like `getConsumerCredits`, it first grants the welcome credits when they're due (`ensureWelcomeCredits`, same fast path on `welcomeCreditsGrantedAt` / `welcomeCreditsCheckedAt`), so a verified user whose 10 welcome credits haven't been added yet is never told they have too few -> throw `cvError('insufficient-credits')` (`statusCode: 402`, opaque `statusMessage: 'Not enough credits.'`, `data: { reason: 'insufficient-credits' }`). Zero Anthropic calls made.
  2. Call `readCvWithAi({ anonymisedText, employerMap, depth })`. On any provider/validation failure, throw opaque `503`, release lock in `finally`, touch neither `creditsBalance` nor `saved_cvs/{cvId}`, and show `"We couldn't read your CV just now. No credits were taken."` + `"Try again"` in `CvReadPanel.vue`.
  3. After `readCvWithAi` succeeds, generate `spendId` **once before `db.runTransaction`** (`ledger.doc().id`, or accept an explicit `spendId` for unit tests / future idempotent callers) and run `spendCreditsAndSaveCvRead`:
     - **Reads (all before writes):** `tx.get(accountRef)`, `tx.get(ledgerRef)`, `tx.get(cvRef)`, `tx.get(spendRef)`.
     - If `!accountSnap.exists` -> `404`; if `!cvSnap.exists` -> `cvError('cv-not-found')` (no credits taken).
     - Validate `assertSavedCvFitsFirestoreLimit` BEFORE any write.
     - If `spendSnap.exists` (Firestore transaction contention retry or retried idempotent call): return committed read/balance without double-charging.
     - Re-run `plan = planCreditSpend(balance, entries, cost)`. If `!plan` (e.g. an admin refunded a bundle while Anthropic was running): throw `cvError('insufficient-credits')` (`402`) — `saved_cvs/{cvId}.read` is **not** updated and **zero** credits are deducted. On the client, `CvUpload.vue`/`cvs.vue` refreshes `loadCredits(true)` so `CvReadPanel.vue` immediately shows `"You need X credits, you have Y."` + `"Top up"`.
     - **Writes:** `tx.create(spendRef, ...)` with `'spend'` fields, `tx.update` on each consumed purchase's `remainingCredits`, `tx.update(cvRef, { read, updatedAt: readAt })`, and `tx.update(accountRef, { creditsBalance: plan.balanceAfter, updatedAt: readAt, ...(makeDefault ? { defaultAiDepth: depth } : {}) })`.
- **Why `spendId` is generated on the server outside `runTransaction` instead of adding a required client field:** Existing e2e contracts assert the exact `POST /api/account/cv/read` payload `{ cvId, depth }`; generating `spendId` once before `db.runTransaction` guarantees Firestore contention retries are idempotent while `acquireCvReadLock(uid)` blocks concurrent overlapping clicks (`409 read-in-progress`). Passing optional `makeDefault: true` only when the user actually ticks `"Make this my default"` keeps normal requests `{ cvId, depth }`.

### 3. Default AI Depth (`defaultAiDepth`) & Settings

- Add `defaultAiDepth: AiDepth | null` to `ConsumerAccountProfile` (`shared/utils/consumerAccount.ts`), defaulting to `null` in `toProfile` / `EMPTY_PROFILE_FIELDS`.
- Add `'defaultAiDepth'` to `PROFILE_FIELDS` in `server/utils/consumer/account.ts`: accepts `null` (`"Ask me each time"`) or `isAiDepth(value)` (`'base' | 'deeper' | 'deepest'`), rejecting anything else with `400` (`reason: 'invalid-ai-depth'`).
- In `app/pages/account/settings.vue`: add `"AI depth"` section (with nav anchor `ai-depth`) rendering 4 radio cards (`Ask me each time`, `Base`, `Deeper`, `Deepest`), saving immediately on change via `updateProfile({ defaultAiDepth })` (reverting selection on error, mirroring `toggleConsent`), and linking `"what credits are for"` to `/account/credits#tools`.

### 4. Top-up Return Round-Trip & Shared `CvReadPanel.vue`

- **Top-up from `/account/cv` vs `/account/cvs`:**
  - On `/account/cvs`, `SavedCvDetail.vue` always renders `CvReadPanel.vue` (below `CvReadResult` when `cv.read` is already present, or directly when `cv.read === null`), passing `returnTo: '/account/cvs?cv=' + cv.id`. When the user presses Top up, `CvReadPanel.vue` adds the picked depth (`&depth=deepest`) so it is still picked on return, as in the mock-up's "Back from top-up" state; on return a valid `route.query.depth` (`isAiDepth`) is picked ahead of `defaultAiDepth`.
  - On `/account/cv` (`CvUpload.vue`), once the user has saved the CV (`savedId` exists), `CvReadPanel.vue` passes `returnTo: '/account/cvs?cv=' + savedId.value` so returning from Stripe lands directly on that saved CV in `/account/cvs` (where the full text and Read panel sit ready to press Read, without needing to rebuild multi-step upload state on `/account/cv`).
- **Checkout & polling redirect:**
  - `CvReadPanel.vue` links `"Top up"` to `{ path: '/account/credits', query: { returnTo }, hash: '#buy' }`.
  - `app/pages/account/credits.vue` reads `safeConsumerReturnPath(route.query.returnTo)`, passes it to `BuyBundlesCard.vue` -> `startCheckout(bundleId, consentAccepted, returnTo)` -> `POST /api/account/credits/checkout` (which rejects non-null invalid `returnTo` with `400` `invalid-return-path` and attaches it to `success_url` and `cancel_url`).
  - When `credits.vue` polling sees `checkoutFulfilled`, if `returnTo` is valid it navigates to `returnTo` with `&toppedUp=${fulfilled.credits}` (merging cleanly with `?cv=...`) instead of staying on `/account/credits`.
  - `cvs.vue` / `SavedCvDetail.vue` / `CvReadPanel.vue` reads positive integer `route.query.toppedUp` and renders the positive banner `"${count} credits added. You can read your CV now."` until a new read starts or the notice is cleared. Once read, `cvs.vue` removes `toppedUp` and `depth` from the address with `router.replace` (keeping `cv`), so a refresh doesn't show the banner again.
- **`CvReadPanel.vue` reactivity & logic:**
  - Watches `defaultDepth`: when `depth` is unset (initial mount or prop load), pre-selects `defaultDepth`; displays `"Your default"` badge beside `defaultDepth`.
  - Shows `"Make this my default"` checkbox whenever `depth !== null && depth !== defaultDepth` (on both free and paid reads).
  - In paid mode (`freeReadUsed === true`): displays per-depth price (`1 credit` / `2 credits` / `3 credits`), allows selecting any depth (even unaffordable ones) to inspect its cost, shows `"You need X credits, you have Y."` + `"Top up"` and disables submit when `creditsBalance !== null && cost > creditsBalance`, shows `"You have N credits"` beside the submit button (`"Read with AI · N credits"` / `"Try again"`), and loads `useConsumerCredits().loadCredits()` on `/account/cv` and `/account/cvs` so balance is always current.
  - Because `CvReadPanel.vue` now contains genuine state logic (default pre-selection, cost affordability, tickbox visibility), add `app/components/Account/tests/CvReadPanel.spec.ts` using `@vue/test-utils` (`CODE_STANDARDS.md` §8).

### 5. History, Privacy Policy & Analytics

- `app/components/Account/Credits/HistoryCard.vue`: render `kind === 'spend'` with `SparklesIcon` (`bg-secondary-100 text-secondary-700`), title `"CV read · {depthLabel}"`, detail `"{date} · {targetName}"` (truncated cleanly with `min-w-0`), and `"−{absAmount}"`.
- `app/pages/admin/consumer-credits.vue`: handle `kind === 'spend'` in `describe` and `actorType === 'user'` in `actor` (`"User"`).
- `i18n/locales/{en-GB,en-US}/privacy-policy.json`: update `consumers.body.8` (`[JOSH_WORDING: ...]`, behind `consumerAccountsEnabled`) to disclose credit spends in `credit_ledger` (what was paid for, depth, CV/item name, date) and stored `defaultAiDepth`.
- Analytics (`CODE_STANDARDS.md` §9.8): no new analytics events; `useAnalyticsConsent` continues logging `to.path` only so `?toppedUp=` and `?session_id=` never reach GA.

## Risks / Trade-offs

- **Existing e2e specs expecting `"free-read-already-used"` UI:** `e2e/cv-upload.spec.ts` and `e2e/saved-cvs.spec.ts` previously asserted `cv-read-used` (`"You've used your free CV read."`) when `freeCvReadUsedAt` was set. Those scenarios are updated in Section 6 to assert 5b's paid read panel (`1/2/3` credit prices, `"You have N credits"`, etc.) while `e2e/spend-credits.spec.ts` tests every new 5b flow end-to-end.
- **Top-up from `/account/cv` lands on `/account/cvs?cv={id}`:** Returning to `/account/cvs?cv={id}` rather than `/account/cv` ensures the saved CV is immediately loaded from Firestore with no upload wizard state lost across the Stripe redirect.
- **Untouched `remainingCredits` vs depleted-balance edge case:** If a Stripe dashboard refund clamped a user's balance to `0` (`depleted: true`) while an older bundle had `remainingCredits > 0`, `freePool = Math.max(0, balance - bundleTotal)` stays `0` and `planCreditSpend` clamps deductions to `balance`, so `balance >= cost` still prevents overspending.

## Open Questions

None. Every 5b decision in `docs/user-login-feature/user-login-feature.md` ("5b decisions (Josh, 23 Dec 2026)") and `docs/user-login-feature/private/mockups/spending.html` maps cleanly onto the verified 5a credits and 2b CV reading architecture.
