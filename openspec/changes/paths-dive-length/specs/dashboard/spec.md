<!-- cspell:ignore dived diveable unbuilt unscored amiunderpaid -->

## MODIFIED Requirements

### Requirement: Authenticated `GET /api/account/paths` endpoint returning only free 5 paths and counts

`GET /api/account/paths` SHALL enforce `requireConsumerAccountsEnabled()`, `pathsRead` (`60/min`), `requireConsumer`, and `Cache-Control: private, no-store`, reading `consumer_accounts/{uid}`, `1` cached job doc (`getSocSkills`), `consumer_accounts/{uid}/path_unlocks/{socCode}` (and `path_unlocks` where `kind == 'paid'` only when the job has no unlock doc of its own), and `typicalPaysFor` for only the jobs drawn first (zero Reed/Jooble calls, zero live link traversal). It MUST NOT write to Firestore except when expiring a stale `'writing'` `path_dive_jobs/current` doc past `PATH_DIVE_TIMEOUT_MS` (`300_000` ms) to `'failed'` with zero charge, and MUST handle `missing_job_group`, `coming_soon`, US umbrella sources, `no_links`, and missing pay.

- **Locked (`unlocked: false`):** MUST omit `paths.tree` (`tree` undefined), `chosenPath`, `essentialSkills`, `cvMatchedSkillIds`, `keptPathKeys`, `keptCount`, `freeKeptCount`, and `dives`, returning only `paths` (the free `5`), `moreRoutes`, and `moreEndJobs`.
- **Job-group inheritance (`free_from_tree`):** if `path_unlocks/{socCode}` does not exist yet, and a `kind: 'paid'` `path_unlocks` doc lists `socCode` in its `treeSocs`, `getConsumerPaths` MUST treat the job group as unlocked (`freeFromTree: true`) without writing. A `free_from_tree` doc MUST NOT pass on free unlocks.
- **Unlocked (`unlocked: true`):** MUST return `tree` (`stored.tree.j` and `stored.tree.r`), `pays` (`{ typicalPay, national }` per job, regional where published and otherwise national, for only the jobs in the strongest `25` routes under the default filters and the chosen path's steps), `chosenPath` (hydrated with live regional pay for the caller's work area, or `null`), `essentialSkills` (`EssentialSkillsSlice` sliced solely to `[own.soc, ...Object.keys(tree.j)]` from `getCountryEssentialSkills(account.country)`), `cvMatchedSkillIds` (unique non-null `matchedSkillId`s from `readLatestCvMatchedSkills(uid)`, or `null` when unscored or zero skills matched, with zero AI call), `keptPathKeys` (route keys of `keptPaths` on `path_unlocks/{socCode}`), `keptCount` (free-kept count `!entry.dived`, excluding paid dived paths so the 5-path cap applies only to free `Keep it` paths), `dives` (`Record<routeKey, { diveId, endJobTitle, plannedMoves, totalMoves }>` from `path_unlocks/{socCode}.keptPaths` where `dived` is `true`, defaulting missing `plannedMoves` / `totalMoves` on pre-change docs to `path.steps.length`), and `moreRoutes: 0, moreEndJobs: 0`.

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
- **THEN** `getConsumerPaths` returns `unlocked: false` with only the free `5` paths, `moreRoutes`, and `moreEndJobs` in `CareerPathsResponse`, omitting `tree`, `chosenPath`, `essentialSkills`, `cvMatchedSkillIds`, `keptPathKeys`, `dives`, and all locked routes from the payload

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
- **THEN** the response includes `unlocked: true`, `tree`, `pays` for only the jobs drawn first (at most about `31`, never the whole tree), `chosenPath` hydrated with live regional pay (`null` when none is saved yet), `essentialSkills` sliced only to `[own.soc, ...Object.keys(tree.j)]`, `cvMatchedSkillIds` from `readLatestCvMatchedSkills` (`null` if unscored), `keptPathKeys`, `keptCount` (counting only free-kept paths), and `dives` (each entry carrying `diveId`, `endJobTitle`, `plannedMoves`, and `totalMoves`)

### Requirement: Background path dive job, price lock, timeout recovery, and one-at-a-time enforcement

