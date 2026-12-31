<!-- cspell:ignore esco onet -->

## MODIFIED Requirements

### Requirement: Cached country-aware server skills read model

`server/utils/skills.ts` SHALL expose `getSocSkills(soc, options?)`, `getSocLinks(soc, options?)`, `getSocSkillsBatch(socs, options?)`, `getTransferFactorForSocs(fromSoc, toSoc, options?)`, `getSocScoringContext(soc, options?)`, and `getCountryEssentialSkills(country, options?)` reading `uk_soc_skills` and `usa_soc_skills` with bounded TTL caching (`SKILLS_CACHE_MAX_ENTRIES = 2000`). A lookup MUST read only needed docs, never a whole collection. Invalid codes MUST return `null` without querying Firestore, missing/empty profiles MUST yield `MIN_TRANSFER` (`0.1`), and Firestore errors MUST propagate uncached.

#### Scenario: Same SOC code returns maximum transfer factor without redundant overlap loss

- **WHEN** `getTransferFactorForSocs('2134', '2134')` or `getTransferFactorForSocs('15-1252', '15-1252')` is called for a valid SOC code
- **THEN** it returns `0.5` (`MAX_TRANSFER`) without querying Firestore

#### Scenario: Cross-country and US-to-US transfer factors use ESCO skill overlap

- **WHEN** `getTransferFactorForSocs('15-1252', '15-1253')` or `getTransferFactorForSocs('2134', '15-1252')` is called
- **THEN** `getSocSkills` loads each unit from its country's collection (`usa_soc_skills` / `uk_soc_skills`) and returns `transferFactorBetween(from.skills, to.skills)` (`0.1`–`0.5`)

#### Scenario: A score reads two docs, not the whole collection

- **WHEN** `getSocScoringContext('15-1252')` runs, and `getSocScoringContext(null, { country: 'usa' })` runs
- **THEN** the first reads `usa-15-1252-esco-v1.2.1` and `usa-summary-esco-v1.2.1` only, taking its neighbour skills from the doc's `neighbourSkills` and the median from the summary; the second reads only the US summary and uses the US median
- **AND** neither queries the whole `usa_soc_skills` or `uk_soc_skills` collection

#### Scenario: The import works out neighbours and the median for each country

