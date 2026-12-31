## MODIFIED Requirements

### Requirement: Authenticated `GET /api/account/paths` endpoint returning only free 5 paths and counts

`GET /api/account/paths` SHALL enforce `requireConsumerAccountsEnabled()`, `pathsRead` (`60/min`), `requireConsumer`, and `Cache-Control: private, no-store`, reading `consumer_accounts/{uid}`, `1` cached job doc (`getSocSkills`), `consumer_accounts/{uid}/path_unlocks/{socCode}` (and `path_unlocks` where `kind == 'paid'` only when the job has no unlock doc of its own), and `typicalPaysFor` for only the jobs drawn first (zero Reed/Jooble calls, zero live link traversal). It MUST NOT write to Firestore, and MUST handle `missing_job_group`, `coming_soon`, US umbrella sources, `no_links`, and missing pay.

- **Locked (`unlocked: false`):** MUST omit `paths.tree` (`tree` undefined), `chosenPath`, `essentialSkills`, `cvMatchedSkillIds`, `keptPathKeys`, and `keptCount`, returning only `paths` (the free `5`), `moreRoutes`, and `moreEndJobs`.
- **Job-group inheritance (`free_from_tree`):** if `path_unlocks/{socCode}` does not exist yet, and a `kind: 'paid'` `path_unlocks` doc lists `socCode` in its `treeSocs`, `getConsumerPaths` MUST treat the job group as unlocked (`freeFromTree: true`) without writing. A `free_from_tree` doc MUST NOT pass on free unlocks.
- **Unlocked (`unlocked: true`):** MUST return `tree` (`stored.tree.j` and `stored.tree.r`), `pays` (`{ typicalPay, national }` per job, regional where published and otherwise national, for only the jobs in the strongest `25` routes under the default filters and the chosen path's steps), `chosenPath` (hydrated with live regional pay for the caller's work area, or `null`), `essentialSkills` (`EssentialSkillsSlice` sliced solely to `[own.soc, ...Object.keys(tree.j)]` from `getCountryEssentialSkills(account.country)`), `cvMatchedSkillIds` (unique non-null `matchedSkillId`s from `readLatestCvMatchedSkills(uid)`, or `null` when unscored or zero skills matched, with zero AI call), `keptPathKeys` (route keys of `keptPaths` on `path_unlocks/{socCode}`), `keptCount` (`keptPaths.length`), and `moreRoutes: 0, moreEndJobs: 0`.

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
- **THEN** `getConsumerPaths` returns `unlocked: false` with only the free `5` paths, `moreRoutes`, and `moreEndJobs` in `CareerPathsResponse`, omitting `tree`, `chosenPath`, `essentialSkills`, `cvMatchedSkillIds`, `keptPathKeys`, and all locked routes from the payload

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
- **THEN** the response includes `unlocked: true`, `tree`, `pays` for only the jobs drawn first (at most about `31`, never the whole tree), `chosenPath` hydrated with live regional pay (`null` when none is saved yet), `essentialSkills` sliced only to `[own.soc, ...Object.keys(tree.j)]`, `cvMatchedSkillIds` from `readLatestCvMatchedSkills` (`null` if unscored), `keptPathKeys`, and `keptCount`

### Requirement: Unlocked `/account/paths` tree filters, top-25 web with Show all, paged list, and licence reason lines

When unlocked on `/account/paths`, the page SHALL enable full whole-tree exploration for UK and US accounts (`usAccountsEnabled`), using i18n (`[JOSH_WORDING: ...]`, `en-GB` & `en-US`):

