<!-- cspell:ignore ashe dialog esco oews vueflow WCAG -->

# Tasks: Define Your Path — Grouped Paths Web (`paths-grouped-web`)

## 1. Shared Grouping, Minor-Group Mapping, Casing & Palette Map (`shared/utils/`)

- [ ] 1.1 Create `shared/utils/pathGroups.ts` (new file — justified because `shared/utils/skills.ts` is `1,825` lines and `shared/utils/pathCompare.ts` is `471` lines; keeping the `198`-entry `PATH_FAMILY_COLOURS` map, minor-group mapping, sentence-case formatter, and pure route grouping here with relative imports only lets `scripts/import-esco-skills.ts`, `server/`, and `app/` share one pure module under plain `tsx` without bloating `skills.ts`):
  - Copy the palette seeds (`PALETTE_HEX`) and every UK (`104`) and US (`94`) entry verbatim from `docs/user-login-feature/paths-family-colours.json` into `PATH_FAMILY_COLOURS` without re-picking or reordering.
  - Export `PATH_AREA_FIRST_ROUTES = 5`, `PATH_GROUP_ORDER = ['strong', 'good', 'possible'] as const`, `minorGroupCodeOf(soc, country, knownCodes?)` (UK `soc.slice(0, 3)`; US `XX-XX00` first, then `XX-X000`), `familyColourNameOf`, `familyColourSeedOf` (falling back to `PALETTE_HEX.stone` `#57534e` for unmapped future codes), `formatFamilyName(raw)` (single sentence-case formatter for both countries preserving uppercase acronyms `CAD`, `HR`, `R&D`), `sliceJobFamilies`, `groupTreeRoutes`, and `initialGroupedRouteSocs`.
- [ ] 1.2 Update `shared/utils/skills.ts`:
  - Add `SocJobFamiliesDoc` and `socSkillsFamiliesDocId(country, version = ESCO_VERSION)` (`<country>-summary-esco-<version>-families`).
  - Replace `PATH_WEB_FIRST_ROUTES` (`25`) with `PATH_WEB_FALLBACK_ROUTES = 25` (used only for the pre-re-import fallback when `families` is empty; audit and update every caller across `shared/`, `server/`, `app/`, and `e2e/`).
  - Add `families: Record<string, string>` onto `CareerPathsResponse`'s `unlocked: true` variant (leaving `TreeJobMeta.g` untouched as the unit group's own name).
- [ ] 1.3 Add `shared/utils/tests/pathGroups.spec.ts` and update `shared/utils/tests/skills.spec.ts` (`>= 80%` per-file coverage):
  - Test `groupTreeRoutes`: each rating (`strong`, `good`, `possible` via `pathLabelOf`) to its group, end-job family assignment, top `5` and expanded `Show all`, area ordering by best route within each group, empty areas/groups hidden, pinned `chosenPath` retained when hidden by filters or ranked past `5`, and filter-emptied areas count.
  - Test `minorGroupCodeOf`: UK 4-digit codes (`412` units), US `XX-XX00` (`15-1252 -> 15-1200`), US `XX-X000` (`11-3111 -> 11-3000`), and unmapped codes (`00-0000`, `11-0000`, invalid/future codes).
  - Test `PATH_FAMILY_COLOURS` completeness against all `104` UK and `94` US minor groups (asserting real entries, not fallback) and `'stone'` (`#57534e`) fallback for an unmapped future code; test `formatFamilyName` on acronyms (`CAD`, `HR`, `R&D`) and title-case UK/US names; test WCAG `4.5:1` contrast of every palette seed on `generateColorScale(seed)['50']`.

## 2. Minor-Group Family Import & Cached Server Read (`scripts/`, `server/`)

- [ ] 2.1 Extend `scripts/career-map/sources.ts` and `scripts/import-esco-skills.ts`:
  - Add `ukMinorGroupsFromAshe` (reading ASHE Table 14.7a sheet `'All'`, matching `/^'?\d{3}$/` in col B and name in col A) and `usMinorGroupsFromOews` (reading OEWS `national_M2025_dl.xlsx`, rows with `O_GROUP === 'minor'`, `OCC_CODE` and `OCC_TITLE`).
  - Build and return `families: DocOf<SocJobFamiliesDoc>` on `ScoringView` / `ImportPayload` (`uk-summary-esco-v1.2.1-families` and `usa-summary-esco-v1.2.1-families`), validate every non-umbrella SOC's minor group and every minor group's entry in `PATH_FAMILY_COLOURS` during payload build (logging any unmapped code or `'stone'` fallback at import only), and write `payload.families` via `writeDocs` (`batchDocs`, `4 MiB` JSON cap).
  - Keep `scripts/tests/import-esco-skills.spec.ts` (`>= 80%`, including `"runs under plain tsx"` relative-import check) updated to test UK & US family doc generation, missing-colour logging, and `families` inclusion in `writeDocs`.
