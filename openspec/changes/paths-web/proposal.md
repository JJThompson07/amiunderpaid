<!-- cspell:ignore dialog nuxtjs popstate vueflow -->

# Proposal: Define Your Path — Interactive Web (Phase 6c)

## Why

Phase **6b** (`define-your-path`) shipped `/account/paths` with `GET /api/account/paths` and the expandable ranked list (`AccountPathsPathList`). Phase **6c** (`paths-web`, `docs/user-login-feature/user-login-feature.md`, "6c decisions (Josh, 29 Dec 2026)") adds the interactive **career web** beside that list on desktop and phone for UK and US consumers, letting users see how the free 5 paths branch from `"You now"` across moves 1–3, tap any job to highlight and list its routes, or step through and build their own path for the current visit — all from the exact `CareerPathsResponse` payload `GET /api/account/paths` already returns, with zero new endpoints, zero new Firestore fields, zero Reed/Jooble calls, and zero locked job data reaching the browser.

## What Changes

- **Zero backend / data changes (`CareerPathsResponse` verified complete):**
  - Verified against `shared/utils/skills.ts` and `server/utils/consumer/paths.ts`: `CareerPathsResponse` (`status: 'ready'`) already provides `jobTitle`, `jobGroupTitle`, `userPay`, `currency`, `country`, `workAreaName`, `moreRoutes`, `moreEndJobs`, and `paths[]` (`label`, `weakestOverlap`, `endPay`, `gainOverUserPct`, and `steps[]` with `soc`, `title`, `groupTitle`, `overlap`, `typicalPay`, `typicalPayNational`, `payChange`, `payChangePct`). No new field, import, or endpoint is needed.
- **Pure web layout, selection, and choose-your-own-path helpers (`app/helpers/pathsView.ts`):**
  - Extend `app/helpers/pathsView.ts` (next to `carryOverKey`, `routeSummary`, `formatPayChange`, `formatGain`, `PATH_SHADES`, and reusing `CLOSE_OVERLAP`, `maxFreePathPay`, `payShadeLevel` from `~~/shared/utils/skills`) with pure, unit-tested helpers:
    - `buildPathWebLayout(paths, options)` producing column/row coordinates (`'across'` left-to-right for desktop and phone-Across; `'down'` top-to-bottom for phone-Down), deduplicating jobs reached at the same move (`id = '${move}:${soc}'`), computing pay shade (`payShadeLevel`), deduplicating edges (`'${fromId}->${toId}'`) with `'solid'` (`overlap >= CLOSE_OVERLAP`, `0.30`) vs `'dashed'` (`< 0.30`) kinds, and marking valid stopping nodes (`isEnd`).
    - `buildLockedWebPlaceholders(layout, moreRoutes, direction)` placing blurred non-interactive ghost boxes (`"Hidden job title"`, `"Hidden job group"`, `"£••,•••"` / `"$••,•••"`) and faint connecting lines in move columns `1`–`3` after the real boxes whenever `moreRoutes > 0` (zero real locked data).
    - `routesThroughNode(paths, nodeId)` and `highlightedGraphForNode(paths, nodeId)` returning the matching free routes, node IDs, and edge IDs (returning empty when `nodeId` is `null` or `'you-now'`).
    - `sharedPrefixForNode(paths, nodeId)`, `allowedNextNodeIds(paths, chosenNodeIds)`, `canStopChosenPath(paths, chosenNodeIds)`, and `buildChosenPathView(paths, chosenNodeIds)` supporting move-by-move path building (starting empty or pre-filled with the moves every route through a tapped job shares, stopping only where one of the free 5 ends).
