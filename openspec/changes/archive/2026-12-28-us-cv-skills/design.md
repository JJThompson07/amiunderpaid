<!-- cspell:ignore esco isco onet usdol -->

# Design: US CV Skills (Phase 10c)

## Context

Phase 2c (`skills-data-import`) imported ESCO v1.2.1 into `esco_skills` (`13,939` docs) and `uk_soc_skills` (`412` UK SOC 2020 unit groups), with shared scoring primitives in `shared/utils/skills.ts` and cached server lookups in `server/utils/skills.ts`. Phase 10a (`us-accounts-profile`) enabled US consumer profiles and career profile validation against `usa_job_groups` (2018 SOC `^\d{2}-\d{4}$`), leaving US skills lookups stubbed to `'general'` CV scoring and `MIN_TRANSFER` (`0.1`) between distinct US roles until 10c.

Verified local input files (untracked in `~/amiunderpaid-data/`, measured 27–28 Dec 2026):

- `~/amiunderpaid-data/onet/esco-crosswalk-2026-12-27/ONET_Occupations_0_updated.csv`: 16-line metadata block followed by header `O*NET Id, O*NET Title, O*NET Description, ESCO or ISCO URI, ESCO or ISCO Title, ESCO or ISCO Description, Type of Match`, with `4,253` rows (`exactMatch: 498`, `closeMatch: 1,432`, `narrowMatch: 227`, `broadMatch: 2,053`, `exactISCO: 43`). All `43` `exactISCO` rows point to ISCO URIs (`http://data.europa.eu/esco/isco/C...`) rather than ESCO occupations, and every SOC carrying `exactISCO` also has occupation matches. Three non-`exactISCO` rows reference ESCO v1.1.0 URIs absent from ESCO v1.2.1 (`46d0568d-7415-4643-94aa-89d2470fbe3c` on `21-1094.00` and `43-4111.00`, and `81309031-dad2-4a7a-bde6-7f6e518f89ff` on `31-1121.00`).
- `~/amiunderpaid-data/onet/crosswalks-2026-12-27/2019_to_SOC_Crosswalk.xlsx`: sheet `O-NET-SOC 2019 Occupation Listi`, header on row 4 (`O*NET-SOC 2019 Code`, `O*NET-SOC 2019 Title`, `2018 SOC Code`, `2018 SOC Title`), `1,016` mappings covering 100% of `O*NET Id`s in the crosswalk (`68` 2018 SOCs combine multiple linked O\*NET-SOC 2019 codes).
- `~/amiunderpaid-data/esco/v1.2.1/`: `occupations_en.csv`, `occupationSkillRelations_en.csv`, `skills_en.csv`.
- Production `usa_job_groups` (also in `.emulator-seed/usa_job_groups.ndjson`): `1,111` groups — `802` detailed (`763` linked, `39` unlinked mostly "All Other" or OEWS-consolidated) and `309` broad/minor/major/all-occupations groups (`1` `00-0000`, `22` major, `83` minor, `203` broad). Note that `47` of the `810` crosswalk-linked 2018 SOC codes are not doc IDs in `usa_job_groups` because BLS OEWS aggregates them (e.g. `13-1021`/`13-1023` → `13-1020`, `13-2022`/`13-2023` → `13-2020`, `21-1011`/`21-1014` → `21-1018`, `31-1121`/`31-1122` → `31-1120`).

## Goals / Non-Goals

**Goals:**

- Generalize existing 2c primitives (`shared/utils/skills.ts`, `server/utils/skills.ts`, `scripts/career-map/sources.ts`, `scripts/import-esco-skills.ts`) so UK and US share one code path without duplicating `getUk…`/`getUs…` functions.
- Store US 2018 SOC ESCO skill profiles in dedicated `usa_soc_skills` with deterministic `usa-<soc>-esco-v1.2.1` IDs and server-only security rules.
- Keep UK scores and UK close neighbours unchanged: the same neighbour rule and median, worked out at import instead of on each cold instance.
- A CV score reads 2 small docs (the job's and its country's summary), never a whole skills collection (Josh, 28 Dec 2026).
- Attribute O\*NET® (USDOL/ETA, CC BY 4.0) and ESCO on `/data-sources#onet-crosswalk` behind `consumerAccountsEnabled && usAccountsEnabled`.

**Non-Goals:**

- O\*NET's own skills list, O\*NET software/technology skills, or O\*NET Job Zones.
- Runtime embeddings or vector search.
- US live jobs (10d) or dollar credits (10e).
- Changing `/privacy-policy` (zero new personal data or processors).

