<!-- cspell:ignore ctrlKey dialog esco googletagmanager nuxtjs popstate vueflow -->

# Tasks: Define Your Path — Interactive Web (Phase 6c)

## 1. Pre-Flight: Verify `CareerPathsResponse` & `@vue-flow/core` Fit

- [ ] 1.1 Confirm `CareerPathsResponse` in `shared/utils/skills.ts` and `server/utils/consumer/paths.ts` remains untouched (already carries `jobTitle`, `jobGroupTitle`, `userPay`, `currency`, `country`, `workAreaName`, `moreRoutes`, `moreEndJobs`, and `paths[].steps[].{soc, title, groupTitle, overlap, typicalPay, typicalPayNational, payChange, payChangePct}`).
- [ ] 1.2 Install `@vue-flow/core` (`^1.48.2`) and `@vue-flow/controls` with `pnpm add @vue-flow/core @vue-flow/controls`, create a minimal spike in `PathWeb.vue` wrapped in `<ClientOnly>` on `/account/paths`, run `pnpm build`, and verify:
  - Bundle size added to `.output/public/_nuxt/` chunks belongs strictly to the `/account/paths` route chunk (zero bytes added to `/`, `/salary/**`, `/jobs/**`, or `/account`).
  - SSR build and Vitest `happy-dom` pass cleanly with `'/account/**': { ssr: false }` (`nuxt.config.ts`) + `<ClientOnly>`.
  - `:nodes-draggable="false"` locks individual boxes while `:pan-on-drag="true"` pans the whole web; `:zoom-on-scroll="false"` + `:prevent-scrolling="false"` lets plain mouse wheel scroll the page while `zoom-activation-key-code="Control"` + `:zoom-on-pinch="true"` support Ctrl+scroll, trackpad pinch, and mobile touch pinch (iOS Safari / Android Chrome).
  - Ctrl+scroll and trackpad pinch over the web zoom **only the web**, never the browser page as well (with `:prevent-scrolling="false"`, check Vue Flow still calls `preventDefault` on the wheel events it handles as zoom), and plain scroll over the web still scrolls the page. On a phone (`390×844`), a one-finger drag that starts outside the web's box scrolls the page past it.
  - `:nodes-focusable="false"` + `:edges-focusable="false"` avoid double tab stops when each box renders a native `<button type="button">`, and `fitView` / `zoomIn` / `zoomOut` accept `duration: 0` when `prefers-reduced-motion: reduce` matches.
  - `fitView({ minZoom })` / `setViewport` can open the web at a minimum starting zoom centred on `"You now"` (see 5.3).
  - **Fallback gate:** If any of the checks above fail, remove `@vue-flow/core` and `@vue-flow/controls` before continuing and implement `PathWeb.vue` with a thin Pointer Events + CSS `translate3d`/`scale` + `<svg>` cubic Bezier viewport driven by the exact same `pathsView.ts` layout.

## 2. Generalise Safe Browser Storage & Extend `useCareerPaths` (`app/`)

- [ ] 2.1 Generalise `load` / `save` from `app/composables/useLivingCosts.ts` into `app/helpers/utility.ts` as `readBrowserStorage(key)`, `writeBrowserStorage(key, value)`, and `readStoredOption(key, allowed, fallback)` (safe when `window` is missing or `localStorage` throws), and add unit tests in `app/helpers/tests/utility.spec.ts` (`>= 80%` per-file coverage).
- [ ] 2.2 Refactor `app/composables/useLivingCosts.ts` to call `readBrowserStorage` and `writeBrowserStorage` from `~/helpers/utility` instead of its private `load`/`save` functions, and verify `app/composables/tests/useLivingCosts.spec.ts` passes (`>= 80%` per-file coverage).
- [ ] 2.3 Extend `app/composables/useCareerPaths.ts` (no parallel composable) with remembered `viewMode` (`'web' | 'list'`, default `'web'`, key `paths_view_mode`) and `webDirection` (`'down' | 'across'`, default `'down'`, key `paths_web_direction`) backed by `readStoredOption` and `writeBrowserStorage`, and extend `app/composables/tests/useCareerPaths.spec.ts` to cover defaults, persistence, invalid stored values, and blocked `localStorage` (`>= 80%` per-file coverage).

