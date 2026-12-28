<!-- cspell:ignore mockups testid testids amiunderpaid tickbox subtotal unrefunded txcd Ruwo behavior -->

# Tasks: US Credits in Dollars & Optional Stripe Tax (Phase 10e)

> **Delivery:** one PR on `feat/us-credits` (cut from `docs/10e-decisions`) into `main`, gated behind `consumerAccountsEnabled`, `usAccountsEnabled`, and (for US sales tax) off-by-default `consumerCreditsTaxEnabled`. Execute Sections **0–8** in order. There are no post-merge tasks: live Stripe setup (`--execute --live`, live webhook, accountant state registration check, and flipping `consumerCreditsTaxEnabled`) remains in `docs/user-login-feature/user-login-feature.md` before launch, so `us-credits` is archived in this PR.
>
> **Reuse & cleanliness rules:** Every production change extends an existing file rather than creating `…Usd` twins. Only `e2e/us-credits.spec.ts` is a new file (mirrors `e2e/us-accounts-profile.spec.ts`, `e2e/us-take-home-living.spec.ts`, and `e2e/us-job-comparisons.spec.ts` for `.com` US-resident flows and tax-switch toggling without bloating the UK-focused `e2e/credits.spec.ts`).

## 0. Pre-Flight Verification & Sandbox Stripe Setup (`CODE_STANDARDS.md` §9.1–§9.2, §10)

- [x] 0.1 **Pre-flight production check (read-only, `CODE_STANDARDS.md` §10):** Query production Firestore counts for `consumer_accounts`, `credit_ledger` (`collectionGroup`), and `consumer_stripe_events` (matching the 28 Dec 2026 read-only check that found `0` docs in all three) before changing the stored purchase/refund fields (`currency`, `priceMinor`, `taxMinor` replacing `pricePence`). Stop and ask Josh if any collection is non-empty.
- [x] 0.2 **Pre-flight Stripe sandbox check (test mode, `STRIPE_API_VERSION = '2026-03-25.dahlia'`):** After completing Section 2.2 (`scripts/stripe-setup-consumer-credits.ts`), run `pnpm tsx scripts/stripe-setup-consumer-credits.ts` (dry run) and then `pnpm tsx scripts/stripe-setup-consumer-credits.ts --execute` against the **test-mode** Stripe sandbox to set `tax_code: 'txcd_10103000'` on `prod_VrMXT6RuwoA4pX` and create `ami_credits_30_usd` (`699`, `tax_behavior: 'exclusive'`) and `ami_credits_100_usd` (`1299`, `tax_behavior: 'exclusive'`). Verify creating a test-mode Checkout Session with `automatic_tax: { enabled: true }`, `billing_address_collection: 'auto'`, `customer_email`, and `adaptive_pricing: { enabled: false }` succeeds and inspect `amount_subtotal`, `amount_total`, and `total_details.amount_tax`.

## 1. Configuration & Switch Helpers (`CODE_STANDARDS.md` §9.1–§9.2, §9.5)

- [x] 1.1 Update `nuxt.config.ts` (`runtimeConfig.public`) to declare `consumerCreditsTaxEnabled` (`process.env.NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED === 'true' || (isE2E && process.env.NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED !== 'false')`) — **off (`false`) by default in production**.
- [x] 1.2 Update `scripts/dev-emulated.ts` (`emulatorEnv`) to pass `NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED: env.NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED ?? 'false'` (off by default locally to match launch, overridable via env var); update `scripts/tests/dev-emulated.spec.ts` if needed.
- [x] 1.3 Generalise `shared/utils/usAccounts.ts` (`AccountSwitches` + add `consumerCreditsTaxActive(config)` returning `usAccountsActive(config) && config.consumerCreditsTaxEnabled === true`) and update `shared/utils/tests/usAccounts.spec.ts` covering all combinations of the three switches (`>= 80%` per-file coverage).
- [x] 1.4 Update `server/utils/tests/publicRuntimeConfig.spec.ts` to register `'consumerCreditsTaxEnabled'` in `PUBLIC_KEYS` and assert it stays off unless `NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED === 'true'` (or E2E).

