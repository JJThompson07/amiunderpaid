<!-- cspell:ignore amiunderpaid refundability testid tickbox unrefunded -->

## MODIFIED Requirements

### Requirement: Credit balance, append-only ledger, and pure gauge/bundle calculations

The system SHALL store `creditsBalance` (non-negative integer, defaulting to `0` when absent on pre-5a documents), `creditsGaugeFull` (non-negative integer), and `creditsLastTopUpAt` (ISO-8601 timestamp or `null`) on `consumer_accounts/{uid}` alongside an append-only ledger subcollection `consumer_accounts/{uid}/credit_ledger/{entryId}`. Every change to `creditsBalance` MUST occur inside the same Firestore transaction as creating its corresponding `credit_ledger` entry so balance and ledger cannot drift. Ledger entries MUST record signed integer `amount`, `balanceAfter`, `kind` (`'welcome' | 'purchase' | 'goodwill' | 'refund' | 'spend'`, accepting future grant kinds such as `'referral'` without modifying stored entries), `createdAt`, `actorType` (`'system' | 'stripe' | 'admin' | 'user'`), `actorUid`, `reason`, (for purchases/refunds) bundle metadata, `currency` (`'GBP' | 'USD' | null`), `priceMinor` (pre-tax minor units or `null`), `taxMinor` (sales tax in minor units when charged or `null`), `stripeCheckoutSessionId`, `stripePaymentIntentId`, `stripeRefundId`, `refundableUntil`, `remainingCredits`, and `refundedAt`, and (for spends) `toolId`, `depth` (`AiDepth | null`, `null` for flat-priced tools), `targetId`, `targetName`, and `allocations`. Existing ledger parsers (`parseLedgerEntry`) MUST also read any legacy local/test entry carrying `pricePence` as `{ currency: 'GBP', priceMinor: pricePence, taxMinor: null }` without migrating stored documents.

Pure deterministic helpers in `shared/utils/credits.ts` MUST define:

- The two credit bundles inside one `CREDIT_BUNDLES` list carrying both currencies without twin tables (`bundle_30`: `30` credits for `GBP` `500` pence / `'ami_credits_30'` and `USD` `699` cents / `'ami_credits_30_usd'`; `bundle_100`: `100` credits for `GBP` `1000` pence / `'ami_credits_100'` and `USD` `1299` cents / `'ami_credits_100_usd'`), computing the larger bundle's percentage saving dynamically for the chosen currency (`bundleSavingPercent(smaller, larger, currency = 'GBP')`: `40` for `GBP`, `44` for `USD`) and deriving cheapest and dearest per-credit unit prices (`creditUnitPrices(currency)`).
- Every AI and credit-charged action in one `TOOL_CREDIT_COSTS` list (`CreditTool`: `{ id, usesAi, label, costs, comingSoon }`): free AI action (`CV score read`: `0`, `usesAi: true`, live), flat `1`-credit tools (`Define Your Path` unlock: `1`, `usesAi: false`, live; `Define Your Path: path plan` dive: `1`, `usesAi: true`, `Coming soon`) alongside depth-priced AI tools across `base`, `deeper`, and `deepest` (`AI re-read of an updated CV`: `1/2/3`, live; `Climb the Ladder: job title`: `1/2/3`; `Climb the Ladder: job advert`: `3/4/5`; `Climb the Ladder: interview prep`: `3/4/5`; `Make Your Case`: `10/12/15`), exposed via `creditCostFor(toolId, depth?, overrides?)` (resolving optional live overrides from the settings doc, returning the flat price regardless of depth, and requiring a valid depth for depth-priced tools) and `regenerationCostFor(toolId, paidDepth, requestedDepth, overrides?)` (same or weaker depth = `0`; stronger depth = positive difference).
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

- **WHEN** `creditCostFor` evaluates `'define_your_path'` and `'define_your_path_dive'` (with `null`, `undefined`, or any depth) alongside `'cv_reread'` at `'deeper'`, `'make_your_case'` at `'deepest'`, and `'cv_score'`
- **THEN** `'define_your_path'` and `'define_your_path_dive'` return `1`, `'cv_score'` returns `0`, `'cv_reread'` returns `2`, `'make_your_case'` returns `15`, and calling `creditCostFor('cv_reread')` without a valid depth throws

#### Scenario: Flat spend ledger entries parse with `depth: null` and render without a depth suffix

- **WHEN** a `'spend'` ledger entry records `toolId: 'define_your_path'`, `depth: null`, and `targetName: 'Programmers and software development professionals'`
- **THEN** `parseLedgerEntry` preserves `depth: null` and `toCreditHistoryEntry` exposes it cleanly for History display

### Requirement: Consumer `/account/credits` page and signed-in header pill