## 3. Pure Web Layout, Ghosts, Selection & Path-Chooser Helpers (`app/helpers/pathsView.ts`)

- [ ] 3.1 Extend `app/helpers/pathsView.ts` (reusing `CLOSE_OVERLAP`, `maxFreePathPay`, `payShadeLevel` from `~~/shared/utils/skills` and updating `carryOverKey` to reference `CLOSE_OVERLAP` directly) with:
  - `isCloseMove(overlap)` (`overlap >= CLOSE_OVERLAP`).
  - `buildPathWebLayout(paths, userJobTitle, userPay, direction)` turning the free 5 into column/row coordinates (`'across'` left-to-right, `'down'` top-to-bottom), deduplicating jobs at the same move (`'${move}:${soc}'`), setting pay shade (`0`–`4`), marking `isEnd`, and deduplicating edges (`'${fromId}->${toId}'`) with `'solid'` / `'dashed'` kind.
  - `buildLockedWebPlaceholders(layout, moreRoutes, direction)` creating blurred ghost boxes (`4` placeholders across move columns `1`–`3` after the real nodes) and faint connecting ghost edges when `moreRoutes > 0`, with zero real locked data.
  - `routesThroughNode(paths, nodeId)` and `highlightedGraphForNode(paths, nodeId)` (clearing on `null` or `'you-now'`).
  - `sharedPrefixForNode(paths, nodeId)`, `allowedNextNodeIds(paths, chosenNodeIds)`, `canStopChosenPath(paths, chosenNodeIds)`, and `buildChosenPathView(paths, chosenNodeIds)` enforcing move-by-move free-5 traversal and valid stopping points.
- [ ] 3.2 Extend `app/helpers/tests/pathsView.spec.ts` to test every new helper thoroughly: deduplication across paths at the same move, `'across'` vs `'down'` column coordinates, `'solid'` vs `'dashed'` edge kinds at the `0.30` boundary, ghost placeholders when `moreRoutes > 0` vs `0`, `routesThroughNode` + `'you-now'` clearing, `sharedPrefixForNode` (single route, shared prefix, diverging Move 1), `allowedNextNodeIds`, `canStopChosenPath` (intermediate vs end nodes), and `buildChosenPathView` (`>= 80%` per-file coverage across all 4 metrics).

## 4. Internationalisation & Privacy Disclosures (`i18n/`, `app/pages/privacy-policy.vue`)

- [ ] 4.1 Add all new `account.paths.*` i18n strings (Web/List switch, Down/Across switch, zoom/fit/full-screen controls, line key + step fit labels `"Close move"` / `"Bigger change"`, selection header + `"Choose one of these"` + `"See the routes"`, path-chooser buttons/hints/visit-only note, full accessible node `aria-label` template, and fixed locked filler `"Hidden job title"`, `"Hidden job group"`, `"£••,•••"` / `"$••,•••"`) to **both** `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json`, marking unapproved copy `[JOSH_WORDING: ...]` and writing any `@` as `{'@'}` (`CODE_STANDARDS.md` §6).
- [ ] 4.2 Add `cookies.body.4-accounts` (`[JOSH_WORDING: ...]`) to **both** `i18n/locales/en-GB/privacy-policy.json` and `i18n/locales/en-US/privacy-policy.json` listing the remembered view and layout choices on Define Your Path (explicitly not used for tracking), repeating paragraph 4's items (living costs choices, dismissed offer, sign-in session) plus the Define Your Path choices, and wire `app/pages/privacy-policy.vue`'s cookies loop to render `4-accounts` **instead of** `4` when `consumerAccountsEnabled` is `true` (the `consumers.body.11` / `11-us` swap pattern), keeping the live policy untouched when off and never showing both. Verify with `pnpm lint:i18n`.