## 2. Shared Pure Helpers (`formatCurrency`, Two-Currency Bundles, Ledger Shape) & Stripe Setup Script (`CODE_STANDARDS.md` §8)

- [x] 2.1 Generalise `formatCurrency` across client and server without duplicating it:
  - Move the `formatCurrency` implementation from `app/helpers/utility.ts` into `shared/utils/exchangeRate.ts` (next to `Currency` / `convertCurrency`) and re-export `formatCurrency` from `app/helpers/utility.ts`.
  - Retire `formatPounds` from `app/helpers/utility.ts` once its callers in Section 6 are updated.
  - Add direct `formatCurrency` tests (including cents such as `$6.99` / `£5.00`) in `shared/utils/tests/exchangeRate.spec.ts` and update `app/helpers/tests/utility.spec.ts` (`>= 80%` per-file coverage on all 4 metrics).
- [x] 2.2 Generalise `shared/utils/credits.ts`:
  - Update `CREDIT_BUNDLES` and `CreditBundle` to carry `prices: Record<ConsumerCurrency, CreditBundlePrice>` (`GBP`: `500` / `'ami_credits_30'`, `1000` / `'ami_credits_100'`; `USD`: `699` / `'ami_credits_30_usd'`, `1299` / `'ami_credits_100_usd'`).
  - Generalise `bundleSavingPercent(smaller, larger, currency = 'GBP')` (`40` for GBP, `44` for USD), and add `bundlePriceFor`, `stripeCurrencyOf`, and `consumerCurrencyOfStripe`.
  - Generalise `CreditLedgerEntry`, `CreditHistoryEntry`, `parseLedgerEntry`, and `toCreditHistoryEntry` to replace `pricePence` with `currency: ConsumerCurrency | null`, `priceMinor: number | null`, and `taxMinor: number | null` (preserving a read-only `parseLedgerEntry` fallback for any local/emulator doc with `pricePence`).
  - Add `currency: ConsumerCurrency` to `ConsumerCreditsResponse`.
  - Update `shared/utils/tests/credits.spec.ts` for GBP/USD bundles, `bundleSavingPercent` (`40` vs `44`), `bundlePriceFor`, `stripeCurrencyOf`/`consumerCurrencyOfStripe`, `{ currency, priceMinor, taxMinor }` ledger parsing + legacy `pricePence` fallback, and `toCreditHistoryEntry` (`>= 80%` per-file coverage).
- [x] 2.3 Generalise `setupConsumerCredits` in `scripts/stripe-setup-consumer-credits.ts` (keeping **relative imports only**, no `~~/` aliases per `CODE_STANDARDS.md` §8, retiring inline `£` formatting in favour of `formatCurrency` from `../shared/utils/exchangeRate`):
  - Add `CONSUMER_TAX_CODE = 'txcd_10103000'`; ensure product creation sets `tax_code: CONSUMER_TAX_CODE` and an existing product without that `tax_code` is reported in dry-run and updated via `stripe.products.update` under `--execute`.
  - Loop over `CREDIT_BUNDLES` and `CONSUMER_CURRENCIES` (`GBP`, `USD`) with separate immutable Stripe `Price` objects (`ami_credits_30`, `ami_credits_100`, `ami_credits_30_usd`, `ami_credits_100_usd`), passing `tax_behavior: 'exclusive'` when creating USD prices and fixing `prices.list` `limit` to `allLookupKeys.length`.
  - Flag USD price mismatches if `tax_behavior !== 'exclusive'` or amount/currency/recurring differs.
  - Update `scripts/tests/stripe-setup-consumer-credits.spec.ts` covering dry-run, product `tax_code` create & update, GBP + USD price creation, mismatch detection (including wrong `tax_behavior`), and the plain-`tsx` relative-import walk (`>= 80%` per-file coverage).

## 3. Server Utilities: Credits Ledger, Receipts & Single Tax-Switch Reader (`CODE_STANDARDS.md` §7–§9)

