<!-- cspell:ignore dialog esco onet popstate -->

## MODIFIED Requirements

### Requirement: Free `/account/paths` page, reusable `PathList` component, locked preview, and no-links state

`/account/paths` (`consumer-enabled`, `consumer`, `noindex, nofollow`) SHALL provide a **Web / List** view switch (`aria-pressed`, defaulting to **Web** on every screen and remembering the last choice in `localStorage`, with **List** remaining the screen-reader view) for both UK and US accounts (`usAccountsEnabled`), using only `GET /api/account/paths` (`CareerPathsResponse`) with zero new endpoints or locked data reaching the browser.

- **Interactive web (`AccountPathsPathWeb` inside `<ClientOnly>`):**
  - Renders deduplicated job boxes (`'${move}:${soc}'`) arranged in columns by move (`"You now"`, then moves `1`–`3`) using pure deterministic layout coordinates in `app/helpers/pathsView.ts`: **Across** (left to right) always on desktop; **Down** (default) or **Across** on phones via an in-web switch (`aria-pressed`, remembered in `localStorage`).
  - Boxes are native `<button type="button">` elements whose accessible names include the move, full title, full group, and typical pay/gain, with visible `focus-visible` focus rings and keyboard navigation. Visually, title and group each use `line-clamp-2` inside boxes sized for two lines of each plus pay (with pay and gain on separate lines in phone Down mode) so zero text overflows at `390px` phone width even for the longest UK and US titles and groups. Boxes are shaded via `payShadeLevel` / `maxFreePathPay` / `PATH_SHADES`.
  - Lines are soft Bezier curves entering and leaving level with the direction: **solid** for close moves (`overlap >= CLOSE_OVERLAP`, `0.30`) and **dashed** for bigger changes, with a key matching `PathList`'s step wording.
  - Drag and pinch-zoom work on phones; mouse drag, zoom in/out/fit buttons, trackpad pinch, and `Ctrl`+scroll work on desktop while plain wheel scrolling still scrolls the page; Ctrl+scroll and pinch zoom only the web, never the page; single boxes cannot be dragged (`nodesDraggable: false`); the web sits in a fixed-height box (about two-thirds of the screen) so the page always scrolls past it; it opens fitted on desktop and, on phones, at the fitted zoom or 60%, whichever is larger, centred on `"You now"` (`Fit` shows the whole web); respects `prefers-reduced-motion`.
  - **Tap a job:** highlights every free route through that box, fades the rest, and renders those matching routes in `AccountPathsPathList` below the web with row `0` open (`openIndex` resetting whenever the displayed rows change). Tapping `"You now"` or empty space clears the selection.
  - **Choose your own path:** initiated from `"Choose your own path"` or `"Choose one of these"` (pre-filling moves shared by all routes through the selected job). Chosen jobs carry a teal ring, allowed next jobs along free-5 lines carry an amber ring, non-matching boxes fade, and a path may stop only at an end node of one of the free 5. Supports tapping the last chosen job or `"Back a step"`, tapping `"You now"` or `"Start again"`, and `"Done"`, rendering `"Your chosen path"` below the web as an open list row with a next-move hint (`AccountPathsChosenPathPanel`) for the current visit only.
  - **Full screen:** opened from a button beside the zoom controls on desktop and phone using a fixed covering dialog (`role="dialog"`, `aria-modal="true"`, compatible with iOS Safari), trapping focus inside, showing a bottom bar for an active selection (`"See the routes"`) or path choosing (`"Back a step"`, `"Start again"`, `"Done"`), and exiting via the button, `Escape`, or phone back gesture (`popstate`) with focus returned to the toggle button.
  - **Locked rest:** renders blurred, greyed ghost boxes in columns `1`–`3` after the real boxes with faint connecting lines and fixed non-real filler (`"Hidden job title"`, `"Hidden job group"`, `"£••,•••"` / `"$••,•••"`); the page shows, once, under the web, the count (`"{routes} more paths, to {jobs} different jobs"`) and `"Unlock all paths – coming soon"`.
- **Ranked list (`AccountPathsPathList`) & `AccountPathsLockedPanel`:**
  - `PathList` resets `openIndex` to `0` whenever `props.paths` changes, supports optional `showKey`, labels expanded steps as close moves vs bigger changes (`overlap >= 0.30`), and keeps CSS-grid expand, pay shading, and shortened `> 3`-move summaries.
  - `LockedPanel` renders `3` blurred job-shaped placeholder rows using the same fixed filler (`"Hidden job title"`, `"Hidden job group"`, `"£••,•••"` / `"$••,•••"`), the locked counts, and `"Unlock all paths – coming soon"` with no button and zero locked job data in the DOM.
