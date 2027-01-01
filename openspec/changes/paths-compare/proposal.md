<!-- cspell:ignore dived diveable unbuilt unscored amiunderpaid tradeOffs -->

# Proposal: Define Your Path — Compare Two Paths (`paths-compare`, Phase 6e)

## Why

Phase **6d** (`paths-unlock`, `paths-gaps-and-report`, `paths-dive`, and `paths-dive-length`) lets signed-in UK and US (`usAccountsEnabled`) consumers unlock their full career tree for 1 credit, inspect filters and skill gaps, keep up to 5 paths (plus bought path plans outside the 5), view their Define Your Path report, and buy a move-by-move `"How do I get here?"` AI plan. Phase **6e** (`paths-compare`, behind `consumerAccountsEnabled` for UK and US, `docs/user-login-feature/user-login-feature.md` **"6e decisions (Josh, 1 Jan 2027)"**) replaces the earlier Phase 6 draft's `"5 comparisons per credit"` rule with:

1. **Free, unlimited live comparison once the tree is unlocked** — built in the browser from the data the paths page already holds (`0` extra requests when comparing loaded paths, `0` stored), making the 1-credit tree unlock immediately more useful.
2. **A 1-credit detailed AI comparison summary** (Claude Sonnet 5.5, flat `1` credit, no depth choice) — telling the user which of the two paths suits them better and why from their confirmed CV, what they give up on each, and risks/what to check before choosing, saved to the account and reopened free in either order.

## What Changes

