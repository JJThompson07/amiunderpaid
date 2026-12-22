<!-- cspell:ignore mockups testid testids unscored backfilled echarts -->

# Technical Design

## Context

Verified current state on `docs/dashboard-history-decisions` (post-`dashboard` PR #226):

- **Salary writes (`server/utils/consumer/account.ts`):** `updateConsumerProfile` (`PATCH /api/account`, invoked by `app/components/Account/ProfileForm.vue` in both `'onboarding'` and `'settings'` modes) is the single path that sets `salary` on `consumer_accounts/{uid}`. `createConsumerAccount` initializes `createdAt` and sets `salary: null`. `deleteConsumerAccount` deletes `consumer_accounts/{uid}` and all sub-collections via `db.recursiveDelete(ref)` after checking `api_accounts/{uid}`, `users/{uid}`, and `auth.getUser(uid)`.
- **Client composables:**
  - `app/composables/useConsumerPay.ts` caches per-`uid` pay state in `useState('consumer-pay')` and exports `clearPay()`.
  - `app/composables/useConsumerAccount.ts` calls `clearSavedCvs()`, `clearConfirmedProfile()`, and `clearPay()` on `signOut()` and `deleteAccount()`, and calls `clearPay()` on `updateProfile()`.
  - `app/composables/useConfirmedCvProfile.ts` holds `versions` (newest first, max 10) and `latestVersion` (`versions[0] ?? null`), plus `scoreMeta`.
  - `app/composables/useSavedCvs.ts` holds `cvs` (newest first, max 10).
- **CV schema & scoring (`shared/utils/cvRead.ts`, `shared/utils/cvConfirm.ts`, `shared/utils/cvScore.ts`, `app/helpers/confirmProfileForm.ts`, `app/helpers/cvScoreView.ts`):**
  - `CvReadRole` has `title`, `employer`, `start`, `end`, `partTime`, `responsibilities`, `achievements`; `CvReadCareerBreak` has `start`, `end`.
  - Both `normalizeConfirmedCvProfile` (`shared/utils/cvConfirm.ts`) and `profileFromForm` (`app/helpers/confirmProfileForm.ts`) lowercase `end`, storing exact `'present'` for an ongoing role.
  - `CvScoreSummary` keeps `{ total, rulesVersion, scoredAt }` on older scored versions (all a score-over-time chart needs).
  - Role-specific score reasons (`achievements_role_no_results`, `achievements_role_no_numbers`, `timeline_missing_dates`) carry `params.roleIndex` (`number`) and map to short tips via `reasonMessages(reason, t).tip` in `app/helpers/cvScoreView.ts`.
  - `app/helpers/cvScoreView.ts` also provides `dashboardScore` and `scoreDelta`.
- **Dashboard (`app/pages/account/index.vue` & `app/components/Account/Dashboard/`):** renders `Banner.vue`, `ScoreCard.vue | PayCard.vue`, `QuickQuestions.vue`, `Your profile | Your CVs`, and `NextMove.vue` inside `AccountPageShell`.
- **Charts (`app/components/Section/Shared/IndustryTrendsChart.vue` & `app/components/Explorer/Map.vue`):** use `echarts` (`^6.1.0` in `package.json`), initializing client-only inside `onMounted` + `watch` + `nextTick`, handling resize, disposing on unmount / unready, and reading theme CSS variables via `getComputedStyle`.
- **Firestore rules & privacy policy:** `firestore.rules` already denies all client reads/writes under `consumer_accounts/{uid}/{document=**}`. `app/pages/privacy-policy.vue` gates `privacy-policy.consumers.body.*` on `consumerAccountsEnabled === true`.

## Goals / Non-Goals

**Goals:**

- Persist dated salary history (`consumer_accounts/{uid}/salary_history`) from onboarding, settings, and nudge actions, with atomic lazy backfill for pre-4b accounts and complete UK GDPR deletion.
- Compute salary update nudges (`12+` calendar months or career-profile current-role change) purely and deterministically in `shared/`, with per-trigger dismissal persisted on `consumer_accounts/{uid}` across devices.
- Keep 4a's dashboard in `app/pages/account/index.vue` intact while adding only the conditional salary nudge strip under the banner and the compact `"Your progress"` miniature-charts card after `"Your next move"`.
- Build `/account/progress` (`app/pages/account/progress.vue`) using tree-shaken `echarts/core` charts, a career timeline with breaks and role-level score tips, and a paginated unified history list.
- Enforce UK-only (`country: 'uk'`), `consumerAccountsEnabled`, `en-GB` date display, opaque server errors, `>= 80%` per-file unit test coverage, and mocked-endpoint Chromium + Firefox e2e coverage.

**Non-Goals:**

- Credits balance or buy button (Phase 5a), reports/paths/matches in history (Phase 5c+), tool cards (Phases 6–8), matched-jobs opt-in, or any production data writes.

## Decisions

### 1. Salary history storage, entry fields, cap, backfill, and Firestore rules

- **Firestore shape — sub-collection `consumer_accounts/{uid}/salary_history/{entryId}`:**
  - Chosen over an array field on `consumer_accounts/{uid}` to match `saved_cvs` and `cv_versions`, keep `consumer_accounts/{uid}` small and decoupled from `GET /api/account` (which settings/CV pages also call), and allow independent loading and error isolation for the Salary chart without affecting the profile or CV score cards.
  - **Entry fields (`SalaryHistoryEntry` in `shared/utils/salaryHistory.ts`):**
    ```ts
    export type SalaryHistorySource =
      'onboarding' | 'settings' | 'nudge' | 'unchanged' | 'backfill';

    export type SalaryHistoryEntry = {
      id: string;
      amount: number; // whole GBP, 1..10_000_000
      date: string; // ISO-8601 UTC timestamp
      source: SalaryHistorySource;
      roleTitle: string | null; // career profile's current role when saved; null when there was none
    };
    ```
  - **Cap:** Keep up to `SALARY_HISTORY_MAX_KEEP = 100` entries per account (sufficient for decades of updates while bounding Firestore reads/doc counts). When writing a new entry inside a transaction pushes the count past `100`, prune the oldest entries beyond `100` (`sort` newest-first by `date`, then `id`, delete `entries.slice(100)`), mirroring `cv_versions`'s pruning pattern.
- **When entries are recorded & how `roleTitle` is captured:**
  - **Identifying current role (`currentRoleTitleOf(profile, now)` in `shared/utils/salaryHistory.ts`):** inspect `profile.roles` (from `latestVersion`) for roles whose `end === 'present'` (normalized lowercase, matching `cvConfirm.ts` and `profileFromForm`). If multiple roles have `end === 'present'` (e.g. a full-time job alongside part-time work), prefer `!partTime` over `partTime`, then latest `start` (`parseYearMonth(role.start, 'start', now)`), then earlier index in `roles`. If no role has `end === 'present'`, return `null`.
  - **Role snapshot stored on a salary entry (revised in review, Josh 2026-12-22):** when saving a salary (`onboarding`, `settings`, `nudge`, `unchanged`, `backfill`), store `currentRoleTitleOf(latestVersion.profile)`, or `null` when there is no career profile or it has no current role. Never fall back to the account's free-text `jobTitle`: a CV words the same job differently ("Senior Platform Engineer" vs "Platform Engineer III"), so comparing the two would show "Your career profile has a new role" straight after a first CV for a job that hasn't changed. The decision compares against the role they had _in their career profile_ when they last saved a salary; with no career profile then, there is no baseline, the first career profile becomes it silently, and a real job change before that first CV is caught by the yearly clock.
  - **Settings saves vs non-salary edits:** `ProfileForm.vue` in `mode="settings"` submits `jobTitle`, `salary`, `socCode`, and `location` together. In `updateConsumerProfile`, record a `salary_history` entry ONLY when `salary` is non-null AND either `existing.salary === null` (`source: 'onboarding'`) or `salary !== existing.salary` (`source: 'settings'`). Editing only `location` or `jobTitle` in Settings does not write a duplicate salary entry or silently reset the 12-month clock. Clearing `salary` to `null` clears the current salary without erasing past history or writing a `null` entry.
  - **Nudge saves:** `POST /api/account/salary-history` with `{ action: 'save', salary }` records `source: salary === existing.salary ? 'unchanged' : 'nudge'` (updating `consumer_accounts/{uid}.salary` when changed); `{ action: 'unchanged' }` records `source: 'unchanged'` with `existing.salary`. Both clear `salaryNudgeDismissed: null` and set `updatedAt`.
- **Lazy backfill for existing accounts (zero production writes):**
  - Chosen over a one-off script: zero production writes in this PR, zero risk of an incomplete batch run, and works automatically the moment an existing user opens `/account`, `/account/progress`, or updates their salary. (No migration script is added.)
  - **Idempotency guarantee (cannot run twice):** Store `salaryHistoryBackfilledAt: string | null` on `consumer_accounts/{uid}` AND use the deterministic document ID `'backfill'` in `consumer_accounts/{uid}/salary_history/backfill`. Inside `db.runTransaction` (on both `getSalaryHistory` read and `updateConsumerProfile` salary write):
    1. Read `consumer_accounts/{uid}` and `salary_history` collection (or `salary_history/backfill`).
    2. Run backfill ONLY if `!account.salaryHistoryBackfilledAt` AND `typeof account.salary === 'number' && account.salary > 0` AND `salary_history` has 0 docs.
    3. Create `salary_history/backfill` via `transaction.create(...)` with `{ amount: account.salary, date: account.createdAt || account.updatedAt || nowIso, source: 'backfill', roleTitle: currentRoleTitle }` (`null` when no career profile current role exists) and update `consumer_accounts/{uid}` with `{ salaryHistoryBackfilledAt: nowIso }`.
    4. Any concurrent second reader either blocks on the transaction and then sees `salaryHistoryBackfilledAt !== null`, or fails `create` on `'backfill'` and retries cleanly against the committed state. Once `salaryHistoryBackfilledAt` is set (also set on first `'onboarding'` salary write), backfill can never run again even if history is pruned later.
- **Account deletion & Firestore rules:**
  - `deleteConsumerAccount` (`server/utils/consumer/account.ts`) already executes `db.recursiveDelete(ref)` on `consumer_accounts/{uid}`, deleting `salary_history` alongside `saved_cvs` and `cv_versions` (and `salaryNudgeDismissed` / `salaryHistoryBackfilledAt` on the parent doc). `server/utils/consumer/tests/account.spec.ts` will verify `salary_history` is deleted with `u1`, untouched for `u2`, and untouched when the keep-the-login check fails.
  - `firestore.rules` already denies all client reads/writes under `match /consumer_accounts/{uid} { allow read, write: if false; match /{document=**} { allow read, write: if false; } }`. Add explicit `salary_history` assertions to `tests/firestore.spec.ts`.

### 2. Salary nudge calculation, dismissal storage, and endpoints

- **Pure trigger & suppression (`shared/utils/salaryHistory.ts`):**
  - `monthsElapsedUtc(fromIso, now)` computes whole UTC calendar months elapsed, clamping the anniversary day to the target month's length (so `2024-02-29` -> `2025-02-28` counts as `12` months, while `2025-03-15` -> `2026-03-14` counts as `11`).
  - `evaluateSalaryNudge({ latestEntry, latestProfile, now, dismissal })`:
    1. If `!latestEntry` (no salary saved yet): `{ due: false }`.
    2. Compute `currentRole = latestProfile ? currentRoleTitleOf(latestProfile) : null`.
    3. `roleChanged = currentRole !== null && latestEntry.roleTitle !== null && normalizeRoleCompare(currentRole) !== normalizeRoleCompare(latestEntry.roleTitle)` (comparing trimmed, whitespace-collapsed, lowercased strings). An entry with `roleTitle: null` (saved with no career profile current role) never triggers `'role'`; only the yearly clock applies until the next salary save records a role.
    4. `months = monthsElapsedUtc(latestEntry.date, now)`, `yearCycle = Math.floor(months / 12)`, `yearDue = yearCycle >= 1`.
    5. If `!roleChanged && !yearDue`: `{ due: false }`.
    6. Active reason: `reason = roleChanged ? 'role' : 'year'` (`'role'` takes priority when both apply so the message names the new role).
    7. **Dismissal check (`SalaryNudgeDismissal` stored on `consumer_accounts/{uid}.salaryNudgeDismissed`):**
       ```ts
       export type SalaryNudgeDismissal = {
         reason: 'role' | 'year';
         roleTitle: string | null; // normalised currentRole at dismissal
         lastEntryDate: string; // latestEntry.date at dismissal
         yearCycle: number; // yearCycle at dismissal (0 if < 12m, >= 1 otherwise)
         dismissedAt: string;
       };
       ```
       Suppress ONLY when ALL hold:
       - `dismissal.lastEntryDate === latestEntry.date`
       - `!roleChanged || normalizeRoleCompare(currentRole) === dismissal.roleTitle` (if a newer/different role appears, show again!)
       - `yearCycle <= dismissal.yearCycle` (if dismissed before 12m and 12m later arrives, `yearCycle` becomes `1 > 0` so `'year'` fires; if dismissed at 12m, `yearCycle` stays `1` until 24m -> `2 > 1`)
         Otherwise `{ due: true, reason, currentSalary: latestEntry.amount, newRoleTitle: roleChanged ? currentRole : null, yearCycle, lastEntryDate: latestEntry.date }`.
- **Server endpoints (all under `server/api/account/`, UK-only, `defineConsumerHandler`, `requireConsumerAccountsEnabled()`, `limitConsumerByIp`, `requireConsumer`, `Cache-Control: private, no-store`, opaque errors):**
  1. `GET /api/account/salary-history` (`CONSUMER_IP_LIMITS.salaryHistoryRead = 60`): returns `{ entries, dismissal }` (triggering lazy backfill if needed).
  2. `POST /api/account/salary-history` (`CONSUMER_IP_LIMITS.salaryHistoryWrite = 20`): accepts `{ action: 'save', salary: number } | { action: 'unchanged' }`, writes transactionally, clears `salaryNudgeDismissed: null`, and returns HTTP `201` with `{ profile, entries, dismissal: null }`.
  3. `POST /api/account/salary-nudge/dismiss` (`CONSUMER_IP_LIMITS.salaryNudgeDismiss = 20`): reads `account`, `salary_history`, and latest `cv_versions` server-side, evaluates `evaluateSalaryNudge`, and if `due`, persists `salaryNudgeDismissed` on `consumer_accounts/{uid}` (if not due, returns `{ dismissal: account.salaryNudgeDismissed }` safely without trusting client-forged trigger payloads).
- **When the dashboard decides (revised in review, Josh 2026-12-22):** the nudge is evaluated only once salary history has loaded AND the career profile versions have settled (loaded or failed), so the strip never appears, disappears or changes wording as the two requests finish in either order. If the versions fail to load, `evaluateSalaryNudge` runs with `latestProfile: null`, so only the `'year'` reason can apply. If salary history fails, no nudge shows.
- **Client refresh & state isolation (`app/composables/useSalaryHistory.ts`):**
  - Stores `{ uid: string; entries: SalaryHistoryEntry[]; dismissal: SalaryNudgeDismissal | null } | null` in `useState('consumer-salary-history', () => null)`, gated on `uid` like `useConsumerPay` and `useConfirmedCvProfile`.
  - Cleared on `signOut` and `deleteAccount` in `useConsumerAccount.ts`. When `updateProfile` updates `salary`, refresh/clear salary history state so `/account` and `/account/progress` never show stale entries.
  - When the dashboard nudge saves a new salary (`saveSalaryFromNudge`), `useConsumerPay().clearPay()` and `loadPay(true)` run so `"Your pay"` updates immediately.

### 3. Charts architecture: `echarts/core` vs full `echarts`

- **Decision: Use tree-shaken `echarts/core`** (`LineChart` from `echarts/charts`; `GridComponent`, `TooltipComponent`, `MarkLineComponent` from `echarts/components`; `CanvasRenderer` from `echarts/renderers`).
- **Rationale:** Even though `/account` and `/account/progress` are behind login (`{ ssr: false }`), `Your progress` renders directly on `/account` (every signed-in consumer's landing page, including mobile). `echarts/core` omits map/geo, pie, radar, candlestick, heatmap, and dataZoom code used only by `Explorer/Map.vue` or full `echarts`, keeping the consumer account bundle lean while still using the exact same `echarts` (`^6.1.0`) dependency already in `package.json`.
- **Shared ECharts wrapper component (`app/components/Account/Progress/LineChart.vue`):**
  - Client-only `echarts.init(container.value)` inside `onMounted` + `watch` + `nextTick` (mirroring `IndustryTrendsChart.vue`).
  - Uses `ResizeObserver` on the container (when available, plus `window` `resize` listener) so charts fill their card's full width and adapt cleanly across breakpoints, and calls `chart.dispose()` on unmount and when switching back to non-chart states.
  - Reads `--primary-600` (`#14868d`), `--color-warning-500` (`#d38e1f`), `--color-warning-800` (`#793f1a`), and Slate neutrals via `getComputedStyle(document.documentElement)` / `document.body` (`CODE_STANDARDS.md` §5) with explicit hex fallbacks.
  - **Label & sizing rules (Josh, 2026-12-22):** never use SVG `viewBox` scaling; give the container explicit responsive Tailwind classes (`w-full h-36` for miniature cards on `/account`, `w-full h-64` for full cards on `/account/progress`) and fixed small font sizes (`11–12px`) for axis and point labels.
  - **CV score rules-change marker:** on the full chart, when adjacent plotted versions (`i - 1` and `i`) have different `rulesVersion`, insert a vertical dashed `markLine` at `xAxis: i - 0.5` in `warning-500` labelled `Rules v${curr.rulesVersion}` (`warning-800`), and show the note `"Scores before and after a rules change aren't strictly comparable."` underneath.
  - **Chart state matrix:**
    - `loading`: `<AmILoader />` inside card.
    - `error`: inline error + `"Try again"` button isolated to that card.
    - `points.length === 0` or `points.length === 1`: no ECharts canvas; shows the appropriate empty or single-point `"fills in as you update"` note on `/account/progress`, and is omitted on `/account`'s miniature `"Your progress"` card.
    - `points.length >= 2`: renders ECharts line chart with point labels (`36`, `42`, `48` or compact `£54k`, `£54k`, `£58k` / `£54.5k` when not whole thousands) and `Version N` / `en-GB` date labels (`Mar 2025`, or `14 Dec 2026` if two salary entries share the same `YYYY-MM`).

### 4. Career timeline & unified History list (`shared/utils/progressView.ts`)

- **Pure helper `shared/utils/progressView.ts`** (unit-tested at `>= 80%` coverage across all 4 metrics):
  - **Timeline (`buildCareerTimeline(version)`):**
    - Maps `version.profile.roles` (with `roleIndex`) and `version.profile.careerBreaks` into unified items, sorted newest-first using `parseYearMonth` (`end` descending, `'present'` first, then `start` descending, roles before breaks on ties, undated items last).
    - Attaches role-level score tips ONLY when `version.scoreStatus === 'scored'` and `fullCvScore(version.score)` exists, matching `reason.params.roleIndex === roleIndex` (covering `achievements_role_no_results`, `achievements_role_no_numbers`, and `timeline_missing_dates`), sorted by `pointsLost` descending.
    - Formats `en-GB` month/year strings (`Nov 2026 – now`, `Jul 2021 – Oct 2026`), showing `role.employer` when non-null and duration (`5.3 years` / months) when helpful, matching `progress.html`.
  - **History (`buildProgressHistory({ versions, salaryEntries, savedCvs })`):**
    - Built client-side from the three already-loaded composables (`useConfirmedCvProfile`, `useSalaryHistory`, `useSavedCvs`) — avoiding a redundant fourth API endpoint and keeping per-source failure handling clean.
    - Each item carries `{ id, kind: 'version' | 'salary' | 'cv', date, titleKey, titleParams, to }`:
      - `cv_versions`: links to `/account/score`, showing score (`Career profile Version 3 · CV score 48`) or unscored reason (`cap_reached`, `consent_required`, `ai_unavailable`, pre-3b `null`).
      - `salary_history`: links to `/account/settings#profile`, showing `"Salary confirmed: £54,000"` (`'unchanged'`), `"Salary recorded: £54,000"` (`'onboarding' | 'backfill'`), or `"Salary updated to £58,000"` (`'settings' | 'nudge'`).
      - `saved_cvs`: links to `{ path: '/account/cvs', query: { cv: cv.id } }`, showing `"Saved CV \"{name}\""`.
    - Sorted newest-first by timestamp (`Date.parse(date)` descending, deterministic tie-break `version` -> `salary` -> `cv`).
    - `/account/progress` displays `HISTORY_PAGE_SIZE = 5` items initially and increments visible count by `5` each time `"Show older"` is clicked until all items are shown.

### 5. Privacy policy & i18n

- `app/pages/privacy-policy.vue`: add paragraph `'7'` under `privacy-policy.consumers.body` (rendered only when `consumerAccountsEnabled === true`, matching `privacy-disclosures` spec) explaining dated salary history (`amount`, `date`, `source`, `roleTitle`), pre-4b backfill from `createdAt`, per-trigger reminder dismissal state, and permanent deletion alongside the account. Mark all new copy with `[JOSH_WORDING: ...]`.
- Update `account.delete.warning` in `i18n/locales/{en-GB,en-US}/account.json` (`[JOSH_WORDING: ...]`) to explicitly include salary history.
- Format all dates on `/account` nudge/progress card and `/account/progress` (charts, timeline, history) in `'en-GB'` via `formatShortDate(..., 'en-GB')` and `Intl.DateTimeFormat('en-GB', ...)`.

## Risks / Trade-offs

- **Existing e2e specs asserting 4a exclusions:** `e2e/dashboard.spec.ts` asserts `/credit|buy|timeline|update your salary/i` is absent on `/account`, and `e2e/support/consumerCv.ts` / `e2e/consumer-profile.spec.ts` mock `/api/account/**` without `/api/account/salary-history`. Updating `consumerCv.ts`, `consumer-profile.spec.ts`, and `dashboard.spec.ts` in the same PR keeps all e2e specs green while adding `e2e/dashboard-history.spec.ts`.
- **Two sources loading independently on `/account` and `/account/progress`:** Because `useConfirmedCvProfile` and `useSalaryHistory` load independently, if `versions` succeeds and `salary-history` fails, the CV score chart and timeline render normally while only the Salary chart card shows an error/retry (and the dashboard salary nudge safely stays hidden on load failure rather than showing an error banner on `/account`).
- **Bundle/Vite compatibility with `echarts/core`:** `tasks.md` includes a `pnpm typecheck` and `NITRO_PRESET=vercel pnpm build` check to verify `echarts/core` tree-shaking and TypeScript types resolve cleanly under Nuxt 4 / Vite.

## Open Questions

None. Every 4b decision in `docs/user-login-feature/user-login-feature.md` ("4b decisions (Josh, 21 Dec 2026)" and 22 Dec 2026 revisions) maps cleanly onto the verified codebase without gaps or conflicts.
