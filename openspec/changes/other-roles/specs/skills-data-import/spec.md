<!-- cspell:ignore esco isco oews onet Payband thecodingindexexcel -->

## ADDED Requirements

### Requirement: Cleaned UK and US job titles with collapsed ESCO-matched skill groups (`titleGroups`)

UK and US (`--usa`) imports (`scripts/import-esco-skills.ts`) SHALL attach `titleGroups?: SocTitleGroup[]` onto non-umbrella `uk_soc_skills` / `usa_soc_skills` docs within `MAX_DOC_BYTES` (`900 KiB`). Titles MUST be cleaned (`cleanRoleTitle`) and collapsed by sorted ESCO occupation URI set (`semanticTitleMatcher >= 0.85`). US BLS Direct Match titles import into `usa_job_titles`; US umbrella groups store `titleGroups: []`.

#### Scenario: UK coding-index titles clean non-titles and collapse per ESCO occupation

- **WHEN** `scripts/import-esco-skills.ts` processes `INDEXOCC-natural_word_order` from `soc2020volume2thecodingindexexcel03122025.xlsx`
- **THEN** `"Analyst, business"` is already natural `"Business analyst"`, non-titles such as `"A1"`, `"Band 1b"`, `"Grade 6"`, `"Payband 2"`, `"1 technician"`, `"Higher (d) executive officer"`, and `"HEO"` are dropped, and titles matching the same ESCO occupation collapse into one `SocTitleGroup` with `essentialSkillIds` and `desirableSkillIds` (`skillImportanceOf`)
- **AND** SOCs with zero matched titles (`15` `isco-fallback` units such as `3543` and `4124`, when `doc.skills.length > 0`) receive one fallback `SocTitleGroup` using `doc.skills` (omitting `essentialSkillIds`/`desirableSkillIds`), while matched SOCs (`397` units such as `2134`) exclude unmatched synonyms from `titleGroups`

#### Scenario: US BLS 2018 SOC Direct Match titles import into `usa_job_titles` and populate leaf `titleGroups`

- **WHEN** `scripts/import-esco-skills.ts --usa` runs with `~/amiunderpaid-data/bls/soc_2018_direct_match_title_file.xlsx`
- **THEN** the public-domain BLS Direct Match titles are stored in `usa_job_titles` with deterministic IDs (written on `--execute` via `batchDocs` `500` docs / `8 MiB`, zero writes on dry run)
- **AND** each non-umbrella US SOC matches its cleaned BLS titles by meaning (`>= 0.85`) against its crosswalk ESCO occupations (falling back to one group-skills `SocTitleGroup` when zero titles match and `doc.skills.length > 0`), while the `302` US umbrella groups store `titleGroups: []`

### Requirement: Pure deterministic ranking of other roles (`rankOtherRoles` in `shared/utils/skills.ts`)

`shared/utils/skills.ts` SHALL export `OTHER_ROLES_MAX` (`5`), `OTHER_ROLES_MAX_PER_GROUP` (`2`), `titleGroupWeightMap`, and `rankOtherRoles`, reusing `overlap` and `skillWeightMap` via relative imports. Scored CVs rank by `matchedSkillCount` descending, then `overlap` descending, `linkOverlap` descending, `soc`, and `title`; unscored profiles rank by `overlap` against `userGroupSkills` with `matchedSkillCount: null`, capped at `2` per group in pass 1.

#### Scenario: Scored CV ranks by covered CV skills, breaks ties by weighted overlap, and spreads across groups

- **WHEN** `rankOtherRoles` runs for a user with `8` unique `matchedSkillId`s across `10` linked groups where group `2133` has `4` strong matches (`8, 7, 6, 6` skills) and groups `2137` and `2141` have `6` and `5`
- **THEN** at most `2` titles come from `2133` in pass 1, ties at `6` skills break by higher `overlap(userCvWeights, titleWeights)` then `linkOverlap`, and the returned `5` roles carry non-increasing `matchedSkillCount`

#### Scenario: Unscored profile ranks by overlap with the user's own group and omits skill counts

- **WHEN** `rankOtherRoles` runs with `cvSkills: null` (or zero matched CV skills)
- **THEN** roles are ordered by `overlap(skillWeightMap(userGroupSkills), titleWeights)` descending (respecting the `2`-per-group cap) with `matchedSkillCount: null` on every item

## MODIFIED Requirements

### Requirement: Cached country-aware server skills read model

`server/utils/skills.ts` SHALL expose `getSocSkills(soc, options?)`, `getSocLinks(soc, options?)`, `getSocLinksBatch(socs, options?)`, `getTransferFactorForSocs(fromSoc, toSoc, options?)`, and `getSocScoringContext(soc, options?)` reading `uk_soc_skills` and `usa_soc_skills` with bounded TTL caching (`SKILLS_CACHE_MAX_ENTRIES = 2000`). A lookup MUST read only needed docs, never a whole collection. Invalid codes MUST return `null` without querying Firestore, missing/empty profiles MUST yield `MIN_TRANSFER` (`0.1`), and Firestore errors MUST propagate uncached.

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

- **WHEN** `usAccountsActive` is `false` and `getSocSkills('15-1252')`, `getSocLinks('15-1252')`, `getSocLinksBatch(['15-1252'])`, or `getSocScoringContext('15-1252')` is called
- **THEN** `getSocSkills` and `getSocLinks` return `null`, `getSocLinksBatch` returns an empty map, and `getSocScoringContext` gives no usable list (the general rating) without querying `usa_soc_skills`
- **AND** this is the only place skills lookups check the US switch, so skill suggestions, transfer factors, job links, other roles, and the CV score all follow it with no checks of their own

#### Scenario: Unrecognised SOC format returns null without hitting Firestore

- **WHEN** `getSocSkills('invalid')` or `getSocLinks('invalid')` is called
- **THEN** it returns `null` without querying Firestore

#### Scenario: Firestore read error propagates without caching

- **WHEN** Firestore rejects during `getSocSkills('15-1252')`, `getSocLinks('15-1252')`, `getSocLinksBatch(['15-1252'])`, or `getSocScoringContext('15-1252')`
- **THEN** the error propagates, nothing is cached, and a subsequent call retries Firestore

#### Scenario: Cached job-links helper returns stored links and pay metadata from the shared cache

- **WHEN** `getSocLinks('2134')` or `getSocLinks('15-1252')` is called
- **THEN** it delegates to `getSocSkills`, returning `{ soc, country, title, nationalPay, payYear, skillLevel, isUmbrella, links, titleGroups }` (defaulting `links` and `titleGroups` to `[]` and `nationalPay`/`payYear` to `null` on pre-6a/pre-6a+ docs) and reusing the `2000`-entry 6-hour TTL cache without issuing a second Firestore read

#### Scenario: `getSocLinksBatch` warms up to 10 linked groups in one `db.getAll` call and reuses the shared cache

- **WHEN** `getSocLinksBatch(['2133', '2137', '2139'])` is called with `'2133'` already cached and `'2137'`, `'2139'` uncached
- **THEN** Firestore is called once via `db.getAll` for `'2137'` and `'2139'` only, `'2133'` is read from cache, all results include `titleGroups`, and a subsequent `getSocLinks('2137')` hits cache with zero Firestore reads
