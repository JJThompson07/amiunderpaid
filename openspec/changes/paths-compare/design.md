<!-- cspell:ignore dived diveable unbuilt unscored amiunderpaid tradeOffs dialog -->

# Design: Define Your Path — Compare Two Paths (`paths-compare`, Phase 6e)

## 1. Verified Data Sources & Cross Tree / Keep Going Requirements

Before designing the browser comparison view, every existing server/shared helper named in the brief was checked against the codebase:

1. **`GET /api/account/paths` (`getConsumerPaths` in `server/utils/consumer/paths.ts`, not `getConsumerPathsState`):**
   - When `unlocked: true`, returns `tree` (`{ j, r, startPay }`), `pays` (only for free 5 + top `PATH_WEB_FIRST_ROUTES` `25` + `chosenPath`), `chosenPath`, `essentialSkills` sliced to `[own.soc, ...Object.keys(tree.j)]`, `cvMatchedSkillIds`, `keptPathKeys` (keys only), `keptCount` (`!entry.dived`), and `dives` (`{ diveId, endJobTitle, plannedMoves, totalMoves }`).
   - **Verified gaps for 6e:**
     - `dives` does **not** carry `totalTime` (e.g. `"4 to 7 years"`), which the free comparison displays for bought plans without making an extra request (`CODE_STANDARDS.md` §7). **Fix:** Store `totalTime` from `plan.totalTime` onto `keptPaths[i].totalTime` in `commitPlan` and `setPathDiveFavourite` (`server/utils/consumer/pathDive.ts`), and return `totalTime: path.totalTime ?? null` inside `divesOf`. No fallback read: the accounts switch is off in production, so no dived entry without `totalTime` exists outside the emulator, and an entry without one shows "See your plan" with no time (`CODE_STANDARDS.md` §7, no extra reads on the request path). `PathDiveJobView` / `useCareerPaths.markDived` also carry `totalTime` so a newly finished dive shows its time on Compare immediately.
     - `keptPathKeys` only returns `string[]`; if a user kept a **Keep going** route (e.g. via a paid dive or paid comparison), `tree.r` and `tree.j` do **not** contain its hop steps or hop jobs. **Fix:** Extend unlocked `CareerPathsResponse` with:
       - `extraKeptPaths: CareerPathView[]` (plus `segmentLengths: number[]`): hydrated routes from `state.stored.keptPaths` whose `routeKey` is absent from `tree.r`, with their step SOCs included in `priced` and `essentialSkillsFor` so they work offline/instantly in the swap picker and comparison.
       - `paidKeptKeys: string[]`: keys in `keptPaths` where `entry.dived || entry.compared` is `true` (so UI and `PathReport.vue` know which kept paths are paid-kept and excluded from the `5`-path cap).
       - `comparisons: Record<string, PathCompareSummary>`: metadata for saved detailed comparisons on `path_unlocks/{socCode}.keptComparisons`, keyed by canonical `pairKey(keyA, keyB)`.
