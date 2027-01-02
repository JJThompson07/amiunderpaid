# dashboard Specification

## Purpose

Defines the consumer dashboard on `/account` (`app/pages/account/index.vue`), first UK-only (Phase 4a) and for UK and US accounts since Phase 10a, the server-computed official-figures pay summary endpoint (`GET /api/account/pay`), quick-questions extraction and deep-linking to `/account/score`, and the coming-soon matched-jobs placeholder.

## Requirements

### Requirement: 4a dashboard layout, feature switch, and UK-only gating on `/account`

When `consumerAccountsEnabled` is `true` and the signed-in consumer (`country: 'uk'`, or `'usa'` when `usAccountsEnabled` is `true`) has a verified or unverified account with a saved `displayName` and a complete profile (`salary`, `jobTitle`, `socCode`, `matchedRole`, `location`), `/account` MUST render the dashboard inside `AccountPageShell` in strict top-to-bottom order (stacking in the same order below `900px`):

1. **Greeting and `"Here's how we see you"` banner** (`"Hi, {name}"`, Account settings, Sign out): when a career profile (`latestVersion`) exists, shows the `"Here's how we see you"` badge, the matched job group and experience band (band only when no role has a matched job group), and two headline metrics (`Effective years` to 1 decimal place, and `Skills` count — CV score is shown only in the CV score card, not in the banner). Before a career profile exists, shows a prompt with `"Upload a CV"` (`/account/cv`) (plus `"Score a saved CV"` when a saved CV exists) and `"Fill it in myself"` (`/account/profile?mode=manual`). While versions are loading, shows a loading indicator rather than flashing the no-career-profile prompt.
2. **Salary update nudge strip (conditional):** directly beneath the banner, shown ONLY when `evaluateSalaryNudge` returns `due: true` (12+ calendar months since the last salary entry or a different current role in `latestVersion`), allowing the user to type and save a new salary, press `"It hasn't changed"`, or dismiss (`×`). The strip MUST NOT be decided until salary history has loaded and the career profile versions have finished loading or failed, so it never appears, disappears or changes reason as the requests complete; when the versions fail, only the 12-month reason can apply, and when salary history fails, no strip is shown.
3. **CV score and Your pay** side by side (`min-[900px]:grid-cols-2`). Once the latest career profile version has been scored at least once, the CV score card also shows the free scored saves left this month (`CV_SCORE_MONTHLY_CAP` less those used), or, when none are left, the date they come back (shown as that day in UTC); it leaves this out when its `cap_reached` notice already gives the date. This moved here from `"Your next move"`'s former CV score action, so the dashboard still says it once.
4. **How far your pay goes** card (`AccountDashboardMoneyCard`), directly after `"Your pay"`, linking to `/account/living`.
5. **Quick questions** on its own full-width row, omitted completely when no open quick questions exist or when the latest version is unscored.
6. **Your profile and Your CVs** side by side (`min-[900px]:grid-cols-5`, 3/5 and 2/5). When a career profile exists, the `Your profile` career strip (`career-profile-band`) displays `"Career profile · Version {version}"` and `"Open career profile"` linking to `/account/profile`, without repeating the experience band.
7. **Your next move** (`min-[900px]:grid-cols-3` when `"Define Your Path"` is shown, `min-[900px]:grid-cols-2` otherwise): displays `"Check your pay in full"`, `"Define Your Path"` (when applicable), and `"Jobs that match you"` (`Coming soon`), with no duplicate CV score action (`cvAction`).
8. **Other roles for you** (`AccountDashboardOtherRolesCard`), directly after `"Your next move"` when `profile.socCode` is present (and `profile.country === 'uk' || usAccountsOn`).
9. **Your progress card:** a compact card after `"Other roles for you"` showing `"View your progress"` linking to `/account/progress` and miniature ECharts line charts (`CV score` and `Salary`) side by side (`min-[900px]:grid-cols-2`, stacked below `900px`). Each miniature chart displays its title (`"CV score"` or `"Salary"`), change since the first plotted point beside it, and point labels with their figure and version or `en-GB` date underneath — without y-axis scales, rules-change markers, or notes. Any chart with fewer than `2` points is omitted; if neither has `2` points, a single line explains that progress builds as they update.
10. **Your reports card:** a compact card after `"Your progress"` loading `GET /api/account/reports` independently, showing the newest report (tool badge, title/score, date, Shared/Private pill, direct link to `/account/reports/[id]`) or an empty prompt, and `"All reports"` linking to `/account/reports`.

When `consumerAccountsEnabled` is `true`, opening `/account` with a verified email MUST also ensure the consumer's `10` one-time welcome credits have been checked/granted (including for pre-5a accounts) so the site header's credits pill and side menu reflect the current balance. When `consumerAccountsEnabled` is `false`, `/account`, `/account/paths`, `/account/living`, `/account/progress`, `/account/credits`, `/account/reports*`, `/r/*`, `GET /api/account/pay`, `GET /api/account/paths`, `GET /api/account/other-roles`, `GET /api/account/money-and-place`, `GET/POST /api/account/salary-history`, `POST /api/account/salary-nudge/dismiss`, `/api/account/credits*`, `/api/account/reports*`, and `/api/reports/public/*` MUST respond with HTTP 404. The `/account` dashboard body (`AccountPageShell` main content) MUST NOT render any buy-credits section, Phase 7–8 tool cards (`Climb the Ladder`, `Make Your Case`), full career timeline, or full history list. All visible strings MUST come from i18n (`en-GB` and `en-US`), with unapproved copy marked `[JOSH_WORDING: ...]`.

**US accounts (10a):** `/account` MUST drop hardcoded `country: 'uk'` page metadata so `domain-routing.global.ts` sets `en-US` on `www.amiunderpaid.com` and `en-GB` on `www.amiunderpaid.co.uk` while keeping `middleware: ['consumer-enabled', 'consumer']` and `AccountPageShell`. For complete US and UK profiles, `/account` renders the same dashboard card order, displays dual matched roles (`socCode` and `homeSocCode`) and paid + home-currency gross in `"Your profile"` when countries differ, and builds `"Check your pay"` with `profile.country`.

#### Scenario: Signed-in consumer with a career profile sees the full 4a dashboard

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK consumer with a complete profile and a scored career profile opens `/account`
- **THEN** `/account` renders the `"Here's how we see you"` banner (with job group, band, effective years, and skills count, without CV score), the conditional salary nudge strip if due, CV score and Your pay side by side, `"How far your pay goes"`, Quick questions (if open), compact Your profile (showing career profile version without repeating band) and Your CVs side by side, Your next move (`Check your pay in full`, `Define Your Path`, and `Jobs that match you`), `"Other roles for you"`, `"Your progress"`, and `"Your reports"`, with the credits pill in the site header and zero buy-credits UI, Phase 7–8 tool cards, career timeline, or full history list inside the dashboard cards

#### Scenario: Pre-5a verified consumer receives welcome credits on dashboard visit

- **WHEN** a verified consumer whose account existed before 5a opens `/account`
- **THEN** the `10` welcome credits are granted once via `GET /api/account/credits` and the site header pill displays `10` credits linking to `/account/credits`

#### Scenario: Signed-in consumer without a career profile sees upload and manual entry prompts

- **WHEN** a signed-in UK consumer with a complete profile and zero saved career profile versions opens `/account`
- **THEN** both the banner and the CV score card prompt them with `"Upload a CV"` (`/account/cv`) (plus `"Score a saved CV"` when a saved CV exists) and `"Fill it in myself"` (`/account/profile?mode=manual`), the Quick questions row is hidden, `"Your profile"` omits the career-profile strip, `"Your next move"` offers `"Check your pay in full"`, `"Define Your Path"`, and `"Jobs that match you"` (with no duplicate CV score card), `"Other roles for you"` renders after `"Your next move"`, `"Your progress"` renders after `"Other roles for you"`, and `"Your reports"` renders after `"Your progress"`

#### Scenario: The nudge waits for both salary history and the career profile

- **WHEN** salary history loads before the career profile versions on `/account`, and the latest salary entry is 2 months old with a different career profile current role
- **THEN** no nudge strip renders until the versions have loaded, and it then renders once with the new-role wording
- **AND WHEN** the versions request fails instead
- **THEN** the strip shows only if the latest salary entry is 12 or more months old, with the yearly wording

#### Scenario: Signed-in consumer with a career profile and due nudge sees the 4b dashboard additions

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK consumer with a complete profile, 3 scored career profile versions, 3 salary entries, and a due salary nudge opens `/account`
- **THEN** `/account` renders the Banner, the slim `"Is £... still your salary?"` nudge strip directly under it, Score | Pay, `"How far your pay goes"`, Quick questions (if open), Profile | CVs, Your next move, `"Other roles for you"`, `"Your progress"` with both miniature charts and `"View your progress"` linking to `/account/progress`, and `"Your reports"` linking to `/account/reports`, with zero buy-credits UI, Phase 7–8 tool cards, career timeline, or history list inside the dashboard cards

#### Scenario: Your progress card omits charts with under two points

- **WHEN** a signed-in UK consumer has fewer than 2 scored career profile versions and fewer than 2 salary entries
- **THEN** the `"Your progress"` card renders no miniature charts, displays `"Your progress builds as you save your career profile and update your salary."`, and keeps `"View your progress"` linking to `/account/progress`
- **AND WHEN** exactly one chart has 2+ points and the other has fewer than 2 points
- **THEN** only the chart with 2+ points renders inside `"Your progress"`

#### Scenario: Mobile viewport stacks every dashboard row in exact 4a order

- **WHEN** a signed-in consumer views `/account` at `390px` wide
- **THEN** every section stacks vertically in exact order: Banner → Salary nudge (when due) → CV score → Your pay → How far your pay goes → Quick questions (when present) → Your profile → Your CVs → Your next move → Other roles for you → Your progress → Your reports

#### Scenario: Dashboard shows Your reports card after Your progress with newest report link

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK consumer with a complete profile and a CV score report opens `/account`
- **THEN** `/account` renders `"Your reports"` after `"Your progress"` showing the newest report (tool, score/title, date, Shared/Private pill, direct link to `/account/reports/cv_score`) and `"All reports"` linking to `/account/reports`, while loading independently so a reports failure does not break other cards

#### Scenario: Switch off returns 404 for /account/living and GET /api/account/money-and-place

- **WHEN** `consumerAccountsEnabled` is `false`
- **THEN** `/account/living` and `GET /api/account/money-and-place` return HTTP 404

#### Scenario: Switch off returns 404 for GET /api/account/other-roles

- **WHEN** `consumerAccountsEnabled` is `false`
- **THEN** `GET /api/account/other-roles` returns HTTP 404

#### Scenario: Switch off returns 404 for /account/paths and GET /api/account/paths

- **WHEN** `consumerAccountsEnabled` is `false`
- **THEN** `/account/paths`, `GET /api/account/paths` and every other `/api/account/paths/*` endpoint (`unlock`, `chosen`, `pay`) return HTTP 404

#### Scenario: US consumer views dashboard on amiunderpaid.com

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and a complete US consumer (`country: 'usa'`, California, `$142,000`) opens `/account` on `amiunderpaid.com`
- **THEN** `/account` renders in `en-US`, displays `$142,000`, `"US SOC 15-1252"`, `"Your pay"` in `$`, `"How far your pay goes"`, `"Define Your Path"`, and `"Other roles for you"` in `$`

### Requirement: Dashboard CV score card states and background auto-scoring

The CV score card on `/account` MUST load `GET /api/account/cv/versions` independently of the profile, saved CVs, and pay summary (triggering background `autoScore` when `autoScoreDue` is true without blocking render), and MUST render every state clearly:

- **Loading:** shows an inline loader inside the card while versions are fetched.
- **Load failure:** shows an error notice and `"Try again"` retry button without affecting other cards.
- **Latest version scored in full (`scoreStatus === 'scored'`):** displays the score ring, the delta since the previous scored version (e.g. `"+6 since Version 2"`, omitted when no earlier scored version exists), the version number and scored date, `"Your best fix"` (worth the most `pointsLost`, or a no-fixes message when empty), and `"See your full score"` linking to `/account/score`.
- **Latest version unscored (`cap_reached`, `ai_unavailable`, `consent_required`):** displays a clear state notice for that status (including `"Try scoring again"` when `ai_unavailable` and a consent CTA to `/account/score` when `consent_required`), displays the last available score ring and date if an earlier version was scored (with `"Your best fix"` when an earlier full breakdown exists, or a brief note when only an older number-only `CvScoreSummary` exists), and links to `/account/score`.

#### Scenario: Scored career profile shows score ring, delta from earlier version, and best fix

- **WHEN** the latest version (Version 3) is scored `48` and Version 2 was scored `42`
- **THEN** the CV score card renders the score ring (`48`), `"+6 since Version 2"`, `"Version 3 · scored ..."`, the single highest-point fix from `topFixes`, and `"See your full score"` linking to `/account/score`

#### Scenario: Latest version unscored with only an older number-only score

