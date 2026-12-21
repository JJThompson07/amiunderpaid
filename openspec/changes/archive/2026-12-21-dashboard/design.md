<!-- cspell:ignore mockups testid testids unscored -->

# Technical Design

## Context

Verified current state in the codebase (`docs/dashboard-decisions` + merged `cv-score` PR #224):

- `app/pages/account/index.vue` currently renders:
  - Welcome banner (`data-testid="account-home"`) with `profile.displayName`, `/account/settings`, and `sign-out`.
  - When `!complete`: `AccountProfileForm` (`profile-onboarding`, 3/5) beside `cv-card` (2/5).
  - When `complete`: `profile-summary` (3/5) beside `cv-card` (2/5), a standalone `career-profile-card` row (`career-profile-band`, `career-profile-version`, `career-profile-score`, `career-profile-score-link`, `career-profile-open`, `career-profile-upload`, `career-profile-manual`, `career-profile-error`, `career-profile-retry`), and `what-next` (`what-next-check-pay`, built with `buildConsumerSalaryRoute` from `app/helpers/utility.ts`).
- `app/composables/useConfirmedCvProfile.ts` exposes `versions`, `latestVersion`, `scoreMeta`, `scoring`, `loaded`, `loading`, `loadVersions`, `scoreVersion`, and fires `autoScore` in the background when `result.autoScoreDue` is true (`loadVersions(true)` on `/account` already triggers it).
- `shared/utils/cvScore.ts` defines `CvScoreResult`, `CvScoreSummary` (`{ total, rulesVersion, scoredAt }`), `topFixesOf`, `CV_SCORE_MONTHLY_CAP` (`20`), `fullCvScore`, and `CvScoreAction` (`'missing_section' | 'role_order' | 'spelling_flag' | 'pick_job_group'`).
- `app/helpers/cvScoreView.ts` exports `scorePageView`, `scoredJob`, `reasonMessages`, `bestFixes`, `fixPoints`, `areaReasons`, `scoreHistory`, and `ringOffset`.
- `app/components/Account/CvScore/Areas.vue` starts with `open = ref(new Set<CvScoreAreaId>())` (all areas collapsed) and `:inert="!open.has(area.id)"`; `app/components/Account/CvScore/Reason.vue` renders each `<li data-testid="cv-score-reason">` with inline actions for `missing_section`, `role_order`, and `spelling_flag` (`PATCH /api/account/cv/versions/[version]/score`) and a `<NuxtLink to="/account/settings">` for `pick_job_group`.
- `app/components/Account/CvScore/Ring.vue` renders the SVG ring (`w-32 h-32`, white strokes) using `ringOffset`.
- `server/utils/engine/computeBenchmark.ts` exposes `computeBenchmark(event, input)` with `EngineInput.includeLive` (`false` skips `fetchLive` and `chooseLive` completely — zero Reed calls) and calls `scoreBenchmark(country, salary, baselines, live)`.
  - **Important verified detail in `server/utils/engine/baselines.ts`:** `getMicroBaselines` and `getMacroBaselines` catch Firestore errors internally and return `null`s (`microNational: null, microRegional: null, dataYear: null`) rather than throwing. Therefore, when `pay.get.ts` calls `computeBenchmark` with `includeLive: false`, a Firestore/data outage manifests as `baselines.microNational === null && baselines.microRegional === null` (not a thrown exception), which `server/utils/consumer/pay.ts` MUST detect and turn into an opaque `503`!
- `shared/utils/consumerAccount.ts` & `server/utils/consumer/account.ts` store `salary`, `jobTitle`, `socCode`, `matchedRole`, `location`, and `locationGss` on `consumer_accounts/{uid}` (verified UK-only, `country: 'uk'`).
- `app/assets/css/main.css` defines `primary-*`, `secondary-*`, `positive-*`, `warning-*` tokens used by `docs/user-login-feature/private/mockups/dashboard.html`.

All consumer pages and API routes remain UK-only (`country: 'uk'`) and gated behind `consumerAccountsEnabled` (`AGENTS.md` §7).

## Goals / Non-Goals

**Goals:**

- Rework `app/pages/account/index.vue` to match the 4a decisions (`docs/user-login-feature/user-login-feature.md`) and approved mock-up (`docs/user-login-feature/private/mockups/dashboard.html`).
- Serve the `"Your pay"` card from an authenticated, switch-gated `GET /api/account/pay` endpoint using official ONS ASHE baselines (`includeLive: false`, zero Reed calls, zero salary in URLs).
- Extract open in-place quick questions in a pure unit-tested function in `shared/utils/cvScore.ts` and deep-link `"Answer now"` directly to the first open question on `/account/score`.
- Preserve working testids wherever elements survive and document every testid transition explicitly.

**Non-Goals:**

- Credits balance or buy button (Phase 5a).
- Full score/salary history lists, metrics over time, career timeline preview, or salary update nudges (Phase 4b).
- Tool cards (Define Your Path, Climb the Ladder, Make Your Case — Phases 6–8).
- Production data writes or opt-in storage for `"Jobs that match you"`.

## Decisions

### 1. The pay card's server endpoint (`GET /api/account/pay`)

- **Route & Auth:** Create `server/api/account/pay.get.ts` wrapped in `defineConsumerHandler`:
  1. `requireConsumerAccountsEnabled()` first (opaque `404` when `consumerAccountsEnabled !== true`).
  2. `await limitConsumerByIp(event, 'payRead')` (`60` requests/min in `CONSUMER_IP_LIMITS`).
  3. `const { uid } = await requireConsumer(event)` (Firebase ID token verification per `CODE_STANDARDS.md` §7; opaque `401` if missing/invalid).
  4. `const account = await getConsumerAccount(uid)` (`404` if no account doc exists).
  5. Read `salary`, `socCode`, `matchedRole`, `location`, `locationGss` exclusively from `account` — **never** accept query parameters or request body, so no salary ever appears in a URL (`CODE_STANDARDS.md` §9.8).
- **Why `requireSiteRequest` (`CODE_STANDARDS.md` §9.9) does NOT apply:**
  - `requireSiteRequest(event)` in `server/utils/siteRequest.ts` guards unauthenticated website endpoints (`/api/engine/benchmark`, `/api/market-data/jobs`, `/api/market-data/salary`) that serve Reed-derived data or the arbitrary-query benchmark sold by `/v1/benchmark`. Additionally, `server/utils/tests/siteRequestCallers.spec.ts` asserts that handlers calling `requireSiteRequest(event)` use `defineEventHandler` with `requireSiteRequest(event)` first.
  - `GET /api/account/pay` serves **zero Reed data** (`includeLive: false`), exposes **zero arbitrary query surface** (it has no query params and omits `score`/MCA, `takeHome`, `economics`, `p10`/`p90`, and `live`), and is already gated by `requireConsumer(event)` (Firebase Bearer token) + `limitConsumerByIp` + `requireConsumerAccountsEnabled()`, matching every other `/api/account/**` route.
  - **Deliberate exception, accepted (Josh, 21 Dec 2026):** a signed-in user can still change their saved job group and area (`PATCH /api/account`) and then read this endpoint, so in two steps it returns official percentiles for any SOC and area. That is accepted: it needs a login, both calls are per-IP rate-limited, it returns official ONS figures only (never Reed), and it gives no score, take-home, economics or `p10`/`p90`. Do not add `requireSiteRequest` here; the reviewer should treat this as a known, accepted exception to `CODE_STANDARDS.md` §9.9.
- **Engine call & response shape (`shared/utils/consumerPay.ts` + `server/utils/consumer/pay.ts`):**
  - If `!account.salary || account.salary <= 0`, return `{ status: 'missing_salary' }`.
  - If `!account.socCode`, return `{ status: 'missing_job_group', salary: account.salary }`.
  - Otherwise call `computeBenchmark(event, { country: 'UK', soc: account.socCode, title: account.jobTitle, location: account.location, salary: account.salary, includeLive: false })` (which uses `baselines` and `scoreBenchmark` internally with zero Reed calls).
  - Select baselines using the same rule as `server/utils/engine/economics.ts` (`rolePay`): use `engine.baselines.microRegional` when `engine.basis !== 'national' && engine.baselines.microRegional?.p50`, otherwise fall back to `engine.baselines.microNational` with `basis: 'national'`.
  - **Engine/data failure detection:** Because `getMicroBaselines` in `server/utils/engine/baselines.ts` catches Firestore errors and returns `null`s instead of throwing, if neither `microRegional?.p50` nor `microNational?.p50` is positive, throw an opaque `503` (`Pay data temporarily unavailable.`) so the UI renders its retry state while the rest of `/account` stays unaffected.
  - **Returned payload (`status: 'ready'`):**
    ```ts
    export type ConsumerPayReady = {
      status: 'ready';
      salary: number;
      typicalPay: number;
      lowerQuarter: number | null;
      upperQuarter: number | null;
      difference: number; // salary - typicalPay
      jobGroupName: string; // resolution.title || account.matchedRole || baselines.officialTitle
      areaName: string; // UK region name (resolveUkLocation(account.location)?.regionName) when basis !== 'national', else 'UK'
      accountLocation: string | null; // account.location (e.g. 'Belfast' for the NI fallback notice)
      basis: RegionalBasis; // 'regional' | 'regional-estimated' | 'regional-parent' | 'national'
      dataYear: number | null;
    };
    ```
- **Pay card states & ONS credit:**
  - **Loading:** inline `<AmILoader />` inside the card.
  - **Error (`503` / network failure):** card shows error message + `"Try again"` button; rest of `/account` is unaffected.
  - **`missing_salary` / `missing_job_group`:** prompts to complete profile in `/account/settings#profile`.
  - **`ready` (regional):** shows `£58,000`, `£4,400 below typical pay` / `above` / `in line`, `"for {jobGroupName} in {areaName}"`, lower-quarter to upper-quarter range bar (via pure `payBarPosition(salary, lowerQuarter, typicalPay, upperQuarter)` in `shared/utils/consumerPay.ts`: piecewise linear mapping `[p25, p50] -> [0%, 50%]` and `[p50, p75] -> [50%, 100%]`, clamped `[0%, 100%]`, so `typicalPay` sits at `50%` and the user dot sits on the true side of `Typical`), `"Official figures (ONS, {year}). Live job adverts are on the full results."`, and `"See your full pay check"` (`buildConsumerSalaryRoute`). (If `lowerQuarter === null || upperQuarter === null || lowerQuarter >= upperQuarter`, omit the bar and show `"Typical {typicalPay}"` cleanly.)
  - **`ready` (national fallback, `basis === 'national'`):** used when `account.location` is absent or has no ASHE Table 15 regional figure (e.g. Northern Ireland). Labelled explicitly on the card (e.g. `"National UK figure"` badge/note, and `"across the UK (no regional breakdown for {accountLocation})"` when `accountLocation` is set).
- **Caching & cross-user isolation:**
  - `server/utils/engine/baselines.ts` caches public ASHE tables in memory by `country|soc|region|year` (never per user or salary).
  - `GET /api/account/pay` sets `Cache-Control: private, no-store` (`setResponseHeader(event, 'Cache-Control', 'private, no-store')`) so no CDN or shared proxy ever caches a user's personal salary response.
  - On the client, `useConsumerPay()` (`app/composables/useConsumerPay.ts`) stores `{ uid: string; data: ConsumerPayResponse } | null` in `useState('consumer-pay', () => null)`, gated by `state.value?.uid === user.value?.uid` (matching `useSavedCvs` and `useConfirmedCvProfile`). `clearPay()` is called by `useConsumerAccount` on `signOut`, `deleteAccount`, and `updateProfile` (whenever profile fields change), and `/account` calls `loadPay(true)` on mount so stale figures never survive across users or edits.

### 2. Quick questions extraction (`shared/utils/cvScore.ts`) & `/account/score` deep link

- **Which reasons count as "quick questions":**
  - Only reasons on the **latest version** when `latestVersion.scoreStatus === 'scored'` and `fullCvScore(latestVersion.score)` is non-null. (When `latestVersion` is unscored, any older full score shown on `/account/score` is view-only and `PATCH .../score` returns `409`, so quick questions are **not** shown.)
  - Within `score.areas`, include reasons whose `action` is one of the in-place `PATCH .../score` answer actions:
    - `'missing_section'` (`"Does this apply to you?"` / `"No, not relevant"` / `"Yes, add ..."`)
    - `'role_order'` (`"Sort newest first"` / `"Keep my order"`)
    - `'spelling_flag'` (`"This is correct"`)
  - Exclude `'pick_job_group'`, because it is not an in-place answer on `/account/score` (it links to `/account/settings` and requires re-saving).
- **Pure function in `shared/utils/cvScore.ts`:**
  - Export `QUICK_QUESTION_ACTIONS = ['missing_section', 'role_order', 'spelling_flag'] as const`, `CvQuickQuestionAction`, `CvQuickQuestion = { id: string; area: CvScoreAreaId; reason: CvScoreReason; action: CvQuickQuestionAction }`, and `quickQuestionsOf(score: CvScoreResult | CvScoreSummary | null | undefined): CvQuickQuestion[]`.
  - Returns `[]` if `fullCvScore(score)` is `null`. Otherwise collects matching reasons with their `area`, sorted by `reason.pointsLost` descending, then original area/reason order (matching `topFixesOf` so the highest-value question comes first).
- **View formatting & `/account/score` deep-link:**
  - `app/helpers/cvScoreView.ts` adds `scoreDelta(versions)` (comparing the latest shown score against the next earlier scored version `v.score !== null`, returning `{ delta: number; previousVersion: number } | null`) and `quickQuestionPrompt(question, t)` (turning each `CvQuickQuestion` into its concise dashboard prompt and short list label).
  - On `/account`, `"Answer now"` links to `{ path: '/account/score', query: { question: questions[0].id } }`.
  - On `/account/score`, `AccountCvScoreAreas.vue` accepts an optional `focusQuestionId?: string | null` prop (and puts `id="question-${reason.id}"` + `scroll-mt-24` on each `<li data-testid="cv-score-reason">` in `Reason.vue`). Once `versionsLoaded && view.score && !view.showChecklist`, a post-hydration watcher checks `route.query.question` once: if a matching reason exists in `view.score.areas`, it adds that area to `open` in `AccountCvScoreAreas`, waits `await nextTick()`, and calls `scrollIntoView({ block: 'center' })` on the element (gracefully ignoring unknown or already-answered IDs).

### 3. Dashboard loading, unscored, and older-score states (`app/pages/account/index.vue`)

| State                                                                                                             | Banner (`account-home`)                                                                       | CV score card (`cv-score-card`)                                                                                                                                         | Quick questions                               | Your profile (`profile-summary`)                                                 | Your next move (`what-next`)                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `!complete` (incomplete profile)                                                                                  | Greeting + `subtitle-incomplete`                                                              | Not rendered (onboarding form shown beside `cv-card`)                                                                                                                   | Hidden                                        | `profile-onboarding` shown                                                       | Hidden                                                                                                                                                                      |
| `complete`, `!versionsLoaded` (loading)                                                                           | Greeting + inline loader in career area                                                       | Header + `<AmILoader />`                                                                                                                                                | Hidden                                        | Profile fields shown; career strip waits                                         | `"Check your pay in full"` + `"Jobs that match you"` (CV card waits or shows once loaded)                                                                                   |
| `complete`, `versionsError`                                                                                       | Greeting only                                                                                 | Inline error + `"Try again"` (`cv-score-card-retry`)                                                                                                                    | Hidden                                        | Profile fields shown; no career strip                                            | `"Check your pay in full"` + `"Jobs that match you"`                                                                                                                        |
| `complete`, `!latestVersion` (no career profile)                                                                  | Greeting + `"Upload a CV"` + `"Fill it in myself"`                                            | Dashed prompt (`"Your free CV score"` + `"Upload a CV"` / `"Fill it in myself"`)                                                                                        | Hidden                                        | Profile fields shown; no career strip                                            | `"Get your free CV score"` (`/account/cv`), `"Check your pay in full"`, `"Jobs that match you"`                                                                             |
| `complete`, `latestVersion` scored                                                                                | `"Here's how we see you"` + job/band + `score/100`, `effectiveYears`, `skills.length`         | Ring, delta pill (`scoreDelta`), version/date, `"Your best fix"`, `"See your full score"`                                                                               | Shown if `quickQuestionsOf(score).length > 0` | Profile fields + `"Career profile · Version N · Band"` + `"Open career profile"` | `"Improve your CV score"` (`N left this month`), `"Check your pay in full"`, `"Jobs that match you"`                                                                        |
| `complete`, `latestVersion` unscored (`cap_reached` / `ai_unavailable` / `consent_required`) + earlier full score | `"Here's how we see you"` + job/band + earlier score`/100`, `effectiveYears`, `skills.length` | Status notice (+ retry for `ai_unavailable`, consent CTA for `consent_required`) + earlier ring, `"Last scored: Version X"`, `"Your best fix"`, `"See your full score"` | Hidden (`409` view-only)                      | Profile fields + career strip                                                    | `"Improve your CV score"` (`/account/profile`) or `"Get your free CV score"` (`/account/score` for `consent_required`), `"Check your pay in full"`, `"Jobs that match you"` |
| `complete`, `latestVersion` unscored + earlier number-only `CvScoreSummary`                                       | Same as above (uses `summary.total`)                                                          | Status notice + earlier ring (`summary.total`), `"Last scored: Version X"`, brief note (no `"Your best fix"` since areas aren't kept), `"See your full score"`          | Hidden                                        | Profile fields + career strip                                                    | Same as above                                                                                                                                                               |
| `complete`, `latestVersion` unscored + NO earlier score                                                           | `"Here's how we see you"` + job/band + `'—'`, `effectiveYears`, `skills.length`               | Status notice (no ring, no best fix) + `"See your full score"` (or `"Get your CV score"` for `consent_required`)                                                        | Hidden                                        | Profile fields + career strip                                                    | `"Get your free CV score"` (`/account/score` for `consent_required`) or `"Improve your CV score"`, `"Check your pay in full"`, `"Jobs that match you"`                      |

### 4. `data-testid` continuity and intentional changes

- **Surviving unchanged:** `account-home`, `sign-out`, `profile-onboarding`, `profile-summary`, `profile-summary-role`, `profile-summary-job-title`, `profile-summary-matched-role`, `profile-summary-salary`, `cv-card`, `cv-card-count`, `cv-card-error`, `cv-card-retry`, `cv-card-list`, `cv-card-item`, `cv-card-in-use`, `cv-card-limit`, `cv-card-manage`, `cv-card-link`, `what-next`, `what-next-check-pay`, `career-profile-band`, `career-profile-version`, `career-profile-open` (the career strip inside `profile-summary`).
- **Replaced / new:**
  - `career-profile-card` -> replaced by `cv-score-card` (Row 2 left) and `profile-career-strip` (inside `profile-summary`).
  - `career-profile-error` / `career-profile-retry` -> `cv-score-card-error` / `cv-score-card-retry` inside `cv-score-card`.
  - `career-profile-score` / `career-profile-score-link` -> `cv-score-card-total` / `cv-score-card-link` inside `cv-score-card` (plus `account-home-metrics` in the banner).
  - `career-profile-upload` / `career-profile-manual` -> `account-home-upload` / `account-home-manual` (in the empty banner) and `cv-score-card-upload` / `cv-score-card-manual` (in the empty CV score card).
  - New elements: `account-home-summary`, `account-home-metrics`, `cv-score-card-delta`, `cv-score-card-fix`, `cv-score-card-status`, `pay-card`, `pay-card-salary`, `pay-card-difference`, `pay-card-context`, `pay-card-bar`, `pay-card-fallback`, `pay-card-source`, `pay-card-link`, `pay-card-error`, `pay-card-retry`, `quick-questions`, `quick-questions-count`, `quick-questions-answer`, `what-next-cv`, `what-next-jobs`.
- Existing e2e tests (`e2e/consumer-profile.spec.ts`, `e2e/cv-confirm-form.spec.ts`, `e2e/cv-score.spec.ts`) are updated explicitly in Section 8 of `tasks.md` to reflect the 4a card structure (`what-next` link count `2`, `cv-score-card` error/retry and score link). `e2e/saved-cvs.spec.ts` and `e2e/cv-upload.spec.ts` continue passing with zero changes.

### 5. Component breakdown & styling

- Extract cohesive dashboard sub-components under `app/components/Account/Dashboard/` (`Banner.vue`, `ScoreCard.vue`, `PayCard.vue`, `QuickQuestions.vue`, `NextMove.vue`) so `app/pages/account/index.vue` remains concise and readable.
- Reuse `AccountCvScoreRing.vue` by adding `variant?: 'hero' | 'card'` (default `'hero'`) rather than duplicating the SVG ring math.
- All Tailwind classes use `app/assets/css/main.css` tokens (`primary-*`, `secondary-*`, `positive-*`, `warning-*`, `slate-*`) and the `min-[900px]:` responsive breakpoint matching `AccountPageShell` and existing `/account` pages (`CODE_STANDARDS.md` §5).

## Risks / Trade-offs

- **E2E tests referencing the retired `career-profile-card` and single-link `what-next`:** Updating those 3 existing spec files in the same PR keeps CI green while preserving every assertion's intent (independent error/retry, auto-score in background, score link to `/account/score`, `buildConsumerSalaryRoute` query params).
- **Swallowed Firestore errors in `baselines.ts`:** Checking `if (!microRegional?.p50 && !microNational?.p50)` in `server/utils/consumer/pay.ts` prevents silent failures from rendering bogus `£0` comparisons and ensures an opaque `503` + retry button on the pay card.

## Open Questions

None. Every 4a decision in `docs/user-login-feature/user-login-feature.md` maps cleanly onto the existing codebase and ASHE/ESCO data without gaps or conflicts.