- [ ] 2.2 Extend `server/utils/skills.ts` and `server/utils/tests/skills.spec.ts` (`>= 80%` per-file coverage):
  - Add `getCountryJobFamilies(country, options?)` reading `<country>-summary-esco-<version>-families` (`SKILLS_CACHE_MAX_ENTRIES = 2000`, `6`-hour TTL), returning `{}` uncached when `usAccountsOn()` is `false` for `'usa'` or when the doc is absent pre-re-import, and propagating Firestore errors uncached.
- [ ] 2.3 Update `server/utils/consumer/paths.ts` and `server/utils/consumer/tests/paths.spec.ts` (`>= 80%` per-file coverage):
  - In `getConsumerPaths`: when `unlocked === true`, read `getCountryJobFamilies(account.country)`, slice `families` to the minor groups present in `tree.j` (`sliceJobFamilies`), include `families` on `CareerPathsResponse` (omitted when `unlocked: false`), and compute initial `pays` using `initialGroupedRouteSocs(unlocked, families, chosen, extraSocs)` (top `5` per area; falling back to `PATH_WEB_FALLBACK_ROUTES = 25` when `families` is `{}`).
  - Test locked omission of `families`, unlocked hydration with `families` and per-area top-`5` initial `pays`, and empty-`families` fallback pricing `25` routes.

## 3. Grouped Layout, Colours, Web, List & Page Orchestration (`app/`, `i18n/`)

- [ ] 3.1 Extend `app/helpers/pathsView.ts` and `app/helpers/tests/pathsView.spec.ts` (`>= 80%` per-file coverage):
  - Add `buildGroupedWebLayout` computing deterministic world-space `{ x, y, width, height }` bounds for parent `group-area` nodes (`Most suited`, `Alternative paths`, `Less likely but possible`), child `family-area` nodes (fit + sentence-case family title, route count, expand state), and full `"You now"`-to-end-job subgraphs inside each area (side-by-side groups on desktop `'across'`, stacked vertically on phone `'down'`, with generous spacing between areas).
  - Add `familyAreaPalette(group, familyCode, country)` returning primary teal classes for `strong` and `generateColorScale(seed)` (`shared/utils/color.ts`: `seed` `700` title text, `scale['50']` tint, `scale['300']` dashed border) for `good` / `possible` (no static scales in `main.css`).
  - Add multi-area tap helpers (`routesContainingSoc` / `highlightedGroupedGraphForSoc` returning all matching routes, node IDs, edge IDs across every area, plus area labels keyed by `pathKeyOf`) and multi-area chooser helpers (`groupedChosenGraph`, `groupedAllowedNextNodeIds`).
- [ ] 3.2 Extend `app/components/Account/Paths/PathWeb.vue`:
  - Render grouped mode inside the existing `<VueFlow>` canvas when `groupedAreas` is provided (keeping free-user and pre-re-import single-web mode unchanged when not): parent `#node-group-area` (`zIndex: -2`), child `#node-family-area` (`zIndex: -1`) with `"FIT · Family name"` header + `"Show all N"` / `"Top 5"` button (`min-h-11` / `>= 44px` touch target), and each area's `"You now"` + move boxes + edges.
  - Preserve `fitOnceMeasured` (`PR #267`) and open fitted to `firstGroup.bounds` via `fitBounds` (clamped to `>= PHONE_MIN_ZOOM` on phones). Clicking a `<nav>` group button calls `fitBounds(group.bounds)`; toggling `"Show all N"` inside one family area calls `nextTick(); updateNodeInternals()` **without** refitting back to `Most suited`.
  - Highlight tapped-job occurrences and routes across every area where the job appears; keep `choosing`, full-screen covering dialog, keyboard focus/panning, and `prefers-reduced-motion` working cleanly.
- [ ] 3.3 Extend `app/components/Account/Paths/PathList.vue` and add `app/components/Account/Paths/tests/PathList.spec.ts`:
  - Add optional `groups` prop (rendering accessible `<h2>` group headings and `<h3>` family headings styled with the group/family palette, top `5` rows per area, per-area `"Show all N"` / `"Top 5"` buttons, and single shading key at top) and optional `areaLabels` prop (rendering the `"FIT · Family"` badge on rows in `#paths-selected`).
  - Keep free-user, `ChosenPathPanel.vue`, `KeepGoing.vue`, and pre-re-import `moreCount` modes unchanged through the single `PathList.vue` component.
