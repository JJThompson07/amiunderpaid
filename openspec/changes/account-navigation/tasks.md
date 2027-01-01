<!-- cspell:ignore testid testids dialog minmax -->

# Tasks: Account Navigation & Clean-Up (`account-navigation`)

> **New files & why each cannot extend an existing file:**
>
> - `app/helpers/accountNav.ts` & `app/helpers/tests/accountNav.spec.ts`: required as the single source of truth for account groups, pages, nested route matching, `usAccountsEnabled`/country visibility, and breadcrumb trail generation (`app/helpers/utility.ts` holds general formatting/routing helpers; keeping the navigation tree and breadcrumb builder in `accountNav.ts` keeps it single-purpose and cleanly unit-testable at `>= 80%` per-file coverage).
> - `app/components/Account/SideMenu.vue` & `app/components/Account/tests/SideMenu.spec.ts`: `app/components/Account/PageShell.vue` stays a thin layout wrapper around the sidebar, breadcrumbs, and page content `<slot />`; isolating the menu list, display name + credits balance header, sign-out action, and focus-trapped phone slide-over dialog in `SideMenu.vue` keeps `PageShell.vue` small and single-purpose while reusing `PageShell.vue`, `useConsumerCredits()`, and `useConsumerAccount()`.
> - `e2e/account-navigation.spec.ts`: dedicated Playwright spec for cross-group menu navigation, `aria-current="page"`, nested breadcrumbs, focus-trapped phone drawer, dashboard de-duplication, CV upload titled steps, and Define Your Path titled sections on desktop (`1280×900`) and phone (`390×844`) across `chromium` and `firefox`.
>
> **Reused existing components (no duplication):**
>
> - `app/components/Account/PageShell.vue`: extended (not replaced) to host `<AccountSideMenu>`, `<nav aria-label>` breadcrumbs, and the `<slot />` main column across all 14 signed-in pages without modifying `app/layouts/default.vue` or touching `login.vue` / `signup.vue`.
> - `app/components/Account/HeaderLinks.vue` & `useConsumerCredits()`: `SideMenu.vue` reuses `useConsumerCredits().balance` populated by `HeaderLinks.vue` (`loadCredits()` without `force`), making zero duplicate `/api/account/credits` requests on desktop while still loading once on phones where `HeaderLinks.vue` sits inside the collapsed site hamburger menu; `HeaderLinks.vue` and its credits pill stay intact.
> - `app/components/AmIButton.vue`, `app/components/Account/CvStartChoice.vue`, `app/components/Account/CvReadPanel.vue`, and `PathComparePanel.vue` / Dashboard `rounded-3xl` section styles: reused directly without creating parallel button, start-choice, or card styles.

## 1. Single Source of Navigation & Breadcrumbs (`app/helpers/`)

- [x] 1.1 Create `app/helpers/accountNav.ts` defining the single page/group list used by both the side menu and breadcrumbs:
  - 5 groups in order: **Home** (`Dashboard` `/account`), **You** (`Career profile` `/account/profile`, `My CVs` `/account/cvs`, `CV score` `/account/score`), **Your money** (`Living costs` `/account/living`, `Regions` `/account/regions`), **Your future** (`Define Your Path` `/account/paths`, `Progress` `/account/progress`), **Reports & credits** (`Reports` `/account/reports`, `Credits` `/account/credits`).
  - Bottom item: **Settings** (`/account/settings`).
  - Nested child rules: `/account/cv` (`parentId: 'cvs'`, `Upload a CV`), `/account/cvs?cv=<id>` (`parentId: 'cvs'`, dynamic saved CV name when `tail` is passed), `/account/paths/plan/[id]` (`parentId: 'paths'`, dynamic plan end job when `tail` is passed), `/account/reports/[id]` (`parentId: 'reports'`, dynamic report title when `tail` is passed).
  - `visibleAccountNavGroups(profile, usAccountsOn)`: hides `Define Your Path` when `profile?.country === 'usa' && !usAccountsOn`, and hides `Living costs`, `Regions`, and the `Your money` group when `profile && homeCountryOf(profile) === 'usa' && !usAccountsOn`.
  - `resolveActiveAccountNavId(path)`: resolves the active menu item ID for both top-level and nested routes (`aria-current="page"`).
  - `buildAccountBreadcrumbs({ path, tail, t })`: returns `[]` on `/account` (dashboard), and on every page below `/account` returns `Account` (`/account`) › optional group label (plain text, omitted for `Settings`) › page item (link when nested child/tail follows, current otherwise) › optional nested/dynamic end crumb (`aria-current="page"`).
