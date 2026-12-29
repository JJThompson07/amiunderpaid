<!-- cspell:ignore esco onet -->

## ADDED Requirements

### Requirement: Authenticated `GET /api/account/paths` endpoint returning only free 5 paths and counts

`GET /api/account/paths` SHALL enforce `requireConsumerAccountsEnabled()`, `pathsRead` (`60/min`), `requireConsumer`, and `Cache-Control: private, no-store`, reading only `consumer_accounts/{uid}`, `1` cached job doc (`getSocSkills`), and `typicalPaysFor` for the distinct free-5 step SOCs (zero Reed/Jooble calls, zero live link traversal). It MUST never send locked paths and MUST handle `missing_job_group`, `coming_soon`, US umbrella sources, `no_links`, and missing user/step pay.

#### Scenario: Signed-in UK or US consumer receives 5 rated paths with regional pay and locked counts

- **WHEN** `consumerAccountsEnabled` is `true` (and `usAccountsEnabled` is `true` for US) and a signed-in consumer with a matched job group calls `GET /api/account/paths`
- **THEN** the server reads `1` cached `SocSkillsDoc` for `account.socCode`, fetches regional official `typicalPaysFor` for only the distinct step SOCs in `paths.free`, computes `gainOverUserPct` against their `resolveWorkComparisonSalary` (or `null` if no salary), and returns `status: 'ready'` with up to `5` paths, `moreRoutes`, and `moreEndJobs` and zero locked routes in the payload

#### Scenario: US umbrella job group returns leaf-only steps; no-links job returns `no_links`

- **WHEN** a US consumer with an umbrella `socCode` carrying outgoing links (`15-1250`) calls `GET /api/account/paths`
- **THEN** it returns `status: 'ready'` with non-umbrella leaf steps (`isUmbrella` groups never appear as any step)
- **AND WHEN** a consumer has a job with `links: []` (`5443`, `2463`, `00-0000`) or no precomputed `paths`
- **THEN** it returns `{ status: 'no_links', country, jobGroupTitle }`

#### Scenario: Unauthenticated, switch-off, or server-failure requests return opaque errors

- **WHEN** `consumerAccountsEnabled` is `false`, the Bearer token is invalid, or Firestore fails
- **THEN** `GET /api/account/paths` returns HTTP `404`, `401`, or an opaque `503` without revealing internal details

### Requirement: Free `/account/paths` page, reusable `PathList` component, locked preview, and no-links state

`/account/paths` (`consumer-enabled`, `consumer`, `noindex, nofollow`) SHALL render the `AccountPathsPathList` list (for Phase 6c reuse), `AccountPathsLockedPanel`, or the `no_links` state. `PathList` MUST show labels, reason lines, pay-shaded steps (`You now` to max free pay), shortened `> 3`-move rows, CSS-grid expand (`aria-expanded`, first open, one at a time, reduced motion), and `en-GB`/`en-US` i18n (`[JOSH_WORDING: ...]`, `{'@'}`).

#### Scenario: Expandable ranked list opens one row at a time with CSS grid, pay shading, and arrows

- **WHEN** a signed-in user opens `/account/paths` with `status: 'ready'`
- **THEN** row `0` starts expanded (`aria-expanded="true"`), rows `1`–`4` start collapsed (`aria-expanded="false"`), clicking row `1` opens row `1` and collapses row `0`, expanded steps flow from `"You now"` (`account.jobTitle` + user pay) through each move with title, small group name, regional pay, step-on-step change, and pay shading up to the highest-paid free step, and routes longer than `3` moves shorten their collapsed line to `first → +N more → end`

#### Scenario: Blurred locked panel shows counts with no unlock button and no locked route data

- **WHEN** `moreRoutes > 0` on `/account/paths`
- **THEN** `AccountPathsLockedPanel` renders blurred placeholder rows, the count (`"{routes} more paths, to {jobs} different jobs"`), and `"Unlock all paths – coming soon"` with no button and no locked job names in the DOM

#### Scenario: No-links state shows honest note and CV skills link with no tree

- **WHEN** `/account/paths` receives `status: 'no_links'`
- **THEN** it displays the honest note that the job's skills are too specialised to map yet and skills are added over time, plus a link to `/account/profile` to keep CV skills up to date (without promising paths today or mentioning CV skill learning), and renders neither `PathList` nor `LockedPanel`

## MODIFIED Requirements

### Requirement: 4a dashboard layout, feature switch, and UK-only gating on `/account`

When `consumerAccountsEnabled` is `true` and the signed-in consumer (`country: 'uk'`, or `'usa'` when `usAccountsEnabled` is `true`) has a verified or unverified account with a saved `displayName` and a complete profile (`salary`, `jobTitle`, `socCode`, `matchedRole`, `location`), `/account` MUST render the dashboard inside `AccountPageShell` in strict top-to-bottom order (stacking in the same order below `900px`):

