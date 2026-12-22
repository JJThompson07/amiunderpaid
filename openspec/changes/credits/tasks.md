<!-- cspell:ignore mockups testid testids unscored amiunderpaid hmac idempotently unrefunded ccount tickbox -->

# Tasks

> **Delivery:** one PR on `feat/credits` (cut from `docs/feature-progress-marks`, carrying the nine 5a doc commits) into `main`, UK-only (`country: 'uk'`), gated behind `consumerAccountsEnabled`, with zero production data writes. Execute Sections **0–8** in order. There are no post-merge tasks: the live Stripe setup is in the feature doc's rollout checklist (nothing goes live until every phase is in), so `credits` is archived in this PR.

## 0. Pre-Flight Verification & Test-Mode Stripe Setup (`CODE_STANDARDS.md` §9.1–§9.2, §10)

- [ ] 0.1 **Pre-flight (Josh):** Add the new Am I Underpaid Stripe **test-mode** keys (`CONSUMER_STRIPE_SECRET_KEY`, `CONSUMER_STRIPE_WEBHOOK_SECRET`) and a dedicated `CONSUMER_EMAIL_HASH_SECRET` (`openssl rand -hex 32`) to local `.env` and Vercel preview/dev env vars (never paste secrets in chat), and confirm automatic Stripe customer receipt emails are switched off on the Am I Underpaid Stripe account.
- [ ] 0.2 **Pre-flight verification (test mode, pinned `STRIPE_API_VERSION = '2026-03-25.dahlia'`):** Verify against the Am I Underpaid Stripe test account that `checkout.sessions.create` (`mode: 'payment'`, `payment_intent_data.metadata`), `checkout.session.completed`, `stripe.refunds.create({ payment_intent })`, and `charge.refunded` (including refunds triggered from the Stripe dashboard carrying `charge.metadata` copied from `payment_intent_data.metadata`) exist and emit the expected fields on `2026-03-25.dahlia`, and confirm that a `charge.refunded` payload has no `refunds` list while `refunds.list({ charge })` returns the dashboard-made refund (design §4). Record verified findings before implementing Section 3/4 Stripe code.
- [ ] 0.3 Create `scripts/stripe-setup-consumer-credits.ts` (using **relative** imports only, zero `~~/` aliases per `CODE_STANDARDS.md` §8; dry-run by default requiring `--execute` to write; refusing `sk_live_`/`rk_live_` keys unless `--live` is passed) to idempotently ensure the `Am I Underpaid Credits` product (`metadata.product = 'ami_credits'`) and GBP one-time prices (`ami_credits_30` at `500` pence, `ami_credits_100` at `1000` pence). Create `scripts/tests/stripe-setup-consumer-credits.spec.ts` (including a plain-`tsx` alias walk test and `>= 80%` coverage on all 4 metrics), run the script dry-run, then run `--execute` against **test mode** to create the test prices.

## 1. Shared Pure Utilities & Types (`CODE_STANDARDS.md` §8)

- [ ] 1.1 Create `shared/utils/credits.ts` defining:
  - Constants & bundle definitions: `WELCOME_CREDITS = 10`, `LOW_CREDITS_THRESHOLD = 10`, `REFUND_WINDOW_DAYS = 14`, `CONSUMER_CREDITS_PRODUCT = 'ami_credits'`, `CREDIT_BUNDLES` (`bundle_30`: `30` credits / `500` pence / `'ami_credits_30'`; `bundle_100`: `100` credits / `1000` pence / `'ami_credits_100'` / `bestValue: true`), and `TOOL_CREDIT_COSTS` (`cv_reread` `[1,2,3]`, `define_your_path` `[1,2,3]` comingSoon, `climb_job_title` `[1,2,3]` comingSoon, `climb_job_advert` `[3,4,5]` comingSoon, `climb_interview_prep` `[3,4,5]` comingSoon, `make_your_case` `[10,12,15]` comingSoon).
  - Pure `bundleSavingPercent(smaller, larger)` computing the percentage saving dynamically from the two bundle unit prices (`40`).
  - Ledger types & parsers (`CreditActorType`, `KnownCreditKind`, `CreditLedgerEntry`, `parseLedgerEntry`, `sortLedgerEntries`) accepting 5a kinds (`welcome`, `purchase`, `goodwill`, `refund`) and extensible for future positive/negative kinds (`referral`, `spend`) without changing stored entries.
  - Pure `computeCreditGauge(balance, entries)` returning `{ balance, full, percent, lowZonePercent, isLow, noteKind, lastTopUpAt }` (where `full` = balance right after newest unrefunded positive grant/top-up; `isLow` at `<= 10` while keeping the untouched `10/10` welcome grant non-amber per `credits.html`).
  - Pure `isPurchaseRefundable(entry, balance, nowMs)` enforcing `kind === 'purchase'`, `refundedAt === null`, `remainingCredits === amount`, `balance >= amount`, and `nowMs <= Date.parse(refundableUntil)`.
