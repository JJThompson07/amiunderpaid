<!-- cspell:ignore esco isco oews -->

## ADDED Requirements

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
- **AND** when run with `--production` (with or without `--execute`), it queries `salary_benchmarks` read-only for the target country before building the payload, splits writes via `batchDocs` (`500` docs / `8 MiB`), and overwrites the deterministic `uk-<soc>-esco-v1.2.1` / `usa-<soc>-esco-v1.2.1` docs in place

## MODIFIED Requirements

### Requirement: Cached country-aware server skills read model

`server/utils/skills.ts` SHALL expose `getSocSkills(soc, options?)`, `getSocLinks(soc, options?)`, `getTransferFactorForSocs(fromSoc, toSoc, options?)`, and `getSocScoringContext(soc, options?)` reading `uk_soc_skills` and `usa_soc_skills` with bounded TTL caching (`SKILLS_CACHE_MAX_ENTRIES = 2000`). A CV score or job-links lookup MUST read only the job's doc (and, for CV scores, its country's summary doc), never a whole collection. Invalid codes MUST return `null` without querying Firestore, missing/empty profiles MUST yield `MIN_TRANSFER` (`0.1`), and Firestore errors MUST propagate uncached.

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

- **WHEN** `usAccountsActive` is `false` and `getSocSkills('15-1252')`, `getSocLinks('15-1252')`, or `getSocScoringContext('15-1252')` is called
- **THEN** `getSocSkills` and `getSocLinks` return `null` and `getSocScoringContext` gives no usable list (the general rating) without querying `usa_soc_skills`
- **AND** this is the only place skills lookups check the US switch, so skill suggestions, transfer factors, job links, and the CV score all follow it with no checks of their own

#### Scenario: Unrecognised SOC format returns null without hitting Firestore

- **WHEN** `getSocSkills('invalid')` or `getSocLinks('invalid')` is called
- **THEN** it returns `null` without querying Firestore

#### Scenario: Firestore read error propagates without caching

- **WHEN** Firestore rejects during `getSocSkills('15-1252')`, `getSocLinks('15-1252')`, or `getSocScoringContext('15-1252')`
- **THEN** the error propagates, nothing is cached, and a subsequent call retries Firestore

#### Scenario: Cached job-links helper returns stored links and pay metadata from the shared cache

- **WHEN** `getSocLinks('2134')` or `getSocLinks('15-1252')` is called
- **THEN** it delegates to `getSocSkills`, returning `{ soc, country, title, nationalPay, payYear, skillLevel, isUmbrella, links }` (defaulting `links` to `[]` and `nationalPay`/`payYear` to `null` on pre-6a docs) and reusing the `2000`-entry 6-hour TTL cache without issuing a second Firestore read