2. **Keep going (`getConsumerPathKeepGoing` in `server/utils/consumer/paths.ts` & `KeepGoing.vue`):**
   - Returns `{ paths, basePay, mayBeTopOfPath, essentialSkills }` where `paths` holds **only the hop segment's steps**, and `gainOverUserPct` is computed against `basePay` (the hop's starting job), **not** `userPay` (the user's own salary).
   - **Fix:** Thread `prefixSteps` and `prefixScore` alongside `divePrefix` in `KeepGoing.vue` and `PathList.vue`. When clicking **Compare** on a Keep going row, `fullComparisonRoute` joins `prefixSteps + hopPath.steps` (`segmentLengths` intact) and recomputes `endPay - userPay` and `gainOverUserPct` against `userPay` (with `label` = weakest segment label). Also merge loaded `keepGoing` `essentialSkills` slices into the comparison's `EssentialSkillsSlice` via `mergeEssentialSkills` (`shared/utils/skills.ts`), otherwise hop steps would wrongly report `noListedSkills: true`.
3. **Skill gaps (`pathSkillGaps` in `shared/utils/skills.ts`):**
   - Verified: `pathSkillGaps(start, steps, essentialSkills, cvMatchedSkillIds)` computes per-step `gaps` in `'cv'` mode (missing from `cvMatchedSkillIds`) or `'job'` mode (missing from the previous step's `essentialSkills`), returning `noListedSkills` per step. Reused directly without modification.
4. **On-demand pay (`getConsumerPathPays` in `server/utils/consumer/paths.ts`):**
   - Verified: `GET /api/account/paths/pay?socs=` enforces `Object.hasOwn(tree.j, soc)` and throws HTTP `400` if any non-tree SOC is requested.
   - **What this means for cross tree / Keep going comparisons:** A Keep going route already carries its hop steps' `typicalPay` from `GET /api/account/paths/keep-going` (or `extraKeptPaths`), whereas a lower-ranked tree route swapped in from the job search may lack `pays[soc]`. `socsWithoutPay` MUST filter to SOCs present in `tree.j` (`Object.hasOwn(tree.j, soc)`) before calling `loadPays` so hop SOCs with missing regional figures never trigger a `400`.

## 2. Free Comparison Logic & UI (`shared/utils/pathCompare.ts`, `app/components/Account/Paths/`)

### Shared Helper (`shared/utils/pathCompare.ts`)

Why a new file instead of extending `shared/utils/skills.ts` (`1,797` lines) or `app/helpers/pathsView.ts` (`890` lines): `skills.ts` is loaded by offline import scripts under plain `tsx` (`CODE_STANDARDS.md` §8), and `pathsView.ts` imports `lucide-vue-next` for UI styles; `pathCompare.ts` mirrors `pathDive.ts` as pure domain logic testable directly in Vitest and shared by browser and server.

1. **Path unique skill gaps (`pathUniqueSkillGaps`):**
   - Calls `pathSkillGaps(start, path.steps, essentialSkills, cvMatchedSkillIds)`.
   - Deduplicates `gaps` across all steps by `skill.id` in order of first appearance (so a skill needed on Move 1 and Move 2 is counted once).
   - Tracks `noListedSkills: stepGaps.some((s) => s.noListedSkills)` and `mode` (`'cv' | 'job'`).
2. **Three-way skill split (`splitComparisonSkills`):**
   - Given `skillsA` and `skillsB` (unique `SocEssentialSkill[]`):
     - `onlyA`: items in `skillsA` not in `setB`
     - `shared`: items in `skillsA` present in `setB`
     - `onlyB`: items in `skillsB` not in `setA`
   - Returns `{ countA, countB, onlyA, shared, onlyB, hasUnlistedA, hasUnlistedB, mode }`.
3. **Deterministic `"In short"` summary (`buildPathComparisonSummary`):**
   - Returns an array of `1` or `2` structured i18n descriptors (`{ key: string; params: Record<string, string | number>; count?: number }`) — **never** concatenated English fragments. Every sentence is translated cleanly in `en-GB` and `en-US` via `t(piece.key, piece.params, piece.count)`.
   - **Disambiguation:** If both paths end at the same job title (`endTitleA === endTitleB`, e.g. two routes to `Project manager`), `sideName` uses `{ side: 'A', job }` / `{ side: 'B', job }` (`t('account.paths.compare.side-name')`); otherwise it uses the end job title directly.
   - **Sentence 1 (Pay):**
     - Both `endPay` known and `Math.abs(endPayA - endPayB) >= SAME_PAY` (`500`): `pay-more` (`"{job} pays {amount} more at the end."`).
     - Both known and `Math.abs(diff) < SAME_PAY`: `pay-same` (`"Both end jobs pay about the same."`).
     - Only one known: `pay-one-known` (`"We have a typical pay figure for {known}, not {missing}."`).
     - Neither known: omitted (or `pay-neither` if no other difference).
   - **Sentence 2 (Skills & Licences):**
     - Checks `hardA = pathA.steps.some((s) => (s.hardRequirements?.length ?? 0) > 0)` and `hardB`.
     - If neither has `hasUnlisted`:
       - Same winner for fewer skills AND no licence (`countA !== countB` and winner has `!hard` while loser has `hard`): `fewer-skills-no-licence` (`"{job} needs {count} fewer new skill and no licence."`).
       - Fewer skills, same licence status (`hardA === hardB`): `fewer-skills` (`"{job} needs {count} fewer new skill."`).
       - Fewer skills on one, no licence on the _other_: `fewer-skills-other-licence` (`"{skillsJob} needs {count} fewer new skill, while {licenceJob} needs no licence."`).
       - Equal skill count (`countA === countB`):
         - One has `!hard` and the other `hard`: `same-skills-no-licence` (`"Both need {count} new skill, and {job} needs no licence."`).
         - Both equal on skills and licences: `same-skills` (`"Both need {count} new skill."`).
     - If one or both have `hasUnlisted`: compares licences (`one-no-licence`) or moves (`fewer-moves`) or notes unlisted skills (`unlisted-skills`).
4. **Canonical pair key & ID:**
   - `routeKey(socs)` (`'2133>1137'`).
   - `comparePairKey(routeAKey, routeBKey)`: `[routeAKey, routeBKey].sort().join('||')` (the default code-unit sort, never `localeCompare`, whose order depends on the ICU build, so the browser and the server always agree).
   - `pathCompareId(socCode, socs1, socs2)`: sorts `[socs1, socs2]` by `routeKey` with the same code-unit sort as `comparePairKey` (`[first, second]`) and formats `${socCode}__${first.join('_')}__${second.join('_')}` (reversible via `parsePathCompareId(id, isSoc)` with zero DB lookup, and guaranteed identical for `(A, B)` and `(B, A)`).

### Panel & Swap Picker UI (`PathComparePanel.vue`, `PathCompareSwapPicker.vue`)

- **Overlay (`PathComparePanel.vue`):**
  - Rendered inside `/account/paths` (`app/pages/account/paths/index.vue`), preserving all page state (view mode, filters, web selection, expanded list rows, Keep going expansions) on close.
  - `role="dialog"`, `aria-modal="true"`, `Escape` closes, returns focus to trigger. Full-screen on phones (`fixed inset-0 sm:inset-auto ... rounded-none sm:rounded-3xl`), single scroll container so the sticky headers stick cleanly.
  - **Two columns A (teal) and B (blue) on desktop and phone alike (`grid-cols-2`, vertical divider `border-slate-200`):**
    - Side **A**: badge `A` (`bg-primary-600 text-white`), column tint `bg-primary-50/40`, border `border-primary-200`.
    - Side **B**: badge `B` (`bg-secondary-600 text-white`), column tint `bg-secondary-50/40`, border `border-secondary-200`.
    - **Sticky phone headers (`sticky top-0 z-10 bg-white/95 backdrop-blur-sm`):** Side A badge + end job title + `"Swap"` button | Side B badge + end job title + `"Swap"` button (or `"Pick a path"` when Side B is empty).
  - **Sections (top to bottom):**
    1. `"In short"` deterministic summary card (when both A and B are chosen).
    2. Detailed comparison summary card (Board 2; see §3).
    3. **Pay:** End typical pay + `formatGain` from user's own salary, then step-by-step pay (`formatPayChange` per step).
    4. **Skills to build:** Total count per side (`N skills to build`), then the three-way split (`Only A` in teal tint | `Needed on both` in slate | `Only B` in blue tint) + honest CV/job-to-job note (`Add your CV`).
    5. **Getting there:** Rating badge + move count (`N moves`), hard requirements (`formatHardRequirementReason` with official source links, or `"None needed"`), and if dived: rough time (`totalTime`, coverage note if part-planned, `"See your plan"` link); if not dived: `<AccountPathsDiveButton>` (or plan trigger at today's `define_your_path_dive` price).
- **Swap Picker (`PathCompareSwapPicker.vue`):**
  - Opens when clicking `"Swap"` on Side A or Side B (or automatically for Side B when opened with no B, e.g. from ChosenPathPanel or with no chosen path).
  - Shows:
    1. **Your chosen & kept paths** (excluding the path currently on the other side, including `extraKeptPaths` from Keep going).
    2. **Search any path in the tree by job:** client-side instant filter over `unlocked.tree.r` + `unlocked.tree.j` matching any step's `title` or `groupTitle` (capped at e.g. 25 matches rendered, sorted by tree rank, excluding the other side). Selecting a path with uncached step pay triggers `loadPays(socsWithoutPay([picked], pays))` for tree SOCs only.

## 3. Detailed AI Comparison Summary (Sonnet 5.5, 1 Credit)

### Fixed Output Schema (`PATH_COMPARE_SCHEMA` in `shared/utils/pathCompare.ts`)

```ts
export const PATH_COMPARE_FITS = ['a', 'b', 'either'] as const;
export type PathCompareFit = (typeof PATH_COMPARE_FITS)[number];

export type PathCompareSideSummary = {
  /** What they give up on this path (2–4 concise, plain-English trade-off points). */
  tradeOffs: string[];
  /** Risks on this path and what to check before choosing (2–4 concise points). */
  risksAndChecks: string[];
};

export type PathCompareAiResult = {
  betterFit: PathCompareFit;
  verdictHeadline: string;
  verdictDetail: string;
  pathA: PathCompareSideSummary;
  pathB: PathCompareSideSummary;
};
```

JSON Schema passed via `output_config.format.schema`: strict `type: 'object'`, `additionalProperties: false` on every object, `required` covering every key, `betterFit` enum `['a', 'b', 'either']`.

`parsePathCompareResult(raw)` validates:

- Exact object keys (`additionalProperties: false` enforced in parser too).
- `betterFit` in `['a', 'b', 'either']`.
- `verdictHeadline` (`<= 200` chars) and `verdictDetail` (`<= 1500` chars) non-empty trimmed strings.
- Each side has `2..4` non-empty `tradeOffs` and `2..4` non-empty `risksAndChecks` (each `<= 400` chars).
- Returns `null` on any mismatch -> job ends `'failed'` with **zero charge**.

`orientComparisonResult(summary, storedAKey, viewAKey)`:

- If `storedAKey === viewAKey`, returns `summary` unchanged.
- If the pair is viewed in reverse order (`storedAKey !== viewAKey`), returns `{ ...summary, betterFit: summary.betterFit === 'a' ? 'b' : summary.betterFit === 'b' ? 'a' : 'either', pathA: summary.pathB, pathB: summary.pathA }`.

### System Prompt (`buildPathComparePrompt` in `server/utils/cv/prompt.ts`)

```ts
export const buildPathComparePrompt = (
  today: string = formatPromptToday()
): string => `You compare two career paths honestly for a careers site. Return only valid JSON matching the given schema.

General
- Write in plain, direct English matching the user's country ("uk" uses British English such as "practise" and "licence"; "usa" uses US English such as "practice" and "license").
- Never address the user by name or invent personal details. "[Candidate]" and "Employer 1", "Employer 2" stand for anonymised names if referenced; refer to them as "you" / "your".
- Today is ${today}.
- Always refer to each path by its job titles (for example "Data analyst" or "Software developer -> IT director"), NEVER as "Path A", "Path B", "the first path", or "the second path", so the summary reads clearly in either order.
- Never write first steps or an action plan: those belong in "How do I get here?", not here.

What to write
- betterFit: "a" if pathA suits the user better overall, "b" if pathB suits them better, or "either" if the trade-off is genuinely balanced.
- verdictHeadline: one short sentence naming which path suits them better (or how they balance).
- verdictDetail: two or three clear sentences explaining why, grounded in their confirmed profile (skills, roles, education, certifications) when provided, or in the jobs' skills and requirements when no profile is provided.
- pathA and pathB:
  - tradeOffs: 2 to 4 honest points on what they give up or trade away by choosing this path (e.g. a pay dip along the way, a steeper skill jump, a lower end ceiling, a longer route, or time/cost of a required licence). Do not invent salary figures.
  - risksAndChecks: 2 to 4 specific risks on this path and what to verify before committing (e.g. entry barriers, regional competition, regulated qualification rules, or assumptions to test with employers).`;
```

### Privacy & User Payload

- Reuses `anonymisedDiveProfile(profile, account.displayName)` (`server/utils/consumer/pathDive.ts`) only when `account.aiProfileConsentAt` is set (zero name, employers, emails, links, addresses, or personal salary).
- Sends only: `country`, `startJob: { soc, title }`, `pathA` and `pathB` (official step titles/groups, `payChangePct` from national figures, `endPayVsStartPct`, `endPayDiffPctBetweenPaths`, `skillsOverlap`, `hardRequirements`, `skillGaps`), `skillSplit: { onlyA, shared, onlyB }`, and `profile` (or `null`). Never sends `account.salary`, `workAreaName`, `displayName`, `pdfName`, or `uid`.

### Pricing, Credits & AI Usage Tracking

- `TOOL_CREDIT_COSTS` (`shared/utils/credits.ts`):
  ```ts
  {
    id: 'define_your_path_compare',
    usesAi: true,
    label: 'Define Your Path: detailed comparison',
    purpose:
      'Writes a detailed AI comparison of two paths from their career profile: which suits them better, trade-offs and risks.',
    where: '/account/paths (Compare in detail on the comparison panel); listed on the Define Your Path report',
    costs: 1,
    comingSoon: false
  }
  ```
- Price read once at start via `getToolCreditCost('define_your_path_compare', null, { db, now })`; `isPriceAboveExpected` refuses with HTTP `409` (`reason: 'price-changed'`, `{ cost }`); balance `< cost` refuses with `402` (`reason: 'insufficient-credits'`).
- Calls `callTrackedAi` with `toolId: 'define_your_path_compare'`, `depth: 'base'`, `model: AI_DEPTH_MODELS.base` (`claude-sonnet-5-5`), `country`, `client: aiClient(50_000, 1)` (or `PATH_COMPARE_AI_TIMEOUT_MS = 60_000`, `maxRetries: 0` inside background job), `max_tokens: 4_000`. Records under `define_your_path_compare__flat__<period>`.
- Charged via `writeCreditSpend` ONLY inside the commit transaction after `parsePathCompareResult` passes; `0` charge on any failure or timeout.

## 4. Sync vs Async Execution & Concurrent Job Open Question

### Is Sonnet 5.5 Quick Enough to Answer in the Request?

- **Measured latency:** In `openspec/changes/archive/2026-12-17-cv-ai-reading/design.md` §1, `claude-sonnet-5-5` completed a full structured CV extraction (`2,634`-token cached prefix) in **`3.3s–4.2s`** (versus Opus 5.5 taking `29s` for 3 moves and `78s` for 15 moves in `paths-dive`). A detailed comparison outputs ~600–900 JSON tokens, so Sonnet 5.5 will typically respond in **~4–10 seconds** — easily fast enough to answer in a synchronous HTTP request (`< 50s` timeout, well inside Vercel's `300s` limit).
- **What job machinery would have to be kept anyway if answered synchronously:**
  Even if `POST /api/account/paths/compare` awaited Anthropic before answering, a user can still reload, switch tabs, or open another device while those 4–10 seconds run. To prevent lost work or double charging, we would still have to keep:
  1. The Firestore status doc (`consumer_accounts/{uid}/path_dive_jobs/current`) written to `'writing'` at start and `'ready'` / `'failed'` at commit so reloads and other devices see the in-flight summary and block a duplicate buy (`409`).
  2. `expireStaleDiveJob` stale-doc recovery so a killed serverless invocation never leaves the lock stuck.
  3. `GET /api/account/paths/dive/status` on mount + `ToastPathDive` so a user who closed the panel or navigated away still sees `"Your comparison is ready"` or `"You haven't been charged"`.
  4. The start price lock (`lockedPrice`) and charge-only-on-ready commit transaction.
- **Decision:** Keep the single generalised `202` + `waitUntil` + `path_dive_jobs/current` + `ToastPathDive` pipeline (`kind: 'dive' | 'compare'`). It avoids maintaining two different execution models across `pathDive.ts` and `usePathDive.ts`, lets the user keep browsing immediately, and updates the open `PathComparePanel.vue` live as soon as polling sees `status: 'ready'` (polling at `1500–2500 ms`, checking once on completion).

### Decided by Josh (1 Jan 2027): one AI write at a time

- **A comparison is never written while a `"How do I get here?"` path plan is (and vice versa).**
  - **Why:** Share the one `path_dive_jobs/current` document (`kind: 'dive' | 'compare'`), allowing one AI background job per account at a time (`409` if either is `'writing'`). Sonnet comparisons finish in seconds, sharing keeps `GET /api/account/paths/dive/status` as a single 1-doc read (`CODE_STANDARDS.md` §7), avoids stacked toasts on phones, and reuses `path_dive_jobs/current` without a second job doc.
  - **Not chosen:** a separate `path_dive_jobs/compare` doc running both at once (2 reads on every status check, two toasts on a phone).

## 5. Persistence, Kept Paths, Report & Exclusions

### Firestore Storage (`server/utils/consumer/pathDiveStore.ts`, `paths.ts`)

1. **Job doc (`consumer_accounts/{uid}/path_dive_jobs/current`):**
   - Add `kind?: 'dive' | 'compare'` (missing on pre-6e docs = `'dive'`).
   - For `'compare'`: `diveId` holds `compareId`, `endJobTitle` holds `"${endTitleA} vs ${endTitleB}"`, and `compare?: { socsA: string[]; segmentLengthsA: number[]; socsB: string[]; segmentLengthsB: number[] }` holds both routes for `"Try again"` and deep-linking.
2. **Comparison doc & versions:**
   - `consumer_accounts/{uid}/path_unlocks/{socCode}/comparisons/{compareId}` (`StoredPathCompareDoc`):
     `id`, `socCode`, `country`, `pairKey`, `routeAKey`, `socsA`, `segmentLengthsA`, `stepsA`, `endTitleA`, `routeBKey`, `socsB`, `segmentLengthsB`, `stepsB`, `endTitleB`, `isPaid: true`, `paidCredits`, `versionCount`, `favouriteVersion`, `createdAt`, `updatedAt`.
   - `.../comparisons/{compareId}/versions/{1..N}` (`StoredPathCompareVersion`):
     `version`, `model`, `creditsSpent`, `usedCvProfile`, `summary: PathCompareAiResult`, `createdAt`.
   - Covered by `match /consumer_accounts/{uid} { match /{document=**} { allow read, write: if false; } }` in `firestore.rules` and deleted by `db.recursiveDelete(ref)` in `deleteConsumerAccount` (`server/utils/consumer/account.ts`).
3. **Unlock doc (`path_unlocks/{socCode}`):**
   - `keptPaths`: extend `StoredKeptPath` with `compared?: boolean` and `totalTime?: string | null` (no second list).
     - `freeKeptCountOf(kept)` = `kept.filter((p) => !p.dived && !p.compared).length`.
     - `commitComparison` adds or upgrades **both** routes (`routeA`, `routeB`, built via `joinedRoutePath` when Keep going hops are present) with `compared: true`, outside `MAX_KEPT_PATHS = 5`.
     - `updateConsumerKeptPaths` (`POST /api/account/paths/kept`) refuses removing any entry where `path.dived || path.compared` (`409`).
   - `keptComparisons?: StoredKeptComparison[]`: lightweight index `{ compareId, pairKey, routeAKey, routeBKey, endTitleA, endTitleB, updatedAt }` so `GET /api/account/paths` knows every saved comparison in 0 extra reads.

### Report & Strict Exclusions (`server/utils/consumer/paths.ts`, `app/components/Account/Reports/PathReport.vue`)

- `getConsumerPathsReport` loads `comparisons` (reading each saved comparison's `favouriteVersion`) into `PathsReportData.comparisons` (`ReportPathComparison[]`).
- `PathReport.vue` renders a `"Path comparisons"` section (mock-up Board 4C) listing each saved comparison's two paths, favourite verdict, trade-offs, risks, version count, and link to `/account/paths?compare=${compareId}` when `isCurrentJobGroup`. Paid-kept paths (`dived || compared`) count `0` toward the `5`-path cap and show no `"Remove"` button.
- **Explicitly excluded from:**
  - **PDF (`shared/utils/reportPdfLayout.ts`, `server/utils/reports/pdf.ts`, `PathPdfPages.vue`):** never reads or renders `comparisons`.
  - **Share image (`app/helpers/shareImage.ts`, `ShareModal.vue`):** never reads or renders `comparisons`.
  - **Public link (`getPublicPathData`, `resolvePublicReport`, `/r/[id]`):** never reads or renders `comparisons`.
- **E2E write guard (`CODE_STANDARDS.md` §10):** All Firestore writes in `startPathCompare`, `runPathCompareJob`, `commitComparison`, and `setPathCompareFavourite` check `writesAllowed()` (`process.env.E2E !== 'true'`).

## 6. Live Sonnet 5.5 Verification Plan (`tasks.md`)

- Automated tests never call Anthropic.
- After implementation and before opening the PR, wait for Josh's explicit go-ahead to run a small billed smoke check (`2–3` runs of `buildPathComparePrompt` + `PATH_COMPARE_SCHEMA` on `claude-sonnet-5-5`, including with and without a confirmed profile, UK and US) and present a cost-per-summary table against `1 credit` revenue (`10p` from £10/100, `16.7p` from £5/30).

## 7. Live Run (tasks.md 4.2, 1 Jan 2027)

Three live calls to `claude-sonnet-5-5` with the job's own settings (`max_tokens` 8,000, cached system prompt, `json_schema` output, `effort: medium`, 60 s timeout, no retries), approved by Josh. Each sends the payload `comparePayload` builds for a hand-made pair: a UK finance analyst comparing Management accountant → Financial manager with Business analyst → Technology director → Chief executive (with and without a confirmed CV profile), and a US registered nurse comparing Nurse practitioner (state licence) with Medical and health services manager (with a profile). Every answer ended `end_turn` and passed `parsePathCompareResult`. The three calls cost $0.039 in all.

| Run | Profile | Time  | Output tokens (of 8,000) | Cost    | Pence at $1.2707 | 1 credit earns                 |
| --- | ------- | ----- | ------------------------ | ------- | ---------------- | ------------------------------ |
| UK  | CV      | 9.2 s | 916 (11%)                | $0.0142 | 1.1p             | 10p (£10/100) or 16.7p (£5/30) |
| UK  | none    | 7.5 s | 736 (9%)                 | $0.0119 | 0.9p             | 10p or 16.7p                   |
| US  | CV      | 8.5 s | 822 (10%)                | $0.0126 | 1.0p             | 10p or 16.7p                   |

Pence use the ECB reference rates for 31 Dec 2026, as the paths-dive-length run did. The system prompt was 1,241 tokens, written to the cache on each call. A summary costs about 1p against at least 10p earned, so the flat 1 credit stands; the toast's countdown (`pathCompareSecondsLeft`, 12 s at the start) fits the 7–9 s the AI takes.

What the run changed: the no-profile answer quoted the payload's fractions as they were ("a 0.52 rise", "1.05 above your start", "overlap (0.27)"), so the prompt now says to write `payChangePct`, `endPayVsStartPct` and `skillsOverlap` as whole percentages, never as decimals. The US answer wrote "licence" once, but the test payload had given the nurse practitioner licence the UK requirement kind (`govuk_licence`) rather than `state`; the script was fixed, and the prompt's spelling rule was already there.

Second run (Josh, 1 Jan 2027), with the percentages rule: all three ended `end_turn` and passed `parsePathCompareResult`, in 7.3 s each, with 781, 785 and 815 output tokens, for $0.013, $0.013 and $0.013 (1.0p, 1.0p, 1.0p; $0.038 in all). No answer held a raw decimal ("about 52% more", "a 20% dip", "little skills overlap (27%)"). The US answer still wrote "No licence is listed" once beside "license", with the test payload fixed, so the British spelling came from the prompt's own words; its spelling rule now says to write "license" for "usa" even when echoing the instructions.

Third check (Josh, 1 Jan 2027), the US pair alone with the spelling rule: `end_turn`, valid, 7.0 s, 843 output tokens, $0.013 (1.0p). It wrote "license" all three times, "No license is listed" included, and no raw decimals. The four rounds of live calls cost $0.090 (about 7p) in all.
