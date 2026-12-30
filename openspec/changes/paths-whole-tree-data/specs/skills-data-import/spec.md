<!-- cspell:ignore esco govuk isco oews onet -->

## ADDED Requirements

### Requirement: Precomputed whole-tree route data and filter metadata on `uk_soc_skills` and `usa_soc_skills`

`buildCareerPaths` (`shared/utils/skills.ts`) and `scripts/import-esco-skills.ts` SHALL store `tree?: StoredCareerPathTree` inside `SocSkillsDoc.paths` (`SocCareerPathsSummary`) for every job with valid routes (`1`–`3` moves, cycle-free, ranked identically to `free`). `tree.jobs` MUST record per-SOC filter facts once per distinct step SOC (`title`, `groupTitle`, `nationalPay`, `isManagement`, `needsQualification`), and `tree.routes` MUST record `{ socs, overlaps, score }` under `MAX_DOC_BYTES` (`900 KiB`) and `<= 8 MiB` batches (`batchDocs`).

#### Scenario: Whole tree stores every valid route and deduplicates per-job filter facts

- **WHEN** `buildCareerPaths` runs for a UK or US job with valid routes of `1`–`3` moves
- **THEN** `paths.tree.routes` contains every valid route in ranked order (`score` desc, `weakestOverlap` desc, `nationalGainPct` desc, fewest moves asc)
- **AND** `paths.tree.jobs` contains exactly one entry per distinct step SOC appearing in `tree.routes`, carrying `title`, `groupTitle`, `nationalPay`, `isManagement` (`major === 1` UK / `11-xxxx` US), and `needsQualification`

#### Scenario: Essential skills stay off tree documents and are read on demand in 6d-2

- **WHEN** `scripts/import-esco-skills.ts` writes `uk_soc_skills` and `usa_soc_skills`
- **THEN** `paths.tree` omits essential-skill lists from every job's tree payload (avoiding `~70 MB` of cross-job duplication), while `getSocSkillsBatch` (`server/utils/skills.ts`) remains the cached read path for unlocked skill-gap requests

### Requirement: Closest close same-or-more-pay single move reserved in the free `5`

`buildCareerPaths` (`shared/utils/skills.ts`) SHALL reserve one place in `paths.free` for the single `1`-move route to the job's closest job (`overlap >= CLOSE_OVERLAP`, `0.30`) whose `nationalPay` is greater than or equal to the starting job's positive `nationalPay` (breaking 2-decimal `overlap` ties by route `score` descending), when one exists, before filling remaining places under `PATH_MAX_PER_END_JOB` (`2`) and `PATH_MAX_PER_FIRST_STEP` (`2`).

#### Scenario: UK care workers receive Senior care workers as a single move in their free `5`

- **WHEN** `buildCareerPaths` runs for UK `6135` (`nationalPay: 28738`) with `6134` (`overlap: 0.4334`, `30211`) and `6136` (`overlap: 0.4321`, `31341`) alongside higher-scoring `6117 -> 6116` childcare routes
- **THEN** `6135 -> 6136` (`overlap` `0.43`, higher score than `6134`) is included in `paths.free`
- **AND** `paths.free` still obeys `PATH_MAX_PER_END_JOB <= 2`, `PATH_MAX_PER_FIRST_STEP <= 2`, and `length <= 5`

#### Scenario: Jobs with no close same-or-more-pay move or missing start pay are unchanged

- **WHEN** a starting job has `nationalPay: null`, or all `1`-move links with `overlap >= CLOSE_OVERLAP` pay less than `startPay`
- **THEN** `buildCareerPaths` selects `paths.free` by route score and diversity caps alone

### Requirement: US BLS and UK Regulated Professions qualification mapping and `uk_regulated_professions` dataset

`scripts/import-esco-skills.ts` (`scripts/career-map/qualifications.ts`, `scripts/career-map/sources.ts`) SHALL map US BLS Employment Projections `Table 1.2` education levels (`Doctoral or professional degree`, `Master's degree`, umbrella aggregation via `widerPrefixes` at `>= 50%`) and UK Regulated Professions Register snapshots (`281` entries stored in `uk_regulated_professions` with deterministic IDs `uk-${slug}-${dataYear}`, matched with professional-body overrides to UK SOC 2020), updating `SEED_COLLECTIONS` in `scripts/emulator-seed.ts`.

#### Scenario: US umbrella groups aggregate member qualification flags cleanly

- **WHEN** `resolveUsQualifications` evaluates a US umbrella group whose detailed members have `>= 50%` `Doctoral or professional degree` / `Master's degree` (e.g. `23-1000`) versus `< 50%` (e.g. `15-1250`)
- **THEN** `23-1000` receives `needsQualification: true` and `15-1250` receives `needsQualification: false`
- **AND** unmapped `11-1031` Legislators defaults to `needsQualification: false`

#### Scenario: UK dry run prints qualification matches and every changed free `5` without writing

- **WHEN** `scripts/import-esco-skills.ts` runs without `--execute`
- **THEN** it prints tree size stats, filter-table sanity counts, every UK SOC with `needsQualification: true` and its matched RPR/body reasons (`2421`, `2411`, `2412`, `2211`–`2259`, `2451`–`2454` included; `6135` and `2133` excluded), sample unmatched RPR entries, and every job whose `paths.free` changed under the closest-move rule, performing zero Firestore writes