- [x] 1.2 Create `app/helpers/tests/accountNav.spec.ts` (`>= 80%` statements, branches, functions, lines):
  - Test every page's group membership (`Home`, `You`, `Your money`, `Your future`, `Reports & credits`, and bottom `Settings`).
  - Test `resolveActiveAccountNavId` across all 10 menu pages + nested `/account/cv`, `/account/paths/plan/abc`, `/account/reports/cv_score`, `/account/reports/path_2134`.
  - Test `buildAccountBreadcrumbs` for `/account` (`[]`), top-level group pages, `/account/settings` (`Account › Settings`), `/account/cv` (`Account › You › My CVs › Upload a CV`), and dynamic `tail` overrides for a saved CV, a report, and a plan (with and without `tail` fallback).
  - Test `visibleAccountNavGroups` for UK profile (`usAccountsOn: false`), US-working profile (`usAccountsOn: false` and `true`), US-living profile (`usAccountsOn: false` and `true`), and `null` profile.

## 2. Shared Side Menu, Phone Drawer & Breadcrumbs (`app/components/Account/` & `app/pages/account/`)

- [x] 2.0 Create `app/helpers/focusTrap.ts` (`wrapFocus(event: KeyboardEvent, container: HTMLElement): void`), lifting the Tab-wrap part of `PathWeb.vue`'s `onKeydown` unchanged (visible `button:not([disabled])`, `a[href]`, `[tabindex="0"]`; focus outside the list goes back in; `Shift+Tab` on the first wraps to the last and `Tab` on the last to the first). Switch `PathWeb.vue` to it (its Escape handling stays in `PathWeb.vue`) and add `app/helpers/tests/focusTrap.spec.ts` (`>= 80%` per file: each wrap direction, focus outside the list, hidden and disabled items skipped, no focusable items, non-Tab keys ignored). `e2e/define-your-path.spec.ts`'s full-screen keyboard checks must still pass unchanged.
- [x] 2.1 Create `app/components/Account/SideMenu.vue` and `app/components/Account/tests/SideMenu.spec.ts` (`CODE_STANDARDS.md` §8):
  - Render `<nav :aria-label="$t('account.nav.menu-label')">` with the 5 groups, Settings, and Sign out (`data-testid="account-nav-sign-out"`, calling `useConsumerAccount().signOut()` and `navigateTo('/account/login')`, keeping `data-testid="sign-out"` unique on `Banner.vue` and `settings.vue`).
  - Display top summary: display name (`profile.value?.displayName ?? user.value?.displayName ?? null`, zero new `GET /api/account` read) and credits balance (`useConsumerCredits().balance`, calling `loadCredits()` without `force` only when client + signed-in so desktop reuses `HeaderLinks.vue` with zero duplicate requests and phones load once).
  - Mark current item (including nested pages) with `aria-current="page"`, `bg-primary-50 text-primary-800` (>= 4.5:1 contrast), and `min-h-11` (>= 44px touch target) on every link/button.
  - Desktop (`min-[900px]:`): non-sticky left column (`self-start`).
  - Phone (`< 900px`): menu button (`min-h-11`, `aria-expanded`, `aria-controls`, `data-testid="account-menu-button"`) opening a left slide-in dialog (`role="dialog"`, `aria-modal="true"`), moving focus into the drawer close button (`min-w-11 min-h-11`), trapping `Tab`/`Shift+Tab` inside while open with `wrapFocus` from `app/helpers/focusTrap.ts` (task 2.0), closing on `Escape`, close button, backdrop tap (`@click.self`), and picking any page, and returning focus to `account-menu-button` on close.
- [x] 2.2 Extend `app/components/Account/PageShell.vue`:
  - Accept optional `breadcrumbTail?: string | null` prop.
  - Widen container from `max-w-6xl` to `max-w-7xl` with desktop grid `min-[900px]:grid-cols-[15rem_minmax(0,1fr)]` (`gap-6 items-start`).
  - Render `<AccountSideMenu>` in the left column (desktop) / trigger bar (phone), and render `<nav :aria-label="$t('account.nav.breadcrumbs-label')">` breadcrumbs above `<slot />` whenever `breadcrumbs.length > 0` (`aria-current="page"` on final crumb, `min-h-11` links, `>= 4.5:1` contrast).
