<!-- cspell:ignore mockups testid testids unscored amiunderpaid usdPerGbp -->

# dashboard-history Specification (Delta)

## MODIFIED Requirements

### Requirement: Dated salary history persistence, per-entry currency, and home-currency conversion

Each entry in `consumer_accounts/{uid}/salary_history` SHALL store `currency` (`'GBP' | 'USD'`, defaulting to `'GBP'` on read for legacy entries without a stored `currency` field — zero migration required) alongside `amount` (whole units in `currency` as saved), `date`, `source`, and `roleTitle`, plus optional save-day FX metadata (`fxUsdPerGbp`, `fxRateDate`, `homeAmount`, `homeCurrency`) when saved in a currency differing from `homeCurrency`.

On `GET /api/account/salary-history`, each entry MUST be projected into the account's current `homeCurrency`: entries already saved in `homeCurrency` keep `converted: false`; entries saved in the other currency are converted at the European Central Bank ECB-derived rate on the day the entry was saved (using stored FX metadata or `getExchangeRateForDate(entry.date.slice(0, 10))`, respecting a user-confirmed `homeAmount` when `homeCurrency` matches), returning `homeAmount`, `converted: true`, and `rateUsed: { usdPerGbp, date }`. Recording a changed salary via `POST /api/account/salary-history` when `payCurrency !== homeCurrency` MUST require user confirmation of the converted home-currency gross (`confirmHomeSalary`), while `action: 'unchanged'` confirms the existing `paidSalary` and `salary`.

#### Scenario: Legacy GBP entries read unchanged and USD entries convert at save-day rate

- **WHEN** a UK-living user (`homeCurrency: 'GBP'`) has legacy GBP entries (`£58,000` in Jan 2025, `£62,000` in Jan 2026 without a stored `currency` field) and newer USD entries (`$92,000` on 14 Jun 2026 at `$1 = £0.7815`, `$95,000` on 26 Dec 2026 at `$1 = £0.7874`)
- **THEN** `GET /api/account/salary-history` reads the legacy entries as `'GBP'` (`converted: false`), converts the USD entries to GBP using each entry's own save-day ECB rate (`converted: true`), and returns all entries in newest-first order

### Requirement: `/account/progress` page layout, currency-aware charts, and converted point markers

`/account/progress` MUST drop hardcoded `country: 'uk'` page metadata while keeping `middleware: ['consumer-enabled', 'consumer']` and `AccountPageShell`. The **Salary** chart (on `/account/progress` and in `AccountDashboardProgressCard`) and its growth figures MUST plot and calculate in `homeCurrency` formatted by currency (`formatCurrency`, `compactCurrency`), MUST render converted points with distinct hollow/outlined circle markers (`*` suffix on label), and MUST display a legend and subtitle stating the home currency and listing each converted entry's original amount, currency, date, and European Central Bank rate (`$1 = £...` or `£1 = $...`). The History list and `SalaryNudge` MUST format each item in its saved/pay currency.

#### Scenario: Salary chart shows home currency with converted points marked and ECB rates listed

- **WHEN** Sam (lives in UK, two `£` entries followed by two `$` entries) opens `/account/progress`
- **THEN** the Salary chart plots all four entries in `£`, marks the two converted `$` points with hollow circles and `*`, shows `"Up 29% since Jan 2025, measured in pounds."` (computed in GBP), and lists the original `$` amounts, dates, and European Central Bank rates in the legend

#### Scenario: US-living user sees Salary chart in dollars without GBP assumptions

- **WHEN** Jordan (lives in California, paid in `$`) opens `/account/progress` with 2+ USD salary entries
- **THEN** the Salary chart plots and formats values in `$` (`$130k`, `$142k`) and shows growth in dollars
