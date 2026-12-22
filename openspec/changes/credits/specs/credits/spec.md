<!-- cspell:ignore mockups testid testids unscored amiunderpaid hmac subcollection tickbox idempotently -->

## Purpose

Defines the Phase 5a UK-only Am I Underpaid consumer credits system: the credit balance and append-only ledger, keyed-HMAC once-per-email tracking for welcome credits and the free CV read, separate Am I Underpaid Stripe Checkout and webhook processing, branded Resend purchase receipts, the header credits pill, the `/account/credits` page, and the `/admin/consumer-credits` support tools.

## ADDED Requirements

### Requirement: Credit balance, append-only ledger, and pure gauge/bundle calculations

The system SHALL store `creditsBalance` (non-negative integer, defaulting to `0` when absent on pre-5a documents), `creditsGaugeFull` (non-negative integer), and `creditsLastTopUpAt` (ISO-8601 timestamp or `null`) on `consumer_accounts/{uid}` alongside an append-only ledger subcollection `consumer_accounts/{uid}/credit_ledger/{entryId}`. Every change to `creditsBalance` MUST occur inside the same Firestore transaction as creating its corresponding `credit_ledger` entry so balance and ledger cannot drift. Ledger entries MUST record signed integer `amount`, `balanceAfter`, `kind` (`'welcome' | 'purchase' | 'goodwill' | 'refund'` in 5a, accepting future grant and spend kinds such as `'referral'` and `'spend'` without modifying stored entries), `createdAt`, `actorType` (`'system' | 'stripe' | 'admin'`), `actorUid`, `reason`, and (for purchases/refunds) bundle metadata, `stripeCheckoutSessionId`, `stripePaymentIntentId`, `stripeRefundId`, `refundableUntil`, `remainingCredits`, and `refundedAt`.

Pure deterministic helpers in `shared/utils/credits.ts` MUST define:

- The two GBP bundles (`30` credits for `£5` / `500` pence; `100` credits for `£10` / `1000` pence), computing the larger bundle's percentage saving (`"40% less per credit"`) dynamically from the two bundle prices and credit counts.
- Per-tool credit prices across `base`, `deeper`, and `deepest` (`AI re-read of an updated CV`: `1/2/3`; `Define Your Path`: `1/2/3`; `Climb the Ladder: job title`: `1/2/3`; `Climb the Ladder: job advert`: `3/4/5`; `Climb the Ladder: interview prep`: `3/4/5`; `Make Your Case`: `10/12/15`).
- The half-circle fuel gauge calculation (`full` = balance right after the last top-up or welcome grant, recomputed cleanly if a top-up is refunded; `isLow` when `balance <= 10`, except keeping the untouched `10`-credit welcome grant in its neutral non-amber full state until spent or topped up).
- 14-day unspent refund eligibility (`refundedAt === null`, `now <= refundableUntil`, `remainingCredits === amount`, and account `creditsBalance >= amount`).

#### Scenario: Larger bundle saving percentage is derived from the two bundle prices

- **WHEN** the bundle saving helper evaluates the `30` credits for `£5` and `100` credits for `£10` bundles
- **THEN** it computes `40` percent less per credit from the unit prices (`10p` vs `16.7p`) without a hardcoded percentage string

#### Scenario: Fuel gauge tracks full mark from last top-up and marks 10 or fewer as low after spend

- **WHEN** a user has `110` credits after topping up and spends down to `6` credits
- **THEN** the gauge helper reports `full: 110`, percentage `5`–`6%`, and `isLow: true`
- **AND WHEN** a user just received their `10` welcome credits (`balance: 10, full: 10`) with no other activity
- **THEN** the gauge helper reports `full: 10`, percentage `100%`, and `isLow: false`

#### Scenario: Ledger reader accepts future referral or spend kinds without migrating stored entries

- **WHEN** the ledger parser reads existing 5a entries alongside a future `'referral'` grant or `'spend'` deduction entry
- **THEN** every stored 5a entry and the new grant/spend entry parse and sort newest-first without schema migration

### Requirement: Once-per-email record enforces welcome credits and free CV read across deletion

