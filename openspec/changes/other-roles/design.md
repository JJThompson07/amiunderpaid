<!-- cspell:ignore esco isco oews onet Payband thecodingindexexcel -->

# Design: Other Roles for You (Phase 6a+)

## Context

Phase **6a** (`job-links`) added precomputed within-country `links` (up to `10` closest jobs at `overlap >= 0.1`), `nationalPay`, `payYear`, and `isUmbrella` (`302` US umbrella groups) to `uk_soc_skills` (`412` units + summary) and `usa_soc_skills` (`1,111` groups + summary), exposed via `getSocLinks(soc)` in `server/utils/skills.ts`. Meanwhile, CV scoring (`cv-score`) stores `matchedSkillId` (ESCO skill ID) and `shownInExperience` per user skill inside `scoringRead.skills` on the latest scored `cv_versions` doc. Phase **6a+** (`other-roles`) pairs per-title ESCO skills on those linked groups with the user's CV skills (or their own group's skills before a CV score exists) and regional typical pay where they work, without calling Reed/Jooble from `/account` (`CODE_STANDARDS.md` §9.9) or scanning collections on requests (`CODE_STANDARDS.md` §7).

Verified baseline facts (checked 28 Dec 2026 against `.emulator-seed/` and `~/amiunderpaid-data/`):

- **UK coding index (`soc2020volume2thecodingindexexcel03122025.xlsx` vs `job_titles`):**
  - `job_titles` (`29,239` docs) was loaded by `server/api/admin/parse-coding-index.post.ts` from `INDEXOCC` (col I, inverted such as `"Accountant, bank"` and `"Analyst, business"`, including `228` `}}}}` ditto rows).
  - `scripts/career-map/sources.ts` (`loadSkillsSources`) reads the exact same workbook's `"SOC2020 coding index"` sheet and already reads **Column V (`INDEXOCC-natural_word_order`)** (`32,142` rows, `29,008` unique `(soc, title)` entries), where `"Analyst, business"` is already `"Business analyst"` and `"Accountant, chief, group"` is `"Group chief accountant"`.
  - Filtering non-titles (`A`, `A1`–`A7`, `B1`–`B5`, `C1`–`C4`, `D1`–`D4`, `T1`, `T2A`, `T2B`, `Band 0`–`6`, `Grade 1`–`13`, `Payband 1`–`4`, `1 technician`–`2b technician`, `Higher (d) executive officer`, pure uppercase acronyms `AA`/`AB`/`HEO`/`KP`/`CEO`) leaves **`28,810`** unique cleaned `(soc, title)` entries across all `412` SOCs (`0` SOCs left empty).
  - `semanticTitleMatcher` (`>= 0.85`) matches **`6,441`** titles across **`397`** SOCs, collapsing into **`2,466`** ESCO-occupation groups (avg `6.2` per matched SOC, max `39` in `5449`, `17` in `2134`).
  - **`15` UK SOCs** (`1253`, `1258`, `2435`, `3116`, `3543`, `4124`, `4151`, `4214`, `5245`, `5443`, `6117`, `6134`, `7123`, `9233`, `9262`) have `0` title matches (`method: 'isco-fallback'`), and **`145` link targets** across `uk_soc_skills` point to them.
- **US titles & skills (`usa_soc_skills`):**
  - `usa_soc_skills` has `302` umbrella codes (`isUmbrella: true`, `titleGroups: []` since neither BLS nor O\*NET assigns titles to aggregate codes) and `809` leaf codes (`763` crosswalk-linked — `570` with `2`–`19` ESCO occupations, `193` with `1` — plus `46` `group-fallback`).
  - `~/amiunderpaid-data/bls/` currently holds `employment-projections/` and `oews/`, and does **not** yet hold `soc_2018_direct_match_title_file.xlsx`. Downloading it from `https://www.bls.gov/soc/2018/` is a §10 pre-flight step before running `--usa`.
- **No-link jobs:** `24` UK docs and `59` US docs have `links: []`.

## Goals / Non-Goals

**Goals:**

- Keep request paths fast and bounded (`CODE_STANDARDS.md` §7): `0` Firestore reads when caches are warm; when cold, `1` read for the user's `SocSkillsDoc`, `1` batched `db.getAll` for up to `10` linked `SocSkillsDoc`s, `1` subcollection read for latest `cv_versions`, and regional pay lookups **only for the distinct groups in the top `5`** (at most `5` groups, reusing `baselines.ts`'s cache).
- Reuse existing modules everywhere (`overlap`, `skillWeightMap`, `getSocLinks`, `typicalPayFor`, `typicalPayForUs`, `buildConsumerJobsRoute`, `scripts/import-esco-skills.ts`).
- Store US titles as `titleGroups` on `usa_soc_skills`, as UK titles are on `uk_soc_skills` (no raw title collection: nothing would read it).

