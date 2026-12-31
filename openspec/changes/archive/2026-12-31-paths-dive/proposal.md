<!-- cspell:ignore dived diveable unbuilt unscored amiunderpaid -->

# Proposal: Define Your Path — AI Path Dive ("How do I get here?", Phase 6d-3)

## Why

Phases **6d-1**, **6d-2a**, and **6d-2b** gave signed-in UK and US (`usAccountsEnabled`) consumers the 1-credit whole-tree unlock, the five instant filters, Keep going from any end job, instant skill gaps, kept paths (`Keep it`, max 5), and the free Define Your Path report. What's missing is the paid **AI path dive** (`"How do I get here?"`) settled in `docs/user-login-feature/user-login-feature.md` ("6d decisions", "6d-2b decisions", and "6d-3 decisions") and wired into the AI cost tracking system merged in PR #260 (`ai-usage-tracking`): turning any concrete path on screen — including multi-hop Keep going chains — into a structured, actionable plan with real-stage background progress, 2 free rewrites, Version C presentation, and report/PDF integration.

## What Changes

1. **Tool pricing activation & AI tracking (`shared/utils/credits.ts`, `server/utils/aiUsage.ts`):**
   - Flip `'define_your_path_dive'` in `TOOL_CREDIT_COSTS` (`shared/utils/credits.ts`) from `comingSoon: true` to `comingSoon: false` (`usesAi: true`, flat `costs: 1` credit, read from `getToolCreditCost('define_your_path_dive')`, editable on `/admin/ai-requests`). Do **not** add a second entry.
   - Run every initial dive and rewrite through `callTrackedAi` (`server/utils/aiUsage.ts`) with `toolId: 'define_your_path_dive'`, `depth: 'deeper'` (`AI_DEPTH_MODELS.deeper`, Claude Opus 5.5), and `country: account.country`. Initial dives charge `lockedPrice` (resolved once when the dive starts); free rewrites record `creditsCharged: 0` (`NO_CHARGE`).
   - Enforce `expectedCost` on `POST /api/account/paths/dive` using `isPriceAboveExpected` (`server/utils/consumer/creditPrices.ts`), returning HTTP `409` (`reason: 'price-changed'`, `{ cost }`) before starting a job, calling Anthropic, or charging, handled on the client via `cvErrorParams` / `isReadRefusal` (`app/helpers/cvErrorMessage.ts`).

2. **Pre-flight & background job with Firestore status (`server/api/account/paths/dive*.ts`, `server/utils/consumer/pathDive.ts`, `firestore.rules`, `tests/firestore.spec.ts`):**
   - **Pre-flight first (`CODE_STANDARDS.md` §10):** Test `@vercel/functions` `waitUntil` on a Vercel preview deployment (checking `NITRO_PRESET=vercel pnpm build` bundling, `maxDuration`, and completion after the browser disconnects) and record the verified result in `design.md` before building on it, with a concrete fallback (keeping the `fetch` open in root layout state while writing the same real-stage status doc) if `waitUntil` does not keep work alive past the response.
   - Store one active dive status doc per account at `consumer_accounts/{uid}/path_dive_jobs/current` (server-only in `firestore.rules`, verified in `tests/firestore.spec.ts`), writing real stages (`reading_cv` → `checking_skills` → `writing_actions` → `checking_over`), `status` (`'writing' | 'ready' | 'failed'`), `lockedPrice`, and `startedAt`.
   - Enforce **one dive at a time per account** in a Firestore transaction (`409` `'dive-in-progress'`), automatically expiring any doc still in `'writing'` past `PATH_DIVE_TIMEOUT_MS` (`300_000` ms) to `'failed'` (`errorReason: 'timed-out'`, `0` charge) on status reads, path loads, or new dive starts so the UI never sticks.
   - Charge `lockedPrice` via `writeCreditSpend` (`server/utils/consumer/credits.ts`, `toolId: 'define_your_path_dive'`, `depth: null`) **only** inside the final commit transaction once the AI reply passes strict schema validation (`PATH_DIVE_SCHEMA`). Zero charge on provider failure, timeout, refusal, invalid JSON/schema, or commit-time insufficient balance.
   - Skip all Firestore dive writes (`path_dive_jobs`, `dives`, `keptPaths`, `credit_ledger`) when `process.env.E2E === 'true'` (`CODE_STANDARDS.md` §10).