The system SHALL maintain a server-only collection `consumer_email_claims/{emailHmac}` keyed by the HMAC-SHA256 of the trimmed, lower-cased email address using a dedicated private `runtimeConfig` secret (`consumerEmailHashSecret`), storing only `welcomeCreditsGranted` / `welcomeCreditsGrantedAt` and `freeCvReadUsed` / `freeCvReadUsedAt` — never the email address itself. `consumer_email_claims` MUST survive `DELETE /api/account`.

- A verified UK consumer (`emailVerified === true`) SHALL receive `10` free welcome credits (`credit_ledger/welcome`) once per email when they first visit `/account` or `/account/credits` (including accounts created before 5a on their first verified visit), guarded atomically inside one Firestore transaction checking both `consumer_accounts/{uid}` and `consumer_email_claims/{emailHmac}`.
- An unverified consumer MUST NOT receive welcome credits until their email is verified.
- `POST /api/account/cv/read` and `claimFreeCvReadAndSaveResult` MUST also check and update `consumer_email_claims/{emailHmac}`, refusing with HTTP `403` (`reason: 'free-read-already-used'`) without calling Anthropic when the email already used its free CV read on a deleted account, while still permitting manual profile entry and free CV scoring.

#### Scenario: Verified user receives 10 welcome credits once, including pre-5a accounts

- **WHEN** a verified UK consumer (new or pre-5a) loads `/account` or `/account/credits` for the first time after 5a ships
- **THEN** `10` welcome credits are granted atomically in `credit_ledger/welcome`, `creditsBalance` becomes `10`, and `consumer_email_claims/{emailHmac}` records `welcomeCreditsGranted: true`
- **AND WHEN** concurrent requests load credits simultaneously
- **THEN** only one `welcome` grant is created and the balance increases by `10`, never `20`

#### Scenario: Unverified user does not receive welcome credits until verified

- **WHEN** an unverified consumer loads `/account` or `/account/credits`
- **THEN** `0` welcome credits are granted
- **AND WHEN** they verify their email and reload credits
- **THEN** the `10` welcome credits are granted once

#### Scenario: Deleting and re-joining with the same email blocks a second welcome grant and second free CV read

- **WHEN** a consumer who received welcome credits and used their free CV read deletes their account, signs up again with the same email address, and verifies their email
- **THEN** `0` welcome credits are granted on the new account, `profile.freeCvReadUsedAt` reflects prior usage, and `POST /api/account/cv/read` responds with HTTP `403` (`reason: 'free-read-already-used'`) without calling Anthropic

### Requirement: Separate Am I Underpaid Stripe Checkout and webhook with idempotent fulfilment and Resend receipts

Am I Underpaid credit purchases SHALL use a dedicated Am I Underpaid Stripe account configured via private `runtimeConfig` (`consumerStripeSecretKey`, `consumerStripeWebhookSecret`) and a dedicated webhook route (`POST /api/stripe/consumer-webhook`), completely isolated from BenchmarkMyRole's Stripe keys and `/api/stripe/webhook`.