**Non-Goals:**

- Building the 6b career tree, `"See where these roles lead"` link, `"similar move vs big career change"` toggle, filters, or AI/credit steps.
- Calling Reed or Jooble from `/account`.

## Decisions & Architecture Layer by Layer

### 1. Title Data, Clean-Up & US Source Selection

#### UK Title Source & Clean-Up

- **Source confirmation:** `scripts/career-map/sources.ts` reads `soc2020volume2thecodingindexexcel03122025.xlsx` (`INDEXOCC-natural_word_order`), the exact ONS SOC 2020 coding index that `server/api/admin/parse-coding-index.post.ts` uploaded into `job_titles` (from `INDEXOCC`). Using `sources.index.entries` gives natural word order directly (`"Analyst, business"` → `"Business analyst"`) without risking mis-un-inverting natural commas like `"Registrar of births, deaths and marriages"`.
- **Pure `cleanRoleTitle(raw: string): string | null` (`shared/utils/skills.ts`):**
  1. Collapse whitespace and trim.
  2. No re-ordering: both sources arrive in natural word order.
  3. Drop non-titles: length `< 2`, civil service/pay grades and bands (`/^(?:[A-Z]{1,4}\d+[A-Z]?|Band\s+\d+[a-z]?|Grade\s+\d+|Payband\s+\d+|\d+[a-z]?\s+technician)$/i`), footnote markers (`/\([a-z]\)/i`, e.g. `Higher (d) executive officer`), and pure uppercase codes with no lowercase letters (`/^[A-Z0-9()./\-\s]+$/`, e.g. `A`, `AA`, `AB`, `HEO`, `KP`, `CEO` — every corresponding SOC already holds the spelled-out title such as `"Chief executive officer"`).
  4. Deduplicate case-insensitively per SOC.
- **Per-title skills & unmatched handling:**
  - Keep per-title `semanticTitleMatcher` matches (`>= 0.85`), grouping titles in each SOC by their sorted matched ESCO occupation URI set (`occKey`). For each collapsed `SocTitleGroup`, compute skill `essentialShare` and `importance` (`skillImportanceOf`) across its matched ESCO occupation(s) using `occupationSkills` and `occupationEssentials`, storing `essentialSkillIds` and `desirableSkillIds`. Order `titles` inside each group (`pickDisplayTitles`) preferring exact match to an ESCO occupation's `preferredLabel`, then highest word overlap with the ESCO label, then shorter length.
  - **What unmatched titles get:**
    - When a SOC has `>= 1` ESCO-matched `titleGroups` (`397` UK SOCs): exclude unmatched coding-index synonyms from `titleGroups` so a diluted union-skill bucket cannot outrank specific ESCO-matched roles on `matchedSkillCount`.
    - When a SOC has `0` matched `titleGroups` (`15` UK `isco-fallback` SOCs, provided `doc.skills.length > 0`): collapse its cleaned titles into **one** fallback `SocTitleGroup` (`{ titles }`, with `essentialSkillIds` and `desirableSkillIds` omitted), ordered closest-to-`doc.title` first (e.g. `"Finance officer"`, `"Sales administrator"`, `"Project coordinator"`). At runtime, missing skill arrays tell `rankOtherRoles` to use the group's own `doc.skills`.

#### US Title Source Comparison & Recommendation

| Criterion           | BLS 2018 SOC Direct Match Title File (`soc_2018_direct_match_title_file.xlsx`)                      | O\*NET Alternate Titles / Sample of Reported Titles                                                                   |
| ------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Licence**         | **Public domain** (US Federal Government, 17 U.S.C. § 105); no attribution or change-log conditions | **CC BY 4.0** (USDOL/ETA); requires attribution, licence link, and "edits or additions" disclosure on `/data-sources` |
| **SOC keying**      | Directly keyed 1-to-1 to **6-digit detailed 2018 SOC** (`^\d{2}-\d{4}$`), matching `usa_job_groups` | Keyed to **8-digit O\*NET-SOC** (`XX-XXXX.XX`), requiring `2019_to_SOC_Crosswalk.xlsx` mapping & deduplication        |
| **Title quality**   | Curated official illustrative/direct-match titles; minimal noise                                    | Large raw write-in / employer-title tables including slang, abbreviations, and duplicates                             |
| **Decision status** | Explicitly chosen in `6a+ decisions (Josh, 28 Dec 2026)`                                            | Alternative compared during planning                                                                                  |