- **Vue Flow (`@vue-flow/core` + `@vue-flow/controls`) evaluation & component architecture:**
  - Install `@vue-flow/core` (`^1.48.2`, MIT) and `@vue-flow/controls` (MIT), imported **only** inside `app/components/Account/Paths/PathWeb.vue` and rendered inside `<ClientOnly>` on `/account/paths` (already `ssr: false` in `nuxt.config.ts`), so Vite code-splits its JS (~49 kB gzipped) and CSS strictly into `/account/paths` with zero bytes added to `/`, `/salary/**`, `/jobs/**`, or `/account`.
  - Pre-flight check in `tasks.md` verifies bundle isolation, `nodesDraggable: false` (web moves as a whole), `zoomOnScroll: false` + `preventScrolling` (`false` normally so plain scroll scrolls the page; `true` in full screen) + `zoomActivationKeyCode="Control"` + `zoomOnPinch: true` (mobile pinch + trackpad pinch), keyboard navigation (single native `<button>` per node via `nodesFocusable: false`), `prefers-reduced-motion`, and iOS/Android touch pinch. If `@vue-flow/core` fails any check, fall back to a thin custom Pointer-Events + SVG Bezier + CSS transform viewport reusing the exact same `pathsView.ts` layout output.
- **Full screen via fixed covering layer (works on iOS Safari, Android, and desktop):**
  - Uses a fixed covering dialog (`fixed inset-0 z-50`, `role="dialog"`, `aria-modal="true"`) rather than the browser Fullscreen API (which iPhone Safari restricts to `<video>`).
  - Includes a bottom bar showing the tapped-job route count + `"See the routes"` (exits full screen to the list rows below the web) or the active chosen-path hint + `"Back a step"` / `"Start again"` / `"Done"` controls.
  - Exits via the toggle button, `Escape` on desktop, or phone back gesture (`history.pushState` + `popstate`), trapping focus inside while open and returning focus to the full-screen button on close.
- **Text fit & longest real title/group check:**
  - Job boxes apply `line-clamp-2` to both title and group, size boxes deterministically to fit two lines of each plus pay (and separate pay + gain lines on phones), and keep the full untruncated title, group, move number, and pay in the button's `aria-label` and the list rows. Tested at `390px` phone width against the longest real UK (`72` chars) and US (`112` chars) titles/groups.
- **Extended existing components & remembered choices:**
  - Extend `app/helpers/utility.ts` and refactor `app/composables/useLivingCosts.ts` to share `readBrowserStorage`, `writeBrowserStorage`, and `readStoredOption` (no duplicated `try/catch localStorage` helpers).
  - Extend `app/composables/useCareerPaths.ts` with remembered `viewMode` (`'web' | 'list'`, default `'web'`) and `webDirection` (`'down' | 'across'`, default `'down'` on phones; desktop always displays `'across'`).
  - Extend `app/components/Account/Paths/PathList.vue` to reset `openIndex` to `0` whenever `props.paths` changes (resolving the 6b review nitpick), accept an optional `showKey` prop (`true` default), and display the `"Close move"` / `"Bigger change"` fit indicator on opened steps (`overlap >= CLOSE_OVERLAP`).
  - Extend `app/components/Account/Paths/LockedPanel.vue` so its `3` blurred placeholder rows match real row shape with fixed filler text (`"Hidden job title"`, `"Hidden job group"`, `"£••,•••"` / `"$••,•••"`).
  - Extend `app/pages/account/paths.vue` with the `Web` / `List` switch (`aria-pressed`), `<ClientOnly>` `AccountPathsPathWeb`, tapped-job routes (`AccountPathsPathList` subset with first row open and `"Choose one of these"`), and `AccountPathsChosenPathPanel` (`"Your chosen path"`, visit-only).
  - Extend `app/pages/privacy-policy.vue` and `i18n/locales/{en-GB,en-US}/privacy-policy.json` (`cookies.body.4-accounts`, which **replaces** `cookies.body.4` while `consumerAccountsEnabled` is on, the same swap `consumers.body.11` / `11-us` uses) to disclose the remembered Define Your Path view and direction choices (no tracking, no consent needed per `CODE_STANDARDS.md` §9.8).
  - Add all new `account.paths.*` i18n copy to `i18n/locales/{en-GB,en-US}/account.json` (`[JOSH_WORDING: ...]`, `{'@'}`).

## Scope

