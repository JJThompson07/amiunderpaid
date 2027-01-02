<!-- cspell:ignore ashe esco oews -->

## ADDED Requirements

### Requirement: Grouped paths web and list by rating and job family

When `unlocked === true` on `/account/paths` and `families` is non-empty (both UK and US behind `consumerAccountsEnabled` and `usAccountsEnabled`), the page SHALL display the user's passing routes grouped into spaced areas by **suitability rating** (`pathLabelOf(route.sc)`, reusing the exact rating shown on rows) and **end-job family** (`minorGroupCodeOf(route.s.at(-1)!)`) using one shared pure helper (`shared/utils/pathGroups.ts`) across the web, the list, and the group navigation bar, while leaving free users (`unlocked: false`) on today's single `5`-path web unchanged.

- **Three groups and per-family areas:**
  - **Most suited (`strong`):** every passing `strong` route, split into one area per end-job minor group, using primary teal for both the parent group area and every family area inside it.
  - **Alternative paths (`good`):** every passing `good` route, split into one area per end-job minor group; parent group area uses slate, and each family area uses its fixed palette colour from `PATH_FAMILY_COLOURS` via `generateColorScale(seed)` (`shared/utils/color.ts`) with the map's `700` hex as title text (`>= 4.5:1`), `scale['50']` as background tint, and `scale['300']` dashed border (never adding static scales to `main.css`; unmapped codes fall back to `'stone'`).
  - **Less likely but possible (`possible`):** every passing `possible` route, split into one area per end-job minor group; parent group area uses amber (`warning`), and each family area uses its fixed palette colour from `PATH_FAMILY_COLOURS` the same way.
  - Each family area title names both its fit and its official minor-group family in sentence case (`formatFamilyName`, e.g. `"MOST SUITED · Finance professionals"`, `"ALTERNATIVE · Functional managers and directors"`, `"LESS LIKELY BUT POSSIBLE · Legal professionals"`), so colour is never the only cue.
  - Within each group, family areas are ordered by their best-ranked route; empty areas and empty groups are hidden.
- **One Vue Flow canvas with spaced areas, opening fit, and `<nav>` jump list (`PathWeb.vue`):**
  - Renders all non-empty parent groups and child family areas inside the one existing `<VueFlow>` canvas with generous spacing between family areas and between groups; desktop stacks the parent groups top to bottom (`Most suited`, `Alternative paths`, `Less likely but possible`) with family areas in wrapping rows of up to `3` inside each group, and phones stack all areas in one column (`direction === 'down'`).
  - Each family area draws its routes in full from its own `"You now"` node through moves `1`–`3` (so an intermediate job may appear in multiple areas as its own node), opening with its top `5` routes (`PATH_AREA_FIRST_ROUTES`) and its own `"Show all N"` / `"Top 5"` toggle (always including any saved `chosenPath` in its area).
  - Opens fitted to the first non-empty group (`Most suited`, or the first available group when there are no `strong` routes) via `fitBounds(firstGroup.bounds)` while preserving `fitOnceMeasured` (`PR #267`). Per-area `"Show all N"` toggles update nodes in place without jumping the viewport back to `Most suited`.
  - Above the web, renders an accessible `<nav>` with working buttons (`>= 44px` touch target) for each non-empty group and its route count that jump the view (`fitBounds`) to that group area, plus a note when filters hide family areas.
- **Filters, multi-area tapping, choosing, and List view:**
  - `PathFilters.vue` applies across all groups and family areas; areas emptied by filters hide and the `<nav>` reports how many family areas are hidden by filters.
  - Tapping a job box highlights every route through that job in every area where it appears, dims non-matching boxes/edges across the canvas, and lists all matching routes in `#paths-selected` labelled with each route's area title (`fit · family`).
  - Choosing a path move by move, `"Your chosen path"`, kept paths, and `PathComparePanel.vue` continue working across the grouped canvas.
  - `PathList.vue` mirrors the exact same group (`<h3>`) and family (`<h4>`) headings, under the explorer card's `<h2>`,, order, top `5` per area, and per-area `"Show all N"` toggles as the screen-reader view.
- **Pre-re-import fallback:** When `unlocked === true` and `families` is empty (`{}`), `/account/paths` falls back cleanly to today's single web (`PATH_WEB_FALLBACK_ROUTES = 25` + single `"Show all"` toggle) and 20-at-a-time list without errors.

#### Scenario: Unlocked web opens on Most suited, jumps via group nav, and expands one area

- **WHEN** an unlocked UK or US consumer with `strong`, `good`, and `possible` routes opens `/account/paths`
- **THEN** the web opens fitted to the `Most suited` parent area with primary teal family areas, `Alternative paths` (slate parent) and `Less likely but possible` (amber parent) hold per-family dashed areas coloured by `PATH_FAMILY_COLOURS` with `>= 4.5:1` title contrast, each area opens with up to `5` routes, clicking a group in the `<nav>` jumps the view to that group area, and clicking `"Show all N"` inside an area expands only that area's routes without resetting the viewport to `Most suited`