- [ ] 1.2 Create `shared/utils/tests/credits.spec.ts` verifying `bundleSavingPercent`, `TOOL_CREDIT_COSTS` prices (`base`/`deeper`/`deepest` including interview prep `3/4/5`), `computeCreditGauge` (new welcome `10/10`, bought `110/110`, spent to `6/110` low, refunded purchase restoring `full`, empty `0/0`), `isPurchaseRefundable` (unspent within 14d, spent, >14d, already refunded), and future `'referral'`/`'spend'` ledger parsing; confirm `>= 80%` coverage on all 4 metrics.
- [ ] 1.3 Extend `shared/utils/consumerAccount.ts` (if needed for profile exposure) and `shared/utils/tests/consumerAccount.spec.ts` keeping `freeCvReadUsedAt` / `freeCvReadDepth` intact.

## 2. Configuration, Security Rules & Rules Tests (`CODE_STANDARDS.md` §7, §9.1–§9.2)

- [ ] 2.1 Register `consumerStripeSecretKey`, `consumerStripeWebhookSecret`, and `consumerEmailHashSecret` in private `runtimeConfig` inside `nuxt.config.ts` (never under `public`, never reading `process.env` directly inside handlers).
- [ ] 2.2 Update `firestore.rules` with explicit `allow read, write: if false;` rules for `consumer_email_claims/{id}`, `consumer_stripe_events/{id}`, and `consumer_credit_receipts/{id}` (alongside `consumer_accounts/{uid}/{document=**}` covering `credit_ledger`).
- [ ] 2.3 Update `tests/firestore.spec.ts` to assert reads and writes are denied (for owner, other user, admin, and unauthenticated clients) on `consumer_accounts/alice/credit_ledger/e1`, `consumer_email_claims/claim1`, `consumer_stripe_events/evt1`, and `consumer_credit_receipts/cs1`; run `pnpm test:rules`.

## 3. Server Utilities, Ledger Transactions, Receipts & Once-Per-Email Enforcement (`CODE_STANDARDS.md` §7–§9)

- [ ] 3.1 Create `server/utils/consumer/stripe.ts` providing `getConsumerStripe()` (using `useRuntimeConfig().consumerStripeSecretKey` and pinned `STRIPE_API_VERSION = '2026-03-25.dahlia'`, throwing opaque `500` when unset, never referencing `stripeSecretKey`) and `resetConsumerStripe()`; add `server/utils/consumer/tests/stripe.spec.ts` (`>= 80%` coverage on all 4 metrics).
- [ ] 3.2 Create `server/utils/consumer/emailClaim.ts` providing `hashConsumerEmail(email, secret?)` (HMAC-SHA256 of trimmed lower-cased email with `useRuntimeConfig().consumerEmailHashSecret`, throwing opaque `500` when unset, never storing or logging the email), `getEmailClaim`, `isFreeCvReadClaimed`, and `CONSUMER_EMAIL_CLAIMS_COLLECTION = 'consumer_email_claims'`; add `server/utils/consumer/tests/emailClaim.spec.ts` (`>= 80%` coverage on all 4 metrics).
- [ ] 3.3 Update `server/utils/resend.ts` to support optional `replyTo?: string` on `EmailMessage`, and create `server/utils/consumer/creditReceiptEmail.ts` using `renderBrandedEmail` (`brand: 'amiunderpaid'`, `siteUrl: 'https://www.amiunderpaid.co.uk'`), `AUTH_FROM.amiunderpaid`, `replyTo: 'support@amiunderpaid.com'`, no VAT line, 14-day unspent refund note, and `consumer_credit_receipts/{sessionId}` idempotency + Resend `idempotencyKey`; add `server/utils/consumer/tests/creditReceiptEmail.spec.ts` (`>= 80%` coverage on all 4 metrics).
- [ ] 3.4 Create `server/utils/consumer/credits.ts` implementing transactional credit operations (`tx.get` before all writes):
  - `getConsumerCredits(uid, { email, emailVerified, checkoutSessionId, db, now })` calling `ensureWelcomeCredits` once per verified email (including pre-5a verified accounts), checking both `consumer_accounts/{uid}` and `consumer_email_claims/{emailHmac}` atomically, and returning `{ balance, gauge, entries, checkoutFulfilled }`.
  - `applyCreditPurchase(...)` atomically creating `consumer_stripe_events/{eventId}`, `credit_ledger/purchase_${sessionId}`, and updating `creditsBalance`, `creditsGaugeFull`, and `creditsLastTopUpAt`.
  - `applyCreditRefund(...)` atomically handling full refunds (`credit_ledger/refund_${refundId}`, marking purchase refunded, updating `creditsBalance` clamped at `0` with `supportAlert` if depleted, recomputing `creditsGaugeFull`).
  - `lookupAdminConsumerCreditsByEmail(email, { db, auth, now })`, `grantGoodwillCredits(...)`, and `refundConsumerPurchase(...)` (14-day unspent check, `stripe.refunds.create` with idempotency key `consumer-refund-${uid}-${entryId}`, opaque `503` on Stripe failure, `supportAlert` + `503` if Firestore fails after Stripe refund so `charge.refunded` webhook converges idempotently).
  - Add `server/utils/consumer/tests/credits.spec.ts` testing welcome-grant-once (verified, unverified, pre-5a, concurrent, re-joined email blocked), purchase idempotency (duplicate event & duplicate session), refund eligibility & Stripe/Firestore failure handling, goodwill grants, and `>= 80%` coverage on all 4 metrics.
