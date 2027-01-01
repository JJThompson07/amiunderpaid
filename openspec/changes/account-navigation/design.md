<!-- cspell:ignore testid testids dialog minmax WCAG -->

# Design: Account Navigation & Clean-Up (`account-navigation`)

## Context

Verified current state across the codebase:

- **Signed-in vs auth account pages:** 14 pages under `app/pages/account/` wrap their content in `<AccountPageShell>` (`app/components/Account/PageShell.vue`): `index.vue`, `profile.vue`, `cvs.vue`, `cv.vue`, `score.vue`, `living.vue`, `regions.vue`, `paths/index.vue`, `paths/plan/[id].vue`, `progress.vue`, `reports/index.vue`, `reports/[id].vue`, `credits.vue`, `settings.vue`. The remaining 2 pages (`login.vue`, `signup.vue`) render `<AccountAuthForm>` directly without `AccountPageShell`. All `/account/**` routes use `app/layouts/default.vue` and `ssr: false` (`CONSUMER_AUTH_ROUTE_RULES` in `nuxt.config.ts`).
- **Existing `PageShell.vue` & `HeaderLinks.vue`:** `PageShell.vue` provides `<div class="flex-1 bg-secondary-100/60" data-testid="account-page-shell"><section class="max-w-6xl px-4 pt-24 pb-12 mx-auto space-y-6 md:px-8"><slot /></section></div>`. `HeaderLinks.vue` reads `useConsumerCredits().loadCredits()` (shared `useState('consumer-credits')` + module-level `inFlight` deduplication map) when `!isCompact` (`>= 1024px` in `default.vue`), while on `< 1024px` `HeaderLinks` only mounts when the top navbar hamburger menu opens (`AmI/NavBar.vue`).
- **Existing page-level back links (verified via `grep`):** 13 pages render a top-of-page `<NuxtLink>` back link using 10 i18n keys (`account.consumer.settings.back` on `settings.vue`, `cvs.vue`, `profile.vue`, `cv.vue`; `account.progress.back` on `progress.vue`; `account.paths.back` on `paths/index.vue`; `account.paths.dive.plan.back` on `paths/plan/[id].vue`; `account.cv-score.back` on `score.vue`; `account.credits.back` on `credits.vue`; `account.regions.back` on `regions.vue`; `account.living.back` on `living.vue`; `account.reports.back` on `reports/index.vue`; `account.reports.back-to-list` on `reports/[id].vue`). None of those 10 i18n keys are used anywhere else. Meanwhile, flow-internal step back buttons (`account.paths.choose.back` in `PathWeb.vue` and `ChosenPathPanel.vue`, and `account.cv.back` in `CvUpload.vue`) stay.
- **Dashboard repeats:**
  - `Banner.vue` renders `job-band` (`"{job}, {band} band"`) and `account-home-metrics` (`CV score` `scoreTotal`, `Effective years`, `Skills`).
  - `app/pages/account/index.vue` renders `career-profile-band` (`"Career profile · Version {version} · {band} band"`).
  - `Account/Dashboard/NextMove.vue` renders `cvAction` (`what-next-cv`) alongside `what-next-check-pay`, `what-next-paths`, and `what-next-jobs`.
- **US switch & country dependencies (verified in `app/` and `server/`):**
  - `Define Your Path` (`/account/paths`): `index.vue` and `server/utils/consumer/paths.ts` gate US users on `usAccountsActive` (`profile.country === 'uk' || usAccountsOn`).
  - `Living costs` (`/account/living`) and `Regions` (`/account/regions`): `server/utils/consumer/moneyAndPlace.ts` and `regionsRanking.ts` gate on `homeCountryOf(profile) === 'uk' || usAccountsOn` (returning `coming_soon` / `unsupported_country` when living in the US while `usAccountsEnabled` is `false`).

## Decisions