- **Recommendation:** Use **BLS's 2018 SOC Direct Match Title File** (`~/amiunderpaid-data/bls/soc_2018_direct_match_title_file.xlsx`), read at import only; its titles are stored as `titleGroups` on `usa_soc_skills`.
- **How US titles get skills:**
  - Read `soc_2018_direct_match_title_file.xlsx` in `scripts/career-map/sources.ts` (`loadBlsDirectMatchTitles`), cleaning titles with `cleanRoleTitle`. (Note: verify in §10 pre-flight whether any of the `7` OEWS-consolidated `XX-XXX0` leaf codes receive sub-code titles such as `13-1021`→`13-1020`, mapping them to their `usa_job_groups` parent when `XX-XXXX` is absent and `XX-XXX0` exists.)
  - For each detailed/leaf US SOC (`!isUmbrella`), embed its cleaned BLS titles and match each title via `semanticTitleMatcher` (cosine `>= 0.85`) against the ESCO occupations linked to that 2018 SOC by `scripts/career-map/onet.ts` (`crosswalk-close` / `crosswalk-broad`, falling back to those occupations' ISCO-08 groups if needed). Collapse titles sharing an ESCO occupation into `titleGroups` (`essentialSkillIds` + `desirableSkillIds`), and for any leaf SOC with `0` title matches (such as the `46` `group-fallback` SOCs) fall back to one `{ titles }` group using `doc.skills` when `doc.skills.length > 0`.
  - **US umbrella groups (`isUmbrella: true`, `302` codes):** store `titleGroups: []`. Because 6a already gave umbrella groups outgoing `links` to concrete leaf jobs, a user holding an umbrella group with links (`15-1250`, `15-1200`, etc.) sees `5` concrete leaf titles ranked by their CV skills (or their umbrella group's `group-fallback` `doc.skills`). Only an umbrella group with `links: []` (such as `00-0000`) shows the `no_links` empty state.

### 2. Storage Shape & Doc-Size Impact (`shared/utils/skills.ts`)

- Add `SocTitleGroup`:
  ```ts
  export type SocTitleGroup = {
    titles: string[];
    essentialSkillIds?: string[];
    desirableSkillIds?: string[];
  };
  ```
- Add `titleGroups?: SocTitleGroup[]` onto `SocSkillsDoc` (backward-compatible when reading pre-6a+ docs).
- **Doc-size impact:**
  - **UK (`412` unit docs):** adding `titleGroups` (`2,466` matched groups + `15` fallback groups) adds `~4.78 MB` total (`~12.0 MB` → `~16.8 MB`), largest doc `199 KB` (`2129`), `22%` of `MAX_DOC_BYTES` (`900 KiB`). Writes fit in `3` batches under `BATCH_BYTES = 8 MiB`.
  - **US (`1,111` group docs):** `302` umbrella docs add `0` bytes; `809` leaf docs average `2`–`3` ESCO occupations (`max 19`), well under `900 KiB` (verified by `withScoringView`'s `MAX_DOC_BYTES` check and reported in dry run).

### 3. Pure Ranking Function (`shared/utils/skills.ts`)

- Constants & function: `OTHER_ROLES_MAX = 5`, `OTHER_ROLES_MAX_PER_GROUP = 2`, `titleGroupWeightMap(group, fallbackWeights)`, `rankOtherRoles(input)`:
  1. **User weights:**
     - **Known limit:** the CV score's AI read matches CV skills only against the user's own job's core, desirable and neighbour skills (`jobSkillsOf` in `server/utils/cv/scoreVersion.ts`), so `"Uses N of your skills"` counts those. Because neighbour skills come from close jobs (overlap `>= 0.3`), they cover most of what linked titles share; a CV skill unrelated to the current job isn't counted. Widening the read is out of scope.
     - If `cvSkills` has `>= 1` non-null `matchedSkillId`: build `cvSkillIds` (unique ESCO skill IDs) and `userCvWeights` mapping each unique ID to `shownInExperience === false ? OPTIONAL_WEIGHT : ESSENTIAL_WEIGHT` (reusing existing constants).
     - Otherwise: `cvSkillIds = null`, `userWeights = skillWeightMap(userGroupSkills)`.
  2. **Score each `SocTitleGroup` across the linked groups (`links`):**
     - Build `titleWeights = titleGroupWeightMap(tg, skillWeightMap(group.groupSkills))`.
     - Display title: first non-empty entry in `tg.titles` differing case-insensitively from `excludeTitle` (the user's own `jobTitle`), else `tg.titles[0]`. Deduplicate display titles across candidates (keeping highest-ranked).
     - If `cvSkillIds !== null`: `matchedSkillCount` = count of `id` in `cvSkillIds` present in `titleWeights`; `overlapScore = overlap(userCvWeights, titleWeights)`. If `matchedSkillCount === 0` for **all** candidates, switch cleanly to `userGroupWeights` and set `matchedSkillCount = null`. Otherwise keep `matchedSkillCount > 0` first and `0` as `null`.
     - If `cvSkillIds === null`: `matchedSkillCount = null`, `overlapScore = overlap(userGroupWeights, titleWeights)`.
  3. **Sort & tie-break:**
     `(b.matchedSkillCount ?? 0) - (a.matchedSkillCount ?? 0)` → `b.overlapScore - a.overlapScore` → `b.linkOverlap - a.linkOverlap` → `a.soc.localeCompare(b.soc)` → `a.title.localeCompare(b.title)`.
  4. **Group diversity spread (`OTHER_ROLES_MAX_PER_GROUP = 2`):**
     - Pass 1: take highest-ranked candidates where `(countForSoc.get(soc) ?? 0) < 2`, up to `5`.
     - Pass 2: only if `< 5` roles were collected (e.g. a job with only `1`–`2` linked groups), fill remaining slots up to `5` from unused `SocTitleGroup`s in rank order.

### 4. Server Read Path, Regional Pay & Endpoint (`GET /api/account/other-roles`)

- **Request flow (`server/utils/consumer/otherRoles.ts`):**
  1. Guards in `server/api/account/other-roles.get.ts`: `requireConsumerAccountsEnabled()`, `await limitConsumerByIp(event, 'otherRolesRead')` (`60/min`), `await requireConsumer(event)`, `getConsumerAccount(uid)`, `setResponseHeader(event, 'Cache-Control', 'private, no-store')`.
  2. Early returns:
     - `!account.socCode` → `{ status: 'missing_job_group' }`.
     - `account.country === 'usa' && !usAccountsActive(useRuntimeConfig().public)` → `{ status: 'coming_soon' }`.
  3. Read user's group via `getSocLinks(account.socCode)` (`1` cached doc read; `0` warm). If `!linksDoc` → `{ status: 'missing_job_group' }`. If `linksDoc.links.length === 0` → `{ status: 'no_links', country, currency, jobGroupTitle: linksDoc.title, isUmbrella: linksDoc.isUmbrella }`.
  4. In parallel:
     - `getSocSkillsBatch(linksDoc.links.map((l) => l.soc))` in `server/utils/skills.ts` (`db.getAll` for any cache misses among the `<= 10` linked docs → at most `1` Firestore RPC cold, `0` warm).
     - `getSocSkills(account.socCode)` (already in cache from step 3 → `0` extra reads) + `readLatestCvMatchedSkills(uid)` in `server/utils/cv/versions.ts` (`1` subcollection query of `<= 10` docs).
  5. Rank in memory with `rankOtherRoles(...)` → picks at most `5` roles spanning **`<= 5` distinct SOC groups** (typically `3`–`4`).
  6. Fetch regional typical pay **only for those `<= 5` distinct SOC groups** via `typicalPaysFor(country, workPlace, distinctSocs)` in `server/utils/consumer/moneyAndPlace.ts` (delegating in `Promise.all` to `typicalPayFor(soc, workRegionGss)` for UK or `typicalPayForUs(soc, stateName)` for US, sharing `baselines.ts`'s `2000`-entry 6h TTL cache; `0` reads warm, zero composite-index queries). Compute user comparison salary in `workCurrency` using extracted `resolveWorkComparisonSalary` (`server/utils/consumer/pay.ts`), handling cross-country currency conversion cleanly.
  7. Return `{ status: 'ready', country, currency, workAreaName, jobGroupTitle, hasCvScore, roles }` where each role has `{ soc, title, groupTitle, typicalPay, typicalPayNational, payDifference, matchedSkillCount }`.

- **Firestore read budget summary:**
  - Warm caches: **`1` account doc + `1` `cv_versions` read** (`0` skills reads, `0` pay reads).
  - Cold caches: **`1` account doc + `1` user skills doc + `1` batched `db.getAll` (`<= 10` linked skills docs) + `1` `cv_versions` read + up to `5` parallel `typicalPayFor`/`typicalPayForUs` lookups** (never `10`, never a whole collection).

### 5. Dashboard Card (`app/components/Account/Dashboard/OtherRolesCard.vue`)

- Mounted in `app/pages/account/index.vue` directly below `<AccountDashboardNextMove />` (only when `complete && profile?.socCode`, and hidden for `country === 'usa'` while `!usAccountsOn`).
- Reuses the dashboard's card shell (`p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200`), icon tile (`BriefcaseIcon` or `CompassIcon`), `AmILoader`, inline error + `"Try again"`, and `5` distinct inner role panels (`rounded-2xl border border-slate-200 bg-slate-50/70 p-4`) so thin divider lines never blur items together (Josh, mock-up review).
- Each panel shows:
  - `role.title` (bold) + `role.groupTitle` underneath in small muted text (`text-xs text-slate-500`);
  - `typicalPay` formatted in `data.currency` (`formatCurrency`) with `workAreaName` (or national label when `typicalPayNational` is `true`), or `"No typical pay figure"` when `null`;
  - `payDifference` (`"£5,100 more than you"` / `"£2,400 less than you"` / `"About the same as your pay"`, omitted when `null`);
  - `"Uses N of your skills"` badge/line **only** when `role.matchedSkillCount !== null`;
  - `"Jobs"` link (`NuxtLink`) built with `buildConsumerJobsRoute({ jobTitle: role.title, matchedRole: role.groupTitle, location: data.workAreaName, country: data.country })`.
- `no_links` empty state renders a calm notice naming `jobGroupTitle` and noting that wider career paths are coming soon (no link until 6b ships).
- `useOtherRoles.ts` watches user `uid` and clears on `clearOtherRoles()` in `useConsumerAccount.ts` and `useSalaryHistory.ts`, plus reloads in `OtherRolesCard.vue` if `latestVersion?.scoreStatus` becomes `'scored'` (e.g. background auto-scoring).

## Risks / Trade-offs

- **BLS `soc_2018_direct_match_title_file.xlsx` not yet downloaded locally:** exact sheet/column names and whether any `7` OEWS-consolidated `XX-XXX0` codes receive titles from `XX-XXX1`..`XX-XXX9` rows must be confirmed in a §10 pre-flight check after downloading into `~/amiunderpaid-data/bls/` before running `--usa`.
- **Pre-import gap after merge:** between merging code and running the post-merge production re-imports (`pnpm import:esco:production --execute` and `pnpm import:esco:usa:production --execute`), `uk_soc_skills` / `usa_soc_skills` docs lack `titleGroups`. `getSocLinks` / `getSocSkillsBatch` default missing `titleGroups` to `[]`, so ranking yields `0` roles; `getConsumerOtherRoles` returns `no_links` whenever ranking yields `0` roles (not only when `links` is empty), so the card shows its empty state until the post-merge import runs and `other-roles` is archived in the follow-up PR (`AGENTS.md` Phase 3 step 5).
- **Cold-cache UK `typicalPayFor` fan-out:** `typicalPayFor` runs 4 equality-only queries per uncached SOC (`~20` queries max for 5 distinct SOCs on a cold instance), sharing `baselines.ts`'s 6h cache with `Your pay` and `How far your pay goes`. Deferring pay lookups until **after** `rankOtherRoles` halves the worst-case lookups (`<= 5` instead of `10`) with zero composite-index risk.

## US titles as built (Claude, 28 Dec 2026)

- **Matching:** `usTitleSources` (`scripts/career-map/onet.ts`) turns each non-umbrella US group into a unit and each of its BLS titles into an entry, and copies each ESCO occupation the crosswalk links to the group's codes with the group's code as its `isco`. The UK's own `semanticTitleMatcher` and `buildTitleGroups` then run unchanged, so a title is matched only with its own job's occupations.
- **Groups that merge codes:** our US groups follow the wage survey, which merges some 2018 SOC codes. A consolidated `XX-XXX0` group (7 of them, e.g. `13-1020`) takes the titles of every detailed code in its broad group. Six combined groups take the codes listed in `US_COMBINED_TITLE_CODES`, checked against the groups' names:
  - `21-1018` takes `21-1011` and `21-1014`;
  - `25-2052` takes `25-2055` and `25-2056`;
  - `25-9045` takes `25-9042`, `25-9043` and `25-9049`;
  - `29-1029` takes `29-1022` to `29-1024`;
  - `51-2028` takes `51-2022` and `51-2023`;
  - `53-1047` takes `53-1042` to `53-1044`, and `53-1049`.
- **Titles left out:** 724 titles on 38 codes have no group, because the wage survey publishes no pay for them. They are military jobs (`55-`), most physician and surgeon specialities, actors, dancers, musicians and fishers.
