# credits Specification

## Purpose

Defines the Phase 5a UK-only Am I Underpaid consumer credits system: the credit balance and append-only ledger, keyed-HMAC once-per-email tracking for welcome credits and the free CV read, separate Am I Underpaid Stripe Checkout and webhook processing, branded Resend purchase receipts, the header credits pill, the `/account/credits` page, and the `/admin/consumer-credits` support tools.

## Requirements

### Requirement: Credit balance, append-only ledger, and pure gauge/bundle calculations

The system SHALL store `creditsBalance` (non-negative integer, defaulting to `0` when absent on pre-5a documents), `creditsGaugeFull` (non-negative integer), and `creditsLastTopUpAt` (ISO-8601 timestamp or `null`) on `consumer_accounts/{uid}` alongside an append-only ledger subcollection `consumer_accounts/{uid}/credit_ledger/{entryId}`. Every change to `creditsBalance` MUST occur inside the same Firestore transaction as creating its corresponding `credit_ledger` entry so balance and ledger cannot drift. Ledger entries MUST record signed integer `amount`, `balanceAfter`, `kind` (`'welcome' | 'purchase' | 'goodwill' | 'refund' | 'spend'`, accepting future grant kinds such as `'referral'` without modifying stored entries), `createdAt`, `actorType` (`'system' | 'stripe' | 'admin' | 'user'`), `actorUid`, `reason`, (for purchases/refunds) bundle metadata, `currency` (`'GBP' | 'USD' | null`), `priceMinor` (pre-tax minor units or `null`), `taxMinor` (sales tax in minor units when charged or `null`), `stripeCheckoutSessionId`, `stripePaymentIntentId`, `stripeRefundId`, `refundableUntil`, `remainingCredits`, and `refundedAt`, and (for spends) `toolId`, `depth` (`AiDepth | null`, `null` for flat-priced and length-priced tools), `targetId`, `targetName`, and `allocations`. Existing ledger parsers (`parseLedgerEntry`) MUST also read any legacy local/test entry carrying `pricePence` as `{ currency: 'GBP', priceMinor: pricePence, taxMinor: null }` without migrating stored documents.

Pure deterministic helpers in `shared/utils/credits.ts` MUST define:

- The two credit bundles inside one `CREDIT_BUNDLES` list carrying both currencies without twin tables (`bundle_30`: `30` credits for `GBP` `500` pence / `'ami_credits_30'` and `USD` `699` cents / `'ami_credits_30_usd'`; `bundle_100`: `100` credits for `GBP` `1000` pence / `'ami_credits_100'` and `USD` `1299` cents / `'ami_credits_100_usd'`), computing the larger bundle's percentage saving dynamically for the chosen currency (`bundleSavingPercent(smaller, larger, currency = 'GBP')`: `40` for `GBP`, `44` for `USD`) and deriving cheapest and dearest per-credit unit prices (`creditUnitPrices(currency)`).
- Every AI and credit-charged action in one `TOOL_CREDIT_COSTS` list (`CreditTool`: `{ id, usesAi, label, purpose, where, costs, comingSoon }`, where `costs` is `number | Record<AiDepth, number> | LengthCreditCosts`): free AI action (`CV score read`: `0`, `usesAi: true`, live), flat `1`-credit unlock (`Define Your Path` unlock: `1`, `usesAi: false`, live), length-priced path plan (`Define Your Path: path plan` dive: `{ base: 2, baseMoves: 5, stepMoves: 5, step: 1 }`, `usesAi: true`, live — `2` credits for `1–5` moves, `+1` credit for every `5` further moves up to `4` credits for `11–15` moves; Josh, 1 Jan 2027), flat `1`-credit detailed comparison (`Define Your Path: detailed comparison`: `1`, `usesAi: true`, live), alongside depth-priced AI tools across `base`, `deeper`, and `deepest` (`AI re-read of an updated CV`: `1/2/3`, live; `Climb the Ladder: job title`: `1/2/3`; `Climb the Ladder: job advert`: `3/4/5`; `Climb the Ladder: interview prep`: `3/4/5`; `Make Your Case`: `10/12/15`), exposed via `creditCostFor(toolId, option?, overrides?)` (resolving optional live overrides from the settings doc, returning the flat price regardless of option, requiring a valid depth for depth-priced tools, and requiring a positive integer move count for length-priced tools), `lengthCostFor`, `diveLengthOptions(totalMoves, overrides?)` (one choice per price step up to `totalMoves`), `extendDiveCostFor(currentMoves, targetMoves, overrides?)` (`Math.max(0, newPrice - oldPrice)` at current prices, never below `0`), and `regenerationCostFor(toolId, paidDepth, requestedDepth, overrides?)` (same or weaker depth = `0`; stronger depth = positive difference).
- Pure free-first, oldest-bundle spend planning (`planCreditSpend(balance, entries, cost)`), drawing free credits (`balance - sum(active bundle remainingCredits)`) first and then lowering `remainingCredits` on active unrefunded purchases in oldest-first order.
- The half-circle fuel gauge calculation (`full` = balance right after the last top-up or welcome grant, recomputed cleanly if a top-up is refunded; `isLow` when `balance <= 10`, except keeping the untouched `10`-credit welcome grant in its neutral non-amber full state until spent or topped up).
- 14-day unspent refund eligibility (`refundedAt === null`, `now <= refundableUntil`, `remainingCredits === amount`, and account `creditsBalance >= amount`).

