<!-- cspell:ignore ashe ashetable esco oesm oews PROV -->

## ADDED Requirements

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

## MODIFIED Requirements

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
