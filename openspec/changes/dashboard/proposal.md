<!-- cspell:ignore mockups testid testids unscored -->

# Proposal

## Why

Phase 3b (`cv-score`, PR #224) added deterministic CV scoring and `/account/score`, while `/account` (`app/pages/account/index.vue`) still renders the Phase 1b/3a layout: a standalone career profile card, no CV score visual, no quick questions shortcut, no live pay summary against official figures, and only a single `"What next"` link.

This change (`dashboard`, Phase 4a) reworks `/account` into the approved dashboard (`docs/user-login-feature/private/mockups/dashboard.html`) per the **4a decisions (Josh, 21 Dec 2026)** in `docs/user-login-feature/user-login-feature.md`: greeting and `"Here's how we see you"` banner, CV score and official-data `"Your pay"` side by side, a conditional `"Quick questions"` row that deep-links to `/account/score`, compact `"Your profile"` and `"Your CVs"`, and `"Your next move"` with the live options plus the `"Jobs that match you"` coming-soon card.

## What Changes

- **Rework `/account` (`app/pages/account/index.vue`)** in the approved 4a top-to-bottom order (stacking in the same order on mobile `< 900px`):
  1. **Greeting + `"Here's how we see you"` banner:** `"Hi, {displayName}"` plus Account settings and Sign out. Once a career profile exists (`latestVersion`), shows the `"Here's how we see you"` pill, matched job group and band (band only when no role has a job group), and three headline numbers: CV score, effective years (`version.experience.effectiveYears`), and skills count. Before a career profile exists, shows a prompt with `"Upload a CV"` (`/account/cv`) and `"Fill it in myself"` (`/account/profile?mode=manual`).
  2. **CV score | Your pay (2 columns on desktop `min-[900px]:`):**
     - **CV score card:** score ring, delta since the previous scored version (e.g. `"+6 since Version 2"`, omitted when no earlier scored version exists), `"Your best fix"` worth the most points (`topFixesOf` / `bestFixes`), and `"See your full score"` (`/account/score`). Handles loading, independent load errors with retry, pre-career-profile prompt (`"Upload a CV"` / `"Fill it in myself"`), unscored latest versions (`cap_reached`, `ai_unavailable`, `consent_required`), and older number-only `CvScoreSummary` fallbacks. Continues triggering `useConfirmedCvProfile().loadVersions(true)` (including background `autoScore` when `autoScoreDue` is true).
     - **Your pay card:** fetches `GET /api/account/pay` independently and shows the user's stored salary, pounds above/below typical pay, job group and area context (with a clear national-fallback label when no area or regional figure exists), a lower-quarter to upper-quarter range bar with typical pay marked, ONS data attribution (`Official figures (ONS, {year}). Live job adverts are on the full results.`), and `"See your full pay check"` linking via `buildConsumerSalaryRoute`. Shows an inline retry on `503` without affecting the rest of the page, and helpful prompts if salary or job group are missing.
  3. **Quick questions row (full width, hidden when none):** renders open in-place questions from the latest scored version (`missing_section`, `role_order`, `spelling_flag` — never `pick_job_group`, and never shown on view-only older scores while the latest version is unscored), showing the question count, the first question, the remaining open questions, and `"Answer now"` linking to `/account/score?question=<reasonId>` (which opens the target area after hydration/load and scrolls to that question).
  4. **Your profile | Your CVs (3/5 + 2/5 on desktop `min-[900px]:`):** compact `"Your profile"` card (job title, matched role/SOC, area, salary, plus the `"Career profile · Version N · {band} band"` + `"Open career profile"` strip when a career profile exists) beside `"Your CVs"` (preserving the existing compact list, `"N of 10"`, `"In use"` badge, `"Manage CVs"`, `"Upload a CV"`, and independent error/retry).
  5. **Your next move (3 columns on desktop `min-[900px]:`):** `"Improve your CV score"` (`/account/profile`, showing remaining monthly scored saves out of `CV_SCORE_MONTHLY_CAP = 20`) or `"Get your free CV score"` (`/account/cv` or `/account/score` for `consent_required`), `"Check your pay in full"` (`buildConsumerSalaryRoute`), and `"Jobs that match you"` (`"Coming soon"` badge, static card only — no checkbox, nothing stored).
- **New authenticated server endpoint `GET /api/account/pay` (`server/api/account/pay.get.ts`) + helper `server/utils/consumer/pay.ts`:**
  - Switch-gated (`requireConsumerAccountsEnabled`), per-IP rate-limited (`limitConsumerByIp(event, 'payRead')`), Firebase ID-token authenticated (`requireConsumer`), reading `salary`, `socCode`, `matchedRole`, `location`, and `locationGss` strictly from `consumer_accounts/{uid}` (never from URL/query params).
  - Calls `computeBenchmark(event, { ..., includeLive: false })` so **zero** live job-board calls (no Reed calls) occur, returning official ASHE figures (`typicalPay`, `lowerQuarter`, `upperQuarter`, `difference`, `jobGroupName`, `areaName`, `basis`, `dataYear`) or structured `missing_salary` / `missing_job_group` states, and throwing opaque `503` when official pay data is unavailable.
- **Pure quick-questions extraction (`shared/utils/cvScore.ts`) & pay-bar math (`shared/utils/consumerPay.ts`):**
  - Export `quickQuestionsOf` in `shared/utils/cvScore.ts` and `payBarPosition` + pay response types in `shared/utils/consumerPay.ts`.
  - Add `scoreDelta` and quick-question summary helpers in `app/helpers/cvScoreView.ts`.
- **Deep-link landing on `/account/score` (`app/pages/account/score.vue`, `app/components/Account/CvScore/Areas.vue`, `Reason.vue`):**
  - Read `?question=<reasonId>` after hydration/versions load, expand the containing area accordion, and scroll the matching question `<li>` into view cleanly below the fixed header (`scroll-mt-24`).
- **Explicit 4a exclusions (preserved):**
  - No credits balance or buy button (Phase 5a).
  - No history list beyond version delta, no metrics over time, no timeline preview, and no salary update nudges (Phase 4b).
  - No tool cards (Define Your Path, Climb the Ladder, Make Your Case — Phases 6–8).

## Capabilities

### New Capabilities

- `dashboard`: The reworked `/account` 4a consumer dashboard (`app/pages/account/index.vue`), server-computed official-figures `"Your pay"` endpoint (`GET /api/account/pay`), quick-questions extraction (`quickQuestionsOf`) and deep-link navigation to `/account/score`, coming-soon `"Jobs that match you"` placeholder, and UK-only `consumerAccountsEnabled` gating.

### Modified Capabilities

- `consumer-profile`: Update `/account` home layout and expectations (replacing the standalone `career-profile-card` row and single-card `"What next"` section with the 4a dashboard order, Score | Pay row, Quick questions row, compact Profile | CVs row, and 3-card `"Your next move"` row, while documenting surviving vs updated `data-testid`s).
- `cv-score`: Support opening `/account/score` at a specific open in-place question (`?question=<reasonId>`) by expanding its area and scrolling to the question after hydration and data load.

## Impact

- **New runtime dependencies:** None.
- **Branch & PR delivery:** One PR on `feat/dashboard` (cut from `docs/dashboard-decisions`, which ships the 4a decisions doc commit) into `main`, gated behind `consumerAccountsEnabled` and UK-only (`country: 'uk'`).
- **Firestore rules / indexes / production data:** None (`consumer_accounts/{uid}` already holds `salary`, `socCode`, `matchedRole`, `location`, `locationGss`; `computeBenchmark` reads existing ASHE collections via `firebase-admin`). Zero production data writes.
- **Existing tests updated for intentional `/account` layout changes:** `e2e/consumer-profile.spec.ts`, `e2e/cv-confirm-form.spec.ts`, and `e2e/cv-score.spec.ts` (plus new `e2e/dashboard.spec.ts`, unit tests, and i18n keys in `en-GB` and `en-US`).
