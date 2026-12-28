## MODIFIED Requirements

### Requirement: "How far your pay goes" dashboard card and states

`AccountDashboardMoneyCard` on `/account` MUST fetch `GET /api/account/money-and-place` independently (so a `503` shows an inline error and `"Try again"` button without breaking any other card) and render all states plus the no-home-region fallback:

- **Both places set:** subtitle `"Where you live: {homeRegion}"`, rule-based summary banner, 2×2 figures (`Take-home` `/month`, `Rent share` vs `Guide: 30%`, `House price vs pay` vs `Lenders: about 4.5×` for UK OR `Home value vs pay` with **no lender line** for US, `Pay vs prices` vs `Real rise` or prompt), and `"See the full picture"` linking to `/account/living`. All amounts MUST be formatted in `data.currency` (`formatCurrency`).
- **`"I live where I work"`:** subtitle `"Where you live and work: {workRegion}"`, using work place for all figures.
- **No home region (`!liveWhereYouWork && homeLocation === null`):** uses work place and states explicitly that living costs use the work place.
- **No place yet (`missing_place`):** prompts to add where you work and live (`/account/settings#profile`) with `"Regions only, like 'North West'. Optional."`.
- **No salary yet (`missing_salary`):** prompts to add your salary (`/account/settings#profile`).
- **`coming_soon` (only when living in the US and `usAccountsEnabled` is `false`):** renders the place subtitle and `"US take-home, rent and house prices are coming soon."`, omitting `"See the full picture"` and `"Jobs for you"`.

When `data.status === 'ready'` and (`profile.country === 'uk'` OR (`profile.country === 'usa'` and `usAccountsEnabled` is `true`)), `AccountDashboardMoneyCard` exposes `"Jobs for you"` (`/jobs/<slug>/<country>/<work-place-slug>`) when a job title or matched role is saved.

#### Scenario: Dashboard card shows all four states and isolates errors

- **WHEN** `GET /api/account/money-and-place` returns both places set, `"I live where I work"`, `missing_place`, `missing_salary`, or HTTP `503`
- **THEN** `AccountDashboardMoneyCard` displays the corresponding subtitle/prompt/retry state while all other dashboard cards remain unaffected

#### Scenario: US-living user sees coming soon on MoneyCard while UK-living cross-border user keeps 9a

- **WHEN** `usAccountsEnabled` is `false` and Jordan (lives in California) opens `/account`
- **THEN** `AccountDashboardMoneyCard` shows `"Where you live and work: California"` and `"US take-home, rent and house prices are coming soon."`
- **AND WHEN** Sam (lives in North West, works in California, `£74,800`) opens `/account`
- **THEN** `AccountDashboardMoneyCard` renders UK take-home, North West rent share, house price ratio, and CPIH pay vs prices using `£74,800`, without `"Jobs for you"`

#### Scenario: US-living user sees US living-costs figures on MoneyCard when usAccountsEnabled is true

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and Maya (California, `$142,000`, `single`, `5%` 401(k), `Software developer`) opens `/account`
- **THEN** `AccountDashboardMoneyCard` displays `"Where you live and work: California"`, `$7,731` monthly take-home, `28%` rent share (`Guide: 30%`), `5.6×` home value vs pay with **no lender multiple**, `+2.2%` pay vs prices, `"See the full picture"` linking to `/account/living`, and `"Jobs for you"` linking to `/jobs/software-developer/usa/california`.
