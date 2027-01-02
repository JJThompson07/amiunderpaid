# skills-data-import Specification

## Purpose

Defines the offline ESCO v1.2.1 skills import into UK SOC 2020 skill profiles (`esco_skills` and `uk_soc_skills`), shared weighted-overlap and transfer-factor scoring rules (`CLOSE_OVERLAP = 0.3`, `essential`/`desirable`), the cached server skills read model, and the required European Commission ESCO attribution on `/data-sources#esco`.

## Requirements

### Requirement: Offline ESCO v1.2.1 semantic join and generic-label filtering

The offline import pipeline (`scripts/import-esco-skills.ts`, reusing `scripts/career-map/` modules via relative imports) SHALL join ESCO v1.2.1 occupations (`~/amiunderpaid-data/esco/v1.2.1/`) to the 412 UK SOC 2020 unit groups (`~/amiunderpaid-data/ons/soc2020-coding-index/soc2020volume2thecodingindexexcel03122025.xlsx`) using local `Xenova/bge-small-en-v1.5` embeddings at cosine similarity `>= 0.85` searched strictly within each coding-index entry's own ISCO-08 group (keeping exact matches, which score `1.0`), falling back to the ISCO-08 join for unit groups with no title match. Generic ESCO labels in `IGNORED_ESCO_LABELS` (`'driver'`; others only on the dry run's label-report evidence) MUST be excluded from title matching, and `skills_en.csv` rows MUST be deduplicated by `conceptUri` keeping the latest `modifiedDate`. The Nuxt client, Nitro server, and production dependencies MUST NOT import `@huggingface/transformers`, load embeddings, or run vector search at runtime.

#### Scenario: Semantic title join matches within ISCO-08 group and ignores generic labels

- **WHEN** the offline import processes `hearse driver` (ISCO `8322`, which carries `'driver'` as an alternative label) alongside SOC `8214` (`Delivery drivers and couriers`)
- **THEN** `'driver'` is ignored as a generic label so `hearse driver` does not falsely join onto `'Driver'` entries in `8214`
- **AND** specific in-group titles such as `'car and van delivery driver'` still match

#### Scenario: Unit with no title match falls back to ISCO-08 and unit with zero ESCO occupations imports cleanly

- **WHEN** a SOC unit has no index title reaching `0.85` similarity within its ISCO-08 group
- **THEN** it falls back to the ISCO-08 join (`method: 'isco-fallback'`)
- **AND** a unit whose ISCO-08 group has no ESCO occupations (such as `5443` Florists in ISCO `7549`) imports with `skills: []`, `coreSkillCount: 0`, and `method: 'isco-fallback'`

### Requirement: Versioned Firestore dataset collections with deterministic IDs and safety gates

The ESCO skills taxonomy, UK SOC 2020 profiles, and US 2018 SOC profiles MUST live in separate collections (`esco_skills`, `uk_soc_skills`, `usa_soc_skills`) with deterministic versioned IDs (`esco-v1.2.1-<skillId>`, `uk-<soc>-esco-v1.2.1`, `usa-<soc>-esco-v1.2.1`). `scripts/import-esco-skills.ts` MUST support UK (default) and US (`--usa`) imports, default to a read-only dry run, require `--execute` with `--emulator` or `--production`, enforce emulator/production target guards before writing, and split batches by count (`500`) and size (`4 MiB` of JSON).

#### Scenario: Default invocation performs a dry run without writing to Firestore

- **WHEN** `scripts/import-esco-skills.ts` is executed without `--execute`
- **THEN** it builds and validates all 13,939 `esco_skills` records and 412 `uk_soc_skills` records, prints summary counts and the label report (what each ignored label removes, and the join counts with and without the ignore list), and performs zero Firestore writes

#### Scenario: Emulator mode refuses non-emulator targets before any write

- **WHEN** `scripts/import-esco-skills.ts --emulator --execute` (with or without `--usa`) runs without `FIRESTORE_EMULATOR_HOST` or without a `demo-` project ID
- **THEN** it exits non-zero before initializing a batch or writing any document

#### Scenario: Deterministic IDs overwrite idempotently on re-import