- [ ] 3.5 Update `server/utils/consumer/account.ts` (`createConsumerAccount`, `getConsumerAccount`, `deleteConsumerAccount`) and `server/utils/cv/saved.ts` (`claimFreeCvReadAndSaveResult`):
  - Pass optional `email` into `createConsumerAccount` / `getConsumerAccount` so re-joined accounts see prior `freeCvReadUsedAt` from `consumer_email_claims`.
  - Update `claimFreeCvReadAndSaveResult` (when `email` is passed) to check and set `consumer_email_claims/{emailHmac}.freeCvReadUsed` inside its transaction.
  - Update `server/utils/consumer/tests/account.spec.ts` and `server/utils/cv/tests/saved.spec.ts` to verify `deleteConsumerAccount` removes `credit_ledger`, `consumer_email_claims` survives deletion, and a re-joined email cannot claim a second free CV read (`>= 80%` coverage on all 4 metrics).

## 4. Server API Routes & Middleware Gate (`CODE_STANDARDS.md` §7, §9.3–§9.4)

- [ ] 4.1 Add consumer IP/user rate limits (`creditsRead`, `creditsCheckout`) to `server/utils/consumer/account.ts` and create:
  - `server/api/account/credits/index.get.ts`: `defineConsumerHandler`, `requireConsumerAccountsEnabled()`, `limitConsumerByIp`, `requireConsumer`, `Cache-Control: private, no-store`, returns `getConsumerCredits(...)`.
  - `server/api/account/credits/checkout.post.ts`: `defineConsumerHandler`, `requireConsumerAccountsEnabled()`, `limitConsumerByIp`, `requireConsumer`, `limitConsumerByUser`, requires `emailVerified === true` (`403`), requires `consentAccepted === true` (`400`, `reason: 'consent-required'`), resolves server-defined bundle (`400` on invalid), calls Am I Underpaid Stripe Checkout (`500` missing config, `503` Stripe error, never naming Stripe), returns `{ url }`.
  - Add `server/api/account/credits/tests/credits.spec.ts` covering 404 switch-off, 401/403 auth & email verification, 400 missing consent / bad bundle, 429 rate limits, 500/503 opaque errors, and `>= 80%` coverage on all 4 metrics.
- [ ] 4.2 Create `server/api/stripe/consumer-webhook.post.ts` (isolated from `/api/stripe/webhook`): verifies signature over `readRawBody` (`500` missing secret, `400` invalid/missing signature), handles `checkout.session.completed`, `checkout.session.async_payment_succeeded`, and `charge.refunded` for `ami_credits` (fetching the refund with `refunds.list({ charge })`, `503` if that call fails, with a test that the handler never reads `charge.refunds`), sends Resend receipt (`503` on send failure so Stripe retries without re-crediting), and acknowledges unrelated events; add `server/api/stripe/tests/consumer-webhook.spec.ts` (`>= 80%` coverage on all 4 metrics).
- [ ] 4.3 Update `server/api/account/cv/read.post.ts`, `server/api/account/index.get.ts`, and `server/api/account/index.post.ts` to pass `email` to `isFreeCvReadClaimed` / `claimFreeCvReadAndSaveResult` / `getConsumerAccount` / `createConsumerAccount` (refusing Anthropic calls with `403` `free-read-already-used` for claimed emails); update `server/api/account/cv/tests/read.spec.ts` and `server/api/account/tests/account.spec.ts` (`>= 80%` coverage on all 4 metrics).
- [ ] 4.4 Create admin endpoints under `server/api/admin/consumer-credits/`:
  - `server/api/admin/consumer-credits/index.get.ts` (`await verifyAdmin(event);` first, `Cache-Control: no-store`)
  - `server/api/admin/consumer-credits/[uid]/goodwill.post.ts` (`await verifyAdmin(event);` first)
  - `server/api/admin/consumer-credits/[uid]/refund.post.ts` (`await verifyAdmin(event);` first)
  - Add `server/api/admin/consumer-credits/tests/consumer-credits.spec.ts` (`>= 80%` coverage on all 4 metrics) and verify `server/api/admin/tests/handlers-verify-admin.spec.ts` passes across all three new handlers.
