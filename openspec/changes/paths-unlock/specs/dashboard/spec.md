<!-- cspell:ignore dialog esco popstate -->

## ADDED Requirements

### Requirement: Unlock panel before unlock on `/account/paths`

When `status === 'ready'` and `unlocked === false` on `/account/paths` with `moreRoutes > 0`, `AccountPathsLockedPanel` MUST replace `"Unlock all paths – coming soon"` with the live `1`-credit unlock panel while still keeping zero locked route data in the DOM (and keeping ghost placeholder shapes in `PathWeb` and `3` blurred filler rows in `LockedPanel`).

- Displays the locked route/job count (`"{routes} more paths, to {jobs} different jobs"`), current credit balance, verified-email notice if unverified, and the `1`-credit unlock CTA (`POST /api/account/paths/unlock`).
- When `balance < 1`, renders `"Top up"` linking to `/account/credits?returnTo=/account/paths#buy`; returning from Stripe checkout displays the `?toppedUp={credits}` banner on `/account/paths`.
- Before unlock, choosing a path in the web remains limited to the free `5` for the current visit; once unlocked, choosing saves to the account.

#### Scenario: Blurred locked panel shows 1-credit unlock button, balance, or top-up link with no locked route data

- **WHEN** `unlocked === false` and `moreRoutes > 0` on `/account/paths`
- **THEN** `AccountPathsLockedPanel` renders `3` blurred job-shaped placeholder rows with fixed filler (`"Hidden job title"`, `"Hidden job group"`, `"£••,•••"` / `"$••,•••"`), the count (`"{routes} more paths, to {jobs} different jobs"`), current credit balance, the `1`-credit unlock button (or `"Top up"` linking to `/account/credits?returnTo=/account/paths#buy` when `balance < 1`), and zero locked job names in the DOM

#### Scenario: Choosing a path step by step saves to the account once unlocked

- **WHEN** an unlocked user chooses a path via `"Choose your own path"`, `"Choose one of these"`, or `"Choose this path"` on a list row and confirms `"Done"`
- **THEN** `POST /api/account/paths/chosen` saves the chosen path to `path_unlocks/{socCode}.chosenPath`, replacing any earlier chosen path on that tree, and `"Your chosen path"` displays the saved status and `"Clear"` option without the visit-only notice

#### Scenario: Insufficient credits routes to top-up and returns with topped-up banner

- **WHEN** an un-unlocked user with `0` credits clicks `"Top up"` on `/account/paths`, buys credits on `/account/credits`, and completes Stripe return polling
- **THEN** `/account/credits` redirects to `/account/paths?toppedUp={credits}`, displays the positive top-up banner, and enables the 1-credit unlock CTA

### Requirement: Unlocking and saving chosen career paths (`POST /api/account/paths/unlock`, `POST /api/account/paths/chosen`)

The server SHALL expose `POST /api/account/paths/unlock` (`requireConsumerAccountsEnabled`, `pathsUnlock` IP & user rate limits, `requireConsumer`, verified email `403`, `402` `'insufficient-credits'`) and `POST /api/account/paths/chosen` (`requireConsumerAccountsEnabled`, `pathsChosen` IP rate limit, `requireConsumer`, `403` `'paths-locked'` when unlocked check fails).

- **`POST /api/account/paths/unlock`:** Runs inside one Firestore transaction checking `path_unlocks/{socCode}` first: already unlocked (`0` cost, no write), `free_from_tree` via a **paid** unlock's `treeSocs` (`0` cost; a free unlock never passes one on), or `1`-credit deduction via reused `writeCreditSpend` (`toolId: 'define_your_path'`, `depth: null`). Concurrent tabs, double-clicks, or retries MUST NOT double-charge.
- **`POST /api/account/paths/chosen`:** Validates `{ socs: string[] }` against `own.paths.tree.r` (or `{ clear: true }`) and saves/replaces/clears `path_unlocks/{socCode}.chosenPath` (creating the `free_from_tree` doc in the same transaction when the job is free from a paid tree and has none yet), preserving any chosen path saved under other `path_unlocks/{otherSoc}` docs.

#### Scenario: Concurrent unlock requests or double-clicks charge at most 1 credit