- **WHEN** the UK or US import executes twice for ESCO `v1.2.1`
- **THEN** documents are written under `esco-v1.2.1-<skillId>`, `uk-<soc>-esco-v1.2.1`, and `usa-<soc>-esco-v1.2.1`, preserving exact document counts (`13,939`, `412`, and `1,111`) without creating duplicates

### Requirement: Shared essential/desirable skill scoring and 0.3 close-overlap transfer factor

Each skill on a `uk_soc_skills` document SHALL record its blended `weight` (`(0, 1]`, essential 1 and optional 0.5, used for overlap), its `essentialShare` (`[0, 1]`, the share of the unit's matched ESCO occupations, weighted as `weight` is, that list the skill as essential), and `importance`: `'essential'` when `essentialShare >= ESSENTIAL_SHARE` (`0.5`) and `'desirable'` otherwise. `importance` MUST NOT be derived from `weight`. Role-to-role overlap in `shared/utils/skills.ts` MUST use weighted Jaccard `overlap(a, b)`, and `transferFactor(score)` MUST scale linearly from `MIN_TRANSFER` (`0.1`) at `0` overlap to `MAX_TRANSFER` (`0.5`) at `CLOSE_OVERLAP` (`0.3`), capped at `0.5`.

#### Scenario: Transfer factor reaches 0.5 at overlap 0.3

- **WHEN** `transferFactor` is evaluated for `0`, `0.15`, `0.3`, and `0.6`
- **THEN** it returns `0.1`, `0.3`, `0.5`, and `0.5` respectively

#### Scenario: Skill importance follows ESCO's essential flag

- **WHEN** `skillImportanceOf` is called with an `essentialShare` of `0.5` and of `0.446`
- **THEN** `0.5` resolves to `'essential'` and `0.446` resolves to `'desirable'`

#### Scenario: An optional-only skill stays desirable at weight 0.5

- **WHEN** a SOC unit's titles all match one ESCO occupation that lists a skill as optional
- **THEN** that skill has `weight: 0.5`, `essentialShare: 0` and `importance: 'desirable'`
- **AND** a skill that occupation lists as essential has `weight: 1`, `essentialShare: 1` and `importance: 'essential'`

### Requirement: Cached country-aware server skills read model

`server/utils/skills.ts` SHALL expose `getSocSkills(soc, options?)`, `getSocLinks(soc, options?)`, `getSocSkillsBatch(socs, options?)`, `getTransferFactorForSocs(fromSoc, toSoc, options?)`, `getSocScoringContext(soc, options?)`, `getCountryEssentialSkills(country, options?)`, and `getCountryJobFamilies(country, options?)` reading `uk_soc_skills` and `usa_soc_skills` with bounded TTL caching (`SKILLS_CACHE_MAX_ENTRIES = 2000`). A lookup MUST read only needed docs, never a whole collection. Invalid codes MUST return `null` without querying Firestore, missing/empty profiles MUST yield `MIN_TRANSFER` (`0.1`), and Firestore errors MUST propagate uncached.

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

- **WHEN** `usAccountsActive` is `false` and `getSocSkills('15-1252')`, `getSocLinks('15-1252')`, `getSocSkillsBatch(['15-1252'])`, `getSocScoringContext('15-1252')`, `getCountryEssentialSkills('usa')`, or `getCountryJobFamilies('usa')` is called
- **THEN** `getSocSkills` and `getSocLinks` return `null`, `getSocSkillsBatch` leaves them out, `getCountryEssentialSkills('usa')` and `getCountryJobFamilies('usa')` return `{}` without querying `usa_soc_skills`, and `getSocScoringContext` gives no usable list (the general rating) without querying `usa_soc_skills`
- **AND** this is the only place skills lookups check the US switch, so skill suggestions, transfer factors, job links, other roles, skill gaps, grouped families, and the CV score all follow it with no checks of their own

#### Scenario: Unrecognised SOC format returns null without hitting Firestore

- **WHEN** `getSocSkills('invalid')` or `getSocLinks('invalid')` is called
- **THEN** it returns `null` without querying Firestore

#### Scenario: Firestore read error propagates without caching

- **WHEN** Firestore rejects during `getSocSkills('15-1252')`, `getSocLinks('15-1252')`, `getSocSkillsBatch(['15-1252'])`, `getSocScoringContext('15-1252')`, `getCountryEssentialSkills('uk')`, or `getCountryJobFamilies('uk')`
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

#### Scenario: `getCountryJobFamilies` reads the families doc once and does not cache missing docs

- **WHEN** `getCountryJobFamilies('uk')` or `getCountryJobFamilies('usa')` is called on a cold cache and again within 6 hours
- **THEN** the cold call reads `<country>-summary-esco-v1.2.1-families` once and caches the `{ [code]: name }` map (`0` Firestore reads on the warm call)
- **AND** when the families doc does not exist yet (pre-re-import production window), it returns `{}` without caching `null` so the post-merge import takes effect immediately

### Requirement: European Commission ESCO attribution and modification notice

While `consumerAccountsEnabled` is on, `/data-sources#esco` and `data-sources-licence` MUST show the ESCO credit (`"This service uses the ESCO classification of the European Commission."`) and UK modification notice across `en-GB` and `en-US`. While both `consumerAccountsEnabled` and `usAccountsEnabled` are on, `/data-sources#onet-crosswalk` and `data-sources-licence` MUST also render O\*NET® (USDOL/ETA, CC BY 4.0, "edits or additions" wording, versions, `{'@'}` email) and ESCO attribution in lockstep (`[JOSH_WORDING: ...]`).

#### Scenario: Visitor views ESCO credit and modification notice on /data-sources

- **WHEN** a visitor opens `/data-sources` in either `en-GB` or `en-US` while `consumerAccountsEnabled` is on
- **THEN** `#esco` renders with `"This service uses the ESCO classification of the European Commission."`, states that it was modified to map ESCO v1.2.1 onto UK SOC 2020 unit groups, and links to `https://esco.ec.europa.eu/`
- **AND** `data-sources-licence` summarises the ESCO classification licence alongside OGL v3.0

#### Scenario: ESCO credit is hidden while the switch is off

- **WHEN** a visitor opens `/data-sources` while `consumerAccountsEnabled` is off
- **THEN** neither `#esco` nor the ESCO sentence in `data-sources-licence` renders

#### Scenario: Visitor views O*NET and ESCO US mapping attribution when both switches are on

- **WHEN** a visitor opens `/data-sources` in either `en-GB` or `en-US` while both `consumerAccountsEnabled` and `usAccountsEnabled` are on
- **THEN** `#onet-crosswalk` renders under the United States group with USDOL/ETA, CC BY 4.0, O\*NET® "edits or additions" wording, the ESCO credit, the US crosswalk/ESCO versions (`ESCO–O*NET Crosswalk v1`, `O*NET-SOC 2019 to 2018 SOC Crosswalk`, `ESCO v1.2.1`) and modification note, and links to `https://www.onetcenter.org/crosswalks.html`
- **AND** `data-sources-licence` includes the CC BY 4.0 O\*NET® licence summary and link

#### Scenario: O*NET attribution is hidden when either switch is off

- **WHEN** `consumerAccountsEnabled` is off OR `usAccountsEnabled` is off
- **THEN** neither `#onet-crosswalk` nor `licence.onet` renders on `/data-sources`

### Requirement: Offline ESCO–O*NET crosswalk join and US wider-group fallback

The offline US import (`scripts/import-esco-skills.ts --usa`) MUST join ESCO v1.2.1 skills onto all `usa_job_groups` codes (`^\d{2}-\d{4}$`) via `ONET_Occupations_0_updated.csv` and `2019_to_SOC_Crosswalk.xlsx`. Each 2018 SOC SHALL prefer `exactMatch`/`closeMatch`/`narrowMatch` (`crosswalk-close`) over `broadMatch` (`crosswalk-broad`), weighting linked ESCO occupations equally; unlinked and wider groups SHALL borrow averaged skills from their closest populated wider group (`group-fallback`).

#### Scenario: Missing v1.2.1 URIs and exactISCO rows are skipped before tier selection

- **WHEN** the crosswalk includes `exactISCO` rows (`43`) or ESCO v1.1.0 URIs absent from v1.2.1 `occupations_en.csv` (`3`), such as `43-4111` having only a missing `closeMatch` plus two valid `broadMatch` links
- **THEN** `exactISCO` and missing URIs are skipped before choosing the tier
- **AND** `43-4111` resolves via its valid `broadMatch` links (`method: 'crosswalk-broad'`, `matchTiers: ['broadMatch']`)

#### Scenario: Multiple O*NET-SOC 2019 codes combine equally onto one 2018 SOC

- **WHEN** multiple O\*NET-SOC 2019 codes (such as `11-1011.00` and `11-1011.03`) map to `11-1011` in `2019_to_SOC_Crosswalk.xlsx`
- **THEN** valid ESCO occupation URIs in the chosen tier are deduplicated and averaged equally (`1 / uris.length`) into `usa-11-1011-esco-v1.2.1` using the same `weight`, `essentialShare`, and `skillImportanceOf` rules as UK profiles

#### Scenario: Unlinked detailed and broad groups borrow shared skills from their wider group

- **WHEN** an unlinked detailed group (such as `19-1099` `Life Scientists, All Other` or OEWS-consolidated `13-1020`) or a broad/minor/major group (such as `15-1250` or `11-0000`) has no direct crosswalk link
- **THEN** it borrows only the skills listed by at least half of the linked 2018 SOC profiles (`DONOR_SHARE = 0.5`) in its closest populated wider prefix (`XX-XXX`, else `XX-X`, else `XX-`) averaged equally (`1 / donors.length`) over all donors, with `method: 'group-fallback'` and donor SOC codes recorded in `occupations`
- **AND** a skill listed by fewer than half of the donors is left out of the group's profile
- **AND** `00-0000` ("All Occupations") imports with `skills: []`, `coreSkillCount: 0`, `matchedShare: 0`, and `method: 'group-fallback'`

#### Scenario: US import dry run reports coverage without touching Firestore

- **WHEN** `scripts/import-esco-skills.ts --usa` runs without `--execute`
- **THEN** it reads local ESCO, O\*NET crosswalk, and `.emulator-seed/usa_job_groups.ndjson` files, validates all `1,111` `usa_soc_skills` records, prints crosswalk and coverage counts (`810` linked 2018 SOCs: `711` close, `99` broad; `1,111` `usa_job_groups`: `668` `crosswalk-close`, `95` `crosswalk-broad`, `348` `group-fallback`; `3` missing v1.2.1 URIs; `43` `exactISCO` skipped) and sample summaries, and performs zero Firestore reads or writes

### Requirement: Precomputed within-country job-to-job skill links with official national pay

During both the UK and US (`--usa`) offline skills imports (`scripts/import-esco-skills.ts`), the shared connection pass (`socConnectionsFor` in `shared/utils/skills.ts`) SHALL compute each job's `neighbourSkills` and `links` in a single pairwise weighted-Jaccard `overlap` pass within that country's jobs (`uk` to `uk`, `usa` to `usa`), attaching `nationalPay`, `payYear`, `isUmbrella` (on US umbrella groups), and `links` onto each `uk_soc_skills` / `usa_soc_skills` document alongside `neighbourSkills`. Each job SHALL keep up to `JOB_LINKS_MAX` (`10`) one-way outgoing links meeting `overlap >= LINK_MIN_OVERLAP` (`0.1`), ordered by `overlap` descending then `soc` ascending. US umbrella groups (`isUsUmbrellaSoc`: `00-0000`, `XX-0000`, `XX-X000`, `XX-XX00`, and `XX-XXX0` codes with child codes in `usa_soc_skills`) MUST be excluded as link targets while still receiving outgoing links to non-umbrella leaf jobs; an `XX-XXX0` umbrella (a broad occupation) MUST NOT link to its own sub-jobs. National pay MUST come exclusively from `salary_benchmarks` (newest `year` per SOC via `pinToSingleYear` with `salary > 0` — ASHE for UK, BLS OEWS for US, never Reed or Jooble); jobs lacking a published national median MUST remain eligible for `links` with `nationalPay: null`, `payChange: null`, and `payChangePct: null`. Jobs with zero qualifying links MUST store `links: []` rather than synthetic sub-threshold or minor-group fallbacks.

#### Scenario: UK and US jobs keep up to 10 one-way closest within-country links at overlap >= 0.1

- **WHEN** `socConnectionsFor` runs on a country's jobs where job A overlaps 12 other non-umbrella jobs at `>= 0.1` and 3 others at `0.08`, with two candidates tied at `0.25`
- **THEN** job A stores `10` links (highest `overlap` first, ties broken by ascending `soc`), excludes the `0.08` jobs, never crosses countries, and never forces reciprocal links onto target jobs whose own top `10` are already filled by closer matches

#### Scenario: US umbrella groups are excluded as link targets while receiving outgoing links

- **WHEN** `socConnectionsFor` runs on `usa_soc_skills` (`1,111` codes: `809` leaf occupations including the `7` OEWS-consolidated `XX-XXX0` leaf codes, and `302` umbrella codes with children)
- **THEN** the `302` umbrella codes are marked `isUmbrella: true`, never appear inside any job's `links` array, and still receive up to `10` outgoing `links` pointing to non-umbrella leaf jobs
- **AND** a broad occupation (`XX-XXX0` with children, e.g. `15-1250`) never links to its own sub-jobs (`15-1251`–`15-1259`), while a wider group (e.g. `15-1200` Computer Occupations) may link to jobs within it
- **AND** OEWS-consolidated leaf codes without children (such as `13-1020` and `31-1120`) remain eligible both as sources and as link targets

#### Scenario: Links carry official national pay, signed pay change, and skill level, handling missing pay cleanly

- **WHEN** the UK or US import attaches `salary_benchmarks` national pay (newest `year` per SOC via `pinToSingleYear`, `salary > 0`) to each link
- **THEN** each `SocJobLink` stores `{ soc, title, overlap, nationalPay, payChange, payChangePct, skillLevel }` (with `skillLevel` `1`–`4` on UK links and `0` on US links)
- **AND** when either source or target lacks a published national median (such as UK SOC `2253` Dental practitioners), the link is kept with `nationalPay: null` on the missing-pay job and `payChange: null`, `payChangePct: null`

#### Scenario: Jobs with no qualifying overlap store an empty links array

- **WHEN** a job has zero skills (such as UK `5443` Florists or US `00-0000` All Occupations) or no eligible within-country target reaches `overlap >= 0.1` (such as UK `2463` Clergy or US `27-2041` Music Directors and Composers)
- **THEN** its document stores `links: []` without fabricating minor-group or sub-threshold links

#### Scenario: Dry run reads seed salary benchmarks without Firestore writes and production reads live benchmarks read-only

- **WHEN** `scripts/import-esco-skills.ts` runs without `--production`
- **THEN** it reads `.emulator-seed/salary_benchmarks.ndjson` (failing clearly with a `pnpm seed:pull` prompt if missing) and performs zero Firestore reads or writes
- **AND** when run with `--production` (with or without `--execute`), it queries `salary_benchmarks` read-only for the target country before building the payload, splits writes via `batchDocs` (`500` docs / `4 MiB` of JSON), and overwrites the deterministic `uk-<soc>-esco-v1.2.1` / `usa-<soc>-esco-v1.2.1` docs in place

### Requirement: Cleaned UK and US job titles with collapsed ESCO-matched skill groups (`titleGroups`)

UK and US (`--usa`) imports (`scripts/import-esco-skills.ts`) SHALL attach `titleGroups?: SocTitleGroup[]` onto non-umbrella `uk_soc_skills` / `usa_soc_skills` docs within `MAX_DOC_BYTES` (`900 KiB`). Titles MUST be cleaned (`cleanRoleTitle`) and collapsed by sorted ESCO occupation URI set (`semanticTitleMatcher >= 0.85`). US BLS Direct Match titles are joined the same way; US umbrella groups store `titleGroups: []`.

#### Scenario: UK coding-index titles clean non-titles and collapse per ESCO occupation

- **WHEN** `scripts/import-esco-skills.ts` processes `INDEXOCC-natural_word_order` from `soc2020volume2thecodingindexexcel03122025.xlsx`
- **THEN** `"Analyst, business"` is already natural `"Business analyst"`, non-titles such as `"A1"`, `"Band 1b"`, `"Grade 6"`, `"Payband 2"`, `"1 technician"`, `"Higher (d) executive officer"`, and `"HEO"` are dropped, and titles matching the same ESCO occupation collapse into one `SocTitleGroup` with `essentialSkillIds` and `desirableSkillIds` (`skillImportanceOf`)
- **AND** SOCs with zero matched titles (`15` `isco-fallback` units such as `3543` and `4124`, when `doc.skills.length > 0`) receive one fallback `SocTitleGroup` using `doc.skills` (omitting `essentialSkillIds`/`desirableSkillIds`), while matched SOCs (`397` units such as `2134`) exclude unmatched synonyms from `titleGroups`

#### Scenario: US BLS 2018 SOC Direct Match titles populate leaf `titleGroups`

- **WHEN** `scripts/import-esco-skills.ts --usa` runs with `~/amiunderpaid-data/bls/soc_2018_direct_match_title_file.xlsx`
- **THEN** each non-umbrella US SOC matches its cleaned BLS titles by meaning (`>= 0.85`) against its crosswalk ESCO occupations (falling back to one group-skills `SocTitleGroup` when zero titles match and `doc.skills.length > 0`), while the `302` US umbrella groups store `titleGroups: []`

### Requirement: Pure deterministic ranking of other roles (`rankOtherRoles` in `shared/utils/skills.ts`)

`shared/utils/skills.ts` SHALL export `OTHER_ROLES_MAX` (`5`), `OTHER_ROLES_MAX_PER_GROUP` (`2`), `titleGroupWeightMap`, and `rankOtherRoles`, reusing `overlap` and `skillWeightMap` via relative imports. Scored CVs rank by `matchedSkillCount` descending, then `overlap` descending, `linkOverlap` descending, `soc`, and `title`; unscored profiles rank by `overlap` against `userGroupSkills` with `matchedSkillCount: null`, capped at `2` per group in pass 1.

#### Scenario: Scored CV ranks by covered CV skills, breaks ties by weighted overlap, and spreads across groups

- **WHEN** `rankOtherRoles` runs for a user with `8` unique `matchedSkillId`s across `10` linked groups where group `2133` has `4` strong matches (`8, 7, 6, 6` skills) and groups `2137` and `2141` have `6` and `5`
- **THEN** at most `2` titles come from `2133` in pass 1, ties at `6` skills break by higher `overlap(userCvWeights, titleWeights)` then `linkOverlap`, and the returned `5` roles carry non-increasing `matchedSkillCount`

#### Scenario: Unscored profile ranks by overlap with the user's own group and omits skill counts

- **WHEN** `rankOtherRoles` runs with `cvSkills: null` (or zero matched CV skills)
- **THEN** roles are ordered by `overlap(skillWeightMap(userGroupSkills), titleWeights)` descending (respecting the `2`-per-group cap) with `matchedSkillCount: null` on every item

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
- **AND** `renderSummary` / `renderUsSummary` report the median and largest number of kept routes, `Strong` / `Good` / `Possible` counts, largest doc size, and the free `5` (with `moreRoutes` / `moreEndJobs`) for the UK and US sample jobs

#### Scenario: Cached skills read helper returns stored paths without live link traversal

- **WHEN** `getSocSkills(soc)` reads a job group in `server/utils/skills.ts` (no separate paths helper: `getConsumerPaths` reuses it)
- **THEN** it reads at most `1` doc from the shared `2000`-entry 6-hour cache (`0` warm, `null` for US when `usAccountsEnabled` is `false`), returning the `SocSkillsDoc` with its `links` and stored `paths`, without reading linked groups or walking links live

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

`scripts/import-esco-skills.ts` (`scripts/career-map/hardRequirements.ts`, `scripts/career-map/sources.ts`) SHALL compute `hasHardRequirement`, structured `requirementDetails: TreeRequirementReason[]` (ordered with the group-title-matched example licence first), and `requirementSources` (licences and required qualifications, trades included; typical degrees excluded) for both countries. A group is flagged only when the requirement covers (nearly) its whole job; one covering only some of its jobs is listed in the dry run:

- **US:** Read `WID28LicenseSTallExport202410.mdb` via `mdb-reader` (no native deps), filtering out `inactive !== '0'`, `LicXInd` industry-restricted rows, and territories (`60`, `66`, `69`, `72`, `78`), mapping `occcode` via `onetToSoc2018Map`, flagging `>= 26` of `51` jurisdictions (unless `US_STATE_LICENCE_EXCLUSIONS` names the group, including `'13-2072'`, `'31-1131'`, and `'13-2052'`) or a federal (`stfips === '00'`) licence on the hand-checked `US_FEDERAL_LICENCES` list, choosing each flagged group's example state licence via `pickExampleLicence(groupTitle, counts)` (preferring group-title word-stem matches and multi-state `>= 2` titles ahead of frequency), recording `kind: 'state'` (`n`, `c`, `u`) / `kind: 'federal'` (`n`, `u`), and aggregating umbrella groups via `widerPrefixes` + `DONOR_SHARE` (`0.5`).
- **UK:** Write the `281` OGL v3.0 RPR entries (`--fetch-rpr` atomic snapshot under `~/amiunderpaid-data/govuk/regulated-professions/`) to `uk_regulated_professions` (`uk-${slug}-${dataYear}`), match UK/England `licensing` entries through the hand-checked `RPR_ENTRY_SOCS` table (trades included, `6135` and `2133` protected, an entry missing from the table listed as unmatched) and `certification` (protected-title) entries only where the SOC unit group is defined by the title, ordering each flagged SOC's RPR entries (`rpr_licence`, `rpr_title` with `https://www.regulated-professions.service.gov.uk/professions/{slug}` URLs) by group-title match first, add hand-checked GOV.UK driving/taxi licences (`8211`, `8212`, `8213`, `govuk_licence`) with source URLs, and include the professional-body groups whose title is the qualification (`UK_PROFESSIONAL_BODY_GROUPS`: `2421`, `2435`, `2454`, `professional_body`), listed separately from legal requirements in the dry run.
- **Dry-run reporting:** Print structured-reason tree byte sizes, the 3 US exclusions' effect, and **every changed example licence** (before vs after title matching) for both countries.

#### Scenario: US license rules flag required professions and skip industry-only noise

- **WHEN** `usHardRequirements` (`scripts/career-map/hardRequirements.ts`) processes `WID28LicenseSTallExport202410.mdb`
- **THEN** `29-1215`, `29-1141`, `23-1011`, `29-1051`, `47-2111`, `47-2152`, `53-3032`, and `53-2011` receive `hasHardRequirement: true`
- **AND** a group named in `US_STATE_LICENCE_EXCLUSIONS` (e.g. the `17-2xxx` engineers, `13-2011`, `13-2072`, `31-1131`, `13-2052`) ignores its state count, keeping only listed federal licences
- **AND** `15-1252`, `41-2031`, `11-2021`, `11-2022`, `31-9092` and `11-3031` receive `hasHardRequirement: false` (unlisted federal rows never flag), while umbrella groups aggregate at `>= 50%` member share

#### Scenario: A UK protected title flags only the group it defines

- **WHEN** the RPR `certification` entry `Chartered Civil Engineer` is matched
- **THEN** `2121` Civil engineers keeps `hasHardRequirement: false`, because the group isn't defined by the title, while a `certification` entry marked `coverage: 'whole'` in `RPR_ENTRY_SOCS` (e.g. `Physiotherapist` on `2221`) flags its group

#### Scenario: UK dry run separates legal requirements from professional-body groups and prints every changed free `5`

- **WHEN** `scripts/import-esco-skills.ts` runs without `--execute`
- **THEN** it prints short-key tree byte stats, filter-table sanity counts, legal matches (`RPR` + `GOV.UK` DVLA/taxi URLs) separately from expected professional-body groups (`2421` etc.), sample unmatched RPR entries, and every job whose `paths.free` changed under the closest-move rule, performing zero Firestore writes

#### Scenario: US exclusions and title-matched example licences update flagged groups and dry-run diff

- **WHEN** `usHardRequirements` and `ukHardRequirements` build structured `details`
- **THEN** `13-2072`, `31-1131`, `13-2052` (and umbrella `13-2070`) receive `hasHardRequirement: false`
- **AND** `29-1071` picks `"Physician Assistant"`, `39-5012` picks `"Cosmetologist"`, `23-1011` picks `"Lawyer"`, UK `3511` promotes a title-matching aviation role ahead of `"Aerobatic Pilot"`, UK `9231` picks `"Security Guard"` ahead of `"Cash and Valuables in Transit Operative"`, and `53-3032` keeps `"Commercial Drivers License (CDL)"`
- **AND** `ukRequirementLines` / `usRequirementLines` print every changed example licence during the dry run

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

### Requirement: Country job-family minor-group lookup docs and palette validation at import

`scripts/import-esco-skills.ts` (`scripts/career-map/sources.ts`, `shared/utils/pathGroups.ts`) SHALL extract official minor-group job family names from already-downloaded source files and store one small lookup document per country (`socSkillsFamiliesDocId(country, version)`: `uk-summary-esco-<version>-families` in `uk_soc_skills`, `usa-summary-esco-<version>-families` in `usa_soc_skills`), written via `batchDocs` (`<= 4 MiB` JSON) alongside `socSkills`, `summary`, and `essentialSkillParts` without duplicating family names onto `TreeJobMeta` (`TreeJobMeta.g` remains the unit group's own name):

- **UK:** Read the `104` UK SOC 2020 3-digit minor groups (`'111`–`'926` in column B, trimmed display name in column A) from ASHE Table 14.7a (`~/amiunderpaid-data/ons/ashe/ashetable142026provisional/PROV - Occupation  SOC20 (4) Table 14.7a   Annual pay - Gross 2026.xlsx`, sheet `'All'`). Every UK unit group (`^\d{4}$`) maps via `soc.slice(0, 3)`.
- **US:** Read the `94` US SOC 2018 minor groups (`O_GROUP === 'minor'`, `OCC_CODE`, `OCC_TITLE`) from OEWS national (`~/amiunderpaid-data/bls/oews/oesm25nat/national_M2025_dl.xlsx`). `minorGroupCodeOf` maps each US code by `XX-XX00` (`soc.slice(0, 5) + '00'`) first against the OEWS minor codes and falls back to `XX-X000` (`soc.slice(0, 4) + '000'`), leaving only root/major umbrella codes (`00-0000`, `XX-0000`, never present in `tree.j`) unmapped.
- **Palette validation at import:** Check every non-umbrella SOC's minor-group code against both the extracted family names and `PATH_FAMILY_COLOURS` (`shared/utils/pathGroups.ts`), logging any missing family name or missing colour (which falls back to `'stone'`) during the import run rather than on user requests.

#### Scenario: UK and US imports build family docs and validate every minor group against the colour map

- **WHEN** `scripts/import-esco-skills.ts` runs for UK or `--usa`
- **THEN** it produces `uk-summary-esco-v1.2.1-families` with all `104` UK minor groups or `usa-summary-esco-v1.2.1-families` with all `94` US minor groups
- **AND** all `412` UK SOC units and all `1,088` non-major US job groups map to a minor group present in both the families doc and `PATH_FAMILY_COLOURS`, logging `0` unmapped codes and `0` stone fallbacks

#### Scenario: Missing colour in a future SOC revision falls back to stone and logs at import

- **WHEN** an import encounters a minor-group code absent from `PATH_FAMILY_COLOURS`
- **THEN** it logs the unmapped code in the import summary, `familyColourSeedOf` returns `PALETTE_HEX.stone` (`#57534e`), and runtime requests log nothing