- [x] 2.3 Wire dynamic `breadcrumbTail` (from already-loaded state only, zero new Firestore reads) on the three nested dynamic pages:
  - `app/pages/account/cvs.vue`: pass `:breadcrumb-tail="queriedCv?.name ?? null"` when `route.query.cv` matches a loaded CV in `cvs`, and watch `route.query.cv` so clicking `My CVs` in breadcrumbs clears `openId` cleanly.
  - `app/pages/account/reports/[id].vue`: pass `:breadcrumb-tail="reportBreadcrumbTitle"` from `detail` (`cv_score` page title, `define_your_path` title, or `paid.report.title`).
  - `app/pages/account/paths/plan/[id].vue`: pass `:breadcrumb-tail="dive?.steps.at(-1)?.title ?? null"` from `dive`.
- [x] 2.4 Remove all 13 page-level `"Back to ..."` links across the below-dashboard pages (`app/pages/account/settings.vue`, `progress.vue`, `cvs.vue`, `paths/index.vue`, `paths/plan/[id].vue`, `profile.vue`, `score.vue`, `cv.vue`, `credits.vue`, `regions.vue`, `living.vue`, `reports/index.vue`, `reports/[id].vue`), confirming `login.vue` and `signup.vue` do not use `AccountPageShell` and that flow-internal step back buttons (`account.paths.choose.back` in `PathWeb.vue` and `ChosenPathPanel.vue`, `account.cv.back` in `CvUpload.vue`) stay intact.
- [x] 2.5 Audit all other signed-in pages (`living.vue`, `regions.vue`, `progress.vue`, `reports/index.vue`, `reports/[id].vue`, `credits.vue`, `settings.vue`, `profile.vue`, `cvs.vue`, `score.vue`, `paths/plan/[id].vue`) against the dashboard/comparison card style and confirm only menu, breadcrumbs, and back-link removal are needed without a redesign.

## 3. Dashboard Repeats Removal (`/account`)

- [x] 3.1 Update `app/components/Account/Dashboard/Banner.vue`:
  - Keep job group + band (`account-home-summary`) and `<AccountCvStartChoice on-dark testid-prefix="account-home" />` when `!latestVersion`.
  - Remove `CV score` (`scoreTotal`) from `account-home-metrics`, leaving `Effective years` and `Skills` in a 2-column grid (`grid-cols-2`), and drop unused `scoreTotal` / `dashboardScore` import if unused elsewhere in `Banner.vue`.
- [x] 3.2 Update `app/pages/account/index.vue`:
  - In `profile-career-strip` (`career-profile-band`), display only `"Career profile · Version {version}"` (`career-profile-version`) and `"Open career profile"` link without repeating the band.
- [x] 3.3 Update `app/components/Account/Dashboard/NextMove.vue` (and its call site in `app/pages/account/index.vue`):
  - Remove `cvAction` (`what-next-cv`) and unused `versions`, `scoreMeta`, `versionsReady`, `useSavedCvs()`, and `savedCvScoreLink` references from `NextMove.vue`.
  - Adjust grid classes (`min-[900px]:grid-cols-3` when `showPaths`, `min-[900px]:grid-cols-2` otherwise) so `"What next"` shows `"Check your pay in full"`, `"Define Your Path"` (when eligible), and `"Jobs that match you"` (`Coming soon`) cleanly in every profile/score state.
  - Confirm `ScoreCard.vue` keeps `<AccountCvStartChoice testid-prefix="cv-score-card" />` in the empty state and pay stays in both `PayCard.vue` and `NextMove.vue`.
- [x] 3.4 Move the free scored-saves line into `app/components/Account/Dashboard/ScoreCard.vue` (Josh, 1 Jan 2027; design Decision 6): `data-testid="cv-score-card-saves"` when the latest version has been scored at least once, showing the count left this month from the `scoreMeta` it already receives (`limit ?? CV_SCORE_MONTHLY_CAP` − `used`, floored at 0) or, at 0, the UTC reset date; hidden when the `cap_reached` status notice already gives the date. If the count/date logic is more than a line, put it in `app/helpers/cvScoreView.ts` with a unit test in `app/helpers/tests/cvScoreView.spec.ts`. Remove the now-unused `CV_SCORE_MONTHLY_CAP` / `formatShortDate` imports from `NextMove.vue`.

## 4. Titled Sections on CV Upload & Define Your Path

