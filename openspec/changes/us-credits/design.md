<!-- cspell:ignore mockups testid testids amiunderpaid tickbox subcollection subtotal unrefunded txcd Ruwo behavior -->

# Technical Design: US Credits in Dollars & Optional Stripe Tax (Phase 10e)

## Context

Verified against the `docs/10e-decisions` codebase on 28 Dec 2026:

- **Bundles & pure helpers (`shared/utils/credits.ts`):** `CREDIT_BUNDLES` holds `bundle_30` (`30` credits, `pricePence: 500`, `stripeLookupKey: 'ami_credits_30'`) and `bundle_100` (`100` credits, `pricePence: 1000`, `stripeLookupKey: 'ami_credits_100'`). `bundleSavingPercent` computes the percentage saving from `pricePence`. `CreditLedgerEntry` and `CreditHistoryEntry` carry `pricePence: number | null`.
- **Money formatting (`app/helpers/utility.ts`, `server/utils/consumer/creditReceiptEmail.ts`, `app/pages/admin/consumer-credits.vue`):** `formatCurrency(amount, currency, fractionDigits)` exists in `app/helpers/utility.ts`, while `BuyBundlesCard.vue`, `HistoryCard.vue`, and `admin/consumer-credits.vue` still use `formatPounds` / `pounds()`, and `creditReceiptEmail.ts` has its own `formatPence`.
- **Switches (`nuxt.config.ts`, `shared/utils/usAccounts.ts`, `server/utils/tests/publicRuntimeConfig.spec.ts`):** `consumerAccountsEnabled` and `usAccountsEnabled` live in `runtimeConfig.public` (both off in production, on in `isE2E` builds unless `'false'`, and on in `scripts/dev-emulated.ts`). `usAccountsActive(config)` in `shared/utils/usAccounts.ts` combines them.
- **Stripe setup (`scripts/stripe-setup-consumer-credits.ts`):** Uses relative imports (plain `tsx`), dry-run by default, creates `Am I Underpaid Credits` (`metadata.product = 'ami_credits'`) and GBP prices. Sandbox (`28 Dec 2026`) has product `prod_VrMXT6RuwoA4pX` (no `tax_code`), two GBP prices (`tax_behavior: 'unspecified'`), no USD prices, and Stripe Tax active with GB head office, default tax code `txcd_10103000`, and no state registrations.
- **Checkout (`server/api/account/credits/checkout.post.ts`):** Looks up `bundle.stripeLookupKey`, creates a `mode: 'payment'` Checkout Session with `adaptive_pricing: { enabled: false }`, `customer_email`, and metadata.
- **Webhook (`server/api/stripe/consumer-webhook.post.ts`):** Checks `session.amount_total === bundle.pricePence && session.currency === 'gbp'`, writes `credit_ledger/purchase_${sessionId}` and `consumer_stripe_events/${eventId}`, sends receipt via `sendCreditReceiptEmail`, and handles `charge.refunded` via `applyCreditRefund`.
- **Verified Stripe SDK (`node_modules/stripe` `22.0.1`, `2026-03-25.dahlia`):** `Checkout.SessionCreateParams` supports `automatic_tax?: { enabled: boolean }` and `billing_address_collection?: 'auto' | 'required'`; `Checkout.Session` exposes `amount_subtotal: number | null`, `amount_total: number | null`, and `total_details: { amount_tax: number; ... } | null`; `PriceCreateParams` supports `tax_behavior: 'exclusive'`; `ProductCreateParams` and `ProductUpdateParams` support `tax_code: string`.
- **Production Firestore counts (`28 Dec 2026`, re-checked in Task 0.1):** `consumer_accounts`: `0`, `credit_ledger`: `0`, `consumer_stripe_events`: `0`.

## Architecture & Decisions

### Decision 1: Two-Currency Bundles Without Twin Tables (`shared/utils/credits.ts`)

- Replace `pricePence` and `stripeLookupKey` on `CreditBundle` with:
  ```ts
  export type CreditBundlePrice = {
    /** Pre-tax amount in minor units (pence for GBP, cents for USD). */
    amountMinor: number;
    stripeLookupKey: string;
  };

  export type CreditBundle = {
    id: CreditBundleId;
    credits: number;
    prices: Record<ConsumerCurrency, CreditBundlePrice>;
    bestValue: boolean;
  };
  ```
