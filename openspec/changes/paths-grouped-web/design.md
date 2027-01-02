<!-- cspell:ignore ashe esco oews vueflow WCAG -->

# Design: Define Your Path — Grouped Paths Web (`paths-grouped-web`)

## Context & Verified Measurements

1. **Source minor groups & coverage (verified 1 Jan 2027 against `~/amiunderpaid-data/` and `.emulator-seed/`):**
   - **UK (`ASHE Table 14.7a` sheet `'All'`):** `104` 3-digit minor groups (`'111` to `'926` in column B, names in column A). All `412` UK SOC 2020 unit groups map cleanly via `soc.slice(0, 3)` (`0` unmapped); all `104` exist in `docs/user-login-feature/paths-family-colours.json` (`0` missing).
   - **US (`OEWS national_M2025_dl.xlsx`, `O_GROUP === 'minor'`):** `94` minor groups (`11-1000` to `53-7000`); all `94` exist in `paths-family-colours.json` (`0` missing). Checking `XX-XX00` (`soc.slice(0, 5) + '00'`) matches `954` of `1,111` US job groups; falling back to `XX-X000` (`soc.slice(0, 4) + '000'`) matches `134` more (`11-3111 -> 11-3000`, `11-9111 -> 11-9000`, `13-1111 -> 13-1000`, `17-2112 -> 17-2000`, etc.) with **`0` collisions** across all `94` minor groups (`No two minor groups share an XX-X prefix`). The remaining `23` codes (`00-0000` and the `22` `XX-0000` major groups) are all `isUmbrella === true` and never appear in `tree.r` or `tree.j`.
2. **Initial pay set size (verified across all `1,440` trees in `.emulator-seed/`):**
   - Grouping each tree by `(pathLabelOf(route.sc), endJobFamily)` and taking the top `5` routes per area yields:
     - **UK (`388` trees):** median `14` areas (`24` distinct step SOCs), p90 `24` areas (`40` SOCs), max `31` areas (`65` SOCs out of `77` total tree SOCs on `3552`).
     - **US (`1,052` trees):** median `14` areas (`26` distinct step SOCs), p90 `24` areas (`44` SOCs), max `40` areas (`67` SOCs out of `96` total tree SOCs on `43-4171`).
     - **At `15` family areas:** `~24–30` distinct step SOCs.
   - **No separate hard cap needed:** Every drawn box in the initial web needs its typical pay (otherwise initial render triggers an immediate `/api/account/paths/pay` call anyway), and even the `67`-SOC worst case sits well below `getConsumerPathPays`'s `200`-SOC limit and `typicalPaysFor`'s `BASELINE_CACHE_MAX_ENTRIES = 10000` cache.
3. **Colour contrast (verified with `generateColorScale` in `shared/utils/color.ts`):**
   - `generateColorScale` sets HSL lightness `0.36` on `'700'`, which drops `green` (`#1a9e4b`) and `lime` (`#66a414`) below `4.5:1`. Using the map's own Tailwind `700` seed hex (`#15803d`, `#4d7c0f`, etc.) for title text on `generateColorScale(seed)['50']` (`L = 0.97`) passes WCAG AA **`4.81:1` to `7.18:1`** across all `10` palette colours (`green` `4.81:1`, `lime` `4.83:1`, `sky` `5.57:1`, `rose` `5.72:1`, `fuchsia` `5.80:1`, `red` `5.90:1`, `blue` `6.14:1`, `purple` `6.35:1`, `stone` `7.13:1`, `indigo` `7.18:1`).
   - Group parent header contrast: `primary-700` (`#146b71`) on `primary-50` (`#f1fcfc`) is `5.95:1`; `slate-700` (`#334155`) on `slate-100` (`#f1f5f9`) is `9.45:1`; `warning-800` (`#793f1a`) on `warning-50` (`#fcf8ea`) is `7.78:1`.

## Decisions Layer by Layer

### 1. Storage & Server Read Path (`CODE_STANDARDS.md` §7)

