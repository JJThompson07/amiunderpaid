<!-- cspell:ignore dived diveable unbuilt unscored amiunderpaid -->

# Tasks: Define Your Path — Compare Two Paths (`paths-compare`, Phase 6e)

> **New files & why each cannot extend an existing file:**
>
> - `shared/utils/pathCompare.ts`: `shared/utils/skills.ts` (`1,797` lines) is imported by offline import scripts under plain `tsx` (`CODE_STANDARDS.md` §8), and `shared/utils/pathDive.ts` (`488` lines) owns dive schemas/route helpers; keeping comparison schema, three-way skill split, deterministic summary pieces, and canonical pair IDs in `pathCompare.ts` keeps offline scripts clean and files single-purpose.
> - `server/api/account/paths/compare.post.ts`, `compare/[id].get.ts`, `compare/[id].patch.ts`: Nitro file-based routing maps one HTTP route and method per handler file alongside `dive.post.ts` and `dive/[id].*`; all business logic lives in the generalised `server/utils/consumer/pathDive.ts` and `pathDiveStore.ts`.
> - `app/components/Account/Paths/PathComparePanel.vue` & `PathCompareSwapPicker.vue`: `app/pages/account/paths/index.vue` (`843` lines) and `PathList.vue` (`419` lines) are already substantial; isolating the overlay panel and swap/job-search picker keeps components small and single-purpose.
> - `server/utils/consumer/pathCompare.ts` (implementation note): the comparison's start, job and commit live here rather than in `pathDive.ts`, which would have passed about 1,300 lines. It reuses `pathDive.ts`'s exported job helpers (`claimPathJobSlot`, `updateJob`, `pathJobClient`, `providerErrorFor`, `answerJsonOf`, `logFailure`), so there is still one job slot and no twin store.
> - `app/helpers/pathCompareView.ts` and `app/composables/usePathCompare.ts` (implementation note): task 3.1's helpers live in their own file beside `pathsView.ts` (about 900 lines), and the open A/B pair is a small `useState` composable, so a Compare button several Keep going lists deep opens the panel without passing events up.
> - `app/components/Account/Paths/PathCompareDetail.vue` (implementation note): the detailed summary (offer, verdict, versions, favourite, rewrite, verify and top-up states) is a third component under the panel, which would otherwise have passed 600 lines.
> - Deviations (implementation notes): `useCareerPaths` has no `markCompared`; when a comparison job turns ready, `usePathDive` reloads the paths (`loadCareerPaths(true)`), because a comparison changes the kept keys, the paid keys, the free count, `extraKeptPaths` and `comparisons` at once, and the server is already the one place that works those out. Keep going skills come from a `knownEssentialSkills` computed that merges the tree's skills with every cached Keep going answer. The chosen path panel needed no change: it renders its path through `PathList.vue`, which carries the Compare button. `reportsMock.ts` needed no change: the report detail comes from `consumerCv.ts`'s paths source.
> - `e2e/paths-compare.spec.ts`: `e2e/paths-dive.spec.ts` (`24.7 KB`) covers dive lengths, extensions, and plan reports; isolating 6e comparison flows keeps Playwright specs modular and fast.

## 1. Open Question Gate & Shared Catalog / Helpers (`shared/utils/`)

- [x] 1.1 **Josh's decision (1 Jan 2027): one AI write at a time per account.** A detailed comparison and a `"How do I get here?"` path plan share the single `consumer_accounts/{uid}/path_dive_jobs/current` slot (`409` `'dive-in-progress'` while either is `'writing'`); while one is being written, the other's button says to wait.
- [x] 1.2 Generalise `shared/utils/credits.ts` and `shared/utils/tests/credits.spec.ts` (`>= 80%` per-file coverage):
  - Add `'define_your_path_compare'` to `CREDIT_TOOL_IDS` and `TOOL_CREDIT_COSTS` (`usesAi: true`, `label: 'Define Your Path: detailed comparison'`, `purpose`, `where`, flat `costs: 1`, `comingSoon: false`).
  - Verify `creditCostFor('define_your_path_compare') === 1`, `resolveToolCosts`, `PRICED_CREDIT_TOOLS` (`8` priced tools), and `parseLedgerEntry` with `toolId: 'define_your_path_compare'` and `depth: null`.