- **WHEN** Version 2 is `ai_unavailable` (or `cap_reached` / `consent_required`) and Version 1 holds only a summary score `{ total: 60, rulesVersion: 1, scoredAt }`
- **THEN** the banner and CV score card show `60` from Version 1, the CV score card shows the unscored notice for Version 2 without inventing a best fix, and Quick questions remains hidden

#### Scenario: Versions load failure leaves Your profile, Your pay, and Your CVs working

- **WHEN** `GET /api/account/cv/versions` returns HTTP 503 while opening `/account`
- **THEN** the CV score card renders an inline error with `"Try again"`, while the banner greeting, `"Your pay"`, `"Your profile"`, `"Your CVs"`, and `"Your next move"` continue to display normally, and clicking `"Try again"` recovers the card

### Requirement: Official-figures Your pay card and authenticated `GET /api/account/pay` endpoint

The system SHALL provide `GET /api/account/pay` (`requireConsumerAccountsEnabled()`, per-IP rate limiting, Firebase ID-token verification via `requireConsumer`) which reads `salary`, `socCode`, `matchedRole`, `location`, and `locationGss` exclusively from `consumer_accounts/{uid}` (never from URL parameters or query strings). It is a deliberate, accepted exception to `requireSiteRequest` (`CODE_STANDARDS.md` §9.9): it is authenticated and rate-limited, serves official figures only, and a user who changes their saved job group or area to read other figures is an accepted trade-off. When salary and SOC code are present, `GET /api/account/pay` MUST call `computeBenchmark` with `country: 'UK'` and `includeLive: false` (zero live job-board / Reed calls) and return the user's `salary`, `typicalPay` (`p50`), `lowerQuarter` (`p25`), `upperQuarter` (`p75`), `difference` (`salary - typicalPay`), `jobGroupName`, `areaName`, `accountLocation`, `basis`, and `dataYear`.

- When regional occupation pay is available (`basis !== 'national'`), `Your pay` displays the regional figures, the resolved UK region name (e.g. `"Yorkshire and The Humber"`), the difference above or below typical pay, the lower-quarter to upper-quarter range bar with typical pay marked, ONS attribution (`"Official figures (ONS, {year}). Live job adverts are on the full results."`), and `"See your full pay check"` linking via `buildConsumerSalaryRoute`.
- When `account.location` is absent or has no regional figure (`basis === 'national'`, such as Northern Ireland), `GET /api/account/pay` MUST fall back to national UK occupation baselines (`microNational`), and `Your pay` MUST label the comparison clearly as a national UK figure.
- When `salary` or `socCode` is missing on the stored account, `GET /api/account/pay` returns `{ status: 'missing_salary' }` or `{ status: 'missing_job_group' }` and the card prompts the user to update `/account/settings#profile`.
- When official pay baselines are unavailable or the engine fails, `GET /api/account/pay` MUST return an opaque HTTP `503` without caching, and `Your pay` MUST display an error and `"Try again"` button without affecting the rest of the page.
- Responses MUST carry `Cache-Control: private, no-store` and client state MUST be keyed per `uid` and cleared on sign-out, account deletion, and profile updates so one user's pay figures can never leak to another.

**US accounts (10a):** `GET /api/account/pay` (`requireConsumerAccountsEnabled()`, per-IP rate limit `payRead`, `requireConsumer`, `Cache-Control: private, no-store`, zero Reed/Jooble calls) MUST support both UK (`country: 'UK'`) and US (`country: 'USA'`, via `calculateUSABenchmarkScore` with `includeLive: false` against BLS state figures in `regional_salary_benchmarks`, falling back to national BLS figures when a state lacks a figure):

- When `payCurrency !== workCurrency`, the server converts `paidSalary` to `workCurrency` at today's European Central Bank rate (`getLatestExchangeRate`), naming the European Central Bank rate and date on the card.
- When work and home are in different countries, `GET /api/account/pay` returns BOTH `work` (in `workCurrency` against work place typical pay) and `home` (in `homeCurrency` against `homeSocCode` in home place; or `homeNeedsJobGroup: true` if unmatched) plus a deterministic `crossCountrySummary` sentence summing up the two.
- Both bars MUST render through one reusable component `app/components/AmI/Chart/BenchmarkBar.vue` (`<AmIChartBenchmarkBar>`, props-driven, `<script setup lang="ts">`, explicit `defineProps`, Tailwind utilities only, i18n, `role="meter"`, with unit tests in `app/components/AmI/Chart/tests/BenchmarkBar.spec.ts`) backed by pure `payBarLayout` in `shared/utils/consumerPay.ts`. The end marks (`10th` and `90th` percentiles, falling back to `25th`/`75th` only if 10th/90th are unavailable) sit inside the bar (`12%` and `88%`, typical at `50%`); pay below the lower mark sits past `12%` (clamped at `3%`) with `"Below the 10th percentile: {amount}"`, and pay above the upper mark sits past `88%` (clamped at `97%`) with `"Above the 90th percentile: {amount}"`.

#### Scenario: Regional official pay comparison renders with ONS attribution and no live job-board call

- **WHEN** a signed-in UK consumer with `salary: 58000`, `socCode: '2134'`, and `location: 'Leeds'` opens `/account`
- **THEN** `GET /api/account/pay` authenticates the Bearer token, calls `computeBenchmark` with `includeLive: false`, returns Yorkshire and The Humber regional figures (`typicalPay`, `lowerQuarter`, `upperQuarter`, `difference`, `dataYear`), and the card displays `£58,000`, how far above or below typical pay it sits, the range bar, ONS attribution, and `"See your full pay check"`

#### Scenario: Northern Ireland or missing area falls back to labelled national UK figures

- **WHEN** a signed-in UK consumer's stored location is `"Belfast"` (no ASHE Table 15 regional figure) or `null`
- **THEN** `GET /api/account/pay` returns `basis: 'national'` with UK national occupation percentiles, and `"Your pay"` labels the comparison as a UK national figure

#### Scenario: Pay endpoint failure shows retry on Your pay without breaking the dashboard

- **WHEN** `GET /api/account/pay` returns HTTP 503
- **THEN** `"Your pay"` renders an inline error with `"Try again"`, the banner, CV score, profile, saved CVs, and next-move cards remain intact, and clicking `"Try again"` re-fetches `GET /api/account/pay`

#### Scenario: Unauthenticated pay request is rejected and salary never appears in pay API URL

- **WHEN** a caller invokes `GET /api/account/pay` without a valid Firebase Bearer token
- **THEN** the server responds with HTTP 401 and an opaque error message, and normal dashboard requests to `/api/account/pay` contain no salary or location query parameters

#### Scenario: US consumer sees BLS state figures in dollars on Your pay

- **WHEN** a consumer working and living in California (`US-CA`, `socCode: '15-1252'`, `$142,000`) loads `/account`
- **THEN** `GET /api/account/pay` calls `computeBenchmark` (`country: 'USA'`, `includeLive: false`) and `"Your pay"` renders `$142,000`, BLS OEWS attribution for California, and `<AmIChartBenchmarkBar>` in `$`

#### Scenario: Cross-country consumer sees work bar, home bar beyond 90th percentile, and summary line

- **WHEN** Sam (working in California `US-CA`, `15-1252`, paid `$95,000`; living in North West `E12000002`, `2134`, confirmed gross `£74,800`) loads `/account`
- **THEN** `"Your pay"` shows `£74,800`, the California work bar in `$`, `"Same job where you live"` with the North West bar in `£` where `£74,800` sits past the `88%` `90th` mark (`£68,000`) with `"Above the 90th percentile: £74,800"`, and the summary `"Well paid for the North West, but low for the same job in California."`

#### Scenario: Pay currency differing from work currency converts at today's ECB rate

- **WHEN** a consumer working in California (`USD`) is paid `£80,000` (`GBP`)
- **THEN** `GET /api/account/pay` converts `£80,000` to `USD` at today's European Central Bank rate and the card states the converted figure, European Central Bank source, rate, and date

### Requirement: Pure Quick questions row and deep-link to `/account/score`

A pure deterministic helper in `shared/utils/cvScore.ts` (`quickQuestionsOf`) SHALL extract open in-place answerable questions (`missing_section`, `role_order`, `spelling_flag` — excluding `pick_job_group`) from a full `CvScoreResult`, ordered highest `pointsLost` first then area order. `/account` MUST display the **Quick questions** row only when `latestVersion.scoreStatus === 'scored'` and `quickQuestionsOf(latestVersion.score)` is non-empty, showing the count, the free/no-scored-save note, the first open question, a summary of any additional open questions, and an `"Answer now"` link targeting `/account/score?question=<reasonId>`.

#### Scenario: Quick questions row shows open in-place answers and links to the first question

- **WHEN** the latest scored version has open `missing_section`, `spelling_flag`, and `role_order` reasons (plus a `pick_job_group` tip)
- **THEN** `quickQuestionsOf` returns only the 3 in-place answerable questions (`pick_job_group` excluded), ordered by `pointsLost` descending, the Quick questions row renders count `3` with the first question highlighted, and clicking `"Answer now"` navigates to `/account/score?question=<firstId>`

#### Scenario: Quick questions row is hidden when none wait or when latest version is unscored

- **WHEN** the latest scored version has zero open in-place questions OR the latest version is `cap_reached`, `ai_unavailable`, or `consent_required`
- **THEN** the Quick questions row is not rendered at all, leaving no blank gap between Score/Pay and Profile/CVs

### Requirement: Your next move live actions and Jobs that match you coming-soon card

Under `"Your next move"`, `/account` MUST display only live actions plus one coming-soon card (with no duplicate CV score card):

1. **`"Check your pay in full"`** linking via `buildConsumerSalaryRoute` to the full UK/US salary results page (which keeps live job adverts).
2. **`"Define Your Path"`** linking to `/account/paths` whenever `profile.socCode` is present and `(profile.country === 'uk' || usAccountsOn)`: when `profile.chosenPath` is saved for the caller's current unlocked job group, the card displays their chosen path summary (the route's steps, and the next step's typical pay and change in work currency, the change left out when it's about the same); when `profile.chosenPath` is absent or the user changed to another job group outside that tree, the card shows the standard `"Define Your Path"` prompt without showing the old tree's path.
3. **`"Jobs that match you"`** static card marked `"Coming soon"`, with no opt-in checkbox and storing nothing in Firestore.

#### Scenario: Coming-soon matched-jobs card renders cleanly without opt-in state

- **WHEN** a signed-in consumer with a complete profile opens `/account`
- **THEN** `"Your next move"` renders `"Check your pay in full"` (and `"Define Your Path"` when eligible) alongside `"Jobs that match you"` with a `"Coming soon"` badge, no duplicate CV score card, no checkbox, and no profile/API write

#### Scenario: The CV score card shows the free scored saves left

- **WHEN** a signed-in user whose latest version has been scored opens `/account`, with 1 of its 20 scored saves used this month, and later with all 20 used
- **THEN** the CV score card shows `19` free scored saves left this month, and then the date they come back, and `"Your next move"` shows neither

#### Scenario: Define Your Path card renders in Your next move for matched UK and US profiles

- **WHEN** a signed-in consumer with a complete profile (`socCode` present, UK or US with `usAccountsEnabled: true`) opens `/account`
- **THEN** `"Your next move"` also renders `"Define Your Path"` linking to `/account/paths`

#### Scenario: Dashboard Your next move card displays the saved chosen path only while that tree is current

- **WHEN** a signed-in UK or US consumer has saved a chosen path for their current unlocked `socCode` and opens `/account`
- **THEN** `AccountDashboardNextMove` displays the saved chosen path's route and the next step's typical pay inside the `"Define Your Path"` card linking to `/account/paths`
- **AND WHEN** they later update their profile `socCode` to a different job group without a saved chosen path for that group
- **THEN** the old tree's chosen path stays stored on its own `path_unlocks/{oldSoc}` doc and `"Your next move"` reverts to the standard `"Define Your Path"` prompt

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

### Requirement: Authenticated `GET /api/account/other-roles` endpoint using official pay and zero live job-board calls

`GET /api/account/other-roles` SHALL use `requireConsumerAccountsEnabled()`, `otherRolesRead` (`60/min`), `requireConsumer`, and `Cache-Control: private, no-store`, reading only `consumer_accounts/{uid}` with zero Reed/Jooble calls. It returns `missing_job_group`, `coming_soon`, `no_links`, or `ready` ranking `<= 5` leaf roles via `getSocSkillsBatch` and `typicalPaysFor` for only the `<= 5` selected SOCs; failures return opaque `503`.

#### Scenario: Signed-in UK consumer with scored CV receives 5 ranked roles with official regional pay

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK consumer (`socCode: '2134'`, `location: 'South East'`, `locationGss: 'E12000008'`, `salary: 59000`, latest `cv_versions` scored with `matchedSkillId`s) calls `GET /api/account/other-roles`
- **THEN** the server reads `getSocLinks('2134')`, fetches linked groups via `getSocSkillsBatch`, ranks `5` titles with `rankOtherRoles`, reads `typicalPaysFor` only for the `<= 5` distinct selected SOC groups in `E12000008`, computes `payDifference = typicalPay - comparedSalary`, makes zero Reed/Jooble calls, and returns `status: 'ready'` with `hasCvScore: true`

