## MODIFIED Requirements

### Requirement: Unlock panel before unlock on `/account/paths`

When `status === 'ready'` and `unlocked === false` on `/account/paths` with `moreRoutes > 0`, `AccountPathsLockedPanel` MUST replace `"Unlock all paths – coming soon"` with the live unlock panel (priced via `useConsumerCredits().costFor('define_your_path')`, defaulting to `1` credit) while still keeping zero locked route data in the DOM (and keeping ghost placeholder shapes in `PathWeb` and `3` blurred filler rows in `LockedPanel`).

- Displays the locked route/job count (`"{routes} more paths, to {jobs} different jobs"`), current credit balance, verified-email notice if unverified, and the unlock CTA (`POST /api/account/paths/unlock`) showing the current credit price.
- When `balance < cost`, renders `"Top up"` linking to `/account/credits?returnTo=/account/paths#buy`; returning from Stripe checkout displays the `?toppedUp={credits}` banner on `/account/paths`.
- Before unlock, choosing a path in the web remains limited to the free `5` for the current visit; once unlocked, choosing saves to the account.

#### Scenario: Blurred locked panel shows 1-credit unlock button, balance, or top-up link with no locked route data

- **WHEN** `unlocked === false` and `moreRoutes > 0` on `/account/paths`
- **THEN** `AccountPathsLockedPanel` renders `3` blurred job-shaped placeholder rows with fixed filler (`"Hidden job title"`, `"Hidden job group"`, `"£••,•••"` / `"$••,•••"`), the count (`"{routes} more paths, to {jobs} different jobs"`), current credit balance, the unlock button at the current `define_your_path` price (or `"Top up"` linking to `/account/credits?returnTo=/account/paths#buy` when `balance < cost`), and zero locked job names in the DOM

#### Scenario: Choosing a path step by step saves to the account once unlocked

- **WHEN** an unlocked user chooses a path via `"Choose your own path"`, `"Choose one of these"`, or `"Choose this path"` on a list row and confirms `"Done"`
- **THEN** `POST /api/account/paths/chosen` saves the chosen path to `path_unlocks/{socCode}.chosenPath`, replacing any earlier chosen path on that tree, and `"Your chosen path"` displays the saved status and `"Clear"` option without the visit-only notice

#### Scenario: Insufficient credits routes to top-up and returns with topped-up banner

- **WHEN** an un-unlocked user with `0` credits clicks `"Top up"` on `/account/paths`, buys credits on `/account/credits`, and completes Stripe return polling
- **THEN** `/account/credits` redirects to `/account/paths?toppedUp={credits}`, displays the positive top-up banner, and enables the unlock CTA

### Requirement: Unlocking, saving chosen career paths and pricing jobs in view (`POST /api/account/paths/unlock`, `POST /api/account/paths/chosen`, `GET /api/account/paths/pay`)

The server SHALL expose `POST /api/account/paths/unlock` (`requireConsumerAccountsEnabled`, `pathsUnlock` IP & user rate limits, `requireConsumer`, verified email `403`, `402` `'insufficient-credits'`) and `POST /api/account/paths/chosen` (`requireConsumerAccountsEnabled`, `pathsChosen` IP rate limit, `requireConsumer`, `403` `'paths-locked'` when unlocked check fails).

- **`POST /api/account/paths/unlock`:** Resolves `cost = await getToolCreditCost('define_your_path')` once before its transaction (defaulting to `1`), then runs inside one Firestore transaction checking `path_unlocks/{socCode}` first: already unlocked (`0` cost, no write), `free_from_tree` via a **paid** unlock's `treeSocs` (`0` cost; a free unlock never passes one on), or `cost`-credit deduction via reused `writeCreditSpend` (`toolId: 'define_your_path'`, `depth: null`). Concurrent tabs, double-clicks, or retries MUST NOT double-charge. After committing a new unlock (`paid` or `free_from_tree`), records the non-AI use via `recordToolUsageQuietly` (`usesAi: false`, no tokens, no AI cost, `creditsCharged: cost` or `0`, `country: account.country`).
- **`POST /api/account/paths/chosen`:** Validates `{ socs: string[] }` against `own.paths.tree.r` (or `{ clear: true }`) and saves/replaces/clears `path_unlocks/{socCode}.chosenPath` (creating the `free_from_tree` doc in the same transaction when the job is free from a paid tree and has none yet), preserving any chosen path saved under other `path_unlocks/{otherSoc}` docs.
- **`GET /api/account/paths/pay?socs=`:** Enforces `requireConsumerAccountsEnabled()`, the `pathsRead` IP rate limit, `requireConsumer`, and `Cache-Control: private, no-store`. Accepts `1`–`200` comma-separated job codes, refuses any that isn't a job on the caller's own tree (`own.paths.tree.j`, own keys only) with HTTP `400`, and a tree that isn't unlocked with HTTP `403` (`'paths-locked'`), and returns `{ pays }` (official typical pay where the caller works) for only the requested jobs. The page calls it for jobs that come into view (filters, **Show all**, **Show 20 more**), never for the whole tree at once, and it reads nothing from Reed or Jooble.

#### Scenario: Concurrent unlock requests or double-clicks charge at most 1 credit

- **WHEN** two concurrent `POST /api/account/paths/unlock` requests (or a retry after commit) arrive for the same un-unlocked `socCode`
- **THEN** only one request deducts the current `define_your_path` price (`1` by default) and creates `path_unlocks/{socCode}`, records one non-AI usage entry (`usesAi: false`, no tokens, `creditsCharged: cost`), and the second sees `path_unlocks/{socCode}` exists and returns success with `0` extra credits spent and no duplicate usage record

#### Scenario: Short credit balance returns 402 without modifying ledger or unlock state

- **WHEN** a verified consumer with `0` credits calls `POST /api/account/paths/unlock` for a job group outside previously unlocked trees
- **THEN** the server responds with HTTP `402` (`reason: 'insufficient-credits'`), creates no `credit_ledger` entry, leaves `path_unlocks/{socCode}` absent, and records no usage entry

#### Scenario: Saving or replacing a chosen path stores it only on the active tree

- **WHEN** an unlocked consumer posts valid `{ socs }` in `own.paths.tree.r` to `POST /api/account/paths/chosen`
- **THEN** `path_unlocks/{socCode}.chosenPath` stores that route and replaces any previous chosen path on that tree, while posting a route absent from `tree.r` fails with HTTP `400`

#### Scenario: Pricing jobs that come into view reads only those jobs

- **WHEN** an unlocked consumer's filters or **Show all** bring jobs without a price into view
- **THEN** the page calls `GET /api/account/paths/pay` with only those job codes and shows their typical pay
- **AND WHEN** the request names a job that isn't on their tree (or a name every object has, such as `constructor`), or their tree is locked
- **THEN** the server answers HTTP `400` or `403` (`'paths-locked'`) respectively, and prices nothing
