<!-- cspell:ignore mockups testid testids unscored amiunderpaid hmac dialog subcollection idempotently unrefunded topup -->

# Technical Design

## Context

Verified current state on `docs/feature-progress-marks` (post-`dashboard-history` PR #227):

- **Existing BenchmarkMyRole Stripe setup (MUST NOT reuse):**
  - `server/api/stripe/webhook.post.ts`, `server/utils/api/billing.ts` (`getStripe()`, pinned `STRIPE_API_VERSION = '2026-03-25.dahlia'`, `stripe_events` dedupe), `server/api/developer/checkout.post.ts`, and `nuxt.config.ts` (`stripeSecretKey`, `stripeWebhookSecret`, `public.stripePublicKey`).
  - Verified in `node_modules/stripe/esm/apiVersion.d.ts`, `Sessions.d.ts`, `Charges.d.ts`, `Refunds.d.ts`, and `Events.d.ts` that `stripe` `^22.0.1` pins `ApiVersion = "2026-03-25.dahlia"` and supports `mode: 'payment'` Checkout Sessions with `payment_intent_data.metadata`, `refunds.create({ payment_intent })`, `charge.refunded` events (carrying `charge.payment_intent`, `charge.refunded`, `charge.amount_refunded`, `charge.metadata`, and `charge.refunds.data`), and `webhooks.constructEvent`.
- **Consumer accounts & deletion (`server/utils/consumer/account.ts`, `shared/utils/consumerAccount.ts`):**
  - `defineConsumerHandler`, `requireConsumerAccountsEnabled`, `limitConsumerByIp`, `limitConsumerByUser`, `requireConsumer`, and `requireRecentConsumer`.
  - `deleteConsumerAccount(uid)` checks `api_accounts/{uid}`, `users/{uid}`, and `auth.getUser(uid)` first, then calls `db.recursiveDelete(consumer_accounts/{uid})`.
- **Free CV read (`server/api/account/cv/read.post.ts`, `server/utils/cv/saved.ts`, `app/pages/account/cv.vue`, `app/pages/account/cvs.vue`, `app/components/Account/CvReadPanel.vue`):**
  - Checks `profile.freeCvReadUsedAt !== null` in both UI and `read.post.ts`, and atomically sets `freeCvReadUsedAt` + `freeCvReadDepth` in `claimFreeCvReadAndSaveResult`.
  - Depth selector copy currently lives in `account.cv.read.depths.{base,deeper,deepest}.{label,description}` in `i18n/locales/{en-GB,en-US}/account.json`.
- **HMAC & email patterns:**
  - `hashKey` in `server/utils/api/keys.ts` (`createHmac('sha256', secret).update(key).digest('hex')` with `useRuntimeConfig()`).
  - `server/utils/resend.ts` (`resendSender`), `server/utils/emailTemplate.ts` (`renderBrandedEmail` with `brand: 'amiunderpaid'`, `siteUrl: 'https://www.amiunderpaid.co.uk'`), `server/utils/authEmails.ts` (`AUTH_FROM.amiunderpaid = 'Am I Underpaid <account@amiunderpaid.com>'` — `amiunderpaid.com` is verified in Resend while `amiunderpaid.co.uk` is not), and `server/utils/supportAlert.ts` (`supportAlert`).
- **Delete modal & settings (`app/pages/account/settings.vue`, `app/components/Account/DeleteAccountModal.vue`):**
  - `DeleteAccountModal.vue` renders `account.delete.warning` and `account.delete.shared-login` inside the confirmation dialog.
- **Header & account pages (`app/layouts/default.vue`, `app/components/AmI/NavBar.vue`, `app/components/Account/HeaderLinks.vue`, `server/middleware/consumer-account-gate.ts`):**
  - Desktop header (`default.vue`) renders `<AccountHeaderLinks />` in the top-right slot; compact/mobile header (`AmI/NavBar.vue`) renders `<AccountHeaderLinks mobile />` inside the menu drawer so items never overlap (`consumer-profile` spec).
  - `AmI/NavBar.vue` defines `adminGroup` links for admin pages; `server/api/admin/tests/handlers-verify-admin.spec.ts` asserts every handler under `server/api/admin/` calls `await verifyAdmin(event)` first.

### Pre-flight 0.2 results (Claude, 23 Dec 2026, Amiunderpaid sandbox `acct_1UibzhDsN9N5fcln`, restricted test key)

- The restricted key (Checkout Sessions, Prices, Products, Charges and Refunds: Write) belongs to the same sandbox the Stripe CLI listens to, and can `prices.list`, create a `mode: 'payment'` Checkout Session with `metadata` + `payment_intent_data.metadata`, `refunds.create({ payment_intent })` with refund `metadata` (`adminUid` survives), and `refunds.list({ charge })`.
- A new session has `payment_intent: null`; the payment ID is a plain string on the completed session in the webhook, so the purchase entry takes it from there.
- **Adaptive Pricing is on by default** (`adaptive_pricing: { enabled: true }`): Stripe may charge overseas buyers in their own currency, which would break the webhook's `gbp` / bundle-price check. Every session MUST pass `adaptive_pricing: { enabled: false }` (verified: the session then stays `gbp` at the bundle price).
- A charge inherits its PaymentIntent's metadata (`product: 'ami_credits'`, `uid`), so `charge.refunded` can identify a credits purchase. Neither a retrieved charge nor the `charge.refunded` payload carries a `refunds` list (confirming §4's `refunds.list`).
- **Events arrive on the account's default API version (`2026-11-18.endive`), not the pinned `2026-03-25.dahlia`.** `stripe listen` uses the account default. On `endive` the fields the webhook reads are present with the same shapes: session `id`, `payment_status`, `amount_total`, `currency`, `metadata`, `payment_intent` (string); charge `id`, `refunded`, `amount_refunded`, `metadata`, `payment_intent`. The webhook reads only these fields, defensively (unknown shape → support alert, event recorded as ignored), and the live endpoint is registered with API version `2026-03-25.dahlia` (rollout checklist).