#### Scenario: Missing Strong routes opens on the first non-empty group and filters hide empty areas

- **WHEN** an unlocked tree has zero `strong` routes (or active filters empty `Most suited` and `2` family areas)
- **THEN** the `Most suited` parent area and emptied family areas are hidden, the web opens fitted to the first remaining group (`Alternative paths`), and the `<nav>` omits the empty group and states how many family areas are hidden by filters

#### Scenario: Tapping a job highlights routes in multiple areas and shows area labels beside the web

- **WHEN** a user taps a job box appearing in two family areas
- **THEN** both boxes and their routes light up across both areas while unrelated nodes dim, and `#paths-selected` lists the matching routes from both areas with each row labelled by its `"FIT · Family"` area name

#### Scenario: List view mirrors groups, families, top 5, and Show all N across desktop and phone

- **WHEN** an unlocked consumer switches to **List** on desktop (`1280px`) or opens the web on a phone (`390px`)
- **THEN** **List** renders matching `<h3>` group headings and `<h4>` family headings in the same order with top `5` rows and per-area `"Show all N"` toggles, and on a phone the web stacks all group and family areas vertically in the one canvas

#### Scenario: Free users and pre-re-import unlocked docs fall back to single web cleanly

- **WHEN** a free consumer (`unlocked: false`) opens `/account/paths` OR an unlocked consumer loads a response with `families: {}`
- **THEN** the free consumer sees today's single `5`-path web unchanged, and the pre-re-import unlocked consumer sees today's single `25`-route web cleanly without errors

## MODIFIED Requirements

### Requirement: Authenticated `GET /api/account/paths` endpoint returning only free 5 paths and counts

`GET /api/account/paths` SHALL enforce `requireConsumerAccountsEnabled()`, `pathsRead` (`60/min`), `requireConsumer`, and `Cache-Control: private, no-store`, reading `consumer_accounts/{uid}`, `1` cached job doc (`getSocSkills`), `consumer_accounts/{uid}/path_unlocks/{socCode}` (and `path_unlocks` where `kind == 'paid'` only when the job has no unlock doc of its own), and `typicalPaysFor` for only the jobs drawn first (zero Reed/Jooble calls, zero live link traversal). It MUST NOT write to Firestore except when expiring a stale `'writing'` `path_dive_jobs/current` doc past `PATH_DIVE_TIMEOUT_MS` (`300_000` ms) to `'failed'` with zero charge, and MUST handle `missing_job_group`, `coming_soon`, US umbrella sources, `no_links`, and missing pay.

