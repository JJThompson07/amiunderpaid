<!-- cspell:ignore testid testids dialog -->

# Proposal: Account Navigation & Clean-Up (`account-navigation`)

## Why

From the Phase 6 walkthrough on `pnpm dev` (1 Jan 2027), the signed-in account section has grown to 14 pages that are only reachable through the dashboard (`/account`), with no shared navigation menu, no breadcrumbs (only `"Back to your account"` / `"Back to your dashboard"` links on individual pages), duplicate information on `/account` (job group/band repeated in both the banner and profile strip; CV score repeated in the banner, score card, and `"What next"`), and uneven section framing on `/account/cv` and `/account/paths`.

## What Changes

Implement the decisions recorded in `docs/user-login-feature/user-login-feature.md` (_"Account navigation and clean-up decisions (Josh, 1 Jan 2027)"_) and the approved mock-up (`https://claude.ai/artifact/Srvk5BctMzZjq945wdGAPc`, boards 1–4 and the shared side menu), behind `consumerAccountsEnabled` for UK and US accounts (`usAccountsEnabled` stays off in production):

1. **One source of account pages & groups (`app/helpers/accountNav.ts`):**
   - Define the 5 menu groups (**Home**: Dashboard; **You**: Career profile, My CVs, CV score; **Your money**: Living costs, Regions; **Your future**: Define Your Path, Progress; **Reports & credits**: Reports, Credits), bottom **Settings**, and nested child pages (`/account/cv`, `/account/paths/plan/[id]`, `/account/reports/[id]`, and `/account/cvs?cv=<id>`) in one pure helper module with unit tests.
   - Drive both the side menu (including `aria-current="page"` for nested pages and `usAccountsEnabled` / country filtering) and the breadcrumb trail from this single list.
2. **Side menu & breadcrumbs in `app/components/Account/PageShell.vue` (+ `Account/SideMenu.vue`):**
   - Render the side menu on all 14 signed-in pages using `AccountPageShell.vue` (never on `app/pages/account/login.vue` or `signup.vue`, which do not use `AccountPageShell`, and without duplicating `app/layouts/default.vue`).
   - Top of menu shows display name (from already-loaded `profile` or Firebase Auth user, with zero extra Firestore read) and credits balance (reusing `useConsumerCredits().balance` populated by `HeaderLinks.vue` with no second request; header pill stays). Bottom has Settings and Sign out.
   - Desktop (`min-[900px]:`): non-sticky column on the left. Phone (`< 900px`): menu button (`aria-expanded`) opens a left slide-in dialog panel that moves focus in, traps focus while open, closes on `Escape`, close button, outside tap, or page selection, and returns focus to the trigger button.
   - Breadcrumbs (`<nav aria-label>`) render on every page below `/account`, ending in the page's own dynamic name where applicable (saved CV name on `/account/cvs?cv=<id>`, report title on `/account/reports/[id]`, plan end job on `/account/paths/plan/[id]`) using data each page already fetches, and replacing all 13 page-level `"Back to ..."` links (dropping the 10 unused `.back` / `.back-to-list` i18n keys from both locales while preserving flow-internal `account.paths.choose.back` and `account.cv.back`).
3. **Remove dashboard repeats (`/account`):**
   - Remove the band from `app/pages/account/index.vue`'s `career-profile-band` strip (keeping version number and `"Open career profile"` link; `Account/Dashboard/Banner.vue` keeps job group and band).
   - Remove `CV score` (`scoreTotal`) from `Banner.vue`'s `account-home-metrics` (leaving `Effective years` and `Skills`) and remove `cvAction` from `Account/Dashboard/NextMove.vue` (`Account/Dashboard/ScoreCard.vue` keeps the CV score). The free scored saves left this month (or the date they come back), today only in `cvAction`'s `"Improve your CV score"` body, moves into `ScoreCard.vue` (Josh, 1 Jan 2027), so no information leaves the dashboard. Verify empty/unscored states keep `Account/CvStartChoice.vue` in both `Banner.vue` and `ScoreCard.vue`, and `"What next"` shows `"Check your pay in full"`, `"Define Your Path"` (when applicable), and `"Jobs that match you"` (`Coming soon`). Pay remains in both `"Your pay"` and `"What next"`.