#### Scenario: Larger bundle saving percentage is derived from the two bundle prices

- **WHEN** the bundle saving helper evaluates the `30` credits for `£5` and `100` credits for `£10` bundles
- **THEN** it computes `40` percent less per credit from the unit prices (`10p` vs `16.7p`) without a hardcoded percentage string

#### Scenario: Larger bundle saving percentage is derived from the two bundle prices in each currency

- **WHEN** `bundleSavingPercent` evaluates `CREDIT_BUNDLES` for `'GBP'` (`500` vs `1000` minor units) and for `'USD'` (`699` vs `1299` minor units)
- **THEN** it computes `40` percent less per credit for `'GBP'` and `44` percent less per credit for `'USD'` without hardcoded percentage strings

#### Scenario: Fuel gauge tracks full mark from last top-up and marks 10 or fewer as low after spend

- **WHEN** a user has `110` credits after topping up and spends down to `6` credits
- **THEN** the gauge helper reports `full: 110`, percentage `5`–`6%`, and `isLow: true`
- **AND WHEN** a user just received their `10` welcome credits (`balance: 10, full: 10`) with no other activity
- **THEN** the gauge helper reports `full: 10`, percentage `100%`, and `isLow: false`

#### Scenario: Ledger reader accepts future referral or spend kinds without migrating stored entries

- **WHEN** the ledger parser reads existing 5a entries alongside a `'spend'` deduction entry or a future `'referral'` grant entry
- **THEN** every stored 5a entry, the `'spend'` entry (with `toolId`, `depth`, `targetId`, `targetName`, and `allocations`), and any `'referral'` entry parse and sort newest-first without schema migration

#### Scenario: Ledger reader accepts new currency/tax fields and legacy pricePence entries

- **WHEN** `parseLedgerEntry` reads a USD purchase entry with `{ currency: 'USD', priceMinor: 699, taxMinor: 58 }` and a legacy local entry with `{ pricePence: 1000 }`
- **THEN** the USD entry exposes `currency: 'USD'`, `priceMinor: 699`, `taxMinor: 58`, and the legacy entry exposes `currency: 'GBP'`, `priceMinor: 1000`, `taxMinor: null`

#### Scenario: Flat-priced and depth-priced tools coexist cleanly in `TOOL_CREDIT_COSTS` and `creditCostFor`

- **WHEN** `creditCostFor` evaluates `'define_your_path'`, `'define_your_path_compare'` (with `null`, `undefined`, or any depth), `'define_your_path_dive'` across moves `1` to `15`, `'cv_reread'` at `'deeper'`, `'make_your_case'` at `'deepest'`, and `'cv_score'`
- **THEN** `'define_your_path'` and `'define_your_path_compare'` each return `1`, `'define_your_path_dive'` returns `2` for `1–5` moves, `3` for `6–10`, and `4` for `11–15`, `'cv_score'` returns `0`, `'cv_reread'` returns `2`, `'make_your_case'` returns `15`, both `'define_your_path_dive'` and `'define_your_path_compare'` have `comingSoon: false`, `diveLengthOptions(12)` returns `[{ moves: 5, credits: 2 }, { moves: 10, credits: 3 }, { moves: 12, credits: 4 }]`, `extendDiveCostFor(5, 12)` returns `2`, and calling `creditCostFor('cv_reread')` without a valid depth or `creditCostFor('define_your_path_dive')` without a move count throws

#### Scenario: Flat spend ledger entries parse with `depth: null` and render without a depth suffix