- **One small doc per country (`<country>-summary-esco-<version>-families`):**
  - Stored in `uk_soc_skills` (`uk-summary-esco-v1.2.1-families`) and `usa_soc_skills` (`usa-summary-esco-v1.2.1-families`) as `SocJobFamiliesDoc` (`{ country, escoVersion, families: Record<string, string>, importedAt }`, `~4.5 KB` each).
  - Why here rather than `TreeJobMeta`: avoids repeating family codes and names across `1,523` `uk_soc_skills` / `usa_soc_skills` docs (`~7 MB` duplication) and avoids inflating `getSocSkills` reads on CV score and Other roles, while `TreeJobMeta.g` stays the unit group's own name.
  - `getCountryJobFamilies(country, options?)` in `server/utils/skills.ts` caches the doc in the existing `2000`-entry 6-hour TTL cache (`0` warm Firestore reads), returns `{}` when `usAccountsOn()` is `false` for `'usa'`, and **does not cache `{}`** when the doc is missing (pre-re-import window) so the rollout takes effect immediately once imported.
- **`getConsumerPaths` & `CareerPathsResponse`:**
  - When `unlocked === true`, `getConsumerPaths` reads `getCountryJobFamilies(account.country)` in parallel with `paysFor`, `essentialSkillsFor`, and `cvMatchedSkillIdsOf`, slices `families` to the minor groups present in `tree.j` (`sliceJobFamilies`), and computes the initial `pays` set from `initialGroupedRouteSocs(unlocked, families, chosen, extraSocs)` (top `5` routes per `(rating, family)` area, falling back to `PATH_WEB_FALLBACK_ROUTES = 25` when `families` is `{}`).
  - Locked requests (`unlocked: false`) omit `families` and perform zero family reads.

### 2. Pure Grouping, Casing & Colour Helpers (`shared/utils/pathGroups.ts`)

- **Constants:** `PATH_AREA_FIRST_ROUTES = 5` (replaces `PATH_WEB_FIRST_ROUTES = 25` for grouped view), `PATH_WEB_FALLBACK_ROUTES = 25` (temporary fallback when `families` is empty), `PATH_GROUP_ORDER = ['strong', 'good', 'possible'] as const`, `PALETTE_HEX`, and `PATH_FAMILY_COLOURS` (verbatim from `docs/user-login-feature/paths-family-colours.json`).
- **`minorGroupCodeOf(soc, country, knownCodes?)`:** returns `soc.slice(0, 3)` for `'uk'`; for `'usa'`, checks `soc.slice(0, 5) + '00'` then `soc.slice(0, 4) + '000'` against `knownCodes` (defaulting to `Object.keys(PATH_FAMILY_COLOURS.us)`). Returns `null` only for major/root codes (`00-0000`, `XX-0000`) or unrecognised formats.
- **`familyColourSeedOf(familyCode, country)`:** returns the `700` seed hex from `PATH_FAMILY_COLOURS[country][familyCode]`, falling back to `PALETTE_HEX.stone` (`#57534e`) for any unknown future code (logged at import, never on request).
- **`formatFamilyName(raw)`:** converts title case to sentence case while preserving tokens with `>= 2` uppercase characters (`CAD`, `HR`, `R&D`), capitalising only the first character of the resulting string. Used in one place for both UK and US across web headers, list headings, `<nav>`, and tapped-job labels.
- **`groupTreeRoutes(routes, jobs, country, families, options?)`:**
  - Groups routes by `pathLabelOf(route.sc)` (`strong`, `good`, `possible`) and `minorGroupCodeOf(endSoc, country, families)`.
  - Preserves each area's routes in their existing ranked order (`tree.r` order), ordering family areas within each group by their first (best) route's rank, and omitting empty areas and groups.
  - Accepts optional `expandedAreas?: ReadonlySet<string>` and `pinnedRouteKey?: string | null`: each area takes `routes` (all) when expanded or `routes.slice(0, PATH_AREA_FIRST_ROUTES)` (top `5`), always ensuring a pinned `chosenPath` (even if hidden by filters or past rank `5`) is included in its rating+family area so it stays visible on the web.
  - Also computes `hiddenAreasCount` (how many areas exist in the unfiltered tree that active filters emptied) for the group `<nav>`.

### 3. Single Vue Flow Canvas, Areas, Fit Behaviour & Interactions (`app/helpers/pathsView.ts`, `PathWeb.vue`, `PathList.vue`, `index.vue`)