- **Locked (`unlocked: false`):** MUST omit `paths.tree` (`tree` undefined), `chosenPath`, `essentialSkills`, `families`, `cvMatchedSkillIds`, `keptPathKeys`, `paidKeptKeys`, `extraKeptPaths`, `keptCount`, `freeKeptCount`, `dives`, and `comparisons`, returning only `paths` (the free `5`), `moreRoutes`, and `moreEndJobs`.
- **Job-group inheritance (`free_from_tree`):** if `path_unlocks/{socCode}` does not exist yet, and a `kind: 'paid'` `path_unlocks` doc lists `socCode` in its `treeSocs`, `getConsumerPaths` MUST treat the job group as unlocked (`freeFromTree: true`) without writing. A `free_from_tree` doc MUST NOT pass on free unlocks.
- **Unlocked (`unlocked: true`):** MUST return `tree` (`stored.tree.j` and `stored.tree.r`), `families` (`Record<string, string>` from `getCountryJobFamilies(account.country)`, sliced to the minor-group codes present in `tree.j`, or `{}` when missing pre-re-import), `pays` (`{ typicalPay, national }` per job, regional where published and otherwise national, for only the jobs in the routes each area draws first — the top `5` per `(rating, family)` area under default filters when `families` is non-empty, or the strongest `25` routes when `families` is empty — plus the chosen path's steps and any `extraKeptPaths`), `chosenPath` (hydrated with live regional pay for the caller's work area, or `null`), `essentialSkills` (`EssentialSkillsSlice` sliced solely to `[own.soc, ...Object.keys(tree.j), ...extraKeptSocs]` from `getCountryEssentialSkills(account.country)`), `cvMatchedSkillIds` (unique non-null `matchedSkillId`s from `readLatestCvMatchedSkills(uid)`, or `null` when unscored or zero skills matched, with zero AI call), `keptPathKeys` (route keys of `keptPaths` on `path_unlocks/{socCode}`), `paidKeptKeys` (route keys where `entry.dived || entry.compared`), `extraKeptPaths` (hydrated `CareerPathView` + `segmentLengths` for any kept Keep going route absent from `tree.r`), `keptCount` (free-kept count `!entry.dived && !entry.compared`, excluding paid dived and compared paths so the 5-path cap applies only to free `Keep it` paths), `dives` (`Record<routeKey, { diveId, endJobTitle, plannedMoves, totalMoves, totalTime }>` from `path_unlocks/{socCode}.keptPaths` where `dived` is `true`, defaulting missing `plannedMoves` / `totalMoves` on pre-change docs to `path.steps.length` and `totalTime` to `null` or the favourite plan's `totalTime`), `comparisons` (`Record<pairKey, PathCompareSummary>` from `path_unlocks/{socCode}.keptComparisons`, zero extra doc reads), and `moreRoutes: 0, moreEndJobs: 0`.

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
- **THEN** `getConsumerPaths` returns `unlocked: false` with only the free `5` paths, `moreRoutes`, and `moreEndJobs` in `CareerPathsResponse`, omitting `tree`, `chosenPath`, `essentialSkills`, `families`, `cvMatchedSkillIds`, `keptPathKeys`, `paidKeptKeys`, `extraKeptPaths`, `dives`, `comparisons`, and all locked routes from the payload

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
- **THEN** the response includes `unlocked: true`, `tree`, `families` (sliced to the minor groups in `tree.j`, or `{}` if not imported yet), `pays` for only the jobs in the initial per-area top `5` routes (or strongest `25` when `families` is `{}`) plus `chosenPath` and `extraKeptPaths`, `chosenPath` hydrated with live regional pay (`null` when none is saved yet), `essentialSkills` sliced only to `[own.soc, ...Object.keys(tree.j), ...extraKeptSocs]`, `cvMatchedSkillIds` from `readLatestCvMatchedSkills` (`null` if unscored), `keptPathKeys`, `paidKeptKeys`, `extraKeptPaths`, `keptCount` (counting only free-kept paths), `dives` (each entry carrying `diveId`, `endJobTitle`, `plannedMoves`, `totalMoves`, and `totalTime`), and `comparisons`

### Requirement: Unlocked `/account/paths` tree filters, top-25 web with Show all, paged list, and licence reason lines

When unlocked on `/account/paths`, the page SHALL enable full whole-tree exploration for UK and US accounts (`usAccountsEnabled`), using i18n (`[JOSH_WORDING: ...]`, `en-GB` & `en-US`):

- **Five instant client filters (`shared/utils/skills.ts` + `AccountPathsPathFilters`):** Biggest pay cut on the way (`any` / `10%` / `20%` / `30%` / `40%`), Same pay or more at the end, No managing people, Fewer big changes (`<= 1` move `< 0.30`), and No hard requirements. Remembered in `localStorage` (`paths_filters`) outside `useState` init (`CODE_STANDARDS.md` §2). Displays total/filtered route & end-job counts, live `"would leave N"` filter previews, phone filter panel/drawer (board 4), zero-result state with **"Undo last filter change"** and **"Clear all filters"**, and pins any hidden saved `chosenPath` with blocking reasons and `"Turn off {filter}"` buttons (board 8, case 2).
- **Grouped web (top `5` per area + per-area `Show all N`) & pre-re-import fallback (`AccountPathsPathWeb`):** When `families` is non-empty, renders the grouped canvas (`Most suited`, `Alternative paths`, `Less likely but possible`, split by end-job family with top `5` passing routes per area and per-area `"Show all N"` / `"Top 5"` toggles); when `families` is empty pre-re-import, falls back to drawing the strongest `25` (`PATH_WEB_FALLBACK_ROUTES`) passing routes with `"Showing the 25 strongest of {total}"` and a single **Show all** / **Top 25** toggle. Always includes any saved `chosenPath` (even if ranked past the cap or hidden by filters), keeps `:min-zoom="0.05"`, step licence indicator, and unlocked step-by-step chooser saving via `POST /api/account/paths/chosen`.
- **Grouped or paged list (`AccountPathsPathList`), Licence lines & Instant Skill Gaps:** In grouped mode, renders group and family headings with top `5` rows per area and per-area `"Show all N"` toggles; in pre-re-import fallback, paginates matching routes `20` at a time (`"Show 20 more"`). Offers `"Choose this path"` on every row, renders a short worded hard-requirement reason + official source link (`formatHardRequirementReason`) on any move into a flagged job (`tree.j[soc].q`), and renders **per-step skill gaps** (`stepSkillGaps`) inside every unlocked step in `PathList` and `ChosenPathPanel`:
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

- **WHEN** `families` is `{}` (pre-re-import fallback) on an unlocked tree with more than `25` passing routes
- **THEN** the web opens showing `"Showing the 25 strongest of N"` (`<= 25` routes plus any saved chosen path), clicking **Show all** draws all passing routes and zooms/fits cleanly, **Show top 25** returns to `25`, **List** opens `20` routes with `"Show 20 more"`, and moves into a flagged job show the worded licence reason and source link

#### Scenario: Grouped areas open at top 5 per area and expand per area when families are present

- **WHEN** an unlocked tree with `families` has a family area with more than `5` passing routes
- **THEN** both Web and List open that area with its `5` best routes and `"Show all N"`, clicking `"Show all N"` reveals all routes in that area (fetching missing regional pay via `GET /api/account/paths/pay`), and moves into a flagged job show the worded licence reason and source link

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