When `consumerAccountsEnabled` is `true`, signed-in UK and (when `usAccountsEnabled` is `true`) US consumers SHALL see their live credits balance in a header pill (linking to `/account/credits`, highlighted amber when `<= 10` after spend/top-up or low balance) and SHALL be able to open `/account/credits` (`['consumer-enabled', 'consumer']` middleware, `AccountPageShell`), stacking vertically on mobile viewports. `GET /api/account/credits` MUST include `currency` (`homeCurrencyOf(profile)`, `'GBP'` when `usAccountsActive` is `false`) and `toolCosts` (current priced tool costs resolved from `consumer_tool_settings/credit_prices`, defaulting to `TOOL_CREDIT_COSTS`).

- `/account/credits` MUST display: back link to `/account`, title and subtitle, conditional Stripe return banners (`"Payment received. Adding your credits…"` while polling `GET /api/account/credits` until the webhook writes the purchase, then either redirecting back to a validated `/account/…` `returnTo` path with `toppedUp=<credits>` or showing `"{count} credits added. We've emailed your receipt."`; or cancelled/timeout state), the half-circle fuel gauge card (with `"Running low"` + `"Top up"` at `<= 10` once spent or topped up), `"Buy credits"` bundles rendered via `formatCurrency` in `currency` (`30` for `£5` / `$6.99`, `100` for `£10` / `$12.99` with `"Best value"` and computed `"40% less per credit"` / `"44% less per credit"`, consent tickbox gating Buy buttons, and Stripe/refund text; showing `"{price} + sales tax where it applies"` and checkout-tax terms ONLY when `currency === 'USD'` and `consumerCreditsTaxActive` is `true`, otherwise keeping `"Prices include everything: there's nothing added at checkout."`), `"What credits are for"` with `Base`/`Deeper`/`Deepest` tabs switching every depth-priced tool using live `toolCosts` while showing flat tools (`Define Your Path` live, `Define Your Path: path plan` `Coming soon`) across all tabs, excluding free (`costs === 0`) tools such as `cv_score`, and showing `"Coming soon"` tags on unbuilt tools (sharing `[JOSH_WORDING: ...]` depth names/descriptions with CV reading), and `"History"` newest first formatted via `formatCurrency` in each entry's paid currency (`entry.currency ?? 'GBP'`, showing `priceMinor + (taxMinor ?? 0)` and appending `"{subtotal} + {tax} sales tax"` ONLY when `(entry.taxMinor ?? 0) > 0`; showing `"Refundable until <date> if unused"` while refundable, and `'spend'` lines such as `"CV read · Deeper"` or `"Define Your Path"` for `depth === null` with target name and `−N`). Dates in `FuelGaugeCard.vue` and `HistoryCard.vue` MUST use the active i18n locale (`locale.value`).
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
- **THEN** every depth-priced tool updates to that depth's cost (`Read an updated CV with AI`: `1/2/3`, `Climb the Ladder: a job title`: `1/2/3`, `Climb the Ladder: a job advert`: `3/4/5`, `Climb the Ladder: interview prep`: `3/4/5`, `Make Your Case`: `10/12/15`), while `Define Your Path` (`1 credit`, live) and `Define Your Path: path plan` (`1 credit`, `"Coming soon"`) stay at `1 credit`, with `"Coming soon"` displayed on the five unbuilt tools

#### Scenario: Updated server credit price shows on What credits are for

- **WHEN** `GET /api/account/credits` returns `toolCosts` with `cv_reread.deeper` set to `4`
- **THEN** `/account/credits` displays `4 credits` for `Read an updated CV with AI` under the `Deeper` tab

#### Scenario: Signed-out visitor or disabled switch cannot access `/account/credits`

- **WHEN** a signed-out visitor opens `/account/credits` with `consumerAccountsEnabled` `true`
- **THEN** they are redirected to `/account/login?redirect=/account/credits`
- **AND WHEN** `consumerAccountsEnabled` is `false`
- **THEN** `/account/credits` and `/api/account/credits*` respond with HTTP `404` and the header pill does not render

#### Scenario: Credits history displays CV read spends with depth, CV name, and negative amount

- **WHEN** a consumer has a `'spend'` ledger entry for `cv_reread` at depth `deeper` on `"Sam Taylor CV, June 2026"` costing `2` credits
- **THEN** the History list on `/account/credits` renders `"CV read · Deeper"`, the date and `"Sam Taylor CV, June 2026"`, and `"−2"`
- **AND WHEN** a consumer has a flat `'spend'` ledger entry for `define_your_path` (`depth: null`) on `"Programmers and software development professionals"` costing `1` credit
- **THEN** History renders `"Define Your Path"`, the date and group name without a stray depth suffix, and `"−1"`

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
