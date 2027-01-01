<!-- cspell:ignore testid testids dialog popstate -->

## MODIFIED Requirements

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

### Requirement: Free `/account/paths` page, reusable `PathList` component, locked preview, and no-links state

`/account/paths` (`consumer-enabled`, `consumer`, `noindex, nofollow`) SHALL organise its layout into clean titled sections (`Your chosen path`, `Narrow it down` filters, and the Web/List paths explorer) while providing a **Web / List** view switch (`aria-pressed`, defaulting to **Web** on every screen and remembering the last choice in `localStorage`, with **List** remaining the screen-reader view) for both UK and US accounts (`usAccountsEnabled`), using only `GET /api/account/paths` (`CareerPathsResponse`) with zero new endpoints or locked data reaching the browser.

- **Interactive web (`AccountPathsPathWeb` inside `<ClientOnly>`):**
  - Renders deduplicated job boxes (`'${move}:${soc}'`) arranged in columns by move (`"You now"`, then moves `1`–`3`) using pure deterministic layout coordinates in `app/helpers/pathsView.ts`: **Across** (left to right) always on desktop; **Down** (default) or **Across** on phones via an in-web switch (`aria-pressed`, remembered in `localStorage`).
  - Boxes are native `<button type="button">` elements whose accessible names include the move, full title, full group, and typical pay/gain, with visible `focus-visible` focus rings and keyboard navigation. Visually, title and group each use `line-clamp-2` inside boxes sized for two lines of each plus pay (with pay and gain on separate lines in phone Down mode) so zero text overflows at `390px` phone width even for the longest UK and US titles and groups. Boxes are shaded via `payShadeLevel` / `maxFreePathPay` / `PATH_SHADES`.
  - Lines are soft Bezier curves entering and leaving level with the direction: **solid** for close moves (`overlap >= CLOSE_OVERLAP`, `0.30`) and **dashed** for bigger changes, with a key matching `PathList`'s step wording.
  - Drag and pinch-zoom work on phones; mouse drag, zoom in/out/fit buttons, trackpad pinch, and `Ctrl`+scroll work on desktop while plain wheel scrolling still scrolls the page; Ctrl+scroll and pinch zoom only the web, never the page; single boxes cannot be dragged (`nodesDraggable: false`); the web sits in a fixed-height box (about two-thirds of the screen) so the page always scrolls past it; it opens fitted on desktop and, on phones, at the fitted zoom or 60%, whichever is larger, centred on `"You now"` (`Fit` shows the whole web); respects `prefers-reduced-motion`.
  - **Tap a job:** highlights every free route through that box, fades the rest, and renders those matching routes in `AccountPathsPathList` (`paths-selected`) **beside the web** on desktop (`min-[1024px]:`) and below the web on narrower/phone screens with row `0` open (`openIndex` resetting whenever the displayed rows change). Tapping `"You now"` or empty space clears the selection.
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