- [ ] 4.5 Update `server/middleware/tests/consumer-account-gate.spec.ts` to test `/account/credits` and `/%61ccount/credits` return `404` when `consumerAccountsEnabled` is `false`.

## 5. Internationalisation & Privacy Policy (`CODE_STANDARDS.md` §6, `openspec/specs/privacy-disclosures`)

- [ ] 5.1 Update `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json` in lockstep (verbatim mock-up copy unmarked; new copy marked `[JOSH_WORDING: ...]`):
  - Unify shared depth labels and one-line descriptions under `account.depths.{base,deeper,deepest}.{label,description}` (all 6 marked `[JOSH_WORDING: ...]`, shared by `CvReadPanel.vue`, `cvs.vue`, and `/account/credits`).
  - Add `account.credits.*` strings (header pill, `/account/credits` title/subtitle, Stripe return banners, fuel gauge notes & `"Running low"` / `"Top up"`, bundle cards & `"Best value"` / `"{percent}% less per credit"`, exact consent tickbox & Stripe/refund/no-VAT line, `"What credits are for"` tools & `"Coming soon"` tags, ledger history rows with `en-GB` dates, empty/verify/error/cancelled states).
  - Add `account.delete.credits-warning` (`"You have {count} credits. Deleting your account removes them, and they can't be refunded."`, plus singular `[JOSH_WORDING: ...]`).
- [ ] 5.2 Update `i18n/locales/{en-GB,en-US}/navbar.json` with `"consumer-credits": "Consumer Credits"`.
- [ ] 5.3 Update `app/pages/privacy-policy.vue` and `i18n/locales/{en-GB,en-US}/privacy-policy.json` (marked `[JOSH_WORDING: ...]`, rendered ONLY when `consumerAccountsEnabled === true`): update Section 3 Stripe processor description via `stripe.desc-accounts` and add Section 7 paragraph `'8'` disclosing the credit balance/ledger, Resend receipts, loss of credits on account deletion, and retention of the keyed-HMAC once-per-email record (`consumer_email_claims`) after deletion.
- [ ] 5.4 Run `pnpm lint:i18n` and verify zero missing or extra keys between `en-GB` and `en-US`.

## 6. Client Composable, Components & Pages (`CODE_STANDARDS.md` §3–§5, §8, §9.8)

- [ ] 6.1 Create `app/composables/useConsumerCredits.ts` using `useState('consumer-credits', () => null)` keyed per `user.value?.uid` (`useCurrentUser()` per `CODE_STANDARDS.md` §3), exposing `balance`, `gauge`, `entries`, `loaded`, `loading`, `checkoutFulfilled`, `loadCredits(options?)`, `startCheckout(bundleId, consentAccepted)`, `clearCredits()`, and `errorMessage(error)` (mapping `consent-required` / `email-verification-required` / `400` / `403` / `429` / `503`). Create `app/composables/tests/useConsumerCredits.spec.ts` (`>= 80%` coverage on all 4 metrics).
- [ ] 6.2 Update `app/composables/useConsumerAccount.ts` so `signOut()` and `deleteAccount()` call `clearCredits()`, and update `app/composables/tests/useConsumerAccount.spec.ts` (`>= 80%` coverage).
- [ ] 6.3 Update `app/components/Account/HeaderLinks.vue` (inside `<ClientOnly>`, UK-only `locale !== 'en-US'`, non-admin, `consumerAccountsEnabled === true`) to load credits when signed in and render the credits pill linking to `/account/credits` (with `ring-2 ring-warning-500` when `gauge.isLow`; hidden when signed out or disabled).
- [ ] 6.4 Update `app/components/Account/CvReadPanel.vue` and `app/pages/account/cvs.vue` to read the shared `account.depths.*` i18n keys.
- [ ] 6.5 Update `app/pages/account/index.vue` and `app/components/Account/VerifyEmail.vue` / `app/pages/account/settings.vue` so:
  - Verified `/account` dashboard visits and `@verified` transitions trigger `loadCredits(true)` (granting pre-5a / newly-verified welcome credits once).
  - `/account/settings` loads credits so `app/components/Account/DeleteAccountModal.vue` displays `account.delete.credits-warning` whenever `balance > 0`.
