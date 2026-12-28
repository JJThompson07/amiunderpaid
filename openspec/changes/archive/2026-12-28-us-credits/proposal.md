<!-- cspell:ignore mockups testid testids amiunderpaid tickbox subcollection subtotal unrefunded txcd idempotently behavior -->

# Proposal: US Credits in Dollars & Optional Stripe Tax (Phase 10e)

## Why

Phases 10a–10d opened consumer accounts, take-home/living costs, CV skills, and Jooble job comparisons to US residents behind `usAccountsEnabled`. To complete Phase 10 before Phases 6–8, people who live in the US need to buy credits in US dollars (`$6.99` for `30` credits, `$12.99` for `100` credits) rather than British pounds, with US sales tax through Stripe Tax built, tested, and ready behind its own off-by-default switch (`consumerCreditsTaxEnabled`) per `docs/user-login-feature/user-login-feature.md` ("10e decisions (Josh, 28 Dec 2026)").

## What Changes

### Scope

- **Two-currency bundles (`shared/utils/credits.ts`):**
  - Replace `pricePence` / single `stripeLookupKey` on `CreditBundle` with `prices: Record<ConsumerCurrency, { amountMinor: number; stripeLookupKey: string }>` (`GBP`: `500` / `'ami_credits_30'` and `1000` / `'ami_credits_100'`; `USD`: `699` / `'ami_credits_30_usd'` and `1299` / `'ami_credits_100_usd'`), keeping one shared `CREDIT_BUNDLES` table.
  - Generalise `bundleSavingPercent(smaller, larger, currency = 'GBP')` (`40` for GBP, `44` for USD) and add `bundlePriceFor`, `stripeCurrencyOf`, `consumerCurrencyOfStripe`, and `bundleMatchesStripePrice`.
- **Ledger & history shape (`shared/utils/credits.ts`, `server/utils/consumer/credits.ts`):**
  - Replace `pricePence` on purchase/refund entries and `CreditHistoryEntry` with `currency` (`'GBP' | 'USD' | null`), `priceMinor` (pre-tax minor units), and `taxMinor` (sales tax in minor units when charged, else `null`), keeping a read-only `parseLedgerEntry` fallback for any local/emulator doc that still has `pricePence`. Production currently holds `0` documents in `consumer_accounts`, `credit_ledger`, and `consumer_stripe_events` (checked 28 Dec 2026; re-verified in Section 0 pre-flight), so no migration is needed.
  - Include `currency` (`homeCurrencyOf(profile)`, gated on `usAccountsActive`) in `ConsumerCreditsResponse` (`GET /api/account/credits`).
- **Separate tax switch (`consumerCreditsTaxEnabled`):**
  - Declare `consumerCreditsTaxEnabled` in `nuxt.config.ts` `runtimeConfig.public`, **off (`false`) by default everywhere including production** (`true` in E2E builds unless `NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED === 'false'`, and `false` by default in `scripts/dev-emulated.ts` unless overridden) so flipping it on in production requires only an environment variable change and redeploy.
  - Add `consumerCreditsTaxActive(config)` in `shared/utils/usAccounts.ts` (true only when `consumerAccountsEnabled`, `usAccountsEnabled`, and `consumerCreditsTaxEnabled` are all `true`) and read it through a single server helper so tax logic is never scattered.
- **Stripe setup script (`scripts/stripe-setup-consumer-credits.ts`):**
  - Keep dry-run by default; set `tax_code: 'txcd_10103000'` ("Software as a service, personal use") when creating or updating the `Am I Underpaid Credits` product, and idempotently create separate one-time USD prices (`ami_credits_30_usd` at `699`, `ami_credits_100_usd` at `1299`, `tax_behavior: 'exclusive'`) alongside the existing GBP prices (`ami_credits_30`, `ami_credits_100`).
- **Currency-aware Checkout & Webhook (`server/api/account/credits/checkout.post.ts`, `server/api/stripe/consumer-webhook.post.ts`):**
  - Derive checkout currency from where the user lives (`homeCurrencyOf(account)`, gated on `usAccountsActive`), look up the currency's Stripe price, and pass `automatic_tax: { enabled: true }` and `billing_address_collection: 'auto'` **only** when `currency === 'USD'` and `consumerCreditsTaxActive` is `true` (UK checkouts never carry tax).
  - Validate webhook purchases against `session.amount_subtotal ?? session.amount_total` and `session.total_details?.amount_tax ?? 0` in the session's currency (refusing non-zero tax on GBP or mismatched totals/subtotals), fulfilling valid paid sessions in the currency Stripe charged even if the user changed living country mid-checkout.
  - Record `currency`, `priceMinor`, and `taxMinor` on purchase and refund ledger entries (full refunds reverse the whole charge, tax included).