- [x] 3.1 Add `isConsumerCreditsTaxEnabled()` in `server/utils/consumer/account.ts` calling `consumerCreditsTaxActive(useRuntimeConfig().public)` so server code reads the tax switch in one place; test in `server/utils/consumer/tests/account.spec.ts`.
- [x] 3.2 Generalise `server/utils/consumer/credits.ts`:
  - Update `entryData`, `applyCreditPurchase` (accepting `currency`, `priceMinor`, `taxMinor`), and `applyCreditRefund` (copying `currency`, `priceMinor`, `taxMinor` from the matched purchase onto the refund entry).
  - Update `getConsumerCredits` to derive `currency: ConsumerCurrency = usAccountsActive(useRuntimeConfig().public) ? homeCurrencyOf(toProfile(uid, after)) : 'GBP'` from the already-read account snapshot (zero extra Firestore reads) and include it on `ConsumerCreditsResponse`.
  - Update `server/utils/consumer/tests/credits.spec.ts` covering USD purchases with/without tax, USD refunds with/without tax, `getConsumerCredits` returning `'USD'` for US residents (including UK-work/US-live) and `'GBP'` for UK residents (including US-work/UK-live), and `usAccountsEnabled: false` forcing `'GBP'` (`>= 80%` per-file coverage).
- [x] 3.3 Generalise `renderCreditReceipt` and `sendCreditReceiptEmail` in `server/utils/consumer/creditReceiptEmail.ts`:
  - Replace `pricePence` on `CreditReceipt` with `currency`, `priceMinor`, and `taxMinor`.
  - Retire the local `formatPence` helper and import `formatCurrency` from `../../../shared/utils/exchangeRate` (formatting all receipt money with `2` decimal places).
  - Use `https://www.amiunderpaid.com` and `'en-US'` date formatting when `currency === 'USD'`, and `https://www.amiunderpaid.co.uk` and `'en-GB'` when `'GBP'`.
  - Omit any tax/VAT row when `taxMinor === 0`, and render `Subtotal`, `Sales tax`, and `Paid` rows when `taxMinor > 0`.
  - Update `server/utils/consumer/tests/creditReceiptEmail.spec.ts` covering GBP, USD without tax, and USD with tax (`>= 80%` per-file coverage).

## 4. Server API Routes: Currency-Aware Checkout & Webhook (`CODE_STANDARDS.md` §7, §9.3–§9.4, §9.6)

- [x] 4.1 Generalise `server/api/account/credits/checkout.post.ts`:
  - Read `const account = await getConsumerAccount(uid)` (`404` if missing), derive `currency = usAccountsActive(useRuntimeConfig().public) ? homeCurrencyOf(account) : 'GBP'`, and look up `bundlePriceFor(bundle, currency)` (`ami_credits_*` or `ami_credits_*_usd`).
  - Gate `automatic_tax: { enabled: true }` and `billing_address_collection: 'auto'` strictly on `currency === 'USD' && isConsumerCreditsTaxEnabled()`.
  - Keep `adaptive_pricing: { enabled: false }`, opaque `500` on missing Stripe price, and opaque `503` + `redactCredentials` on Stripe API errors.
  - Update `server/api/account/credits/tests/credits.spec.ts` testing UK resident (GBP, no tax even with switch on), US resident with tax switch off (USD lookup key, no `automatic_tax` or `billing_address_collection`), US resident with tax switch on (USD lookup key + `automatic_tax` + `billing_address_collection: 'auto'`), cross-border combinations, missing USD price (`500`), and redacted `503` on Stripe failure (`>= 80%` per-file coverage).
- [x] 4.2 Generalise `handlePurchase` and `handleRefund` in `server/api/stripe/consumer-webhook.post.ts`:
  - Map `session.currency` via `consumerCurrencyOfStripe`, validate `subtotalMinor = session.amount_subtotal ?? session.amount_total` equals `bundle.prices[currency].amountMinor`, `taxMinor = session.total_details?.amount_tax ?? 0` is integer `>= 0` (and `0` for `'GBP'`), and `session.amount_total === subtotalMinor + taxMinor`; ignore & alert support on mismatch.
  - Fulfil valid paid sessions in the currency Stripe charged even if the user changed living country after starting checkout, passing `{ currency, priceMinor: subtotalMinor, taxMinor }` to `applyCreditPurchase` and `sendCreditReceiptEmail`.
  - Update `server/api/stripe/tests/consumer-webhook.spec.ts` covering GBP, USD without tax, USD with tax (`amount_subtotal: 699, amount_tax: 58, amount_total: 757`), wrong subtotal, GBP with non-zero tax, unsupported currency, mid-checkout moved-user fulfilment, and USD refunds (`>= 80%` per-file coverage).