- Define both currencies inside the single `CREDIT_BUNDLES` array:
  - `bundle_30`: `30` credits — `GBP: { amountMinor: 500, stripeLookupKey: 'ami_credits_30' }`, `USD: { amountMinor: 699, stripeLookupKey: 'ami_credits_30_usd' }`.
  - `bundle_100`: `100` credits — `GBP: { amountMinor: 1000, stripeLookupKey: 'ami_credits_100' }`, `USD: { amountMinor: 1299, stripeLookupKey: 'ami_credits_100_usd' }`, `bestValue: true`.
- Helpers:
  - `bundlePriceFor(bundle, currency)` -> `bundle.prices[currency]`.
  - `bundleSavingPercent(smaller, larger, currency = 'GBP')`: computes `Math.round((1 - (larger.prices[currency].amountMinor / larger.credits) / (smaller.prices[currency].amountMinor / smaller.credits)) * 100)` (`40` for GBP, `44` for USD).
  - `stripeCurrencyOf(currency)` (`'gbp' | 'usd'`) and `consumerCurrencyOfStripe(value)` (`'GBP' | 'USD' | null`).

### Decision 2: Separate Stripe Prices vs `currency_options`, and Product Tax Code

- **Choice: separate Stripe Price objects** (`ami_credits_30_usd`, `ami_credits_100_usd` in `usd` with `tax_behavior: 'exclusive'`) rather than `currency_options` on the existing GBP prices.
- **Why:**
  1. Stripe prices are immutable once used, and `tax_behavior` cannot be changed from `unspecified` to `exclusive` on a price that has already been referenced by a session. The existing GBP sandbox prices have `tax_behavior: 'unspecified'`.
  2. UK checkouts are tax-free (not VAT-registered, 5a), while US checkouts are tax-exclusive (`tax_behavior: 'exclusive'`). Keeping GBP and USD on independent `Price` objects lets each currency carry its exact tax behaviour and lookup key without touching the existing GBP prices or requiring `currency` overrides at checkout.
- **Setup script (`scripts/stripe-setup-consumer-credits.ts`):**
  - Constant `CONSUMER_TAX_CODE = 'txcd_10103000'` ("Software as a service - personal use").
  - `findProduct` returns `{ id, tax_code }` so an existing product missing `tax_code: 'txcd_10103000'` (such as sandbox `prod_VrMXT6RuwoA4pX`) is logged as `(would update)` in dry-run and updated via `stripe.products.update(id, { tax_code: CONSUMER_TAX_CODE })` under `--execute`. New products are created with `tax_code: CONSUMER_TAX_CODE`.
  - Iterates every `(bundle, currency)` pair (`4` lookup keys total, updating `stripe.prices.list` `limit` to match `lookupKeys.length`).
  - For `'USD'`, creates prices with `currency: 'usd'`, `unit_amount`, `tax_behavior: 'exclusive'`, `lookup_key`, `nickname`, and `metadata: { product: CONSUMER_CREDITS_PRODUCT, bundleId: bundle.id }`. For `'GBP'`, creates as in 5a without forcing `tax_behavior`.
  - Mismatch check verifies `found.currency === stripeCurrency`, `found.unit_amount === price.amountMinor`, `!found.recurring`, and for `'USD'` that `found.tax_behavior === 'exclusive'`.

### Decision 3: Dedicated Tax Switch (`consumerCreditsTaxEnabled`)

- **Declaration (`nuxt.config.ts` `runtimeConfig.public`):**
  ```ts
  consumerCreditsTaxEnabled: process.env.NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED === 'true' ||
    (isE2E && process.env.NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED !== 'false');
  ```
- **Defaults:**
  - Production & standard builds: `false` (off at launch; flipping `NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED=true` in Vercel + redeploying turns tax on with zero code changes).
  - `pnpm dev` (`scripts/dev-emulated.ts`): `env.NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED ?? 'false'` (matches production default; developers can pass `NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED=true pnpm dev` to exercise tax locally).
  - E2E build (`isE2E === true`): `true` unless `=== 'false'`, paired with `switchCreditsTaxOff(page)` in `e2e/support/usAccounts.ts` so the single CI E2E build tests both tax-on and tax-off paths.
- **Single source of truth:**
  - Export `consumerCreditsTaxActive(config)` from `shared/utils/usAccounts.ts` (`usAccountsActive(config) && config.consumerCreditsTaxEnabled === true`).
  - Add `isConsumerCreditsTaxEnabled()` in `server/utils/consumer/account.ts` calling `consumerCreditsTaxActive(useRuntimeConfig().public)` — the **only** server read of `consumerCreditsTaxEnabled`.