4. **Titled sections on CV upload and Define Your Path (plus style check on the other account pages):**
   - **CV upload (`app/pages/account/cv.vue`, `Account/CvUpload.vue`, `Account/CvReadPanel.vue`):** persistent step row on desktop and `"Step N of 4"` progress bar on phones; each of the 4 steps (`upload`, `check`, `save`, `read`) rendered as its own titled section (done steps folded to one line with a way back, current step marked, quiet future step cards; Step 4 wraps `CvReadPanel.vue`). **One new behaviour:** today Confirm and save can only start over, so going back from Step 3 to Check details (keeping the upload preview and the user's edits) is new. Confirming again re-runs `POST /api/account/cv/confirm`, which uses no AI and no credits (IP limit `cvConfirm: 20` a minute in `server/utils/consumer/account.ts`).
   - **Define Your Path (`app/pages/account/paths/index.vue`):** clean titled sections for chosen path, filters (`[JOSH_WORDING: Narrow it down]`), and web/list explorer, placing the selected job's `paths-selected` card beside `PathWeb` on desktop (stacking below on phones) with zero behaviour change.
   - **Other account pages:** audit `living.vue`, `regions.vue`, `progress.vue`, `reports/index.vue`, `reports/[id].vue`, `credits.vue`, `settings.vue`, `profile.vue`, `cvs.vue`, `score.vue`, and `paths/plan/[id].vue` — all already use clean `rounded-3xl` section cards and need only the side menu, breadcrumbs, and back-link removal.
5. **i18n, accessibility, multi-country & mocked tests:**
   - Add all new strings to `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json` with `[JOSH_WORDING: ...]` markers; leave existing wording untouched.
   - Enforce `<nav aria-label>`, `aria-current="page"`, `aria-expanded`, `>= 44px` touch targets, `>= 4.5:1` text contrast, unit tests (`>= 80%` per-file coverage), updated existing e2e specs, and a new `e2e/account-navigation.spec.ts` (desktop + phone, `chromium` + `firefox`, mocked endpoints only).

## Scope

- Navigation architecture (`app/helpers/accountNav.ts`, `app/components/Account/PageShell.vue`, `app/components/Account/SideMenu.vue`) across all 14 signed-in pages under `app/pages/account/` (excluding `login.vue` and `signup.vue`).
- Breadcrumb replacement of the 13 page-level back links and deletion of the 10 unused `.back` / `.back-to-list` i18n keys.
- Dashboard de-duplication across `app/pages/account/index.vue`, `Account/Dashboard/Banner.vue`, and `Account/Dashboard/NextMove.vue`.
- Titled-section layout updates in `Account/CvUpload.vue` and `app/pages/account/paths/index.vue`.
- Synchronised `en-GB` / `en-US` i18n keys, unit tests, and mocked Playwright coverage.

## Non-Goals

- **Grouped paths web:** splitting the paths web into dotted-border groups (`Most suited`, `Alternative paths`, `Less suited but achievable`) is its own follow-up change.
- **Wording pass:** replacing `[JOSH_WORDING: ...]` markers happens after this change and the grouped paths web.
- **Affiliate course slots (6f):** still blocked on partners.
- **Public site header & pages:** `AmI/NavBar.vue`, `Account/HeaderLinks.vue`, and public pages remain unchanged.
- **Server routes, Firestore schema/reads, prices, or paid flows:** zero new server endpoints, zero new Firestore reads or writes, and zero changes to pricing or credit logic.

## Capabilities

### Modified Capabilities

- `consumer-profile`: Add the shared side menu (`AccountPageShell` / `AccountSideMenu`) and breadcrumbs (`accountNav.ts`) for all 14 signed-in pages, remove page-level back links, and update the shared layout requirement for the new `AccountPageShell` layout and `/account/cv` & `/account/paths` titled sections.
- `dashboard`: Remove duplicate band (`career-profile-band`) and duplicate CV score (`Banner.vue` `scoreTotal`, `NextMove.vue` `cvAction`), and update `/account/paths` layout requirement for titled sections and side-by-side `paths-selected` on desktop.
- `cv-upload`: Update the CV upload flow presentation for the persistent step row / phone `"Step N of 4"` progress bar and the 4 titled step sections.
- `dashboard-history`: Replace the `/account/progress` page-level back link reference with `AccountPageShell` breadcrumbs.
- `money-and-place`: Replace the `/account/living` page-level back link reference with `AccountPageShell` breadcrumbs.
- `credits`: Replace the `/account/credits` page-level back link reference with `AccountPageShell` breadcrumbs.

## Impact

- **New files:**
  - `app/helpers/accountNav.ts` & `app/helpers/tests/accountNav.spec.ts`
  - `app/helpers/focusTrap.ts` & `app/helpers/tests/focusTrap.spec.ts` (the Tab wrap lifted out of `PathWeb.vue`, shared with the phone menu)
  - `app/components/Account/SideMenu.vue` & `app/components/Account/tests/SideMenu.spec.ts`
  - `e2e/account-navigation.spec.ts`
- **Modified files:**
  - `app/components/Account/PageShell.vue`
  - All 13 below-dashboard pages under `app/pages/account/` (`cv.vue`, `cvs.vue`, `profile.vue`, `score.vue`, `living.vue`, `regions.vue`, `paths/index.vue`, `paths/plan/[id].vue`, `progress.vue`, `reports/index.vue`, `reports/[id].vue`, `credits.vue`, `settings.vue`) plus `app/pages/account/index.vue`
  - `app/components/Account/Dashboard/Banner.vue`, `app/components/Account/Dashboard/NextMove.vue`, `app/components/Account/Dashboard/ScoreCard.vue`
  - `app/components/Account/Paths/PathWeb.vue` (uses the shared `focusTrap.ts`, no behaviour change)
  - `app/components/Account/CvUpload.vue`, `app/components/Account/Paths/PathFilters.vue`
  - `i18n/locales/en-GB/account.json` & `i18n/locales/en-US/account.json`
  - `FEATURE_STEPS.md`
  - Existing e2e specs: `e2e/dashboard-history.spec.ts`, `e2e/regions-ranking.spec.ts`, `e2e/money-and-place.spec.ts`, `e2e/credits.spec.ts`, `e2e/dashboard.spec.ts`, `e2e/cv-score.spec.ts`, `e2e/cv-confirm-form.spec.ts`, `e2e/consumer-profile.spec.ts`
- **APIs / Firestore / Rules / Costs:** None.
