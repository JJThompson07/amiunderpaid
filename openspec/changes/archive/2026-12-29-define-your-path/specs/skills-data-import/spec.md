<!-- cspell:ignore esco isco oews onet servicers -->

## ADDED Requirements

### Requirement: Pure deterministic career-path rating, display titles, and pay shading (`shared/utils/skills.ts`)

`shared/utils/skills.ts` SHALL export `buildCareerPaths`, `rateCareerPath`, `pickGroupDisplayTitle`, `maxFreePathPay`, and `payShadeLevel`. Routes MUST be cycle-free (`1`–`3` moves), drop end-pay dips (`endPay < maxWayPay`), keep routes with large intermediate dips (`< 0.8 * startPay`) but cap their pay term so they rank lower, penalise unknown end pay (`-0.5`), score `0.6` skills + `0.4` fit-gated pay (`PATH_STRONG_SCORE = 0.65`, `PATH_GOOD_SCORE = 0.40`), break ties by the closer weakest move, then the bigger pay rise, then fewest moves, and cap the free `5` at `2` per end job and `2` per first move while other first moves can fill the places.

#### Scenario: Route rating favours stronger weakest-move skills over weak-fit high-pay chains and handles pay dips

- **WHEN** `buildCareerPaths` scores routes for UK `5434` Chefs, US `29-1141` Registered Nurses, and UK `2134` Programmers
- **THEN** `29-1141` drops `29-1151 -> 29-1071` (end dip) and keeps routes through `31-1131` Nursing Assistants (`-57%` intermediate dip) out of its free 5 while still counting them in `moreRoutes`
- **AND** `5434` ranks `1222` Restaurant managers ahead of weak `0.15`-overlap consultancy director chains, while `2134` excludes null-pay `5243` TV/video servicers from its free `5` (`3415` Musicians keeps its single null-pay route)

#### Scenario: Free 5 enforces at most 2 routes per end job and fewest-moves tie-breaking

- **WHEN** 4 valid routes share the same top score (`0.750`), weakest move and pay rise, and 3 of them end at the same target SOC
- **THEN** fewest moves wins ties (`1`-move before `2`-move before `3`-move), at most `2` of the free `5` end at that same SOC, and `moreRoutes` / `moreEndJobs` count all remaining valid routes and their distinct end jobs

#### Scenario: Free 5 enforces at most 2 routes per first move

- **WHEN** one close, well-paid first move leads to more than 2 routes with the top score (US `31-1120` Home Health and Personal Care Aides, through `21-1099`)
- **THEN** at most `2` of the free `5` start with that move, the next-best routes starting elsewhere fill the rest, and the routes left out are counted in `moreRoutes`
- **AND** when too few routes start elsewhere to fill `5`, the best held-back routes fill the empty places, so the cap never leaves a free place empty

#### Scenario: Equal scores are ordered by skills fit, then pay rise

- **WHEN** routes share a score (fit is full from a `0.35` weakest move and pay from `+50%`, so many reach `1.00`)
- **THEN** the route with the closer weakest move ranks first, then the one with the bigger pay rise (no published end pay ranks last), then fewer moves, and only then the job codes

#### Scenario: Display title picker prefers group-name likeness and pay shading spans user pay to free-5 max

- **WHEN** `pickGroupDisplayTitle` chooses a display title from `titleGroups` and `payShadeLevel` shades steps from `userPay` to `maxFreePathPay`
- **THEN** `pickGroupDisplayTitle` picks the non-generic title sharing the most words with `doc.title` (keeping `titleGroups[0].titles[0]` when none match, or `doc.title` when `titleGroups` is empty)
- **AND** `payShadeLevel` returns `0` for `pay === null` or `pay <= basePay`, rising from `1` to `4` at the highest-paid step among the free paths

### Requirement: Precomputed free-5 career paths and counts on `uk_soc_skills` and `usa_soc_skills`

`scripts/import-esco-skills.ts` SHALL compute `paths?: SocCareerPathsSummary` (`free` up to `5` paths with `{ soc, title, groupTitle, overlap }` steps, `score`, `label`, `weakestOverlap`, `nationalGainPct`; plus `moreRoutes` and `moreEndJobs`) inside `withScoringView` within `MAX_DOC_BYTES` (`900 KiB`), rebuilding whenever links or `salary_benchmarks` pay change. US umbrella groups remain excluded as steps. Dry runs MUST print path stats and sample free `5` paths.

#### Scenario: UK and US imports store precomputed paths within doc-size limits and exclude US umbrella steps

- **WHEN** `scripts/import-esco-skills.ts` runs for UK or `--usa`
- **THEN** every `uk_soc_skills` and `usa_soc_skills` doc stores `paths` under `MAX_DOC_BYTES` (`900 KiB`, max `~200 KB` UK / `~90 KB` US) with zero US umbrella codes (`isUmbrella: true`) in any step, while umbrella sources with outgoing `links` receive leaf-only paths
- **AND** `renderSummary` / `renderUsSummary` report median routes/end jobs, `Strong` / `Good` / `Possible` counts, largest doc size, and the free `5` for the UK and US sample jobs

#### Scenario: Cached skills read helper returns stored paths without live link traversal

- **WHEN** `getSocPaths(soc)` (or `getSocSkills(soc)`) reads a job group in `server/utils/skills.ts`
- **THEN** it reads at most `1` doc from the shared `2000`-entry 6-hour cache (`0` warm, `null` for US when `usAccountsEnabled` is `false`), returning `{ soc, country, title, nationalPay, hasLinks, paths }` without reading linked groups or walking links live