### Decision 4: Checkout Currency & Conditional Stripe Tax (`checkout.post.ts`)

- Load `account = await getConsumerAccount(uid)` (`404` if missing).
- Compute `currency: ConsumerCurrency = usAccountsActive(useRuntimeConfig().public) ? homeCurrencyOf(account) : 'GBP'`.
  - US resident (whether working in US or UK) -> `'USD'`.
  - UK resident (whether working in UK or US) -> `'GBP'`.
  - Never read price, currency, or credits from the request body.
- Resolve `bundlePrice = bundlePriceFor(bundle, currency)` and fetch active price by `lookup_keys: [bundlePrice.stripeLookupKey]`. Missing price -> opaque `500`; Stripe error -> redacted log + opaque `503`.
- Tax parameters:
  - `const applyTax = currency === 'USD' && isConsumerCreditsTaxEnabled();`
  - When `applyTax` is `true`, pass `automatic_tax: { enabled: true }` and `billing_address_collection: 'auto'` (Stripe collects the country and ZIP/address Stripe Tax requires for digital goods without over-collecting when unnecessary).
  - When `applyTax` is `false` (all UK checkouts, and US checkouts when the tax switch is off), omit both `automatic_tax` and `billing_address_collection` so no billing address is asked for beyond payment method requirements.
  - Keep `adaptive_pricing: { enabled: false }` so Stripe never converts GBP/USD at checkout.

### Decision 5: Ledger Schema, Webhook Validation, Mid-Checkout Moves, & Refunds

- **Stored ledger & API shape (`CreditLedgerEntry`, `CreditHistoryEntry`):**
  - Replace `pricePence: number | null` with:
    - `currency: ConsumerCurrency | null` (`'GBP' | 'USD'`, `null` on non-purchase/non-refund entries)
    - `priceMinor: number | null` (pre-tax bundle price in minor units)
    - `taxMinor: number | null` (sales tax in minor units when `> 0`, else `null`)
  - Why this shape: matches `salary_history`'s `{ amount, currency }` pattern, preserves the exact pre-tax bundle price and tax separately for receipts/history/admin, lets total paid be derived unambiguously as `priceMinor + (taxMinor ?? 0)`, and requires zero migration because production has `0` docs.
  - `parseLedgerEntry` keeps a tiny read fallback for any local emulator doc with `pricePence` (`priceMinor: intOrNull(raw.priceMinor) ?? intOrNull(raw.pricePence)`, `currency: isConsumerCurrency(raw.currency) ? raw.currency : (intOrNull(raw.pricePence) !== null ? 'GBP' : null)`).
  - `GET /api/account/credits` (`ConsumerCreditsResponse`) adds `currency: usAccountsActive(useRuntimeConfig().public) ? homeCurrencyOf(toProfile(uid, after)) : 'GBP'` (no extra Firestore read).
- **Webhook purchase check (`consumer-webhook.post.ts`):**
  - Read `currency = consumerCurrencyOfStripe(session.currency)`.
  - Read `subtotalMinor = session.amount_subtotal ?? session.amount_total` and `taxMinor = session.total_details?.amount_tax ?? 0`.
  - Validate: `uid` non-empty, `bundle !== null`, `currency !== null`, `subtotalMinor === bundle.prices[currency].amountMinor`, `Number.isInteger(taxMinor) && taxMinor >= 0`, `session.amount_total === subtotalMinor + taxMinor`, and `(currency !== 'GBP' || taxMinor === 0)`. Any mismatch records `consumer_stripe_events/{eventId}` as ignored (`unexpected-session`) and alerts support.
  - **User moved countries between starting checkout and paying:** The webhook validates against the currency and price **Stripe actually charged** (`session.currency`), NOT `homeCurrencyOf(account)` at webhook arrival time. Credits are credits (balance is never converted), the user gets the credits they paid for, and the ledger entry + receipt accurately record the currency, price, and tax paid (so any 14-day refund returns the exact currency and amount paid).
- **Refunds (`applyCreditRefund`, `refundConsumerPurchase`):**
  - `stripe.refunds.create({ payment_intent })` refunds the full PaymentIntent (bundle price + any tax).
  - `applyCreditRefund` copies `currency`, `priceMinor`, and `taxMinor` from the matched `purchase` ledger entry onto `refund_{refundId}`, so history and admin display the exact currency and tax refunded.

### Decision 6: Shared `formatCurrency` & UI / Email / Admin / Privacy Presentation