- **`no_links` state:** unchanged — displays the honest note and `/account/profile` skills link with neither web, list, nor locked preview.

#### Scenario: Expandable ranked list opens one row at a time with CSS grid, pay shading, and arrows

- **WHEN** a signed-in user opens `/account/paths` with `status: 'ready'` and switches to **List**
- **THEN** row `0` starts expanded (`aria-expanded="true"`), rows `1`–`4` start collapsed (`aria-expanded="false"`), clicking row `1` opens row `1` and collapses row `0`, expanded steps flow from `"You now"` (`account.jobTitle` + user pay) through each move with title, small group name, regional pay, step-on-step change, close-move/bigger-change fit label, and pay shading up to the highest-paid free step, and routes longer than `3` moves shorten their collapsed line to `first → +N more → end`

#### Scenario: Blurred locked panel shows counts with no unlock button and no locked route data

- **WHEN** `moreRoutes > 0` on `/account/paths`
- **THEN** `AccountPathsLockedPanel` renders `3` blurred job-shaped placeholder rows with fixed filler (`"Hidden job title"`, `"Hidden job group"`, `"£••,•••"` / `"$••,•••"`), the count (`"{routes} more paths, to {jobs} different jobs"`), and `"Unlock all paths – coming soon"` with no button and no locked job names in the DOM

#### Scenario: No-links state shows honest note and CV skills link with no tree

- **WHEN** `/account/paths` receives `status: 'no_links'`
- **THEN** it displays the honest note that the job's skills are too specialised to map yet and skills are added over time, plus a link to `/account/profile` to keep CV skills up to date (without promising paths today or mentioning CV skill learning), and renders neither `PathWeb`, `PathList`, nor `LockedPanel`

#### Scenario: Web opens first, toggles to List, and remembers both view and phone direction across reload

- **WHEN** a signed-in UK or US user opens `/account/paths` with `status: 'ready'`
- **THEN** the **Web** view renders active (`aria-pressed="true"`) with `"You now"` and deduplicated boxes across moves `1`–`3`, solid/dashed curves with key, and locked ghost filler when `moreRoutes > 0`
- **AND WHEN** the user switches to **List** (or toggles **Down / Across** on a `390px` phone) and reloads `/account/paths`
- **THEN** the remembered choice is restored directly from `localStorage` without blocking or throwing when storage is unavailable

#### Scenario: Tapping a job highlights its routes, resets row 0 open below, and clears on You now or empty space

- **WHEN** a user taps a job box in the web
- **THEN** all free routes through that job are highlighted, unrelated nodes/edges fade, and those routes render in `PathList` below the web with row `0` expanded (`aria-expanded="true"`)
- **AND WHEN** the user taps a different job box (after opening another row)
- **THEN** `PathList` updates to the new subset and resets row `0` expanded
- **AND WHEN** the user taps `"You now"` or empty space on the canvas
- **THEN** the highlight and filtered rows clear

#### Scenario: Choosing a path step by step follows free-5 lines for this visit only

- **WHEN** a user clicks `"Choose your own path"` (or `"Choose one of these"` on a tapped job)
- **THEN** chosen jobs display a teal ring, allowed next jobs display an amber ring, `"Done"` stays disabled until the chosen sequence matches a free-5 end node, `"Back a step"` / tapping the last chosen job steps back, `"Start again"` / tapping `"You now"` resets, and clicking `"Done"` shows `"Your chosen path"` as an open visit-only list row

#### Scenario: Full screen covers the viewport, traps focus, shows a bottom bar, and exits cleanly

- **WHEN** a user opens full screen from the control button while inspecting a job or choosing a path
- **THEN** the fixed covering dialog traps keyboard focus inside, displays the bottom action bar (`"See the routes"` or `"Back a step"` / `"Start again"` / `"Done"`), and closes on the button, `Escape`, or browser `popstate` while returning focus to the full-screen button

#### Scenario: On a phone the web opens readable and never traps page scrolling

- **WHEN** a user opens `/account/paths` at `390×844` in Web view
- **THEN** the web opens at a zoom of at least 60% with `"You now"` in view, and a swipe that starts outside the web's box scrolls the page past it
- **AND WHEN** a desktop user Ctrl+scrolls or pinches over the web
- **THEN** only the web zooms, not the page

#### Scenario: Longest real UK and US titles and groups fit boxes at 390px phone width without overflow

- **WHEN** `/account/paths` renders at `390px` width in Down or Across mode with the longest real UK (`72` chars) and US (`112` chars) titles and groups
- **THEN** title and group each clamp at two lines (`line-clamp-2`), every box stays within its width and height without clipping pay or overflowing the page horizontally, and each box button's accessible name retains the full title, group, move, and pay
