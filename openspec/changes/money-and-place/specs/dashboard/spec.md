<!-- cspell:ignore mockups testid testids unscored amiunderpaid -->

# dashboard Specification Delta

## MODIFIED Requirements

### Requirement: 4a dashboard layout, feature switch, and UK-only gating on `/account`

When `consumerAccountsEnabled` is `true` and the signed-in UK consumer (`country: 'uk'`) has a verified or unverified account with a saved `displayName` and a complete profile (`salary`, `jobTitle`, `socCode`, `matchedRole`, `location`), `/account` MUST render the dashboard inside `AccountPageShell` in strict top-to-bottom order (stacking in the same order below `900px`):

1. **Greeting and `"Here's how we see you"` banner** (`"Hi, {name}"`, Account settings, Sign out): when a career profile (`latestVersion`) exists, shows the `"Here's how we see you"` badge, the matched job group and experience band (band only when no role has a matched job group), and three headline metrics (`CV score`, `Effective years` to 1 decimal place, and `Skills` count). Before a career profile exists, shows a prompt with `"Upload a CV"` (`/account/cv`) and `"Fill it in myself"` (`/account/profile?mode=manual`). While versions are loading, shows a loading indicator rather than flashing the no-career-profile prompt.
2. **Salary update nudge strip (conditional):** directly beneath the banner, shown ONLY when `evaluateSalaryNudge` returns `due: true` (12+ calendar months since the last salary entry or a different current role in `latestVersion`), allowing the user to type and save a new salary, press `"It hasn't changed"`, or dismiss (`×`). The strip MUST NOT be decided until salary history has loaded and the career profile versions have finished loading or failed, so it never appears, disappears or changes reason as the requests complete; when the versions fail, only the 12-month reason can apply, and when salary history fails, no strip is shown.
3. **CV score and Your pay** side by side (`min-[900px]:grid-cols-2`).
4. **How far your pay goes** card (`AccountDashboardMoneyCard`), directly after `"Your pay"`, linking to `/account/living`.
5. **Quick questions** on its own full-width row, omitted completely when no open quick questions exist or when the latest version is unscored.
6. **Your profile and Your CVs** side by side (`min-[900px]:grid-cols-5`, 3/5 and 2/5).
7. **Your next move** (`min-[900px]:grid-cols-3`).
8. **Your progress card:** a compact card after `"Your next move"` showing `"View your progress"` linking to `/account/progress` and miniature ECharts line charts (`CV score` and `Salary`) side by side (`min-[900px]:grid-cols-2`, stacked below `900px`). Each miniature chart displays its title (`"CV score"` or `"Salary"`), change since the first plotted point beside it, and point labels with their figure and version or `en-GB` date underneath — without y-axis scales, rules-change markers, or notes. Any chart with fewer than `2` points is omitted; if neither has `2` points, a single line explains that progress builds as they update.
9. **Your reports card:** a compact card after `"Your progress"` loading `GET /api/account/reports` independently, showing the newest report (tool badge, title/score, date, Shared/Private pill, direct link to `/account/reports/[id]`) or an empty prompt, and `"All reports"` linking to `/account/reports`.

When `consumerAccountsEnabled` is `true`, opening `/account` with a verified email MUST also ensure the consumer's `10` one-time welcome credits have been checked/granted (including for pre-5a accounts) so the site header's credits pill reflects the current balance. When `consumerAccountsEnabled` is `false`, `/account`, `/account/living`, `/account/progress`, `/account/credits`, `/account/reports*`, `/r/*`, `GET /api/account/pay`, `GET /api/account/money-and-place`, `GET/POST /api/account/salary-history`, `POST /api/account/salary-nudge/dismiss`, `/api/account/credits*`, `/api/account/reports*`, and `/api/reports/public/*` MUST respond with HTTP 404. The `/account` dashboard body (`AccountPageShell`) MUST NOT render any buy-credits section, Phase 6–8 tool cards (`Define Your Path`, `Climb the Ladder`, `Make Your Case`), full career timeline, or full history list. All visible strings MUST come from i18n (`en-GB` and `en-US`), with unapproved copy marked `[JOSH_WORDING: ...]`.

#### Scenario: Signed-in consumer with a career profile sees the full 4a dashboard

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK consumer with a complete profile and a scored career profile opens `/account`
- **THEN** `/account` renders the `"Here's how we see you"` banner (with job group, band, CV score, effective years, and skills count), the conditional salary nudge strip if due, CV score and Your pay side by side, `"How far your pay goes"`, Quick questions (if open), compact Your profile and Your CVs side by side, Your next move (`Improve your CV score`, `Check your pay in full`, and `Jobs that match you`), `"Your progress"`, and `"Your reports"`, with the credits pill in the site header and zero buy-credits UI, tool cards, career timeline, or full history list inside `AccountPageShell`

#### Scenario: Pre-5a verified consumer receives welcome credits on dashboard visit