The server SHALL expose `POST /api/account/paths/dive`, `GET /api/account/paths/dive/status`, `POST /api/account/paths/dive/dismiss`, `GET /api/account/paths/dive/[id]`, and `PATCH /api/account/paths/dive/[id]` (all behind `requireConsumerAccountsEnabled()`, `requireConsumer`, per-IP/per-user rate limits, `Cache-Control: private, no-store`, and `process.env.E2E === 'true'` Firestore write skip per `CODE_STANDARDS.md` §10).

- **Whole path & planned-length validation:** Accepts `{ socCode?, socs, segmentLengths, plannedMoves?, expectedCost?, rewrite?, extend? }`: `segmentLengths` has `1..1 + KEEP_GOING_MAX_DEPTH` entries (`KEEP_GOING_MAX_DEPTH = 4`, shared with `KeepGoing.vue` from `shared/utils/skills.ts`), each `1..PATH_MAX_MOVES`, summing to `socs.length` (so at most `PATH_DIVE_MAX_STEPS = 15`). `rewrite` and `extend` MUST NOT both be `true` (`400`). When `plannedMoves` is supplied (or required on `extend: true`), it MUST be a length the buttons offer, `isOfferedDiveLength(socs.length, plannedMoves)`: a price-step stop from `diveLengthOptions(socs.length)` (`3`, `5`, `7`, … below `socs.length`) or `socs.length` itself (`400` otherwise, so a forged request can't buy a length that shares its price with the next one and then extend to it for `0` credits; defaults to `socs.length` when omitted on non-extend requests). Validates segment 0 against `own.paths.tree.r` and each later segment against the previous segment's end job's `getSocSkills(endSoc).paths.free`, handling `free_from_tree` unlocks cleanly and rejecting invalid paths (`400`) or locked trees (`403` `'paths-locked'`).
- **One dive at a time per account:** Inside a Firestore transaction on `consumer_accounts/{uid}/path_dive_jobs/current`, expires any `'writing'` job older than `PATH_DIVE_TIMEOUT_MS` (`300_000` ms) to `'failed'` (`errorReason: 'timed-out'`, `0` credits), and refuses any concurrent start, rewrite, or extension with HTTP `409` (`reason: 'dive-in-progress'`) while another dive is `'writing'`.
- **Initial dive price fixed at start, charged only on ready:** Resolves `cost = await getToolCreditCost('define_your_path_dive', plannedMoves)` once before starting, refuses `isPriceAboveExpected(cost, expectedCost)` with HTTP `409` (`reason: 'price-changed'`, `{ cost }`), verifies balance `>= cost` (`402` `'insufficient-credits'`), locks `lockedPrice: cost` and `plannedMoves` on `path_dive_jobs/current`, writes real stages (`reading_cv` → `checking_skills` → `writing_actions` → `checking_over`), strips personal details (`anonymiseScoringText` + `stripContactDetails`, zero personal salary/location/names), reads confirmed CV skills if present else jobs' own skills + 6d-2b `stepSkillGaps`, calls `callTrackedAi` (`define_your_path_dive`, Opus 5.5, `PATH_DIVE_SCHEMA`, `moves: plannedMoves`, `lengthBand: lengthBandFor(plannedMoves)`) with the dive's own client (`PATH_DIVE_AI_TIMEOUT_MS = 240_000`, `maxRetries: 0`, `max_tokens: PATH_DIVE_MAX_TOKENS`) for `socs.slice(0, plannedMoves)`, so a 15-move plan fits one attempt inside `PATH_DIVE_TIMEOUT_MS`, validates `parsePathDivePlan(parsed, socs.slice(0, plannedMoves))` (`moves.length === plannedMoves`, matching `soc`s, `3..5` actions per move, valid enums, watch-outs), and **only inside the final commit transaction** charges `lockedPrice` via `writeCreditSpend`, saves `dives/{diveId}` (`plannedMoves`, `rewritesUsed: 0`, `versionCount: 1`, `favouriteVersion: 1`) + `versions/1`, adds/upgrades the full `N`-move path in `keptPaths` (`dived: true`, `plannedMoves`, `totalMoves: socs.length`; a Keep going route's entry is built on the server from its validated segments, with the lowest segment score, the lowest overlap, its `segmentLengths`, and a snapshot of its hop jobs' hard requirements), and sets `status: 'ready'`. Any provider error, timeout, invalid output, or commit-time short balance writes `0` credits and sets `status: 'failed'`.
- **Extending an existing part-planned dive (`extend: true`):** Verifies the dive exists (`404` `'dive-not-found'`), its stored `socs` and `segmentLengths` match (`400`), and `targetMoves > currentPlanned && targetMoves <= dive.socs.length` with `isOfferedDiveLength(dive.socs.length, targetMoves)` (`400`, where pre-change docs without `plannedMoves` default to `dive.socs.length`). Resolves today's prices once and computes the gap `cost = extendDiveCostFor(currentPlanned, targetMoves, prices)` (never below `0`). Refuses `isPriceAboveExpected(cost, expectedCost)` with HTTP `409` (`reason: 'price-changed'`, `{ cost }`), verifies balance `>= cost` (`402` if `cost > 0`), locks `lockedPrice: cost`, `isExtend: true`, `previousPlannedMoves: currentPlanned`, and `plannedMoves: targetMoves` on `path_dive_jobs/current`, sends the earlier `1..currentPlanned` moves from `dive.versions/{favouriteVersion}` alongside the remaining `currentPlanned + 1 .. targetMoves` moves to `callTrackedAi` (`moves: targetMoves - currentPlanned`, `lengthBand: 'extend'`), instructs the AI to write ONLY the new moves continuing smoothly from the earlier ones (and returning updated `totalTime`/`totalTimeNote` covering `1..targetMoves`), validates `parsePathDivePlan(parsed, socs.slice(currentPlanned, targetMoves))`, stitches `[...earlierMoves, ...newMoves]` into a complete plan of `targetMoves` moves, and inside the final commit transaction re-verifies `dive.plannedMoves === currentPlanned` (`dive-changed`), charges `lockedPrice` (if `> 0`), increments `versionCount` (`nextVersion`), updates `plannedMoves: targetMoves`, `favouriteVersion: nextVersion`, `paidCredits`, and `keptPaths` (`plannedMoves: targetMoves`) **without** incrementing or resetting `rewritesUsed`, and writes `versions/{nextVersion}`.
- **Rewrites (`rewrite: true`) & legacy grandfathered plans:** Pre-change `dives` docs lacking `plannedMoves` or `rewritesUsed` count as fully planned (`plannedMoves = dive.socs.length`) with `rewritesUsed = Math.max(0, dive.versionCount - 1)`. Rewrites verify `rewritesUsed < PAID_REPORT_MAX_REGENERATIONS` (`409` `'no-regenerations-left'`), rewrite `currentPlanned` moves at `0` credits (`lengthBand: lengthBandFor(currentPlanned)`), and increment `versionCount` and `rewritesUsed`.
- **Toast ETA:** `pathDiveSecondsLeft(stage, movesToWrite)` uses the number of moves being written in this job (`plannedMoves` for initial/rewrite, `targetMoves - currentPlanned` for extend) rather than the full route length.

#### Scenario: Price locked at start is charged when ready even if midnight price change happens mid-run

- **WHEN** a verified consumer starts a `3`-move dive of an `8`-move path at `lockedPrice: 2` and the admin price changes to `3` while Anthropic is writing the plan
- **THEN** the final commit transaction charges `2` credits (not `3`), saves `dives/{diveId}` (`plannedMoves: 3`, `rewritesUsed: 0`) + `versions/1` (`3` moves), marks the full `8`-move path `dived: true` (`plannedMoves: 3`, `totalMoves: 8`) in `keptPaths`, and sets `path_dive_jobs/current.status` to `'ready'`

#### Scenario: Extending writes only the new moves, charges the price gap, becomes favourite, and keeps rewritesLeft

- **WHEN** a consumer with a `3`-of-`8`-move dive (`rewritesUsed: 1`, `versionCount: 2`, `favouriteVersion: 2`) starts an extension to `8` moves at today's gap (`5 - 2 = 3` credits)
- **THEN** `callTrackedAi` sends moves `1..3` from Version 2 as context and asks only for moves `4..8`, stitches moves `1..3` and `4..8` into Version `3` (`plannedMoves: 8`, `extendedFrom: 3`), charges `3` credits only on ready, sets `favouriteVersion: 3`, updates `plannedMoves: 8` on the dive and `keptPaths`, and leaves `rewritesUsed` at `1` (`1` free rewrite left, which when used rewrites all `8` moves at `0` credits)

#### Scenario: AI error, timeout, invalid JSON, or stuck job past 300s results in failed with zero charge

- **WHEN** Anthropic returns 429/5xx, times out, returns malformed JSON or wrong move/action counts on an initial dive or extension, OR a `'writing'` job exceeds `PATH_DIVE_TIMEOUT_MS` before the next status/paths read
- **THEN** `path_dive_jobs/current` transitions to `status: 'failed'` (`errorReason: 'timed-out'` when expired), `creditsBalance` and `credit_ledger` remain untouched, and no dive version is saved

#### Scenario: Starting a second dive while one is writing is refused on the server

- **WHEN** `path_dive_jobs/current` has `status: 'writing'` within `PATH_DIVE_TIMEOUT_MS` and the consumer calls `POST /api/account/paths/dive` for another path (or another start/extend/rewrite)
- **THEN** the server responds with HTTP `409` (`reason: 'dive-in-progress'`) without calling Anthropic or charging credits

#### Scenario: Pre-change 1-credit production plans count as fully planned

- **WHEN** the server reads an existing `dives/{diveId}` doc written without `plannedMoves` or `rewritesUsed`
- **THEN** it treats `plannedMoves` as `dive.socs.length` and `rewritesUsed` as `Math.max(0, dive.versionCount - 1)` without migration or errors

### Requirement: `"How do I get here?"` triggers across unlocked paths and Keep going hops

`ChosenPathPanel.vue`, `PathList.vue`, and `KeepGoing.vue` SHALL display `"How do I get here?"` on every unlocked path on screen — forwarding `prefixSteps` recursively through `KeepGoing.vue` so Keep going paths submit the **whole path** (`socs` from their starting job, never cut to 3 moves).

- On paths of `1–3` moves, `DiveButton.vue` renders a single `"How do I get here?"` button showing `base` credits (`2 credits` by default) from `useConsumerCredits().toolCosts`.
- On paths of `4+` moves (tree routes or Keep going chains), `DiveButton.vue` displays one choice per price step from `diveLengthOptions` (e.g. `"First 3 moves · 2 credits"`, `"First 5 moves · 3 credits"`, `"All 8 moves · 5 credits"`), defaulting to `3` moves, updating the `"How do I get here?"` button's credit badge as the user picks, and posting `{ socs, segmentLengths, plannedMoves, expectedCost }` to `POST /api/account/paths/dive`.
- While any dive is `'writing'`, its own path button reads `"Writing your plan…"` and every other path's button indicates `"Another plan is being written"` and stays disabled; ready paths display `"See your plan"`, and part-planned ready paths also note `"Planned: first {planned} of {total} moves"`.

#### Scenario: Keep going multi-hop path submits whole route and blocks concurrent dives

- **WHEN** an unlocked consumer expands `"Keep going"` from a 3-move path and opens a 2-move continuation (`5` moves total)
- **THEN** `DiveButton.vue` offers `"First 3 moves · 2 credits"` and `"All 5 moves · 3 credits"`, selecting `"First 3 moves"` posts all `5` SOCs from their starting job with `segmentLengths: [3, 2]` and `plannedMoves: 3` (`expectedCost: 2`) to `POST /api/account/paths/dive`, its button changes to `"Writing your plan…"`, and all other paths' buttons disable showing another plan is being written

#### Scenario: Route checks follow the segments, up to 15 moves

- **WHEN** a dive is posted with `segmentLengths` whose sum differs from `socs.length`, with more than `1 + KEEP_GOING_MAX_DEPTH` segments, with a segment longer than `PATH_MAX_MOVES`, with `plannedMoves` outside `1..socs.length` or not an offered length (e.g. `4` moves of an `8`-move route), or with a hop that isn't one of the previous end job's free paths
- **THEN** the server responds `400` without writing a job doc, calling the AI, or charging
- **AND WHEN** a valid route of the tree route plus `4` hops of `3` moves each (`15` moves) is posted
- **THEN** the dive starts

#### Scenario: A dived Keep going route is kept with its hop jobs' details

- **WHEN** a dive on a Keep going route (tree route `[3, …]` plus one hop, full or part-planned) completes
- **THEN** `path_unlocks/{socCode}.keptPaths` gains one `dived: true` entry whose steps are the tree route's steps followed by the hop's stored steps, whose `score` is the lower of the two segments' scores, which stores `segmentLengths`, `plannedMoves`, `totalMoves`, and the hop jobs' hard requirements, and `GET /api/account/paths` and the report show it with pay and hard requirements for every step

### Requirement: Path plan page (Version C), theme scales, focus promotion, and 2 free rewrites

`/account/paths/plan/[id]` (`app/pages/account/paths/plan/[id].vue`, `middleware: ['consumer-enabled', 'consumer']`, `noindex, nofollow`, alongside `app/pages/account/paths/index.vue`) SHALL render the **Version C** plan layout using `violet` (`50–950`) and `plum` (`50–950`) theme scales in `app/assets/css/main.css` (`Learn` = `violet`, `Practise` = `secondary`, `Lead` = `plum`, `Get seen` = `slate`, `white` on `600` and `700` on `50` passing contrast):

- **Focus move panel:** Banner-gradient header (`from-primary-600 via-primary-700 to-secondary-700` with translucent white circles), breadcrumb (`You now → …`, showing the whole route with unplanned moves visually muted), focus move title/rough time, and whole-path/planned `totalTime` + `"varies"` note folded in (`"Covers moves 1 to {planned} of {total}"` when part-planned); white `rounded-3xl shadow-sm` action cards with solid/gradient icon tiles, faint corner tint, `"Start here"` badge on action `0`, summary, 2–3 sentence detail, time, effort, and `skillGapsClosed` tags; warning-coloured `watchOuts` cards.
- **Later moves, unplanned moves & focus promotion:** Planned later moves sit after a divider on a `slate-100` panel showing summary lines only with a `"Show the full detail"` expander. Moves beyond `plan.moves.length` render clearly as `"Not planned yet"` (title, group, `"Not planned yet"` pill, zero actions). When the user updates their profile `socCode` to a move's job: if the next move is planned, it becomes the focus automatically; if they have reached or passed the last planned move on a part-planned path (`focusMoveIndexFor` returning `needsExtension: true`), the focus panel states they've reached the end of their plan so far and surfaces the `"Extend your plan"` offer.
- **Extend offer on part-planned paths:** Whenever `dive.plannedMoves < dive.steps.length`, the plan page displays `"Extend your plan"` with price-step target choices above `dive.plannedMoves` (showing exact gap prices at today's `toolCosts` via `extendDiveCostFor`, e.g. `"All 8 moves · 3 credits"`), posts `extend: true` to `POST /api/account/paths/dive` with `expectedCost`, handles `409 price-changed` (reloading `toolCosts` and showing the updated gap price) and `402` (`insufficient-credits`), and disables while any dive is `'writing'`.
- **End-job Climb the Ladder & bottom rewrite controls:** Coming-soon card linking to Climb the Ladder for the end job, and bottom controls for `"Write it again"` (`PAID_REPORT_MAX_REGENERATIONS = 2` free rewrites total across the plan -> `rewritesLeft`), comparing versions (labelling earlier shorter versions with their move count and disallowing setting a version shorter than `dive.plannedMoves` as `"Favourite"` via both UI and `PATCH /api/account/paths/dive/[id]` `400`), and marking a full-length `"Favourite"`.

#### Scenario: Version C plan renders focus move, expands later moves, rewrites free, and advances focus

- **WHEN** a consumer opens `/account/paths/plan/[id]` for a full plan
- **THEN** Move 1 renders in the Banner-gradient focus panel with `"Start here"` on action 1, warning watch-outs, later moves collapsed on `slate-100` behind `"Show the full detail"`, a coming-soon Climb the Ladder card for the end job, and `"Write it again"` at the bottom (`2` free rewrites left)
- **AND WHEN** they rewrite once (`versionCount: 2`, `rewritesLeft: 1`), mark Version 2 `"Favourite"`, and later update their profile `socCode` to Move 1's SOC
- **THEN** the rewrite costs `0` credits, Move 2 automatically becomes the focus move, and Version 2 is the default favourite

#### Scenario: Part-planned path shows unplanned moves, prompts to extend at the last planned move, and extends smoothly

- **WHEN** a consumer opens `/account/paths/plan/[id]` for a `3`-of-`8`-move plan and later updates their profile `socCode` to Move 3's SOC
- **THEN** moves `4..8` render as `"Not planned yet"`, the focus panel shows they reached the end of their planned moves and prompts to extend, extending to `8` moves charges the gap (`3` credits), preserves remaining free rewrites, sets the new `8`-move version as favourite, and disables marking the older `3`-move version as favourite