## 5. UI Components & `/account/paths` Page (`app/`)

- [ ] 5.1 Extend `app/components/Account/Paths/PathList.vue`:
  - Watch `props.paths` and reset `openIndex` to `0` whenever the displayed rows change (6b review nitpick).
  - Add optional `showKey` prop (default `true`) so embedded subset/chosen lists under the web avoid duplicating the shading key.
  - Display a subtle `"Close move"` / `"Bigger change"` fit indicator (`isCloseMove(step.overlap)`) on each expanded step box (`data-testid="path-step-fit"`).
- [ ] 5.2 Extend `app/components/Account/Paths/LockedPanel.vue`:
  - Replace empty placeholder boxes in the `3` blurred rows (`aria-hidden="true"`) with real-row-shaped filler containing only fixed i18n filler (`"Hidden job title"`, `"Hidden job group"`, `"£••,•••"` / `"$••,•••"`), varying currency symbol via a `currency` prop (`'GBP' | 'USD'`, default `'GBP'`).
- [ ] 5.3 Create `app/components/Account/Paths/PathWeb.vue` (new file — justified because it isolates `@vue-flow/core` and `@vue-flow/controls` behind `<ClientOnly>` on `/account/paths` so Vue Flow is never bundled into SSR or other routes, while keeping `PathList.vue` a pure HTML/CSS list):
  - Sits in a fixed-height box (`h-[65vh]`, `min-h-[420px]`, `max-h-[720px]`, page margin either side on phones) so a drag that starts outside the web scrolls the page; `touch-action: none` only inside the Vue Flow viewport.
  - Opens with `duration: 0`: fitted to the whole web on desktop; on phones at the fitted zoom or `0.6`, whichever is larger, centred on `"You now"` and move 1 (same on re-fit after Down/Across). `Fit` always shows the whole web.
  - Renders the pay-shading + solid/dashed line key, `aria-live="polite"` status announcements, and `<VueFlow>` with custom `#node-you-now`, `#node-job`, and `#node-ghost` slots and solid/dashed Bezier edges.
  - Each real node renders a native `<button type="button">` with `aria-label` containing move, full untruncated title, full untruncated group, and pay/gain; visual `<p>` elements for title and group each use `line-clamp-2` inside fixed-height boxes (pay and gain on separate lines in `'down'` mode) so nothing overflows on a `390px` phone.
  - Controls inside `@vue-flow/controls` (`ControlButton`): Zoom in, Zoom out, Fit, Fullscreen (`aria-pressed`), and phone-only Down/Across (`md:hidden`, `aria-pressed`), all with visible focus rings and reduced-motion-aware `duration`.
  - Tap-a-job highlights all matching routes and dims others; tapping `"You now"` or the pane clears it; tapping `"Choose one of these"` or `"Choose your own path"` enters move-by-move choosing (chosen teal ring, allowed next amber ring, rest dimmed; tap last chosen to step back, `"You now"` to start again; stop only where one of the free 5 ends).
  - Full-screen mode uses a fixed covering layer (`fixed inset-0 z-50`, `role="dialog"`, `aria-modal="true"`) rather than the Fullscreen API (iOS Safari compatibility), traps focus inside, leaves via toggle button / `Escape` / `popstate` (phone back gesture), returns focus to the full-screen button, and shows a bottom bar for active selection (`"{count} routes through {job}"` + `"See the routes"`) or active path choosing (`"Back a step"`, `"Start again"`, `"Done"`).
  - Ghost boxes (`moreRoutes > 0`) render blurred filler + faint lines (zero real locked data). The locked count and `"Unlock all paths – coming soon"` are **not** in `PathWeb.vue`: `paths.vue` shows them once, under the web (5.5).