- [ ] 3.4 Extend `app/pages/account/paths/index.vue`:
  - Add an accessible `<nav :aria-label="$t('account.paths.web.groups-nav-label')">` above the explorer showing each non-empty group with its route count (jumping the web via `PathWeb.jumpToGroup` or scrolling to the group heading in List view), plus the hidden-by-filters family-areas note when filters hide areas.
  - Track per-area expanded keys (`expandedAreas = ref<Set<string>>(new Set())`), fetch missing regional pay via `useCareerPaths().loadPays` when any area's `"Show all N"` or filters bring unpriced jobs into view, keep pre-re-import single-web fallback (`families` empty) active until data exists, and pass `selectedAreaLabels` to `#paths-selected`.
- [ ] 3.5 Update `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json` in lockstep (`[JOSH_WORDING: ...]`, `{'@'}`, pluralisation pipes) for:
  - The three group names (`Most suited`, `Alternative paths`, `Less likely but possible`), the three fit prefixes (`MOST SUITED`, `ALTERNATIVE`, `LESS LIKELY BUT POSSIBLE`), `"Show all {count}"` / `"Back to top {count}"`, the group `<nav>` label and hidden-by-filters note, and the tapped-job column's area label.

## 4. E2E & Local Verification (Pre-Merge, `CODE_STANDARDS.md` §8 & §10)

- [ ] 4.1 Update `e2e/support/consumerCv.ts`, `e2e/paths-unlock.spec.ts`, `e2e/define-your-path.spec.ts`, and `e2e/account-navigation.spec.ts` (mocked endpoints only, zero writes on load, `signInTo`, `waitFor` first on `ssr: false` pages, `test.slow()` with comment if waiting out multi-polls, desktop `1280×900` & phone `390×844` in `chromium` & `firefox`):
  - Update `PATHS_TREE_JOBS` / `pathsUnlocked` with realistic UK and US `families` across `strong`, `good`, and `possible` ratings (including a job appearing in two areas and at least one area with `> 5` routes).
  - Verify: web opens fitted on `Most suited` (and first non-empty group when no `strong` routes exist); group `<nav>` jumps to `Alternative paths` / `Less likely`; per-area `"Show all N"` expands one area and fetches missing regional pay; tapping a job highlights it across two areas and `#paths-selected` shows area labels; `PathFilters.vue` hides an emptied area and updates the `<nav>` hidden count; **List** view renders matching `<h2>`/`<h3>` headings, top `5`, and per-area `"Show all N"`; phone stacks areas vertically; free user still sees one 5-path web; pre-re-import `families: {}` falls back cleanly to single top-25 web.
- [ ] 4.2 Run local emulator import verification (`pnpm import:esco:emulator --execute` and `pnpm import:esco:usa:emulator --execute`) confirming `uk-summary-esco-v1.2.1-families` (`104`) and `usa-summary-esco-v1.2.1-families` (`94`) write cleanly with `0` unmapped non-major codes and `0` stone fallbacks, and run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage >= 80%` per file, `pnpm test:e2e`, `pnpm test:rules`).
- [ ] 4.3 Run `agy-pr-review -p -b main`, fix every real finding as its own commit, re-run `pnpm test:verify`, and confirm `[APPROVE AND MERGE]`. (Do NOT archive yet: Section 5 production rollout runs post-merge per `AGENTS.md` Phase 3 step 5.)

## 5. Post-Merge Production Rollout & Follow-Up Archive (`CODE_STANDARDS.md` §10)

- [ ] 5.1 **Wait for Josh to merge the `paths-grouped-web` PR to `main`** (code ships safely with pre-re-import single-web fallback until data lands).
- [ ] 5.2 **Pre-flight read-only dry run against production:** Run `pnpm import:esco:production` and `pnpm import:esco:usa:production` (without `--execute`) and confirm `uk-summary-esco-v1.2.1-families` (`104`), `usa-summary-esco-v1.2.1-families` (`94`), `0` missing colours, and `batchDocs` sizes (`<= 4 MiB` JSON).
- [ ] 5.3 **Josh's go-ahead:** Present the Section 5.2 dry-run output to Josh and obtain explicit approval before writing production.
- [ ] 5.4 **Production import:** Run `pnpm import:esco:production --execute` and `pnpm import:esco:usa:production --execute`.
- [ ] 5.5 **Refresh emulator seed:** Run `pnpm seed:pull` to update `.emulator-seed/` with the new family docs and verify `pnpm seed:emulator`.
- [ ] 5.6 **Follow-up archive PR:** Archive `paths-grouped-web` (`pnpm dlx @fission-ai/openspec archive paths-grouped-web --yes`), sync `openspec/specs/` (word-diff against `main` per `AGENTS.md` Phase 4 step 3), run `pnpm test:verify` and `agy-pr-review -p -b main`, and open the archive PR (`AGENTS.md` Phase 3 step 5).