## Goals / Non-Goals

**Goals:**

- Separate Am I Underpaid Stripe billing completely from BenchmarkMyRole (`runtimeConfig`, webhook route, Stripe product/prices, and event dedupe collection).
- Guarantee strict consistency between `consumer_accounts/{uid}.creditsBalance` and `consumer_accounts/{uid}/credit_ledger` via Firestore transactions, deterministic document IDs, and atomic Stripe event/session dedupe.
- Enforce once-per-email welcome credits (`10` on verified email, including pre-5a accounts) and once-per-email free CV read across account deletion via keyed-HMAC `consumer_email_claims` without storing raw emails.
- Deliver `/account/credits`, the header credits pill, branded Resend receipts, delete-account credit warning, privacy policy disclosures, and `/admin/consumer-credits` matching `credits.html` and `CODE_STANDARDS.md`.

**Non-Goals:**

- Spending credits or AI depth default in settings (Phase 5b).
- Stored reports / PDFs / tool history (Phase 5c+).
- First-job-hunt offer (Phase 8) or referrals implementation (only schema extensibility here).
- Creating live-mode Stripe prices, keys or the live webhook in this change. Nothing in the accounts feature goes live until every phase is in (Josh, 22 Dec 2026), so the live Stripe setup is tracked in the feature doc's rollout checklist beside switching `consumerAccountsEnabled` on, not as a post-merge task here, and `credits` is archived in its own PR.

## Decisions

### 1. Firestore Shape, Ledger Extensibility, Once-Per-Email Record, and Rules

- **Parent document fields on `consumer_accounts/{uid}`:**
  - `creditsBalance: number` (non-negative integer, defaults to `0` when absent on pre-5a docs)
  - `creditsGaugeFull: number` (non-negative integer, defaults to `0` when absent)
  - `creditsLastTopUpAt: string | null` (ISO-8601 UTC timestamp of the last top-up/grant)
  - `welcomeCreditsGrantedAt: string | null` (ISO-8601 UTC timestamp when the 10 welcome credits were granted)
  - `welcomeCreditsCheckedAt: string | null` (ISO-8601 UTC timestamp set when a verified account was checked and found already claimed on another deleted account, preventing repeated claim transactions on every request while keeping `welcomeCreditsGrantedAt: null`)
