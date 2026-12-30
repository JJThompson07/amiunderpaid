<!-- cspell:ignore arcdata DVLA esco govuk isco occcode oews onet stfips -->

## ADDED Requirements

### Requirement: Precomputed compact whole-tree route data on `uk_soc_skills` and `usa_soc_skills`

`buildCareerPaths` (`shared/utils/skills.ts`) and `scripts/import-esco-skills.ts` SHALL store `tree?: StoredCareerPathTree` inside `SocSkillsDoc.paths` (`SocCareerPathsSummary`) for every job with valid routes (`1`–`3` moves, cycle-free, ranked identically to `free`). `tree.j` MUST record short-key per-SOC filter facts once per distinct step SOC (`t`, `g`, `p`, `m`, `h` for `title`, `groupTitle`, `nationalPay`, `isManagement`, `hasHardRequirement`), and `tree.r` MUST record `{ s, o, sc }` (`socs`, `overlaps` rounded down to 4 decimals by `treeOverlap`, `score`) under `MAX_DOC_BYTES` (`900 KiB`) and `<= 4 MiB` of JSON batches (`batchDocs`).

#### Scenario: Whole tree stores every valid route with short keys and deduplicates per-job filter facts

- **WHEN** `buildCareerPaths` runs for a UK or US job with valid routes of `1`–`3` moves
- **THEN** `paths.tree.r` contains every valid route `{ s, o, sc }` in ranked order (`sc` desc, `weakestOverlap` desc, `nationalGainPct` desc, fewest moves asc)
- **AND** `paths.tree.j` contains one `{ t, g, p, m, h }` entry per distinct step SOC appearing in `tree.r`, with `m` true for UK major group `1` / US `11-xxxx` and `h` matching `node.hasHardRequirement === true`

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

### Requirement: US and UK hard-requirement licence/qualification mapping and `uk_regulated_professions` dataset

`scripts/import-esco-skills.ts` (`scripts/career-map/hardRequirements.ts`, `scripts/career-map/sources.ts`) SHALL compute `hasHardRequirement` and `requirementSources` (licences and required qualifications, trades included; typical degrees excluded) for both countries. A group is flagged only when the requirement covers (nearly) its whole job; one covering only some of its jobs is listed in the dry run:

- **US:** Read `WID28LicenseSTallExport202410.mdb` via `mdb-reader` (no native deps), filtering out `inactive !== '0'`, `LicXInd` industry-restricted rows, and territories (`60`, `66`, `69`, `72`, `78`), mapping `occcode` via `onetToSoc2018Map`, flagging `>= 26` of `51` jurisdictions (unless `US_STATE_LICENCE_EXCLUSIONS` names the group) or a federal (`stfips === '00'`) licence on the hand-checked `US_FEDERAL_LICENCES` list, and aggregating umbrella groups via `widerPrefixes` + `DONOR_SHARE` (`0.5`).
- **UK:** Write the `281` OGL v3.0 RPR entries (`--fetch-rpr` atomic snapshot under `~/amiunderpaid-data/govuk/regulated-professions/`) to `uk_regulated_professions` (`uk-${slug}-${dataYear}`), match UK/England `licensing` entries through the hand-checked `RPR_ENTRY_SOCS` table (trades included, `6135` and `2133` protected, an entry missing from the table listed as unmatched) and `certification` (protected-title) entries only where the SOC unit group is defined by the title, add hand-checked GOV.UK driving/taxi licences (`8211`, `8212`, `8213`) with source URLs, and include the professional-body groups whose title is the qualification (`UK_PROFESSIONAL_BODY_GROUPS`: `2421`, `2435`, `2454`), listed separately from legal requirements in the dry run.

#### Scenario: US license rules flag required professions and skip industry-only noise

- **WHEN** `usHardRequirements` (`scripts/career-map/hardRequirements.ts`) processes `WID28LicenseSTallExport202410.mdb`
- **THEN** `29-1215`, `29-1141`, `23-1011`, `29-1051`, `47-2111`, `47-2152`, `53-3032`, and `53-2011` receive `hasHardRequirement: true`
- **AND** a group named in `US_STATE_LICENCE_EXCLUSIONS` (e.g. the `17-2xxx` engineers, `13-2011`) ignores its state count, keeping only listed federal licences
- **AND** `15-1252`, `41-2031`, `11-2021`, `11-2022`, `31-9092` and `11-3031` receive `hasHardRequirement: false` (unlisted federal rows never flag), while umbrella groups aggregate at `>= 50%` member share

#### Scenario: A UK protected title flags only the group it defines

- **WHEN** the RPR `certification` entry `Chartered Civil Engineer` is matched
- **THEN** `2121` Civil engineers keeps `hasHardRequirement: false`, because the group isn't defined by the title, while a `certification` entry marked `coverage: 'whole'` in `RPR_ENTRY_SOCS` (e.g. `Physiotherapist` on `2221`) flags its group

#### Scenario: UK dry run separates legal requirements from professional-body groups and prints every changed free `5`

- **WHEN** `scripts/import-esco-skills.ts` runs without `--execute`
- **THEN** it prints short-key tree byte stats, filter-table sanity counts, legal matches (`RPR` + `GOV.UK` DVLA/taxi URLs) separately from expected professional-body groups (`2421` etc.), sample unmatched RPR entries, and every job whose `paths.free` changed under the closest-move rule, performing zero Firestore writes
