<!-- cspell:ignore mockups testid testids unscored backfilled -->

# Proposal

## Why

Phase 4a (`dashboard`, PR #226) gave UK consumers a live `/account` dashboard with their latest CV score, official-figures `"Your pay"` comparison, quick questions, profile, saved CVs, and next move, while intentionally deferring metrics over time, history, the career timeline, and salary update nudges to Phase 4b (`docs/user-login-feature/user-login-feature.md`, "4b decisions (Josh, 21 Dec 2026)").

This change (`dashboard-history`, Phase 4b) tracks dated salary history from onboarding, settings, and nudges; adds a slim salary update nudge strip and a compact `"Your progress"` miniature-charts card to `/account`; and introduces `/account/progress` (`app/pages/account/progress.vue`) for full ECharts score and salary charts, the career timeline with breaks and score tips, and a unified history list of everything the user has saved.

## What Changes

### Scope

- **Salary history persistence & lazy backfill (`consumer_accounts/{uid}/salary_history`):**
  - Record a dated salary history entry (`amount`, `date`, `source`: `'onboarding' | 'settings' | 'nudge' | 'unchanged' | 'backfill'`, and `roleTitle` / current role when saved) whenever a consumer saves a salary at onboarding or changes their salary in `/account/settings` (`updateConsumerProfile` in `server/utils/consumer/account.ts`, verified as the single existing server write path for `salary`), or acts on the dashboard salary nudge.
  - Lazily backfill existing pre-4b accounts that already have a positive `salary` with one initial `'backfill'` entry dated `account.createdAt` inside a Firestore transaction guarded by a `salaryHistoryBackfilledAt` marker and deterministic `'backfill'` doc ID so it can never run twice (zero production writes in this change).
  - Delete `salary_history` alongside the rest of the consumer account (`deleteConsumerAccount`'s `recursiveDelete`), verified by unit tests, and deny all direct client reads/writes in `firestore.rules` + `tests/firestore.spec.ts`.
- **Salary update nudge & authenticated endpoints:**
  - Pure unit-tested trigger & dismissal helper in `shared/utils/salaryHistory.ts` (`isSalaryNudgeDue`): triggers when the latest salary entry is 12 or more calendar months old, or when the latest career profile's current role (`end === 'present'`) differs from the role stored on the latest salary entry.
  - Authenticated, per-IP rate-limited, `consumerAccountsEnabled`-gated endpoints returning opaque errors:
    - `GET /api/account/salary-history`: returns entries (newest first) + `dismissal` (performing lazy backfill if due).
    - `POST /api/account/salary-history`: saves a new salary (`action: 'save'`) or confirms unchanged (`action: 'unchanged'`), adding a dated entry, clearing dismissal, and returning updated profile + history so the client clears and refreshes `"Your pay"`.
    - `POST /api/account/salary-nudge/dismiss`: stores per-trigger dismissal on `consumer_accounts/{uid}` (`salaryNudgeDismissed`) so hiding holds across devices until the next trigger fires.
- **Dashboard additions on `/account` (`app/pages/account/index.vue`):**
  - Keep 4a's dashboard layout intact and add only:
    1. A slim `"Update your salary"` nudge strip directly below the greeting banner (shown only when due), offering inline salary save, `"It hasn't changed"`, and dismiss (`×`).
    2. A compact `"Your progress"` card after `"Your next move"`, displaying miniature ECharts line charts (`CV score` and `Salary`) side by side (stacked on mobile) with title + change since the first point, each point labelled with its figure and version/date underneath, no y-axis scale, no rules-change marker, and no notes; omitting any chart with fewer than two points (and showing a `"builds as you update"` message when neither qualifies); plus a `"View your progress"` button to `/account/progress`.
- **New page `/account/progress` (`app/pages/account/progress.vue`):**
  - Same `country: 'uk'` and `['consumer-enabled', 'consumer']` middleware gating inside `AccountPageShell`.
  - Renders in exact top-to-bottom order (stacking on mobile `< 900px`): back link to `/account`, title/intro, `CV score` ECharts line chart | `Salary` ECharts line chart (`min-[900px]:grid-cols-2`), then `Your career` timeline | `History` list (`min-[900px]:grid-cols-2`).
  - **Charts:** powered by tree-shaken `echarts/core` (client-only init, resize observer/window resize, dispose on unmount, `CODE_STANDARDS.md` §5 CSS tokens), filling their card's full width with normal small text labels, handling loading, 0/1-point note, 2+ points, rules-change dashed marker + note on CV score, `"It hasn't changed"` note on Salary, and independent card-only error + retry.
  - **Your career timeline:** roles from `latestVersion.profile.roles` and `careerBreaks` ordered newest first, showing title, employer when kept, formatted `en-GB` dates, career breaks in place, short role-level tips from the latest scored version's `roleIndex` reasons, `"Open career profile"` link (`/account/profile`), or upload/manual prompts when no career profile exists.
  - **History:** unified client-merged list (newest first) of career profile versions (score or unscored reason, linking to `/account/score`), salary entries (updated/confirmed/recorded, linking to `/account/settings#profile`), and saved CVs (`Saved CV "{name}"`, linking to `/account/cvs?cv={id}`), showing 5 items before `"Show older"`, plus the note that future tool reports/paths/matches will join this list.
- **Privacy policy & i18n:**
  - Add `[JOSH_WORDING: ...]` consumer disclosure for salary history and dismissal in `app/pages/privacy-policy.vue` (`en-GB` and `en-US`, hidden when `consumerAccountsEnabled` is `false`) and all 4b UI strings in `i18n/locales/{en-GB,en-US}/account.json` (dates displayed in `en-GB`).

### Non-Goals

- Credits balance, buy button, or paid reports in history (Phase 5a/5c).
- Tool cards (`Define Your Path`, `Climb the Ladder`, `Make Your Case` — Phases 6–8).
- Matched-jobs opt-in or storage.
- Any production data migration or production database writes.

## Capabilities

### New Capabilities

- `dashboard-history`: Salary history storage and lazy backfill (`consumer_accounts/{uid}/salary_history`), salary update nudge calculation and per-trigger dismissal (`GET/POST /api/account/salary-history`, `POST /api/account/salary-nudge/dismiss`), the miniature `"Your progress"` card and nudge strip on `/account`, and the `/account/progress` page (ECharts score/salary charts, career timeline with breaks and score tips, and unified history with `"Show older"`).

### Modified Capabilities

- `dashboard`: Add the conditional salary nudge strip under the banner (refreshing `"Your pay"` on save) and the compact `"Your progress"` card after `"Your next move"` on `/account`, replacing the temporary 4a prohibition on nudges and progress charts while keeping credits and tool cards excluded.
- `consumer-profile`: Record `salary_history` on onboarding/settings salary saves in `updateConsumerProfile`, include `salary_history` and nudge dismissal state in UK GDPR account deletion (`DELETE /api/account`) and its deletion warning, and clear salary history/nudge client state on sign-out and deletion.
- `privacy-disclosures`: Disclose salary history entries (amount, date, source, current role at save, pre-4b backfill, nudge dismissal state, and deletion with the account) inside `/privacy-policy` when `consumerAccountsEnabled` is `true` (with `[JOSH_WORDING: ...]`), omitted when `false`.
- `firestore-rules`: Explicitly cover `consumer_accounts/{uid}/salary_history/{entryId}` under the server-only `consumer_accounts` rule and verify with a Firestore rules test.

## Impact

- **New runtime dependencies:** None (`echarts` `^6.1.0` is already in `package.json`).
- **Branch & PR delivery:** One PR on `feat/dashboard-history` cut from `docs/dashboard-history-decisions` (which contains the 4 doc commits holding all 4b decisions) into `main`, UK-only (`country: 'uk'`), gated behind `consumerAccountsEnabled`.
- **Database / rules:** No `firestore.rules` syntax change needed (`match /{document=**}` under `consumer_accounts/{uid}` already denies all client reads/writes); add explicit `salary_history` test in `tests/firestore.spec.ts`. Zero production data writes.
- **Tests:** Unit tests for new `shared/`, `server/`, `app/helpers/`, and `app/composables/` files (`>= 80%` per-file coverage on all 4 metrics), updated `e2e/dashboard.spec.ts` / `e2e/consumer-profile.spec.ts` / `e2e/support/consumerCv.ts`, and new `e2e/dashboard-history.spec.ts` (mocked endpoints only, Chromium + Firefox).