- **WHEN** a verified consumer whose account existed before 5a opens `/account`
- **THEN** the `10` welcome credits are granted once via `GET /api/account/credits` and the site header pill displays `10` credits linking to `/account/credits`

#### Scenario: Signed-in consumer without a career profile sees upload and manual entry prompts

- **WHEN** a signed-in UK consumer with a complete profile and zero saved career profile versions opens `/account`
- **THEN** both the banner and the CV score card prompt them with `"Upload a CV"` (`/account/cv`) and `"Fill it in myself"` (`/account/profile?mode=manual`), the Quick questions row is hidden, `"Your profile"` omits the career-profile strip, `"Your next move"` offers `"Get your free CV score"` alongside `"Check your pay in full"` and `"Jobs that match you"`, `"Your progress"` renders after `"Your next move"`, and `"Your reports"` renders after `"Your progress"`

#### Scenario: The nudge waits for both salary history and the career profile

- **WHEN** salary history loads before the career profile versions on `/account`, and the latest salary entry is 2 months old with a different career profile current role
- **THEN** no nudge strip renders until the versions have loaded, and it then renders once with the new-role wording
- **AND WHEN** the versions request fails instead
- **THEN** the strip shows only if the latest salary entry is 12 or more months old, with the yearly wording

#### Scenario: Signed-in consumer with a career profile and due nudge sees the 4b dashboard additions

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK consumer with a complete profile, 3 scored career profile versions, 3 salary entries, and a due salary nudge opens `/account`
- **THEN** `/account` renders the Banner, the slim `"Is £... still your salary?"` nudge strip directly under it, Score | Pay, `"How far your pay goes"`, Quick questions (if open), Profile | CVs, Your next move, `"Your progress"` with both miniature charts and `"View your progress"` linking to `/account/progress`, and `"Your reports"` linking to `/account/reports`, with zero buy-credits UI, tool cards, career timeline, or history list inside `AccountPageShell`

#### Scenario: Your progress card omits charts with under two points

- **WHEN** a signed-in UK consumer has fewer than 2 scored career profile versions and fewer than 2 salary entries
- **THEN** the `"Your progress"` card renders no miniature charts, displays `"Your progress builds as you save your career profile and update your salary."`, and keeps `"View your progress"` linking to `/account/progress`
- **AND WHEN** exactly one chart has 2+ points and the other has fewer than 2 points
- **THEN** only the chart with 2+ points renders inside `"Your progress"`

#### Scenario: Mobile viewport stacks every dashboard row in exact 4a order

- **WHEN** a signed-in consumer views `/account` at `390px` wide
- **THEN** every section stacks vertically in exact order: Banner → Salary nudge (when due) → CV score → Your pay → How far your pay goes → Quick questions (when present) → Your profile → Your CVs → Your next move → Your progress → Your reports

#### Scenario: Dashboard shows Your reports card after Your progress with newest report link

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK consumer with a complete profile and a CV score report opens `/account`
- **THEN** `/account` renders `"Your reports"` after `"Your progress"` showing the newest report (tool, score/title, date, Shared/Private pill, direct link to `/account/reports/cv_score`) and `"All reports"` linking to `/account/reports`, while loading independently so a reports failure does not break other cards

#### Scenario: Switch off returns 404 for /account/living and GET /api/account/money-and-place

- **WHEN** `consumerAccountsEnabled` is `false`
- **THEN** `/account/living` and `GET /api/account/money-and-place` return HTTP 404

## ADDED Requirements

### Requirement: "How far your pay goes" dashboard card and states

`AccountDashboardMoneyCard` on `/account` MUST fetch `GET /api/account/money-and-place` independently (so a `503` shows an inline error and `"Try again"` button without breaking any other card) and render all four states plus the no-home-region fallback:

- **Both places set:** subtitle `"Where you live: {homeRegion}"`, rule-based summary banner, 2×2 figures (`Take-home` `/month`, `Rent share` vs `Guide: 30%`, `House price vs pay` vs `Lenders: about 4.5×`, `Pay vs prices` vs `Real rise` or prompt), and `"See the full picture"` linking to `/account/living`.
- **`"I live where I work"`:** subtitle `"Where you live and work: {workRegion}"`, using work region for all figures.
- **No home region (`!liveWhereYouWork && homeLocation === null`):** uses work region and states explicitly that living costs use the work region.
- **No place yet (`missing_place`):** prompts to add where you work and live (`/account/settings#profile`) with `"Regions only, like 'North West'. Optional."`.
- **No salary yet (`missing_salary`):** prompts to add your salary (`/account/settings#profile`).

#### Scenario: Dashboard card shows all four states and isolates errors

- **WHEN** `GET /api/account/money-and-place` returns both places set, `"I live where I work"`, `missing_place`, `missing_salary`, or HTTP `503`
- **THEN** `AccountDashboardMoneyCard` displays the corresponding subtitle/prompt/retry state while all other dashboard cards remain unaffected