## Architecture Layer by Layer

### Layer 1: Shared Skills Primitives (`shared/utils/skills.ts`)

1. **Collections & Country Lookup:**
   - Keep `ESCO_VERSION = 'v1.2.1'`, `ESCO_SKILLS_COLLECTION = 'esco_skills'`, `UK_SOC_SKILLS_COLLECTION = 'uk_soc_skills'`.
   - Add `USA_SOC_SKILLS_COLLECTION = 'usa_soc_skills'`, `SOC_SKILLS_COLLECTIONS: Record<ConsumerCountry, string> = { uk: UK_SOC_SKILLS_COLLECTION, usa: USA_SOC_SKILLS_COLLECTION }`, and `socSkillsCollectionFor(country: ConsumerCountry): string`.
   - Import `type ConsumerCountry` and `socCountryOf` from `./consumerAccount` (relative import, zero aliases per `CODE_STANDARDS.md` §8).
2. **Generalized Deterministic Doc IDs:**
   - Replace `ukSocSkillsDocId` with `socSkillsDocId(soc: string, version = ESCO_VERSION): string`:
     - Calls `socCountryOf(soc)`; throws `Invalid SOC unit code: "${soc}"` when `null`.
     - Calls `checkVersion(version)`.
     - Returns `` `${country}-${soc}-esco-${version}` `` (`uk-2134-esco-v1.2.1` or `usa-15-1252-esco-v1.2.1`).
     - Prefixing with `uk-` vs `usa-` guarantees zero cache key collision across countries.
3. **Shared Document Type:**
   - `CrosswalkMatchTier = 'exactMatch' | 'closeMatch' | 'narrowMatch' | 'broadMatch'`
   - `SocSkillJoinMethod = 'title' | 'isco-fallback' | 'crosswalk-close' | 'crosswalk-broad' | 'group-fallback'`
   - Generalize `SocSkillsDoc`:
     - `country: ConsumerCountry` (replaces `'uk'`)
     - `matchTiers?: CrosswalkMatchTier[]` (recorded on `'crosswalk-close'` / `'crosswalk-broad'` docs)
     - All other fields (`escoVersion`, `soc`, `title`, `major`, `skillLevel`, `method`, `matchedShare`, `coreSkillCount`, `occupations`, `skills`, `importedAt`) remain identical. On US docs, `skillLevel` is `0` (UK SOC skill levels do not apply; Job Zones are out of scope), `occupations` holds sorted linked ESCO occupation preferred labels for crosswalk-linked docs or sorted donor 2018 SOC codes for `'group-fallback'`.