## 5. Internationalisation & Privacy Policy (`CODE_STANDARDS.md` §6, `openspec/specs/privacy-disclosures`)

- [x] 5.1 Update `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json` in lockstep (all new strings marked `[JOSH_WORDING: ...]`, any `@` written `{'@'}`):
  - Add `account.credits.buy.price-plus-tax`: `"[JOSH_WORDING: {price} + sales tax where it applies]"`.
  - Add `account.credits.buy.terms-tax`: `"[JOSH_WORDING: You pay securely with Stripe. If you haven't used any credits from a purchase, you can ask for a refund within 14 days. Any sales tax is worked out and shown at checkout before you pay.]"`.
  - Add `account.credits.history.tax-detail`: `"[JOSH_WORDING: {subtotal} + {tax} sales tax]"`.
- [x] 5.2 Update `app/pages/privacy-policy.vue` and `i18n/locales/{en-GB,en-US}/privacy-policy.json` (`privacy-policy.consumers.us.tax` marked `[JOSH_WORDING: ...]`), gated behind `consumerCreditsTaxActive(publicConfig)` (`[data-testid="privacy-consumers-us-tax"]`), disclosing that Stripe collects the billing address (country and ZIP code) to calculate US sales tax and that we record tax charged; update `app/pages/tests/privacy-policy.spec.ts` to verify all switch combinations (`consumerAccountsEnabled`, `usAccountsEnabled`, `consumerCreditsTaxEnabled`).
- [x] 5.3 Run `pnpm lint:i18n` and confirm zero missing or extra keys between `en-GB` and `en-US`.

## 6. Client Composable, Credits UI & Admin UI (`CODE_STANDARDS.md` §3–§5, §8)

- [x] 6.1 Generalise `app/composables/useConsumerCredits.ts` to expose `currency: ComputedRef<ConsumerCurrency>` (defaulting to `'GBP'` until loaded) and update `app/composables/tests/useConsumerCredits.spec.ts` (`currency`, `{ currency, priceMinor, taxMinor }` fixtures, `>= 80%` per-file coverage).
- [x] 6.2 Update `app/composables/useConsumerAccount.ts` (`updateProfile`): refresh credits (`loadCredits(true)`, only when already loaded, so the header pill keeps its balance) inside the existing `if (Object.keys(patch).some((key) => !REPORT_ONLY_FIELDS.has(key)))` block, beside `clearPay()` and `clearMoneyAndPlace()`, so a move refreshes the credits currency in the same place it clears pay (no separate field list to keep in step); update `app/composables/tests/useConsumerAccount.spec.ts` (`>= 80%` per-file coverage).
- [x] 6.3 Update `app/pages/account/credits.vue` and `app/components/Account/Credits/BuyBundlesCard.vue`:
  - `BuyBundlesCard.vue` reads `currency` from `useConsumerCredits()` itself (it renders only once credits are loaded), so `credits.vue` needs no new prop.
  - Retire `formatPounds` in `BuyBundlesCard.vue`; format bundle prices with `formatCurrency` (`Number.isInteger(minor / 100) ? 0 : 2`), compute `savingPercent` for `currency`, and show `account.credits.buy.price-plus-tax` + `account.credits.buy.terms-tax` **only** when `currency === 'USD' && consumerCreditsTaxActive(useRuntimeConfig().public)`.
