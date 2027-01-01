<!-- cspell:ignore dived diveable unbuilt unscored amiunderpaid tradeOffs dialog -->

## MODIFIED Requirements

### Requirement: Authenticated `GET /api/account/paths` endpoint returning only free 5 paths and counts

`GET /api/account/paths` SHALL enforce `requireConsumerAccountsEnabled()`, `pathsRead` (`60/min`), `requireConsumer`, and `Cache-Control: private, no-store`, reading `consumer_accounts/{uid}`, `1` cached job doc (`getSocSkills`), `consumer_accounts/{uid}/path_unlocks/{socCode}` (and `path_unlocks` where `kind == 'paid'` only when the job has no unlock doc of its own), and `typicalPaysFor` for only the jobs drawn first (zero Reed/Jooble calls, zero live link traversal). It MUST NOT write to Firestore except when expiring a stale `'writing'` `path_dive_jobs/current` doc past `PATH_DIVE_TIMEOUT_MS` (`300_000` ms) to `'failed'` with zero charge, and MUST handle `missing_job_group`, `coming_soon`, US umbrella sources, `no_links`, and missing pay.

- **Locked (`unlocked: false`):** MUST omit `paths.tree` (`tree` undefined), `chosenPath`, `essentialSkills`, `cvMatchedSkillIds`, `keptPathKeys`, `paidKeptKeys`, `extraKeptPaths`, `keptCount`, `freeKeptCount`, `dives`, and `comparisons`, returning only `paths` (the free `5`), `moreRoutes`, and `moreEndJobs`.
- **Job-group inheritance (`free_from_tree`):** if `path_unlocks/{socCode}` does not exist yet, and a `kind: 'paid'` `path_unlocks` doc lists `socCode` in its `treeSocs`, `getConsumerPaths` MUST treat the job group as unlocked (`freeFromTree: true`) without writing. A `free_from_tree` doc MUST NOT pass on free unlocks.
- **Unlocked (`unlocked: true`):** MUST return `tree` (`stored.tree.j` and `stored.tree.r`), `pays` (`{ typicalPay, national }` per job, regional where published and otherwise national, for only the jobs in the strongest `25` routes under the default filters, the chosen path's steps, and any `extraKeptPaths`), `chosenPath` (hydrated with live regional pay for the caller's work area, or `null`), `essentialSkills` (`EssentialSkillsSlice` sliced solely to `[own.soc, ...Object.keys(tree.j), ...extraKeptSocs]` from `getCountryEssentialSkills(account.country)`), `cvMatchedSkillIds` (unique non-null `matchedSkillId`s from `readLatestCvMatchedSkills(uid)`, or `null` when unscored or zero skills matched, with zero AI call), `keptPathKeys` (route keys of `keptPaths` on `path_unlocks/{socCode}`), `paidKeptKeys` (route keys where `entry.dived || entry.compared`), `extraKeptPaths` (hydrated `CareerPathView` + `segmentLengths` for any kept Keep going route absent from `tree.r`), `keptCount` (free-kept count `!entry.dived && !entry.compared`, excluding paid dived and compared paths so the 5-path cap applies only to free `Keep it` paths), `dives` (`Record<routeKey, { diveId, endJobTitle, plannedMoves, totalMoves, totalTime }>` from `path_unlocks/{socCode}.keptPaths` where `dived` is `true`, defaulting missing `plannedMoves` / `totalMoves` on pre-change docs to `path.steps.length` and `totalTime` to `null` or the favourite plan's `totalTime`), `comparisons` (`Record<pairKey, PathCompareSummary>` from `path_unlocks/{socCode}.keptComparisons`, zero extra doc reads), and `moreRoutes: 0, moreEndJobs: 0`.

#### Scenario: Signed-in UK or US consumer receives 5 rated paths with regional pay and locked counts

- **WHEN** `consumerAccountsEnabled` is `true` (and `usAccountsEnabled` is `true` for US) and a signed-in consumer with a matched job group and locked paths calls `GET /api/account/paths`
- **THEN** the server reads `1` cached `SocSkillsDoc` for `account.socCode`, fetches regional official `typicalPaysFor` for only the distinct step SOCs in `paths.free`, computes `gainOverUserPct` against their `resolveWorkComparisonSalary` (or `null` if no salary), and returns `status: 'ready'` with `unlocked: false`, up to `5` paths, `moreRoutes`, and `moreEndJobs`, and zero locked routes in the payload

#### Scenario: US umbrella job group returns leaf-only steps; no-links job returns `no_links`

- **WHEN** a US consumer with an umbrella `socCode` carrying outgoing links (`15-1250`) calls `GET /api/account/paths`
- **THEN** it returns `status: 'ready'` with non-umbrella leaf steps (`isUmbrella` groups never appear as any step)
- **AND WHEN** a consumer has a job with `links: []` (`5443`, `2463`, `00-0000`) or no precomputed `paths`
- **THEN** it returns `{ status: 'no_links', country, jobGroupTitle }`

#### Scenario: Unauthenticated, switch-off, or server-failure requests return opaque errors

- **WHEN** `consumerAccountsEnabled` is `false`, the Bearer token is invalid, or Firestore fails
- **THEN** `GET /api/account/paths` returns HTTP `404`, `401`, or an opaque `503` without revealing internal details

#### Scenario: Un-unlocked request never exposes `paths.tree` or locked routes

- **WHEN** a signed-in UK or US consumer whose `socCode` is not unlocked calls `GET /api/account/paths` and the job's `uk_soc_skills` / `usa_soc_skills` doc carries `paths.tree` with hundreds of locked routes
- **THEN** `getConsumerPaths` returns `unlocked: false` with only the free `5` paths, `moreRoutes`, and `moreEndJobs` in `CareerPathsResponse`, omitting `tree`, `chosenPath`, `essentialSkills`, `cvMatchedSkillIds`, `keptPathKeys`, `paidKeptKeys`, `extraKeptPaths`, `dives`, `comparisons`, and all locked routes from the payload

#### Scenario: Moving to a job inside a previously unlocked tree unlocks it free

- **WHEN** a consumer who previously unlocked `2134` switches their profile `socCode` to `2133` (present in `2134`'s `treeSocs`) and calls `GET /api/account/paths`
- **THEN** `getConsumerPaths` charges `0` credits, writes nothing, and returns `unlocked: true`, `freeFromTree: true` with `2133`'s whole tree
- **AND WHEN** they save a chosen path on `2133`
- **THEN** `POST /api/account/paths/chosen` creates `path_unlocks/2133` with `kind: 'free_from_tree'` and the chosen path in one transaction

#### Scenario: A free tree doesn't pass on free unlocks

- **WHEN** that consumer then switches to `2131`, which is in `2133`'s `treeSocs` but not in the paid `2134` doc's
- **THEN** `GET /api/account/paths` returns `unlocked: false`, and unlocking `2131` costs `1` credit

#### Scenario: Unlocked request returns hydrated whole tree and saved chosen path

- **WHEN** a signed-in consumer with an unlocked `socCode` calls `GET /api/account/paths`
- **THEN** the response includes `unlocked: true`, `tree`, `pays` for only the jobs drawn first (at most about `31`, never the whole tree, plus `extraKeptPaths`), `chosenPath` hydrated with live regional pay (`null` when none is saved yet), `essentialSkills` sliced only to `[own.soc, ...Object.keys(tree.j), ...extraKeptSocs]`, `cvMatchedSkillIds` from `readLatestCvMatchedSkills` (`null` if unscored), `keptPathKeys`, `paidKeptKeys`, `extraKeptPaths`, `keptCount` (counting only free-kept paths), `dives` (each entry carrying `diveId`, `endJobTitle`, `plannedMoves`, `totalMoves`, and `totalTime`), and `comparisons`

### Requirement: Kept paths endpoint (`POST /api/account/paths/kept`) and max-5 cap

`POST /api/account/paths/kept` SHALL enforce `requireConsumerAccountsEnabled()`, `pathsKept` IP rate limit, `requireConsumer`, and `Cache-Control: private, no-store`, accepting `{ socCode?, socs }` to save a route onto `path_unlocks/{socCode}.keptPaths` or `{ socCode?, remove: socs }` to remove one (defaulting `socCode` to `account.socCode` so kept paths on an older unlocked tree's report remain removable after changing job group). Inside one Firestore transaction, the handler MUST require an unlocked tree (`403` `'paths-locked'` otherwise), validate `socs` against `socCode`'s `own.paths.tree.r` when keeping (`400` otherwise), deduplicate without duplicates, enforce `MAX_KEPT_PATHS = 5` per tree counting **only** free-kept paths (`!entry.dived && !entry.compared`, so dived and compared paths are kept automatically outside the 5-path cap and never block or get blocked by free keeps; `409` `'kept-paths-limit'` when adding a 6th distinct free-kept route), refuse removing a `dived: true` or `compared: true` entry via the free-kept remove action (`409` `'cannot-remove-dived-path'` / `'cannot-remove-paid-path'`), and update `reports/path_{socCode}.updatedAt` when present.

#### Scenario: Keeping a 6th distinct path is rejected at the cap of 5 and removing frees a slot

- **WHEN** `path_unlocks/2134.keptPaths` already holds `5` distinct free-kept paths and a caller posts a 6th distinct route to `POST /api/account/paths/kept`
- **THEN** the server responds with HTTP `409` (`reason: 'kept-paths-limit'`) without modifying `keptPaths`
- **AND WHEN** the caller posts `{ socCode: '2134', remove: socs }` to remove one (including after switching `account.socCode` to another job group)
- **THEN** that kept path is removed from `path_unlocks/2134.keptPaths` and `keptCount` drops to `4`

#### Scenario: Dived paths do not count towards the cap of 5 kept paths

- **WHEN** `path_unlocks/2134.keptPaths` holds `4` free-kept paths (`dived` and `compared` absent/false), `2` paid dived paths (`dived: true`), and `2` paths kept by a paid detailed comparison (`compared: true`)
- **THEN** `keptCount` is `4`, keeping a `5th` free path succeeds (giving `5` free + `4` paid-kept in `keptPaths`), buying another paid dive or comparison succeeds even when `5` free-kept paths already exist, upgrading an existing free-kept path to `dived: true` or `compared: true` frees its slot in the 5-cap, and attempting to remove a `dived` or `compared` entry via `POST /api/account/paths/kept` fails with HTTP `409`

### Requirement: Background path dive job, price lock, timeout recovery, and one-at-a-time enforcement

The server SHALL expose `POST /api/account/paths/dive`, `GET /api/account/paths/dive/status`, `POST /api/account/paths/dive/dismiss`, `GET /api/account/paths/dive/[id]`, and `PATCH /api/account/paths/dive/[id]` (all behind `requireConsumerAccountsEnabled()`, `requireConsumer`, per-IP/per-user rate limits, `Cache-Control: private, no-store`, and `process.env.E2E === 'true'` Firestore write skip per `CODE_STANDARDS.md` §10).

- **Whole path & planned-length validation:** Accepts `{ socCode?, socs, segmentLengths, plannedMoves?, expectedCost?, rewrite?, extend? }`: `segmentLengths` has `1..1 + KEEP_GOING_MAX_DEPTH` entries (`KEEP_GOING_MAX_DEPTH = 4`, shared with `KeepGoing.vue` from `shared/utils/skills.ts`), each `1..PATH_MAX_MOVES`, summing to `socs.length` (so at most `PATH_DIVE_MAX_STEPS = 15`). `rewrite` and `extend` MUST NOT both be `true` (`400`). When `plannedMoves` is supplied (or required on `extend: true`), it MUST be a length the buttons offer, `isOfferedDiveLength(socs.length, plannedMoves)`: a price-step stop from `diveLengthOptions(socs.length)` (`5` and `10` below `socs.length`) or `socs.length` itself (`400` otherwise, so a forged request can't buy a length that shares its price with the next one and then extend to it for `0` credits; defaults to `socs.length` when omitted on non-extend requests). Validates segment 0 against `own.paths.tree.r` and each later segment against the previous segment's end job's `getSocSkills(endSoc).paths.free`, handling `free_from_tree` unlocks cleanly and rejecting invalid paths (`400`) or locked trees (`403` `'paths-locked'`).
- **One job at a time per account (generalised across `kind: 'dive' | 'compare'`):** Inside a Firestore transaction on `consumer_accounts/{uid}/path_dive_jobs/current`, expires any `'writing'` job older than `PATH_DIVE_TIMEOUT_MS` (`300_000` ms) to `'failed'` (`errorReason: 'timed-out'`, `0` credits), and refuses any concurrent dive start, rewrite, extension, or detailed comparison start/rewrite with HTTP `409` (`reason: 'dive-in-progress'`) while another job is `'writing'`. (Pre-6e job docs missing `kind` default to `'dive'`.)
- **Initial dive price fixed at start, charged only on ready:** Resolves `cost = await getToolCreditCost('define_your_path_dive', plannedMoves)` once before starting, refuses `isPriceAboveExpected(cost, expectedCost)` with HTTP `409` (`reason: 'price-changed'`, `{ cost }`) before calling Anthropic or writing a job doc, verifies balance `>= cost` (`402` `'insufficient-credits'`), locks `lockedPrice: cost` and `plannedMoves` on `path_dive_jobs/current`, writes real stages (`reading_cv` → `checking_skills` → `writing_actions` → `checking_over`), strips personal details (`anonymiseScoringText` + `stripContactDetails`, zero personal salary/location/names), reads confirmed CV skills if present else jobs' own skills + 6d-2b `stepSkillGaps`, calls `callTrackedAi` (`define_your_path_dive`, Opus 5.5, `PATH_DIVE_SCHEMA`, `moves: plannedMoves`, `lengthBand: lengthBandFor(plannedMoves)`) with the dive's own client (`PATH_DIVE_AI_TIMEOUT_MS = 240_000`, `maxRetries: 0`, `max_tokens: PATH_DIVE_MAX_TOKENS`) for `socs.slice(0, plannedMoves)`, so a 15-move plan fits one attempt inside `PATH_DIVE_TIMEOUT_MS`, validates `parsePathDivePlan(parsed, socs.slice(0, plannedMoves))` (`moves.length === plannedMoves`, matching `soc`s, `3..5` actions per move, valid enums, watch-outs), and **only inside the final commit transaction** charges `lockedPrice` via `writeCreditSpend`, saves `dives/{diveId}` (`plannedMoves`, `paidCredits: lockedPrice`, `versionCount: 1`, `favouriteVersion: 1`) + `versions/1`, adds/upgrades the full `N`-move path in `keptPaths` (`dived: true`, `plannedMoves`, `totalMoves: socs.length`, `totalTime: plan.totalTime`; a Keep going route's entry is built on the server from its validated segments, with the lowest segment score, the lowest overlap, its `segmentLengths`, and a snapshot of its hop jobs' hard requirements), and sets `status: 'ready'`. Any provider error, timeout, invalid output, or commit-time short balance writes `0` credits and sets `status: 'failed'`.
- **Extending an existing part-planned dive (`extend: true`):** Verifies the dive exists (`404` `'dive-not-found'`), its stored `socs` and `segmentLengths` match (`400`), and `targetMoves > currentPlanned && targetMoves <= dive.socs.length` with `isOfferedDiveLength(dive.socs.length, targetMoves)` (`400`, where pre-change docs without `plannedMoves` default to `dive.socs.length`). Resolves today's prices once and computes the gap `cost = extendDiveCostFor(currentPlanned, targetMoves, prices)` (never below `0`). Refuses `isPriceAboveExpected(cost, expectedCost)` with HTTP `409` (`reason: 'price-changed'`, `{ cost }`), verifies balance `>= cost` (`402` if `cost > 0`), locks `lockedPrice: cost`, `isExtend: true`, `previousPlannedMoves: currentPlanned`, and `plannedMoves: targetMoves` on `path_dive_jobs/current`, sends the earlier `1..currentPlanned` moves from `dive.versions/{favouriteVersion}` alongside the remaining `currentPlanned + 1 .. targetMoves` moves to `callTrackedAi` (`moves: targetMoves - currentPlanned`, `lengthBand: 'extend'`), instructs the AI to write ONLY the new moves continuing smoothly from the earlier ones (and returning updated `totalTime`/`totalTimeNote` covering `1..targetMoves`), validates `parsePathDivePlan(parsed, socs.slice(currentPlanned, targetMoves))`, stitches `[...earlierMoves, ...newMoves]` into a complete plan of `targetMoves` moves, and inside the final commit transaction re-verifies `dive.plannedMoves === currentPlanned` (`dive-changed`), charges `lockedPrice` (if `> 0`), increments `versionCount` (`nextVersion`), updates `plannedMoves: targetMoves`, `favouriteVersion: nextVersion`, `paidCredits`, and `keptPaths` (`plannedMoves: targetMoves`, `totalTime: plan.totalTime`), and writes `versions/{nextVersion}`.
- **Paid rewrites (`rewrite: true`) & legacy grandfathered plans:** Pre-change `dives` docs lacking `plannedMoves` count as fully planned (`plannedMoves = dive.socs.length`). A rewrite verifies the dive exists (`404` `'dive-not-found'`), resolves `cost = await getToolCreditCost('define_your_path_dive', currentPlanned)` once (the full price of the moves the plan covers; Josh, 1 Jan 2027), refuses `isPriceAboveExpected(cost, expectedCost)` with HTTP `409` (`reason: 'price-changed'`, `{ cost }`), verifies balance `>= cost` (`402`), locks `lockedPrice: cost`, rewrites `currentPlanned` moves (`lengthBand: lengthBandFor(currentPlanned)`), and inside the final commit transaction re-verifies `dive.plannedMoves === currentPlanned` (`dive-changed`), charges `lockedPrice`, and increments `versionCount` and `paidCredits`. There is no limit on rewrites and no `no-regenerations-left` refusal; `maxRegenerations` and `rewritesUsed` are no longer stored on the dive.
- **Toast ETA:** `pathDiveSecondsLeft(stage, movesToWrite)` uses the number of moves being written in this job (`plannedMoves` for initial/rewrite, `targetMoves - currentPlanned` for extend) rather than the full route length.

#### Scenario: Price locked at start is charged when ready even if midnight price change happens mid-run

- **WHEN** a verified consumer starts a `5`-move dive of a `12`-move path at `lockedPrice: 2` and the admin price changes to `3` while Anthropic is writing the plan
- **THEN** the final commit transaction charges `2` credits (not `3`), saves `dives/{diveId}` (`plannedMoves: 5`, `paidCredits: 2`) + `versions/1` (`5` moves), marks the full `12`-move path `dived: true` (`plannedMoves: 5`, `totalMoves: 12`, `totalTime: plan.totalTime`) in `keptPaths`, and sets `path_dive_jobs/current.status` to `'ready'`

#### Scenario: Extending writes only the new moves, charges the price gap, and becomes favourite

- **WHEN** a consumer with a `5`-of-`12`-move dive (`versionCount: 2`, `favouriteVersion: 2`) starts an extension to `12` moves at today's gap (`4 - 2 = 2` credits)
- **THEN** `callTrackedAi` sends moves `1..5` from Version 2 as context and asks only for moves `6..12`, stitches moves `1..5` and `6..12` into Version `3` (`plannedMoves: 12`, `extendedFrom: 5`), charges `2` credits only on ready, sets `favouriteVersion: 3`, and updates `plannedMoves: 12` and `totalTime` on the dive and `keptPaths`; a later rewrite then costs the full price of all `12` moves (`4` credits)

#### Scenario: A rewrite is charged the full price of the plan's moves

- **WHEN** a consumer with a `5`-move plan (`2` credits) asks for it again with `expectedCost: 2` and has `2` or more credits
- **THEN** the server locks `lockedPrice: 2`, writes all `5` moves again, and on ready charges `2` credits and saves the next version; with `expectedCost: 0` it is refused with HTTP `409` (`reason: 'price-changed'`, `cost: 2`), and with fewer than `2` credits with HTTP `402`, neither calling Anthropic

#### Scenario: AI error, timeout, invalid JSON, or stuck job past 300s results in failed with zero charge

- **WHEN** Anthropic returns 429/5xx, times out, returns malformed JSON or wrong move/action counts on an initial dive or extension, OR a `'writing'` job exceeds `PATH_DIVE_TIMEOUT_MS` before the next status/paths read
- **THEN** `path_dive_jobs/current` transitions to `status: 'failed'` (`errorReason: 'timed-out'` when expired), `creditsBalance` and `credit_ledger` remain untouched, and no dive version is saved

#### Scenario: Starting a second dive while one is writing is refused on the server

- **WHEN** `path_dive_jobs/current` has `status: 'writing'` within `PATH_DIVE_TIMEOUT_MS` and the consumer calls `POST /api/account/paths/dive` or `POST /api/account/paths/compare`
- **THEN** the server responds with HTTP `409` (`reason: 'dive-in-progress'`) without calling Anthropic or charging credits

#### Scenario: Pre-change 1-credit production plans count as fully planned

- **WHEN** the server reads an existing `dives/{diveId}` doc written without `plannedMoves`
- **THEN** it treats `plannedMoves` as `dive.socs.length` without migration or errors, and a rewrite of it costs the full price of the whole route

### Requirement: Real-stage cross-page dive progress toast and waiting notices

When `consumerAccountsEnabled` is `true` and a non-admin consumer is signed in, `app/layouts/default.vue` SHALL render `<ToastPathDive />` inside `<ClientOnly>` backed by `usePathDive()`, reading `GET /api/account/paths/dive/status` on load and polling while `status === 'writing'` (covering both `kind: 'dive'` path plans and `kind: 'compare'` detailed comparisons without a duplicate toast component or composable).

- Displays progress bar and rough time left driven strictly by real server-written stages (`reading_cv` → `checking_skills` → `writing_actions` → `checking_over`; the first stage worded as reading the jobs on the path(s), not a CV, unless the job doc's `usesCvProfile` is `true`), rough time left from measured stage times (`PATH_DIVE_STAGE_ETA_SECONDS` for dives, `PATH_COMPARE_STAGE_ETA_SECONDS` for comparisons), positioned bottom-right on desktop (`sm:`) and full-width bottom on phones above `CookieBanner.vue` (`z-[110]`, lifting clear when analytics consent is unanswered).
- Hiding while `'writing'` hides the toast locally without stopping the server job; on `'ready'`, shows `"Your plan is ready"` + `"See your plan"` (`/account/paths/plan/[id]`) for `kind: 'dive'`, or `"Your comparison is ready"` + `"See comparison"` (`/account/paths?compare=[id]`) for `kind: 'compare'`, until opened or closed (`POST /api/account/paths/dive/dismiss`); on `'failed'`, shows `"You haven't been charged"` + `"Try again"` (re-starting `POST /api/account/paths/dive` or `POST /api/account/paths/compare` for the same path/pair).
- When the user leaves and returns later, a finished plan or comparison that has not been dismissed waits on `/account` and `/account/paths` (`DiveNotice.vue`).

#### Scenario: Toast follows across pages through real stages and handles ready or failed retry

- **WHEN** a user starts a dive or detailed comparison on `/account/paths`, navigates to `/account` or `/salary/software-developer/uk` while `'writing'`, and the status doc transitions across real stages to `'ready'`
- **THEN** the toast updates across pages and displays `"Your plan is ready"` (`"See your plan"` → `/account/paths/plan/[id]`) for dives, or `"Your comparison is ready"` (`"See comparison"` → `/account/paths?compare=[id]`) for comparisons
- **AND WHEN** a dive or comparison transitions to `'failed'` and the user clicks `"Try again"`
- **THEN** the toast displays `"You haven't been charged"` and retries `POST /api/account/paths/dive` or `POST /api/account/paths/compare` for that path or pair

## ADDED Requirements

### Requirement: Free two-path comparison view, A/B layout, three-way skill split, and deterministic `"In short"` summary

Once a user's tree is unlocked on `/account/paths`, they SHALL be able to compare any two concrete paths side by side (`PathComparePanel.vue` + `shared/utils/pathCompare.ts`) for free with no limit, no counter, and zero data stored or sent on the comparison itself.

- **Overlay & state preservation:** Opens as an accessible overlay panel (`role="dialog"`, `aria-modal="true"`, `Escape` and Close `×`) over `/account/paths`, and full screen on phones (`< 640px`). Closing it leaves `/account/paths` in its exact prior state (view mode, filters, web zoom/selection, open list rows, Keep going expansions).
- **Columns A (teal) and B (blue) on desktop and phone alike:** Path **A** uses teal (`primary-*` badge, subtle tint, border) and Path **B** uses blue (`secondary-*` badge, subtle tint, border) separated by a vertical divider on both desktop and `390px` phones. On phones, the two column headers (`A` / `B` badges, end job titles, and Swap controls) MUST stay sticky on screen while the comparison body scrolls.
- **Deterministic `"In short"` summary (`buildPathComparisonSummary`):** Displays 1–2 sentences at the top worked out purely from pay, skill counts, and hard requirements using complete i18n sentence descriptors (no concatenated English fragments, disambiguated with A/B side labels when both paths end at the same job title).
- **Pay section:** Displays each path's end typical pay, difference from their own salary (`formatGain`), and step-by-step pay and pay change (`formatPayChange`).
- **Skills to build (`pathUniqueSkillGaps`, `splitComparisonSkills`):** Displays each path's unique skill-gap count from `pathSkillGaps` (`shared/utils/skills.ts`) over merged tree + Keep going `essentialSkills`, followed by the skills split three ways (**Only A**, **Needed on both**, **Only B**), plus the honest CV/job-to-job note (`Add your CV` when unscored). When a step on either path has no listed skills (`noListedSkills`), notes that cleanly instead of reporting `0` skills.
- **Getting there:** Displays each path's rating label, move count, hard-requirement notices (`formatHardRequirementReason` with official source links, or none needed), and either the bought plan's rough `totalTime` (with `"See your plan"` link and part-planned note when applicable) or a trigger/link to plan the path at today's live `define_your_path_dive` price (`useConsumerCredits().costFor`).

#### Scenario: Free comparison renders A (teal) and B (blue), In short, pay, three-way skill split, and Getting there

- **WHEN** an unlocked UK or US consumer opens a free comparison between two paths `P1` and `P2`
- **THEN** `PathComparePanel.vue` opens as an overlay panel over `/account/paths` with zero server write, displaying Path **A** in teal (`primary`), Path **B** in blue (`secondary`), the vertical divider, the deterministic `"In short"` summary from i18n pieces, end and step pay in their currency (`£` / `$`), skill counts and the three-way split (`Only A`, `Needed on both`, `Only B`), and rating, moves, licences, and rough time or live-price plan link

#### Scenario: Phone viewport keeps A and B column headers sticky while scrolling

- **WHEN** an unlocked consumer opens the comparison at `390×844` on Chromium or Firefox and scrolls down to `"Getting there"`
- **THEN** the overlay panel fills the viewport, A (teal) and B (blue) render side by side, and both column headers (`A` and `B`) remain visible inside the viewport (`boundingBox().y >= 0`)

#### Scenario: Comparing across a tree route and a Keep going route merges skills and uses userPay

- **WHEN** an unlocked consumer compares a tree route against a Keep going route `P + K`
- **THEN** `PathComparePanel` evaluates the full joined route from their starting job (not just `K`), computes `gainOverUserPct` against their own `userPay` (not `basePay`), merges `KeepGoing` `essentialSkills` via `mergeEssentialSkills` so hop steps show real skill gaps, and never passes non-tree hop SOCs to `GET /api/account/paths/pay`

### Requirement: Compare buttons across unlocked paths and swap picker

Every unlocked path on `/account/paths` MUST expose a **Compare** button (`data-testid="path-compare"`):

- **Where it appears:** expanded unlocked rows in `PathList.vue` (List view, `#paths-selected` under `PathWeb.vue`, and nested `KeepGoing.vue` routes with full `prefixSteps` and `segmentLengths`), and on the saved `ChosenPathPanel.vue` (when `unlocked` and `saved`). Never shown before unlock or on `/account/reports/[id]`.
- **Initial sides:** clicking **Compare** on a path `P` opens against `chosenPath` first (`chosenPath` on **A**, `P` on **B**). When there is no `chosenPath`, or when `P` IS `chosenPath` (or clicked from `ChosenPathPanel.vue`), `P` opens on **A** and **B** starts empty, prompting the user to pick the second path via the swap picker (`PathCompareSwapPicker.vue`).
- **Swap picker (`PathCompareSwapPicker.vue`):** clicking **Swap** on either side (or **Pick a path** on empty B) lets the user choose from:
  1. any kept path (including `chosenPath` and `extraKeptPaths` from Keep going), excluding the path currently on the other side; or
  2. any path in `unlocked.tree.r` found via an instant client-side job search (`tree.j` title and group title), fetching missing regional pay via `GET /api/account/paths/pay` (`loadPays` for tree SOCs only) on selection.

#### Scenario: Compare opens from list rows, web selection, Keep going, and chosen path

- **WHEN** an unlocked consumer clicks **Compare** from a List row, from `#paths-selected` after tapping a node in `PathWeb.vue`, from a `KeepGoing.vue` continuation, or from `ChosenPathPanel.vue`
- **THEN** the comparison opens against their `chosenPath` when one is saved (or prompts to pick Side B when none is saved or when comparing from `chosenPath`)
- **AND WHEN** they close the panel
- **THEN** `/account/paths` keeps the exact view mode, filters, web selection, and expanded rows as before

#### Scenario: Swapping either side via kept paths or tree job search updates the comparison live

- **WHEN** a user clicks **Swap** on Side A or Side B in `PathComparePanel.vue`, selects a kept path or searches by job title (e.g. `"director"`) in `PathCompareSwapPicker.vue`, and picks a route
- **THEN** that column updates immediately (fetching `GET /api/account/paths/pay` only for unpriced tree SOCs in the picked route), `"In short"`, pay, three-way skill split, and `"Getting there"` recompute live, and the path on the other side cannot be picked as its own twin

### Requirement: Detailed AI path comparison (Sonnet 5.5, 1 credit, unlimited paid rewrites, canonical reopening)

The server SHALL expose `POST /api/account/paths/compare`, `GET /api/account/paths/compare/[id]`, and `PATCH /api/account/paths/compare/[id]` (all behind `requireConsumerAccountsEnabled()`, `requireConsumer`, per-IP/per-user rate limits, `Cache-Control: private, no-store`, and `process.env.E2E === 'true'` Firestore write skip per `CODE_STANDARDS.md` §10), using the generalised `pathDive.ts` / `pathDiveStore.ts` background job pipeline (`kind: 'compare'`, `path_dive_jobs/current`).

- **Comparison offer & saved reopening (`PathComparePanel.vue`):**
  - When no saved detailed comparison exists for the canonical pair `{A, B}`, displays `"Want a detailed comparison summary?"` with `"Compare in detail · 1 credit"` (using live `costFor('define_your_path_compare')`), showing `"You need {count} credit"` + `"Top up"` linking to `/account/credits?returnTo=/account/paths#buy` when short, email-verification prompt when unverified, and `"Another plan or comparison is being written"` when `job.status === 'writing'`.
  - When a saved comparison exists for `{A, B}` (in **either** A/B or B/A order), opening the pair fetches `GET /api/account/paths/compare/[id]` (one doc + versions read) and displays it at **no cost**, orienting `betterFit` (`'a' ↔ 'b'`) and `pathA ↔ pathB` cleanly via `orientComparisonResult` to match the columns currently on screen.
- **Validation, privacy, Sonnet 5.5 call & strict shape (`parsePathCompareResult`):**
  - Validates both routes (`socsA`, `segmentLengthsA`, `socsB`, `segmentLengthsB`) against `tree.r` and Keep going `paths.free`, rejecting self-comparison (`routeKey(socsA) === routeKey(socsB)`), invalid routes (`400`), or locked trees (`403` `'paths-locked'`).
  - Resolves `cost = await getToolCreditCost('define_your_path_compare')` once at start, refuses `isPriceAboveExpected(cost, expectedCost)` with HTTP `409` (`reason: 'price-changed'`, `{ cost }`), and verifies balance `>= cost` (`402` `'insufficient-credits'`).
  - Strips personal details via `anonymisedDiveProfile` (only when `aiProfileConsentAt` is set; zero name, employers, or personal salary). Calls `callTrackedAi` (`define_your_path_compare`, `depth: 'base'`, `claude-sonnet-5-5`, `buildPathComparePrompt`, `PATH_COMPARE_SCHEMA`).
  - Rejects invalid JSON/schema or any missing field via `parsePathCompareResult` (`betterFit`, `verdictHeadline`, `verdictDetail`, `pathA` & `pathB` `{ tradeOffs, risksAndChecks }`, never first steps) as `'failed'` with **zero** credit charge.
- **Commit transaction:** Only inside the final transaction on `'ready'` charges `lockedPrice` via `writeCreditSpend`, writes `comparisons/{compareId}` + `versions/{n}`, adds/upgrades **both** paths (`routeA` and `routeB`) in `path_unlocks/{socCode}.keptPaths` with `compared: true` outside `MAX_KEPT_PATHS = 5`, updates `keptComparisons`, touches `reports/path_{socCode}.updatedAt` (creating it if `free_from_tree`), and sets `path_dive_jobs/current.status` to `'ready'`.
- **Paid rewrites & favourite version:** `"Write it again · 1 credit"` (`rewrite: true`, priced at today's `getToolCreditCost('define_your_path_compare')` with `expectedCost` `409` and `402` checks, **no limit** on rewrites) appends a new version (`versionCount + 1`) while keeping all earlier versions. `PATCH /api/account/paths/compare/[id]` updates `favouriteVersion` (`400` if out of range) for both the comparison panel and the Define Your Path report.

#### Scenario: Buying a detailed comparison charges 1 credit on ready, keeps both paths outside 5, and reopens free in either order

- **WHEN** a verified consumer with `5` free-kept paths compares `(P6, P7)` and clicks `"Compare in detail · 1 credit"`
- **THEN** `POST /api/account/paths/compare` returns `202`, runs Sonnet 5.5 via `callTrackedAi`, charges `1` credit on commit (`409` / `402` / provider failure / invalid output charge `0`), stores `comparisons/{compareId}` + `versions/1`, marks both `P6` and `P7` `compared: true` in `keptPaths` while keeping `keptCount` at `5`, and displays the verdict, trade-offs, and risks in `PathComparePanel.vue`
- **AND WHEN** they later compare `(P7, P6)` in reversed order
- **THEN** `PathComparePanel.vue` loads `GET /api/account/paths/compare/[id]` at zero cost and orients `betterFit`, `pathA`, and `pathB` to match `(P7, P6)`

#### Scenario: Paid rewrites keep earlier versions with no limit and favourite version updates cleanly

- **WHEN** a consumer with a saved comparison clicks `"Write it again · 1 credit"` three times and marks Version `2` as favourite
- **THEN** each rewrite costs `1` credit (`expectedCost` checked, `409` on price rise, `402` when short), all `4` versions remain readable, and `PATCH /api/account/paths/compare/[id]` sets `favouriteVersion: 2`