- **WHEN** a `'spend'` ledger entry records `toolId: 'define_your_path'`, `'define_your_path_dive'`, or `'define_your_path_compare'`, `depth: null`, and `targetName: 'Programmers and software development professionals'` (the unlock's job-group title; a dive's is its end job's title; a comparison's is its two end jobs' titles, e.g. `'Data analyst vs Project manager'`)
- **THEN** `parseLedgerEntry` preserves `depth: null` and `toCreditHistoryEntry` exposes it cleanly for History display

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

- **Tax switch (`consumerCreditsTaxEnabled`):** `nuxt.config.ts` `runtimeConfig.public` MUST declare `consumerCreditsTaxEnabled`, defaulting to `false` everywhere including production (`true` in E2E builds unless `NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED === 'false'`, and `false` by default in `scripts/dev-emulated.ts` unless overridden). Server code MUST evaluate tax eligibility in one place via `consumerCreditsTaxActive(config)` in `shared/utils/usAccounts.ts` (true only when `consumerAccountsEnabled`, `usAccountsEnabled`, and `consumerCreditsTaxEnabled` are all `true`). Turning it on in production MUST require no code change beyond setting the environment variable.
- **Stripe setup script (`scripts/stripe-setup-consumer-credits.ts`):** MUST keep dry-run by default, set `tax_code: 'txcd_10103000'` on the `Am I Underpaid Credits` product (updating an existing product if its `tax_code` differs when `--execute` is passed), and idempotently ensure separate one-time USD prices (`ami_credits_30_usd` at `699` cents and `ami_credits_100_usd` at `1299` cents, each with `tax_behavior: 'exclusive'`) alongside the existing GBP prices (`ami_credits_30`, `ami_credits_100`), reporting mismatches if an existing USD price differs in amount, currency, or `tax_behavior`.
- `POST /api/account/credits/checkout` MUST gate on `consumerAccountsEnabled`, enforce per-IP and per-user rate limits, verify Firebase Bearer auth (`401`) and `emailVerified === true` (`403`), require `consentAccepted === true` (`400`, `reason: 'consent-required'`), accept only server-defined `bundleId` values (`'bundle_30' | 'bundle_100'`, never a client-supplied price or currency), determine purchase currency strictly from where the user lives (`homeCurrencyOf(account)`, forced to `'GBP'` when `usAccountsActive` is `false` — never from the request host or body), optionally accept a site-relative `returnTo` path matching `/account/...` (rejecting full URLs, `//`, `\`, auth pages, or `/account/credits` with HTTP `400`, `reason: 'invalid-return-path'`), look up the currency's Stripe price (`500` opaque if missing), create a Stripe Checkout Session in `mode: 'payment'` with `adaptive_pricing: { enabled: false }`, pass `automatic_tax: { enabled: true }` and `billing_address_collection: 'auto'` **only** when `currency === 'USD'` and `consumerCreditsTaxActive` is `true` (never for GBP checkouts, and never when `consumerCreditsTaxEnabled` is `false`), set `success_url` to `/account/credits?checkout=success&session_id={CHECKOUT_SESSION_ID}` (forwarding valid `returnTo`) and `cancel_url` to `/account/credits?checkout=cancelled` (forwarding valid `returnTo`), and return `{ url }` (returning opaque `500` on missing config and opaque `503` with `redactCredentials` logging on Stripe failure).
- `POST /api/stripe/consumer-webhook` MUST verify the `stripe-signature` header against the raw body using `consumerStripeWebhookSecret` (`400` on missing/invalid signature, `500` on missing config), ignore non-`ami_credits` events cleanly with `{ received: true }`, and process:
  - `checkout.session.completed` and `checkout.session.async_payment_succeeded` (when `payment_status === 'paid'`): map `session.currency` (`'gbp' -> 'GBP'`, `'usd' -> 'USD'`), validate `subtotalMinor = session.amount_subtotal ?? session.amount_total` equals `bundle.prices[currency].amountMinor`, `taxMinor = session.total_details?.amount_tax ?? 0` is a non-negative integer (`0` for `'GBP'`), and `session.amount_total === subtotalMinor + taxMinor` (ignoring and alerting on mismatch without adding credits). Valid paid sessions MUST be fulfilled in the currency Stripe charged even if the user changed living country between starting checkout and paying (balances are credits with no currency conversion; refunds return the currency paid), atomically creating `consumer_stripe_events/{eventId}`, `credit_ledger/purchase_{sessionId}` (storing `currency`, `priceMinor: subtotalMinor`, and `taxMinor`), and incrementing `creditsBalance` / `creditsGaugeFull` / `creditsLastTopUpAt` in one transaction so neither duplicate events nor duplicate deliveries for the same session can add credits twice.
  - `charge.refunded` (when `charge.refunded === true`): atomically record `consumer_stripe_events/{eventId}`, fetch the refund from Stripe (`refunds.list({ charge })`, because the webhook's charge does not include its refunds), mark the matching purchase entry refunded, create `credit_ledger/refund_{refundId}` copying the purchase's `currency`, `priceMinor`, and `taxMinor`, and deduct the refunded credits so refunds issued directly from the Stripe dashboard update the ledger too.
- After applying a purchase, the server MUST send one branded Am I Underpaid receipt email via Resend (`consumer_credit_receipts/{sessionId}`, formatted with `formatCurrency` in `shared/utils/exchangeRate.ts` — retiring local `formatPence` — linking to `https://www.amiunderpaid.com/account/credits` for `'USD'` and `https://www.amiunderpaid.co.uk/account/credits` for `'GBP'`, omitting any tax/VAT line when `taxMinor === 0`, including separate `Subtotal`, `Sales tax`, and `Paid` rows when `taxMinor > 0`, showing date, new balance, and 14-day unspent refund note, with Stripe's own receipts turned off). If sending fails, the webhook MUST respond with HTTP `503` so Stripe retries without re-crediting the account.

#### Scenario: Checkout endpoint refuses missing tickbox, unverified email, or client-invented bundle

- **WHEN** a verified consumer calls `POST /api/account/credits/checkout` with `consentAccepted: false`, an unknown `bundleId`, or an external/invalid `returnTo` (`"https://evil.test"`, `"//evil.test"`, or `"/salary/nurse/uk"`)
- **THEN** the server responds with HTTP `400` and does not create a Stripe Checkout Session
- **AND WHEN** an unverified consumer calls `POST /api/account/credits/checkout`
- **THEN** the server responds with HTTP `403` (`reason: 'email-verification-required'`)

#### Scenario: Checkout uses where the user lives and gates Stripe Tax on US currency and tax switch

- **WHEN** `usAccountsEnabled` is `true`, a consumer living in California (`US-CA`, even if working in London) starts checkout for `bundle_30` with `consumerCreditsTaxEnabled` `false`
- **THEN** `POST /api/account/credits/checkout` looks up `ami_credits_30_usd` and creates the Checkout Session without `automatic_tax` or `billing_address_collection`
- **AND WHEN** the same consumer starts checkout with `consumerCreditsTaxEnabled` `true`
- **THEN** the Checkout Session includes `automatic_tax: { enabled: true }` and `billing_address_collection: 'auto'`
- **AND WHEN** a consumer living in London (`E12000007`, even if working in California) starts checkout with `consumerCreditsTaxEnabled` `true`
- **THEN** `POST /api/account/credits/checkout` looks up `ami_credits_30` (`GBP`) and omits `automatic_tax` and `billing_address_collection`

#### Scenario: Webhook adds credits once per session and retries failed receipts safely

- **WHEN** `POST /api/stripe/consumer-webhook` receives a valid `checkout.session.completed` event for `bundle_100`
- **THEN** it creates `consumer_stripe_events/{eventId}` and `credit_ledger/purchase_{sessionId}`, increments `creditsBalance` by `100`, and sends one branded Am I Underpaid receipt email via Resend
- **AND WHEN** the same event or a second event for the same session is delivered again (including after a `503` receipt retry)
- **THEN** credits are not added a second time

#### Scenario: Webhook validates pre-tax subtotal, stores tax, and fulfils moved-user sessions

- **WHEN** `POST /api/stripe/consumer-webhook` receives `checkout.session.completed` with `currency: 'usd'`, `bundleId: 'bundle_30'`, `amount_subtotal: 699`, `total_details: { amount_tax: 58 }`, `amount_total: 757` (even if the user changed their home place to UK after starting checkout)
- **THEN** it adds `30` credits, stores `currency: 'USD'`, `priceMinor: 699`, and `taxMinor: 58` on `credit_ledger/purchase_{sessionId}`, and sends a receipt showing `$6.99` subtotal, `$0.58` sales tax, and `$7.57` paid
- **AND WHEN** a GBP session arrives with `amount_tax > 0`, or a session has a mismatched `amount_subtotal` or unsupported currency
- **THEN** it records the event as ignored, alerts support, and adds zero credits

#### Scenario: Stripe dashboard refund updates the consumer ledger via webhook

- **WHEN** a full refund is issued from the Am I Underpaid Stripe dashboard and `POST /api/stripe/consumer-webhook` receives `charge.refunded`
- **THEN** the purchase entry is marked refunded, a negative `refund` ledger entry is appended, and `creditsBalance` decreases by that bundle's credits (idempotently if already refunded by admin)

#### Scenario: Stripe failure returns opaque 503 without leaking provider details

- **WHEN** Stripe API calls fail during `POST /api/account/credits/checkout`
- **THEN** the server responds with HTTP `503` and an opaque `statusMessage` mentioning neither Stripe nor internal routing

#### Scenario: Missing USD price or Stripe failure returns opaque errors

- **WHEN** `stripe.prices.list` returns no active price for `ami_credits_30_usd`
- **THEN** `POST /api/account/credits/checkout` logs the misconfiguration and returns opaque HTTP `500`
- **AND WHEN** Stripe throws an error containing a secret/key
- **THEN** `POST /api/account/credits/checkout` logs with `redactCredentials` and returns opaque HTTP `503` mentioning neither Stripe nor the currency/key

### Requirement: Consumer `/account/credits` page and signed-in header pill

When `consumerAccountsEnabled` is `true`, signed-in UK and (when `usAccountsEnabled` is `true`) US consumers SHALL see their live credits balance in a header pill (linking to `/account/credits`, highlighted amber when `<= 10` after spend/top-up or low balance) and SHALL be able to open `/account/credits` (`['consumer-enabled', 'consumer']` middleware, `AccountPageShell`), stacking vertically on mobile viewports. `GET /api/account/credits` MUST include `currency` (`homeCurrencyOf(profile)`, `'GBP'` when `usAccountsActive` is `false`) and `toolCosts` (current priced tool costs resolved from `consumer_tool_settings/credit_prices`, defaulting to `TOOL_CREDIT_COSTS`).

- `/account/credits` MUST display: breadcrumbs (`Account › Reports & credits › Credits` via `AccountPageShell`), title and subtitle, conditional Stripe return banners (`"Payment received. Adding your credits…"` while polling `GET /api/account/credits` until the webhook writes the purchase, then either redirecting back to a validated `/account/…` `returnTo` path with `toppedUp=<credits>` or showing `"{count} credits added. We've emailed your receipt."`; or cancelled/timeout state), the half-circle fuel gauge card (with `"Running low"` + `"Top up"` at `<= 10` once spent or topped up), `"Buy credits"` bundles rendered via `formatCurrency` in `currency` (`30` for `£5` / `$6.99`, `100` for `£10` / `$12.99` with `"Best value"` and computed `"40% less per credit"` / `"44% less per credit"`, consent tickbox gating Buy buttons, and Stripe/refund text; showing `"{price} + sales tax where it applies"` and checkout-tax terms ONLY when `currency === 'USD'` and `consumerCreditsTaxActive` is `true`, otherwise keeping `"Prices include everything: there's nothing added at checkout."`), `"What credits are for"` with `Base`/`Deeper`/`Deepest` tabs switching every depth-priced tool using live `toolCosts` while showing flat tools (`Define Your Path` live at `1 credit` and `Define Your Path: detailed comparison` live at `1 credit`) and length-priced tools (`Define Your Path: path plan` live showing its min–max credit range from `toolCosts`, e.g. `2–4 credits`) across all tabs, excluding free (`costs === 0`) tools such as `cv_score`, and showing `"Coming soon"` tags on unbuilt tools (sharing `[JOSH_WORDING: ...]` depth names/descriptions with CV reading), and `"History"` newest first formatted via `formatCurrency` in each entry's paid currency (`entry.currency ?? 'GBP'`, showing `priceMinor + (taxMinor ?? 0)` and appending `"{subtotal} + {tax} sales tax"` ONLY when `(entry.taxMinor ?? 0) > 0`; showing `"Refundable until <date> if unused"` while refundable, and `'spend'` lines such as `"CV read · Deeper"` or `"Define Your Path"` / `"Define Your Path: path plan"` / `"Define Your Path: detailed comparison"` for `depth === null` with target name and `−N`). Dates in `FuelGaugeCard.vue` and `HistoryCard.vue` MUST use the active i18n locale (`locale.value`).
- Existing credit balances MUST remain credits across country moves without conversion.
- When `consumerAccountsEnabled` is `false`, `/account/credits`, `GET /api/account/credits`, `POST /api/account/credits/checkout`, and the header pill MUST NOT render or succeed (pages and `/api/account/credits*` return HTTP `404`).

#### Scenario: Consent tickbox gates Buy buttons and Stripe return waits for webhook

- **WHEN** a verified consumer opens `/account/credits`
- **THEN** both `"Buy for £5"` and `"Buy for £10"` buttons are disabled until `"I'd like my credits added now, and I understand I can't cancel once I've used any of them."` is ticked
- **AND WHEN** they return to `/account/credits?checkout=success&session_id=cs_123` before the webhook commits
- **THEN** the page displays `"Payment received. Adding your credits…"` while polling `GET /api/account/credits`, and once the purchase appears, switches to `"100 credits added. We've emailed your receipt."`, updates the gauge to `110`, and updates the header pill
- **AND WHEN** a valid `returnTo` path (such as `/account/cvs?cv=cv-b` or `/account/paths`) was carried through checkout
- **THEN** once the purchase appears, `/account/credits` redirects back with `?toppedUp=100` (or `&toppedUp=100`) instead of staying on `/account/credits`

#### Scenario: US resident sees dollar prices without tax note when tax switch is off

- **WHEN** `usAccountsEnabled` is `true`, `consumerCreditsTaxEnabled` is `false`, and a US-resident consumer opens `/account/credits`
- **THEN** the page displays `30 credits` for `$6.99`, `100 credits` for `$12.99` with `44% less per credit`, no `+ sales tax where it applies` note, and `"Prices include everything: there's nothing added at checkout."`
- **AND WHEN** they buy `$12.99`, History displays `"Bought 100 credits · $12.99"` with no tax detail

#### Scenario: US resident sees upfront tax note and history tax line when tax switch is on

- **WHEN** `usAccountsEnabled` and `consumerCreditsTaxEnabled` are both `true` and a US-resident consumer opens `/account/credits`
- **THEN** the bundles show `$6.99 + sales tax where it applies` and `$12.99 + sales tax where it applies`, and the terms note explains sales tax is shown at checkout before paying
- **AND WHEN** a purchase completes with `58` cents of sales tax (`$7.57` total), History displays `"Bought 30 credits · $7.57"` and `"$6.99 + $0.58 sales tax"`

#### Scenario: Cross-border user currency follows where they live

- **WHEN** a user works in California (`US-CA`) and lives in North West (`E12000002`)
- **THEN** `/account/credits` displays `£5` and `£10` with `40% less per credit` and no US tax note
- **AND WHEN** a user works in London (`E12000007`) and lives in New York (`US-NY`)
- **THEN** `/account/credits` displays `$6.99` and `$12.99` with `44% less per credit`

#### Scenario: Depth tabs switch all tool prices and show Coming soon on unbuilt tools

- **WHEN** a user selects `Base`, `Deeper`, or `Deepest` under `"What credits are for"`
- **THEN** every depth-priced tool updates to that depth's cost (`Read an updated CV with AI`: `1/2/3`, `Climb the Ladder: a job title`: `1/2/3`, `Climb the Ladder: a job advert`: `3/4/5`, `Climb the Ladder: interview prep`: `3/4/5`, `Make Your Case`: `10/12/15`), while `Define Your Path` (`1 credit`, live), `Define Your Path: path plan` (`2–4 credits`, live), and `Define Your Path: detailed comparison` (`1 credit`, live) stay unchanged across depth tabs, with `"Coming soon"` displayed on the four unbuilt tools

#### Scenario: Updated server credit price shows on What credits are for

- **WHEN** `GET /api/account/credits` returns `toolCosts` with `cv_reread.deeper` set to `4`, `define_your_path_compare` set to `2`, and `define_your_path_dive` set to `{ base: 3, baseMoves: 5, stepMoves: 5, step: 1 }`
- **THEN** `/account/credits` displays `4 credits` for `Read an updated CV with AI` under the `Deeper` tab, `2 credits` for `Define Your Path: detailed comparison`, and `3–5 credits` for `Define Your Path: path plan`

#### Scenario: Signed-out visitor or disabled switch cannot access `/account/credits`

- **WHEN** a signed-out visitor opens `/account/credits` with `consumerAccountsEnabled` `true`
- **THEN** they are redirected to `/account/login?redirect=/account/credits`
- **AND WHEN** `consumerAccountsEnabled` is `false`
- **THEN** `/account/credits` and `/api/account/credits*` respond with HTTP `404` and the header pill does not render

#### Scenario: Credits history displays CV read spends with depth, CV name, and negative amount

- **WHEN** a consumer has a `'spend'` ledger entry for `cv_reread` at depth `deeper` on `"Sam Taylor CV, June 2026"` costing `2` credits
- **THEN** the History list on `/account/credits` renders `"CV read · Deeper"`, the date and `"Sam Taylor CV, June 2026"`, and `"−2"`
- **AND WHEN** a consumer has a `'spend'` ledger entry for `define_your_path`, `define_your_path_dive`, or `define_your_path_compare` (`depth: null`) on `"Data analyst vs Project manager"` costing `1` or `2` credits
- **THEN** History renders `"Define Your Path"`, `"Define Your Path: path plan"`, or `"Define Your Path: detailed comparison"`, the date and target name without a stray depth suffix, and `"−1"` or `"−2"`

### Requirement: Admin consumer credits lookup, goodwill grants, and unspent 14-day refunds

Admins SHALL have `/admin/consumer-credits` (linked from the Admin dropdown in `AmI/NavBar.vue`), backed by `GET /api/admin/consumer-credits`, `POST /api/admin/consumer-credits/[uid]/goodwill`, and `POST /api/admin/consumer-credits/[uid]/refund`. Every handler under `server/api/admin/consumer-credits/` MUST call `await verifyAdmin(event)` first.

- **Lookup:** looks up a consumer account by email and returns balance, account metadata, and full ledger history newest first, indicating which purchases are currently eligible for refund.
- **Formatting:** `/admin/consumer-credits` MUST format each purchase, refund, and `"Refund {price}"` button in the currency paid (`entry.currency ?? 'GBP'`) using `formatCurrency` (retiring the local `pounds()` helper), showing total paid/refunded (`priceMinor + (taxMinor ?? 0)`) and noting the subtotal + tax breakdown when `(entry.taxMinor ?? 0) > 0`.
- **Goodwill grant:** requires a positive integer credit count and non-empty `reason`; atomically increments `creditsBalance`, updates `creditsGaugeFull` and `creditsLastTopUpAt`, and records a `'goodwill'` entry with the admin's `uid` and `reason`.
- **Refund:** permitted ONLY for a `'purchase'` entry within `14` days of purchase whose credits are completely unspent (`refundedAt === null`, `remainingCredits === amount`, `creditsBalance >= amount`). The server MUST issue a full refund via `stripe.refunds.create` (with deterministic idempotency key, refunding the full PaymentIntent including any tax in the currency paid) and apply the ledger removal + balance deduction atomically (copying `currency`, `priceMinor`, and `taxMinor` onto the refund ledger entry). If Stripe fails, nothing changes in Firestore and an opaque `503` is returned; if Stripe succeeds and Firestore fails, support is alerted and `charge.refunded` webhook finishes applying the ledger entry idempotently.

#### Scenario: Admin looks up user by email, grants goodwill credits, and refunds an unspent purchase

- **WHEN** an admin looks up `sam@example.com` on `/admin/consumer-credits`, grants `5` goodwill credits with reason `"Support goodwill"`, and clicks `"Refund £10"` on an unspent `100`-credit purchase from within the last 14 days
- **THEN** the goodwill grant adds `5` credits with the admin's id and reason in history, and the refund creates a Stripe refund, marks the purchase refunded, appends a `-100` refund entry, and reduces `creditsBalance` by `100`

#### Scenario: Admin views and refunds a USD purchase with sales tax

- **WHEN** an admin looks up a consumer who bought `30` credits for `$6.99` plus `$0.58` sales tax within the last 14 days (unspent)
- **THEN** `/admin/consumer-credits` displays `Bought 30 · $7.57 ($6.99 + $0.58 tax)` and a `"Refund $7.57"` button
- **AND WHEN** the admin confirms the refund
- **THEN** Stripe refunds the full PaymentIntent in USD and the refund entry records `currency: 'USD'`, `priceMinor: 699`, `taxMinor: 58`, and `-30` credits

#### Scenario: Admin refund is rejected when purchase is spent or older than 14 days

- **WHEN** an admin requests a refund for a purchase whose credits were partially spent, older than 14 days, or already refunded
- **THEN** `POST /api/admin/consumer-credits/[uid]/refund` responds with HTTP `400` or `409` and makes no Stripe refund or Firestore change

#### Scenario: Non-admin request to consumer-credits admin endpoints is rejected

- **WHEN** a signed-in non-admin user requests any `/api/admin/consumer-credits*` endpoint
- **THEN** the server responds with HTTP `403` and performs no read or write

### Requirement: Free-first, oldest-bundle credit spending on AI success

When a consumer spends credits on an AI step, the server MUST compute the price strictly from the server-side settings doc (`getToolCreditCost`, backed by `consumer_tool_settings/credit_prices` with `TOOL_CREDIT_COSTS` defaults and a brief server cache, never from the client), resolve it once before verifying the balance and invoking the AI provider so an in-flight request keeps the price it started with, verify the balance is sufficient before invoking the AI provider, and execute the spend using that same price inside the same Firestore transaction that saves the AI output after the AI call succeeds. Inside the transaction, all reads MUST precede writes, the spend MUST be deducted from free credits (welcome + goodwill = `creditsBalance - sum(active bundle remainingCredits)`) before active unrefunded purchase bundles in oldest-first order (decrementing each consumed bundle's `remainingCredits`, rendering any bundle with `remainingCredits < amount` non-refundable), and if the balance has dropped below the cost meanwhile or the AI call fails, zero credits SHALL be deducted and no output saved.

#### Scenario: Spend draws free credits before oldest bought bundle and preserves refundability when untouched

- **WHEN** a consumer has `10` welcome credits, `5` goodwill credits, and an unspent `30`-credit purchase from 20 Dec (`balance: 45`), and spends `2` credits on a Deeper CV read
- **THEN** `2` credits are deducted from free credits, `creditsBalance` becomes `43`, the `30`-credit purchase keeps `remainingCredits: 30`, and it remains refundable

#### Scenario: Spend touching a bought bundle follows oldest-first order and removes refundability

- **WHEN** a consumer has `2` free credits, a `30`-credit bundle from 18 Dec, and a `100`-credit bundle from 20 Dec (`balance: 132`), and spends `10` credits
- **THEN** `2` credits are taken from free credits and `8` from the 18 Dec bundle (`remainingCredits: 22`), `creditsBalance` becomes `122`, the 18 Dec bundle is no longer refundable, and the 20 Dec bundle keeps `remainingCredits: 100` and remains refundable

#### Scenario: In-flight spend keeps the price it started with after an admin price change

- **WHEN** `POST /api/account/cv/read` resolves `cost: 2` before calling Anthropic and an admin updates `cv_reread.deeper` to `4` while Anthropic is running
- **THEN** the balance check and the final spend transaction both use `2` credits, and only requests arriving after the update (and cache expiry or clear) use `4` credits

### Requirement: Paid report regeneration allowance, paid path plan rewrites, and depth-upgrade pricing (Phases 6–8)

Every paid report in Phases 6–8 other than the path plan and detailed comparison (each `Climb the Ladder` job title or advert match, each `Climb the Ladder` interview prep question set, and `Make Your Case`) SHALL include `2` free regenerations (`3` versions in total, `PAID_REPORT_MAX_REGENERATIONS = 2`). A CV read is not a report and has no free regenerations. A `Define Your Path: path plan` (`define_your_path_dive`, length-priced with no depth choice) and a `Define Your Path: detailed comparison` (`define_your_path_compare`, flat-priced at `1` credit with no depth choice) have no free regenerations: each rewrite is a new version at the full price at today's prices: for a plan, of the moves the plan covers (`creditCostFor('define_your_path_dive', plannedMoves)`), and for a comparison, `creditCostFor('define_your_path_compare')`, with no limit on how many, and extending a path plan costs the gap between the two lengths' prices (Josh, 1 Jan 2027). For depth-priced tools, regenerating a paid report at the same depth or a weaker depth SHALL cost `0` credits; regenerating at a stronger depth than the highest depth already paid for on that report SHALL cost only the difference (`regenerationCostFor(toolId, paidDepth, requestedDepth)`).

#### Scenario: Regeneration pricing charges zero at same or weaker depth and the difference when upgrading

- **WHEN** `regenerationCostFor` evaluates a `Climb the Ladder` job advert match initially paid at `base` (`3` credits)
- **THEN** regenerating at `base` (`3`) costs `0` credits, and regenerating at `deepest` (`5`) costs `2` credits (`5 - 3`)
- **AND WHEN** a report initially paid at `deepest` (`5`) is regenerated at `deeper` (`4`) or `base` (`3`)
- **THEN** `regenerationCostFor` returns `0` credits

#### Scenario: Each path plan rewrite costs the full price of its moves

- **WHEN** a consumer has a `5`-move plan of a `12`-move path (`2` credits), rewrites it, then pays the gap to extend it to `12` moves (`2` credits), and rewrites it again
- **THEN** the first rewrite costs `2` credits, the extension `2`, and the second rewrite `4` (all `12` moves), each charged only once its version is ready, and a rewrite is never refused for having used too many

#### Scenario: Each detailed comparison rewrite costs full price with no limit

- **WHEN** a consumer rewrites a detailed comparison (`define_your_path_compare`, `1` credit) repeatedly
- **THEN** each rewrite costs `1` credit (charged only once ready), and no rewrite is ever refused for having used too many