#### Scenario: Profile with no CV score ranks by own group skills and omits skill counts

- **WHEN** a signed-in consumer (`socCode: '2134'`, no scored CV version) calls `GET /api/account/other-roles`
- **THEN** the endpoint returns `status: 'ready'` with `hasCvScore: false` and `matchedSkillCount: null` on all `5` roles

#### Scenario: US umbrella group with outgoing links returns concrete leaf roles; job with no links returns `no_links`

- **WHEN** `usAccountsEnabled` is `true` and a US consumer with umbrella `socCode: '15-1250'` calls `GET /api/account/other-roles`
- **THEN** the endpoint returns `status: 'ready'` with `5` concrete leaf titles from `15-1250`'s linked groups
- **AND WHEN** a consumer has a job with `links: []` (such as UK `5443` or US `00-0000`), or ranking yields `0` roles (linked docs without `titleGroups`)
- **THEN** the endpoint returns `{ status: 'no_links', ... }`

#### Scenario: Unauthenticated or switch-off requests are rejected

- **WHEN** `consumerAccountsEnabled` is `false` OR the request lacks a valid Firebase Bearer token
- **THEN** `GET /api/account/other-roles` returns HTTP `404` or `401` with an opaque message

### Requirement: "Other roles for you" dashboard card (`AccountDashboardOtherRolesCard`)

When `complete && profile?.socCode` (and `profile.country === 'uk' || usAccountsOn`), `/account` MUST render `AccountDashboardOtherRolesCard` directly below `AccountDashboardNextMove` (`what-next-jobs` untouched) and above `"Your progress"`. It loads `useOtherRoles()`, renders `5` role panels (`title`, `groupTitle`, `typicalPay`, `payDifference`, conditional skill count, `buildConsumerJobsRoute` link), `no_links`, or retry, with `"See where these roles lead"` linking to `/account/paths` only when `status === 'ready'`, using i18n (`[JOSH_WORDING: ...]`, `{'@'}`).

#### Scenario: UK and US consumers see 5 role panels with Jobs links and conditional skill counts

- **WHEN** a UK consumer (with a scored CV) or a US consumer (with `usAccountsEnabled: true` and no CV score) opens `/account`
- **THEN** `AccountDashboardOtherRolesCard` renders below `what-next` and above `progress-card`, displaying `5` separate role panels each with title, group category, official typical pay, salary difference, `"Uses N of your skills"` (UK scored CV only; omitted when unscored), and a Jobs link targeting `/jobs/<title-slug>/<country>/<area-slug>`

#### Scenario: Other roles card links to /account/paths when roles are ready

- **WHEN** `AccountDashboardOtherRolesCard` renders `status: 'ready'`
- **THEN** it displays `"See where these roles lead"` linking to `/account/paths`

#### Scenario: Profile without a matched job group hides the card and no-links job shows the empty state

- **WHEN** `profile.socCode` is `null` (or `profile.country === 'usa'` while `usAccountsEnabled` is `false`)
- **THEN** `AccountDashboardOtherRolesCard` is not rendered on `/account`
- **AND WHEN** `GET /api/account/other-roles` returns `status: 'no_links'`
- **THEN** `AccountDashboardOtherRolesCard` renders the empty-state notice without broken links or `"See where these roles lead"` and leaves `what-next-jobs` intact

### Requirement: Authenticated `GET /api/account/paths` endpoint returning only free 5 paths and counts

`GET /api/account/paths` SHALL enforce `requireConsumerAccountsEnabled()`, `pathsRead` (`60/min`), `requireConsumer`, and `Cache-Control: private, no-store`, reading `consumer_accounts/{uid}`, `1` cached job doc (`getSocSkills`), `consumer_accounts/{uid}/path_unlocks/{socCode}` (and `path_unlocks` where `kind == 'paid'` only when the job has no unlock doc of its own), and `typicalPaysFor` for only the jobs drawn first (zero Reed/Jooble calls, zero live link traversal). It MUST NOT write to Firestore except when expiring a stale `'writing'` `path_dive_jobs/current` doc past `PATH_DIVE_TIMEOUT_MS` (`300_000` ms) to `'failed'` with zero charge, and MUST handle `missing_job_group`, `coming_soon`, US umbrella sources, `no_links`, and missing pay.