### 1. Side Menu & Breadcrumbs Live in `AccountPageShell.vue` (+ `AccountSideMenu.vue`), Not a Nuxt Layout

- **Decision:** Keep all 14 signed-in pages inside `app/layouts/default.vue` + `<AccountPageShell>`, and place the side menu (`<AccountSideMenu>`) and breadcrumbs (`<nav aria-label>`) inside `app/components/Account/PageShell.vue`.
- **Why `PageShell.vue` rather than a layout:**
  1. Every signed-in account page (all 14) already uses `<AccountPageShell>`, whereas `login.vue` and `signup.vue` do not — so `PageShell.vue` scopes the menu strictly to signed-in pages without needing per-page `definePageMeta({ layout })` changes or conditional flags.
  2. `app/layouts/default.vue` owns SEO canonicals, `hreflang` alternates, the fixed header, `CookieBanner`, `ToastPathDive`, `ToastNotification`, and footer; adding a separate `account.vue` layout would duplicate that global shell (same rationale established in `account-layout`).
  3. `PageShell.vue` widens its outer container from `max-w-6xl` (`1152px`) to `max-w-7xl` (`1280px`) so the `w-60` (`240px`) left menu column plus `gap-6` (`24px`) leaves ~`950px` for page content on desktop (keeping `settings.vue`'s inner `settings-nav` + cards, `cvs.vue`'s 2/5 + 3/5 split, and `paths/index.vue`'s web + side card comfortable).

### 2. Single Source of Truth (`app/helpers/accountNav.ts`)

- **Decision:** Define the account navigation tree in `app/helpers/accountNav.ts` (consumed by both `AccountSideMenu.vue` and `PageShell.vue` breadcrumbs) with unit tests in `app/helpers/tests/accountNav.spec.ts`.
- **Structure:**
  - `ACCOUNT_NAV_GROUPS`:
    1. `home` (`account.nav.groups.home`):
       - `dashboard` (`/account`, `account.nav.pages.dashboard`, `HomeIcon`)
    2. `you` (`account.nav.groups.you`):
       - `profile` (`/account/profile`, `account.nav.pages.profile`, `UserIcon`)
       - `cvs` (`/account/cvs`, `account.nav.pages.cvs`, `FileTextIcon`)
       - `score` (`/account/score`, `account.nav.pages.score`, `TrophyIcon`)
    3. `money` (`account.nav.groups.money`):
       - `living` (`/account/living`, `account.nav.pages.living`, `BanknoteIcon`)
       - `regions` (`/account/regions`, `account.nav.pages.regions`, `CompassIcon`)
    4. `future` (`account.nav.groups.future`):
       - `paths` (`/account/paths`, `account.nav.pages.paths`, `RouteIcon`)
       - `progress` (`/account/progress`, `account.nav.pages.progress`, `TrendingUpIcon`)
    5. `reports-credits` (`account.nav.groups.reports-credits`):
       - `reports` (`/account/reports`, `account.nav.pages.reports`, `FileChartColumnIcon`)
       - `credits` (`/account/credits`, `account.nav.pages.credits`, `CoinsIcon`)
  - Bottom item in the same source:
    - `settings` (`/account/settings`, `account.nav.pages.settings`, `SettingsIcon`)
  - Nested child routes in the same source:
    - `/account/cv`: `parentId: 'cvs'`, `labelKey: 'account.nav.pages.cv'` -> marks `cvs` active in the menu (`aria-current="page"`) and produces `Account › You › My CVs › Upload a CV`.
    - `/account/cvs` when `?cv=<id>` resolves a saved CV name (`tail` prop): marks `cvs` active and produces `Account › You › My CVs › <cv.name>`.
    - `/account/paths/plan/[id]` (prefix `/account/paths/plan/`): `parentId: 'paths'`, fallback `account.nav.pages.path-plan` -> marks `paths` active and produces `Account › Your future › Define Your Path › <plan end job>`.
    - `/account/reports/[id]` (prefix `/account/reports/`): `parentId: 'reports'`, fallback `account.nav.pages.report` -> marks `reports` active and produces `Account › Reports & credits › Reports › <report title>`.
- **Breadcrumb rules (`buildAccountBreadcrumbs`):**
  - On `/account` (`dashboard`), returns `[]` (no breadcrumbs shown on the dashboard).
  - Below `/account`: starts with `{ label: t('account.nav.root'), to: '/account' }` (`Account`), adds the group label as plain non-link text (e.g. `You`, `Your money`, `Your future`, `Reports & credits`) when the item belongs to a group (omitted for `Settings`, which yields `Account › Settings`), adds the page item (as a link to its `to` when a nested child/tail follows, or current when it is the final crumb), and appends the nested child / dynamic `tail` with `current: true` (`aria-current="page"`).
- **Country & US switch filtering (`visibleAccountNavGroups`):**
  - `paths`: included when `!profile || profile.country !== 'usa' || usAccountsOn`.
  - `living` and `regions`: included when `!profile || homeCountryOf(profile) !== 'usa' || usAccountsOn` (hiding the `Your money` group when both are hidden).
  - When `profile` is not yet loaded, all 5 groups render. `hostRouting.ts` doesn't prevent this: it only sends `amiunderpaid.com/account*` to the UK domain, and a US-profile user signed in there still sees every item on a direct reload of a page that doesn't load the profile (`living`, `regions`, `progress`, `score`, `credits`) until the profile arrives. This is accepted: no new `GET /api/account` read is added (Decision 3), and each hidden page already gates itself on the server (`coming_soon` / `unsupported_country`, the paths gate in `server/utils/consumer/paths.ts`), so following a stray item shows that page's own notice, never US data.

### 3. Reusing Display Name & Credits Balance Without Extra Requests

- **Display name:** `AccountSideMenu.vue` reads `useConsumerAccount().profile.value?.displayName ?? useCurrentUser().value?.displayName ?? null`, making **zero** new `GET /api/account` call. On pages that already load `profile` (`index`, `settings`, `cv`, `cvs`, `profile`, `paths`, `paths/plan/[id]`, `reports`, `reports/[id]`) or after client navigation from `/account`, `profile.displayName` is already in `useState('consumerProfile')`; on direct reload of pages that don't load `profile` (`living`, `regions`, `progress`, `score`, `credits`), it falls back to Firebase Auth `displayName` or omits the name gracefully without adding a Firestore read.
- **Credits balance:** `AccountSideMenu.vue` reads `useConsumerCredits().balance`. On desktop (`!isCompact`), `HeaderLinks.vue` already calls `loadCredits()` on mount; on `< 1024px` where `HeaderLinks.vue` sits inside the collapsed site hamburger menu (`default.vue`), `AccountSideMenu.vue` calls `loadCredits()` without `force` (`if (import.meta.client && user.value) loadCredits().catch(() => undefined)`). Because `useConsumerCredits` short-circuits when `loaded.value` is `true` and shares an `inFlight` promise map across callers, this makes **zero duplicate `/api/account/credits` requests** on desktop while still populating the balance on phones.

### 4. Dynamic Breadcrumb End Names Without New Reads

`AccountPageShell.vue` accepts an optional `breadcrumbTail?: string | null` prop so pages with dynamic names pass what they already loaded:

1. **`/account/reports/[id]` (`app/pages/account/reports/[id].vue`):** Already calls `loadReport(id)` (`detail`). Passes `cv_score` page title (`CV score: {total} / 100`), `define_your_path` title (`Define Your Path · {jobGroupTitle}`), or `paid.report.title` once loaded (falling back to `account.nav.pages.report` while loading).
2. **`/account/cvs?cv=<id>` (`app/pages/account/cvs.vue`):** Already calls `loadCvs(true)` (`useSavedCvs().cvs`). When `route.query.cv` is a string matching a loaded CV, passes that CV's `name` as `breadcrumbTail` (falling back to `null` when `?cv=` is absent, so `/account/cvs` itself ends at `My CVs`). Clicking `My CVs` in the breadcrumb navigates to `/account/cvs`; `cvs.vue` watches `route.query.cv` so clearing `?cv` updates `openId` cleanly.
3. **`/account/paths/plan/[id]` (`app/pages/account/paths/plan/[id].vue`):** Already calls `loadDive(id)` (`dive`). Passes `dive.steps.at(-1)?.title ?? null` (the plan's end job title, falling back to `account.nav.pages.path-plan` while loading).

### 5. Desktop Column, Phone Drawer, Accessibility & Contrast

- **Desktop (`min-[900px]:`):** `grid gap-6 items-start min-[900px]:grid-cols-[15rem_minmax(0,1fr)]`. The side menu sits in the left column, **not sticky** (`self-start`), in a white `rounded-3xl border border-slate-200 shadow-sm` card, leaving the main column `min-w-0` so tables, charts, and Vue Flow stay contained.
- **Phone (`< 900px`):** A compact bar above the breadcrumbs renders the menu trigger button (`type="button"`, `min-h-11`, `aria-expanded`, `aria-controls`, `data-testid="account-menu-button"`). Clicking it opens a left-side drawer (`fixed inset-0 z-[90] flex bg-slate-900/50`, panel `w-72 max-w-[85vw] h-full bg-white shadow-2xl overflow-y-auto`, `role="dialog"`, `aria-modal="true"`, `:aria-label="$t('account.nav.menu-label')"`).
  - Focus moves to the drawer close button (`nextTick` -> `closeBtn.value?.focus()`).
  - `Tab` / `Shift+Tab` wraps inside the drawer. Only `PathWeb.vue` traps Tab today (its full-screen `onKeydown`; `PathComparePanel.vue` handles Escape and returns focus but doesn't wrap Tab). Rather than a second copy, the Tab-wrap part of `PathWeb.vue`'s `onKeydown` moves to a pure `wrapFocus(event, container)` in `app/helpers/focusTrap.ts` (visible `button:not([disabled])`, `a[href]`, `[tabindex="0"]`; pulling focus back in when it sits outside the list), used by both `PathWeb.vue` and `AccountSideMenu.vue`, with `PathWeb.vue`'s behaviour unchanged.
  - Closes on `Escape`, close button click, backdrop click (`@click.self`), and picking any page (`@click` on `<NuxtLink>` or route change).
  - On close, focus returns to the trigger button (`menuBtn.value?.focus()`).
- **Accessibility & Contrast:**
  - Side menu `<nav :aria-label="$t('account.nav.menu-label')">` with `aria-current="page"` on the active item (including parent items when on a nested route).
  - Breadcrumbs `<nav :aria-label="$t('account.nav.breadcrumbs-label')">` with `aria-current="page"` on the last crumb only (the links carry `aria-current="false"`, since the router would mark `My CVs` current on `/account/cvs?cv=`). Below `sm:` the trail stays on one line so the page starts near the top: the group name, plain text, shows from `sm:`, and a long name ends in an ellipsis.
  - Touch targets: all menu items, mobile trigger, drawer close button, sign-out button, and breadcrumb links use `min-h-11` (`44px`; close/icon buttons `min-w-11 min-h-11`).
  - Contrast (`>= 4.5:1`): normal items use `text-slate-700` on `bg-white`; active item uses the mock-up's `bg-primary-100 text-primary-800` (`#15545a` on `#cef9f6`, about 7.6:1) rather than `bg-primary-600 text-white` (`#14868d` on white is ~4.36:1, under 4.5:1); group headings and breadcrumb separators/links use `text-slate-600` (`#475569`) / `text-primary-700` (`#146b71`, > 5.5:1 on white and `secondary-100/60`) — avoiding low-contrast `text-slate-400`.

### 6. Dashboard Repeats Removal (`/account`)

- **`Account/Dashboard/Banner.vue`:** Keeps `"Here's how we see you"` badge and job group + band (`job-band` / `band-only`), and keeps `<AccountCvStartChoice on-dark testid-prefix="account-home" />` when no career profile exists. Removes `CV score` (`scoreTotal`) from `account-home-metrics`, leaving 2 metrics (`Effective years` and `Skills`) in `grid-cols-2`.
- **`app/pages/account/index.vue` (`profile-career-strip`):** Keeps `"Career profile · Version {version}"` (`career-profile-version` using a new `account.consumer.home.career.version-only` key or keeping `career.strip-version`) and `"Open career profile"` link, **without** repeating the band.
- **`Account/Dashboard/NextMove.vue`:** Removes `cvAction` (`what-next-cv`) and unused props/imports (`versions`, `scoreMeta`, `versionsReady`, `useSavedCvs`, `savedCvScoreLink`). In every state (`!latestVersion`, `consent_required`, `cap_reached`, `ai_unavailable`, `scored`), `"What next"` shows `"Check your pay in full"`, `"Define Your Path"` (when `showPaths` is true), and `"Jobs that match you"` (`Coming soon`) in `min-[900px]:grid-cols-3` (when `showPaths`, else `min-[900px]:grid-cols-2`). `Account/Dashboard/ScoreCard.vue` remains the sole CV score card and keeps `<AccountCvStartChoice testid-prefix="cv-score-card" />` for empty state.
- **`Account/Dashboard/ScoreCard.vue` gains the scored-saves line** (Josh, 1 Jan 2027: move it, don't drop it). When the latest version has been scored at least once (the case where `cvAction` showed `"Improve your CV score"`), the card shows `data-testid="cv-score-card-saves"` under the score: `"{count} free scored save(s) left this month"` (left = `scoreMeta.scoreUsage.limit ?? CV_SCORE_MONTHLY_CAP` minus `used`, floored at 0), or, at 0, `"Your free scored saves come back on {date}"` (`resetsAt`, formatted in UTC as `cvAction` does today). It reuses `scoreMeta`, which `ScoreCard.vue` already receives, so no new read. The wording moves under `account.consumer.home.score-card.saves-left` / `saves-none` (the existing `next-move.improve.*` and `next-move.get-score.*` keys are then unused and removed from both locales). It isn't shown when a `status` notice already names the reset date (`cap_reached`).

### 7. Titled Sections on CV Upload, Define Your Path, and Style Check on Other Pages

- **CV upload (`Account/CvUpload.vue` & `Account/CvReadPanel.vue`):**
  - Persistent `<ol data-testid="cv-steps">` row stays visible on `sm:` and above (`upload`, `check`, `save`, `read`), with `aria-current="step"` on the active step.
  - On phones (`< sm`), shows a progress bar (`role="progressbar"`, `aria-valuenow`, `aria-valuemin="1"`, `aria-valuemax="4"`) with `"[JOSH_WORDING: Step {n} of {total}]"` (`account.cv.steps.progress`) and the active step's title.
  - All 4 steps render in order as distinct `rounded-3xl` titled sections (`cv-section-upload`, `cv-section-check`, `cv-section-save`, `cv-section-read`):
    - **Done steps** (`index < stepIndex`): fold to a compact one-line summary card with green check badge, step title, short summary (e.g. filename, candidate name, saved CV name), and a way back where valid (`startOver()` on Step 1 when on Steps 2–4; returning to `'review'` on Step 2 when on Step 3, keeping `preview` and edits — **new behaviour**: today `'preview'` can only `startOver()`. Going back clears `result` and `confirmed` (so a stale confirmed payload can never be saved) and the next Confirm calls `POST /api/account/cv/confirm` again (no AI, no credits; IP limit `cvConfirm: 20`/min); Step 3 keeps `cv-saved-toggle` expandable anonymised text once saved).
    - **Current step** (`index === stepIndex`): full white `rounded-3xl` card with the mock-up's 2px primary border (`border-2 border-primary-600`) and step heading. Step 4 wraps `AccountCvReadPanel.vue` (and `cv-read-not-now` / `cv-extracted` / `cv-confirm-profile`).
    - **Later steps** (`index > stepIndex`): quiet dashed card (`bg-white/75 border-dashed border-slate-300 text-slate-600`) with the step number, title and a one-line description.
- **Define Your Path (`app/pages/account/paths/index.vue` & `PathFilters.vue`):**
  - **Chosen path** (`paths-chosen`): titled section (`"Your chosen path"` when saved and not actively choosing).
  - **Filters** (`paths-filters`): titled section (`[JOSH_WORDING: Narrow it down]` when unlocked).
  - **Web or List + Selected Card** (`paths-explorer`): white `rounded-3xl` titled section holding the header/view switch (`paths-view`), web count bar (`paths-web-count`), `PathWeb` / `PathList`, `paths-choose-start`, and `LockedPanel` (`paths-locked`). From `xl:` (1280px), whenever the web shows, a 2-column grid places `PathWeb` (`minmax(0, 1.35fr)`) **beside** a side column (`minmax(0, 1fr)`) holding `paths-chosen` while choosing, `paths-selected` after a tap, `paths-choose-start` before either, or the hint `paths-side-hint` when a path is already saved; below `xl:` they stack. The column stays even with nothing selected because `PathWeb` fits itself once when it opens: narrowing it on a tap would clip the boxes at its edge (caught by the web's e2e clicks), and a tap must never move the web. `1024px` was too narrow beside the 15rem side menu.
  - **Moved `data-testid`s & affected e2e specs:** `paths-selected` moves from below `PathWeb` to beside `PathWeb` on desktop (remains visible on screen and scrolled cleanly by `showSelectedRoutes()`, keeping `e2e/define-your-path.spec.ts` and `e2e/paths-compare.spec.ts` passing); `paths-chosen`, `paths-filters`, `paths-view`, `paths-web-count`, `paths-free`, `paths-choose-start`, and `paths-locked` stay with identical `data-testid` names inside their titled section wrappers.
- **Other account pages check (minimal style pass):**
  - Need **only menu, breadcrumbs, and removing page-level back links**: `living.vue`, `regions.vue`, `progress.vue`, `reports/index.vue`, `reports/[id].vue`, `credits.vue`, `settings.vue`, `profile.vue`, `cvs.vue`, `score.vue`, `paths/plan/[id].vue` — every one of these already uses consistent `rounded-3xl` section cards and clear headings.

## Risks / Trade-offs

- **Desktop horizontal budget with sidebar:** Adding a `240px` sidebar narrows `max-w-6xl` (`1152px`). Widening `PageShell.vue` to `max-w-7xl` (`1280px`) preserves desktop content width for `settings.vue` (`settings-nav` + cards), `cvs.vue`, and `paths/index.vue` (`PathWeb` + `paths-selected`), while keeping `paths-selected` stacked below `PathWeb` until `min-[1024px]:` (or `xl:`) so `PathWeb` never gets cramped at `900px`–`1023px`.
- **`data-testid="sign-out"` uniqueness:** `Banner.vue` and `settings.vue` already use `data-testid="sign-out"` (checked by `e2e/consumer-auth.spec.ts:272`). Giving the side menu's sign-out button `data-testid="account-nav-sign-out"` avoids strict-mode locator collisions.
- **4.5:1 contrast with theme primary:** `primary-600` (`#14868d`) with white text is ~4.36:1, so active menu items use `bg-primary-50 text-primary-800` (> 8.5:1) or `bg-primary-700 text-white` (> 6.0:1) to strictly meet WCAG AA 4.5:1.