- [x] 1.3 Create `shared/utils/pathCompare.ts` and `shared/utils/tests/pathCompare.spec.ts` (`>= 80%` per-file coverage):
  - Add `PATH_COMPARE_SCHEMA`, `PathCompareFit`, `PathCompareSideSummary`, `PathCompareAiResult`, `PathCompareSummary`, `PathCompareDetailResponse`, `PathCompareRequest`, `PATH_COMPARE_AI_TIMEOUT_MS`, `PATH_COMPARE_MAX_TOKENS`, `PATH_COMPARE_STAGE_ETA_SECONDS`, `parsePathCompareResult`, `parsePathCompareRequest`, `pathCompareId`, `parsePathCompareId`, `comparePairKey`, and `orientComparisonResult` (mapping `betterFit` `'a' ↔ 'b'` and swapping `pathA ↔ pathB` when viewed in reversed order).
  - Add pure free-comparison helpers built beside `pathSkillGaps` (`shared/utils/skills.ts`):
    - `pathUniqueSkillGaps` (reusing `pathSkillGaps`, deduplicating by `skill.id`, tracking `noListedSkills` and `mode`);
    - `splitComparisonSkills` (`onlyA`, `shared`, `onlyB`, counts, `hasUnlistedA/B`);
    - `buildPathComparisonSummary` returning structured i18n sentence descriptors (pay difference, missing-pay handling, skill counts + licence differences, same-end-job A/B disambiguation — zero concatenated English).
  - Unit test: three-way skill split (`onlyA`, `shared`, `onlyB`), `buildPathComparisonSummary` across pay gaps/ties/missing pay, skill/licence combinations, and identical end-job disambiguation, `parsePathCompareResult` (valid, malformed, extra keys, missing fields, wrong enum/counts), `parsePathCompareRequest` (valid tree & Keep going routes, self-comparison rejected), `pathCompareId` / `parsePathCompareId` order invariance, and `orientComparisonResult` in both orders.
- [x] 1.4 Generalise `shared/utils/pathDive.ts` (`PathDiveJobView`, `PathDiveSummary` adding optional `totalTime?: string | null`, and `PathDiveJobView` adding `kind: 'dive' | 'compare'` and `compare?: { socsA; segmentLengthsA; socsB; segmentLengthsB } | null`), `shared/utils/skills.ts` (`CareerPathsResponse` unlocked fields `paidKeptKeys`, `extraKeptPaths`, `comparisons`, and `dives[key].totalTime`), `shared/utils/reports.ts` (`ReportPathComparison`, `DefineYourPathReportDetail.comparisons` and `paidKeptKeys`), and update `shared/utils/tests/{pathDive,skills,pathReport,reportPdfLayout}.spec.ts` (`>= 80%` per-file coverage):
  - Assert `pathReportPdfLayout` ignores `comparisons` completely.

## 2. Server Prompt, AI Tracking, Storage & Endpoints (`server/`)

- [x] 2.1 Generalise `server/utils/cv/prompt.ts` and `server/utils/cv/tests/prompt.spec.ts` (`>= 80%` per-file coverage):
  - Add `buildPathComparePrompt` (naming jobs by title rather than "Path A"/"Path B", instructing British vs US English, forbidding first steps, and requiring verdict + trade-offs + risks/checks).
