<!-- cspell:ignore testid testids tickbox -->

## MODIFIED Requirements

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