4. **Scoring view worked out at import (shared by both countries' imports):**
   - `SocSkillsDoc` gains `neighbourSkills: SocNeighbourSkill[]` (`{ skillId, label, weight }`, highest weight first, at most `JOB_SKILLS_NEIGHBOUR_MAX`).
   - Move `JOB_SKILLS_NEIGHBOUR_MAX = 40` from `server/utils/cv/scoreVersion.ts` to `shared/utils/skills.ts`, so the import and the score use one constant.
   - Add `neighbourSkillsFor(unit, units)`: the rule now in `getUkSocScoringContext`, moved here unchanged (other units in the same country with overlap `>= CLOSE_OVERLAP`, skills the unit doesn't list, each at its highest weight, sorted by weight then id), capped at `JOB_SKILLS_NEIGHBOUR_MAX`.
   - Add `medianCoreSkillCountOf(units)` (the median essential count over units with `>= 5` essential skills) and a summary doc type `SocSkillsSummaryDoc { country, escoVersion, medianCoreSkillCount, unitCount, importedAt }` at id `socSkillsSummaryDocId(country, version)` = `` `${country}-summary-esco-${version}` `` in the country's own collection.

### Layer 2: Offline Crosswalk Join & Import (`scripts/career-map/sources.ts`, `scripts/career-map/onet.ts`, `scripts/import-esco-skills.ts`)

1. **Shared ESCO Readers (`scripts/career-map/sources.ts`):**
   - Extract `loadEscoBase(ignoredLabels)` reading `occupations_en.csv`, `occupationSkillRelations_en.csv`, `skills_en.csv` and building `skillLabels`, and have `loadSkillsSources()` reuse it.
   - Add `ONET_SOURCE_FILES`: `crosswalk: join(DATA, 'onet/esco-crosswalk-2026-12-27/ONET_Occupations_0_updated.csv')` and `soc2019To2018: join(DATA, 'onet/crosswalks-2026-12-27/2019_to_SOC_Crosswalk.xlsx')`.
2. **New Module Justification (`scripts/career-map/onet.ts`):**
   - `scripts/career-map/map.ts` (544 lines) and `scripts/career-map/sources.ts` (243 lines) already implement the UK ONS coding index, ISCO-08 join, semantic embeddings, and career ladder/branch test. Adding O\*NET CSV metadata parsing, `2019_to_SOC_Crosswalk.xlsx` mapping, crosswalk tier selection, and SOC 2018 wider-group fallback in `scripts/career-map/onet.ts` (~200 lines) keeps each module small and single-purpose while reusing `csvObjects`, `occupationSkills`, `occupationEssentials`, `loadEscoBase`, `CORE_WEIGHT`, `skillImportanceOf`, and `socSkillsDocId` via relative imports.
3. **Crosswalk Join & Fallback Rules (`scripts/career-map/onet.ts`):**
   - `parseOnetCrosswalkCsv(text)`: locates the header line starting with `O*NET Id,` (skipping the 16-line metadata block) and parses via `csvObjects`.
   - `onetToSoc2018Map(rows)`: reads `O*NET-SOC 2019 Code` (col 0) → `2018 SOC Code` (col 2) from `2019_to_SOC_Crosswalk.xlsx` starting past the header row.
   - `buildCrosswalkSocProfiles(links, onetToSoc, escoOccupations, relations)`:
     - Tracks `skippedExactIsco` (`Type of Match === 'exactISCO'`) and `skippedMissingUris` (URI not in `escoOccupations`).
     - Groups remaining valid links by 2018 SOC (`onetToSoc.get(onetId)`), throwing if an O\*NET ID in the crosswalk has no 2018 SOC mapping.
     - For each 2018 SOC: if any link is in `['exactMatch', 'closeMatch', 'narrowMatch']`, selects deduplicated ESCO occupation URIs from that set (`method: 'crosswalk-close'`); otherwise selects deduplicated URIs from `broadMatch` (`method: 'crosswalk-broad'`). Records sorted `matchTiers`.
     - Computes each skill's `weight` and `essentialShare` averaged equally (`1 / uris.length`) over the selected ESCO occupations using `occupationSkills` and `occupationEssentials` from `./map`.
   - `buildUsGroupProfiles(groups, linkedProfiles)`:
     - `groups` are the `1,111` `usa_job_groups` (`{ soc, title }`).
     - Uses all `810` linked 2018 SOC profiles (including the `47` OEWS-split SOCs not present as keys in `usa_job_groups`) as the donor pool so OEWS-consolidated codes (`13-1020`, `13-2020`, `31-1120`, etc.) borrow from the 2018 SOCs they combine. A consolidated code that doesn't end in `0` (`21-1018`) borrows from its whole broad group (`21-101`), not only the codes it combines.
     - For any group without a direct link (`39` unlinked detailed + `309` broad/minor/major/all-occupations): searches donor SOCs matching the closest non-empty ancestor prefix (`XX-XXX` broad for non-major/non-minor codes, then `XX-X` minor for non-major codes, then `XX-` major; `00-0000` has `[]` prefixes). Keeps only the skills listed by at least half of the donors (`DONOR_SHARE = 0.5`, the 10c decision's "skills shared across the jobs in the same wider group"; a union would give every broad and major group most of its sector's skills and swell the docs), then averages their `weight` and `essentialShare` equally (`1 / donors.length`) over all donors, recording `method: 'group-fallback'` and `occupations: donors.sort()`.
     - Note: `00-0000` ("All Occupations") gets `donors: []`, `skills: new Map()`, `essential: new Map()`, `matchedShare: 0`.
4. **Extended Import CLI (`scripts/import-esco-skills.ts` + `package.json`):**
   - Both the UK and the `--usa` payloads add each doc's `neighbourSkills` (`neighbourSkillsFor` over that country's units) and one summary doc (`medianCoreSkillCountOf`), in the same write. The UK collection is re-imported after merge to gain them (task 8.2); its `skills` are unchanged.
   - `parseImportFlags`: accepts optional `--usa` alongside `--execute`, `--emulator`, `--production`.
   - Extract shared `toSocSkillEntries(skillsMap, essentialMap, skillsByUri, labelContext)` and `validateDocSize(doc)` so UK `buildImportPayload` and US `buildUsImportPayload` share identical rounding (`DECIMALS = 1e6`), `skillImportanceOf`, sorting, invariant checks, and `MAX_DOC_BYTES` (`900 KiB`) enforcement.
   - Dry run (`pnpm import:esco:usa`) reads `.emulator-seed/usa_job_groups.ndjson` (throwing a clear `pnpm seed:pull` message if missing) with zero Firestore calls, prints exact crosswalk & coverage statistics (`4,253` links, `43` `exactISCO` skipped, `3` missing v1.2.1 URIs skipped, `810` linked 2018 SOCs = `711` close + `99` broad, `1,111` `usa_job_groups` = `668` `crosswalk-close` + `95` `crosswalk-broad` + `348` `group-fallback`, usable `>= 5` essential count, zero-skill groups `00-0000`) and sample docs (`15-1252`, `19-1099`, `15-1250`, `11-0000`).
   - `--emulator --execute` uses `usa_job_groups.ndjson` and writes `usa_soc_skills` via `writeDocs`/`batchDocs`.
   - `pnpm import:esco:usa:production` without `--execute` is a read-only dry run against production: it reads live `usa_job_groups` (no writes) and prints the same summary, so the preview is of exactly what `--execute` would write.
   - `--production --execute` reads live `usa_job_groups` docs (`db.collection('usa_job_groups').get()`) so it matches production `usa_job_groups` 1:1, builds `usa_soc_skills` (sizes as the dry run reports them), and writes `usa_soc_skills` (leaving `esco_skills` untouched).

### Layer 3: Country-Aware Server Read Model & Callers

1. **`server/utils/skills.ts`:**
   - Generalize `getUkSocSkills` → `getSocSkills(soc, options?)`:
     - Uses `socCountryOf(soc)`: returns `null` without querying Firestore if `null`.
     - Reads `socSkillsCollectionFor(country)` (`uk_soc_skills` or `usa_soc_skills`) doc `socSkillsDocId(soc, version)`.
     - Caches in `cache` (bump `SKILLS_CACHE_MAX_ENTRIES` from `500` to `2000`). Firestore errors throw uncached.
   - `getTransferFactorForSocs(fromSoc, toSoc, options?)`:
     - Same valid code (`fromSoc === toSoc && isAnySocCode(fromSoc)`): returns `MAX_TRANSFER` (`0.5`).
     - Otherwise calls `getSocSkills(fromSoc, options)` and `getSocSkills(toSoc, options)`: works for UK↔UK, US↔US, and UK↔US because both collections store ESCO v1.2.1 `skillId`s. Missing/empty returns `MIN_TRANSFER` (`0.1`). Remove `"until 10c"` comment.
   - Generalize `UkSocScoringContext` / `getUkSocScoringContext` → `SocScoringContext` / `getSocScoringContext(soc, { country, version, now })`:
     - **No catalogue at runtime (Josh, 28 Dec 2026).** Today `loadCatalog`/`readCatalog` read the whole `uk_soc_skills` collection (`412` docs, `11.0 MB`, measured read-only 28 Dec 2026) on each cold instance and every 6 hours, only to find the job's close neighbours and the median. Both now come from the import:
       - the job's doc via `getSocSkills(soc)` (cached as today): `essential`/`desirable` from `skills` by `importance`, and `neighbourSkills` from its stored `neighbourSkills`;
       - the country's summary doc via `getSocSkillsSummary(country, version)` (the same TTL cache): `medianCoreSkillCount`. `country = socCountryOf(soc) ?? options.country ?? 'uk'`, so `soc: null` on a US account gets the US median.
       - `catalogCache`, `loadCatalog`, `readCatalog`, `clearScoringCatalogCache` and the catalogue `singleFlight` are removed (callers and tests updated).
       - A missing summary doc (an unseeded emulator) falls back to `DEFAULT_MEDIAN_CORE_SKILLS`, as an empty catalogue does today, and a doc without `neighbourSkills` has none. A Firestore error throws, uncached, so no score is worked out against a list that didn't load.
2. **Callers:**
   - `server/utils/cv/scoreVersion.ts`: add optional `country?: ConsumerCountry` to `ScoreProfileArgs['account']`; call `getSocScoringContext(soc, { country: args.account.country })`.
   - `server/utils/cv/scoreReadWithAi.ts`: change `"You read a UK career profile"` → `"You read a career profile"`.
   - **The US switch is checked once, in `server/utils/skills.ts`.** While `usAccountsActive(useRuntimeConfig().public)` is false, `getSocSkills` returns `null` for a US code and `getSocScoringContext` treats it as having no usable list, without reading `usa_soc_skills`. Skill suggestions, transfer factors and the CV score all go through these two functions, so they follow the switch with no checks of their own. (CV roles accept US codes whatever the switch, through `isAnySocCode` in `shared/utils/cvConfirm.ts`, so the CV score needs the check too, not only the two endpoints.)
   - `server/api/account/skills/suggest.get.ts`: call `getSocSkills(soc)`; a `null` result is already `{ soc, skills: [], unavailable: true }`.
   - `server/api/account/cv/transfer-factors.post.ts`: unchanged apart from the renamed lookup it reaches through `getTransferFactorForSocs`.
   - **Caches confirmed unchanged:** `cv_skill_match_cache` (`server/utils/cv/scoreCache.ts`) keys on `sha256("${version}|${jobScope}|${skill}")` where UK (`\d{4}`) and US (`\d{2}-\d{4}`) scopes cannot collide and matched IDs are ESCO v1.2.1 UUIDs; `useConfirmedCvProfile` (`app/composables/useConfirmedCvProfile.ts`) keys on `soc` and `${soc}>${currentSoc}` which likewise cannot collide.

### Layer 4: Security Rules, Attribution, UI & Privacy

1. **Security Rules (`firestore.rules`, `tests/firestore.spec.ts`):**
   - Add `match /usa_soc_skills/{id} { allow read, write: if false; }` alongside `uk_soc_skills` and add `'usa_soc_skills'` to both server-only test suites in `tests/firestore.spec.ts`.
2. **Attribution (`app/pages/data-sources.vue`, `i18n/locales/{en-GB,en-US}/data-sources.json`, `cspell.config.json`):**
   - Add `{ id: 'onet-crosswalk', icon: Layers, href: 'https://www.onetcenter.org/crosswalks.html', modified: true, usAccounts: true }` under `usa` in `GROUPS` (shown only when `usAccountsOn` = `consumerAccountsEnabled && usAccountsEnabled`).
   - Add `sources.onet-crosswalk` (`heading`, `body`, `cadence`, `attribution`, `modified`) and `licence.onet` (rendered under `v-if="usAccountsOn"` inside `data-sources-licence` alongside a CC BY 4.0 link) in both `en-GB` and `en-US`, marking new wording with `[JOSH_WORDING: ...]` and writing `support{'@'}amiunderpaid.com` with `{'@'}`.
3. **UI & Privacy Policy:**
   - Verified `app/pages/account/score.vue`, `app/components/Account/CvScore/Checklist.vue`, `app/components/Account/CvScore/Areas.vue`, `app/components/Account/ConfirmProfileForm.vue`, `app/pages/account/profile.vue`, and `app/pages/account/reports/[id].vue` already handle `skillsRatingMode: 'soc_list'`, checklists, ESCO credit links, and US job groups without UK assumptions.
   - Verified `app/pages/privacy-policy.vue` and `i18n/locales/*/privacy-policy.json` need no updates (`usa_soc_skills` holds zero personal data, and no user data is sent to ESCO or USDOL/O\*NET).

## Risks / Trade-offs

- **Broad and "All Other" US groups with `< 5` essential skills:** groups whose donors share fewer than 5 essential skills fall back to the `'general'` rating (`hasUsableList: false`, US median target), and so do direct-linked jobs whose ESCO matches yield fewer than 5. Under the earlier union rule that was about `223` of the `348` fallback groups and `73` direct-linked ones; the `DONOR_SHARE` rule will change the first figure, and the dry run (task 7.1) reports both. Their remaining skills still serve overlap, transfer factors and skill suggestions.
- **Dependency on `.emulator-seed/usa_job_groups.ndjson` for dry run:** Keeping dry runs Firestore-free requires `.emulator-seed/usa_job_groups.ndjson` (already created by `pnpm seed:pull` and required by `pnpm dev`); `--production --execute` reads live `usa_job_groups` from production Firestore so production data never drifts.
- **Reads per score:** with the neighbours and median worked out at import, a CV score reads 2 docs (largest UK doc `173 KB` today, plus at most `40` neighbour entries) instead of a whole collection, so a collection's total size no longer matters at runtime. The dry run still reports the total and the largest doc. `batchDocs` still splits commits by `BATCH_BYTES` (`8 MiB`) and `BATCH_LIMIT` (`500`), and every doc is checked against `MAX_DOC_BYTES` (`900 KiB`).
