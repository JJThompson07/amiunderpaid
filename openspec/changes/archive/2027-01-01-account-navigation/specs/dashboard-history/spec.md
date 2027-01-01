<!-- cspell:ignore testid testids -->

## MODIFIED Requirements

### Requirement: `/account/progress` page layout, gating, and independent chart states

A new page `app/pages/account/progress.vue` (`/account/progress`) MUST enforce `['consumer-enabled', 'consumer']` middleware gating (with no `country` page meta, so its locale follows the host) inside `AccountPageShell`. It MUST render in exact top-to-bottom order (stacking in the same order below `900px`):

1. Breadcrumbs (`Account › Your future › Progress` via `AccountPageShell`), heading (`"Your progress"`), and intro text.
2. Two-column charts grid (`min-[900px]:grid-cols-2`): **CV score** chart card | **Salary** chart card.
3. Two-column details grid (`min-[900px]:grid-cols-2`): **Your career** timeline card | **History** card.

Both charts MUST use `echarts/core` (no hand-drawn SVG and no new chart package), initialised client-only, filling each card's full width with explicit height and normal small text labels (not scaled up), responsive to resize, and disposed on unmount.

- **CV score chart:** plots each scored career profile version ascending by version number (`Version 1`, `Version 2`, ...), showing the delta since the first plotted score (`"+12 since Version 1"`), point labels, and a vertical dashed rules-change marker + comparability note (`"Scores before and after a rules change aren't strictly comparable."`) whenever `rulesVersion` changes between adjacent plotted versions. Shows an empty prompt when 0 scored versions exist, or a one-point note when only 1 scored version exists.
- **Salary chart:** plots each salary history entry ascending by date (`en-GB` month/year labels, disambiguated when multiple entries fall in the same month), showing the delta since the first entry (`"+£4,000 since Mar 2025"`), point labels, and a note naming any `'unchanged'` confirmation (`"Mar 2026: \"It hasn't changed\"."`). Shows an empty/one-point note when fewer than 2 entries exist.
- **Failure isolation:** a failed load of `/api/account/cv/versions` shows an inline error and `"Try again"` on the CV score chart (and Your career) without breaking the Salary chart; a failed load of `/api/account/salary-history` shows an inline error and `"Try again"` on the Salary chart without breaking the CV score chart or Your career.

**US accounts (10a):** `/account/progress` MUST drop hardcoded `country: 'uk'` page metadata while keeping `middleware: ['consumer-enabled', 'consumer']` and `AccountPageShell`. The **Salary** chart (on `/account/progress` and in `AccountDashboardProgressCard`) and its growth figures MUST plot and calculate in `homeCurrency` formatted by currency (`formatCurrency`, `compactCurrency`), MUST render converted points with distinct hollow/outlined circle markers (`*` suffix on label), and MUST display a legend and subtitle stating the home currency and listing each converted entry's original amount, currency, date, and European Central Bank rate (`$1 = £...` or `£1 = $...`). The History list and `SalaryNudge` MUST format each item in its saved/pay currency.

#### Scenario: Charts render multiple points with rules marker and unchanged note

- **WHEN** a signed-in UK consumer opens `/account/progress` with 3 scored career profile versions spanning a `rulesVersion` bump and 3 salary entries including an `'unchanged'` confirmation
- **THEN** both ECharts canvases render full-width inside their cards, the CV score chart displays the delta from Version 1, point labels, and the rules-change marker + comparability note, and the Salary chart displays the delta from the first entry, `en-GB` dates, and the `"It hasn't changed"` note

#### Scenario: Single-point charts show a note instead of a chart and card errors stay isolated

- **WHEN** a consumer has 1 scored version and 1 salary entry (or when `GET /api/account/salary-history` fails with HTTP `503`)
- **THEN** single-point cards display their short builds-as-you-update note without an empty canvas, and a `503` on salary history shows `"Try again"` only inside the Salary card while CV score and Your career continue rendering

#### Scenario: Signed-out and switch-off gating on `/account/progress`

- **WHEN** a signed-out visitor navigates to `/account/progress`
- **THEN** they are redirected to `/account/login?redirect=/account/progress`
- **AND WHEN** `consumerAccountsEnabled` is `false`
- **THEN** `/account/progress` responds with HTTP `404`

#### Scenario: Salary chart shows home currency with converted points marked and ECB rates listed

- **WHEN** Sam (lives in UK, two `£` entries followed by two `$` entries) opens `/account/progress`
- **THEN** the Salary chart plots all four entries in `£`, marks the two converted `$` points with hollow circles and `*`, shows `"Up 29% since Jan 2025, measured in pounds."` (computed in GBP), and lists the original `$` amounts, dates, and European Central Bank rates in the legend

#### Scenario: US-living user sees Salary chart in dollars without GBP assumptions

- **WHEN** Jordan (lives in California, paid in `$`) opens `/account/progress` with 2+ USD salary entries
- **THEN** the Salary chart plots and formats values in `$` (`$130k`, `$142k`) and shows growth in dollars