- **World-space area layout (`buildGroupedWebLayout` in `app/helpers/pathsView.ts`):**
  - Renders **inside the one `<VueFlow>` instance** in `PathWeb.vue`:
    - Each family area runs `buildPathWebLayout(area.shownPaths, userPay, direction)` from its own `"You now"` node (`areaKey:you-now`) through move nodes (`areaKey|move:soc`) and edges (`areaKey|from->to`), shifted to its world-space `(offsetX, offsetY)` inside a dashed `family-area` box (`zIndex: -1`) with top header space (`FIT · Family name`, route count, and per-area `"Show all N"` / `"Top 5"` button).
    - Family areas stack vertically inside each non-empty parent `group-area` box (`zIndex: -2`, light see-through tint, dashed border, group title at top) with generous `56px` spacing between family areas.
    - On **desktop (`across`)**, non-empty parent groups stack top to bottom (`Most suited`, then `Alternative paths`, then `Less likely but possible`) with `120px` gaps (`don't be afraid of space`), and the family areas inside each group sit in wrapping rows of up to `3`, as on the approved mock-up's board 2 (a row's height is its tallest area). On **phones (`down`)**, parent groups stack vertically with `96px` gaps.
  - **Finding an area's position & keeping `fitOnceMeasured` working (`PR #267`):**
    - `buildGroupedWebLayout` returns exact world-space `{ x, y, width, height }` `bounds` for every `group-area` and `family-area` node (matching the rendered Vue Flow node boxes without `parentNode` offset quirks).
    - `openFitted()` (called on `@pane-ready` and once on `@nodes-initialized` via `fitOnceMeasured`) calls `fitBounds(layout.groups[0].bounds, { padding: 0.06, duration: 0 })` in grouped mode (opening on `Most suited`, or the first non-empty group when there are no Strong routes), clamping phone opening zoom to `>= PHONE_MIN_ZOOM` (`0.6`) centred on the first family area's `"You now"` + Move 1 so mobile text stays readable.
    - Clicking a group button in `<nav>` calls `fitBounds(group.bounds, { padding: 0.06, duration })` (with the same phone `0.6` floor if needed; `Fit` button calls `fitView({ padding: 0.08, duration })` to show the entire canvas zoomed out).
    - Expanding/collapsing `"Show all N"` inside one family area calls `nextTick(); updateNodeInternals()` **without** calling `openFitted()`, so the viewport stays where the user is looking instead of jumping back to `Most suited`. Changing filters or `direction` refits via `openFitted()`.
- **Multi-area tapping, choosing & List view:**
  - **Tapping a job (`selectedSoc`):** highlights every box with `step.soc === selectedSoc` and every drawn route containing `selectedSoc` across **every** area where it appears, dimming non-matching boxes and edges across the canvas. `#paths-selected` lists all matching drawn routes (passing `areaLabels` keyed by `pathKeyOf(path)` into `PathList.vue`, which renders the fit + family area pill on each row). Tapping `"You now"` or empty space clears `selectedSoc`.
  - **Choosing your own path:** `chooser.chosen` stays a `move:soc` sequence (`['1:2421', '2:1131']`); every area whose drawn routes match that prefix lights up its `"You now"` and chosen boxes (teal ring) plus allowed next boxes (amber ring), and `"Done"` saves the SOCs via `POST /api/account/paths/chosen` identically to today.
  - **List view (`PathList.vue`):** accepts optional `groups` (mirroring the same group `<h3>` and family `<h4>` headings (the explorer card's own title is the page's `<h2>`), rating/colour styling, top `5` per area, and per-area `"Show all N"` toggles) and optional `areaLabels` (for `#paths-selected`), while keeping free-user, `ChosenPathPanel`, `KeepGoing`, and pre-re-import fallback modes working through the same component.
  - **Fallback & free users:** `unlocked: false` keeps today's single 5-path web unchanged; `unlocked: true` with empty `families` (`{}`) renders today's single web (`PATH_WEB_FALLBACK_ROUTES = 25` + top `"Show all"` bar + 20-at-a-time list) until the post-merge data import runs.

## Risks / Trade-offs

- **Per-area `"Show all N"` shifting lower family boxes:** Expanding a family area increases its height and pushes lower family areas inside that group down cleanly in deterministic layout coordinates. Keeping the viewport centred/unchanged on `"Show all N"` (and calling `updateNodeInternals`) keeps the toggled area's header and top rows right under the user's pointer/scroll position.
- **Large trees with `"Show all N"` expanded across multiple areas:** Already bounded (`<= 96` distinct jobs, `:min-zoom="0.05"`), and initial load only draws top `5` per area (`<= 5 × areas`, median `~14` areas).