- [x] 4.1 Update `app/components/Account/CvUpload.vue` (and confirm `app/pages/account/cv.vue` + `Account/CvReadPanel.vue` integration):
  - Keep `<ol data-testid="cv-steps">` visible on `sm:` and above (`aria-current="step"` on `cv-step-{key}`).
  - Add a mobile (`sm:hidden`) progress bar (`role="progressbar"`, `aria-valuenow`, `aria-valuemin="1"`, `aria-valuemax="4"`, `data-testid="cv-steps-mobile"`) displaying `"[JOSH_WORDING: Step {n} of {total}]"` and the active step's title.
  - Render all 4 steps (`upload`, `check`, `save`, `read`) in order as titled `rounded-3xl` section cards:
    - Completed steps (`index < stepIndex`) fold to one line with green check badge, step title, brief summary, and a way back where valid (`startOver()` on Step 1 when past upload; returning to `'review'` from Step 3 without losing `preview` or edits; Step 3 keeps `cv-saved-toggle` expandable text once saved).
    - **New behaviour, Step 3 → Step 2 (`data-testid="cv-back-to-check"`):** today `'preview'` can only start over. Going back sets `step` to `'review'`, keeps `preview` and every edit in the form, and clears `result` and `confirmed` so a stale confirmed payload can't be saved; the next Confirm calls `POST /api/account/cv/confirm` again (no AI, no credits, IP limit `cvConfirm: 20`/min). Not offered once saved (`'saved'`): from there the way back is `"Upload a different CV"` (`startOver()`). Covered in `e2e/account-navigation.spec.ts` (task 6.2): back from Confirm and save, the edited field still holds its edit, and confirming again shows the new preview.
    - Current step (`index === stepIndex`) renders highlighted (`ring-2 ring-primary-500`) with its titled header and active form/panel (Step 4 wraps `AccountCvReadPanel.vue`, `cv-read-not-now`, `cv-extracted`, and `cv-confirm-profile`, keeping all existing `data-testid`s intact).
    - Later steps (`index > stepIndex`) render quietly (`bg-white/75 border-slate-200`) with step number and title only.
- [x] 4.2 Update `app/pages/account/paths/index.vue` and `app/components/Account/Paths/PathFilters.vue`:
  - Wrap the page sections in clean titled `rounded-3xl` sections matching the dashboard/comparison style:
    - **Your chosen path** (`paths-chosen`, when saved and not actively choosing);
    - the filters card (`paths-filters`, already titled `Narrow your paths`);
    - **Web / List explorer** section containing the view switch (`paths-view`), `paths-web-count`, `PathWeb` / `PathList`, `paths-choose-start`, and `LockedPanel` (`paths-locked`), with **the selected job's card (`paths-selected`) or active chooser (`paths-chosen`) rendered beside `PathWeb` from `xl:` (1280px; at 1024px the web would be too narrow beside the side menu)** and stacked below on narrower/phone screens. From `xl:` the side column is kept whenever the web shows (`paths-choose-start`, or the hint `paths-side-hint` when a path is saved), so a tap never narrows the web: it fits itself once, and narrowing it would cut off the boxes at its edge.
  - `PathFilters.vue` needs no change: it is already a titled card (`Narrow your paths`), so no `paths.filters.section-title` key is added.
  - The view switch's buttons may shrink and wrap (`min-w-0 wrap-anywhere`), so it never pushes a 390px page sideways inside the padded card.
  - Preserve all Define Your Path behaviour, zero grouped-web changes, and document moved `data-testid`s (`paths-selected` moving beside `PathWeb` on desktop).

## 5. Internationalisation (`i18n/locales/{en-GB,en-US}/account.json`)

- [x] 5.1 Add all new strings to both `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json` in lockstep with `[JOSH_WORDING: ...]` markers (leaving existing strings untouched):
  - `account.nav.*`: `menu-label`, `menu-button`, `menu-close`, `breadcrumbs-label`, `root`, `credits-balance`, `sign-out`, `groups.{home,you,money,future,reports-credits}`, `pages.{dashboard,profile,cvs,cv,score,living,regions,paths,path-plan,progress,reports,report,credits,settings}`.
  - `account.consumer.home.career.version-only`: `"Version {version}"` (for the band-free strip).
  - `account.cv.steps.progress`: `"[JOSH_WORDING: Step {n} of {total}]"`, plus `account.cv.steps.done-label` (screen-reader "done") and the one-line descriptions of later steps `account.cv.steps.about.{check,save,read}`; the fold's way back reuses the existing `cv.back` / `cv.start-over` labels.
  - `account.consumer.home.score-card.saves-left` (plural, `{count}`) and `account.consumer.home.score-card.saves-none` (`{date}`), carrying over the current `next-move.improve.body` / `body-none` wording.
  - `account.cv.back-to-check` (`[JOSH_WORDING: ...]`) for the Step 3 → Step 2 way back.
  - `account.paths.web.side-hint` (`[JOSH_WORDING: ...]`) for the side column before a job is tapped. No filters or explorer title keys: the filters card keeps its title and the explorer keeps its existing heading.