- **Five instant client filters (`shared/utils/skills.ts` + `AccountPathsPathFilters`):** Biggest pay cut on the way (`any` / `10%` / `20%` / `30%` / `40%`), Same pay or more at the end, No managing people, Fewer big changes (`<= 1` move `< 0.30`), and No hard requirements. Remembered in `localStorage` (`paths_filters`) outside `useState` init (`CODE_STANDARDS.md` §2). Displays total/filtered route & end-job counts, live `"would leave N"` filter previews, phone filter panel/drawer (board 4), zero-result state with **"Undo last filter change"** and **"Clear all filters"**, and pins any hidden saved `chosenPath` with blocking reasons and `"Turn off {filter}"` buttons (board 8, case 2).
- **Web top `25` + Show all (`AccountPathsPathWeb`):** Draws the strongest `25` passing routes by default (always including any saved `chosenPath` even if ranked outside top `25` or hidden by filters), with `"Showing the 25 strongest of {total}"`, **Show all**, and a way back to **Top 25**, `:min-zoom="0.05"` so `Fit` frames up to `~140` boxes, step licence indicator, and unlocked step-by-step chooser saving via `POST /api/account/paths/chosen`.
- **Paged list (`AccountPathsPathList`), Licence lines & Instant Skill Gaps:** Paginates matching routes `20` at a time (`"Show 20 more"`), offers `"Choose this path"` on every row, renders a short worded hard-requirement reason + official source link (`formatHardRequirementReason`) on any move into a flagged job (`tree.j[soc].q`), and renders **per-step skill gaps** (`stepSkillGaps`) inside every unlocked step in `PathList` and `ChosenPathPanel`:
  - With a scored CV (`cvMatchedSkillIds` non-empty): lists the step's essential skills absent from `cvMatchedSkillIds` alongside the honest note `"You may already have some of these"`.
  - Without a scored CV: lists job-to-job essential skills absent from the immediately preceding job, labelled `"Skills this job needs that {previousJob} usually don't list"`, with an `"Add your CV"` link to `/account/cv`.
- **Chainable Keep going (`AccountPathsPathList`):** Every expanded unlocked path offers `"Keep going from {endJob}"`, fetching `GET /api/account/paths/keep-going?soc=<endSoc>` once (cached in `useCareerPaths` per `soc`), rendering that end job's top `5` paths inline (with pay, licence lines, and step skill gaps), allowing further chaining from each continuation's end job, and showing `"this may be the top of this path"` when `mayBeTopOfPath` is `true`.
- **Keep it (`AccountPathsChosenPathPanel`):** When the user replaces an earlier saved chosen path with a different one, `ChosenPathPanel` displays a prompt noting the earlier path won't be kept unless saved and offers **Keep it** (`POST /api/account/paths/kept`, ignored if dismissed/left alone, hidden/noted when already kept or at the `5`-path per-tree cap; choosing a path that is already kept leaves it kept, and the report shows it once, under the chosen path), plus a link to the tree's report (`/account/reports/path_{socCode}`).

#### Scenario: Filters narrow routes live, undo empty states, pin hidden chosen path, and persist cleanly

- **WHEN** an unlocked user toggles filters on desktop or phone
- **THEN** the route count, `"would leave N"` previews, web, and list update instantly in the browser with zero server calls
- **AND WHEN** a combination leaves `0` routes, `"Undo last filter change"` restores the prior filter state
- **AND WHEN** a filter hides their saved chosen path, the chosen path stays pinned (and drawn on the web) with its blocking reason and a button to turn that filter off
- **AND WHEN** they navigate to `/account` and back client-side or reload, their remembered filter choice persists without reading `localStorage` inside a `useState` init

#### Scenario: Web opens at strongest 25, switches to Show all with zoom/fit, and List pages in 20s

- **WHEN** an unlocked tree has more than `25` passing routes
- **THEN** the web opens showing `"Showing the 25 strongest of N"` (`<= 25` routes plus any saved chosen path), clicking **Show all** draws all passing routes and zooms/fits cleanly, **Show top 25** returns to `25`, **List** opens `20` routes with `"Show 20 more"`, and moves into a flagged job show the worded licence reason and source link

#### Scenario: Unlocked steps show honest CV-based or job-to-job skill gaps

- **WHEN** an unlocked user with a scored CV opens a path on `/account/paths`
- **THEN** each move displays the target job's essential skills missing from `cvMatchedSkillIds` with `"You may already have some of these"`
- **AND WHEN** an unlocked user without a scored CV opens `2134 -> 2133`
- **THEN** `2133` displays the `11` essential skills `2134` usually doesn't list, labelled `"Skills this job needs that {previousJob} usually don't list"` alongside `"Add your CV"` linking to `/account/cv`

#### Scenario: Keep going expands and chains from any path's end job and flags downward top jobs

- **WHEN** an unlocked user clicks `"Keep going from {endJob}"` on a path ending at `2133` and then chains `"Keep going"` from `1137` Information technology directors
- **THEN** `2133`'s top paths appear inline with pay and skill gaps, chaining `1137` displays its downward paths alongside `"this may be the top of this path"`, and revisiting `2133` uses the cached response without a second network call

#### Scenario: Replacing a chosen path offers "Keep it" up to 5 kept paths