- **WHEN** the UK import or the `--usa` import builds its payload
- **THEN** each job doc carries `neighbourSkills` (at most `40`, from other jobs in the same country with overlap `>= 0.3`, skills the job doesn't list, highest weight first) and the run writes one summary doc (`uk-summary-esco-v1.2.1` or `usa-summary-esco-v1.2.1`) with `medianCoreSkillCount`
- **AND** for the UK, the neighbours and median equal what today's runtime catalogue works out from the same `uk_soc_skills` data

#### Scenario: A US code has no skills while the US switch is off

- **WHEN** `usAccountsActive` is `false` and `getSocSkills('15-1252')`, `getSocLinks('15-1252')`, `getSocSkillsBatch(['15-1252'])`, `getSocScoringContext('15-1252')`, or `getCountryEssentialSkills('usa')` is called
- **THEN** `getSocSkills` and `getSocLinks` return `null`, `getSocSkillsBatch` leaves them out, `getCountryEssentialSkills('usa')` returns `{}` without querying `usa_soc_skills`, and `getSocScoringContext` gives no usable list (the general rating) without querying `usa_soc_skills`
- **AND** this is the only place skills lookups check the US switch, so skill suggestions, transfer factors, job links, other roles, skill gaps, and the CV score all follow it with no checks of their own

#### Scenario: Unrecognised SOC format returns null without hitting Firestore

- **WHEN** `getSocSkills('invalid')` or `getSocLinks('invalid')` is called
- **THEN** it returns `null` without querying Firestore

#### Scenario: Firestore read error propagates without caching

- **WHEN** Firestore rejects during `getSocSkills('15-1252')`, `getSocLinks('15-1252')`, `getSocSkillsBatch(['15-1252'])`, `getSocScoringContext('15-1252')`, or `getCountryEssentialSkills('uk')`
- **THEN** the error propagates, nothing is cached, and a subsequent call retries Firestore

#### Scenario: Cached job-links helper returns stored links and pay metadata from the shared cache

- **WHEN** `getSocLinks('2134')` or `getSocLinks('15-1252')` is called
- **THEN** it delegates to `getSocSkills`, returning `{ soc, country, title, nationalPay, payYear, skillLevel, isUmbrella, links, titleGroups }` (defaulting `links` and `titleGroups` to `[]` and `nationalPay`/`payYear` to `null` on pre-6a/pre-6a+ docs) and reusing the `2000`-entry 6-hour TTL cache without issuing a second Firestore read

#### Scenario: `getSocSkillsBatch` warms up to 10 linked groups in one `db.getAll` call and reuses the shared cache

- **WHEN** `getSocSkillsBatch(['2133', '2137', '2139'])` is called with `'2133'` already cached and `'2137'`, `'2139'` uncached
- **THEN** Firestore is called once via `db.getAll` for `'2137'` and `'2139'` only, `'2133'` is read from cache, and a subsequent `getSocLinks('2137')` hits cache with zero Firestore reads

#### Scenario: `getCountryEssentialSkills` reads split summary part docs once and serves from cache

- **WHEN** `getCountryEssentialSkills('uk')` or `getCountryEssentialSkills('usa')` is called on a cold cache and again within 6 hours
- **THEN** the cold call reads `<country>-summary-esco-v1.2.1` (`essentialSkillsParts`) plus all `<country>-summary-esco-v1.2.1-skills-<0..N-1>` part docs in one `db.getAll` call and caches the merged map (`0` Firestore reads on the warm call)
- **AND** when `summary` is missing or `essentialSkillsParts` is absent (pre-re-import production window), it returns `{}` cleanly without throwing

### Requirement: Precomputed compact whole-tree route data on `uk_soc_skills` and `usa_soc_skills`

`buildCareerPaths` (`shared/utils/skills.ts`) and `scripts/import-esco-skills.ts` SHALL store `tree?: StoredCareerPathTree` inside `SocSkillsDoc.paths` (`SocCareerPathsSummary`) for every job with valid routes (`1`–`3` moves, cycle-free, ranked identically to `free`). `tree.j` MUST record short-key per-SOC filter facts once per distinct step SOC (`t`, `g`, `p`, `m`, `h` for `title`, `groupTitle`, `nationalPay`, `isManagement`, `hasHardRequirement`, plus `q?: TreeRequirementReason[]` **only** when `h === true` and `node.requirementDetails` is non-empty), and `tree.r` MUST record `{ s, o, sc }` (`socs`, `overlaps` rounded down to 4 decimals by `treeOverlap`, `score`) under `MAX_DOC_BYTES` (`900 KiB`) and `<= 4 MiB` of JSON batches (`batchDocs`). `scripts/import-esco-skills.ts` (`TREE_FILTERS`) MUST evaluate route filter counts via `evaluateTreeRoute` from `shared/utils/skills.ts`.

#### Scenario: Whole tree stores every valid route with short keys and deduplicates per-job filter facts

- **WHEN** `buildCareerPaths` runs for a UK or US job with valid routes of `1`–`3` moves
- **THEN** `paths.tree.r` contains every valid route `{ s, o, sc }` in ranked order (`sc` desc, `weakestOverlap` desc, `nationalGainPct` desc, fewest moves asc)
- **AND** `paths.tree.j` contains one `{ t, g, p, m, h }` entry per distinct step SOC appearing in `tree.r`, with `m` true for UK major group `1` / US `11-xxxx` and `h` matching `node.hasHardRequirement === true`

#### Scenario: Essential skills stay off tree documents and are read on demand in 6d-2

- **WHEN** `scripts/import-esco-skills.ts` writes `uk_soc_skills` and `usa_soc_skills`
- **THEN** `paths.tree` omits essential-skill lists from every job's tree payload (avoiding `~70 MB` of cross-job duplication), while every job's essential skill IDs and labels are stored once per country in `<country>-summary-esco-<version>-skills-<index>` part docs and cached by `getCountryEssentialSkills` (`server/utils/skills.ts`)

#### Scenario: Flagged tree jobs carry structured `q` reasons without bloating unflagged jobs

- **WHEN** `buildCareerPaths` builds `paths.tree` for UK or US jobs
- **THEN** `paths.tree.j[soc].q` carries `{ k, n, c?, u? }` entries for flagged jobs (`h === true`) ordered with the best group-title-matched licence first, and omits `q` completely for unflagged jobs (`h === false`)

## ADDED Requirements

### Requirement: Split country essential-skills summary docs and pure step skill-gap helpers

`scripts/import-esco-skills.ts` (`withScoringView`, `renderSummary`, `renderUsSummary`, `main`) and `shared/utils/skills.ts` SHALL store every job's essential skills (`importance === 'essential'`) once per country across deterministic split summary part docs (`socSkillsEssentialPartDocId(country, part, version)`) generated by `splitEssentialSkillsParts` (`SUMMARY_SKILLS_PART_MAX_BYTES = 300_000` bytes of JSON per part) with `essentialSkillsParts` recorded on `<country>-summary-esco-<version>` (`SocSkillsSummaryDoc`), written via `batchDocs` (`<= 4 MiB` JSON per batch), and measured in dry-run output. `shared/utils/skills.ts` SHALL also provide pure `sliceEssentialSkills`, `stepSkillGaps`, and `isKeepGoingTopOfPath` helpers (relative imports only, plain `tsx` safe).

#### Scenario: Essential skills split cleanly within Firestore doc and batch size limits

- **WHEN** `splitEssentialSkillsParts` runs for UK (`412` jobs, `~0.66 MB` JSON) and US (`1,111` jobs, `~1.75 MB` JSON)
- **THEN** each part document `<country>-summary-esco-v1.2.1-skills-<part>` stays at or below `300,000` bytes of JSON (`~3` parts UK, `~6` parts US, well under Firestore's `1 MiB` doc limit and `batchDocs`' `4 MiB` batch cap)
- **AND** `summary.data.essentialSkillsParts` records the exact part count while keeping `<country>-summary-esco-v1.2.1` itself lightweight for `getSocScoringContext`

#### Scenario: Pure `stepSkillGaps` works out CV-based and job-to-job gaps

- **WHEN** `stepSkillGaps` evaluates UK `2134 -> 2133` with `cvMatchedSkillIds: null` (or empty `[]`)
- **THEN** it returns `mode: 'job'` with the `11` essential skills of `2133` absent from `2134`'s essential skills
- **AND WHEN** `cvMatchedSkillIds` holds matched ESCO skill IDs from a scored CV
- **THEN** it returns `mode: 'cv'` with the target job's essential skills absent from `cvMatchedSkillIds`

#### Scenario: `isKeepGoingTopOfPath` detects downward-paying end-job paths

- **WHEN** `isKeepGoingTopOfPath` evaluates `1137` Information technology directors (`basePay: 98127`) whose stored top paths all pay less or have `null` end pay
- **THEN** it returns `true`, whereas a job with at least one stored top path paying more returns `false`