- **Ledger subcollection `consumer_accounts/{uid}/credit_ledger/{entryId}`:**
  - Every mutation to `creditsBalance` runs inside `db.runTransaction` together with creating (or updating) the corresponding `credit_ledger` doc, so balance and ledger cannot drift.
  - **Entry fields:**
    ```ts
    export type CreditActorType = 'system' | 'stripe' | 'admin' | 'user';
    // Known kinds in 5a; reader accepts future kinds such as 'referral' and 'spend' without migration
    export type KnownCreditKind =
      'welcome' | 'purchase' | 'goodwill' | 'refund' | 'spend' | 'referral';

    export type CreditLedgerEntry = {
      id: string;
      kind: string; // 'welcome' | 'purchase' | 'goodwill' | 'refund' in 5a; future-safe string
      amount: number; // signed integer (+10, +30, +100, +N, -30, -100, etc.)
      balanceAfter: number; // integer >= 0 after applying this entry
      createdAt: string; // ISO-8601 UTC timestamp
      actorType: CreditActorType;
      actorUid: string | null; // admin uid when actorType === 'admin', else null
      reason: string | null; // required for 'goodwill'; optional otherwise
      // Purchase-only fields (null/omitted on non-purchase entries):
      bundleId: 'bundle_30' | 'bundle_100' | null;
      pricePence: number | null;
      currency: 'gbp' | null;
      stripeCheckoutSessionId: string | null;
      stripePaymentIntentId: string | null;
      stripeChargeId: string | null;
      refundableUntil: string | null; // createdAt + 14 days
      remainingCredits: number | null; // starts equal to amount; supports 5b spending without migration
      refundedAt: string | null;
      refundEntryId: string | null;
      stripeRefundId: string | null;
      // Refund-only fields:
      refundedPurchaseId: string | null;
      refundedPricePence: number | null;
    };
    ```
  - **Extensibility for referrals (later) and spending (5b):** Storing `kind` as a string and ensuring `shared/utils/credits.ts` (`parseLedgerEntry`, `sortLedgerEntries`, `computeCreditGauge`) treats any positive unknown/future kind (such as `'referral'`) as a top-up/grant and any negative kind (such as `'spend'`) as a spend ensures future phases can append new kinds without touching or migrating stored 5a entries. Keeping `remainingCredits` on `purchase` entries allows 5b to decrement consumed bundle credits when spending without changing 5a's schema.
  - **Deterministic document IDs:**
    - Welcome grant: `'welcome'` (impossible to insert twice).
    - Purchase: `purchase_${stripeCheckoutSessionId}` (impossible to insert twice for one Checkout Session).
    - Refund: `refund_${stripeRefundId}` (impossible to apply the same Stripe refund twice).
    - Goodwill grant: auto-generated Firestore doc ID.
- **Once-per-email record `consumer_email_claims/{emailHmac}`:**
  - Document ID: `createHmac('sha256', secret).update(email.trim().toLowerCase()).digest('hex')` using `useRuntimeConfig().consumerEmailHashSecret` (`CONSUMER_EMAIL_HASH_SECRET` in `.env` / Vercel).
  - Dedicated secret separate from `apiKeyPepper` so BenchmarkMyRole and Am I Underpaid secrets stay isolated (`Platform decision 2 & 3`, `CODE_STANDARDS.md` §9.1–§9.2). Missing secret throws opaque HTTP `500`.
  - Document fields (ONLY the two flags and their dates; **never** store the email address):
    ```ts
    export type ConsumerEmailClaim = {
      welcomeCreditsGranted: boolean;
      welcomeCreditsGrantedAt: string | null;
      freeCvReadUsed: boolean;
      freeCvReadUsedAt: string | null;
    };
    ```
  - **Deletion survival:** `deleteConsumerAccount` (`server/utils/consumer/account.ts`) runs `db.recursiveDelete(consumer_accounts/{uid})`, which deletes `credit_ledger` alongside `saved_cvs`, `cv_versions`, and `salary_history`, while **leaving `consumer_email_claims/{emailHmac}` intact**.
- **Webhook & receipt dedupe collections:**
  - `consumer_stripe_events/{eventId}`: distinct from BenchmarkMyRole's `stripe_events` (`Platform decision 2`).
  - `consumer_credit_receipts/{sessionId}`: tracks receipt email delivery once per purchase session.
- **Firestore security rules (`firestore.rules`):**
  - `consumer_accounts/{uid}/{document=**}` already denies all client reads and writes (`allow read, write: if false;`), covering `credit_ledger`.
  - Add explicit `allow read, write: if false;` rules for `consumer_email_claims/{id}`, `consumer_stripe_events/{id}`, and `consumer_credit_receipts/{id}`, with assertions for all four in `tests/firestore.spec.ts`.

### 2. Private `runtimeConfig`, Separate Stripe Client, and Setup Script

