<!-- cspell:ignore testid testids dialog -->

## ADDED Requirements

### Requirement: Consumer account side menu in `AccountPageShell`

Every signed-in consumer account page (`app/pages/account/**` excluding `login.vue` and `signup.vue`) SHALL render a shared side navigation menu inside `AccountPageShell` (`app/components/Account/PageShell.vue` + `app/components/Account/SideMenu.vue`), driven by the single page/group list in `app/helpers/accountNav.ts` (never duplicated per page or in a separate Nuxt layout).

- **Groups and items:** five groups in order — **Home** (`Dashboard` `/account`), **You** (`Career profile` `/account/profile`, `My CVs` `/account/cvs`, `CV score` `/account/score`), **Your money** (`Living costs` `/account/living`, `Regions` `/account/regions`), **Your future** (`Define Your Path` `/account/paths`, `Progress` `/account/progress`), **Reports & credits** (`Reports` `/account/reports`, `Credits` `/account/credits`) — plus **Settings** (`/account/settings`) and **Sign out** (signing out and navigating to `/account/login`, with its own `data-testid="account-nav-sign-out"`) separated at the bottom.
- **Top summary without extra requests:** displays the user's display name (from already-loaded `useConsumerAccount().profile` or Firebase Auth `useCurrentUser().displayName`, making zero new `GET /api/account` read) and live credits balance (reusing `useConsumerCredits().balance` shared with `HeaderLinks.vue`; the header credits pill stays, and loading on phones where `HeaderLinks.vue` is collapsed inside the site menu reuses `inFlight` deduplication without a second request on desktop).
- **Current page marking (`aria-current="page"`):** marks the matching menu item (`aria-current="page"`), including nested child routes: `/account/cv` and `/account/cvs?cv=<id>` mark `My CVs`, `/account/paths/plan/[id]` marks `Define Your Path`, and `/account/reports/[id]` marks `Reports`.
- **Desktop and phone behaviour:** on desktop (`min-[900px]:`), renders as a non-sticky left column beside the page content. Below `900px`, folds into a menu button (`aria-expanded`, `aria-controls`) that opens the same menu as a left-side dialog panel (`role="dialog"`, `aria-modal="true"`), moves focus into the panel, traps focus inside while open, closes on `Escape`, close button, outside tap, and page selection, and returns focus to the menu button on close.
- **`usAccountsEnabled` and country gating:** `Define Your Path` follows `profile.country !== 'usa' || usAccountsOn`; `Living costs` and `Regions` (and the `Your money` group when both are hidden) follow `homeCountryOf(profile) !== 'usa' || usAccountsOn`.
- **Accessibility & contrast:** rendered inside `<nav aria-label>`, touch targets at least `44px` (`min-h-11`), text contrast at least `4.5:1` (active state uses `bg-primary-50 text-primary-800` or `bg-primary-700 text-white`), zero new server routes, and zero new Firestore reads or writes on page load.

#### Scenario: Side menu renders groups, top summary without duplicate credits call, and marks nested current items

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in consumer opens `/account`, `/account/cv`, `/account/paths/plan/dive-1`, or `/account/reports/cv_score` at `1280px` wide
- **THEN** the non-sticky left column renders the 5 groups, Settings, Sign out, display name, and credits balance without issuing a second `GET /api/account/credits` request alongside `HeaderLinks.vue`, marks the corresponding menu item (`Dashboard`, `My CVs`, `Define Your Path`, or `Reports`) with `aria-current="page"`, and omits the side menu on `/account/login` and `/account/signup`

#### Scenario: Phone menu button opens focus-trapped drawer and closes cleanly with focus return

- **WHEN** a signed-in consumer views an account page at `390px` wide, opens the menu button (`aria-expanded`), tabs through links, and closes via `Escape`, the close button, outside tap, or picking a page
- **THEN** the drawer opens from the left, moves focus into the drawer and traps `Tab`/`Shift+Tab` while open, closes on all four triggers, and returns focus to the menu button on `Escape`, close button, or outside tap

#### Scenario: US switch off hides US-gated items on a US profile

- **WHEN** `usAccountsEnabled` is `false` and a profile has `country: 'usa'` (and `homeCountryOf(profile) === 'usa'`)
- **THEN** `Define Your Path`, `Living costs`, `Regions`, and the `Your money` group are omitted from the side menu, while `usAccountsEnabled: true` shows all 5 groups

### Requirement: Account breadcrumbs replacing page-level back links

Every signed-in page below `/account` SHALL display a `<nav aria-label>` breadcrumb trail driven by the single list in `app/helpers/accountNav.ts` (with `aria-current="page"` on the final crumb and `>= 44px` touch targets on links), while `/account` itself displays no breadcrumbs.

- **Structure:** `Account` (linking to `/account`) › optional group name (plain text, omitted for `Settings`) › page title (linking to the page when a nested child or dynamic item follows) › optional nested/dynamic end crumb (`Upload a CV` on `/account/cv`, saved CV name on `/account/cvs?cv=<id>`, report title on `/account/reports/[id]`, or plan end job on `/account/paths/plan/[id]`) resolved strictly from state already loaded by each page with zero extra reads.
- **Back-link cleanup:** all 13 page-level `"Back to ..."` links across `settings.vue`, `progress.vue`, `cvs.vue`, `paths/index.vue`, `paths/plan/[id].vue`, `profile.vue`, `score.vue`, `cv.vue`, `credits.vue`, `regions.vue`, `living.vue`, `reports/index.vue`, and `reports/[id].vue` are removed, and the 10 unused `.back` / `.back-to-list` i18n keys (`account.consumer.settings.back`, `account.progress.back`, `account.paths.back`, `account.paths.dive.plan.back`, `account.cv-score.back`, `account.credits.back`, `account.regions.back`, `account.living.back`, `account.reports.back`, `account.reports.back-to-list`) are removed from both `en-GB/account.json` and `en-US/account.json`. Flow-internal back buttons (`account.paths.choose.back` in `PathWeb.vue` and `ChosenPathPanel.vue`, and `account.cv.back` in `CvUpload.vue`) stay intact.