Phase **6c** (`paths-web`) across: `package.json`, `app/helpers/utility.ts`, `app/helpers/tests/utility.spec.ts`, `app/composables/useLivingCosts.ts`, `app/composables/tests/useLivingCosts.spec.ts`, `app/composables/useCareerPaths.ts`, `app/composables/tests/useCareerPaths.spec.ts`, `app/helpers/pathsView.ts`, `app/helpers/tests/pathsView.spec.ts`, `app/components/Account/Paths/PathList.vue`, `app/components/Account/Paths/LockedPanel.vue`, `app/components/Account/Paths/PathWeb.vue`, `app/components/Account/Paths/ChosenPathPanel.vue`, `app/pages/account/paths.vue`, `app/pages/privacy-policy.vue`, `i18n/locales/en-GB/account.json`, `i18n/locales/en-US/account.json`, `i18n/locales/en-GB/privacy-policy.json`, `i18n/locales/en-US/privacy-policy.json`, and `e2e/define-your-path.spec.ts`.

## Non-goals

- Filters (pay-cut limit on the way, same pay or more, managing people, retraining) — Phase **6d**.
- The 1-credit unlock, full tree, path detail beyond 3 moves, CV skill gaps, or 5c report export — Phase **6d**.
- Saving a chosen path or comparing paths — Phases **6d**–**6e**.
- Weighting adjustments so care moves aren't crowded out for UK care workers — later change.
- Any backend, Firestore, `CareerPathsResponse`, or `server/api/account/paths.get.ts` change.

## Capabilities

### New Capabilities

- _(None — extends `dashboard` and `privacy-disclosures`.)_

### Modified Capabilities

- `dashboard`: Extends `/account/paths`, `PathList`, and `LockedPanel` with the Web/List switch (web first, remembered), `PathWeb` (deduplicated move columns, solid/dashed curve key, phone Down/Across switch, drag/pinch/Ctrl+scroll, tap-to-filter routes, full-screen covering layer with focus trap and bottom bar, move-by-move visit-only path chooser, `line-clamp-2` box sizing), and fixed-filler ghost boxes/rows.
- `privacy-disclosures`: Updates the browser-storage paragraph (`cookies.body.4-accounts`, shown when `consumerAccountsEnabled` is `true`) to list the remembered Web/List and Down/Across choices on Define Your Path.

## Impact

- **Dependencies (`package.json`):** `@vue-flow/core` (`^1.48.2`), `@vue-flow/controls`.
- **New files (and why each could not extend an existing file):**
  - `app/components/Account/Paths/PathWeb.vue`: Isolates `@vue-flow/core` and `@vue-flow/controls` behind `<ClientOnly>` on `/account/paths` so Vue Flow's JS/CSS bundle never enters SSR or non-paths pages, and keeps `PathList.vue` a pure HTML/CSS ranked list (also the screen-reader view).
  - `app/components/Account/Paths/ChosenPathPanel.vue`: Isolates the `"Your chosen path"` banner, step-by-step hint, Back/Start-again/Done/Clear controls, and visit-only notice above its open `PathList` row so `app/pages/account/paths.vue` stays concise as the page orchestrator.
- **Modified files:** `package.json`, `pnpm-lock.yaml`, `app/helpers/utility.ts`, `app/helpers/tests/utility.spec.ts`, `app/composables/useLivingCosts.ts`, `app/composables/tests/useLivingCosts.spec.ts`, `app/composables/useCareerPaths.ts`, `app/composables/tests/useCareerPaths.spec.ts`, `app/helpers/pathsView.ts`, `app/helpers/tests/pathsView.spec.ts`, `app/components/Account/Paths/PathList.vue`, `app/components/Account/Paths/LockedPanel.vue`, `app/pages/account/paths.vue`, `app/pages/privacy-policy.vue`, `i18n/locales/en-GB/account.json`, `i18n/locales/en-US/account.json`, `i18n/locales/en-GB/privacy-policy.json`, `i18n/locales/en-US/privacy-policy.json`, `e2e/define-your-path.spec.ts`.
- **Untouched:** `server/**`, `shared/utils/skills.ts` (`CareerPathsResponse` verified sufficient), `firestore.rules`, `nuxt.config.ts` (`'/account/**': { ssr: false }` already set), `vitest.config.ts`.