1. **Greeting and `"Here's how we see you"` banner** (`"Hi, {name}"`, Account settings, Sign out): when a career profile (`latestVersion`) exists, shows the `"Here's how we see you"` badge, the matched job group and experience band (band only when no role has a matched job group), and three headline metrics (`CV score`, `Effective years` to 1 decimal place, and `Skills` count). Before a career profile exists, shows a prompt with `"Upload a CV"` (`/account/cv`) and `"Fill it in myself"` (`/account/profile?mode=manual`). While versions are loading, shows a loading indicator rather than flashing the no-career-profile prompt.
2. **Salary update nudge strip (conditional):** directly beneath the banner, shown ONLY when `evaluateSalaryNudge` returns `due: true` (12+ calendar months since the last salary entry or a different current role in `latestVersion`), allowing the user to type and save a new salary, press `"It hasn't changed"`, or dismiss (`×`). The strip MUST NOT be decided until salary history has loaded and the career profile versions have finished loading or failed, so it never appears, disappears or changes reason as the requests complete; when the versions fail, only the 12-month reason can apply, and when salary history fails, no strip is shown.
3. **CV score and Your pay** side by side (`min-[900px]:grid-cols-2`).
4. **How far your pay goes** card (`AccountDashboardMoneyCard`), directly after `"Your pay"`, linking to `/account/living`.
5. **Quick questions** on its own full-width row, omitted completely when no open quick questions exist or when the latest version is unscored.
6. **Your profile and Your CVs** side by side (`min-[900px]:grid-cols-5`, 3/5 and 2/5).
7. **Your next move** (`min-[900px]:grid-cols-2 lg:grid-cols-4` when `"Define Your Path"` is shown, `min-[900px]:grid-cols-3` otherwise).
8. **Other roles for you** (`AccountDashboardOtherRolesCard`), directly after `"Your next move"` when `profile.socCode` is present (and `profile.country === 'uk' || usAccountsOn`).
9. **Your progress card:** a compact card after `"Other roles for you"` showing `"View your progress"` linking to `/account/progress` and miniature ECharts line charts (`CV score` and `Salary`) side by side (`min-[900px]:grid-cols-2`, stacked below `900px`). Each miniature chart displays its title (`"CV score"` or `"Salary"`), change since the first plotted point beside it, and point labels with their figure and version or `en-GB` date underneath — without y-axis scales, rules-change markers, or notes. Any chart with fewer than `2` points is omitted; if neither has `2` points, a single line explains that progress builds as they update.
10. **Your reports card:** a compact card after `"Your progress"` loading `GET /api/account/reports` independently, showing the newest report (tool badge, title/score, date, Shared/Private pill, direct link to `/account/reports/[id]`) or an empty prompt, and `"All reports"` linking to `/account/reports`.

When `consumerAccountsEnabled` is `true`, opening `/account` with a verified email MUST also ensure the consumer's `10` one-time welcome credits have been checked/granted (including for pre-5a accounts) so the site header's credits pill reflects the current balance. When `consumerAccountsEnabled` is `false`, `/account`, `/account/paths`, `/account/living`, `/account/progress`, `/account/credits`, `/account/reports*`, `/r/*`, `GET /api/account/pay`, `GET /api/account/paths`, `GET /api/account/other-roles`, `GET /api/account/money-and-place`, `GET/POST /api/account/salary-history`, `POST /api/account/salary-nudge/dismiss`, `/api/account/credits*`, `/api/account/reports*`, and `/api/reports/public/*` MUST respond with HTTP 404. The `/account` dashboard body (`AccountPageShell`) MUST NOT render any buy-credits section, Phase 7–8 tool cards (`Climb the Ladder`, `Make Your Case`), full career timeline, or full history list. All visible strings MUST come from i18n (`en-GB` and `en-US`), with unapproved copy marked `[JOSH_WORDING: ...]`.

**US accounts (10a):** `/account` MUST drop hardcoded `country: 'uk'` page metadata so `domain-routing.global.ts` sets `en-US` on `www.amiunderpaid.com` and `en-GB` on `www.amiunderpaid.co.uk` while keeping `middleware: ['consumer-enabled', 'consumer']` and `AccountPageShell`. For complete US and UK profiles, `/account` renders the same dashboard card order, displays dual matched roles (`socCode` and `homeSocCode`) and paid + home-currency gross in `"Your profile"` when countries differ, and builds `"Check your pay"` with `profile.country`.