- **Single `formatCurrency` (`shared/utils/exchangeRate.ts` -> re-exported from `app/helpers/utility.ts`):**
  - Move the `formatCurrency(amount, currency, fractionDigits = 0)` implementation to `shared/utils/exchangeRate.ts` (alongside `Currency`) and re-export it from `app/helpers/utility.ts`.
  - Retire `formatPence` (`creditReceiptEmail.ts`), `pounds()` (`app/pages/admin/consumer-credits.vue`), and `formatPounds` (`app/helpers/utility.ts`, `BuyBundlesCard.vue`, `HistoryCard.vue`, `app/helpers/tests/utility.spec.ts`).
- **Receipt emails (`server/utils/consumer/creditReceiptEmail.ts`):**
  - `CreditReceipt` uses `currency`, `priceMinor`, `taxMinor`.
  - Uses `formatCurrency(minor / 100, receipt.currency, 2)` (`£5.00`, `$6.99`, `$0.58`, `$7.57`), `siteUrl = receipt.currency === 'USD' ? 'https://www.amiunderpaid.com' : 'https://www.amiunderpaid.co.uk'`, and date locale `receipt.currency === 'USD' ? 'en-US' : 'en-GB'`.
  - When `receipt.taxMinor > 0`, includes `Subtotal`, `Sales tax`, and `Paid` (total) rows; when `receipt.taxMinor === 0`, keeps only `Paid` (no tax line, no VAT line).
- **Credits page (`credits.vue`, `BuyBundlesCard.vue`, `HistoryCard.vue`, `FuelGaugeCard.vue`):**
  - `useConsumerCredits` exposes `currency` from `GET /api/account/credits` (defaulting to `'GBP'` before load); `useConsumerAccount.updateProfile` calls `clearCredits()` when location/work/home fields change so moving country refreshes currency cleanly.
  - `BuyBundlesCard.vue` formats bundle prices with `formatCurrency(amountMinor / 100, currency, Number.isInteger(amountMinor / 100) ? 0 : 2)` (`£5`, `£10`, `$6.99`, `$12.99`), computes `savingPercent` for `currency` (`40%` / `44%`), and when `currency === 'USD' && consumerCreditsTaxActive(useRuntimeConfig().public)`:
    - Displays `"{price} + sales tax where it applies"` (`account.credits.buy.price-plus-tax`).
    - Displays `account.credits.buy.terms-tax` instead of `account.credits.buy.terms` (which states _"Prices include everything: there's nothing added at checkout"_).
  - `HistoryCard.vue` formats each purchase/refund using `entry.currency ?? 'GBP'`, showing `totalMinor = (entry.priceMinor ?? 0) + (entry.taxMinor ?? 0)` in the headline (`"Bought {count} credits · {price}"` / `"Refunded {count} credits · {price} back"`) and appending `account.credits.history.tax-detail` (`"{subtotal} + {tax} sales tax"`) in the detail line **only** when `(entry.taxMinor ?? 0) > 0`.
  - `HistoryCard.vue` and `FuelGaugeCard.vue` format dates with `useI18n().locale.value` rather than hardcoded `'en-GB'`.
- **Admin (`app/pages/admin/consumer-credits.vue`):**
  - Formats purchase/refund descriptions and the `Refund {amount}` button using `formatCurrency` with `entry.currency ?? 'GBP'` and `totalPaidMinor`, including tax breakdown when `(entry.taxMinor ?? 0) > 0`.
- **Privacy policy (`app/pages/privacy-policy.vue`):**
  - Add `<p v-if="creditsTaxOn" class="mt-2" data-testid="privacy-consumers-us-tax">{{ $t('privacy-policy.consumers.us.tax') }}</p>` gated on `consumerCreditsTaxActive(publicConfig)` so nothing about billing-address sales tax renders while the tax switch is off.

## Risks / Trade-offs

- **Existing `"Prices include everything"` copy on `BuyBundlesCard.vue`:** Reusing `account.credits.buy.terms` when tax is on would directly contradict Stripe adding sales tax at checkout. Switching to `account.credits.buy.terms-tax` when `currency === 'USD' && consumerCreditsTaxActive(...)` eliminates that contradiction while keeping UK and tax-off US copy untouched.
- **Sandbox tax calculation with zero state registrations:** In Stripe test mode (with no registrations), `automatic_tax: { enabled: true }` calculates `$0` tax (`amount_tax: 0`), so E2E and webhook unit tests verify both `$0` tax and non-zero tax (`taxMinor: 58`) paths explicitly using mocked Checkout Session payloads.