- [ ] 5.4 Create `app/components/Account/Paths/ChosenPathPanel.vue` (new file — justified to keep the visit-only path-chooser header, hint, Back/Start-again/Done/Clear actions, and embedded open `<AccountPathsPathList>` row cleanly separated from `app/pages/account/paths.vue`'s page-level state routing):
  - Shows `"Your chosen path"`, step-by-step next-move hint, `"Back a step"`, `"Start again"`, `"Done"` (disabled until `canStopChosenPath`), `"Clear"`, `"For this visit only (saving comes soon)"` note, and `<AccountPathsPathList :paths="[chosenView.path]" :show-key="false" ... />`.
- [ ] 5.5 Extend `app/pages/account/paths.vue`:
  - Add the `Web` / `List` switch (`role="group"`, `aria-pressed`, Web first) wired to `useCareerPaths().viewMode`, keeping `List` as the semantic/screen-reader view.
  - Render `<ClientOnly><AccountPathsPathWeb ... /></ClientOnly>` when `viewMode === 'web'` (default), with `<AccountPathsChosenPathPanel>` or the tapped-job routes (`AccountPathsPathList` subset with first open + `"Choose one of these"`) or `"Choose your own path"` bar underneath, then the locked count + `"Unlock all paths – coming soon"` once (when `moreRoutes > 0`; not inside `PathWeb`), and `AccountPathsPathList` + `AccountPathsLockedPanel` when `viewMode === 'list'`.
  - Confirm US users behind `usAccountsEnabled` get `$` formatting, `$••,•••` filler, and BLS attribution identically to UK users (`£`).

## 6. Mocked E2E Tests & Full Verification (`e2e/`, `pnpm test:verify`, `agy-pr-review`)

- [ ] 6.1 Extend `e2e/define-your-path.spec.ts` (against mocked endpoints, declining the cookie banner and blocking `google-analytics.com` / `googletagmanager.com` via `blockAnalytics(page)` per `CODE_STANDARDS.md` §10) to cover all 6c requirements:
  - Web opens first by default; Web/List switch toggles views (`aria-pressed`) and persists across `page.reload()`.
  - Tap a job in the web highlights routes, fades others, displays matching rows below with row `0` open; tapping a different job resets row `0` open; tapping `"You now"` or empty pane clears it.
  - Choose your own path move by move (both from `"Choose your own path"` and from `"Choose one of these"`): teal chosen rings, amber allowed-next rings, cannot finish until a valid free-5 end node, `"Back a step"`, `"Start again"`, `"Done"`, and visit-only note.
  - Full screen in and out via button, `Escape` (desktop), and browser back (`page.goBack()`, phone back gesture), keeping focus trapped inside and returning focus to the full-screen button; bottom bar `"See the routes"` exits full screen and shows the routes.
  - Phone width (`390×844`): the web opens at zoom `>= 0.6` with `"You now"` in view; a swipe that starts below the web scrolls the page past it (`window.scrollY` increases); Ctrl+wheel over the web on desktop changes the web's zoom but not the page's.
  - Phone width (`390×844`): Down is default, Down/Across switch toggles layout and persists across `page.reload()`; test longest real UK (`72` chars) and US (`112` chars) titles and groups (`line-clamp-2`, `scrollWidth <= clientWidth` & `scrollHeight <= clientHeight` on every box, zero horizontal page overflow).
  - Locked count (`moreRoutes` / `moreEndJobs`), blurred ghost boxes/rows with fixed `"Hidden job title"`, `"Hidden job group"`, `"£••,•••"` / `"$••,•••"` filler, and zero locked titles in the DOM.
  - Privacy policy page (`/privacy-policy`) lists the Define Your Path browser storage choice when `consumerAccountsEnabled` is `true`, and hides it when `false`.
- [ ] 6.2 Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage` with `>= 80%` per-file coverage across all 4 metrics, `pnpm test:e2e`, `pnpm test:rules`) and resolve every failure.
- [ ] 6.3 Run `agy-pr-review -p -b main`, verify every finding against the code, fix real issues as separate commits, re-run `pnpm test:verify`, confirm `[APPROVE AND MERGE]`, and archive `paths-web` in the PR (`AGENTS.md` Phase 3–4).
