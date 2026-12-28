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

The ESCO skills taxonomy and UK SOC 2020 skill profiles MUST be stored in separate Firestore collections (`esco_skills` and `uk_soc_skills`) with deterministic code-based document IDs containing the ESCO version (`esco-v1.2.1-<skillId>` and `uk-<soc>-esco-v1.2.1`). `scripts/import-esco-skills.ts` MUST default to a read-only dry run that writes nothing, MUST require `--execute` paired with exactly one target flag (`--emulator` or `--production`), MUST verify `FIRESTORE_EMULATOR_HOST` and a `demo-` project ID before the first write under `--emulator`, and MUST refuse `--production` when `FIRESTORE_EMULATOR_HOST` is set or `FIREBASE_SERVICE_ACCOUNT_BASE64` is missing.

#### Scenario: Default invocation performs a dry run without writing to Firestore

- **WHEN** `scripts/import-esco-skills.ts` is executed without `--execute`
- **THEN** it builds and validates all 13,939 `esco_skills` records and 412 `uk_soc_skills` records, prints summary counts and the label report (what each ignored label removes, and the join counts with and without the ignore list), and performs zero Firestore writes

#### Scenario: Emulator mode refuses non-emulator targets before any write

- **WHEN** `scripts/import-esco-skills.ts --emulator --execute` runs without `FIRESTORE_EMULATOR_HOST` or without a `demo-` project ID
- **THEN** it exits non-zero before initializing a batch or writing any document

#### Scenario: Deterministic IDs overwrite idempotently on re-import

- **WHEN** the import executes twice for ESCO `v1.2.1`
- **THEN** documents are written under `esco-v1.2.1-<skillId>` and `uk-<soc>-esco-v1.2.1`, preserving exact document counts (`13,939` and `412`) without creating duplicates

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

`server/utils/skills.ts` SHALL expose `getUkSocSkills(soc)` and `getTransferFactorForSocs(fromSoc, toSoc)` reading `uk_soc_skills` (`country: 'uk'`, `escoVersion: 'v1.2.1'`) via the Firebase Admin SDK with bounded TTL caching. Invalid SOC codes MUST return `null` without querying Firestore, missing/empty profiles MUST yield `MIN_TRANSFER` (`0.1`) in `getTransferFactorForSocs`, and Firestore errors MUST propagate uncached.

#### Scenario: Same SOC code returns maximum transfer factor without redundant overlap loss

- **WHEN** `getTransferFactorForSocs('2134', '2134')` is called for a valid SOC code
- **THEN** it returns `0.5` (`MAX_TRANSFER`)

#### Scenario: Unrecognised SOC format returns null without hitting Firestore

- **WHEN** `getUkSocSkills('invalid')` is called
- **THEN** it returns `null` without querying Firestore

### Requirement: European Commission ESCO attribution and modification notice

While `consumerAccountsEnabled` is on, the site MUST display the required ESCO credit (`"This service uses the ESCO classification of the European Commission."`) together with a notice that Am I Underpaid has modified the classification by mapping ESCO v1.2.1 occupations onto UK SOC 2020 unit groups on `/data-sources#esco` (`app/pages/data-sources.vue`, sourced from `en-GB` and `en-US` `data-sources.json`) and in the `/data-sources` licences summary (`data-sources-licence`). Downstream features displaying ESCO-derived skills or career overlaps (`3a`, `3b`, `6a`, `8c`) SHALL link to `/data-sources#esco` or show the compact ESCO credit.

#### Scenario: Visitor views ESCO credit and modification notice on /data-sources

- **WHEN** a visitor opens `/data-sources` in either `en-GB` or `en-US` while `consumerAccountsEnabled` is on
- **THEN** `#esco` renders with `"This service uses the ESCO classification of the European Commission."`, states that it was modified to map ESCO v1.2.1 onto UK SOC 2020 unit groups, and links to `https://esco.ec.europa.eu/`
- **AND** `data-sources-licence` summarises the ESCO classification licence alongside OGL v3.0

#### Scenario: ESCO credit is hidden while the switch is off

- **WHEN** a visitor opens `/data-sources` while `consumerAccountsEnabled` is off
- **THEN** neither `#esco` nor the ESCO sentence in `data-sources-licence` renders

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