- **WHEN** two concurrent `POST /api/account/paths/unlock` requests (or a retry after commit) arrive for the same un-unlocked `socCode`
- **THEN** only one request deducts `1` credit and creates `path_unlocks/{socCode}`, while the second sees `path_unlocks/{socCode}` exists and returns success with `0` extra credits spent

#### Scenario: Short credit balance returns 402 without modifying ledger or unlock state

- **WHEN** a verified consumer with `0` credits calls `POST /api/account/paths/unlock` for a job group outside previously unlocked trees
- **THEN** the server responds with HTTP `402` (`reason: 'insufficient-credits'`), creates no `credit_ledger` entry, and leaves `path_unlocks/{socCode}` absent

#### Scenario: Saving or replacing a chosen path stores it only on the active tree

- **WHEN** an unlocked consumer posts valid `{ socs }` in `own.paths.tree.r` to `POST /api/account/paths/chosen`
- **THEN** `path_unlocks/{socCode}.chosenPath` stores that route and replaces any previous chosen path on that tree, while posting a route absent from `tree.r` fails with HTTP `400`

### Requirement: Unlocked `/account/paths` tree filters, top-25 web with Show all, paged list, and licence reason lines

When unlocked on `/account/paths`, the page SHALL enable full whole-tree exploration for UK and US accounts (`usAccountsEnabled`), using i18n (`[JOSH_WORDING: ...]`, `en-GB` & `en-US`):

- **Five instant client filters (`shared/utils/skills.ts` + `AccountPathsPathFilters`):** Biggest pay cut on the way (`any` / `10%` / `20%` / `30%` / `40%`), Same pay or more at the end, No managing people, Fewer big changes (`<= 1` move `< 0.30`), and No hard requirements. Remembered in `localStorage` (`paths_filters`) outside `useState` init (`CODE_STANDARDS.md` §2). Displays total/filtered route & end-job counts, live `"would leave N"` filter previews, phone filter panel/drawer (board 4), zero-result state with **"Undo last filter change"** and **"Clear all filters"**, and pins any hidden saved `chosenPath` with blocking reasons and `"Turn off {filter}"` buttons (board 8, case 2).
- **Web top `25` + Show all (`AccountPathsPathWeb`):** Draws the strongest `25` passing routes by default (always including any saved `chosenPath` even if ranked outside top `25` or hidden by filters), with `"Showing the 25 strongest of {total}"`, **Show all**, and a way back to **Top 25**, `:min-zoom="0.05"` so `Fit` frames up to `~140` boxes, step licence indicator, and unlocked step-by-step chooser saving via `POST /api/account/paths/chosen`.
- **Paged list (`AccountPathsPathList`) & Licence lines:** Paginates matching routes `20` at a time (`"Show 20 more"`), offers `"Choose this path"` on every row, and renders a short worded hard-requirement reason + official source link (`formatHardRequirementReason`) on any move into a flagged job (`tree.j[soc].q`).

#### Scenario: Filters narrow routes live, undo empty states, pin hidden chosen path, and persist cleanly

- **WHEN** an unlocked user toggles filters on desktop or phone
- **THEN** the route count, `"would leave N"` previews, web, and list update instantly in the browser with zero server calls
- **AND WHEN** a combination leaves `0` routes, `"Undo last filter change"` restores the prior filter state
- **AND WHEN** a filter hides their saved chosen path, the chosen path stays pinned (and drawn on the web) with its blocking reason and a button to turn that filter off
- **AND WHEN** they navigate to `/account` and back client-side or reload, their remembered filter choice persists without reading `localStorage` inside a `useState` init

#### Scenario: Web opens at strongest 25, switches to Show all with zoom/fit, and List pages in 20s

- **WHEN** an unlocked tree has more than `25` passing routes
- **THEN** the web opens showing `"Showing the 25 strongest of N"` (`<= 25` routes plus any saved chosen path), clicking **Show all** draws all passing routes and zooms/fits cleanly, **Show top 25** returns to `25`, **List** opens `20` routes with `"Show 20 more"`, and moves into a flagged job show the worded licence reason and source link

## MODIFIED Requirements

### Requirement: Your next move live actions and Jobs that match you coming-soon card

Under `"Your next move"`, `/account` MUST display only live actions plus one coming-soon card:

1. **CV score action:** `"Improve your CV score"` linking to `/account/profile` with remaining monthly scored saves (`CV_SCORE_MONTHLY_CAP - used`) when scored or a previous score exists (or `"Get your free CV score"` linking to `/account/score` when `consent_required`, or `/account/cv` before a career profile exists).
2. **`"Check your pay in full"`** linking via `buildConsumerSalaryRoute` to the full UK/US salary results page (which keeps live job adverts).
3. **`"Define Your Path"`** linking to `/account/paths` whenever `profile.socCode` is present and `(profile.country === 'uk' || usAccountsOn)`: when `profile.chosenPath` is saved for the caller's current unlocked job group, the card displays their chosen path summary (steps, end job, end pay/gain in work currency); when `profile.chosenPath` is absent or the user changed to another job group outside that tree, the card shows the standard `"Define Your Path"` prompt without showing the old tree's path.
4. **`"Jobs that match you"`** static card marked `"Coming soon"`, with no opt-in checkbox and storing nothing in Firestore.

#### Scenario: Coming-soon matched-jobs card renders cleanly without opt-in state

- **WHEN** a signed-in consumer with a complete profile opens `/account`
- **THEN** `"Your next move"` renders `"Improve your CV score"` (or `"Get your free CV score"`), `"Check your pay in full"`, and `"Jobs that match you"` with a `"Coming soon"` badge, no checkbox, and no profile/API write

#### Scenario: Define Your Path card renders in Your next move for matched UK and US profiles

- **WHEN** a signed-in consumer with a complete profile (`socCode` present, UK or US with `usAccountsEnabled: true`) opens `/account`
- **THEN** `"Your next move"` also renders `"Define Your Path"` linking to `/account/paths`

#### Scenario: Dashboard Your next move card displays the saved chosen path only while that tree is current

- **WHEN** a signed-in UK or US consumer has saved a chosen path for their current unlocked `socCode` and opens `/account`
- **THEN** `AccountDashboardNextMove` displays the saved chosen path's route summary and end pay inside the `"Define Your Path"` card linking to `/account/paths`
- **AND WHEN** they later update their profile `socCode` to a different job group without a saved chosen path for that group
- **THEN** the old tree's chosen path stays stored on its own `path_unlocks/{oldSoc}` doc and `"Your next move"` reverts to the standard `"Define Your Path"` prompt

### Requirement: Authenticated `GET /api/account/paths` endpoint returning only free 5 paths and counts

`GET /api/account/paths` SHALL enforce `requireConsumerAccountsEnabled()`, `pathsRead` (`60/min`), `requireConsumer`, and `Cache-Control: private, no-store`, reading `consumer_accounts/{uid}`, `1` cached job doc (`getSocSkills`), `consumer_accounts/{uid}/path_unlocks/{socCode}` (and `path_unlocks` where `kind == 'paid'` only when the job has no unlock doc of its own), and `typicalPaysFor` for only the jobs drawn first (zero Reed/Jooble calls, zero live link traversal). It MUST NOT write to Firestore.

- **Locked (`unlocked: false`):** MUST omit `paths.tree` (`tree` undefined) and `chosenPath`, returning only `paths` (the free `5`), `moreRoutes`, and `moreEndJobs`.
- **Job-group inheritance (`free_from_tree`):** if `path_unlocks/{socCode}` does not exist yet, and a `kind: 'paid'` `path_unlocks` doc lists `socCode` in its `treeSocs`, `getConsumerPaths` MUST treat the job group as unlocked (`freeFromTree: true`) without writing. A `free_from_tree` doc MUST NOT pass on free unlocks.
- **Unlocked (`unlocked: true`):** MUST return `tree` (`stored.tree.j` and `stored.tree.r`), `pays` (regional `typicalPay` / `typicalPayNational` for only the jobs in the strongest `25` routes under the default filters and the chosen path's steps), `chosenPath` (hydrated with live regional pay for the caller's work area, or `null`), and `moreRoutes: 0, moreEndJobs: 0`.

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
- **THEN** `getConsumerPaths` returns `unlocked: false` with only the free `5` paths, `moreRoutes`, and `moreEndJobs` in `CareerPathsResponse`, omitting `tree`, `chosenPath`, and all locked routes from the payload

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
- **THEN** the response includes `unlocked: true`, `tree`, `pays` for only the jobs drawn first (at most about `31`, never the whole tree), and `chosenPath` hydrated with live regional pay (`null` when none is saved yet)
