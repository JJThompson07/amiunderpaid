<!-- cspell:ignore mockups testid testids unscored amiunderpaid hmac subcollection tickbox -->

# Proposal

## Why

Phases 1–4 built UK consumer accounts, CV upload and reading, the confirmed career profile, free CV score, and the dashboard + progress history (`dashboard-history`, #227). Before users can spend credits on AI re-reads and **My Next Move** tools (Phases 5b–8), Am I Underpaid needs its own credit balance, ledger, Stripe Checkout purchase flow, 10 free welcome credits (guarded per email across deletion), purchase receipts, and admin support tooling (`docs/user-login-feature/user-login-feature.md`, Phase 5 & "5a decisions (Josh, 22 Dec 2026)").

## What Changes

### Scope

- **Credits ledger, balance & pure calculations:**
  - Store each consumer's credit balance (`creditsBalance`), gauge full-mark (`creditsGaugeFull`), and last top-up timestamp (`creditsLastTopUpAt`) on `consumer_accounts/{uid}` alongside an append-only subcollection `consumer_accounts/{uid}/credit_ledger/{entryId}` updated strictly inside the same Firestore transaction.
  - Support 5a ledger kinds (`welcome`, `purchase`, `goodwill`, `refund`) and structure entries/readers so future grant and spend kinds (`referral`, `spend`) require no migration of stored entries.
  - Implement pure, unit-tested helpers in `shared/utils/credits.ts` for bundle definitions (`30` for `£5`, `100` for `£10`), dynamic bundle saving percentage (`40% less per credit`), tool prices across `Base` / `Deeper` / `Deepest` (including `Climb the Ladder: interview prep` at `3/4/5`), half-circle fuel gauge calculation (full = balance right after last top-up or welcome grant; amber `"Running low"` at `<= 10`), and 14-day unspent purchase refund eligibility.
- **Once-per-email claim record (`consumer_email_claims/{emailHmac}`):**
  - Store a keyed-HMAC record (HMAC-SHA256 of lower-cased email using a dedicated server secret `CONSUMER_EMAIL_HASH_SECRET` in private `runtimeConfig`, never storing the email itself) holding only the two one-time flags (`welcomeCreditsGranted` / `welcomeCreditsGrantedAt`, `freeCvReadUsed` / `freeCvReadUsedAt`).
  - Retain `consumer_email_claims` across `DELETE /api/account` (`deleteConsumerAccount`) while `db.recursiveDelete` removes `consumer_accounts/{uid}/credit_ledger` with the rest of the consumer account.
  - Grant 10 welcome credits once per verified email (including pre-5a verified accounts on their next dashboard or credits page visit) via transaction + `consumer_email_claims`.
  - Enforce the same once-per-email record in `POST /api/account/cv/read` (`server/api/account/cv/read.post.ts` & `server/utils/cv/saved.ts`) and account profile reads/creation (`server/utils/consumer/account.ts`) so deleting and re-joining never grants a second free AI CV read.
- **Am I Underpaid Stripe Checkout, separate webhook & branded Resend receipts:**
  - Isolate Am I Underpaid payments on its own Stripe account (`Platform decision 2`) using new private `runtimeConfig` keys (`consumerStripeSecretKey`, `consumerStripeWebhookSecret`) — never reusing BenchmarkMyRole's `stripeSecretKey` / `stripeWebhookSecret` or `/api/stripe/webhook`.
  - Add `POST /api/account/credits/checkout` (authenticated, `emailVerified` required, rate-limited, `consumerAccountsEnabled`-gated, refuses without `consentAccepted: true`, server-resolved bundle & price, opaque `500`/`503` errors).
  - Add `POST /api/stripe/consumer-webhook` verifying signatures over raw body, deduplicating per Stripe event (`consumer_stripe_events/{eventId}`) and per Checkout Session (`purchase_${sessionId}`) in one transaction, handling `checkout.session.completed` / `checkout.session.async_payment_succeeded` and `charge.refunded` (Stripe dashboard refunds), and sending branded Am I Underpaid receipt emails via `server/utils/resend.ts` (`consumer_credit_receipts/{sessionId}`, returning `503` on send failure so Stripe retries without re-crediting).
  - Provide `scripts/stripe-setup-consumer-credits.ts` (dry-run by default) to create test-mode products/prices; live keys, prices and the live webhook go in the feature doc's rollout checklist (nothing goes live until every phase is in).
- **Consumer UI (`/account/credits`, header pill & delete warning):**
  - Add a signed-in UK-only credits pill inside `app/components/Account/HeaderLinks.vue` (rendered inside `<ClientOnly>` in `app/layouts/default.vue` and `app/components/AmI/NavBar.vue`), linking to `/account/credits` and highlighting amber at `<= 10`.
  - Add `/account/credits` (`app/pages/account/credits.vue`, `country: 'uk'`, `['consumer-enabled', 'consumer']`, `AccountPageShell`) matching `docs/user-login-feature/private/mockups/credits.html`: back link, title, half-circle fuel gauge, `"Buy credits"` bundles with required consent tickbox and no-VAT notice, `"What credits are for"` with `Base`/`Deeper`/`Deepest` tabs (sharing `[JOSH_WORDING: ...]` depth names/descriptions with `CvReadPanel.vue`) and `"Coming soon"` tags on unbuilt tools, `"History"` list, and Stripe return states (`adding` polling until webhook completes -> `added`, `cancelled`).
  - Update `app/components/Account/DeleteAccountModal.vue` to warn when the account holds credits (`"You have N credits. Deleting your account removes them, and they can't be refunded."`).
  - Gate all 5a consumer routes, endpoints, header pill, and privacy text behind `consumerAccountsEnabled` (no separate buying switch).
- **Admin support page (`/admin/consumer-credits`):**
  - Add `/admin/consumer-credits` (`app/pages/admin/consumer-credits.vue`) and link it in `app/components/AmI/NavBar.vue`'s Admin dropdown.
  - Add `GET /api/admin/consumer-credits`, `POST /api/admin/consumer-credits/[uid]/goodwill`, and `POST /api/admin/consumer-credits/[uid]/refund` (each calling `verifyAdmin(event)` first) to look up an account by email, inspect balance and ledger history, grant goodwill credits with a required reason, and refund an unspent purchase within 14 days in Stripe and the ledger together.
- **Privacy policy & i18n:**
  - Update `app/pages/privacy-policy.vue` and `i18n/locales/{en-GB,en-US}/privacy-policy.json` (`[JOSH_WORDING: ...]`, gated behind `consumerAccountsEnabled`) for Stripe consumer credit purchases, credit ledger/receipts, deletion of credits, and retention of `consumer_email_claims`.
  - Add all new consumer strings in `i18n/locales/{en-GB,en-US}/account.json` and `navbar.json` in lockstep (verbatim mock-up wording unmarked; new copy and shared depth labels/descriptions marked `[JOSH_WORDING: ...]`).

### Non-Goals

- Spending credits, AI depth default in settings, and AI re-reads / tool execution (Phase 5b).
- Stored reports, PDF/share exports, or tool history entries (Phase 5c+).
- First-job-hunt Junior offer (moved to Phase 8).
- Referral credits program (planned later; 5a only ensures the ledger schema accepts new grant kinds without migrating stored entries).
- Live-mode Stripe keys, prices or webhook (in the feature doc's rollout checklist, done before the accounts switch goes on) or any production database writes.

## Capabilities

### New Capabilities

- `credits`: Am I Underpaid credit balance and ledger (`consumer_accounts/{uid}/credit_ledger`), once-per-email claim tracking (`consumer_email_claims`), 10 welcome credits on verified email, separate Am I Underpaid Stripe Checkout and webhook (`POST /api/account/credits/checkout`, `POST /api/stripe/consumer-webhook`), Resend receipt emails, header credits pill, `/account/credits` page, and `/admin/consumer-credits` support tools.

### Modified Capabilities

- `dashboard`: Allow the signed-in credits pill in the site header and trigger verified-email welcome credit checks when `/account` loads, while keeping buy controls and tool cards off `/account`.
- `consumer-profile`: Add the remaining-credits warning in `DeleteAccountModal.vue`, delete `credit_ledger` on `DELETE /api/account` while retaining `consumer_email_claims`, clear client credits state on sign-out/deletion, and include the credits pill in UK header links.
- `privacy-disclosures`: Disclose Am I Underpaid credit purchases via Stripe, the credit ledger and Resend receipts, credit loss on account deletion, and the keyed-HMAC once-per-email record retained after deletion (behind `consumerAccountsEnabled`, marked `[JOSH_WORDING: ...]`).
- `firestore-rules`: Explicitly cover `consumer_accounts/{uid}/credit_ledger/{entryId}`, `consumer_email_claims/{id}`, `consumer_stripe_events/{id}`, and `consumer_credit_receipts/{id}` as server-only (`allow read, write: if false;`) with Firestore rules tests.

## Impact

- **New runtime dependencies:** None (`stripe` `^22.0.1` and `resend` `^6.21.0` are already in `package.json`).
- **Branch & PR delivery:** One PR on `feat/credits` cut from `docs/feature-progress-marks` (carrying the nine 5a doc commits) into `main`, UK-only (`country: 'uk'`), gated behind `consumerAccountsEnabled`.
- **Configuration & secrets (`nuxt.config.ts`):** Add private `runtimeConfig` entries `consumerStripeSecretKey`, `consumerStripeWebhookSecret`, and `consumerEmailHashSecret`.
- **Tests:** Unit tests for new `shared/`, `server/`, `app/composables/`, and `scripts/` modules (`>= 80%` per-file coverage on all 4 metrics), Firestore rules tests in `tests/firestore.spec.ts`, and mocked-endpoint Chromium + Firefox e2e tests (`e2e/credits.spec.ts` plus updated `e2e/support/consumerCv.ts` and `e2e/consumer-profile.spec.ts`).
