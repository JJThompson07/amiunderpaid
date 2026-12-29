<!-- cspell:ignore ctrlKey d3-zoom dialog flexbox focusable minmax popstate trackpads vueflow -->

# Design: Define Your Path — Interactive Web (Phase 6c)

## Context

Phase **6b** (`define-your-path`) delivered `GET /api/account/paths` (`CareerPathsResponse` in `shared/utils/skills.ts`), `useCareerPaths` (`app/composables/useCareerPaths.ts`), `app/helpers/pathsView.ts`, `AccountPathsPathList`, `AccountPathsLockedPanel`, and `/account/paths`. Verified in `shared/utils/skills.ts` and `server/utils/consumer/paths.ts` that `CareerPathsResponse` already carries every field Phase **6c** needs (`jobTitle`, `jobGroupTitle`, `userPay`, `currency`, `country`, `workAreaName`, `moreRoutes`, `moreEndJobs`, and `paths[]` with `steps[].{soc, title, groupTitle, overlap, typicalPay, typicalPayNational, payChange, payChangePct}`, `label`, `weakestOverlap`, `endPay`, `gainOverUserPct`).

Measured on `.emulator-seed/uk_soc_skills.ndjson` (`413` docs) and `.emulator-seed/usa_soc_skills.ndjson` (`1,112` docs) on 29 Dec 2026:

- Longest UK title and group (`soc` `2452`): `72` chars (`"Chartered architectural technologists, planning officers and consultants"`).
- Longest US title and group (`soc` `53-1047`): `112` chars (`"First-Line Supervisors of Transportation and Material Moving Workers, Except Aircraft Cargo Handling Supervisors"`).

## Goals / Non-Goals

**Goals:**

- Render the free 5 paths as an interactive, deduplicated move-column web (`You now` + Move 1–3) on `/account/paths`, defaulting to Web view on every screen (`Web` / `List` remembered on device), `Across` on desktop, and `Down` (default) / `Across` on phones (remembered on device).
- Keep every box readable at `390px` phone width with `line-clamp-2` on both title and group, full text in the accessible `<button>` name and list rows, and zero horizontal/vertical box overflow.
- Support tapping any job to inspect its routes (`PathList` below with first row open, `openIndex` resetting on row change) and choosing a custom path move-by-move along free-5 lines (visit-only; saving in 6d).
- Work identically on iOS Safari, Android, and desktop for zoom/pan/pinch, page scroll, reduced motion, keyboard navigation, and full screen.

**Non-Goals:**

- Filters, 1-credit unlock, full tree, path detail, CV skill gaps, saved paths, path comparisons (Phases **6d**–**6e**).
- Backend or `CareerPathsResponse` changes.

## Decisions Layer by Layer

### 1. Vue Flow Evaluation & Fallback Plan

`@vue-flow/core` (`^1.48.2`, MIT) + `@vue-flow/controls` (MIT) are evaluated against every gate in `tasks.md` Task 1:

- **Bundle isolation:** `PathWeb.vue` is imported only by `app/pages/account/paths.vue` inside `<ClientOnly>`. Because `/account/**` is already `ssr: false` (`nuxt.config.ts`) and no other route references `PathWeb.vue`, Rollup chunks `@vue-flow/core` (~49.4 kB gzipped) + `@vue-flow/controls` (~3–5 kB gzipped) + their CSS strictly into `/account/paths` (zero impact on `/`, `/salary/**`, `/jobs/**`, or `/account`).
- **SSR safety:** Wrapped in `<ClientOnly>` with a `min-h-[420px]` loading shell and `'/account/**': { ssr: false }` already active.
- **No node dragging / no auto-layout:** `:nodes-draggable="false"`, `:nodes-connectable="false"`, `:elements-selectable="false"`, `:pan-on-drag="true"`; node `{ x, y }` coordinates come solely from pure `buildPathWebLayout` in `app/helpers/pathsView.ts`.
- **Page scroll vs Ctrl+scroll vs pinch:** `:zoom-on-scroll="false"`, `:zoom-on-pinch="true"`, `:pan-on-scroll="false"`, `:prevent-scrolling="isFullscreen"` (`false` inline so plain mouse wheel / two-finger scroll scrolls the page; `true` inside full screen so the background page stays locked), and `zoom-activation-key-code="Control"` (allowing Ctrl+scroll zoom on desktop and browser-synthesised `ctrlKey` trackpad pinch, plus native multi-touch pinch on iOS/Android with `touch-action: none` inside the Vue Flow viewport).
- **Ctrl+scroll and pinch zoom only the web:** with `preventScrolling` off, the wheel events Vue Flow takes as zoom (Ctrl held, or a trackpad pinch's synthesised `ctrlKey`) must still be `preventDefault`ed, or the browser zooms the whole page too. Task 1 checks this on desktop Chrome, Safari and Firefox; if Vue Flow doesn't, `PathWeb.vue` adds a non-passive `wheel` listener on its container that calls `preventDefault` only when `event.ctrlKey` is set.
- **Keyboard accessibility (single tab stop per box):** Set `:nodes-focusable="false"` and `:edges-focusable="false"` on `<VueFlow>` so Vue Flow's outer `.vue-flow__node` wrapper does not create a duplicate tab stop. Inside `#node-you-now` and `#node-job`, render a single native `<button type="button" :aria-label="...">` with visible `focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-2` focus rings. Nodes are ordered by column/move (`You now`, Move 1, Move 2, Move 3) so `Tab` follows visual order; on button `@focus`, if the node lies outside the current viewport bounds, call `setCenter` / `fitBounds` respecting `prefers-reduced-motion`. Ghost nodes render `aria-hidden="true"` without `<button>`.
- **Reduced motion:** Detect `window.matchMedia('(prefers-reduced-motion: reduce)').matches` (and `motion-reduce:transition-none` on CSS transitions). Pass `duration: 0` when reduced motion is preferred (otherwise `200` ms) to `fitView`, `zoomIn`, `zoomOut`, and focus panning; initial `@pane-ready` fit always uses `duration: 0` so the web opens already placed.
- **Opening zoom (Josh, 29 Dec 2026):** desktop opens fitted to the whole web. On a phone, fitting a move of up to 5 boxes side by side (about 1,000 px in Down mode) into 390 px would shrink text to about 40%, so the web opens at the fitted zoom **or 60%, whichever is larger**, centred on `"You now"` and the first move; the user drags or pinches to see the rest, and `Fit` still shows the whole web. The same rule applies on re-fit after a Down/Across switch.
- **Contingency if any check fails:** If `@vue-flow/core` fails keyboard focus, Ctrl+scroll with `preventScrolling: false`, or iOS/Android pinch during Task 1 verification, remove `@vue-flow/core` and `@vue-flow/controls` and implement the viewport inside `PathWeb.vue` with Pointer Events (single-pointer drag + two-pointer pinch-zoom + `ctrlKey` wheel zoom) over a CSS `transform: translate3d(x, y, 0) scale(z)` HTML layer and `<svg>` cubic Bezier `<path>` layer, consuming the exact same `buildPathWebLayout` coordinates.

### 2. Pure Layout, Highlight, & Path-Chooser Helpers (`app/helpers/pathsView.ts`)

All graph math and state transitions live in `app/helpers/pathsView.ts` using existing `CLOSE_OVERLAP` (`0.3`), `maxFreePathPay`, and `payShadeLevel` from `~~/shared/utils/skills` (`carryOverKey` is updated to reference `CLOSE_OVERLAP` too):

- **Fixed box geometry (guaranteeing `line-clamp-2` + pay never overflow):**
  - `'across'` mode: `"You now"` `176 × 112` px; job box `220 × 148` px; column pitch `290` px (`70` px curve gutter), row gap `20` px.
  - `'down'` mode (phone default): `"You now"` `184 × 104` px; job box `184 × 156` px (pay and gain on separate lines); row pitch `224` px (`68` px curve gutter), column gap `18` px.
- **Deduplication & ordering (`buildPathWebLayout(paths, userJobTitle, userPay, direction)`):**
  - Root `'you-now'` at move `0` (`position` centred across Move 1's span).
  - Each step `(pathIndex, stepIndex)` maps to node ID `${stepIndex + 1}:${step.soc}`. Reached multiple times at the same move, it is drawn **once**, collecting `pathIndices` and setting `isEnd: true` if any free path ends at `(stepIndex, step.soc)`. Nodes within each move column/row are ordered by first appearance in `paths` (strongest path first) to keep crossings minimal.
  - Edges deduplicate by `${fromId}->${toId}`, storing `kind: step.overlap >= CLOSE_OVERLAP ? 'solid' : 'dashed'`, `overlap`, and `pathIndices`.
- **Locked ghost boxes (`buildLockedWebPlaceholders(layout, moreRoutes, direction)`):**
  - When `moreRoutes > 0`, places `4` non-interactive ghost boxes (`1` at Move 1, `1` at Move 2, `2` at Move 3) positioned immediately after the real boxes in each move column/row (below in `'across'`, right in `'down'`), linked by faint dashed ghost edges from the previous column/row, carrying zero real data.
- **Tap-a-job inspection:**
  - `routesThroughNode(paths, nodeId)`: returns `{ matchingIndices, routes }` for any `move:soc` node (`[]` for `null` or `'you-now'`).
  - `highlightedGraphForNode(paths, nodeId)`: returns `{ nodeIds: Set<string>, edgeIds: Set<string> }` covering `'you-now'` and every step/edge of `matchingIndices`.
- **Choose-your-own-path state helpers (visit-only):**
  - `sharedPrefixForNode(paths, nodeId)`: returns the longest prefix of `move:soc` IDs up to `nodeId`'s move shared by **all** free routes passing through `nodeId` (so starting from `"Choose one of these"` after tapping a job pre-fills all shared moves; if routes through `nodeId` diverge at Move 1, returns `[]`).
  - `allowedNextNodeIds(paths, chosenNodeIds)`: returns the deduplicated `${k + 1}:${soc}` targets of all free paths matching the `k`-step `chosenNodeIds` prefix that have `steps.length > k`.
  - `canStopChosenPath(paths, chosenNodeIds)`: `true` iff `chosenNodeIds.length > 0` and at least one free path has exact length `chosenNodeIds.length` and matches every step.
  - `buildChosenPathView(paths, chosenNodeIds)`: returns `{ path: CareerPathView, canStop: boolean, hasNext: boolean } | null` so `"Your chosen path"` renders directly inside `AccountPathsPathList` as an open row, updating live on every tap.

### 3. Safe Browser Storage & Privacy Policy (`app/helpers/utility.ts`, `useLivingCosts.ts`, `useCareerPaths.ts`, `privacy-policy.vue`)

- Extract `readBrowserStorage(key)`, `writeBrowserStorage(key, value)`, and `readStoredOption(key, allowed, fallback)` into `app/helpers/utility.ts`.
- Refactor `app/composables/useLivingCosts.ts` to call `readBrowserStorage` / `writeBrowserStorage` instead of its private `load`/`save`.
- Extend `app/composables/useCareerPaths.ts` with:
  - `PATH_VIEW_STORAGE_KEY = 'paths_view_mode'` (`'web' | 'list'`, default `'web'`)
  - `PATH_DIRECTION_STORAGE_KEY = 'paths_web_direction'` (`'down' | 'across'`, default `'down'`)
  - `viewMode` (`Ref<'web' | 'list'>`) and `webDirection` (`Ref<'down' | 'across'>`), initialised safely via `readStoredOption` and persisted via `writeBrowserStorage` (surviving SSR and blocked `localStorage` without throwing).
- Update `i18n/locales/{en-GB,en-US}/privacy-policy.json` (`cookies.body.4-accounts`) and `app/pages/privacy-policy.vue` (`4-accounts` **replaces** `cookies.body.4` in the cookies paragraph loop while `consumerAccountsEnabled` is `true`, as `consumers.body.11` / `11-us` already swaps; it repeats paragraph 4's living costs, dismissed offer and sign-in items and adds Define Your Path, so nothing is listed twice; live copy is untouched while the switch is off) to list the remembered Define Your Path view and layout choices alongside living costs choices, dismissed offers, and sign-in sessions, explicitly stating they are not used for tracking (`CODE_STANDARDS.md` §9.8).

### 4. UI Components & Full-Screen Overlay (`PathWeb.vue`, `PathList.vue`, `LockedPanel.vue`, `ChosenPathPanel.vue`, `paths.vue`)

- **`PathList.vue` (extended):**
  - Watch `props.paths` (by route key string) and reset `openIndex.value = 0` so subset updates (tapping a different job in the web) always open the first matching row.
  - Add `showKey?: boolean` (`true` default) so embedded subset/chosen lists under the web can hide the duplicate shading legend.
  - Add a subtle `"Close move"` (`overlap >= CLOSE_OVERLAP`) / `"Bigger change"` indicator (`data-testid="path-step-fit"`) inside each expanded step card, matching the web's line key.
- **`LockedPanel.vue` (extended):**
  - Replace empty `h-24 bg-white` boxes with 3 blurred, `aria-hidden="true"` job-shaped placeholder rows containing fixed filler text (`"Hidden job title"`, `"Hidden job group"`, `"£••,•••"` / `"$••,•••"`), keeping zero real locked data in DOM or props.
- **`PathWeb.vue` (new):**
  - **Fixed height so the page can always scroll:** the web sits in a box of fixed height (`h-[65vh]`, `min-h-[420px]`, `max-h-[720px]`) with a visible border and page margin either side on phones, so a one-finger drag that starts outside the box scrolls the page past it; `touch-action: none` applies only inside the Vue Flow viewport. Full screen lifts the height limit.
  - Renders inside `<ClientOnly>` with Vue Flow (`@vue-flow/core` + `@vue-flow/controls`), custom `#node-you-now`, `#node-job`, and `#node-ghost` templates, solid/dashed Bezier edges (`stroke-dasharray: 6 4` for `dashed`), pay-shading + line-kind key, and controls (`+`, `-`, `Fit`, `Fullscreen`, and phone-only `Down`/`Across` switch with `aria-pressed`).
  - Highlights: inspect selection (`ring-2 ring-primary-700`, non-matching nodes/edges dimmed to `opacity-25`); choose-your-own-path (`'you-now'` + chosen steps get `ring-3 ring-teal-600`, allowed next steps get `ring-3 ring-amber-500`, rest dimmed to `opacity-30`).
  - Full-screen mode: fixed covering layer (`fixed inset-0 z-50`, `role="dialog"`, `aria-modal="true"`) instead of Fullscreen API (iOS Safari support), locking body scroll, trapping `Tab`/`Shift+Tab`, exiting on button click / `Escape` / `popstate` (pushed history entry for phone back gesture), returning focus to the full-screen button on close, and displaying a bottom action bar for active selection (`"{count} routes through {job}"` + `"See the routes"`) or active path choosing (`"Back a step"`, `"Start again"`, `"Done"`).
- **`ChosenPathPanel.vue` (new):**
  - Renders `"Your chosen path"` under the web during/after choosing: status pill, next-move hint (e.g. `"Pick an amber job above, or tap Done if your path ends here"`), `"Back a step"`, `"Start again"`, `"Done"` (enabled only when `canStopChosenPath` is true), `"Clear"`, `"For this visit only (saving comes soon)"` note, and `<AccountPathsPathList :paths="[chosenView.path]" :show-key="false" ... />`.
- **`app/pages/account/paths.vue` (extended):**
  - Adds the `Web` / `List` switch (`role="group"`, `aria-pressed`, Web first) above the content area.
  - When `viewMode === 'web'`: renders `<ClientOnly><AccountPathsPathWeb ... /></ClientOnly>`; below the web, renders either `<AccountPathsChosenPathPanel>` (when choosing/done), or the tapped-job routes block (`"{count} routes through {job}"` + `"Choose one of these"` + `<AccountPathsPathList :paths="selectedRoutes" :show-key="false" ... />`), or a `"Choose your own path"` prompt bar; and shows the locked count + `"Unlock all paths – coming soon"` banner if `moreRoutes > 0`.
  - When `viewMode === 'list'`: renders `AccountPathsPathList` (all 5 paths) + `AccountPathsLockedPanel` as in 6b.

## Risks / Trade-offs

- **`@vue-flow/core` touch/wheel interactions on mobile Safari & trackpads:** If `zoomOnScroll: false` + `zoomActivationKeyCode: 'Control'` + `preventScrolling: false` exhibits any quirk during Task 1 verification (e.g. blocking plain scroll or failing iOS pinch), Task 1 catches it before UI build and switches `PathWeb.vue`'s internal canvas to the thin Pointer Events + SVG fallback while keeping `pathsView.ts`, `PathList.vue`, `ChosenPathPanel.vue`, and `paths.vue` unchanged.
- **Line-clamp truncation hiding long suffixes in the web box:** Boxes show at most 2 lines of title and 2 lines of group (`line-clamp-2`) to prevent phone overflow; users read the full title/group via the `<button>` accessible name, by tapping the job to open its list rows below, or by switching to `List` view.
