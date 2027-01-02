<!-- cspell:ignore ashe ashetable esco oesm oews PROV -->

# Proposal: Define Your Path — Grouped Paths Web (`paths-grouped-web`)

## Why

Once unlocked on `/account/paths`, Define Your Path currently draws every passing route (typically 170–260, up to 300+) inside one flat Vue Flow web capped at the strongest `25` routes (`PATH_WEB_FIRST_ROUTES`). Josh reviewed the unlocked web after `account-navigation` (`PR #266`) and `fitOnceMeasured` (`PR #267`) and decided (`docs/user-login-feature/user-login-feature.md`, **"Grouped paths web decisions (Josh, 1 Jan 2027)"**) to split the unlocked web and list into spaced, colour-coded areas by **suitability rating** and **end-job family**, each opening with its top `5` routes and its own **"Show all N"** toggle.

Free users keep today's single web of their `5` strongest paths unchanged.

## What Changes

1. **Pure grouping, minor-group mapping, sentence casing, and fixed family colour map (`shared/utils/pathGroups.ts`):**
   - Create `shared/utils/pathGroups.ts` (relative imports only, plain `tsx` safe per `CODE_STANDARDS.md` §8) containing:
     - **Fixed palette & family colour map (`PATH_FAMILY_COLOURS`, `PALETTE_HEX`):** copied verbatim from `docs/user-login-feature/paths-family-colours.json` (`10` Tailwind 700 seed hexes across `104` UK SOC 2020 minor groups and `94` US SOC 2018 minor groups; never re-picked or reordered), with `'stone'` (`#57534e`) fallback for any unmapped future code.
     - **Code-to-minor-group resolver (`minorGroupCodeOf(soc, country, knownCodes)`):** UK unit codes (`^\d{4}$`) map by their first `3` digits (`soc.slice(0, 3)`); verified against ASHE Table 14.7a sheet `"All"` (`104/104` minor groups, `412/412` UK units mapped, `0` unmapped). US codes map by `XX-XX00` (`soc.slice(0, 5) + '00'`) first against the `94` OEWS `minor` rows and fall back to `XX-X000` (`soc.slice(0, 4) + '000'`); verified against `national_M2025_dl.xlsx` and `.emulator-seed/usa_job_groups.ndjson` (`1,088/1,088` non-major US codes mapped with `0` `XX-X` collisions across all `94` minor groups — `134` groups such as `11-3111 -> 11-3000` resolve via `XX-X000`, and only `00-0000` plus the `22` `XX-0000` major umbrellas have no minor group, none of which can ever appear as a step in `tree.r`).
     - **Sentence-case display formatter (`formatFamilyName(raw)`):** single shared formatter for both countries converting source title case (e.g. `"Functional Managers and Directors"`) to sentence case (`"Functional managers and directors"`) while preserving uppercase acronyms (`CAD`, `HR`, `R&D`).
     - **Grouping helper (`groupTreeRoutes`, `PATH_AREA_FIRST_ROUTES = 5`):** assigns each passing route (`StoredTreeRoute` / `CareerPathView`) to **exactly one** area using its existing rating (`pathLabelOf(route.sc)`: `'strong'` → Most suited, `'good'` → Alternative paths, `'possible'` → Less likely but possible) and the minor group of its **end job** (`route.s.at(-1)!`). Within each non-empty group, family areas are ordered by their best route (lowest index in ranked `tree.r`); empty areas and groups are omitted.
     - **Initial pay set helper (`initialGroupedRouteSocs`):** replaces `PATH_WEB_FIRST_ROUTES` (`25`) with the distinct step SOCs across each family area's first `5` routes (plus `chosenPath` and `extraKeptPaths`), falling back to `PATH_WEB_FALLBACK_ROUTES` (`25`) when `families` is empty pre-re-import.