- [x] 2.2 Generalise `server/utils/consumer/pathDiveStore.ts` (`StoredPathDiveDoc`, `PathDiveJobDoc`, `toJobView`, `readFavouritePlan` and new `pathCompareRef`, `compareVersionRef`, `StoredPathCompareDoc`, `StoredPathCompareVersion`, `readFavouriteComparison` beside `readFavouritePlan`, defaulting missing `job.kind` to `'dive'`).
- [x] 2.3 Generalise `server/utils/consumer/paths.ts` and `server/utils/consumer/tests/paths.spec.ts` (`>= 80%` per-file coverage):
  - Generalise `freeKeptCountOf` to `!entry.dived && !entry.compared` and `updateConsumerKeptPaths` (`POST /api/account/paths/kept`) to refuse removing any entry with `entry.dived || entry.compared` (`409`).
  - Generalise `divesOf` to surface `totalTime` from `keptPaths` only (no extra read; an entry without it shows "See your plan" with no time).
  - Generalise `getConsumerPaths` (unlocked) to include `paidKeptKeys`, `extraKeptPaths` (hydrated `CareerPathView` + `segmentLengths` for kept Keep going paths absent from `tree.r`, pricing and slicing `essentialSkills` for their step SOCs), and `comparisons` (from `keptComparisons`, zero extra doc reads).
  - Generalise `getConsumerPathsReport` to include `paidKeptKeys` and `comparisons` (reading each saved comparison's `favouriteVersion` via `readFavouriteComparison`).
  - Verify `getPublicPathData` (`paths.ts`) and `resolvePublicReport` (`server/utils/reports/store.ts`) + `drawPathReportPdf` (`server/utils/reports/pdf.ts`) never include `comparisons` or comparison text.
- [x] 2.4 Generalise `server/utils/consumer/pathDive.ts` and `server/utils/consumer/tests/pathDive.spec.ts` (`>= 80%` per-file coverage):
  - Update `commitPlan` and `setPathDiveFavourite` to store `totalTime: plan.totalTime` on the matching `keptPaths` entry.
  - Generalise shared job helpers (`updateJob`, `providerError`, `diveClient` / `aiClient`, `anonymisedDiveProfile`, `expireStaleDiveJob`, `dismissPathDiveJob`, `writesAllowed`) to support `kind: 'dive' | 'compare'` with no twin job/store files.
  - Add `startPathCompare`, `runPathCompareJob`, `getPathCompare`, and `setPathCompareFavourite`:
    - Validate both routes via reused `resolvePathDiveRoute`, refuse self-comparison (`400`) and locked trees (`403` `'paths-locked'`).
    - Resolve `cost = await getToolCreditCost('define_your_path_compare')` once, refuse `isPriceAboveExpected` (`409` `'price-changed'`), check balance (`402` `'insufficient-credits'`), lock `lockedPrice`, claim `path_dive_jobs/current` (`409` `'dive-in-progress'` while writing).
    - Strip personal details via `anonymisedDiveProfile` (only when `aiProfileConsentAt` is set; zero name, employers, or personal salary).
    - Call `callTrackedAi` (`toolId: 'define_your_path_compare'`, `depth: 'base'`, `claude-sonnet-5-5`, `PATH_COMPARE_SCHEMA`, `buildPathComparePrompt`), validate via `parsePathCompareResult`.
    - Charge `lockedPrice` via `writeCreditSpend` (`toolId: 'define_your_path_compare'`, `depth: null`) ONLY inside final commit transaction; write `comparisons/{compareId}` + `versions/{n}`, add/upgrade **both** paths in `keptPaths` (`compared: true`, built via `joinedRoutePath` when Keep going hops are present) outside `MAX_KEPT_PATHS = 5`, update `keptComparisons`, sync `reports/path_{socCode}`, and mark job `'ready'`.
    - Paid rewrites (`rewrite: true`) charge `getToolCreditCost('define_your_path_compare')` with no limit and keep all earlier versions.
    - AI failure (429/5xx), timeout, invalid output, or stale job past `PATH_DIVE_TIMEOUT_MS` sets `'failed'` with zero charge and opaque `503`.
    - Ensure every server write skips under `process.env.E2E === 'true'` (`writesAllowed()`, `CODE_STANDARDS.md` §10).
- [x] 2.5 Add Nitro endpoints `server/api/account/paths/compare.post.ts`, `server/api/account/paths/compare/[id].get.ts`, and `server/api/account/paths/compare/[id].patch.ts` + tests in `server/api/account/tests/pathDive.spec.ts` (or `paths.spec.ts`), verifying `requireConsumerAccountsEnabled()`, `requireConsumer`, `emailVerified === true` (`403` on POST), IP & user rate limits (`429`), `Cache-Control: private, no-store`, and opaque errors (`CODE_STANDARDS.md` §9.3–§9.4).
- [x] 2.6 Update `server/utils/tests/aiUsageEnforcement.spec.ts` and `server/utils/aiUsageAdmin.ts` tests (if needed) to confirm `'define_your_path_compare'` is enforced and surfaced automatically on `/admin/ai-requests` (`purpose` and `where` columns already present from `docs/6e-decisions`).
- [x] 2.7 Update `tests/firestore.spec.ts` and `server/utils/consumer/tests/account.spec.ts`:
  - Assert client/admin access to `consumer_accounts/{uid}/path_unlocks/{socCode}/comparisons/{compareId}` and `versions/{v}` is denied (`assertFails`).
  - Assert `deleteConsumerAccount` (`db.recursiveDelete(ref)`) removes `comparisons` and `versions` alongside `path_unlocks` and `path_dive_jobs`.

## 3. Helpers, Composables, Toast, UI Components & i18n (`app/`, `i18n/`)

- [x] 3.1 Generalise `app/helpers/pathsView.ts` and `app/helpers/tests/pathsView.spec.ts` (`>= 80%` per-file coverage):
  - Add pure view helpers for assembling full Keep going comparison routes (`joinedComparisonPath` re-basing `gainOverUserPct` against `userPay` and merging `essentialSkills` via `mergeEssentialSkills`), filtering `socsWithoutPay` to tree SOCs (`Object.hasOwn(tree.j, soc)`), and searching `tree.r` by job title/group (`searchTreePathsForSwap`).
- [x] 3.2 Generalise `app/composables/useCareerPaths.ts` and `app/composables/tests/useCareerPaths.spec.ts` (`>= 80%` per-file coverage):
  - Expose loaded `keepGoing` responses / merged `essentialSkills` for Keep going comparisons, add `markCompared` (updating `keptPathKeys`, `paidKeptKeys`, `keptCount` when freeing a free-kept slot, `extraKeptPaths`, and `comparisons`), and update `markDived` to record `paidKeptKeys` and `totalTime`.
- [x] 3.3 Generalise `app/composables/usePathDive.ts` and `app/composables/tests/usePathDive.spec.ts` (`>= 80%` per-file coverage):
  - Add `startCompare`, `loadComparison`, `setCompareFavourite`, update `setJob` to handle `kind: 'compare'` (`markCompared`, `clearReports()`, `loadCredits(true)`), update `secondsLeft` for `PATH_COMPARE_STAGE_ETA_SECONDS`, and update `retry()` for failed comparisons.
- [x] 3.4 Generalise `app/components/Toast/PathDive.vue` (+ `app/components/Toast/tests/PathDive.spec.ts`) and `app/components/Account/Paths/DiveNotice.vue`:
  - Render comparison writing/ready/failed states (`"Writing your comparison"`, `"Your comparison is ready"`, `"See comparison"` → `/account/paths?compare=[id]`) without creating a twin toast component.
- [x] 3.5 Create `app/components/Account/Paths/PathComparePanel.vue` and `app/components/Account/Paths/PathCompareSwapPicker.vue` (+ component unit tests if logic-bearing), and wire **Compare** buttons into:
  - `app/components/Account/Paths/PathList.vue` (List rows and `#paths-selected` under `PathWeb.vue`),
  - `app/components/Account/Paths/KeepGoing.vue` (passing `prefixSteps` / `segmentLengths` / `prefixScore` so Keep going Compare opens the full route from their starting job),
  - `app/components/Account/Paths/ChosenPathPanel.vue` (Compare button on saved chosen path),
  - `app/pages/account/paths/index.vue` (managing open comparison state, `?compare=` deep-link, preserving all page state on close).
  - Verify A (teal `primary`) and B (blue `secondary`) columns, vertical divider, sticky column headers on `<640px` phones, full-screen mobile overlay panel, `"In short"` deterministic summary, Pay, three-way Skills split, Getting there (rating, moves, licences, bought plan `totalTime` + `"See your plan"` or live-price plan trigger), Swap picker (kept paths + instant `tree.r` job search), and Board 2 detailed AI summary offer (`"Want a detailed comparison summary?"` / `"Compare in detail · 1 credit"` / `"Write it again · 1 credit"` / version switcher / favourite / `402` Top up / `409 price-changed`).
- [x] 3.6 Generalise `app/components/Account/Reports/PathReport.vue` and `app/components/Account/Reports/tests/ReportsComponents.spec.ts`:
  - Render `"Path comparisons"` section (Board 4C) showing each saved comparison's two paths, favourite verdict, trade-offs, risks/checks, version count, and link to `/account/paths?compare=${compareId}` when `isCurrentJobGroup`.
  - Use `paidKeptKeys` so compared paths outside the `5`-cap count `0` toward `5` and show no `"Remove"` button.
  - Confirm `app/helpers/tests/shareImage.spec.ts` asserts `buildPathShareImageModel` ignores `comparisons`.
- [x] 3.7 Update `i18n/locales/{en-GB,en-US}/{account,privacy-policy}.json` in lockstep (`[JOSH_WORDING: ...]`, `t(key, named, count)` plurals, `{'@'}`):
  - Add `account.credits.tools.names.define_your_path_compare`, `account.paths.compare.*` (UI labels, sticky headers, A/B badges, `"In short"` sentence keys, swap picker, detailed summary offer/verdict/trade-offs/risks/versions/rewrites, toast/notice comparison keys), and `account.reports.path.comparisons.*`.
  - Update `privacy-policy.json` Section 3 (`processors.list.anthropic.desc`) and Section 7 (`consumers.body.3`, `consumers.body.12`) in both `en-GB` and `en-US` covering stored paths/summaries/versions/credits paid, Anthropic stripping, kept paths outside 5, report/PDF/share/public exclusions, and account deletion.
  - Verify UK (`uk` / `GBP` / `en-GB`) and US (`usa` / `USD` / `en-US`) multi-tenant rendering with `usAccountsEnabled` remaining `false` in production.

## 4. Mocked E2E, Live Sonnet Billed Check & Final Verification

- [x] 4.1 Update `e2e/support/{pathDiveMock,consumerCv,reportsMock}.ts` and add `e2e/paths-compare.spec.ts` (mocked endpoints only, signing in with `signInTo`, running on desktop `1280×900` & phone `390×844` in `chromium` & `firefox`):
  - Compare from a list row, from `#paths-selected` in the web, from Keep going, and from the chosen path panel (confirming closing preserves page state).
  - Swap either side (kept path and search by job, fetching missing tree pay).
  - Verify phone sticky column headers stay on screen (`boundingBox().y >= 0`) while scrolling.
  - Buy detailed comparison (`1` credit), verify both paths kept outside the `5` cap, reopen free (including in reversed B/A order), perform a paid rewrite (`1` credit) and switch favourite version.
  - Verify `409 price-changed` refusal reloads prices without charging or calling AI.
  - Verify Define Your Path report lists the comparison summary while PDF preview, Share modal, and signed-out `/r/[id]` contain zero comparison content.
  - Verify US account (`en-US` / `$`) comparison and `/account/credits` price display.
- [ ] 4.2 **WAIT FOR JOSH'S APPROVAL BEFORE RUNNING:** With Josh's explicit go-ahead, run `2–3` billed live `claude-sonnet-5-5` comparison calls (UK with CV profile, UK without profile, US with CV profile — never in automated tests), record output tokens, duration, and USD cost in `design.md`, and present a per-summary cost vs `1 credit` bundle income table (`10p` from £10/100, `16.7p` from £5/30) before opening the PR.
- [ ] 4.3 Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage >= 80%` per file, `pnpm test:e2e`, `pnpm test:rules`) and confirm 100% pass.
- [ ] 4.4 Run `agy-pr-review -p -b main`, fix every real finding as its own commit, re-run `pnpm test:verify`, and confirm `[APPROVE AND MERGE]`.
- [ ] 4.5 Archive `paths-compare` (`pnpm dlx @fission-ai/openspec archive paths-compare --yes`), diff `openspec/specs/` word-for-word against `main` (`git diff main --word-diff=plain -- openspec/specs`) to confirm zero unintended rule deletions, re-run `pnpm test:verify`, commit, push, and open the PR.