- [x] 6.4 Update `app/components/Account/Credits/HistoryCard.vue` and `FuelGaugeCard.vue`:
  - Retire `formatPounds` in `HistoryCard.vue`; format purchase and refund amounts using `formatCurrency` in `entry.currency ?? 'GBP'` (showing `priceMinor + (taxMinor ?? 0)` in the headline and appending `account.credits.history.tax-detail` only when `(entry.taxMinor ?? 0) > 0`).
  - Replace hardcoded `'en-GB'` date formatting in `HistoryCard.vue` and `FuelGaugeCard.vue` with `useI18n().locale.value`.
- [x] 6.5 Update `app/pages/admin/consumer-credits.vue`:
  - Retire the local `pounds()` helper and `formatPounds` import; format each purchase, refund, and `"Refund {price}"` button via `formatCurrency` in `entry.currency ?? 'GBP'` using `priceMinor + (taxMinor ?? 0)`, showing the `({subtotal} + {tax} tax)` detail when `(entry.taxMinor ?? 0) > 0`.

## 7. Playwright E2E Tests (Mocked Endpoints Only, `CODE_STANDARDS.md` §10)

- [x] 7.1 Update `e2e/support/consumerCv.ts` (`ledgerEntry`, `CreditMocks` with optional `taxMinor`, `creditsResponse` deriving `currency` from `homeCurrencyOf(currentProfile())` when `!usAccountsOff` and recording `{ currency, priceMinor, taxMinor }` on mocked checkouts), `e2e/support/usAccounts.ts` (add `switchCreditsTaxOff(page)` matching `switchUsAccountsOff`), and existing `e2e/credits.spec.ts` & `e2e/spend-credits.spec.ts` fixtures from `pricePence` to `{ currency: 'GBP', priceMinor, taxMinor: null }`.
- [x] 7.2 Create `e2e/us-credits.spec.ts` (mocked Stripe & `/api/**` endpoints only, cookie banner **Declined**, GA/GTM/Firestore/Firebase/Algolia hosts blocked, running on Chromium & Firefox across `1280×900` and `390×844` with zero horizontal overflow):
  - US resident (`US-CA`) on `http://ami-us.localhost:3000/account/credits` with tax switch **off** (`switchCreditsTaxOff`): `$6.99` & `$12.99`, `44% less per credit`, no `+ sales tax where it applies`, `"Prices include everything: there's nothing added at checkout."`, checkout + history (`Bought 100 credits · $12.99`, no tax detail), and `/privacy-policy` omitting `privacy-consumers-us-tax`.
  - US resident (`US-CA`) with tax switch **on**: `$6.99 + sales tax where it applies` & `$12.99 + sales tax where it applies`, updated checkout terms, mocked `$0.58` sales tax (`taxMinor: 58`) producing History `"Bought 30 credits · $7.57"` + `"$6.99 + $0.58 sales tax"`, and `/privacy-policy` showing `privacy-consumers-us-tax`.
  - Cross-border combinations: US-work / UK-live (`£5`/`£10`, `40%`, no tax note even on `.com`); UK-work / US-live (`$6.99`/`$12.99`, `44%`).
  - `switchUsAccountsOff`: `/privacy-policy` hides US & tax passages, and `/account/credits` falls back to GBP.
- [x] 7.3 Run `pnpm test:e2e` and confirm all Chromium and Firefox specs pass.

## 8. Final Verification Gate, Review & Archive (`AGENTS.md` §3 Phase 3–4, §5)

- [ ] 8.1 Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage` with `>= 80%` per-file coverage across all 4 metrics, `pnpm test:e2e`, `pnpm test:rules`) and confirm exit code `0`.
- [ ] 8.2 Confirm `agy-pr-review` is installed (`command -v agy-pr-review`), run `agy-pr-review -p -b main`, verify every finding against the code, fix real critical/improvement findings as separate commits per `AGENTS.md` §4, and re-run `pnpm test:verify` + re-review until `[APPROVE AND MERGE]` with zero critical issues or improvements open.
- [ ] 8.3 Archive `us-credits` and sync specs (`pnpm dlx @fission-ai/openspec archive us-credits --yes`), re-run `pnpm test:verify`, commit per `AGENTS.md` §4, push `feat/us-credits`, and open one PR into `main` with the `AGENTS.md` §5 Verification section.