- **WHEN** an unlocked user has saved path `P1`, chooses a different path `P2`, and clicks `"Keep it"`
- **THEN** `ChosenPathPanel` warns that `P1` won't be kept unless saved, clicking `"Keep it"` posts `P1` to `POST /api/account/paths/kept` so `P1` appears in the report under `"Paths you kept"`, and choosing another path without clicking `"Keep it"` forgets the replaced one

## ADDED Requirements

### Requirement: Keep going endpoint (`GET /api/account/paths/keep-going`)

`GET /api/account/paths/keep-going?soc=<endSoc>` SHALL enforce `requireConsumerAccountsEnabled()`, `pathsRead` IP rate limit, `requireConsumer`, and `Cache-Control: private, no-store`, return HTTP `403` (`'paths-locked'`) if the caller's current job group is not unlocked, validate `soc` for `account.country` (`400` otherwise), read **1** cached `getSocSkills(soc)` doc (`CODE_STANDARDS.md` §7), cached `getCountryEssentialSkills(account.country)`, and `typicalPaysFor` for only the `<= 15` distinct step SOCs in `target.paths.free` (plus `soc` itself, zero Reed/Jooble calls), and return `KeepGoingResponse` with `paths`, `basePay`, `mayBeTopOfPath`, and `essentialSkills` sliced to `[target.soc, ...stepSocs]`.

#### Scenario: Keep going returns the end job's cached top paths, downward flag, and skill slice

- **WHEN** an unlocked consumer requests `GET /api/account/paths/keep-going?soc=1137`
- **THEN** the server reads cached `getSocSkills('1137')` and `typicalPaysFor` for its `paths.free` steps, returning `{ status: 'ready', soc: '1137', title, basePay, mayBeTopOfPath: true, paths, essentialSkills }`
- **AND WHEN** a locked consumer requests `GET /api/account/paths/keep-going?soc=1137`
- **THEN** the server responds with HTTP `403` (`reason: 'paths-locked'`)

### Requirement: Kept paths endpoint (`POST /api/account/paths/kept`) and max-5 cap

`POST /api/account/paths/kept` SHALL enforce `requireConsumerAccountsEnabled()`, `pathsKept` IP rate limit, `requireConsumer`, and `Cache-Control: private, no-store`, accepting `{ socCode?, socs }` to save a route onto `path_unlocks/{socCode}.keptPaths` or `{ socCode?, remove: socs }` to remove one (defaulting `socCode` to `account.socCode` so kept paths on an older unlocked tree's report remain removable after changing job group). Inside one Firestore transaction, the handler MUST require an unlocked tree (`403` `'paths-locked'` otherwise), validate `socs` against `socCode`'s `own.paths.tree.r` when keeping (`400` otherwise), deduplicate without duplicates, enforce `MAX_KEPT_PATHS = 5` per tree (`409` `'kept-paths-limit'` when adding a 6th distinct route), and update `reports/path_{socCode}.updatedAt` when present.

#### Scenario: Keeping a 6th distinct path is rejected at the cap of 5 and removing frees a slot

- **WHEN** `path_unlocks/2134.keptPaths` already holds `5` distinct paths and a caller posts a 6th distinct route to `POST /api/account/paths/kept`
- **THEN** the server responds with HTTP `409` (`reason: 'kept-paths-limit'`) without modifying `keptPaths`
- **AND WHEN** the caller posts `{ socCode: '2134', remove: socs }` to remove one (including after switching `account.socCode` to another job group)
- **THEN** that kept path is removed from `path_unlocks/2134.keptPaths` and `keptCount` drops to `4`

### Requirement: Unlocking creates the Define Your Path report

`unlockConsumerPaths` (`POST /api/account/paths/unlock`) and `saveConsumerChosenPath` (when creating a `free_from_tree` doc) SHALL atomically create `consumer_accounts/{uid}/reports/path_{socCode}` inside the same Firestore transaction, pointing `pathSocCode` at `path_unlocks/{socCode}` without duplicating tree or chosen-path data.

#### Scenario: Paying 1 credit or claiming a free tree creates `reports/path_{socCode}` straight away

- **WHEN** a consumer unlocks `2134` via `POST /api/account/paths/unlock`
- **THEN** `consumer_accounts/{uid}/path_unlocks/2134` and `consumer_accounts/{uid}/reports/path_2134` (`toolId: 'define_your_path'`, `isPaid: false`, `maxRegenerations: 0`, `pathSocCode: '2134'`) are created in the same transaction