3. **AI prompt, stripping & fixed shape (`shared/utils/pathDive.ts`, `server/utils/cv/prompt.ts`, `server/utils/consumer/pathDive.ts`):**
   - Add `buildPathDivePrompt` beside `buildCvPrompt` in `server/utils/cv/prompt.ts`.
   - Cover the **whole path** (`1..15` moves: the tree route plus up to `KEEP_GOING_MAX_DEPTH = 4` Keep going hops of up to `PATH_MAX_MOVES = 3` each, never cut to 3). The request carries `segmentLengths` beside `socs` so the server can check each segment, and `KEEP_GOING_MAX_DEPTH` moves from `KeepGoing.vue` into `shared/utils/skills.ts` so page and server share it.
   - Give the dive its own AI client (`PATH_DIVE_AI_TIMEOUT_MS = 240_000`, `maxRetries: 0`) and `PATH_DIVE_MAX_TOKENS`: the CV reads' 50 s timeout and 16k token cap are too small for a 15-move plan. The live run (task 3.8) checks a longest-path dive fits.
   - Read the confirmed profile with a new read-only `readLatestConfirmedProfile` in `server/utils/cv/versions.ts` (none exists today). Read anonymised confirmed CV profile skills/experience (via `anonymiseScoringText` from `server/utils/cv/scoreReadWithAi.ts` + `stripContactDetails` from `server/utils/cv/stripPersonalDetails.ts`, never sending names, employers, emails, links, postcodes, or personal salary) when confirmed profile exists, otherwise the jobs' own essential/desirable skills, using the 6d-2b `stepSkillGaps` and `hardRequirements` data directly (no new import).
   - Require `PATH_DIVE_SCHEMA` JSON via `output_config`: `totalTime`, `totalTimeNote`, and for every move (`soc` matching `steps[i].soc`), `roughTime`, `3..5` actions (`type: 'learn' | 'practise' | 'lead' | 'get_seen'`, `summary`, `detail`, `time`, `effort: 'low' | 'medium' | 'high'`, `skillGapsClosed: string[]`), and `watchOuts` (`title`, `detail`). Treat any schema/count/SOC mismatch as `'failed'` (`0` charge).