- **Locked (`unlocked: false`):** MUST omit `paths.tree` (`tree` undefined), `chosenPath`, `essentialSkills`, `families`, `cvMatchedSkillIds`, `keptPathKeys`, `paidKeptKeys`, `extraKeptPaths`, `keptCount`, `freeKeptCount`, `dives`, and `comparisons`, returning only `paths` (the free `5`), `moreRoutes`, and `moreEndJobs`.
- **Job-group inheritance (`free_from_tree`):** if `path_unlocks/{socCode}` does not exist yet, and a `kind: 'paid'` `path_unlocks` doc lists `socCode` in its `treeSocs`, `getConsumerPaths` MUST treat the job group as unlocked (`freeFromTree: true`) without writing. A `free_from_tree` doc MUST NOT pass on free unlocks.
- **Unlocked (`unlocked: true`):** MUST return `tree` (`stored.tree.j` and `stored.tree.r`), `families` (`Record<string, string>` from `getCountryJobFamilies(account.country)`, sliced to the minor-group codes present in `tree.j`, or `{}` when missing pre-re-import), `pays` (`{ typicalPay, national }` per job, regional where published and otherwise national, for only the jobs in the routes each area draws first — the top `5` per `(rating, family)` area under default filters when `families` is non-empty, or the strongest `25` routes when `families` is empty — plus the chosen path's steps and any `extraKeptPaths`), `chosenPath` (hydrated with live regional pay for the caller's work area, or `null`), `essentialSkills` (`EssentialSkillsSlice` sliced solely to `[own.soc, ...Object.keys(tree.j), ...extraKeptSocs]` from `getCountryEssentialSkills(account.country)`), `cvMatchedSkillIds` (unique non-null `matchedSkillId`s from `readLatestCvMatchedSkills(uid)`, or `null` when unscored or zero skills matched, with zero AI call), `keptPathKeys` (route keys of `keptPaths` on `path_unlocks/{socCode}`), `paidKeptKeys` (route keys where `entry.dived || entry.compared`), `extraKeptPaths` (hydrated `CareerPathView` + `segmentLengths` for any kept Keep going route absent from `tree.r`), `keptCount` (free-kept count `!entry.dived && !entry.compared`, excluding paid dived and compared paths so the 5-path cap applies only to free `Keep it` paths), `dives` (`Record<routeKey, { diveId, endJobTitle, plannedMoves, totalMoves, totalTime }>` from `path_unlocks/{socCode}.keptPaths` where `dived` is `true`, defaulting missing `plannedMoves` / `totalMoves` on pre-change docs to `path.steps.length` and `totalTime` to `null` or the favourite plan's `totalTime`), `comparisons` (`Record<pairKey, PathCompareSummary>` from `path_unlocks/{socCode}.keptComparisons`, zero extra doc reads), and `moreRoutes: 0, moreEndJobs: 0`.

#### Scenario: Signed-in UK or US consumer receives 5 rated paths with regional pay and locked counts

- **WHEN** `consumerAccountsEnabled` is `true` (and `usAccountsEnabled` is `true` for US) and a signed-in consumer with a matched job group and locked paths calls `GET /api/account/paths`
- **THEN** the server reads `1` cached `SocSkillsDoc` for `account.socCode`, fetches regional official `typicalPaysFor` for only the distinct step SOCs in `paths.free`, computes `gainOverUserPct` against their `resolveWorkComparisonSalary` (or `null` if no salary), and returns `status: 'ready'` with `unlocked: false`, up to `5` paths, `moreRoutes`, and `moreEndJobs`, and zero locked routes in the payload

#### Scenario: US umbrella job group returns leaf-only steps; no-links job returns `no_links`

- **WHEN** a US consumer with an umbrella `socCode` carrying outgoing links (`15-1250`) calls `GET /api/account/paths`
- **THEN** it returns `status: 'ready'` with non-umbrella leaf steps (`isUmbrella` groups never appear as any step)
- **AND WHEN** a consumer has a job with `links: []` (`5443`, `2463`, `00-0000`) or no precomputed `paths`
- **THEN** it returns `{ status: 'no_links', country, jobGroupTitle }`

#### Scenario: Unauthenticated, switch-off, or server-failure requests return opaque errors

- **WHEN** `consumerAccountsEnabled` is `false`, the Bearer token is invalid, or Firestore fails
- **THEN** `GET /api/account/paths` returns HTTP `404`, `401`, or an opaque `503` without revealing internal details

#### Scenario: Un-unlocked request never exposes `paths.tree` or locked routes

- **WHEN** a signed-in UK or US consumer whose `socCode` is not unlocked calls `GET /api/account/paths` and the job's `uk_soc_skills` / `usa_soc_skills` doc carries `paths.tree` with hundreds of locked routes
- **THEN** `getConsumerPaths` returns `unlocked: false` with only the free `5` paths, `moreRoutes`, and `moreEndJobs` in `CareerPathsResponse`, omitting `tree`, `chosenPath`, `essentialSkills`, `families`, `cvMatchedSkillIds`, `keptPathKeys`, `paidKeptKeys`, `extraKeptPaths`, `dives`, `comparisons`, and all locked routes from the payload

#### Scenario: Moving to a job inside a previously unlocked tree unlocks it free

- **WHEN** a consumer who previously unlocked `2134` switches their profile `socCode` to `2133` (present in `2134`'s `treeSocs`) and calls `GET /api/account/paths`
- **THEN** `getConsumerPaths` charges `0` credits, writes nothing, and returns `unlocked: true`, `freeFromTree: true` with `2133`'s whole tree
- **AND WHEN** they save a chosen path on `2133`
- **THEN** `POST /api/account/paths/chosen` creates `path_unlocks/2133` with `kind: 'free_from_tree'` and the chosen path in one transaction

#### Scenario: A free tree doesn't pass on free unlocks

- **WHEN** that consumer then switches to `2131`, which is in `2133`'s `treeSocs` but not in the paid `2134` doc's
- **THEN** `GET /api/account/paths` returns `unlocked: false`, and unlocking `2131` costs `1` credit

#### Scenario: Unlocked request returns hydrated whole tree and saved chosen path

- **WHEN** a signed-in consumer with an unlocked `socCode` calls `GET /api/account/paths`
- **THEN** the response includes `unlocked: true`, `tree`, `families` (sliced to the minor groups in `tree.j`, or `{}` if not imported yet), `pays` for only the jobs in the initial per-area top `5` routes (or strongest `25` when `families` is `{}`) plus `chosenPath` and `extraKeptPaths`, `chosenPath` hydrated with live regional pay (`null` when none is saved yet), `essentialSkills` sliced only to `[own.soc, ...Object.keys(tree.j), ...extraKeptSocs]`, `cvMatchedSkillIds` from `readLatestCvMatchedSkills` (`null` if unscored), `keptPathKeys`, `paidKeptKeys`, `extraKeptPaths`, `keptCount` (counting only free-kept paths), `dives` (each entry carrying `diveId`, `endJobTitle`, `plannedMoves`, `totalMoves`, and `totalTime`), and `comparisons`

### Requirement: Free `/account/paths` page, reusable `PathList` component, locked preview, and no-links state

`/account/paths` (`consumer-enabled`, `consumer`, `noindex, nofollow`) SHALL organise its layout into clean titled sections (`Your chosen path`, the filters card, and the Web/List paths explorer) while providing a **Web / List** view switch (`aria-pressed`, defaulting to **Web** on every screen and remembering the last choice in `localStorage`, with **List** remaining the screen-reader view) for both UK and US accounts (`usAccountsEnabled`), using only `GET /api/account/paths` (`CareerPathsResponse`) with zero new endpoints or locked data reaching the browser.

- **Interactive web (`AccountPathsPathWeb` inside `<ClientOnly>`):**
  - Renders deduplicated job boxes (`'${move}:${soc}'`) arranged in columns by move (`"You now"`, then moves `1`–`3`) using pure deterministic layout coordinates in `app/helpers/pathsView.ts`: **Across** (left to right) always on desktop; **Down** (default) or **Across** on phones via an in-web switch (`aria-pressed`, remembered in `localStorage`).
  - Boxes are native `<button type="button">` elements whose accessible names include the move, full title, full group, and typical pay/gain, with visible `focus-visible` focus rings and keyboard navigation. Visually, title and group each use `line-clamp-2` inside boxes sized for two lines of each plus pay (with pay and gain on separate lines in phone Down mode) so zero text overflows at `390px` phone width even for the longest UK and US titles and groups. Boxes are shaded via `payShadeLevel` / `maxFreePathPay` / `PATH_SHADES`.
  - Lines are soft Bezier curves entering and leaving level with the direction: **solid** for close moves (`overlap >= CLOSE_OVERLAP`, `0.30`) and **dashed** for bigger changes, with a key matching `PathList`'s step wording.
  - Drag and pinch-zoom work on phones; mouse drag, zoom in/out/fit buttons, trackpad pinch, and `Ctrl`+scroll work on desktop while plain wheel scrolling still scrolls the page; Ctrl+scroll and pinch zoom only the web, never the page; single boxes cannot be dragged (`nodesDraggable: false`); the web sits in a fixed-height box (about two-thirds of the screen) so the page always scrolls past it; it opens fitted on desktop and, on phones, at the fitted zoom or 60%, whichever is larger, centred on `"You now"` (`Fit` shows the whole web); respects `prefers-reduced-motion`.
  - **Tap a job:** highlights every free route through that box, fades the rest, and renders those matching routes in `AccountPathsPathList` (`paths-selected`) **beside the web** from `xl:` and below the web on narrower/phone screens with row `0` open (`openIndex` resetting whenever the displayed rows change). Tapping `"You now"` or empty space clears the selection.
  - **Choose your own path:** initiated from `"Choose your own path"` or `"Choose one of these"` (pre-filling moves shared by all routes through the selected job). Chosen jobs carry a teal ring, allowed next jobs along free-5 lines carry an amber ring, non-matching boxes fade, and a path may stop only at an end node of one of the free 5. Supports tapping the last chosen job or `"Back a step"`, tapping `"You now"` or `"Start again"`, and `"Done"`, rendering `"Your chosen path"` beside the web on desktop (or below on narrower screens) as an open list row with a next-move hint (`AccountPathsChosenPathPanel`) for the current visit only.
  - **Full screen:** opened from a button beside the zoom controls on desktop and phone using a fixed covering dialog (`role="dialog"`, `aria-modal="true"`, compatible with iOS Safari), trapping focus inside, showing a bottom bar for an active selection (`"See the routes"`) or path choosing (`"Back a step"`, `"Start again"`, `"Done"`), and exiting via the button, `Escape`, or phone back gesture (`popstate`) with focus returned to the toggle button.
  - **Locked rest:** renders blurred, greyed ghost boxes in columns `1`–`3` after the real boxes with faint connecting lines and fixed non-real filler (`"Hidden job title"`, `"Hidden job group"`, `"£••,•••"` / `"$••,•••"`); the page shows, once, under the web, the count (`"{routes} more paths, to {jobs} different jobs"`) and `"Unlock all paths – coming soon"`.
- **Ranked list (`AccountPathsPathList`) & `AccountPathsLockedPanel`:**
  - `PathList` resets `openIndex` to `0` whenever `props.paths` changes, supports optional `showKey`, labels expanded steps as close moves vs bigger changes (`overlap >= 0.30`), and keeps CSS-grid expand, pay shading, and shortened `> 3`-move summaries.
  - `LockedPanel` renders `3` blurred job-shaped placeholder rows using the same fixed filler (`"Hidden job title"`, `"Hidden job group"`, `"£••,•••"` / `"$••,•••"`), the locked counts, and `"Unlock all paths – coming soon"` with no button and zero locked job data in the DOM.
- **`no_links` state:** unchanged — displays the honest note and `/account/profile` skills link with neither web, list, nor locked preview.

#### Scenario: Expandable ranked list opens one row at a time with CSS grid, pay shading, and arrows

- **WHEN** a signed-in user opens `/account/paths` with `status: 'ready'` and switches to **List**
- **THEN** row `0` starts expanded (`aria-expanded="true"`), rows `1`–`4` start collapsed (`aria-expanded="false"`), clicking row `1` opens row `1` and collapses row `0`, expanded steps flow from `"You now"` (`account.jobTitle` + user pay) through each move with title, small group name, regional pay, step-on-step change, close-move/bigger-change fit label, and pay shading up to the highest-paid free step, and routes longer than `3` moves shorten their collapsed line to `first → +N more → end`

#### Scenario: Blurred locked panel shows counts with no unlock button and no locked route data

- **WHEN** `moreRoutes > 0` on `/account/paths`
- **THEN** `AccountPathsLockedPanel` renders `3` blurred job-shaped placeholder rows with fixed filler (`"Hidden job title"`, `"Hidden job group"`, `"£••,•••"` / `"$••,•••"`), the count (`"{routes} more paths, to {jobs} different jobs"`), and `"Unlock all paths – coming soon"` with no button and no locked job names in the DOM

#### Scenario: No-links state shows honest note and CV skills link with no tree

- **WHEN** `/account/paths` receives `status: 'no_links'`
- **THEN** it displays the honest note that the job's skills are too specialised to map yet and skills are added over time, plus a link to `/account/profile` to keep CV skills up to date (without promising paths today or mentioning CV skill learning), and renders neither `PathWeb`, `PathList`, nor `LockedPanel`

#### Scenario: Web opens first, toggles to List, and remembers both view and phone direction across reload

- **WHEN** a signed-in UK or US user opens `/account/paths` with `status: 'ready'`
- **THEN** the **Web** view renders active (`aria-pressed="true"`) with `"You now"` and deduplicated boxes across moves `1`–`3`, solid/dashed curves with key, and locked ghost filler when `moreRoutes > 0`
- **AND WHEN** the user switches to **List** (or toggles **Down / Across** on a `390px` phone) and reloads `/account/paths`
- **THEN** the remembered choice is restored directly from `localStorage` without blocking or throwing when storage is unavailable

#### Scenario: Tapping a job highlights its routes, resets row 0 open below, and clears on You now or empty space

- **WHEN** a user taps a job box in the web
- **THEN** all free routes through that job are highlighted, unrelated nodes/edges fade, and those routes render in `PathList` (`paths-selected`, beside the web on desktop and below on phones) with row `0` expanded (`aria-expanded="true"`)
- **AND WHEN** the user taps a different job box (after opening another row)
- **THEN** `PathList` updates to the new subset and resets row `0` expanded
- **AND WHEN** the user taps `"You now"` or empty space on the canvas
- **THEN** the highlight and filtered rows clear

#### Scenario: Choosing a path step by step follows free-5 lines for this visit only

- **WHEN** a user clicks `"Choose your own path"` (or `"Choose one of these"` on a tapped job)
- **THEN** chosen jobs display a teal ring, allowed next jobs display an amber ring, `"Done"` stays disabled until the chosen sequence matches a free-5 end node, `"Back a step"` / tapping the last chosen job steps back, `"Start again"` / tapping `"You now"` resets, and clicking `"Done"` shows `"Your chosen path"` as an open visit-only list row

#### Scenario: Full screen covers the viewport, traps focus, shows a bottom bar, and exits cleanly

- **WHEN** a user opens full screen from the control button while inspecting a job or choosing a path
- **THEN** the fixed covering dialog traps keyboard focus inside, displays the bottom action bar (`"See the routes"` or `"Back a step"` / `"Start again"` / `"Done"`), and closes on the button, `Escape`, or browser `popstate` while returning focus to the full-screen button

#### Scenario: On a phone the web opens readable and never traps page scrolling

- **WHEN** a user opens `/account/paths` at `390×844` in Web view
- **THEN** the web opens at a zoom of at least 60% with `"You now"` in view, and a swipe that starts outside the web's box scrolls the page past it
- **AND WHEN** a desktop user Ctrl+scrolls or pinches over the web
- **THEN** only the web zooms, not the page

#### Scenario: Longest real UK and US titles and groups fit boxes at 390px phone width without overflow

- **WHEN** `/account/paths` renders at `390px` width in Down or Across mode with the longest real UK (`72` chars) and US (`112` chars) titles and groups
- **THEN** title and group each clamp at two lines (`line-clamp-2`), every box stays within its width and height without clipping pay or overflowing the page horizontally, and each box button's accessible name retains the full title, group, move, and pay

### Requirement: Unlock panel before unlock on `/account/paths`

When `status === 'ready'` and `unlocked === false` on `/account/paths` with `moreRoutes > 0`, `AccountPathsLockedPanel` MUST replace `"Unlock all paths – coming soon"` with the live unlock panel (priced via `useConsumerCredits().costFor('define_your_path')`, defaulting to `1` credit) while still keeping zero locked route data in the DOM (and keeping ghost placeholder shapes in `PathWeb` and `3` blurred filler rows in `LockedPanel`).

- Displays the locked route/job count (`"{routes} more paths, to {jobs} different jobs"`), current credit balance, verified-email notice if unverified, and the unlock CTA (`POST /api/account/paths/unlock`) showing the current credit price.
- When `balance < cost`, renders `"Top up"` linking to `/account/credits?returnTo=/account/paths#buy`; returning from Stripe checkout displays the `?toppedUp={credits}` banner on `/account/paths`.
- Before unlock, choosing a path in the web remains limited to the free `5` for the current visit; once unlocked, choosing saves to the account.

#### Scenario: Blurred locked panel shows 1-credit unlock button, balance, or top-up link with no locked route data

- **WHEN** `unlocked === false` and `moreRoutes > 0` on `/account/paths`
- **THEN** `AccountPathsLockedPanel` renders `3` blurred job-shaped placeholder rows with fixed filler (`"Hidden job title"`, `"Hidden job group"`, `"£••,•••"` / `"$••,•••"`), the count (`"{routes} more paths, to {jobs} different jobs"`), current credit balance, the unlock button at the current `define_your_path` price (or `"Top up"` linking to `/account/credits?returnTo=/account/paths#buy` when `balance < cost`), and zero locked job names in the DOM

#### Scenario: Choosing a path step by step saves to the account once unlocked

- **WHEN** an unlocked user chooses a path via `"Choose your own path"`, `"Choose one of these"`, or `"Choose this path"` on a list row and confirms `"Done"`
- **THEN** `POST /api/account/paths/chosen` saves the chosen path to `path_unlocks/{socCode}.chosenPath`, replacing any earlier chosen path on that tree, and `"Your chosen path"` displays the saved status and `"Clear"` option without the visit-only notice

#### Scenario: Insufficient credits routes to top-up and returns with topped-up banner

- **WHEN** an un-unlocked user with `0` credits clicks `"Top up"` on `/account/paths`, buys credits on `/account/credits`, and completes Stripe return polling
- **THEN** `/account/credits` redirects to `/account/paths?toppedUp={credits}`, displays the positive top-up banner, and enables the unlock CTA

### Requirement: Unlocking, saving chosen career paths and pricing jobs in view (`POST /api/account/paths/unlock`, `POST /api/account/paths/chosen`, `GET /api/account/paths/pay`)

The server SHALL expose `POST /api/account/paths/unlock` (`requireConsumerAccountsEnabled`, `pathsUnlock` IP & user rate limits, `requireConsumer`, verified email `403`, `402` `'insufficient-credits'`) and `POST /api/account/paths/chosen` (`requireConsumerAccountsEnabled`, `pathsChosen` IP rate limit, `requireConsumer`, `403` `'paths-locked'` when unlocked check fails).

- **`POST /api/account/paths/unlock`:** Resolves `cost = await getToolCreditCost('define_your_path')` once before its transaction (defaulting to `1`), then runs inside one Firestore transaction checking `path_unlocks/{socCode}` first: already unlocked (`0` cost, no write), `free_from_tree` via a **paid** unlock's `treeSocs` (`0` cost; a free unlock never passes one on), or `cost`-credit deduction via reused `writeCreditSpend` (`toolId: 'define_your_path'`, `depth: null`). Concurrent tabs, double-clicks, or retries MUST NOT double-charge. After committing a new unlock (`paid` or `free_from_tree`), records the non-AI use via `recordToolUsageQuietly` (`usesAi: false`, no tokens, no AI cost, `creditsCharged: cost` or `0`, `country: account.country`).
- **`POST /api/account/paths/chosen`:** Validates `{ socs: string[] }` against `own.paths.tree.r` (or `{ clear: true }`) and saves/replaces/clears `path_unlocks/{socCode}.chosenPath` (creating the `free_from_tree` doc in the same transaction when the job is free from a paid tree and has none yet), preserving any chosen path saved under other `path_unlocks/{otherSoc}` docs.
- **`GET /api/account/paths/pay?socs=`:** Enforces `requireConsumerAccountsEnabled()`, the `pathsRead` IP rate limit, `requireConsumer`, and `Cache-Control: private, no-store`. Accepts `1`–`200` comma-separated job codes, refuses any that isn't a job on the caller's own tree (`own.paths.tree.j`, own keys only) with HTTP `400`, and a tree that isn't unlocked with HTTP `403` (`'paths-locked'`), and returns `{ pays }` (official typical pay where the caller works) for only the requested jobs. The page calls it for jobs that come into view (filters, **Show all**, **Show 20 more**), never for the whole tree at once, and it reads nothing from Reed or Jooble.

#### Scenario: Concurrent unlock requests or double-clicks charge at most 1 credit

- **WHEN** two concurrent `POST /api/account/paths/unlock` requests (or a retry after commit) arrive for the same un-unlocked `socCode`
- **THEN** only one request deducts the current `define_your_path` price (`1` by default) and creates `path_unlocks/{socCode}`, records one non-AI usage entry (`usesAi: false`, no tokens, `creditsCharged: cost`), and the second sees `path_unlocks/{socCode}` exists and returns success with `0` extra credits spent and no duplicate usage record

#### Scenario: Short credit balance returns 402 without modifying ledger or unlock state

- **WHEN** a verified consumer with `0` credits calls `POST /api/account/paths/unlock` for a job group outside previously unlocked trees
- **THEN** the server responds with HTTP `402` (`reason: 'insufficient-credits'`), creates no `credit_ledger` entry, leaves `path_unlocks/{socCode}` absent, and records no usage entry

#### Scenario: Saving or replacing a chosen path stores it only on the active tree

- **WHEN** an unlocked consumer posts valid `{ socs }` in `own.paths.tree.r` to `POST /api/account/paths/chosen`
- **THEN** `path_unlocks/{socCode}.chosenPath` stores that route and replaces any previous chosen path on that tree, while posting a route absent from `tree.r` fails with HTTP `400`

#### Scenario: Pricing jobs that come into view reads only those jobs

- **WHEN** an unlocked consumer's filters or **Show all** bring jobs without a price into view
- **THEN** the page calls `GET /api/account/paths/pay` with only those job codes and shows their typical pay
- **AND WHEN** the request names a job that isn't on their tree (or a name every object has, such as `constructor`), or their tree is locked
- **THEN** the server answers HTTP `400` or `403` (`'paths-locked'`) respectively, and prices nothing

### Requirement: Unlocked `/account/paths` tree filters, top-25 web with Show all, paged list, and licence reason lines

When unlocked on `/account/paths`, the page SHALL enable full whole-tree exploration for UK and US accounts (`usAccountsEnabled`), using i18n (`[JOSH_WORDING: ...]`, `en-GB` & `en-US`):

- **Five instant client filters (`shared/utils/skills.ts` + `AccountPathsPathFilters`):** Biggest pay cut on the way (`any` / `10%` / `20%` / `30%` / `40%`), Same pay or more at the end, No managing people, Fewer big changes (`<= 1` move `< 0.30`), and No hard requirements. Remembered in `localStorage` (`paths_filters`) outside `useState` init (`CODE_STANDARDS.md` §2). Displays total/filtered route & end-job counts, live `"would leave N"` filter previews, phone filter panel/drawer (board 4), zero-result state with **"Undo last filter change"** and **"Clear all filters"**, and pins any hidden saved `chosenPath` with blocking reasons and `"Turn off {filter}"` buttons (board 8, case 2).
- **Grouped web (top `5` per area + per-area `Show all N`) & pre-re-import fallback (`AccountPathsPathWeb`):** When `families` is non-empty, renders the grouped canvas (`Most suited`, `Alternative paths`, `Less likely but possible`, split by end-job family with top `5` passing routes per area and per-area `"Show all N"` / `"Top 5"` toggles); when `families` is empty pre-re-import, falls back to drawing the strongest `25` (`PATH_WEB_FALLBACK_ROUTES`) passing routes with `"Showing the 25 strongest of {total}"` and a single **Show all** / **Top 25** toggle. Always includes any saved `chosenPath` (even if ranked past the cap or hidden by filters), keeps `:min-zoom="0.05"`, step licence indicator, and unlocked step-by-step chooser saving via `POST /api/account/paths/chosen`.
- **Grouped or paged list (`AccountPathsPathList`), Licence lines & Instant Skill Gaps:** In grouped mode, renders group and family headings with top `5` rows per area and per-area `"Show all N"` toggles; in pre-re-import fallback, paginates matching routes `20` at a time (`"Show 20 more"`). Offers `"Choose this path"` on every row, renders a short worded hard-requirement reason + official source link (`formatHardRequirementReason`) on any move into a flagged job (`tree.j[soc].q`), and renders **per-step skill gaps** (`stepSkillGaps`) inside every unlocked step in `PathList` and `ChosenPathPanel`:
  - With a scored CV (`cvMatchedSkillIds` non-empty): lists the step's essential skills absent from `cvMatchedSkillIds` alongside the honest note `"You may already have some of these"`.
  - Without a scored CV: lists job-to-job essential skills absent from the immediately preceding job, labelled `"Skills this job needs that {previousJob} usually don't list"`, with an `"Add your CV"` link to `/account/cv`.
- **Chainable Keep going (`AccountPathsPathList`):** Every expanded unlocked path offers `"Keep going from {endJob}"`, fetching `GET /api/account/paths/keep-going?soc=<endSoc>` once (cached in `useCareerPaths` per `soc`), rendering that end job's top `5` paths inline (with pay, licence lines, and step skill gaps), allowing further chaining from each continuation's end job, and showing `"this may be the top of this path"` when `mayBeTopOfPath` is `true`.
- **Keep it (`AccountPathsChosenPathPanel`):** When the user replaces an earlier saved chosen path with a different one, `ChosenPathPanel` displays a prompt noting the earlier path won't be kept unless saved and offers **Keep it** (`POST /api/account/paths/kept`, ignored if dismissed/left alone, hidden/noted when already kept or at the `5`-path per-tree cap; choosing a path that is already kept leaves it kept, and the report shows it once, under the chosen path), plus a link to the tree's report (`/account/reports/path_{socCode}`).

#### Scenario: Filters narrow routes live, undo empty states, pin hidden chosen path, and persist cleanly

- **WHEN** an unlocked user toggles filters on desktop or phone
- **THEN** the route count, `"would leave N"` previews, web, and list update instantly in the browser with zero server calls
- **AND WHEN** a combination leaves `0` routes, `"Undo last filter change"` restores the prior filter state
- **AND WHEN** a filter hides their saved chosen path, the chosen path stays pinned (and drawn on the web) with its blocking reason and a button to turn that filter off
- **AND WHEN** they navigate to `/account` and back client-side or reload, their remembered filter choice persists without reading `localStorage` inside a `useState` init

#### Scenario: Web opens at strongest 25, switches to Show all with zoom/fit, and List pages in 20s

- **WHEN** `families` is `{}` (pre-re-import fallback) on an unlocked tree with more than `25` passing routes
- **THEN** the web opens showing `"Showing the 25 strongest of N"` (`<= 25` routes plus any saved chosen path), clicking **Show all** draws all passing routes and zooms/fits cleanly, **Show top 25** returns to `25`, **List** opens `20` routes with `"Show 20 more"`, and moves into a flagged job show the worded licence reason and source link

#### Scenario: Grouped areas open at top 5 per area and expand per area when families are present

- **WHEN** an unlocked tree with `families` has a family area with more than `5` passing routes
- **THEN** both Web and List open that area with its `5` best routes and `"Show all N"`, clicking `"Show all N"` reveals all routes in that area (fetching missing regional pay via `GET /api/account/paths/pay`), and moves into a flagged job show the worded licence reason and source link

#### Scenario: Unlocked steps show honest CV-based or job-to-job skill gaps

- **WHEN** an unlocked user with a scored CV opens a path on `/account/paths`
- **THEN** each move displays the target job's essential skills missing from `cvMatchedSkillIds` with `"You may already have some of these"`
- **AND WHEN** an unlocked user without a scored CV opens `2134 -> 2133`
- **THEN** `2133` displays the `11` essential skills `2134` usually doesn't list, labelled `"Skills this job needs that {previousJob} usually don't list"` alongside `"Add your CV"` linking to `/account/cv`

#### Scenario: Keep going expands and chains from any path's end job and flags downward top jobs

- **WHEN** an unlocked user clicks `"Keep going from {endJob}"` on a path ending at `2133` and then chains `"Keep going"` from `1137` Information technology directors
- **THEN** `2133`'s top paths appear inline with pay and skill gaps, chaining `1137` displays its downward paths alongside `"this may be the top of this path"`, and revisiting `2133` uses the cached response without a second network call

#### Scenario: Replacing a chosen path offers "Keep it" up to 5 kept paths

- **WHEN** an unlocked user has saved path `P1`, chooses a different path `P2`, and clicks `"Keep it"`
- **THEN** `ChosenPathPanel` warns that `P1` won't be kept unless saved, clicking `"Keep it"` posts `P1` to `POST /api/account/paths/kept` so `P1` appears in the report under `"Paths you kept"`, and choosing another path without clicking `"Keep it"` forgets the replaced one

### Requirement: Keep going endpoint (`GET /api/account/paths/keep-going`)

`GET /api/account/paths/keep-going?soc=<endSoc>` SHALL enforce `requireConsumerAccountsEnabled()`, `pathsRead` IP rate limit, `requireConsumer`, and `Cache-Control: private, no-store`, return HTTP `403` (`'paths-locked'`) if the caller's current job group is not unlocked, validate `soc` for `account.country` (`400` otherwise), read **1** cached `getSocSkills(soc)` doc (`CODE_STANDARDS.md` §7), cached `getCountryEssentialSkills(account.country)`, and `typicalPaysFor` for only the `<= 15` distinct step SOCs in `target.paths.free` (plus `soc` itself, zero Reed/Jooble calls), and return `KeepGoingResponse` with `paths`, `basePay`, `mayBeTopOfPath`, and `essentialSkills` sliced to `[target.soc, ...stepSocs]`.

#### Scenario: Keep going returns the end job's cached top paths, downward flag, and skill slice

- **WHEN** an unlocked consumer requests `GET /api/account/paths/keep-going?soc=1137`
- **THEN** the server reads cached `getSocSkills('1137')` and `typicalPaysFor` for its `paths.free` steps, returning `{ status: 'ready', soc: '1137', title, basePay, mayBeTopOfPath: true, paths, essentialSkills }`
- **AND WHEN** a locked consumer requests `GET /api/account/paths/keep-going?soc=1137`
- **THEN** the server responds with HTTP `403` (`reason: 'paths-locked'`)

### Requirement: Kept paths endpoint (`POST /api/account/paths/kept`) and max-5 cap

`POST /api/account/paths/kept` SHALL enforce `requireConsumerAccountsEnabled()`, `pathsKept` IP rate limit, `requireConsumer`, and `Cache-Control: private, no-store`, accepting `{ socCode?, socs }` to save a route onto `path_unlocks/{socCode}.keptPaths` or `{ socCode?, remove: socs }` to remove one (defaulting `socCode` to `account.socCode` so kept paths on an older unlocked tree's report remain removable after changing job group). Inside one Firestore transaction, the handler MUST require an unlocked tree (`403` `'paths-locked'` otherwise), validate `socs` against `socCode`'s `own.paths.tree.r` when keeping (`400` otherwise), deduplicate without duplicates, enforce `MAX_KEPT_PATHS = 5` per tree counting **only** free-kept paths (`!entry.dived && !entry.compared`, so dived and compared paths are kept automatically outside the 5-path cap and never block or get blocked by free keeps; `409` `'kept-paths-limit'` when adding a 6th distinct free-kept route), refuse removing a `dived: true` or `compared: true` entry via the free-kept remove action (`409` `'cannot-remove-dived-path'` / `'cannot-remove-paid-path'`), and update `reports/path_{socCode}.updatedAt` when present.

#### Scenario: Keeping a 6th distinct path is rejected at the cap of 5 and removing frees a slot

- **WHEN** `path_unlocks/2134.keptPaths` already holds `5` distinct free-kept paths and a caller posts a 6th distinct route to `POST /api/account/paths/kept`
- **THEN** the server responds with HTTP `409` (`reason: 'kept-paths-limit'`) without modifying `keptPaths`
- **AND WHEN** the caller posts `{ socCode: '2134', remove: socs }` to remove one (including after switching `account.socCode` to another job group)
- **THEN** that kept path is removed from `path_unlocks/2134.keptPaths` and `keptCount` drops to `4`

#### Scenario: Dived paths do not count towards the cap of 5 kept paths

- **WHEN** `path_unlocks/2134.keptPaths` holds `4` free-kept paths (`dived` and `compared` absent/false), `2` paid dived paths (`dived: true`), and `2` paths kept by a paid detailed comparison (`compared: true`)
- **THEN** `keptCount` is `4`, keeping a `5th` free path succeeds (giving `5` free + `4` paid-kept in `keptPaths`), buying another paid dive or comparison succeeds even when `5` free-kept paths already exist, upgrading an existing free-kept path to `dived: true` or `compared: true` frees its slot in the 5-cap, and attempting to remove a `dived` or `compared` entry via `POST /api/account/paths/kept` fails with HTTP `409`

### Requirement: Unlocking creates the Define Your Path report

`unlockConsumerPaths` (`POST /api/account/paths/unlock`) and `saveConsumerChosenPath` (when creating a `free_from_tree` doc) SHALL atomically create `consumer_accounts/{uid}/reports/path_{socCode}` inside the same Firestore transaction, pointing `pathSocCode` at `path_unlocks/{socCode}` without duplicating tree or chosen-path data.

#### Scenario: Paying 1 credit or claiming a free tree creates `reports/path_{socCode}` straight away

- **WHEN** a consumer unlocks `2134` via `POST /api/account/paths/unlock`
- **THEN** `consumer_accounts/{uid}/path_unlocks/2134` and `consumer_accounts/{uid}/reports/path_2134` (`toolId: 'define_your_path'`, `isPaid: false`, `maxRegenerations: 0`, `pathSocCode: '2134'`) are created in the same transaction

### Requirement: Background path dive job, price lock, timeout recovery, and one-at-a-time enforcement

The server SHALL expose `POST /api/account/paths/dive`, `GET /api/account/paths/dive/status`, `POST /api/account/paths/dive/dismiss`, `GET /api/account/paths/dive/[id]`, and `PATCH /api/account/paths/dive/[id]` (all behind `requireConsumerAccountsEnabled()`, `requireConsumer`, per-IP/per-user rate limits, `Cache-Control: private, no-store`, and `process.env.E2E === 'true'` Firestore write skip per `CODE_STANDARDS.md` §10).

- **Whole path & planned-length validation:** Accepts `{ socCode?, socs, segmentLengths, plannedMoves?, expectedCost?, rewrite?, extend? }`: `segmentLengths` has `1..1 + KEEP_GOING_MAX_DEPTH` entries (`KEEP_GOING_MAX_DEPTH = 4`, shared with `KeepGoing.vue` from `shared/utils/skills.ts`), each `1..PATH_MAX_MOVES`, summing to `socs.length` (so at most `PATH_DIVE_MAX_STEPS = 15`). `rewrite` and `extend` MUST NOT both be `true` (`400`). When `plannedMoves` is supplied (or required on `extend: true`), it MUST be a length the buttons offer, `isOfferedDiveLength(socs.length, plannedMoves)`: a price-step stop from `diveLengthOptions(socs.length)` (`5` and `10` below `socs.length`) or `socs.length` itself (`400` otherwise, so a forged request can't buy a length that shares its price with the next one and then extend to it for `0` credits; defaults to `socs.length` when omitted on non-extend requests). Validates segment 0 against `own.paths.tree.r` and each later segment against the previous segment's end job's `getSocSkills(endSoc).paths.free`, handling `free_from_tree` unlocks cleanly and rejecting invalid paths (`400`) or locked trees (`403` `'paths-locked'`).
- **One job at a time per account (generalised across `kind: 'dive' | 'compare'`):** Inside a Firestore transaction on `consumer_accounts/{uid}/path_dive_jobs/current`, expires any `'writing'` job older than `PATH_DIVE_TIMEOUT_MS` (`300_000` ms) to `'failed'` (`errorReason: 'timed-out'`, `0` credits), and refuses any concurrent dive start, rewrite, extension, or detailed comparison start/rewrite with HTTP `409` (`reason: 'dive-in-progress'`) while another job is `'writing'`. (Pre-6e job docs missing `kind` default to `'dive'`.)
- **Initial dive price fixed at start, charged only on ready:** Resolves `cost = await getToolCreditCost('define_your_path_dive', plannedMoves)` once before starting, refuses `isPriceAboveExpected(cost, expectedCost)` with HTTP `409` (`reason: 'price-changed'`, `{ cost }`) before calling Anthropic or writing a job doc, verifies balance `>= cost` (`402` `'insufficient-credits'`), locks `lockedPrice: cost` and `plannedMoves` on `path_dive_jobs/current`, writes real stages (`reading_cv` → `checking_skills` → `writing_actions` → `checking_over`), strips personal details (`anonymiseScoringText` + `stripContactDetails`, zero personal salary/location/names), reads confirmed CV skills if present else jobs' own skills + 6d-2b `stepSkillGaps`, calls `callTrackedAi` (`define_your_path_dive`, Opus 5.5, `PATH_DIVE_SCHEMA`, `moves: plannedMoves`, `lengthBand: lengthBandFor(plannedMoves)`) with the dive's own client (`PATH_DIVE_AI_TIMEOUT_MS = 240_000`, `maxRetries: 0`, `max_tokens: PATH_DIVE_MAX_TOKENS`) for `socs.slice(0, plannedMoves)`, so a 15-move plan fits one attempt inside `PATH_DIVE_TIMEOUT_MS`, validates `parsePathDivePlan(parsed, socs.slice(0, plannedMoves))` (`moves.length === plannedMoves`, matching `soc`s, `3..5` actions per move, valid enums, watch-outs), and **only inside the final commit transaction** charges `lockedPrice` via `writeCreditSpend`, saves `dives/{diveId}` (`plannedMoves`, `paidCredits: lockedPrice`, `versionCount: 1`, `favouriteVersion: 1`) + `versions/1`, adds/upgrades the full `N`-move path in `keptPaths` (`dived: true`, `plannedMoves`, `totalMoves: socs.length`, `totalTime: plan.totalTime`; a Keep going route's entry is built on the server from its validated segments, with the lowest segment score, the lowest overlap, its `segmentLengths`, and a snapshot of its hop jobs' hard requirements), and sets `status: 'ready'`. Any provider error, timeout, invalid output, or commit-time short balance writes `0` credits and sets `status: 'failed'`.
- **Extending an existing part-planned dive (`extend: true`):** Verifies the dive exists (`404` `'dive-not-found'`), its stored `socs` and `segmentLengths` match (`400`), and `targetMoves > currentPlanned && targetMoves <= dive.socs.length` with `isOfferedDiveLength(dive.socs.length, targetMoves)` (`400`, where pre-change docs without `plannedMoves` default to `dive.socs.length`). Resolves today's prices once and computes the gap `cost = extendDiveCostFor(currentPlanned, targetMoves, prices)` (never below `0`). Refuses `isPriceAboveExpected(cost, expectedCost)` with HTTP `409` (`reason: 'price-changed'`, `{ cost }`), verifies balance `>= cost` (`402` if `cost > 0`), locks `lockedPrice: cost`, `isExtend: true`, `previousPlannedMoves: currentPlanned`, and `plannedMoves: targetMoves` on `path_dive_jobs/current`, sends the earlier `1..currentPlanned` moves from `dive.versions/{favouriteVersion}` alongside the remaining `currentPlanned + 1 .. targetMoves` moves to `callTrackedAi` (`moves: targetMoves - currentPlanned`, `lengthBand: 'extend'`), instructs the AI to write ONLY the new moves continuing smoothly from the earlier ones (and returning updated `totalTime`/`totalTimeNote` covering `1..targetMoves`), validates `parsePathDivePlan(parsed, socs.slice(currentPlanned, targetMoves))`, stitches `[...earlierMoves, ...newMoves]` into a complete plan of `targetMoves` moves, and inside the final commit transaction re-verifies `dive.plannedMoves === currentPlanned` (`dive-changed`), charges `lockedPrice` (if `> 0`), increments `versionCount` (`nextVersion`), updates `plannedMoves: targetMoves`, `favouriteVersion: nextVersion`, `paidCredits`, and `keptPaths` (`plannedMoves: targetMoves`, `totalTime: plan.totalTime`), and writes `versions/{nextVersion}`.
- **Paid rewrites (`rewrite: true`) & legacy grandfathered plans:** Pre-change `dives` docs lacking `plannedMoves` count as fully planned (`plannedMoves = dive.socs.length`). A rewrite verifies the dive exists (`404` `'dive-not-found'`), resolves `cost = await getToolCreditCost('define_your_path_dive', currentPlanned)` once (the full price of the moves the plan covers; Josh, 1 Jan 2027), refuses `isPriceAboveExpected(cost, expectedCost)` with HTTP `409` (`reason: 'price-changed'`, `{ cost }`), verifies balance `>= cost` (`402`), locks `lockedPrice: cost`, rewrites `currentPlanned` moves (`lengthBand: lengthBandFor(currentPlanned)`), and inside the final commit transaction re-verifies `dive.plannedMoves === currentPlanned` (`dive-changed`), charges `lockedPrice`, and increments `versionCount` and `paidCredits`. There is no limit on rewrites and no `no-regenerations-left` refusal; `maxRegenerations` and `rewritesUsed` are no longer stored on the dive.
- **Toast ETA:** `pathDiveSecondsLeft(stage, movesToWrite)` uses the number of moves being written in this job (`plannedMoves` for initial/rewrite, `targetMoves - currentPlanned` for extend) rather than the full route length.

#### Scenario: Price locked at start is charged when ready even if midnight price change happens mid-run

- **WHEN** a verified consumer starts a `5`-move dive of a `12`-move path at `lockedPrice: 2` and the admin price changes to `3` while Anthropic is writing the plan
- **THEN** the final commit transaction charges `2` credits (not `3`), saves `dives/{diveId}` (`plannedMoves: 5`, `paidCredits: 2`) + `versions/1` (`5` moves), marks the full `12`-move path `dived: true` (`plannedMoves: 5`, `totalMoves: 12`, `totalTime: plan.totalTime`) in `keptPaths`, and sets `path_dive_jobs/current.status` to `'ready'`

#### Scenario: Extending writes only the new moves, charges the price gap, and becomes favourite

- **WHEN** a consumer with a `5`-of-`12`-move dive (`versionCount: 2`, `favouriteVersion: 2`) starts an extension to `12` moves at today's gap (`4 - 2 = 2` credits)
- **THEN** `callTrackedAi` sends moves `1..5` from Version 2 as context and asks only for moves `6..12`, stitches moves `1..5` and `6..12` into Version `3` (`plannedMoves: 12`, `extendedFrom: 5`), charges `2` credits only on ready, sets `favouriteVersion: 3`, and updates `plannedMoves: 12` and `totalTime` on the dive and `keptPaths`; a later rewrite then costs the full price of all `12` moves (`4` credits)

#### Scenario: A rewrite is charged the full price of the plan's moves

- **WHEN** a consumer with a `5`-move plan (`2` credits) asks for it again with `expectedCost: 2` and has `2` or more credits
- **THEN** the server locks `lockedPrice: 2`, writes all `5` moves again, and on ready charges `2` credits and saves the next version; with `expectedCost: 0` it is refused with HTTP `409` (`reason: 'price-changed'`, `cost: 2`), and with fewer than `2` credits with HTTP `402`, neither calling Anthropic

#### Scenario: AI error, timeout, invalid JSON, or stuck job past 300s results in failed with zero charge

- **WHEN** Anthropic returns 429/5xx, times out, returns malformed JSON or wrong move/action counts on an initial dive or extension, OR a `'writing'` job exceeds `PATH_DIVE_TIMEOUT_MS` before the next status/paths read
- **THEN** `path_dive_jobs/current` transitions to `status: 'failed'` (`errorReason: 'timed-out'` when expired), `creditsBalance` and `credit_ledger` remain untouched, and no dive version is saved

#### Scenario: Starting a second dive while one is writing is refused on the server

- **WHEN** `path_dive_jobs/current` has `status: 'writing'` within `PATH_DIVE_TIMEOUT_MS` and the consumer calls `POST /api/account/paths/dive` or `POST /api/account/paths/compare`
- **THEN** the server responds with HTTP `409` (`reason: 'dive-in-progress'`) without calling Anthropic or charging credits

#### Scenario: Pre-change 1-credit production plans count as fully planned

- **WHEN** the server reads an existing `dives/{diveId}` doc written without `plannedMoves`
- **THEN** it treats `plannedMoves` as `dive.socs.length` without migration or errors, and a rewrite of it costs the full price of the whole route

### Requirement: Real-stage cross-page dive progress toast and waiting notices

When `consumerAccountsEnabled` is `true` and a non-admin consumer is signed in, `app/layouts/default.vue` SHALL render `<ToastPathDive />` inside `<ClientOnly>` backed by `usePathDive()`, reading `GET /api/account/paths/dive/status` on load and polling while `status === 'writing'` (covering both `kind: 'dive'` path plans and `kind: 'compare'` detailed comparisons without a duplicate toast component or composable).

- Displays progress bar and rough time left driven strictly by real server-written stages (`reading_cv` → `checking_skills` → `writing_actions` → `checking_over`; the first stage worded as reading the jobs on the path(s), not a CV, unless the job doc's `usesCvProfile` is `true`), rough time left from measured stage times (`PATH_DIVE_STAGE_ETA_SECONDS` for dives, `PATH_COMPARE_STAGE_ETA_SECONDS` for comparisons), positioned bottom-right on desktop (`sm:`) and full-width bottom on phones above `CookieBanner.vue` (`z-[110]`, lifting clear when analytics consent is unanswered).
- Hiding while `'writing'` hides the toast locally without stopping the server job; on `'ready'`, shows `"Your plan is ready"` + `"See your plan"` (`/account/paths/plan/[id]`) for `kind: 'dive'`, or `"Your comparison is ready"` + `"See comparison"` (`/account/paths?compare=[id]`) for `kind: 'compare'`, until opened or closed (`POST /api/account/paths/dive/dismiss`); on `'failed'`, shows `"You haven't been charged"` + `"Try again"` (re-starting `POST /api/account/paths/dive` or `POST /api/account/paths/compare` for the same path/pair).
- When the user leaves and returns later, a finished plan or comparison that has not been dismissed waits on `/account` and `/account/paths` (`DiveNotice.vue`).

#### Scenario: Toast follows across pages through real stages and handles ready or failed retry

- **WHEN** a user starts a dive or detailed comparison on `/account/paths`, navigates to `/account` or `/salary/software-developer/uk` while `'writing'`, and the status doc transitions across real stages to `'ready'`
- **THEN** the toast updates across pages and displays `"Your plan is ready"` (`"See your plan"` → `/account/paths/plan/[id]`) for dives, or `"Your comparison is ready"` (`"See comparison"` → `/account/paths?compare=[id]`) for comparisons
- **AND WHEN** a dive or comparison transitions to `'failed'` and the user clicks `"Try again"`
- **THEN** the toast displays `"You haven't been charged"` and retries `POST /api/account/paths/dive` or `POST /api/account/paths/compare` for that path or pair

### Requirement: `"How do I get here?"` triggers across unlocked paths and Keep going hops

`ChosenPathPanel.vue`, `PathList.vue`, and `KeepGoing.vue` SHALL display `"How do I get here?"` on every unlocked path on screen — forwarding `prefixSteps` recursively through `KeepGoing.vue` so Keep going paths submit the **whole path** (`socs` from their starting job, never cut to 3 moves).

- On paths of `1–5` moves (every tree route, and Keep going chains of up to `5` moves), `DiveButton.vue` renders a single `"How do I get here?"` button showing `base` credits (`2 credits` by default) from `useConsumerCredits().toolCosts`.
- On paths of `6+` moves (Keep going chains), `DiveButton.vue` displays one choice per price step from `diveLengthOptions` (e.g. `"First 5 moves · 2 credits"`, `"First 10 moves · 3 credits"`, `"All 12 moves · 4 credits"`), defaulting to `5` moves, updating the `"How do I get here?"` button's credit badge as the user picks, and posting `{ socs, segmentLengths, plannedMoves, expectedCost }` to `POST /api/account/paths/dive`.
- While any dive is `'writing'`, its own path button reads `"Writing your plan…"` and every other path's button indicates `"Another plan is being written"` and stays disabled; ready paths display `"See your plan"`, and part-planned ready paths also note `"Planned: first {planned} of {total} moves"`.

#### Scenario: Keep going multi-hop path submits whole route and blocks concurrent dives

- **WHEN** an unlocked consumer expands `"Keep going"` from a 3-move path and opens a 3-move continuation (`6` moves total)
- **THEN** `DiveButton.vue` offers `"First 5 moves · 2 credits"` and `"All 6 moves · 3 credits"`, selecting `"First 5 moves"` posts all `6` SOCs from their starting job with `segmentLengths: [3, 3]` and `plannedMoves: 5` (`expectedCost: 2`) to `POST /api/account/paths/dive`, its button changes to `"Writing your plan…"`, and all other paths' buttons disable showing another plan is being written

#### Scenario: Route checks follow the segments, up to 15 moves

- **WHEN** a dive is posted with `segmentLengths` whose sum differs from `socs.length`, with more than `1 + KEEP_GOING_MAX_DEPTH` segments, with a segment longer than `PATH_MAX_MOVES`, with `plannedMoves` outside `1..socs.length` or not an offered length (e.g. `3` moves of an `8`-move route), or with a hop that isn't one of the previous end job's free paths
- **THEN** the server responds `400` without writing a job doc, calling the AI, or charging
- **AND WHEN** a valid route of the tree route plus `4` hops of `3` moves each (`15` moves) is posted
- **THEN** the dive starts

#### Scenario: A dived Keep going route is kept with its hop jobs' details

- **WHEN** a dive on a Keep going route (tree route `[3, …]` plus one hop, full or part-planned) completes
- **THEN** `path_unlocks/{socCode}.keptPaths` gains one `dived: true` entry whose steps are the tree route's steps followed by the hop's stored steps, whose `score` is the lower of the two segments' scores, which stores `segmentLengths`, `plannedMoves`, `totalMoves`, and the hop jobs' hard requirements, and `GET /api/account/paths` and the report show it with pay and hard requirements for every step

### Requirement: Path plan page (Version C), theme scales, focus promotion, and paid rewrites

`/account/paths/plan/[id]` (`app/pages/account/paths/plan/[id].vue`, `middleware: ['consumer-enabled', 'consumer']`, `noindex, nofollow`, alongside `app/pages/account/paths/index.vue`) SHALL render the **Version C** plan layout using `violet` (`50–950`) and `plum` (`50–950`) theme scales in `app/assets/css/main.css` (`Learn` = `violet`, `Practise` = `secondary`, `Lead` = `plum`, `Get seen` = `slate`, `white` on `600` and `700` on `50` passing contrast):

- **Focus move panel:** Banner-gradient header (`from-primary-600 via-primary-700 to-secondary-700` with translucent white circles), breadcrumb (`You now → …`, showing the whole route with unplanned moves visually muted), focus move title/rough time, and whole-path/planned `totalTime` + `"varies"` note folded in (`"Covers moves 1 to {planned} of {total}"` when part-planned); white `rounded-3xl shadow-sm` action cards with solid/gradient icon tiles, faint corner tint, `"Start here"` badge on action `0`, summary, 2–3 sentence detail, time, effort, and `skillGapsClosed` tags; warning-coloured `watchOuts` cards.
- **Later moves, unplanned moves & focus promotion:** Planned later moves sit after a divider on a `slate-100` panel showing summary lines only with a `"Show the full detail"` expander. Moves beyond `plan.moves.length` render clearly as `"Not planned yet"` (title, group, `"Not planned yet"` pill, zero actions). When the user updates their profile `socCode` to a move's job: if the next move is planned, it becomes the focus automatically; if they have reached or passed the last planned move on a part-planned path (`focusMoveIndexFor` returning `needsExtension: true`), the focus panel states they've reached the end of their plan so far and surfaces the `"Extend your plan"` offer.
- **Extend offer on part-planned paths:** Whenever `dive.plannedMoves < dive.steps.length`, the plan page displays `"Extend your plan"` with price-step target choices above `dive.plannedMoves` (showing exact gap prices at today's `toolCosts` via `extendDiveCostFor`, e.g. `"All 12 moves · 2 credits"`), posts `extend: true` to `POST /api/account/paths/dive` with `expectedCost`, handles `409 price-changed` (reloading `toolCosts` and showing the updated gap price) and `402` (`insufficient-credits`), and disables while any dive is `'writing'`.
- **End-job Climb the Ladder & bottom rewrite controls:** Coming-soon card linking to Climb the Ladder for the end job, and bottom controls for `"Write it again · {count} credits"` (the full price of the moves the plan covers at today's `toolCosts`, posted as `rewrite: true` with that `expectedCost`, with its own Top up link on a `402` and a new price shown on a `409`; no limit and no `rewritesLeft`), comparing versions (labelling earlier shorter versions with their move count and disallowing setting a version shorter than `dive.plannedMoves` as `"Favourite"` via both UI and `PATCH /api/account/paths/dive/[id]` `400`), and marking a full-length `"Favourite"`.

#### Scenario: Version C plan renders focus move, expands later moves, rewrites at its price, and advances focus

- **WHEN** a consumer opens `/account/paths/plan/[id]` for a full `2`-move plan
- **THEN** Move 1 renders in the Banner-gradient focus panel with `"Start here"` on action 1, warning watch-outs, later moves collapsed on `slate-100` behind `"Show the full detail"`, a coming-soon Climb the Ladder card for the end job, and `"Write it again · 2 credits"` at the bottom
- **AND WHEN** they rewrite once (`versionCount: 2`), mark Version 2 `"Favourite"`, and later update their profile `socCode` to Move 1's SOC
- **THEN** the rewrite costs `2` credits, Move 2 automatically becomes the focus move, and Version 2 is the default favourite
- **AND WHEN** they have fewer than `2` credits and ask for it again
- **THEN** the page says they don't have enough credits and offers Top up beside `"Write it again"`, and no version is added

#### Scenario: Part-planned path shows unplanned moves, prompts to extend at the last planned move, and extends smoothly

- **WHEN** a consumer opens `/account/paths/plan/[id]` for a `5`-of-`12`-move plan and later updates their profile `socCode` to Move 5's SOC
- **THEN** moves `6..12` render as `"Not planned yet"`, the focus panel shows they reached the end of their planned moves and prompts to extend, extending to `12` moves charges the gap (`2` credits), sets the new `12`-move version as favourite, prices `"Write it again"` at all `12` moves (`4` credits), and disables marking the older `5`-move version as favourite

### Requirement: Free two-path comparison view, A/B layout, three-way skill split, and deterministic `"In short"` summary

Once a user's tree is unlocked on `/account/paths`, they SHALL be able to compare any two concrete paths side by side (`PathComparePanel.vue` + `shared/utils/pathCompare.ts`) for free with no limit, no counter, and zero data stored or sent on the comparison itself.

- **Overlay & state preservation:** Opens as an accessible overlay panel (`role="dialog"`, `aria-modal="true"`, `Escape` and Close `×`) over `/account/paths`, and full screen on phones (`< 640px`). Closing it leaves `/account/paths` in its exact prior state (view mode, filters, web zoom/selection, open list rows, Keep going expansions).
- **Columns A (teal) and B (blue) on desktop and phone alike:** Path **A** uses teal (`primary-*` badge, subtle tint, border) and Path **B** uses blue (`secondary-*` badge, subtle tint, border) separated by a vertical divider on both desktop and `390px` phones. On phones, the two column headers (`A` / `B` badges, end job titles, and Swap controls) MUST stay sticky on screen while the comparison body scrolls.
- **Deterministic `"In short"` summary (`buildPathComparisonSummary`):** Displays 1–2 sentences at the top worked out purely from pay, skill counts, and hard requirements using complete i18n sentence descriptors (no concatenated English fragments, disambiguated with A/B side labels when both paths end at the same job title).
- **Pay section:** Displays each path's end typical pay, difference from their own salary (`formatGain`), and step-by-step pay and pay change (`formatPayChange`).
- **Skills to build (`pathUniqueSkillGaps`, `splitComparisonSkills`):** Displays each path's unique skill-gap count from `pathSkillGaps` (`shared/utils/skills.ts`) over merged tree + Keep going `essentialSkills`, followed by the skills split three ways (**Only A**, **Needed on both**, **Only B**), plus the honest CV/job-to-job note (`Add your CV` when unscored). When a step on either path has no listed skills (`noListedSkills`), notes that cleanly instead of reporting `0` skills.
- **Getting there:** Displays each path's rating label, move count, hard-requirement notices (`formatHardRequirementReason` with official source links, or none needed), and either the bought plan's rough `totalTime` (with `"See your plan"` link and part-planned note when applicable) or a trigger/link to plan the path at today's live `define_your_path_dive` price (`useConsumerCredits().costFor`).

#### Scenario: Free comparison renders A (teal) and B (blue), In short, pay, three-way skill split, and Getting there

- **WHEN** an unlocked UK or US consumer opens a free comparison between two paths `P1` and `P2`
- **THEN** `PathComparePanel.vue` opens as an overlay panel over `/account/paths` with zero server write, displaying Path **A** in teal (`primary`), Path **B** in blue (`secondary`), the vertical divider, the deterministic `"In short"` summary from i18n pieces, end and step pay in their currency (`£` / `$`), skill counts and the three-way split (`Only A`, `Needed on both`, `Only B`), and rating, moves, licences, and rough time or live-price plan link

#### Scenario: Phone viewport keeps A and B column headers sticky while scrolling

- **WHEN** an unlocked consumer opens the comparison at `390×844` on Chromium or Firefox and scrolls down to `"Getting there"`
- **THEN** the overlay panel fills the viewport, A (teal) and B (blue) render side by side, and both column headers (`A` and `B`) remain visible inside the viewport (`boundingBox().y >= 0`)

#### Scenario: Comparing across a tree route and a Keep going route merges skills and uses userPay

- **WHEN** an unlocked consumer compares a tree route against a Keep going route `P + K`
- **THEN** `PathComparePanel` evaluates the full joined route from their starting job (not just `K`), computes `gainOverUserPct` against their own `userPay` (not `basePay`), merges `KeepGoing` `essentialSkills` via `mergeEssentialSkills` so hop steps show real skill gaps, and never passes non-tree hop SOCs to `GET /api/account/paths/pay`

### Requirement: Compare buttons across unlocked paths and swap picker

Every unlocked path on `/account/paths` MUST expose a **Compare** button (`data-testid="path-compare"`):

- **Where it appears:** expanded unlocked rows in `PathList.vue` (List view, `#paths-selected` under `PathWeb.vue`, and nested `KeepGoing.vue` routes with full `prefixSteps` and `segmentLengths`), and on the saved `ChosenPathPanel.vue` (when `unlocked` and `saved`). Never shown before unlock or on `/account/reports/[id]`.
- **Initial sides:** clicking **Compare** on a path `P` opens against `chosenPath` first (`chosenPath` on **A**, `P` on **B**). When there is no `chosenPath`, or when `P` IS `chosenPath` (or clicked from `ChosenPathPanel.vue`), `P` opens on **A** and **B** starts empty, prompting the user to pick the second path via the swap picker (`PathCompareSwapPicker.vue`).
- **Swap picker (`PathCompareSwapPicker.vue`):** clicking **Swap** on either side (or **Pick a path** on empty B) lets the user choose from:
  1. any kept path (including `chosenPath` and `extraKeptPaths` from Keep going), excluding the path currently on the other side; or
  2. any path in `unlocked.tree.r` found via an instant client-side job search (`tree.j` title and group title), fetching missing regional pay via `GET /api/account/paths/pay` (`loadPays` for tree SOCs only) on selection.

#### Scenario: Compare opens from list rows, web selection, Keep going, and chosen path

- **WHEN** an unlocked consumer clicks **Compare** from a List row, from `#paths-selected` after tapping a node in `PathWeb.vue`, from a `KeepGoing.vue` continuation, or from `ChosenPathPanel.vue`
- **THEN** the comparison opens against their `chosenPath` when one is saved (or prompts to pick Side B when none is saved or when comparing from `chosenPath`)
- **AND WHEN** they close the panel
- **THEN** `/account/paths` keeps the exact view mode, filters, web selection, and expanded rows as before

#### Scenario: Swapping either side via kept paths or tree job search updates the comparison live

- **WHEN** a user clicks **Swap** on Side A or Side B in `PathComparePanel.vue`, selects a kept path or searches by job title (e.g. `"director"`) in `PathCompareSwapPicker.vue`, and picks a route
- **THEN** that column updates immediately (fetching `GET /api/account/paths/pay` only for unpriced tree SOCs in the picked route), `"In short"`, pay, three-way skill split, and `"Getting there"` recompute live, and the path on the other side cannot be picked as its own twin

### Requirement: Detailed AI path comparison (Sonnet 5.5, 1 credit, unlimited paid rewrites, canonical reopening)

The server SHALL expose `POST /api/account/paths/compare`, `GET /api/account/paths/compare/[id]`, and `PATCH /api/account/paths/compare/[id]` (all behind `requireConsumerAccountsEnabled()`, `requireConsumer`, per-IP/per-user rate limits, `Cache-Control: private, no-store`, and `process.env.E2E === 'true'` Firestore write skip per `CODE_STANDARDS.md` §10), using the generalised `pathDive.ts` / `pathDiveStore.ts` background job pipeline (`kind: 'compare'`, `path_dive_jobs/current`).

- **Comparison offer & saved reopening (`PathComparePanel.vue`):**
  - When no saved detailed comparison exists for the canonical pair `{A, B}`, displays `"Want a detailed comparison summary?"` with `"Compare in detail · 1 credit"` (using live `costFor('define_your_path_compare')`), showing `"You need {count} credit"` + `"Top up"` linking to `/account/credits?returnTo=/account/paths#buy` when short, email-verification prompt when unverified, and `"Another plan or comparison is being written"` when `job.status === 'writing'`.
  - When a saved comparison exists for `{A, B}` (in **either** A/B or B/A order), opening the pair fetches `GET /api/account/paths/compare/[id]` (one doc + versions read) and displays it at **no cost**, orienting `betterFit` (`'a' ↔ 'b'`) and `pathA ↔ pathB` cleanly via `orientComparisonResult` to match the columns currently on screen.
- **Validation, privacy, Sonnet 5.5 call & strict shape (`parsePathCompareResult`):**
  - Validates both routes (`socsA`, `segmentLengthsA`, `socsB`, `segmentLengthsB`) against `tree.r` and Keep going `paths.free`, rejecting self-comparison (`routeKey(socsA) === routeKey(socsB)`), invalid routes (`400`), or locked trees (`403` `'paths-locked'`).
  - Resolves `cost = await getToolCreditCost('define_your_path_compare')` once at start, refuses `isPriceAboveExpected(cost, expectedCost)` with HTTP `409` (`reason: 'price-changed'`, `{ cost }`), and verifies balance `>= cost` (`402` `'insufficient-credits'`).
  - Strips personal details via `anonymisedDiveProfile` (only when `aiProfileConsentAt` is set; zero name, employers, or personal salary). Calls `callTrackedAi` (`define_your_path_compare`, `depth: 'base'`, `claude-sonnet-5-5`, `buildPathComparePrompt`, `PATH_COMPARE_SCHEMA`).
  - Rejects invalid JSON/schema or any missing field via `parsePathCompareResult` (`betterFit`, `verdictHeadline`, `verdictDetail`, `pathA` & `pathB` `{ tradeOffs, risksAndChecks }`, never first steps) as `'failed'` with **zero** credit charge.
- **Commit transaction:** Only inside the final transaction on `'ready'` charges `lockedPrice` via `writeCreditSpend`, writes `comparisons/{compareId}` + `versions/{n}`, adds/upgrades **both** paths (`routeA` and `routeB`) in `path_unlocks/{socCode}.keptPaths` with `compared: true` outside `MAX_KEPT_PATHS = 5`, updates `keptComparisons`, touches `reports/path_{socCode}.updatedAt` (creating it if `free_from_tree`), and sets `path_dive_jobs/current.status` to `'ready'`.
- **Paid rewrites & favourite version:** `"Write it again · 1 credit"` (`rewrite: true`, priced at today's `getToolCreditCost('define_your_path_compare')` with `expectedCost` `409` and `402` checks, **no limit** on rewrites) appends a new version (`versionCount + 1`) while keeping all earlier versions. `PATCH /api/account/paths/compare/[id]` updates `favouriteVersion` (`400` if out of range) for both the comparison panel and the Define Your Path report.

#### Scenario: Buying a detailed comparison charges 1 credit on ready, keeps both paths outside 5, and reopens free in either order

- **WHEN** a verified consumer with `5` free-kept paths compares `(P6, P7)` and clicks `"Compare in detail · 1 credit"`
- **THEN** `POST /api/account/paths/compare` returns `202`, runs Sonnet 5.5 via `callTrackedAi`, charges `1` credit on commit (`409` / `402` / provider failure / invalid output charge `0`), stores `comparisons/{compareId}` + `versions/1`, marks both `P6` and `P7` `compared: true` in `keptPaths` while keeping `keptCount` at `5`, and displays the verdict, trade-offs, and risks in `PathComparePanel.vue`
- **AND WHEN** they later compare `(P7, P6)` in reversed order
- **THEN** `PathComparePanel.vue` loads `GET /api/account/paths/compare/[id]` at zero cost and orients `betterFit`, `pathA`, and `pathB` to match `(P7, P6)`

#### Scenario: Paid rewrites keep earlier versions with no limit and favourite version updates cleanly

- **WHEN** a consumer with a saved comparison clicks `"Write it again · 1 credit"` three times and marks Version `2` as favourite
- **THEN** each rewrite costs `1` credit (`expectedCost` checked, `409` on price rise, `402` when short), all `4` versions remain readable, and `PATCH /api/account/paths/compare/[id]` sets `favouriteVersion: 2`

### Requirement: Grouped paths web and list by rating and job family

When `unlocked === true` on `/account/paths` and `families` is non-empty (both UK and US behind `consumerAccountsEnabled` and `usAccountsEnabled`), the page SHALL display the user's passing routes grouped into spaced areas by **suitability rating** (`pathLabelOf(route.sc)`, reusing the exact rating shown on rows) and **end-job family** (`minorGroupCodeOf(route.s.at(-1)!)`) using one shared pure helper (`shared/utils/pathGroups.ts`) across the web, the list, and the group navigation bar, while leaving free users (`unlocked: false`) on today's single `5`-path web unchanged.

- **Three groups and per-family areas:**
  - **Most suited (`strong`):** every passing `strong` route, split into one area per end-job minor group, using primary teal for both the parent group area and every family area inside it.
  - **Alternative paths (`good`):** every passing `good` route, split into one area per end-job minor group; parent group area uses slate, and each family area uses its fixed palette colour from `PATH_FAMILY_COLOURS` via `generateColorScale(seed)` (`shared/utils/color.ts`) with the map's `700` hex as title text (`>= 4.5:1`), `scale['50']` as background tint, and `scale['300']` dashed border (never adding static scales to `main.css`; unmapped codes fall back to `'stone'`).
  - **Less likely but possible (`possible`):** every passing `possible` route, split into one area per end-job minor group; parent group area uses amber (`warning`), and each family area uses its fixed palette colour from `PATH_FAMILY_COLOURS` the same way.
  - Each family area title names both its fit and its official minor-group family in sentence case (`formatFamilyName`, e.g. `"MOST SUITED · Finance professionals"`, `"ALTERNATIVE · Functional managers and directors"`, `"LESS LIKELY BUT POSSIBLE · Legal professionals"`), so colour is never the only cue.
  - Within each group, family areas are ordered by their best-ranked route; empty areas and empty groups are hidden.
- **One Vue Flow canvas with spaced areas, opening fit, and `<nav>` jump list (`PathWeb.vue`):**
  - Renders all non-empty parent groups and child family areas inside the one existing `<VueFlow>` canvas with generous spacing between family areas and between groups; desktop stacks the parent groups top to bottom (`Most suited`, `Alternative paths`, `Less likely but possible`) with family areas in wrapping rows of up to `3` inside each group, and phones stack all areas in one column (`direction === 'down'`).
  - Each family area draws its routes in full from its own `"You now"` node through moves `1`–`3` (so an intermediate job may appear in multiple areas as its own node), opening with its top `5` routes (`PATH_AREA_FIRST_ROUTES`) and its own `"Show all N"` / `"Top 5"` toggle (always including any saved `chosenPath` in its area).
  - Opens fitted to the first non-empty group (`Most suited`, or the first available group when there are no `strong` routes) via `fitBounds(firstGroup.bounds)` while preserving `fitOnceMeasured` (`PR #267`). Per-area `"Show all N"` toggles update nodes in place without jumping the viewport back to `Most suited`.
  - Above the web, renders an accessible `<nav>` with working buttons (`>= 44px` touch target) for each non-empty group and its route count that jump the view (`fitBounds`) to that group area, plus a note when filters hide family areas.
- **Filters, multi-area tapping, choosing, and List view:**
  - `PathFilters.vue` applies across all groups and family areas; areas emptied by filters hide and the `<nav>` reports how many family areas are hidden by filters.
  - Tapping a job box highlights every route through that job in every area where it appears, dims non-matching boxes/edges across the canvas, and lists all matching routes in `#paths-selected` labelled with each route's area title (`fit · family`).
  - Choosing a path move by move, `"Your chosen path"`, kept paths, and `PathComparePanel.vue` continue working across the grouped canvas.
  - `PathList.vue` mirrors the exact same group (`<h3>`) and family (`<h4>`) headings, under the explorer card's `<h2>`,, order, top `5` per area, and per-area `"Show all N"` toggles as the screen-reader view.
- **Pre-re-import fallback:** When `unlocked === true` and `families` is empty (`{}`), `/account/paths` falls back cleanly to today's single web (`PATH_WEB_FALLBACK_ROUTES = 25` + single `"Show all"` toggle) and 20-at-a-time list without errors.

#### Scenario: Unlocked web opens on Most suited, jumps via group nav, and expands one area

- **WHEN** an unlocked UK or US consumer with `strong`, `good`, and `possible` routes opens `/account/paths`
- **THEN** the web opens fitted to the `Most suited` parent area with primary teal family areas, `Alternative paths` (slate parent) and `Less likely but possible` (amber parent) hold per-family dashed areas coloured by `PATH_FAMILY_COLOURS` with `>= 4.5:1` title contrast, each area opens with up to `5` routes, clicking a group in the `<nav>` jumps the view to that group area, and clicking `"Show all N"` inside an area expands only that area's routes without resetting the viewport to `Most suited`

#### Scenario: Missing Strong routes opens on the first non-empty group and filters hide empty areas

- **WHEN** an unlocked tree has zero `strong` routes (or active filters empty `Most suited` and `2` family areas)
- **THEN** the `Most suited` parent area and emptied family areas are hidden, the web opens fitted to the first remaining group (`Alternative paths`), and the `<nav>` omits the empty group and states how many family areas are hidden by filters

#### Scenario: Tapping a job highlights routes in multiple areas and shows area labels beside the web

- **WHEN** a user taps a job box appearing in two family areas
- **THEN** both boxes and their routes light up across both areas while unrelated nodes dim, and `#paths-selected` lists the matching routes from both areas with each row labelled by its `"FIT · Family"` area name

#### Scenario: List view mirrors groups, families, top 5, and Show all N across desktop and phone

- **WHEN** an unlocked consumer switches to **List** on desktop (`1280px`) or opens the web on a phone (`390px`)
- **THEN** **List** renders matching `<h3>` group headings and `<h4>` family headings in the same order with top `5` rows and per-area `"Show all N"` toggles, and on a phone the web stacks all group and family areas vertically in the one canvas

#### Scenario: Free users and pre-re-import unlocked docs fall back to single web cleanly

- **WHEN** a free consumer (`unlocked: false`) opens `/account/paths` OR an unlocked consumer loads a response with `families: {}`
- **THEN** the free consumer sees today's single `5`-path web unchanged, and the pre-re-import unlocked consumer sees today's single `25`-route web cleanly without errors