- **Register in `nuxt.config.ts` private `runtimeConfig` (`CODE_STANDARDS.md` §9.1–§9.2):**
  ```ts
  consumerStripeSecretKey: process.env.CONSUMER_STRIPE_SECRET_KEY,
  consumerStripeWebhookSecret: process.env.CONSUMER_STRIPE_WEBHOOK_SECRET,
  consumerEmailHashSecret: process.env.CONSUMER_EMAIL_HASH_SECRET,
  ```
- **Client wrapper (`server/utils/consumer/stripe.ts`):**
  - `getConsumerStripe()` instantiates a memoised `Stripe` client with `config.consumerStripeSecretKey` and `STRIPE_API_VERSION = '2026-03-25.dahlia'` (same pinned version as `server/utils/api/billing.ts`, verified in `node_modules/stripe/esm/apiVersion.d.ts`).
  - Missing key throws opaque `500` (`createError({ statusCode: 500, statusMessage: 'Credits are misconfigured.' })`). Never imports or falls back to `stripeSecretKey`.
  - `resetConsumerStripe()` exported for tests.
- **Stripe product/price setup script (`scripts/stripe-setup-consumer-credits.ts`):**
  - Imports shared constants via **relative paths** (never `~~/`, per `CODE_STANDARDS.md` §8, verified by an import-chain test in `scripts/tests/stripe-setup-consumer-credits.spec.ts`).
  - **Dry-run by default** (`CODE_STANDARDS.md` §10): prints planned product/prices and exits with zero writes unless `--execute` is passed; refuses `sk_live_`/`rk_live_` keys unless `--live` is also passed.
  - Idempotently ensures product `Am I Underpaid Credits` (`metadata.product = 'ami_credits'`) and two one-time GBP prices (`lookup_key: 'ami_credits_30'` at `500` pence, `'ami_credits_100'` at `1000` pence). Live prices are created by Josh from the feature doc's rollout checklist (`--execute --live`) and are never auto-created in PR code paths.

### 3. Checkout Endpoint & Success Return Flow

- **`POST /api/account/credits/checkout` (`server/api/account/credits/checkout.post.ts`):**
  - `defineConsumerHandler`, `requireConsumerAccountsEnabled()` (`404` when off), `limitConsumerByIp(event, 'creditsCheckout')` (`10`/min), `requireConsumer(event)` (`401`), `limitConsumerByUser(event, uid, 'creditsCheckout')` (`10`/15min).
  - Requires `emailVerified === true` and `email !== null` (`403`, `reason: 'email-verification-required'`), matching `stripe-checkout-security` so receipts and verified welcome rules hold.
  - Parses `{ bundleId, consentAccepted }`:
    - `consentAccepted !== true` -> `400` (`reason: 'consent-required'`).
    - Unknown `bundleId` -> `400` (`reason: 'invalid-bundle'`). Never reads price or credit count from the request body.
  - Checks `getConsumerAccount(uid)` exists (`404` if missing).
  - Resolves price ID in Am I Underpaid's Stripe account via `stripe.prices.list({ lookup_keys: [bundle.stripeLookupKey], active: true, limit: 1 })`. Missing price -> logs and throws `500` (misconfigured); Stripe SDK failure -> logs `redactCredentials(...)` and throws opaque `503` (`CODE_STANDARDS.md` §9.3–§9.4).
  - Creates Checkout Session (`mode: 'payment'`):
    - `line_items: [{ price: priceId, quantity: 1 }]`
    - `customer_email: email`
    - `client_reference_id: uid`
    - `adaptive_pricing: { enabled: false }` (pre-flight 0.2: on by default, it can charge in another currency)
    - `metadata: { product: 'ami_credits', uid, bundleId: bundle.id, credits: String(bundle.credits), consentAccepted: 'true' }`
    - `payment_intent_data: { metadata: { product: 'ami_credits', uid, bundleId: bundle.id, credits: String(bundle.credits) } }`
    - `success_url: ${origin}/account/credits?checkout=success&session_id={CHECKOUT_SESSION_ID}`
    - `cancel_url: ${origin}/account/credits?checkout=cancelled`
  - Returns `{ url: session.url }`.