1. **Free two-path comparison view (`shared/utils/pathCompare.ts`, `app/helpers/pathsView.ts`, `app/components/Account/Paths/`):**
   - **Compare button on every unlocked path:** rendered on `PathList.vue` rows (both in List view and in `#paths-selected` under `PathWeb.vue`), `KeepGoing.vue` routes (threading full steps and `segmentLengths` from the user's starting job), and `ChosenPathPanel.vue` (saved chosen path).
   - **Default sides & swap picker:** clicking Compare on a path `P` opens against `chosenPath` first (chosen path on **A**, `P` on **B**; when `P` is the chosen path or no chosen path exists, `P` starts on **A** and the user picks **B**). Either side can be swapped for any kept path (including dived Keep going paths) or any path in `tree.r` via an instant job search, with missing tree-step pay fetched via existing `getConsumerPathPays` (`GET /api/account/paths/pay`) only when needed.
   - **Overlay panel & responsive A/B layout:** opens as an overlay panel over `/account/paths` (full screen on `<640px` phones; closing leaves view mode, filters, web selection/zoom, and Keep going expansions intact). Side **A** is **teal** (`primary`) and Side **B** is **blue** (`secondary`) with badges, column tints, and a divider on desktop and phone alike; on phones the two column headers (`A` and `B` + Swap buttons) stay sticky while scrolling.
   - **Deterministic `"In short"` summary:** 1–2 sentences at the top worked out purely from pay, skill counts, and licence requirements using complete i18n sentence pieces (never concatenated English, disambiguated if both paths end at the same job).
   - **Pay, three-way skill split, and Getting there:**
     - _Pay:_ end-job typical pay, gain/loss from user's salary, and step-by-step pay (`formatPayChange`).
     - _Skills to build:_ count per path, then unique skills split three ways (**Only A**, **Needed on both**, **Only B**) via `pathSkillGaps` (`shared/utils/skills.ts`) over merged tree + Keep going `essentialSkills`, plus the honest CV/job-to-job note (`Add your CV`).
     - _Getting there:_ rating (`Strong`/`Good`/`Possible`), move count, hard-requirement notices (`formatHardRequirementReason`), and rough total time (`totalTime` + `"See your plan"`) if dived, or a button/link to plan it at today's `define_your_path_dive` price (`DiveButton` / `costFor`).

2. **Verified data gaps across tree + Keep going comparisons (`server/utils/consumer/paths.ts`, `server/utils/consumer/pathDive.ts`, `app/composables/useCareerPaths.ts`):**
   - `getConsumerPaths` (`GET /api/account/paths`, not `getConsumerPathsState`) returns `tree`, `essentialSkills` (`[own.soc, ...tree.j]`), `keptPathKeys`, and `dives` (lacking `totalTime`), while `getConsumerPathKeepGoing` returns `essentialSkills` for the hop and pay against the hop's `basePay` (not `userPay`), and `getConsumerPathPays` rejects non-tree SOCs with `400`.
   - Extend `getConsumerPaths` (when `unlocked: true`) with `extraKeptPaths` (hydrated `CareerPathView` + `segmentLengths` for any kept Keep going route not in `tree.r`, pricing and slicing `essentialSkills` for those few SOCs), `paidKeptKeys` (keys of `dived || compared` kept paths), `dives[key].totalTime` (saved on `keptPaths` at dive commit/favourite change, with fallback read if absent), and `comparisons` (summary index of saved comparisons by canonical pair key).
   - On the client, `mergeEssentialSkills` combines `unlocked.essentialSkills` with loaded `keepGoing` slices, Keep going Compare routes re-base `gainOverUserPct` against `userPay`, and `socsWithoutPay` filters out non-tree SOCs before calling `GET /api/account/paths/pay`.

3. **1-credit detailed comparison summary & AI tracking (`shared/utils/credits.ts`, `shared/utils/pathCompare.ts`, `server/utils/cv/prompt.ts`, `server/utils/aiUsage.ts`):**
   - Add `'define_your_path_compare'` to `CREDIT_TOOL_IDS` and `TOOL_CREDIT_COSTS` (`usesAi: true`, flat `1` credit, `comingSoon: false`, with the `purpose` and `where` fields already wired onto `/admin/ai-requests` on `docs/6e-decisions`). Automatically appears in `WhatCreditsAreForCard.vue` (`8` priced tools) and `/admin/ai-requests` (`define_your_path_compare__flat__<period>`).
   - Offer reads `"Want a detailed comparison summary?"` with `"Compare in detail · 1 credit"` (from live `costFor('define_your_path_compare')`), plus `"Write it again · 1 credit"` with no limit and favourite version selection when saved.
   - Calls `callTrackedAi` with `depth: 'base'` (`claude-sonnet-5-5`), `PATH_COMPARE_SCHEMA` (`betterFit`, `verdictHeadline`, `verdictDetail`, `pathA` / `pathB` `{ tradeOffs, risksAndChecks }`, naming jobs by title rather than "Path A"/"Path B" so reopened reversed pairs flip cleanly, and **never** including first steps).
   - Sends anonymised confirmed profile (only with `aiProfileConsentAt`, reusing `anonymisedDiveProfile` — zero name, employers, or personal salary). Invalid reply, provider failure, or timeout ends `'failed'` with zero charge and opaque `503`.
   - Enforces `getToolCreditCost('define_your_path_compare')` + `isPriceAboveExpected` (`409` `'price-changed'`) and balance (`402` `'insufficient-credits'`), locking price at start and charging via `writeCreditSpend` only when saved.

4. **Generalised background job, status doc, toast & storage (`server/utils/consumer/pathDive.ts`, `pathDiveStore.ts`, `app/composables/usePathDive.ts`, `app/components/Toast/PathDive.vue`, `server/api/account/paths/compare*`):**
   - Generalise `path_dive_jobs/current`, `PathDiveJobDoc`/`PathDiveJobView`, `usePathDive`, `Toast/PathDive.vue`, and `DiveNotice.vue` with `kind: 'dive' | 'compare'` (no twin job/store/toast files), sharing `202` + `waitUntil` (`@vercel/functions`), `expireStaleDiveJob`, `E2E === 'true'` write skip, and cross-page progress toast.
   - Save comparisons under `consumer_accounts/{uid}/path_unlocks/{socCode}/comparisons/{compareId}` (canonical `pathCompareId` invariant to A/B order) + `versions/{1..N}` (server-only in `firestore.rules`, recursively deleted by `deleteConsumerAccount`).
   - Reopening `(A, B)` or `(B, A)` returns the saved comparison free (orienting `betterFit` and `pathA`/`pathB` to the viewer's column order). Paying keeps **both** paths in `path_unlocks/{socCode}.keptPaths` (`compared: true`) outside `MAX_KEPT_PATHS = 5`, extending `freeKeptCountOf` and `updateConsumerKeptPaths` (`!entry.dived && !entry.compared`).

5. **Define Your Path report, exclusions & Privacy Policy (`shared/utils/reports.ts`, `server/utils/consumer/paths.ts`, `app/components/Account/Reports/PathReport.vue`, `i18n/`):**
   - List saved detailed comparisons on `PathReport.vue` (`DefineYourPathReportDetail.comparisons`) with verdict, trade-offs, risks, favourite version, and link to reopen on `/account/paths`.
   - Keep `comparisons` completely out of `pathReportPdfLayout` / `drawPathReportPdf` / `PathPdfPages.vue`, `buildPathShareImageModel` / `ShareModal.vue`, and `getPublicPathData` / `resolvePublicReport` / `/r/[id]`.
   - Update `i18n/locales/{en-GB,en-US}/{account,privacy-policy}.json` in lockstep (`[JOSH_WORDING: ...]`, `t(key, named, count)`, `{'@'}`).

## Open Question for Josh (Flagged, Not Decided)

- **May a detailed comparison be written while a `"How do I get here?"` path plan is being written (and vice versa)?**
  - **Recommendation:** Share the single `path_dive_jobs/current` slot (`kind: 'dive' | 'compare'`) so one AI background job runs at a time per account (`409` while another is writing). Sonnet 5.5 comparisons take ~4–10 s and Opus 5.5 plans ~30–78 s; sharing one slot avoids overlapping mobile toasts, prevents accidental double-clicks across tools, and keeps `GET /api/account/paths/dive/status` as a single 1-doc read (`CODE_STANDARDS.md` §7). If Josh prefers allowing both concurrently, we can split `path_dive_jobs/compare` cleanly before implementation.

## Scope

- `shared/utils/{credits,pathDive,reports,skills}.ts` + new `shared/utils/pathCompare.ts` + tests
- `server/utils/cv/prompt.ts` + test
- `server/utils/consumer/{paths,pathDive,pathDiveStore}.ts` + tests
- `server/api/account/paths/` new `compare.post.ts`, `compare/[id].get.ts`, `compare/[id].patch.ts` + tests
- `app/helpers/pathsView.ts`, `app/composables/{useCareerPaths,usePathDive}.ts` + tests
- `app/components/Account/Paths/{PathList,KeepGoing,ChosenPathPanel,DiveNotice}.vue` + new `PathComparePanel.vue`, `PathCompareSwapPicker.vue` + tests
- `app/components/Toast/PathDive.vue` + test
- `app/components/Account/Reports/PathReport.vue` + test
- `app/pages/account/paths/index.vue`
- `i18n/locales/{en-GB,en-US}/{account,privacy-policy}.json`
- `tests/firestore.spec.ts`, `e2e/support/{consumerCv,pathDiveMock,reportsMock}.ts`, new `e2e/paths-compare.spec.ts` (or extending `e2e/paths-dive.spec.ts`)
- Live Sonnet 5.5 billed smoke runs (gated on Josh's approval before PR) and per-summary cost vs bundle income table.

## Non-goals

- Comparing more than two paths at once.
- Comparing before the tree is unlocked.
- Adding the free comparison or detailed comparison summaries to the PDF, share image, or public link.
- Phase **6f**'s affiliate course slots (still blocked on first affiliate partners).
- Marketing the paths features (Josh plans that separately).
- Enabling `usAccountsEnabled` in production (`false` in production; built for UK and US).

## Capabilities

### Modified Capabilities

- `dashboard`: Unlocked `extraKeptPaths`/`paidKeptKeys`/`comparisons`/`totalTime` on `GET /api/account/paths`, `compared` flag in `freeKeptCountOf`, generalised `path_dive_jobs/current` + `ToastPathDive`, Compare buttons across unlocked paths, free two-path comparison view with A/B layout, swap picker, three-way skill split, deterministic `"In short"` summary, and 1-credit Sonnet 5.5 detailed comparisons with unlimited paid rewrites.
- `credits`: Add `'define_your_path_compare'` (`usesAi: true`, flat `1` credit, `purpose`, `where`, `comingSoon: false`) to `TOOL_CREDIT_COSTS` and include paid comparison rewrites in unlimited full-price rewrites.
- `ai-usage-tracking`: Catalog `purpose`/`where` columns (already on `docs/6e-decisions`) + `'define_your_path_compare'` (`8` priced tools) and track Sonnet 5.5 detailed comparisons via `callTrackedAi` with `expectedCost` `409` checks.
- `reports`: List detailed comparison summaries on `PathReport.vue` (`DefineYourPathReportDetail.comparisons`), hide `"Remove"` on compared paths outside the 5-cap, and guarantee comparisons never appear in PDFs, share images, or `/r/[id]`.
- `privacy-disclosures`: Update Anthropic processor entry and Section 7 (`consumers.body.3`, `consumers.body.12`) in both locales for stored comparisons, versions, kept paths, anonymised AI calls, and account deletion.
- `firestore-rules`: Explicitly document and test `path_unlocks/{socCode}/comparisons/{compareId}` and `/versions/{v}` under server-only `consumer_accounts/{uid}/{document=**}`.

## Impact

- **Reused & generalised (no duplicate twins):**
  - `server/utils/consumer/pathDive.ts` & `pathDiveStore.ts` (generalises `updateJob`, `providerError`, `diveClient` / `aiClient`, `anonymisedDiveProfile`, `expireStaleDiveJob`, `dismissPathDiveJob`, `toJobView`, `pathDiveJobRef`).
  - `server/utils/consumer/paths.ts` (`getConsumerPaths`, `freeKeptCountOf`, `updateConsumerKeptPaths`, `getConsumerPathsReport`, `divesOf`).
  - `shared/utils/pathDive.ts` (`joinedRoutePath`, `PathDiveJobView`, `PathDiveJobDoc` generalised with `kind: 'dive' | 'compare'`).
  - `app/composables/usePathDive.ts` & `app/components/Toast/PathDive.vue` (single job composable and single cross-page toast).
  - `shared/utils/skills.ts` (`pathSkillGaps`, `mergeEssentialSkills`) and `app/helpers/pathsView.ts` (`formatGain`, `formatPayChange`, `formatHardRequirementReason`).
- **New files (and why each could not extend an existing file):**
  - `shared/utils/pathCompare.ts`: `shared/utils/skills.ts` (`1,797` lines) is loaded by offline import scripts under plain `tsx`, and `shared/utils/pathDive.ts` (`488` lines) owns AI dive schemas/route helpers; keeping comparison schema, `parsePathCompareResult`, canonical pair keys, three-way skill split, and deterministic `"In short"` summary pieces in `pathCompare.ts` mirrors `pathDive.ts` and avoids bloating offline scripts or mixing dive/compare schemas.
  - `server/api/account/paths/compare.post.ts`, `compare/[id].get.ts`, `compare/[id].patch.ts`: Nitro file-based routing maps one HTTP route and method per file alongside `dive.post.ts` and `dive/[id].*`; all business logic lives in the generalised `server/utils/consumer/pathDive.ts` and `pathDiveStore.ts`.
  - `app/components/Account/Paths/PathComparePanel.vue` & `PathCompareSwapPicker.vue`: `app/pages/account/paths/index.vue` is already `843` lines and `PathList.vue` is `419` lines; isolating the comparison overlay panel (A/B columns, sticky phone headers, `"In short"`, detailed AI offer/versions) and the swap/job-search picker keeps components single-purpose (`<code_quality>`).
  - `e2e/paths-compare.spec.ts`: `e2e/paths-dive.spec.ts` is already `24.7 KB` covering dive lengths, extensions, and reports; isolating 6e comparison flows keeps each Playwright spec focused and manageable.
- **No data import / no migration:** Archive is part of the PR (`AGENTS.md` Phase 3 step 5). Branch `docs/paths-compare` is cut from `docs/6e-decisions` so the PR into `main` carries both the 6e decisions/admin columns and this proposal.