- `POST /api/account/credits/checkout` MUST gate on `consumerAccountsEnabled`, enforce per-IP and per-user rate limits, verify Firebase Bearer auth (`401`) and `emailVerified === true` (`403`), require `consentAccepted === true` (`400`, `reason: 'consent-required'`), accept only server-defined `bundleId` values (`'bundle_30' | 'bundle_100'`, never a client-supplied price), create a Stripe Checkout Session in `mode: 'payment'` with `success_url` pointing to `/account/credits?checkout=success&session_id={CHECKOUT_SESSION_ID}` and `cancel_url` pointing to `/account/credits?checkout=cancelled`, and return `{ url }` (returning opaque `500` on missing config and opaque `503` on Stripe failure).
- `POST /api/stripe/consumer-webhook` MUST verify the `stripe-signature` header against the raw body using `consumerStripeWebhookSecret` (`400` on missing/invalid signature, `500` on missing config), ignore non-`ami_credits` events cleanly with `{ received: true }`, and process:
  - `checkout.session.completed` and `checkout.session.async_payment_succeeded` (when `payment_status === 'paid'`): atomically create `consumer_stripe_events/{eventId}`, `credit_ledger/purchase_{sessionId}`, and increment `creditsBalance` / `creditsGaugeFull` / `creditsLastTopUpAt` in one transaction so neither duplicate events nor duplicate deliveries for the same session can add credits twice.
  - `charge.refunded` (when `charge.refunded === true`): atomically record `consumer_stripe_events/{eventId}`, fetch the refund from Stripe (`refunds.list({ charge })`, because the webhook's charge does not include its refunds), mark the matching purchase entry refunded, create `credit_ledger/refund_{refundId}`, and deduct the refunded credits so refunds issued directly from the Stripe dashboard update the ledger too.
- After applying a purchase, the server MUST send one branded Am I Underpaid receipt email via Resend (`consumer_credit_receipts/{sessionId}`, showing bought credits, GBP price with no VAT line, date, new balance, and 14-day unspent refund note, with Stripe's own receipts turned off). If sending fails, the webhook MUST respond with HTTP `503` so Stripe retries without re-crediting the account.

#### Scenario: Checkout endpoint refuses missing tickbox, unverified email, or client-invented bundle

- **WHEN** a verified consumer calls `POST /api/account/credits/checkout` with `consentAccepted: false` or an unknown `bundleId`
- **THEN** the server responds with HTTP `400` and does not create a Stripe Checkout Session
- **AND WHEN** an unverified consumer calls `POST /api/account/credits/checkout`
- **THEN** the server responds with HTTP `403` (`reason: 'email-verification-required'`)

#### Scenario: Webhook adds credits once per session and retries failed receipts safely

- **WHEN** `POST /api/stripe/consumer-webhook` receives a valid `checkout.session.completed` event for `bundle_100`
- **THEN** it creates `consumer_stripe_events/{eventId}` and `credit_ledger/purchase_{sessionId}`, increments `creditsBalance` by `100`, and sends one branded Am I Underpaid receipt email via Resend
- **AND WHEN** the same event or a second event for the same session is delivered again (including after a `503` receipt retry)
- **THEN** credits are not added a second time

#### Scenario: Stripe dashboard refund updates the consumer ledger via webhook

- **WHEN** a full refund is issued from the Am I Underpaid Stripe dashboard and `POST /api/stripe/consumer-webhook` receives `charge.refunded`
- **THEN** the purchase entry is marked refunded, a negative `refund` ledger entry is appended, and `creditsBalance` decreases by that bundle's credits (idempotently if already refunded by admin)

#### Scenario: Stripe failure returns opaque 503 without leaking provider details

- **WHEN** Stripe API calls fail during `POST /api/account/credits/checkout`
- **THEN** the server responds with HTTP `503` and an opaque `statusMessage` mentioning neither Stripe nor internal routing

### Requirement: Consumer `/account/credits` page and signed-in header pill

When `consumerAccountsEnabled` is `true`, signed-in UK consumers SHALL see their live credits balance in a header pill (linking to `/account/credits`, highlighted amber when `<= 10` after spend/top-up or low balance) and SHALL be able to open `/account/credits` (`country: 'uk'`, `['consumer-enabled', 'consumer']` middleware, `AccountPageShell`), stacking vertically on mobile viewports.

- `/account/credits` MUST display: back link to `/account`, title and subtitle, conditional Stripe return banners (`"Payment received. Adding your credits…"` while polling `GET /api/account/credits` until the webhook writes the purchase, then `"{count} credits added. We've emailed your receipt."`; or cancelled/timeout state), the half-circle fuel gauge card (with `"Running low"` + `"Top up"` at `<= 10` once spent or topped up), `"Buy credits"` bundles (`30` for `£5`, `100` for `£10` with `"Best value"` and computed `"40% less per credit"`, consent tickbox gating Buy buttons, and Stripe/refund/no-VAT text), `"What credits are for"` with `Base`/`Deeper`/`Deepest` tabs switching every price and showing `"Coming soon"` tags on unbuilt tools (sharing `[JOSH_WORDING: ...]` depth names/descriptions with CV reading), and `"History"` newest first (showing `"Refundable until <date> if unused"` while refundable).
- When `consumerAccountsEnabled` is `false`, `/account/credits`, `GET /api/account/credits`, `POST /api/account/credits/checkout`, and the header pill MUST NOT render or succeed (pages and `/api/account/credits*` return HTTP `404`).

#### Scenario: Consent tickbox gates Buy buttons and Stripe return waits for webhook

- **WHEN** a verified consumer opens `/account/credits`
- **THEN** both `"Buy for £5"` and `"Buy for £10"` buttons are disabled until `"I'd like my credits added now, and I understand I can't cancel once I've used any of them."` is ticked
- **AND WHEN** they return to `/account/credits?checkout=success&session_id=cs_123` before the webhook commits
- **THEN** the page displays `"Payment received. Adding your credits…"` while polling `GET /api/account/credits`, and once the purchase appears, switches to `"100 credits added. We've emailed your receipt."`, updates the gauge to `110`, and updates the header pill

#### Scenario: Depth tabs switch all tool prices and show Coming soon on unbuilt tools

- **WHEN** a user selects `Base`, `Deeper`, or `Deepest` under `"What credits are for"`
- **THEN** every tool price updates to that depth's cost (`Read an updated CV with AI`: `1/2/3`, `Define Your Path`: `1/2/3`, `Climb the Ladder: a job title`: `1/2/3`, `Climb the Ladder: a job advert`: `3/4/5`, `Climb the Ladder: interview prep`: `3/4/5`, `Make Your Case`: `10/12/15`), with `"Coming soon"` displayed on the five unbuilt tools

#### Scenario: Signed-out visitor or disabled switch cannot access `/account/credits`

- **WHEN** a signed-out visitor opens `/account/credits` with `consumerAccountsEnabled` `true`
- **THEN** they are redirected to `/account/login?redirect=/account/credits`
- **AND WHEN** `consumerAccountsEnabled` is `false`
- **THEN** `/account/credits` and `/api/account/credits*` respond with HTTP `404` and the header pill does not render

### Requirement: Admin consumer credits lookup, goodwill grants, and unspent 14-day refunds

Admins SHALL have `/admin/consumer-credits` (linked from the Admin dropdown in `AmI/NavBar.vue`), backed by `GET /api/admin/consumer-credits`, `POST /api/admin/consumer-credits/[uid]/goodwill`, and `POST /api/admin/consumer-credits/[uid]/refund`. Every handler under `server/api/admin/consumer-credits/` MUST call `await verifyAdmin(event)` first.

- **Lookup:** looks up a consumer account by email and returns balance, account metadata, and full ledger history newest first, indicating which purchases are currently eligible for refund.
- **Goodwill grant:** requires a positive integer credit count and non-empty `reason`; atomically increments `creditsBalance`, updates `creditsGaugeFull` and `creditsLastTopUpAt`, and records a `'goodwill'` entry with the admin's `uid` and `reason`.
- **Refund:** permitted ONLY for a `'purchase'` entry within `14` days of purchase whose credits are completely unspent (`refundedAt === null`, `remainingCredits === amount`, `creditsBalance >= amount`). The server MUST issue a full refund via `stripe.refunds.create` (with deterministic idempotency key) and apply the ledger removal + balance deduction atomically. If Stripe fails, nothing changes in Firestore and an opaque `503` is returned; if Stripe succeeds and Firestore fails, support is alerted and `charge.refunded` webhook finishes applying the ledger entry idempotently.

#### Scenario: Admin looks up user by email, grants goodwill credits, and refunds an unspent purchase

- **WHEN** an admin looks up `sam@example.com` on `/admin/consumer-credits`, grants `5` goodwill credits with reason `"Support goodwill"`, and clicks `"Refund £10"` on an unspent `100`-credit purchase from within the last 14 days
- **THEN** the goodwill grant adds `5` credits with the admin's id and reason in history, and the refund creates a Stripe refund, marks the purchase refunded, appends a `-100` refund entry, and reduces `creditsBalance` by `100`

#### Scenario: Admin refund is rejected when purchase is spent or older than 14 days

- **WHEN** an admin requests a refund for a purchase whose credits were partially spent, older than 14 days, or already refunded
- **THEN** `POST /api/admin/consumer-credits/[uid]/refund` responds with HTTP `400` or `409` and makes no Stripe refund or Firestore change

#### Scenario: Non-admin request to consumer-credits admin endpoints is rejected

- **WHEN** a signed-in non-admin user requests any `/api/admin/consumer-credits*` endpoint
- **THEN** the server responds with HTTP `403` and performs no read or write
