<!-- cspell:ignore mockups testid testids unscored amiunderpaid tickbox unrefunded -->

# Tasks

> **Delivery:** one PR on `feat/spend-credits` (cut from `docs/5b-decisions`, carrying the 5b decisions doc commit) into `main`, UK-only (`country: 'uk'`), gated behind `consumerAccountsEnabled`, with zero production data writes. Execute Sections **1–7** in order.

## 1. Shared Pure Utilities, Types & Unit Tests (`CODE_STANDARDS.md` §8)

- [x] 1.1 Extend `shared/utils/credits.ts`:
  - Add `'spend'` to `KNOWN_CREDIT_KINDS` and `'user'` to `CreditActorType`.
  - Add `CreditSpendAllocation` (`{ sourceId: string; kind: 'free' | 'purchase'; amount: number }`) and extend `CreditLedgerEntry` + `parseLedgerEntry` with `toolId: CreditToolId | null`, `depth: AiDepth | null`, `targetId: string | null`, `targetName: string | null`, and `allocations: CreditSpendAllocation[] | null`; expose `toolId`, `depth`, and `targetName` on `CreditHistoryEntry` and `toCreditHistoryEntry`.
  - Add `creditCostFor(toolId, depth)` and `regenerationCostFor(toolId, paidDepth, requestedDepth)` (returning `0` at same/weaker depth and positive upgrade difference at stronger depth, meeting the Phase 6–8 regeneration spec).
  - Add `planCreditSpend(balance, entries, cost)` returning `null` if `balance < cost` or invalid cost, otherwise `{ balanceAfter, allocations, bundleUpdates }` drawing free credits (`Math.max(0, balance - sum(active bundle remainingCredits))`) first and then active unrefunded purchases in oldest-first order (`createdAt`, `id`).
  - Add `safeConsumerReturnPath(value)` accepting only site-relative `/account/...` paths (no full URLs, no `//`, no `\`, no control chars, max 200 chars, rejecting `/account/login`, `/account/signup`, and `/account/credits`).
  - Update `shared/utils/tests/credits.spec.ts` covering `creditCostFor`, `regenerationCostFor`, `planCreditSpend` (welcome + goodwill free-first, oldest-bundle order across multiple bundles, `remainingCredits` drop making a bundle non-refundable via `isPurchaseRefundable`), `'spend'` entry parsing, and `safeConsumerReturnPath`; confirm `>= 80%` coverage on all 4 metrics.
- [x] 1.2 Extend `shared/utils/consumerAccount.ts` and `shared/utils/cvUpload.ts` / `shared/utils/cvRead.ts`:
  - Add `defaultAiDepth: AiDepth | null` to `ConsumerAccountProfile` and `ConsumerProfilePatch` in `shared/utils/consumerAccount.ts`.
  - Add `'insufficient-credits'` and `'invalid-ai-depth'` (if needed for profile patch) to `CV_ERROR_REASONS` in `shared/utils/cvUpload.ts` (and `'insufficient-credits'` / `makeDefault?: boolean` / `creditsBalance?: number` / `defaultAiDepth?: AiDepth` on `CvReadRequest` / `CvReadResponse` in `shared/utils/cvRead.ts`).
  - Update `shared/utils/tests/consumerAccount.spec.ts` and `shared/utils/tests/cvUpload.spec.ts` / `shared/utils/tests/cvRead.spec.ts`; confirm `>= 80%` coverage on all 4 metrics.

## 2. Server Spending, Default Depth, Endpoints & Unit Tests (`CODE_STANDARDS.md` §7–§9)

- [x] 2.1 Update `server/utils/consumer/account.ts`:
  - Support `defaultAiDepth` (`null` or `isAiDepth`) in `toProfile`, `EMPTY_PROFILE_FIELDS`, `PROFILE_FIELDS`, and `resolveProfileUpdate` (returning HTTP `400` `reason: 'invalid-ai-depth'` on invalid input).
  - Update `server/utils/consumer/tests/account.spec.ts` (`>= 80%` coverage on all 4 metrics).
- [x] 2.2 Update `server/utils/consumer/credits.ts` and `server/utils/cv/saved.ts` + `server/utils/cv/errors.ts`:
  - Add `'insufficient-credits': [402, 'Not enough credits.']` in `server/utils/cv/errors.ts` (opaque message, `CODE_STANDARDS.md` §9.3–§9.4) and update `server/utils/cv/tests/errors.spec.ts`.
  - Support optional `makeDefault` in `claimFreeCvReadAndSaveResult` (`server/utils/cv/saved.ts`) so ticking `"Make this my default"` on the free first read persists `defaultAiDepth` atomically.
  - Add `getCurrentCreditsBalance(uid, { email, emailVerified, db })` (granting due welcome credits first via `ensureWelcomeCredits`, the same fast path as `getConsumerCredits`; unit-test a verified account whose welcome is due passing a 2-credit check) and `spendCreditsAndSaveCvRead({ uid, cvId, read, cost, makeDefault, spendId, db })` in `server/utils/consumer/credits.ts` using all-reads-before-writes transactions (reading `account`, `ledger`, `cvRef`, `spendRef`), verifying `assertSavedCvFitsFirestoreLimit`, re-running `planCreditSpend`, writing the `'spend'` ledger entry (`spendId` generated once before `db.runTransaction` for contention idempotency), updating consumed bundles' `remainingCredits`, saving `saved_cvs/{cvId}.read`, deducting `creditsBalance`, and saving `defaultAiDepth` when `makeDefault` is true.
  - Update `server/utils/consumer/tests/credits.spec.ts` (preserving `fakeDb`'s snapshot-at-read-time behaviour) and `server/utils/cv/tests/saved.spec.ts` covering: free-first order across welcome + goodwill + multiple bundles, `refundConsumerPurchase` refusing after any spend (`not-refundable`), `spendCreditsAndSaveCvRead` failing with `402 insufficient-credits` without touching `cvRef.read` or `creditsBalance`, transaction contention retry idempotency, and `makeDefault` on both free and paid reads (`>= 80%` coverage on all 4 metrics).
  - _Built as: `writeCreditSpend` / `creditSpendRefs` / `newCreditSpendId` in `server/utils/consumer/credits.ts` (the ledger writes), called by `spendCreditsAndSaveCvRead` in `server/utils/cv/saved.ts` beside `claimFreeCvReadAndSaveResult` (the CV helpers it needs live there). The credits test fake now refuses a commit when anything the transaction read has changed, as Firestore does, so two spends at once are tested for real._
- [x] 2.3 Update `server/api/account/cv/read.post.ts`:
  - Parse optional `makeDefault` (`undefined` or `boolean`, `400` otherwise).
  - Inside `acquireCvReadLock(uid)` (`cv-read-lock:<uid>`): determine `isFreeRead = profile.freeCvReadUsedAt === null` (already overlaid with `consumer_email_claims` via `getConsumerAccount(uid, { email })`).
  - For paid reads (`!isFreeRead`): compute `cost = creditCostFor('cv_reread', depth)` server-side (never trusting any client price), verify `await getCurrentCreditsBalance(uid) >= cost` BEFORE calling `readCvWithAi` (`402 insufficient-credits`), call `readCvWithAi`, and commit `spendCreditsAndSaveCvRead` on success (charging nothing if `readCvWithAi` throws `503` or if balance dropped meanwhile).
  - For free reads (`isFreeRead`): keep free at any depth via `claimFreeCvReadAndSaveResult`, throwing `free-read-already-used` if claimed concurrently by another account with the same email (never silently charging).
  - Update `server/api/account/cv/tests/read.spec.ts` covering: free read at any depth, paid read (unread CV and already-read CV), `402 insufficient-credits` before AI and in saving transaction, failed AI call taking zero credits, concurrent `409 read-in-progress` never double-spending, `makeDefault` persistence, and `>= 80%` coverage on all 4 metrics.
- [x] 2.4 Update `server/api/account/credits/checkout.post.ts`:
  - Validate optional `returnTo` using `safeConsumerReturnPath` (rejecting non-null/non-empty invalid values with HTTP `400`, `reason: 'invalid-return-path'`) and forward valid `returnTo` via `success_url` and `cancel_url`.
  - Update `server/api/account/credits/tests/credits.spec.ts` covering valid `/account/cvs?cv=...` `returnTo` forwarding and `400` rejection for full URLs / `//` / non-`/account/` / `/account/credits` paths (`>= 80%` coverage on all 4 metrics).

- [x] 2.5 Add `| Not enough credits for a paid step | \`402\` |`to the status-code table in`CODE_STANDARDS.md`§9.4 (a convention this change introduces, per CLAUDE.md "Keep CODE_STANDARDS.md honest"), and mirror it in`openspec/config.yaml`'s `context:` block if that table is restated there.

## 3. Internationalisation & Privacy Policy (`CODE_STANDARDS.md` §6, `openspec/specs/privacy-disclosures`)

- [x] 3.1 Update `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json` in lockstep (verbatim `spending.html` wording unmarked; any new copy marked `[JOSH_WORDING: ...]`):
  - Replace pre-5b `account.cv.read.used` `"coming soon"` wording with paid CV read strings (`panel-title-reread`: `"Read it again with AI?"`, `panel-intro-paid`: `"We pull out your roles, skills and qualifications. A read costs credits, by depth. If it doesn't work, nothing is taken."`, `your-default`: `"Your default"`, `make-default`: `"Make this my default"`, `submit-paid`: `"Read with AI · {cost} credit | Read with AI · {cost} credits"`, `have-balance`: `"You have {count} credit | You have {count} credits"`, `need-more`: `"You need {need} credit, you have {have}. | You need {need} credits, you have {have}."`, `top-up`: `"Top up"`, `topped-up`: `"{count} credits added. You can read your CV now."`, `failed-no-charge`: `"We couldn't read your CV just now. No credits were taken."`, plus `[JOSH_WORDING: ...]` loading/balance-unavailable messages).
  - Add `account.cv.errors.insufficient-credits` (`[JOSH_WORDING: You don't have enough credits for that depth. Top up to continue.]`).
  - Add `account.consumer.settings.nav.ai-depth` (`"AI depth"`) and `account.consumer.settings.ai-depth.*` (`title`: `"AI depth"`, `intro`: `"The depth we pick for you on every AI step. You can still change it each time, and you always see the price first."`, `ask-label`: `"Ask me each time"`, `ask-description`: `"Nothing picked for you"`, `footer`: `"Prices differ by tool: see {link}."`, `footer-link`: `"what credits are for"`, plus `[JOSH_WORDING: ...]` saved toast).
  - Add `account.credits.history.spend` (`"CV read · {depth}"`) and `account.credits.history.spend-other` (`[JOSH_WORDING: "{tool} · {depth}"]`).
- [x] 3.2 Update `i18n/locales/en-GB/privacy-policy.json` and `i18n/locales/en-US/privacy-policy.json` (`consumers.body.8`, marked `[JOSH_WORDING: ...]`, gated behind `consumerAccountsEnabled` in `app/pages/privacy-policy.vue`) to disclose credit spends in `credit_ledger` (what was paid for, depth, saved CV/item, date) and stored `defaultAiDepth` (deleted with the account).
- [x] 3.3 Run `pnpm lint:i18n` and verify zero missing or mismatched keys between `en-GB` and `en-US`, and confirm no `[JOSH_WORDING]` leaks when `consumerAccountsEnabled` is `false`.

## 4. Client Composables, Helpers & Components (`CODE_STANDARDS.md` §3–§5, §8)

- [x] 4.1 Update `app/helpers/cvErrorMessage.ts` (`402` status mapping) and `app/composables/useCvUpload.ts` (`readCv` updating `profile.defaultAiDepth` when `makeDefault` succeeds and calling `useConsumerCredits().loadCredits(true)` when a paid read completes or fails with `insufficient-credits`); update `app/composables/tests/useCvUpload.spec.ts` (`>= 80%` coverage on all 4 metrics).
- [x] 4.2 Update `app/composables/useConsumerCredits.ts` so `startCheckout(bundleId, consentAccepted, returnTo?)` accepts and sends optional `returnTo`, and update `app/composables/tests/useConsumerCredits.spec.ts` (`>= 80%` coverage on all 4 metrics).
- [x] 4.3 Update `app/components/Account/CvReadPanel.vue` (matching `spending.html` with `min-w-0` responsive layout):
  - Show prices (`1 credit` / `2 credits` / `3 credits`) per depth only when `freeReadUsed` is true.
  - Pre-select `defaultDepth` when set and show `"Your default"` tag beside it; show `"Make this my default"` checkbox whenever a depth is picked that differs from `defaultDepth`.
  - Allow selecting unaffordable depths to inspect their price while disabling submit and showing `"You need X credits, you have Y."` + `"Top up"` linking to `/account/credits?returnTo=...#buy`, the return path carrying the picked depth (`&depth=deepest`) so it is still picked on return (ahead of the default).
  - Show `"Read with AI · N credits"` + `"You have M credits"` on paid reads, `"Read my CV"` on free reads, `toppedUp` banner (`"100 credits added. You can read your CV now."`), and failed-read banner (`"We couldn't read your CV just now. No credits were taken."` + `"Try again"`).
  - Create `app/components/Account/tests/CvReadPanel.spec.ts` using `@vue/test-utils` (`CODE_STANDARDS.md` §8) testing free vs paid mode, default depth pre-selection & tickbox visibility, unaffordable depth disabling & Top up link, failed state, and `toppedUp` notice.
- [x] 4.4 Update `app/components/Account/CvUpload.vue` and `app/components/Account/SavedCvDetail.vue`:
  - Pass `creditsBalance`, `defaultDepth`, `alreadyRead`, `toppedUp`, and `returnTo` (`/account/cvs?cv={id}`) to `AccountCvReadPanel`.
  - In `SavedCvDetail.vue`, render `AccountCvReadPanel` below `AccountCvReadResult` when `cv.read !== null` as well as when `cv.read === null`, so already-read CVs can be re-read with credits.
- [x] 4.5 Update `app/components/Account/Credits/HistoryCard.vue` (render `'spend'` entries with `SparklesIcon`, `"CV read · {depth}"`, date + truncated `targetName`, `"−N"`) and `app/components/Account/Credits/WhatCreditsAreForCard.vue` (add `#tools` anchor with `scroll-mt-28` for settings link).

## 5. Pages, Settings & Analytics Verification (`CODE_STANDARDS.md` §2, §5, §6, §9.8)

- [x] 5.1 Update `app/pages/account/cv.vue` and `app/pages/account/cvs.vue`:
  - Load `useConsumerCredits().loadCredits()` on mount (so balance is ready for paid reads) and pass `creditsBalance`, `defaultDepth: profile?.defaultAiDepth ?? null`, `toppedUp` (from positive integer `route.query.toppedUp` on `/account/cvs`), the returned depth (valid `route.query.depth`), and `makeDefault` through `readCv`.
  - On `/account/cvs`, once `toppedUp` / `depth` are read, remove them from the address with `router.replace` (keeping `cv`), so a refresh doesn't show the banner again.
- [x] 5.2 Update `app/pages/account/credits.vue` and `app/components/Account/Credits/BuyBundlesCard.vue`:
  - Read `safeConsumerReturnPath(route.query.returnTo)`, pass it to `startCheckout`, and once webhook polling confirms `checkoutFulfilled`, navigate back to `returnTo` with `toppedUp={credits}` merged into the query string.
- [x] 5.3 Update `app/pages/account/settings.vue`:
  - Add `"AI depth"` nav link (`ai-depth`) and section (`Ask me each time` / `Base` / `Deeper` / `Deepest`), saving immediately via `updateProfile({ defaultAiDepth })`, reverting selection on failure, and linking `"what credits are for"` to `/account/credits#tools`.
- [x] 5.4 Update `app/pages/admin/consumer-credits.vue` so `'spend'` ledger entries display `"CV read · {depth} · {targetName}"` and `actorType === 'user'` displays `"User"`.
- [x] 5.5 Verify analytics compliance (`CODE_STANDARDS.md` §9.8): confirm no tracking executes before consent and no analytics hit or `page_location` carries salary, payment amounts, `returnTo`, `toppedUp`, or `session_id` query parameters.

## 6. Playwright E2E Tests (Mocked Endpoints Only, `CODE_STANDARDS.md` §10)

- [ ] 6.1 Update `e2e/support/consumerCv.ts` (`mockAll`'s credits/read server):
  - Extend `POST /api/account/cv/read` mock to use `freeCvReadUsedAt` + `creditCostFor` + `planCreditSpend` (free-first, oldest-bundle), persist `defaultAiDepth` when `makeDefault: true`, fail with `402 insufficient-credits` when short, and charge nothing on mocked `503` failure.
  - Extend `POST /api/account/credits/checkout` mock to validate & forward `returnTo` into `success_url` / `cancel_url`, and extend `PATCH /api/account` mock to persist `defaultAiDepth`.
- [ ] 6.2 Update `e2e/cv-upload.spec.ts` and `e2e/saved-cvs.spec.ts` where pre-5b tests asserted `cv-read-used`, verifying instead that a second/already-read CV transitions to paid CV read mode (`1/2/3` prices and balance).
- [ ] 6.3 Create `e2e/spend-credits.spec.ts` (running on both `chromium` and `firefox`, desktop `1280×900` and mobile `390×844` checking no horizontal overflow, mocked endpoints only, cookie banner Declined, GA/GTM aborted) covering:
  - Free first read (`no prices`, `"Read my CV"`, `"Make this my default"` checkbox once picked).
  - Paid read on both a never-read second CV and an already-read CV (`"Read it again with AI?"`, `1/2/3` prices, `"Read with AI · 2 credits"` + `"You have 12 credits"`, header pill updating after spend, and `"CV read · Deeper"` + `−2` in `/account/credits` History with free-first keeping the £5 bundle refundable).
  - Default depth flow: `"Make this my default"` sets `defaultAiDepth`, next panel pre-selects it with `"Your default"` and hides tickbox until changed; `/account/settings` `"AI depth"` card switches to Deepest and back to `"Ask me each time"`.
  - Not-enough credits & Top up round-trip: selecting Deepest with `1` credit disables button and shows `"You need 3 credits, you have 1."` + `"Top up"`, completing mocked checkout returns to `/account/cvs?cv=...&toppedUp=100` showing `"100 credits added. You can read your CV now."` ready to press Read.
  - Failed paid read (`503`): shows `"We couldn't read your CV just now. No credits were taken."`, button becomes `"Try again"`, balance & history unchanged.
  - Switch-off (`consumerAccountsEnabled: false`) & signed-out behaviour remain gated across `/account/cv`, `/account/cvs`, `/account/credits`, and `/account/settings`.
- [ ] 6.4 Run `pnpm test:e2e` and confirm all Chromium, Firefox, consent, and SSR specs pass.

## 7. Final Verification Gate (`AGENTS.md` §3 Phase 3–4, §5)

- [ ] 7.1 Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage` with `>= 80%` per-file coverage across all 4 metrics, `pnpm test:e2e`, and `pnpm test:rules`) and confirm exit code `0`.
- [ ] 7.2 Confirm `agy-pr-review` is installed (`command -v agy-pr-review`), run `agy-pr-review -p -b main`, verify every finding against the code, fix real critical/improvement findings as separate commits per `AGENTS.md` §4, and re-run `pnpm test:verify` + re-review until `[APPROVE AND MERGE]` with zero critical issues or improvements open.
- [ ] 7.3 Archive `spend-credits` and sync specs (`pnpm dlx @fission-ai/openspec archive spend-credits --yes`), run `pnpm test:verify` again, commit per `AGENTS.md` §4, push `feat/spend-credits`, and open one PR into `main` (carrying the `docs/5b-decisions` commit) with the `AGENTS.md` §5 Verification section.