- **Receipts, `/account/credits`, admin, & shared `formatCurrency`:**
  - Move `formatCurrency` to `shared/utils/exchangeRate.ts` (re-exporting from `app/helpers/utility.ts` so all existing callers stay intact) and use it across `server/utils/consumer/creditReceiptEmail.ts`, `BuyBundlesCard.vue`, `HistoryCard.vue`, `app/pages/admin/consumer-credits.vue`, and `scripts/stripe-setup-consumer-credits.ts` — retiring `formatPence`, `pounds()`, and `formatPounds`.
  - On `/account/credits`: display bundle prices in `currency`, show `"{price} + sales tax where it applies"` and updated checkout terms **only** when `currency === 'USD'` and `consumerCreditsTaxActive` is `true`, and show a tax line in History and Resend receipts **only** when `taxMinor > 0`.
  - On `/admin/consumer-credits`: format each entry and Refund button in the currency paid, including tax in the refunded total and describing tax breakdown when `taxMinor > 0`.
- **Privacy policy & i18n (`app/pages/privacy-policy.vue`, `i18n/locales/{en-GB,en-US}/`):**
  - Add a gated paragraph in `/privacy-policy` rendered **only** while `consumerCreditsTaxActive` is `true`, disclosing that Stripe collects the billing address (country and ZIP code) at checkout to calculate US sales tax and that we record any tax charged.
  - Add all new user-facing copy to `en-GB` and `en-US` in lockstep, marked `[JOSH_WORDING: ...]`, using `{'@'}` for any `@`.

### Non-Goals

- Registering for US state sales tax or filing returns (handled by Josh with the accountant before flipping `consumerCreditsTaxEnabled` on).
- UK VAT (Am I Underpaid is not VAT-registered; UK prices and checkouts remain unchanged).
- Opening a US bank account or holding USD balances in Stripe.
- Changing UK credit bundle prices (`£5` / `£10`) or per-tool credit costs.
- Live-mode Stripe execution (`--execute --live` remains in `docs/user-login-feature/user-login-feature.md`'s existing live launch checklist alongside `consumerAccountsEnabled` and `usAccountsEnabled`).

## Capabilities

### Modified Capabilities

- `credits`: Two-currency credit bundles (`GBP` / `USD`), Stripe setup for tax-exclusive USD prices and `txcd_10103000`, `consumerCreditsTaxEnabled` switch (off at launch), currency-aware Checkout with conditional `automatic_tax`, pre-tax webhook validation and `{ currency, priceMinor, taxMinor }` ledger entries, mid-checkout move handling, currency-formatted receipts/history/admin with conditional tax lines, and `formatCurrency` reuse retiring `formatPence`/`pounds()`/`formatPounds`.
- `privacy-disclosures`: Gated privacy policy disclosure for Stripe billing-address collection for US sales tax, shown only while `consumerAccountsEnabled`, `usAccountsEnabled`, and `consumerCreditsTaxEnabled` are all `true`.

## Impact

- **New runtime dependencies:** None.
- **New files:** Only `e2e/us-credits.spec.ts` (mirrors `e2e/us-accounts-profile.spec.ts`, `e2e/us-take-home-living.spec.ts`, and `e2e/us-job-comparisons.spec.ts` for `.com` US-resident flows and tax-switch toggling without bloating the UK-focused `e2e/credits.spec.ts`). All production changes extend existing files.
- **Configuration (`nuxt.config.ts`):** Add `public.consumerCreditsTaxEnabled` (off by default in production and `dev-emulated`, on in `isE2E` builds unless `'false'`).
- **Pre-merge sandbox & pre-flight:** Re-confirm `0` docs in production (`consumer_accounts`, `credit_ledger`, `consumer_stripe_events`) before merge (`CODE_STANDARDS.md` §10), and run `scripts/stripe-setup-consumer-credits.ts --execute` in **test mode** against the Stripe sandbox in Section 0. There are no post-merge tasks, so `us-credits` is archived in the same PR.
