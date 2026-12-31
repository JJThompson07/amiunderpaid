<!-- cspell:ignore dived diveable amiunderpaid undismissed -->

## MODIFIED Requirements

### Requirement: Authenticated `GET /api/account/paths` endpoint returning only free 5 paths and counts

`GET /api/account/paths` SHALL enforce `requireConsumerAccountsEnabled()`, `pathsRead` (`60/min`), `requireConsumer`, and `Cache-Control: private, no-store`, reading `consumer_accounts/{uid}`, `1` cached job doc (`getSocSkills`), `consumer_accounts/{uid}/path_unlocks/{socCode}` (and `path_unlocks` where `kind == 'paid'` only when the job has no unlock doc of its own), and `typicalPaysFor` for only the jobs drawn first (zero Reed/Jooble calls, zero live link traversal). It MUST NOT write to Firestore except when expiring a stale `'writing'` `path_dive_jobs/current` doc past `PATH_DIVE_TIMEOUT_MS` (`300_000` ms) to `'failed'` with zero charge, and MUST handle `missing_job_group`, `coming_soon`, US umbrella sources, `no_links`, and missing pay.

- **Locked (`unlocked: false`):** MUST omit `paths.tree` (`tree` undefined), `chosenPath`, `essentialSkills`, `cvMatchedSkillIds`, `keptPathKeys`, `keptCount`, `freeKeptCount`, and `dives`, returning only `paths` (the free `5`), `moreRoutes`, and `moreEndJobs`.
- **Job-group inheritance (`free_from_tree`):** if `path_unlocks/{socCode}` does not exist yet, and a `kind: 'paid'` `path_unlocks` doc lists `socCode` in its `treeSocs`, `getConsumerPaths` MUST treat the job group as unlocked (`freeFromTree: true`) without writing. A `free_from_tree` doc MUST NOT pass on free unlocks.
- **Unlocked (`unlocked: true`):** MUST return `tree` (`stored.tree.j` and `stored.tree.r`), `pays` (`{ typicalPay, national }` per job, regional where published and otherwise national, for only the jobs in the strongest `25` routes under the default filters and the chosen path's steps), `chosenPath` (hydrated with live regional pay for the caller's work area, or `null`), `essentialSkills` (`EssentialSkillsSlice` sliced solely to `[own.soc, ...Object.keys(tree.j)]` from `getCountryEssentialSkills(account.country)`), `cvMatchedSkillIds` (unique non-null `matchedSkillId`s from `readLatestCvMatchedSkills(uid)`, or `null` when unscored or zero skills matched, with zero AI call), `keptPathKeys` (route keys of `keptPaths` on `path_unlocks/{socCode}`), `keptCount` (free-kept count `!entry.dived`, excluding paid dived paths so the 5-path cap applies only to free `Keep it` paths), `dives` (`Record<routeKey, { diveId, endJobTitle }>` from `path_unlocks/{socCode}/dives`), and `moreRoutes: 0, moreEndJobs: 0`.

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
- **THEN** the response includes `unlocked: true`, `tree`, `pays` for only the jobs drawn first (at most about `31`, never the whole tree), `chosenPath` hydrated with live regional pay (`null` when none is saved yet), `essentialSkills` sliced only to `[own.soc, ...Object.keys(tree.j)]`, `cvMatchedSkillIds` from `readLatestCvMatchedSkills` (`null` if unscored), `keptPathKeys`, `keptCount` (counting only free-kept paths), and `dives`

### Requirement: Kept paths endpoint (`POST /api/account/paths/kept`) and max-5 cap