- **Success page waiting flow (`/account/credits`):**
  - Never credits from the browser or calls Stripe from `GET /api/account/credits`.
  - When `route.query.checkout === 'success'` and `session_id` is present (`cs_...`):
    - `GET /api/account/credits?sessionId=...` checks whether `credit_ledger/purchase_${sessionId}` already exists for `uid` and returns `{ ..., checkoutFulfilled: { credits } | null }` (never exposing raw Stripe IDs unless needed).
    - While `checkoutFulfilled` is `null`, the page displays `"Payment received. Adding your credits…"` and polls `GET /api/account/credits?sessionId=...` every `1500ms` (up to `15` attempts, stopping immediately on `onBeforeUnmount`).
    - Once `checkoutFulfilled` is non-null, polling stops, the banner switches to `"{credits} credits added. We've emailed your receipt."`, and the gauge, history, and header pill (`useConsumerCredits` `useState`) update together.
    - If polling exhausts before the webhook arrives, shows a calm non-error notice with a manual `"Check again"` button. If `route.query.checkout === 'cancelled'`, shows a neutral cancellation note.

### 4. Webhook Endpoint & Receipt Email

- **`POST /api/stripe/consumer-webhook` (`server/api/stripe/consumer-webhook.post.ts`):**
  - Completely separate from `/api/stripe/webhook` (`Platform decision 2`).
  - Checks `consumerStripeWebhookSecret` (`500` if unset), reads `readRawBody(event)` + `stripe-signature` header (`400` if missing or `constructEvent` fails).
  - **Events handled:**
    1. `checkout.session.completed` & `checkout.session.async_payment_succeeded`:
       - Filter: `session.metadata?.product === 'ami_credits'` and `session.payment_status === 'paid'`.
       - Validate `uid`, `bundleId` in `CREDIT_BUNDLES`, `session.amount_total === bundle.pricePence`, and `session.currency === 'gbp'`; unexpected mismatch alerts support and records `consumer_stripe_events/{event.id}` as ignored so Stripe does not infinitely retry corrupt metadata.
       - Atomic transaction (`applyCreditPurchase` in `server/utils/consumer/credits.ts`):
         - Reads `seenRef` (`consumer_stripe_events/{event.id}`), `accountRef`, `purchaseRef` (`credit_ledger/purchase_${session.id}`).
         - If `seen.exists`, returns `{ outcome: 'duplicate' }`.
         - If `purchaseSnap.exists` (e.g. a second event for the same Checkout Session), writes `tx.create(seenRef, { type: event.type, sessionId: session.id, ignored: true, reason: 'session-already-applied', processedAt: at })` and returns `{ outcome: 'duplicate' }`.
         - Otherwise reads `balanceBefore = currentCreditsBalance(accountData)`, sets `balanceAfter = balanceBefore + bundle.credits`, creates `purchaseRef`, updates `accountRef` (`creditsBalance: balanceAfter`, `creditsGaugeFull: balanceAfter`, `creditsLastTopUpAt: at`, `updatedAt: at`), and creates `seenRef`.
       - **Receipt email (`sendCreditReceiptEmail`):**
         - Runs after `applyCreditPurchase` returns `'applied'` or `'duplicate'` (checking `consumer_credit_receipts/{session.id}` so a redelivered event after a previous email failure retries ONLY the email without double-crediting!).
         - Uses `renderBrandedEmail` (`brand: 'amiunderpaid'`, `siteUrl: 'https://www.amiunderpaid.co.uk'`) via `resendSender` (`AUTH_FROM.amiunderpaid`), `replyTo: 'support@amiunderpaid.com'` (extending `EmailMessage` in `server/utils/resend.ts` with optional `replyTo?: string`), and Resend `idempotencyKey: 'consumer-credit-receipt-' + session.id`.
         - No VAT line: rows are `Bought`, `Paid` (`£5.00` / `£10.00`), `Date` (`en-GB` UTC), and `Your balance`, plus the 14-day refund note (`"by replying to this email"`) and `"See your credits"` button.
         - If sending throws, logs redacted error and throws HTTP `503` so Stripe redelivers (`sendBillingEmail` pattern in `server/utils/api/billingEmails.ts`); if Resend key is unset in dev/test (`!send`), logs and returns `'no-sender'` without throwing.
    2. `charge.refunded`:
       - Filter: `charge.metadata?.product === 'ami_credits'`.
       - If `!charge.refunded` (unexpected partial refund from Stripe dashboard), alerts support via `supportAlert` and records `consumer_stripe_events/{event.id}` (`ignored: true, reason: 'partial-refund'`) rather than mis-removing a full bundle.
       - For full refund (`charge.refunded === true`): extracts `uid = charge.metadata.uid`, `paymentIntentId = idOf(charge.payment_intent)`, and the refund itself. The `charge` in the webhook payload does **not** carry its refunds on this API version (`Charge.refunds` is optional and not included unless expanded, since API version 2022-11-15), so the handler fetches them with `getConsumerStripe().refunds.list({ charge: charge.id, limit: 10 })` and takes the newest `succeeded`/`pending` refund (`refundId`, `adminUid = refund.metadata?.adminUid ?? null`). A failure of that call throws `503` so Stripe redelivers; nothing is written before it succeeds. Pre-flight 0.2 confirms in test mode that the payload has no `refunds` list and that `refunds.list` returns the dashboard refund.
       - Calls the shared idempotent `applyCreditRefund` transaction:
         - Reads `seenRef` (`consumer_stripe_events/{event.id}`), `accountRef`, `purchaseQuery` (matching `stripePaymentIntentId === paymentIntentId` & `kind === 'purchase'`), and `refundRef` (`credit_ledger/refund_${refundId}`).
         - If `seen.exists`, returns `'duplicate'`.
         - If purchase is already marked `refundedAt !== null` or `refundRef.exists` (for instance, admin already processed it), creates `seenRef` (`alreadyRefunded: true`) and returns `'already-refunded'` without deducting credits twice.
         - Otherwise marks purchase `refundedAt`, `refundEntryId`, `stripeRefundId`, creates `refundRef` (`amount: -purchase.amount`, `balanceAfter: Math.max(0, balanceBefore - purchase.amount)`), updates `creditsBalance` (recomputing `creditsGaugeFull` from the remaining active ledger via `computeCreditGauge` so refunding a top-up restores the gauge's full mark cleanly!), and creates `seenRef`. If `balanceBefore < purchase.amount` (e.g. a dashboard refund after partial spend), clamps `creditsBalance` at `0` and triggers `supportAlert`.

### 5. Welcome Credits & Once-Per-Email Free CV Read Enforcement

- **Welcome credits (`ensureWelcomeCredits` in `server/utils/consumer/credits.ts`):**
  - Called inside `GET /api/account/credits` (invoked on `/account` dashboard load, `/account/credits` load, and header pill load for verified users).
  - If `!emailVerified || !email`, makes no grant.
  - Fast path: if `account.welcomeCreditsGrantedAt !== null` or `account.welcomeCreditsCheckedAt !== null`, skips the write transaction and just reads balance + ledger.
  - Otherwise enters `db.runTransaction` (all `tx.get`s first: `accountRef`, `claimRef`, `ledgerRef.doc('welcome')`):
    - If `account.welcomeCreditsGrantedAt` exists OR `welcomeDoc.exists` OR `claim.welcomeCreditsGranted === true`:
      - Marks `account.welcomeCreditsCheckedAt = at` if unset (without setting `welcomeCreditsGrantedAt`) and returns `{ granted: false }`.
    - Otherwise adds `WELCOME_CREDITS` (`10`), creates `credit_ledger/welcome` (`kind: 'welcome'`, `amount: 10`, `actorType: 'system'`), sets `claimRef` (`{ welcomeCreditsGranted: true, welcomeCreditsGrantedAt: at }` with `{ merge: true }`), and updates `accountRef` (`creditsBalance`, `creditsGaugeFull`, `creditsLastTopUpAt`, `welcomeCreditsGrantedAt`, `welcomeCreditsCheckedAt`).
- **Once-per-email free CV read (`server/api/account/cv/read.post.ts`, `server/utils/cv/saved.ts`, `server/utils/consumer/account.ts`):**
  - In `read.post.ts`: pass `email` from `requireConsumer(event)`. Before calling `readCvWithAi`, check `isFreeCvReadClaimed(email)` alongside `profile.freeCvReadUsedAt !== null` so an email that already used its free read on a deleted account fails immediately with `403` (`reason: 'free-read-already-used'`) and zero Anthropic calls.
  - In `claimFreeCvReadAndSaveResult(uid, cvId, read, { db, email })`: inside the existing transaction, read `claimRef` alongside `account` and `cvRef` (when `email` is provided); refuse (`return false`) if `claim.freeCvReadUsed === true`; on success, write `tx.set(claimRef, { freeCvReadUsed: true, freeCvReadUsedAt: read.readAt }, { merge: true })` atomically with `account.freeCvReadUsedAt` and `cv.read`.
  - In `GET /api/account` and `POST /api/account` (`server/utils/consumer/account.ts`): when `email` is passed from `requireConsumer(event)`, read `consumer_email_claims/{emailHmac}` so `createConsumerAccount` initializes `freeCvReadUsedAt` and `getConsumerAccount` reflects prior `freeCvReadUsedAt` on `profile`. That keeps `cv.vue` and `cvs.vue` UI disabled accurately for re-joined accounts without extra client queries.

### 6. Pure Gauge, Saving Percentage, and UI Layer (`shared/`, `app/`)

- **Pure helpers (`shared/utils/credits.ts`):**
  - `WELCOME_CREDITS = 10`, `LOW_CREDITS_THRESHOLD = 10`, `REFUND_WINDOW_DAYS = 14`.
  - `CREDIT_BUNDLES`: `'bundle_30'` (`30` credits, `500` pence, `'ami_credits_30'`) and `'bundle_100'` (`100` credits, `1000` pence, `'ami_credits_100'`, `bestValue: true`).
  - `bundleSavingPercent(smaller, larger)`: `Math.round((1 - (larger.pricePence / larger.credits) / (smaller.pricePence / smaller.credits)) * 100)` -> `40`.
  - `TOOL_CREDIT_COSTS`: ordered table for `"What credits are for"` (`cv_reread`: `1/2/3`, `define_your_path`: `1/2/3` comingSoon, `climb_job_title`: `1/2/3` comingSoon, `climb_job_advert`: `3/4/5` comingSoon, `climb_interview_prep`: `3/4/5` comingSoon, `make_your_case`: `10/12/15` comingSoon).
  - `computeCreditGauge(balance, entries)`:
    - Finds the newest unrefunded positive entry (`entry.amount > 0 && entry.refundedAt === null`) in `entries` (sorted newest first).
    - `full = Math.max(balance, newestTopUp?.balanceAfter ?? 0)`.
    - `percent = full > 0 ? Math.max(2, Math.min(100, Math.round((balance / full) * 100))) : 0` (clamped at `2%` minimum visible arc when `balance > 0`, `0%` when `balance === 0`).
    - `lowZonePercent = full > 0 ? Math.min(100, Math.round((LOW_CREDITS_THRESHOLD / full) * 1000) / 10) : 100`.
    - `isLow = balance <= LOW_CREDITS_THRESHOLD && !(newestTopUp?.kind === 'welcome' && balance === WELCOME_CREDITS && full === WELCOME_CREDITS)`: matches `credits.html`'s `"Just joined"` (`10/10` welcome grant stays non-amber/not running low until spent or topped up) while turning amber and showing `"Running low"` at `<= 10` after any spend or top-up (or `0` with no welcome grant).
    - `noteKind`: `'welcome'` | `'full_topup'` (`lastTopUpAt`) | `'remaining'` | `'empty'`.
  - `isPurchaseRefundable(entry, balance, nowMs)`: checks `kind === 'purchase'`, `refundedAt === null`, `remainingCredits === amount`, `balance >= amount`, and `nowMs <= Date.parse(refundableUntil)`.
- **Client composable (`app/composables/useConsumerCredits.ts`):**
  - Uses `useState<ConsumerCreditsState>('consumer-credits', () => null)` keyed by `user.value?.uid` (`useCurrentUser()` per `CODE_STANDARDS.md` §3).
  - Exposes `balance`, `entries`, `gauge`, `loaded`, `loading`, `loadCredits(options?)`, `startCheckout(bundleId, consentAccepted)`, `clearCredits()`, `errorMessage(error)`.
  - Cleared in `useConsumerAccount.ts` on `signOut()` and `deleteAccount()`.
  - Triggered from `AccountHeaderLinks.vue` (when signed in, `locale !== 'en-US'`, `!isAdmin`, `consumerAccountsEnabled === true`), `app/pages/account/index.vue` (so verified pre-5a users receive welcome credits on dashboard visit), `app/pages/account/credits.vue`, and `app/pages/account/settings.vue` (so `DeleteAccountModal.vue` always knows if credits remain).
- **Header pill (`app/components/Account/HeaderLinks.vue`):**
  - Inside `<ClientOnly>`, renders `<NuxtLink to="/account/credits">` pill with `CoinsIcon`, balance count, and `"credits"` label (`hidden sm:inline` on mobile inside header / full inside mobile drawer), adding `ring-2 ring-warning-500` when `gauge.isLow`. Only renders when `loaded && balance !== null` (so signed-out, admin, `en-US`, and switched-off states never render a pill).
- **Credits page (`app/pages/account/credits.vue` + `app/components/Account/Credits/`):**
  - Sub-components (`FuelGaugeCard.vue`, `BuyBundlesCard.vue`, `WhatCreditsAreForCard.vue`, `HistoryCard.vue`) under `app/components/Account/Credits/` inside `AccountPageShell`.
  - Unverified users see `<AccountVerifyEmail />` (which calls `loadCredits(true)` on `@verified`) and disabled Buy buttons with a verify prompt.
  - Shared depth names/descriptions: move/unify `account.cv.read.depths` and `/account/credits` depth copy under `account.depths.{base,deeper,deepest}.{label,description}` (updated in `CvReadPanel.vue`, `cvs.vue`, and `WhatCreditsAreForCard.vue`), all 6 marked `[JOSH_WORDING: ...]`.
- **Delete modal (`app/components/Account/DeleteAccountModal.vue`):**
  - Reads `balance` from `useConsumerCredits()` and renders `"You have {count} credits. Deleting your account removes them, and they can't be refunded."` whenever `balance > 0`.
- **Admin page (`app/pages/admin/consumer-credits.vue`) & endpoints (`server/api/admin/consumer-credits/**`):**
  - Every handler calls `await verifyAdmin(event)` first (`server/api/admin/tests/handlers-verify-admin.spec.ts`).
  - `GET /api/admin/consumer-credits?email=...`: validates email (`400`), resolves Auth user (`404`), loads `consumer_accounts/{uid}` (`404`) + `credit_ledger`, resolves admin labels via `auth.getUsers`, computes `refundable` per entry (`Cache-Control: no-store`).
  - `POST /api/admin/consumer-credits/[uid]/goodwill`: validates positive integer `amount` (`1..10_000`) and required trimmed `reason` (`1..200`), grants credits atomically with `actorType: 'admin'`, `actorUid: adminUid`.
  - `POST /api/admin/consumer-credits/[uid]/refund`: validates `entryId`, enforces 14-day + unspent + `creditsBalance >= amount` check, calls `stripe.refunds.create` with `idempotencyKey: 'consumer-refund-' + uid + '-' + entryId` (opaque `503` on Stripe failure with zero Firestore change), then runs `applyCreditRefund` (if Firestore fails after Stripe refund succeeds, sends `supportAlert` and returns `503`; `charge.refunded` webhook finishes applying it idempotently).
- **Analytics (`CODE_STANDARDS.md` §9.8):**
  - No payment, bundle, Stripe ID, or `session_id` query param is ever forwarded to analytics (`useAnalyticsConsent` sends `to.path` only).

## Risks / Trade-offs

- **Two-system commit on admin refund (Stripe API + Firestore):** Because Stripe and Firestore do not share a distributed transaction, an admin refund calls Stripe first with an idempotency key and then applies Firestore. If Firestore fails after Stripe succeeds, `supportAlert` fires immediately and Stripe's own `charge.refunded` webhook executes the exact same idempotent `applyCreditRefund` transaction, converging automatically without double-refunding.
- **Pre-existing `e2e/dashboard.spec.ts` / `e2e/support/consumerCv.ts` mocks:** Because `AccountHeaderLinks` calls `GET /api/account/credits` when signed in, `e2e/support/consumerCv.ts` (`mockAll`) and `e2e/consumer-profile.spec.ts` must mock `GET /api/account/credits` cleanly so existing e2e suites remain deterministic with zero network calls.
- **Dual placement of header controls:** `AccountHeaderLinks.vue` renders in `app/layouts/default.vue` on desktop (`>= 1024px`) and inside `app/components/AmI/NavBar.vue` on mobile (`< 1024px`). Placing the credits pill inside `AccountHeaderLinks.vue` keeps both views consistent and avoids header overlap (`consumer-profile` spec).

## Open Questions for Josh

- ~~Untouched 10-credit welcome state on the gauge~~ **Decided (Josh, 22 Dec 2026):** a new user's untouched `10/10` welcome grant stays white with no `"Running low"`; amber and Top up appear only once credits have been spent or a top-up has run down to `<= 10`, as `computeCreditGauge` above does.
- **`[JOSH_WORDING: ...]` copy:** Shared depth labels/descriptions (`account.depths.*`), privacy policy consumer credits/HMAC paragraphs, and minor UI messages (such as the cancelled-checkout notice and empty unverified ledger line) are marked `[JOSH_WORDING: ...]` for your approval.