#### Scenario: Nested pages display end names and navigate back up via parent breadcrumbs

- **WHEN** a signed-in consumer opens `/account/cvs?cv=cv-1` (`Finance CV`), `/account/reports/cv_score`, or `/account/paths/plan/dive-1`
- **THEN** the breadcrumbs display `Account › You › My CVs › Finance CV`, `Account › Reports & credits › Reports › <report title>`, and `Account › Your future › Define Your Path › <end job>` respectively with `aria-current="page"` on the last crumb, clicking `My CVs`, `Reports`, or `Define Your Path` navigates back up to `/account/cvs`, `/account/reports`, or `/account/paths`, and `/account` renders zero breadcrumbs

## MODIFIED Requirements

### Requirement: Responsive multi-section account layout with isolated tinted backdrop

Consumer account pages (`/account`, `/account/living`, `/account/progress`, `/account/credits`, `/account/reports`, `/account/reports/[id]`, `/account/settings`, `/account/cv`, `/account/cvs`, `/account/profile`, `/account/score`, `/account/paths`, `/account/paths/plan/[id]`) SHALL render inside `AccountPageShell` (`max-w-7xl`, isolated tinted backdrop, shared side menu column on `min-[900px]:` or phone menu trigger below `900px`, and breadcrumbs below `/account`). From `900px` wide, `/account` shows Banner, optional salary nudge strip, Score | Pay (`grid-cols-2`), How far your pay goes, Quick questions (full width when present), Profile | CVs (`3/5 + 2/5`), Your next move (`grid-cols-3`), Your progress (charts `grid-cols-2`), and Your reports; `/account/living` shows the 2×2 breakdown cards (`grid-cols-2`, `min-w-0`); `/account/progress` shows CV score | Salary (`grid-cols-2`) and Your career | History (`grid-cols-2`); `/account/credits` shows Balance gauge | Buy credits (`1/3 + 2/3` via `grid-cols-3`), What credits are for, and History; `/account/settings` shows sticky side nav + cards (including `#take-home`); `/account/cv` shows the 4 titled step sections (`2/3 + 1/3` in Step 3); `/account/cvs` shows `2/5 + 3/5`; `/account/profile` shows `2/3` sections + `1/3` sticky Experience band and Save panels; `/account/paths` shows titled sections (`Your chosen path`, `Narrow it down` filters, and Web/List explorer with `paths-selected` beside `PathWeb` from `min-[1024px]:`); and `/account/reports` / `/account/reports/[id]` use `min-w-0` grid cards; below `900px` columns stack.

#### Scenario: Desktop width shows two-column account home and settings sidebar

- **WHEN** a signed-in consumer views `/account`, `/account/living`, `/account/progress`, `/account/credits`, or `/account/settings` at `1280px` wide
- **THEN** `/account` renders CV score beside Your pay and Your profile beside Your CVs (`x` coordinates distinct on the same row), `/account/living` renders the 2×2 breakdown cards, `/account/progress` renders CV score chart beside Salary chart and Your career beside History, `/account/credits` renders Balance gauge beside Buy credits (`1/3 + 2/3`), and `/account/settings` renders the sticky side menu beside the section cards with Where you work beside Annual salary, all beside the shared `AccountPageShell` side menu

#### Scenario: Mobile width stacks cards and shows scrollable settings chips

- **WHEN** a signed-in consumer views `/account`, `/account/living`, `/account/progress`, `/account/credits`, or `/account/settings` at `390px` wide
- **THEN** `/account` stacks welcome banner, salary nudge (when due), CV score, Your pay, How far your pay goes, Quick questions (when present), Your profile, Your CVs, Your next move, Your progress, and Your reports vertically in order, `/account/living` stacks its four cards vertically with no horizontal overflow, `/account/progress` stacks CV score chart, Salary chart, Your career, and History vertically in order, `/account/credits` stacks Balance gauge, Buy credits, What credits are for, and History vertically in order, and `/account/settings` renders the section navigation as a horizontal row of chips above the stacked cards

#### Scenario: Tinted account background does not leak onto other default-layout pages

- **WHEN** a visitor opens `/`, `/about`, or `/account/login` using the default layout
- **THEN** the page keeps the existing default background without inheriting the consumer account pages' tinted wrapper

#### Scenario: Career profile page uses two-column desktop layout and stacks on mobile

- **WHEN** a signed-in consumer views `/account/profile` at `1280px` wide and then at `390px` wide
- **THEN** desktop places the career sections beside the sticky Experience band and Save profile sidebar, and mobile stacks them vertically inside `AccountPageShell`

#### Scenario: Report pages render inside AccountPageShell on desktop and stack cleanly on mobile

- **WHEN** a signed-in consumer views `/account/reports` and `/account/reports/cv_score` at `1280px` and `390px` wide
- **THEN** desktop renders multi-column report dashboard cards and mobile stacks every card vertically inside `AccountPageShell` without horizontal overflow