`POST /api/account/paths/kept` SHALL enforce `requireConsumerAccountsEnabled()`, `pathsKept` IP rate limit, `requireConsumer`, and `Cache-Control: private, no-store`, accepting `{ socCode?, socs }` to save a route onto `path_unlocks/{socCode}.keptPaths` or `{ socCode?, remove: socs }` to remove one (defaulting `socCode` to `account.socCode` so kept paths on an older unlocked tree's report remain removable after changing job group). Inside one Firestore transaction, the handler MUST require an unlocked tree (`403` `'paths-locked'` otherwise), validate `socs` against `socCode`'s `own.paths.tree.r` when keeping (`400` otherwise), deduplicate without duplicates, enforce `MAX_KEPT_PATHS = 5` per tree counting **only** free-kept paths (`!entry.dived`, so dived paths are kept automatically outside the 5-path cap and never block or get blocked by free keeps; `409` `'kept-paths-limit'` when adding a 6th distinct free-kept route), refuse removing a `dived: true` entry via the free-kept remove action (`409` `'cannot-remove-dived-path'`), and update `reports/path_{socCode}.updatedAt` when present.

#### Scenario: Keeping a 6th distinct path is rejected at the cap of 5 and removing frees a slot

- **WHEN** `path_unlocks/2134.keptPaths` already holds `5` distinct free-kept paths and a caller posts a 6th distinct route to `POST /api/account/paths/kept`
- **THEN** the server responds with HTTP `409` (`reason: 'kept-paths-limit'`) without modifying `keptPaths`
- **AND WHEN** the caller posts `{ socCode: '2134', remove: socs }` to remove one (including after switching `account.socCode` to another job group)
- **THEN** that kept path is removed from `path_unlocks/2134.keptPaths` and `keptCount` drops to `4`

#### Scenario: Dived paths do not count towards the cap of 5 kept paths

- **WHEN** `path_unlocks/2134.keptPaths` holds `4` free-kept paths (`dived` absent/false) and `2` paid dived paths (`dived: true`)
- **THEN** `keptCount` is `4`, keeping a `5th` free path succeeds (giving `5` free + `2` dived in `keptPaths`), and buying a `3rd` paid dive succeeds even when `5` free-kept paths already exist (and upgrading an existing free-kept path to `dived: true` frees its slot in the 5-cap)

## ADDED Requirements

### Requirement: Background path dive job, price lock, timeout recovery, and one-at-a-time enforcement

The server SHALL expose `POST /api/account/paths/dive`, `GET /api/account/paths/dive/status`, `POST /api/account/paths/dive/dismiss`, `GET /api/account/paths/dive/[id]`, and `PATCH /api/account/paths/dive/[id]` (all behind `requireConsumerAccountsEnabled()`, `requireConsumer`, per-IP/per-user rate limits, `Cache-Control: private, no-store`, and `process.env.E2E === 'true'` Firestore write skip per `CODE_STANDARDS.md` §10).

- **Whole path validation:** Accepts `{ socCode?, socs, segmentLengths, expectedCost?, rewrite? }`: `segmentLengths` has `1..1 + KEEP_GOING_MAX_DEPTH` entries (`KEEP_GOING_MAX_DEPTH = 4`, shared with `KeepGoing.vue` from `shared/utils/skills.ts`), each `1..PATH_MAX_MOVES`, summing to `socs.length` (so at most `PATH_DIVE_MAX_STEPS = 15`). Validates segment 0 against `own.paths.tree.r` and each later segment against the previous segment's end job's `getSocSkills(endSoc).paths.free`, handling `free_from_tree` unlocks cleanly and rejecting invalid paths (`400`) or locked trees (`403` `'paths-locked'`).
- **One dive at a time per account:** Inside a Firestore transaction on `consumer_accounts/{uid}/path_dive_jobs/current`, expires any `'writing'` job older than `PATH_DIVE_TIMEOUT_MS` (`300_000` ms) to `'failed'` (`errorReason: 'timed-out'`, `0` credits), and refuses any concurrent start/rewrite with HTTP `409` (`reason: 'dive-in-progress'`) while another dive is `'writing'`.
- **Price fixed at start, charged only on ready:** Resolves `cost = rewrite ? 0 : await getToolCreditCost('define_your_path_dive')` once before starting, refuses `isPriceAboveExpected(cost, expectedCost)` with HTTP `409` (`reason: 'price-changed'`, `{ cost }`), verifies balance `>= cost` (`402` `'insufficient-credits'`), locks `lockedPrice: cost` on `path_dive_jobs/current`, writes real stages (`reading_cv` → `checking_skills` → `writing_actions` → `checking_over`), strips personal details (`anonymiseScoringText` + `stripContactDetails`, zero personal salary/location/names), reads confirmed CV skills if present else jobs' own skills + 6d-2b `stepSkillGaps`, calls `callTrackedAi` (`define_your_path_dive`, Opus 5.5, `PATH_DIVE_SCHEMA`) with the dive's own client (`PATH_DIVE_AI_TIMEOUT_MS = 240_000`, `maxRetries: 0`, `max_tokens: PATH_DIVE_MAX_TOKENS`) so a 15-move plan fits one attempt inside `PATH_DIVE_TIMEOUT_MS`, validates the complete `PathDivePlan` (`moves.length === socs.length`, matching `soc`s, `3..5` actions per move, valid enums, watch-outs), and **only inside the final commit transaction** charges `lockedPrice` via `writeCreditSpend`, saves `dives/{diveId}` + `versions/{v}`, adds/upgrades the path in `keptPaths` (`dived: true`; a Keep going route's entry is built on the server from its validated segments, with the lowest segment score, the lowest overlap, its `segmentLengths`, and a snapshot of its hop jobs' hard requirements), and sets `status: 'ready'`. Any provider error, timeout, invalid output, or commit-time short balance writes `0` credits and sets `status: 'failed'`.

#### Scenario: Price locked at start is charged when ready even if midnight price change happens mid-run

- **WHEN** a verified consumer starts a dive at `lockedPrice: 1` and the admin price changes to `2` while Anthropic is writing the plan
- **THEN** the final commit transaction charges `1` credit (not `2`), saves `dives/{diveId}/versions/1`, marks the path `dived: true` in `keptPaths`, and sets `path_dive_jobs/current.status` to `'ready'`

#### Scenario: AI error, timeout, invalid JSON, or stuck job past 300s results in failed with zero charge

- **WHEN** Anthropic returns 429/5xx, times out, returns malformed JSON or wrong move/action counts, OR a `'writing'` job exceeds `PATH_DIVE_TIMEOUT_MS` before the next status/paths read
- **THEN** `path_dive_jobs/current` transitions to `status: 'failed'` (`errorReason: 'timed-out'` when expired), `creditsBalance` and `credit_ledger` remain untouched, and no dive version is saved

#### Scenario: Starting a second dive while one is writing is refused on the server

- **WHEN** `path_dive_jobs/current` has `status: 'writing'` within `PATH_DIVE_TIMEOUT_MS` and the consumer calls `POST /api/account/paths/dive` for another path
- **THEN** the server responds with HTTP `409` (`reason: 'dive-in-progress'`) without calling Anthropic or charging credits

### Requirement: Real-stage cross-page dive progress toast and waiting notices

When `consumerAccountsEnabled` is `true` and a non-admin consumer is signed in, `app/layouts/default.vue` SHALL render `<ToastPathDive />` inside `<ClientOnly>` backed by `usePathDive()`, reading `GET /api/account/paths/dive/status` on load and polling while `status === 'writing'`.

- Displays progress bar and rough time left driven strictly by real server-written stages (`reading_cv` → `checking_skills` → `writing_actions` → `checking_over`; the first stage worded as reading the jobs on the path, not a CV, unless the job doc's `usesCvProfile` is `true`), rough time left from measured stage times (`PATH_DIVE_STAGE_ETA_SECONDS`), positioned bottom-right on desktop (`sm:`) and full-width bottom on phones above `CookieBanner.vue` (`z-[110]`, lifting clear when analytics consent is unanswered).
- Hiding while `'writing'` hides the toast locally without stopping the server job; on `'ready'`, shows `"Your plan is ready"` + `"See your plan"` (`/account/paths/plan/[id]`) until opened or closed (`POST /api/account/paths/dive/dismiss`); on `'failed'`, shows `"You haven't been charged"` + `"Try again"` (re-starting `POST /api/account/paths/dive` for the same path).
- When the user leaves and returns later, an undismissed finished plan waits on `/account` and `/account/paths`.

#### Scenario: Toast follows across pages through real stages and handles ready or failed retry

- **WHEN** a user starts a dive on `/account/paths`, navigates to `/account` or `/salary/software-developer/uk` while `'writing'`, and the status doc transitions across real stages to `'ready'`
- **THEN** the toast updates across pages and displays `"Your plan is ready"` with `"See your plan"` navigating to `/account/paths/plan/[id]`
- **AND WHEN** a dive transitions to `'failed'` and the user clicks `"Try again"`
- **THEN** the toast displays `"You haven't been charged"` and retries `POST /api/account/paths/dive` for that path

### Requirement: `"How do I get here?"` triggers across unlocked paths and Keep going hops

`ChosenPathPanel.vue`, `PathList.vue`, and `KeepGoing.vue` SHALL display `"How do I get here?"` (with current `define_your_path_dive` price from `useConsumerCredits().costFor`) on every unlocked path on screen — forwarding `prefixSteps` recursively through `KeepGoing.vue` so Keep going paths submit the **whole path** (`socs` from their starting job, never cut to 3 moves). While any dive is `'writing'`, its own path button reads `"Writing your plan…"` and every other path's button indicates `"Another plan is being written"` and stays disabled; ready paths display `"See your plan"`.

#### Scenario: Keep going multi-hop path submits whole route and blocks concurrent dives

- **WHEN** an unlocked consumer expands `"Keep going"` from a 3-move path and opens a 2-move continuation (`5` moves total)
- **THEN** clicking `"How do I get here?"` posts all `5` SOCs from their starting job with `segmentLengths: [3, 2]` to `POST /api/account/paths/dive`, its button changes to `"Writing your plan…"`, and all other paths' buttons disable showing another plan is being written

#### Scenario: Route checks follow the segments, up to 15 moves

- **WHEN** a dive is posted with `segmentLengths` whose sum differs from `socs.length`, with more than `1 + KEEP_GOING_MAX_DEPTH` segments, with a segment longer than `PATH_MAX_MOVES`, or with a hop that isn't one of the previous end job's free paths
- **THEN** the server responds `400` without writing a job doc, calling the AI, or charging
- **AND WHEN** a valid route of the tree route plus `4` hops of `3` moves each (`15` moves) is posted
- **THEN** the dive starts

#### Scenario: A dived Keep going route is kept with its hop jobs' details

- **WHEN** a dive on a Keep going route (tree route `[3, …]` plus one hop) completes
- **THEN** `path_unlocks/{socCode}.keptPaths` gains one `dived: true` entry whose steps are the tree route's steps followed by the hop's stored steps, whose `score` is the lower of the two segments' scores, which stores `segmentLengths` and the hop jobs' hard requirements, and `GET /api/account/paths` and the report show it with pay and hard requirements for every step

### Requirement: Path plan page (Version C), theme scales, focus promotion, and 2 free rewrites

`/account/paths/plan/[id]` (`app/pages/account/paths/plan/[id].vue`, `middleware: ['consumer-enabled', 'consumer']`, `noindex, nofollow`, alongside `app/pages/account/paths/index.vue`) SHALL render the **Version C** plan layout using `violet` (`50–950`) and `plum` (`50–950`) theme scales in `app/assets/css/main.css` (`Learn` = `violet`, `Practise` = `secondary`, `Lead` = `plum`, `Get seen` = `slate`, `white` on `600` and `700` on `50` passing contrast):

- **Focus move panel:** Banner-gradient header (`from-primary-600 via-primary-700 to-secondary-700` with translucent white circles), breadcrumb (`You now → …`), focus move title/rough time, and whole-path `totalTime` + `"varies"` note folded in; white `rounded-3xl shadow-sm` action cards with solid/gradient icon tiles, faint corner tint, `"Start here"` badge on action `0`, summary, 2–3 sentence detail, time, effort, and `skillGapsClosed` tags; warning-coloured `watchOuts` cards.
- **Later moves & focus promotion:** Later moves sit after a divider on a `slate-100` panel showing summary lines only with a `"Show the full detail"` expander; when the user updates their profile `socCode` to the focus move's job, the next move becomes the focus automatically.
- **End-job Climb the Ladder & bottom rewrite controls:** Coming-soon card linking to Climb the Ladder for the end job, and bottom controls for `"Write it again"` (`PAID_REPORT_MAX_REGENERATIONS = 2` free rewrites -> `3` versions total), comparing versions, and marking a `"Favourite"` (`PATCH /api/account/paths/dive/[id]`).

#### Scenario: Version C plan renders focus move, expands later moves, rewrites free, and advances focus

- **WHEN** a consumer opens `/account/paths/plan/[id]`
- **THEN** Move 1 renders in the Banner-gradient focus panel with `"Start here"` on action 1, warning watch-outs, later moves collapsed on `slate-100` behind `"Show the full detail"`, a coming-soon Climb the Ladder card for the end job, and `"Write it again"` at the bottom (`2` free rewrites left)
- **AND WHEN** they rewrite once (`versionCount: 2`), mark Version 2 `"Favourite"`, and later update their profile `socCode` to Move 1's SOC
- **THEN** the rewrite costs `0` credits, Move 2 automatically becomes the focus move, and Version 2 is the default favourite
