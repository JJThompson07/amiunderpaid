<!-- cspell:ignore esco isco onet usdol -->

## ADDED Requirements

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

## RENAMED Requirements

- FROM: `### Requirement: Cached UK-only server skills read model`
- TO: `### Requirement: Cached country-aware server skills read model`

## MODIFIED Requirements

### Requirement: Versioned Firestore dataset collections with deterministic IDs and safety gates

The ESCO skills taxonomy, UK SOC 2020 profiles, and US 2018 SOC profiles MUST live in separate collections (`esco_skills`, `uk_soc_skills`, `usa_soc_skills`) with deterministic versioned IDs (`esco-v1.2.1-<skillId>`, `uk-<soc>-esco-v1.2.1`, `usa-<soc>-esco-v1.2.1`). `scripts/import-esco-skills.ts` MUST support UK (default) and US (`--usa`) imports, default to a read-only dry run, require `--execute` with `--emulator` or `--production`, enforce emulator/production target guards before writing, and split batches by count (`500`) and size (`8 MiB`).

#### Scenario: A US code has no skills while the US switch is off

- **WHEN** `usAccountsActive` is `false` and `getSocSkills('15-1252')` or `getSocScoringContext('15-1252')` is called
- **THEN** `getSocSkills` returns `null` and `getSocScoringContext` gives no usable list (the general rating) without querying `usa_soc_skills`
- **AND** this is the only place skills lookups check the US switch, so skill suggestions, transfer factors and the CV score follow it with no checks of their own

#### Scenario: Default invocation performs a dry run without writing to Firestore

- **WHEN** `scripts/import-esco-skills.ts` is executed without `--execute`
- **THEN** it builds and validates all 13,939 `esco_skills` records and 412 `uk_soc_skills` records, prints summary counts and the label report (what each ignored label removes, and the join counts with and without the ignore list), and performs zero Firestore writes

#### Scenario: Emulator mode refuses non-emulator targets before any write

- **WHEN** `scripts/import-esco-skills.ts --emulator --execute` (with or without `--usa`) runs without `FIRESTORE_EMULATOR_HOST` or without a `demo-` project ID
- **THEN** it exits non-zero before initializing a batch or writing any document

#### Scenario: Deterministic IDs overwrite idempotently on re-import

- **WHEN** the UK or US import executes twice for ESCO `v1.2.1`
- **THEN** documents are written under `esco-v1.2.1-<skillId>`, `uk-<soc>-esco-v1.2.1`, and `usa-<soc>-esco-v1.2.1`, preserving exact document counts (`13,939`, `412`, and `1,111`) without creating duplicates

### Requirement: Cached country-aware server skills read model

`server/utils/skills.ts` SHALL expose `getSocSkills(soc, options?)`, `getTransferFactorForSocs(fromSoc, toSoc, options?)`, and `getSocScoringContext(soc, options?)` reading `uk_soc_skills` and `usa_soc_skills` with bounded TTL caching (`SKILLS_CACHE_MAX_ENTRIES = 2000`) and per-country scoring catalogues (`${country}:${version}`). Invalid codes MUST return `null` without querying Firestore,, missing/empty profiles MUST yield `MIN_TRANSFER` (`0.1`), and Firestore errors MUST propagate uncached.

#### Scenario: Same SOC code returns maximum transfer factor without redundant overlap loss

- **WHEN** `getTransferFactorForSocs('2134', '2134')` or `getTransferFactorForSocs('15-1252', '15-1252')` is called for a valid SOC code
- **THEN** it returns `0.5` (`MAX_TRANSFER`) without querying Firestore

#### Scenario: Cross-country and US-to-US transfer factors use ESCO skill overlap

- **WHEN** `getTransferFactorForSocs('15-1252', '15-1253')` or `getTransferFactorForSocs('2134', '15-1252')` is called
- **THEN** `getSocSkills` loads each unit from its country's collection (`usa_soc_skills` / `uk_soc_skills`) and returns `transferFactorBetween(from.skills, to.skills)` (`0.1`–`0.5`)

#### Scenario: Scoring catalogue isolates UK and US medians and close neighbours

- **WHEN** `getSocScoringContext('15-1252')` and `getSocScoringContext(null, { country: 'usa' })` run after UK catalogues have been loaded
- **THEN** US scoring reads `usa_soc_skills` into its own `usa:v1.2.1` catalogue, computes `neighbourSkills` and `medianCoreSkillCount` solely from US units, and leaves the UK catalogue and `uk:v1.2.1` median unchanged

#### Scenario: Unrecognised SOC format returns null without hitting Firestore

- **WHEN** `getSocSkills('invalid')` is called
- **THEN** it returns `null` without querying Firestore

#### Scenario: Firestore read error propagates without caching

- **WHEN** Firestore rejects during `getSocSkills('15-1252')` or `getSocScoringContext('15-1252')`
- **THEN** the error propagates, nothing is cached, and a subsequent call retries Firestore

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
