<!-- cspell:ignore mockups testid testids unscored amiunderpaid AmIChartBenchmarkBar payBarLayout -->

# dashboard Specification (Delta)

## MODIFIED Requirements

### Requirement: Dashboard layout, feature switch, and US/UK support on `/account`

`/account` MUST drop hardcoded `country: 'uk'` page metadata so `domain-routing.global.ts` sets `en-US` on `www.amiunderpaid.com` and `en-GB` on `www.amiunderpaid.co.uk` while keeping `middleware: ['consumer-enabled', 'consumer']` and `AccountPageShell`. For complete US and UK profiles, `/account` renders the same dashboard card order, displays dual matched roles (`socCode` and `homeSocCode`) and paid + home-currency gross in `"Your profile"` when countries differ, and builds `"Check your pay"` with `profile.country`.

#### Scenario: US consumer views dashboard on amiunderpaid.com

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and a complete US consumer (`country: 'usa'`, California, `$142,000`) opens `/account` on `amiunderpaid.com`
- **THEN** `/account` renders in `en-US`, displays `$142,000`, `"US SOC 15-1252"`, `"Your pay"` in `$`, and `"How far your pay goes"` coming-soon notice

### Requirement: Official-figures Your pay card, US BLS support, dual comparisons, and reusable `AmIChartBenchmarkBar`

`GET /api/account/pay` (`requireConsumerAccountsEnabled()`, per-IP rate limit `payRead`, `requireConsumer`, `Cache-Control: private, no-store`, zero Reed/Jooble calls) MUST support both UK (`country: 'UK'`) and US (`country: 'USA'`, via `calculateUSABenchmarkScore` with `includeLive: false` against BLS state figures in `regional_salary_benchmarks`, falling back to national BLS figures when a state lacks a figure):

- When `payCurrency !== workCurrency`, the server converts `paidSalary` to `workCurrency` at today's European Central Bank rate (`getLatestExchangeRate`), naming the European Central Bank rate and date on the card.
- When work and home are in different countries, `GET /api/account/pay` returns BOTH `work` (in `workCurrency` against work place typical pay) and `home` (in `homeCurrency` against `homeSocCode` in home place; or `homeNeedsJobGroup: true` if unmatched) plus a deterministic `crossCountrySummary` sentence summing up the two.
- Both bars MUST render through one reusable component `app/components/AmI/Chart/BenchmarkBar.vue` (`<AmIChartBenchmarkBar>`, props-driven, `<script setup lang="ts">`, explicit `defineProps`, Tailwind utilities only, i18n, `role="meter"`, with unit tests in `app/components/AmI/Chart/tests/BenchmarkBar.spec.ts`) backed by pure `payBarLayout` in `shared/utils/consumerPay.ts`. The end marks (`10th` and `90th` percentiles, falling back to `25th`/`75th` only if 10th/90th are unavailable) sit inside the bar (`12%` and `88%`, typical at `50%`); pay below the lower mark sits past `12%` (clamped at `3%`) with `"Below the 10th percentile: {amount}"`, and pay above the upper mark sits past `88%` (clamped at `97%`) with `"Above the 90th percentile: {amount}"`.

#### Scenario: US consumer sees BLS state figures in dollars on Your pay

- **WHEN** a consumer working and living in California (`US-CA`, `socCode: '15-1252'`, `$142,000`) loads `/account`
- **THEN** `GET /api/account/pay` calls `computeBenchmark` (`country: 'USA'`, `includeLive: false`) and `"Your pay"` renders `$142,000`, BLS OEWS attribution for California, and `<AmIChartBenchmarkBar>` in `$`

#### Scenario: Cross-country consumer sees work bar, home bar beyond 90th percentile, and summary line

- **WHEN** Sam (working in California `US-CA`, `15-1252`, paid `$95,000`; living in North West `E12000002`, `2134`, confirmed gross `£74,800`) loads `/account`
- **THEN** `"Your pay"` shows `£74,800`, the California work bar in `$`, `"Same job where you live"` with the North West bar in `£` where `£74,800` sits past the `88%` `90th` mark (`£68,000`) with `"Above the 90th percentile: £74,800"`, and the summary `"Well paid for the North West, but low for the same job in California."`

#### Scenario: Pay currency differing from work currency converts at today's ECB rate

- **WHEN** a consumer working in California (`USD`) is paid `£80,000` (`GBP`)
- **THEN** `GET /api/account/pay` converts `£80,000` to `USD` at today's European Central Bank rate and the card states the converted figure, European Central Bank source, rate, and date

### Requirement: "How far your pay goes" dashboard card for US-living and cross-border users

When `GET /api/account/money-and-place` returns `{ status: 'coming_soon', place }` (because the user lives in the US), `AccountDashboardMoneyCard` MUST render subtitle `"Where you live: {place.living.name}"`, `"US take-home, rent and house prices are coming soon."`, and omit `"See the full picture"` and `"Jobs for you"`. When the user lives in the UK and works in the US, `AccountDashboardMoneyCard` MUST continue displaying UK 9a figures using their confirmed home-currency gross (`£`) and UK living region, omitting `"Jobs for you"` until 10d.

#### Scenario: US-living user sees coming soon on MoneyCard while UK-living cross-border user keeps 9a

- **WHEN** Jordan (lives in California) opens `/account`
- **THEN** `AccountDashboardMoneyCard` shows `"Where you live: California"` and `"US take-home, rent and house prices are coming soon."`
- **AND WHEN** Sam (lives in North West, works in California, `£74,800`) opens `/account`
- **THEN** `AccountDashboardMoneyCard` renders UK take-home, North West rent share, house price ratio, and CPIH pay vs prices using `£74,800`, without `"Jobs for you"`