2. **Minor-group family names imported offline and served from cache (`scripts/`, `server/utils/skills.ts`, `server/utils/consumer/paths.ts`, `shared/utils/skills.ts`):**
   - **Import (`scripts/career-map/sources.ts`, `scripts/import-esco-skills.ts`):** Read the `104` UK minor group names from ASHE Table 14.7a (`~/amiunderpaid-data/ons/ashe/ashetable142026provisional/PROV - Occupation  SOC20 (4) Table 14.7a   Annual pay - Gross 2026.xlsx`, sheet `'All'`) and the `94` US minor group names from OEWS (`~/amiunderpaid-data/bls/oews/oesm25nat/national_M2025_dl.xlsx`, `O_GROUP === 'minor'`). Store them once per country in `<country>-summary-esco-<version>-families` (`uk-summary-esco-v1.2.1-families` and `usa-summary-esco-v1.2.1-families`, `SocJobFamiliesDoc` in `uk_soc_skills` / `usa_soc_skills`, `~4.5 KB` each) instead of repeating family names across `1,523` job docs (`TreeJobMeta.g` stays the unit group's own name). Validate every non-umbrella code's minor group and every minor group's presence in `PATH_FAMILY_COLOURS` at import, logging any missing code with `'stone'` fallback at import time only.
   - **Server read model (`server/utils/skills.ts`, `server/utils/consumer/paths.ts`):** Add `getCountryJobFamilies(country, options?)` (cached 6h in `SKILLS_CACHE_MAX_ENTRIES = 2000`; `0` warm reads; returns `{}` uncached if missing pre-re-import or if US switch is off). Extend unlocked `CareerPathsResponse` in `shared/utils/skills.ts` and `getConsumerPaths` with `families: Record<string, string>` (sliced to the tree's minor groups; omitted when `unlocked: false`) and update `getConsumerPaths`'s initial `pays` calculation to price the top `5` routes per area (`initialGroupedRouteSocs`, `24–26` SOCs median, `65–67` max across all `1,440` real trees; no separate cap needed).

3. **One grouped Vue Flow canvas, spaced coloured areas, group nav, multi-area tapping, and List view (`app/`):**
   - **Grouped layout & bounds (`app/helpers/pathsView.ts`):** Compute deterministic world-space coordinates for parent group areas (`Most suited`, `Alternative paths`, `Less likely but possible`), child family areas (with fit + sentence-case family heading, route count, and per-area `"Show all N"` toggle), and full `"You now"`-to-end-job subgraphs inside each area. Layout follows the approved mock-up: groups stacked top to bottom in order (`Most suited`, then `Alternative paths`, then `Less likely but possible`), family areas laid out in wrapping rows inside each group on desktop (`across`, up to `3` per row, as on the approved mock-up's board 2), and one column of areas on phones (`down`), with generous spacing between areas.
   - **Colours (`PathWeb.vue`, `PathList.vue`, `shared/utils/color.ts`):** `Most suited` parent and all its family areas use primary teal; `Alternative paths` parent uses slate; `Less likely but possible` parent uses amber (`warning`). Family areas inside `Alternative` and `Less likely` use `generateColorScale(seed)` (`shared/utils/color.ts`) with the map's `700` hex as title text (`>= 4.81:1` across all 10 colours), `scale['50']` as tint, and `scale['300']` dashed border — zero static scales added to `main.css`.
   - **Navigation, opening fit & `fitOnceMeasured` (`PathWeb.vue`, `app/pages/account/paths/index.vue`):** Add an accessible `<nav>` group jump list above the web showing each non-empty group with its route count plus how many family areas filters hide. Open fitted to the first non-empty group (`fitBounds(firstGroup.bounds)` via `fitOnceMeasured`; minimum `60%` zoom on phones), while per-area `"Show all N"` toggles update nodes in place without jumping back to `Most suited`.
   - **Multi-area tap, filters, choosing, List, and pre-re-import fallback:** Tapping a job highlights all routes through that job in every area where it appears and lists them all in `#paths-selected` with each route's area label; `PathFilters.vue` hides emptied areas/groups; `ChosenPathPanel.vue` and `PathComparePanel.vue` work unchanged; `PathList.vue` mirrors the same group/family headings (`<h2>` / `<h3>`) with top `5` and `"Show all N"` per area; free users keep the single 5-path web; unlocked trees with empty `families` (before the post-merge import) fall back cleanly to today's single web (`PATH_WEB_FALLBACK_ROUTES = 25`).

## Scope

- `shared/utils/pathGroups.ts` (new) + `shared/utils/tests/pathGroups.spec.ts` (new)
- `shared/utils/skills.ts` + `shared/utils/tests/skills.spec.ts`
- `scripts/career-map/sources.ts` (new OEWS source file), `scripts/import-esco-skills.ts`, `scripts/tests/import-esco-skills.spec.ts`
- `server/utils/skills.ts` + `server/utils/tests/skills.spec.ts`
- `server/utils/consumer/paths.ts` + `server/utils/consumer/tests/paths.spec.ts`
- `app/helpers/pathsView.ts` + `app/helpers/tests/pathsView.spec.ts`
- `app/pages/account/paths/index.vue`
- `app/components/Account/Paths/{PathWeb,PathList}.vue` + `app/components/Account/Paths/tests/PathList.spec.ts` (new)
- `i18n/locales/{en-GB,en-US}/account.json`
- `e2e/support/consumerCv.ts`, `e2e/paths-unlock.spec.ts`, `e2e/define-your-path.spec.ts`, `e2e/account-navigation.spec.ts`, `e2e/paths-compare.spec.ts`, `e2e/paths-dive.spec.ts`, `e2e/paths-gaps-and-report.spec.ts`
- Post-merge rollout tasks: `--production` dry run, Josh's go-ahead, `--production --execute` (UK & US), `pnpm seed:pull` / `pnpm seed:emulator`, and follow-up archive PR (`AGENTS.md` Phase 3 step 5).

## Non-goals

- The wording pass for `[JOSH_WORDING]` markers (follows straight after this change).
- Any change to route ratings, scores, route building, filters logic, or hard requirements.
- Phase **6f**'s affiliate course slots or marketing pages.
- Enabling `usAccountsEnabled` in production (`false` in production; built for UK and US).
- Modifying `TreeJobMeta.g` or adding static colour scales to `app/assets/css/main.css`.

## Capabilities

### Modified Capabilities

- `dashboard`: Updates `GET /api/account/paths` (`families` + per-area top-5 initial `pays`), replaces the unlocked single top-25 web and flat 20-item list with the grouped web and grouped list by rating and end-job family (while keeping free users unchanged and falling back to the single web when `families` is empty pre-re-import).
- `skills-data-import`: Adds `<country>-summary-esco-<version>-families` import from ASHE Table 14.7a and OEWS national data, `getCountryJobFamilies` cached server read, UK/US minor-group code mapping, and import-time colour-map validation.

## Impact

- **New files (and why existing files could not take them):**
  - `shared/utils/pathGroups.ts` (+ `shared/utils/tests/pathGroups.spec.ts`): `shared/utils/skills.ts` (`1,825` lines) and `shared/utils/pathCompare.ts` (`471` lines) are already large; isolating the `198`-entry `PATH_FAMILY_COLOURS` map, minor-group code mapping, sentence-case formatter, and pure route grouping in `pathGroups.ts` (relative imports only) allows `scripts/import-esco-skills.ts`, `server/utils/consumer/paths.ts`, and `app/` to share one pure module without inflating `skills.ts`.
  - `app/components/Account/Paths/tests/PathList.spec.ts`: `app/components/Account/Paths/tests/` currently tests `DiveButton.vue` and `DivePlanView.vue`; adding `PathList.spec.ts` unit-tests the new grouped headings, per-area `"Show all N"` expansion, and `#paths-selected` area badges per `CODE_STANDARDS.md` §8.
- **Data change & rollout:** Writes two new ~4.5 KB summary docs (`uk-summary-esco-v1.2.1-families`, `usa-summary-esco-v1.2.1-families`) via `scripts/import-esco-skills.ts` (`batchDocs` at 4 MiB JSON). Existing `1,523` job docs do not need schema edits, and until the post-merge import runs, `getCountryJobFamilies` returns `{}` and `/account/paths` falls back cleanly to today's single web. Because the production import runs post-merge, this change is archived in a follow-up PR (`AGENTS.md` Phase 3 step 5).