- [x] 5.2 Remove the 10 unused page-level back i18n keys from both `en-GB/account.json` and `en-US/account.json`:
  - `account.consumer.settings.back`
  - `account.progress.back`
  - `account.paths.back`
  - `account.paths.dive.plan.back`
  - `account.cv-score.back`
  - `account.credits.back`
  - `account.regions.back`
  - `account.living.back`
  - `account.reports.back`
  - `account.reports.back-to-list`
  - Keep `account.paths.choose.back` and `account.cv.back`.
  - Also remove the `NextMove.vue` CV-action keys left unused by task 3.3 (`account.consumer.home.next-move.get-score.*` and `account.consumer.home.next-move.improve.*`), after grepping `app/`, `server/`, `shared/` and `e2e/` to confirm nothing else reads them.

## 6. E2E Tests, Accessibility/Multi-Tenant Checks & Verification (`e2e/`)

- [x] 6.1 Update existing mocked e2e specs affected by removing page-level back links and dashboard repeats:
  - `e2e/dashboard-history.spec.ts` (`progress-back` -> breadcrumb check)
  - `e2e/regions-ranking.spec.ts` (`regions-back` -> breadcrumb check)
  - `e2e/money-and-place.spec.ts` (`living-back` -> breadcrumb `Account` click)
  - `e2e/credits.spec.ts` (`credits-back` -> breadcrumb `Account` click)
  - `e2e/dashboard.spec.ts` (remove `CV score`/`/100`/`—`/`60/100` from `account-home-metrics` assertions; remove `what-next-cv` assertions while verifying `CvStartChoice` in banner + score card; move any scored-saves-left assertion from `what-next-cv` to `cv-score-card-saves`, including the 0-left reset date)
  - `e2e/cv-score.spec.ts` (remove `/100` assertion on `account-home-metrics`)
  - `e2e/cv-confirm-form.spec.ts` (check band in `account-home-summary` and `Version N` in `career-profile-version`)
  - `e2e/consumer-profile.spec.ts` (`what-next` link count `2` without `what-next-cv`)
- [x] 6.2 Add `e2e/account-navigation.spec.ts` (mocked endpoints only, signing in with `signInTo`, desktop `1280×900` and phone `390×844` in both `chromium` and `firefox`):
  - Navigate between groups via the side menu, verify display name and credits balance reuse (at most 1 `/api/account/credits` request on desktop load), and verify sign-out (`account-nav-sign-out`).
  - Verify `aria-current="page"` on top-level and nested pages (`/account/cv`, `/account/cvs?cv=cv-1`, `/account/reports/cv_score`, `/account/paths/plan/...`).
  - Verify breadcrumbs on nested pages (`/account/reports/cv_score`, `/account/cvs?cv=cv-1`, `/account/paths/plan/...`) show the item name and navigate back up on parent crumb click, and verify zero breadcrumbs on `/account`.
  - Verify phone menu button (`aria-expanded`), focus moving into drawer, Tab trap, closing on `Escape`, close button, outside tap, and page pick, with focus returning to the trigger button.
  - Verify `usAccountsEnabled: false` hides US-gated items on a US profile, while UK and US (`usAccountsEnabled: true`) show all 5 groups cleanly.
  - Verify dashboard shows band once and CV score once (including empty-state `CvStartChoice`).
  - Verify CV upload's 4 titled steps (folded done step with way back, marked current step, quiet upcoming steps, and phone `"Step N of 4"` progress bar) and Define Your Path's titled sections + `paths-selected` beside `PathWeb` on desktop.
  - Verify the menu adds no API calls: record `page.on('request')` for `/api/**` while moving between account pages through the side menu, and assert each page makes the same requests as today's version of it (no extra `GET /api/account`, at most one `/api/account/credits` per full load). The e2e endpoints are mocked, so Firestore itself can't be observed here; the request count is the check.
- [ ] 6.3 Update `FEATURE_STEPS.md` for the account-navigation step (what shipped, what follows: the grouped paths web, then the wording pass).
- [ ] 6.4 Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage >= 80%` per file, `pnpm test:e2e`, `pnpm test:rules`) and confirm 100% pass.
- [ ] 6.5 Run `agy-pr-review -p -b main`, fix every real finding as its own commit, re-run `pnpm test:verify`, and confirm `[APPROVE AND MERGE]`.
- [ ] 6.6 Archive `account-navigation` (`pnpm dlx @fission-ai/openspec archive account-navigation --yes`), diff `openspec/specs/` word-for-word against `main` (`git diff main --word-diff=plain -- openspec/specs`) to confirm zero unintended rule deletions, re-run `pnpm test:verify`, commit, push, and open the PR.