4. **"How do I get here?" buttons & real-stage progress toast (`app/components/Account/Paths/`, `app/components/Toast/PathDive.vue`, `app/composables/usePathDive.ts`, `app/layouts/default.vue`):**
   - Extend `ChosenPathPanel.vue`, `PathList.vue`, and `KeepGoing.vue` (forwarding `prefixSteps` recursively so Keep going paths carry the full route from the user's starting job) with `"How do I get here?"` (or `"Writing your plan…"`, `"Another plan is being written"`, or `"See your plan"`).
   - Add `app/composables/usePathDive.ts` and `app/components/Toast/PathDive.vue` (wrapping `ToastGeneric.vue` in `app/layouts/default.vue` inside `<ClientOnly>`) polling `GET /api/account/paths/dive/status` while `'writing'`, showing real stages and rough time left, positioned bottom-right on desktop and bottom-of-screen above `CookieBanner.vue` (`z-[110]`) on phones, following across pages. Hiding it does not stop the job; done shows `"Your plan is ready"` + `"See your plan"` until opened or closed; failure shows `"You haven't been charged"` + `"Try again"`; finished plans also wait on `/account` and `/account/paths`.

5. **Plan page (Version C), theme scales & 2 free rewrites (`app/assets/css/main.css`, `app/pages/account/paths/index.vue`, `app/pages/account/paths/plan/[id].vue`, `app/components/Account/Paths/Plan*.vue`):**
   - Add `violet` (`50–950`) and `plum` (`50–950`) scales to `@theme` in `app/assets/css/main.css` with verified contrast (`white` on `600`, `700` on `50`): **Learn** = `violet`, **Practise** = `secondary`, **Lead** = `plum`, **Get seen** = `slate`.
   - Move `app/pages/account/paths.vue` to `app/pages/account/paths/index.vue` (avoiding Nuxt parent-layout collision) and add `/account/paths/plan/[id]` (`app/pages/account/paths/plan/[id].vue`).
   - Render Version C (mock-up boards 6–8): focus move panel with `Banner.vue` gradient header (`from-primary-600 via-primary-700 to-secondary-700`), breadcrumb (`You now → …`), folded total time + `"varies"` note, white `rounded-3xl` action cards with `"Start here"` on action 1, warning-coloured watch-outs, divider + `slate-100` later-moves panel (summary lines + `"Show the full detail"`), Climb the Ladder end-job link (`Coming soon`), and bottom rewrite (`PAID_REPORT_MAX_REGENERATIONS = 2`, 3 versions total) & favourite/comparison controls. When `account.socCode` updates to the next step's job, the later move automatically becomes the focus.

6. **Kept-path cap exclusion, Define Your Path report, PDF, Share/Public exclusion & Privacy Policy (`server/utils/consumer/paths.ts`, `shared/utils/reports.ts`, `shared/utils/reportPdfLayout.ts`, `server/utils/reports/pdf.ts`, `app/components/Account/Reports/`, `i18n/`):**
   - Extend `StoredKeptPath` on `path_unlocks/{socCode}.keptPaths` (`dived?: boolean`, `diveId?: string | null`) and store dive versions in `consumer_accounts/{uid}/path_unlocks/{socCode}/dives/{diveId}` (with `versions/{1..3}`). Dived paths are kept automatically and excluded from the `MAX_KEPT_PATHS = 5` cap (and protected from free `"Remove"`). A dived Keep going route isn't one of the tree's routes, so its kept entry is built from the validated segments (`joinedRoutePath`) with a snapshot of its hop jobs' hard requirements.
   - Include the chosen path's favourite plan (actions and watch-outs per move) on `/account/reports/path_{socCode}` (`PathReport.vue`) and in its PDF (`pathReportPdfLayout` + `drawPathReportPdf` + `PdfModal.vue`, overflowing across pages cleanly). Keep plans on other kept paths readable on the report page only, never in the PDF.
   - Ensure share images (`app/helpers/shareImage.ts`, `ShareModal.vue`) and signed-out public links (`resolvePublicReport`, `/r/[id]`) **never** include any dive plan.
   - Update `i18n/locales/{en-GB,en-US}/{account,privacy-policy}.json` in lockstep (`[JOSH_WORDING: ...]`, `{'@'}`, `t(key, named, count)` plurals).

## Scope

- `shared/utils/{credits,reports,reportPdfLayout,skills}.ts` + new `shared/utils/pathDive.ts`
- `app/assets/css/main.css`, `app/helpers/{cvErrorMessage,pathsView,reportView}.ts`
- `app/composables/{useCareerPaths,useConsumerAccount,useConsumerReports}.ts` + new `app/composables/usePathDive.ts`
- `app/components/Account/Paths/{ChosenPathPanel,PathList,KeepGoing}.vue` + new `PathDivePlan.vue` (or plan subcomponents) + new `app/components/Toast/PathDive.vue` + `app/layouts/default.vue`
- `app/components/Account/Dashboard/NextMove.vue`, `app/pages/account/index.vue`
- `app/pages/account/paths/index.vue` (moved from `paths.vue`) + new `app/pages/account/paths/plan/[id].vue`
- `app/components/Account/Reports/{PathReport,PathPdfPages,PathPdfBlock,PdfModal,VersionsView}.vue`
- `server/utils/cv/{prompt,versions}.ts`, `app/components/Account/Paths/KeepGoing.vue` (`KEEP_GOING_MAX_DEPTH` moves to `shared/`), `server/utils/consumer/{account,paths}.ts`, `server/utils/reports/{pdf,store}.ts` + new `server/utils/consumer/pathDive.ts`
- `server/api/account/paths/dive.post.ts`, `dive/status.get.ts`, `dive/dismiss.post.ts`, `dive/[id].get.ts`, `dive/[id].patch.ts`
- `tests/firestore.spec.ts`, `i18n/locales/{en-GB,en-US}/{account,privacy-policy}.json`
- Unit tests (`>= 80%` per file) and mocked e2e tests (`e2e/paths-dive.spec.ts`) in Chromium & Firefox, desktop & phone.

## Non-goals

- Repricing the dive by path length (Josh reviews from `/admin/ai-requests` data later).
- Done ticks, `"1 of 4 done"`, or checking actions against CV (`BACKLOG.md`).
- Climb the Ladder matching or interview practice (Phase 8): only the coming-soon end-job link.
- Promotional prices (`BACKLOG.md`).
- Enabling `usAccountsEnabled` in production (built for both `uk` and `usa`, switch stays off).

## Capabilities

### Modified Capabilities

- `credits`: Activate `'define_your_path_dive'` (`comingSoon: false`) and include it in `2`-regeneration paid reports.
- `ai-usage-tracking`: Track `'define_your_path_dive'` (initial paid dive + `0`-credit rewrites) via `callTrackedAi` and enforce `expectedCost` `409` refusal.
- `dashboard`: Extend `GET /api/account/paths` with `dives` and free-kept counts; exclude dived paths from `MAX_KEPT_PATHS = 5`; add background dive endpoints, global real-stage toast, `"How do I get here?"` buttons (including Keep going hops), and `/account/paths/plan/[id]` (Version C + `violet`/`plum` scales).
- `reports`: Render the chosen path's favourite plan on `PathReport.vue` and in the PDF, keep other kept paths' plans on the page only, and guarantee share images and `/r/[id]` never show any plan.
- `firestore-rules`: Explicitly cover `path_dive_jobs` and `path_unlocks/{socCode}/dives` under server-only `consumer_accounts/{uid}/{document=**}` and test in `tests/firestore.spec.ts`.
- `privacy-disclosures`: Update Section 3 (Anthropic) and Section 7 (`consumers.body.3`, `9`, `12`) for path plans in both locales.

## Impact

- **New files (and why each could not extend an existing file):**
  - `shared/utils/pathDive.ts`: `shared/utils/skills.ts` (`1,782` lines) is imported by offline scripts under plain `tsx`; putting `PATH_DIVE_SCHEMA`, `PathDivePlan`, `parsePathDivePlan`, and stage definitions in `pathDive.ts` (mirroring `cvRead.ts` / `cvScoreRead.ts`) keeps `skills.ts` focused and avoids bundling AI schemas into import scripts.
  - `server/utils/consumer/pathDive.ts`: `server/utils/consumer/paths.ts` (`906` lines) handles tree reads, unlocks, pay hydration, Keep going, and kept paths; isolating AI prompt execution, `callTrackedAi` invocation, background job lifecycle, timeout recovery, and dive persistence in `pathDive.ts` keeps both modules single-purpose (`CODE_STANDARDS.md` / `<code_quality>`).
  - `server/api/account/paths/dive.post.ts`, `dive/status.get.ts`, `dive/dismiss.post.ts`, `dive/[id].get.ts`, `dive/[id].patch.ts`: Nitro file-based routing maps one HTTP route + method per file alongside `unlock.post.ts`, `chosen.post.ts`, `kept.post.ts`, `keep-going.get.ts`, and `pay.get.ts`.
  - `app/composables/usePathDive.ts`: Manages global cross-page dive polling, stage progress, and toast state across `default.vue` and `/account/paths/**` without loading tree data into the layout on non-account routes (`useCareerPaths.ts` manages tree/filter state).
  - `app/components/Toast/PathDive.vue`: Follows `CODE_STANDARDS.md` §4 (`Toast*` prefix, wrapping `ToastGeneric.vue` like `Toast/AffiliateOffer.vue` does) so `default.vue` stays clean.
  - `app/pages/account/paths/plan/[id].vue` & `app/components/Account/Paths/DivePlanView.vue`: Dedicated route and Version C presentation component for a path's plan, separate from the tree explorer in `app/pages/account/paths/index.vue`.
  - `e2e/paths-dive.spec.ts`: Keeps mocked dive, toast, plan, rewrite, PDF, and public-link tests focused rather than overloading `e2e/paths-gaps-and-report.spec.ts` or `e2e/reports.spec.ts`.