#### Scenario: Signed-in consumer with a career profile sees the full 4a dashboard

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK consumer with a complete profile and a scored career profile opens `/account`
- **THEN** `/account` renders the `"Here's how we see you"` banner (with job group, band, CV score, effective years, and skills count), the conditional salary nudge strip if due, CV score and Your pay side by side, `"How far your pay goes"`, Quick questions (if open), compact Your profile and Your CVs side by side, Your next move (`Improve your CV score`, `Check your pay in full`, `Define Your Path`, and `Jobs that match you`), `"Other roles for you"`, `"Your progress"`, and `"Your reports"`, with the credits pill in the site header and zero buy-credits UI, Phase 7–8 tool cards, career timeline, or full history list inside `AccountPageShell`

#### Scenario: Pre-5a verified consumer receives welcome credits on dashboard visit

- **WHEN** a verified consumer whose account existed before 5a opens `/account`
- **THEN** the `10` welcome credits are granted once via `GET /api/account/credits` and the site header pill displays `10` credits linking to `/account/credits`

#### Scenario: Signed-in consumer without a career profile sees upload and manual entry prompts

- **WHEN** a signed-in UK consumer with a complete profile and zero saved career profile versions opens `/account`
- **THEN** both the banner and the CV score card prompt them with `"Upload a CV"` (`/account/cv`) and `"Fill it in myself"` (`/account/profile?mode=manual`), the Quick questions row is hidden, `"Your profile"` omits the career-profile strip, `"Your next move"` offers `"Get your free CV score"` alongside `"Check your pay in full"`, `"Define Your Path"`, and `"Jobs that match you"`, `"Other roles for you"` renders after `"Your next move"`, `"Your progress"` renders after `"Other roles for you"`, and `"Your reports"` renders after `"Your progress"`

#### Scenario: The nudge waits for both salary history and the career profile

- **WHEN** salary history loads before the career profile versions on `/account`, and the latest salary entry is 2 months old with a different career profile current role
- **THEN** no nudge strip renders until the versions have loaded, and it then renders once with the new-role wording
- **AND WHEN** the versions request fails instead
- **THEN** the strip shows only if the latest salary entry is 12 or more months old, with the yearly wording

#### Scenario: Signed-in consumer with a career profile and due nudge sees the 4b dashboard additions

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK consumer with a complete profile, 3 scored career profile versions, 3 salary entries, and a due salary nudge opens `/account`
- **THEN** `/account` renders the Banner, the slim `"Is £... still your salary?"` nudge strip directly under it, Score | Pay, `"How far your pay goes"`, Quick questions (if open), Profile | CVs, Your next move, `"Other roles for you"`, `"Your progress"` with both miniature charts and `"View your progress"` linking to `/account/progress`, and `"Your reports"` linking to `/account/reports`, with zero buy-credits UI, Phase 7–8 tool cards, career timeline, or history list inside `AccountPageShell`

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
- **THEN** `/account/paths` and `GET /api/account/paths` return HTTP 404

#### Scenario: US consumer views dashboard on amiunderpaid.com

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and a complete US consumer (`country: 'usa'`, California, `$142,000`) opens `/account` on `amiunderpaid.com`
- **THEN** `/account` renders in `en-US`, displays `$142,000`, `"US SOC 15-1252"`, `"Your pay"` in `$`, `"How far your pay goes"`, `"Define Your Path"`, and `"Other roles for you"` in `$`

### Requirement: Your next move live actions and Jobs that match you coming-soon card

Under `"Your next move"`, `/account` MUST display only live actions plus one coming-soon card:

1. **CV score action:** `"Improve your CV score"` linking to `/account/profile` with remaining monthly scored saves (`CV_SCORE_MONTHLY_CAP - used`) when scored or a previous score exists (or `"Get your free CV score"` linking to `/account/score` when `consent_required`, or `/account/cv` before a career profile exists).
2. **`"Check your pay in full"`** linking via `buildConsumerSalaryRoute` to the full UK/US salary results page (which keeps live job adverts).
3. **`"Define Your Path"`** linking to `/account/paths` whenever `profile.socCode` is present and `(profile.country === 'uk' || usAccountsOn)`.
4. **`"Jobs that match you"`** static card marked `"Coming soon"`, with no opt-in checkbox and storing nothing in Firestore.

#### Scenario: Coming-soon matched-jobs card renders cleanly without opt-in state

- **WHEN** a signed-in consumer with a complete profile opens `/account`
- **THEN** `"Your next move"` renders `"Improve your CV score"` (or `"Get your free CV score"`), `"Check your pay in full"`, and `"Jobs that match you"` with a `"Coming soon"` badge, no checkbox, and no profile/API write

#### Scenario: Define Your Path card renders in Your next move for matched UK and US profiles

- **WHEN** a signed-in consumer with a complete profile (`socCode` present, UK or US with `usAccountsEnabled: true`) opens `/account`
- **THEN** `"Your next move"` also renders `"Define Your Path"` linking to `/account/paths`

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