- [ ] 6.6 Create `app/pages/account/credits.vue` (`country: 'uk'`, `middleware: ['consumer-enabled', 'consumer']`, `AccountPageShell`) and sub-components under `app/components/Account/Credits/` (`FuelGaugeCard.vue`, `BuyBundlesCard.vue`, `WhatCreditsAreForCard.vue`, `HistoryCard.vue`) matching `credits.html` on desktop and stacking vertically on mobile (`< 900px`), including Stripe return polling on `?checkout=success&session_id=...`, consent tickbox gating Buy buttons, depth tabs, and `en-GB` date formatting.
- [ ] 6.7 Update `app/components/AmI/NavBar.vue` (adding `/admin/consumer-credits` to `adminGroup`) and create `app/pages/admin/consumer-credits.vue` (`definePageMeta({ middleware: 'admin' })`) for email lookup, balance/history table, goodwill grant form, and 14-day unspent refund action.
- [ ] 6.8 Verify analytics compliance (`CODE_STANDARDS.md` §9.8): confirm no tracking runs before consent and no analytics event or `page_location` carries salary, payment amount, bundle, or Stripe `session_id` query parameters.

## 7. Playwright E2E Tests (Mocked Endpoints Only, `CODE_STANDARDS.md` §10)

- [ ] 7.1 Update `e2e/support/consumerCv.ts` (`mockAll` mocking `GET /api/account/credits`, `POST /api/account/credits/checkout`, and `welcomeCreditsGranted` / `freeCvReadUsed`), `e2e/consumer-profile.spec.ts` (delete modal credits warning + zero-credits omission + header pill), and `e2e/dashboard.spec.ts` (preserving 4a dashboard-body exclusions while allowing the header pill).
- [ ] 7.2 Create `e2e/credits.spec.ts` (running on both `chromium` and `firefox`, desktop `1280×900` and mobile `390×844`, mocked endpoints only, cookie banner Declined, GA/GTM aborted) covering:
  - Header pill visibility (signed-in UK consumer vs signed-out, admin, `en-US`, and `consumerAccountsEnabled: false`).
  - `/account/credits` states matching `credits.html`: `"Just joined"` (`10` welcome credits, white gauge, no Running low), `"Has bought credits"` (`110`, refundable date in history), `"Back from Stripe"` (`"Payment received. Adding your credits…"` while polling -> `"100 credits added. We've emailed your receipt."`), and `"Running low"` (`6/110` amber gauge + `"Running low"` + `"Top up"`).
  - Consent tickbox gating Buy buttons (`disabled` until ticked) and checkout redirect trigger.
  - `"What credits are for"` `Base` / `Deeper` / `Deepest` tabs switching all prices (including interview prep `3/4/5`) and `"Coming soon"` badges.
  - Mobile `390px` vertical stack order and signed-out redirect (`/account/login?redirect=/account/credits`) + switch-off `404` behaviour.
- [ ] 7.3 Run `pnpm test:e2e` and confirm all Chromium, Firefox, consent, and SSR specs pass.

## 8. Final Verification Gate (`AGENTS.md` §3 Phase 3–4, §5)

- [ ] 8.1 Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage` with `>= 80%` per-file coverage across all 4 metrics, `pnpm test:e2e`, and `pnpm test:rules`) and confirm exit code `0`.
- [ ] 8.2 Confirm `agy-pr-review` is installed (`command -v agy-pr-review`), run `agy-pr-review -p -b main`, verify every finding against the code, fix real critical/improvement findings as separate commits per `AGENTS.md` §4, and re-run `pnpm test:verify` + re-review until `[APPROVE AND MERGE]` with zero critical issues or improvements open.
- [ ] 8.3 Archive `credits` and sync its specs (`AGENTS.md` §3 Phase 4) in this PR, re-run `pnpm test:verify`, then commit per `AGENTS.md` §4, push `feat/credits`, and open one PR into `main` (carrying the nine `docs/feature-progress-marks` commits) with the `AGENTS.md` §5 Verification section.
