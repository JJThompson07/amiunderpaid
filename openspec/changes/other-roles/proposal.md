<!-- cspell:ignore esco isco oews onet Payband thecodingindexexcel -->

# Proposal: Other Roles for You (Phase 6a+)

## Why

Phase **6a+** (`other-roles`, `docs/user-login-feature/user-login-feature.md` "6a+ decisions (Josh, 28 Dec 2026)") adds a free **"Other roles for you"** card on the signed-in consumer dashboard (`/account`) for anyone whose profile has a matched job group (`socCode`), in both the UK and the US. Rather than showing broad SOC group names or calling live job boards from `/account` (`CODE_STANDARDS.md` §9.9), the card surfaces **5 real job titles** from the up to `10` linked groups precomputed in 6a (`job-links`), ranked by how many of the user's CV skills each title's own ESCO skills cover (or by overlap with the user's own job group before a CV score exists), each showing its group as a category, its group's official typical pay where they work, the difference from their salary, `"Uses N of your skills"` (when scored), and a plain link to `/jobs` via `buildConsumerJobsRoute`.

## What Changes

- **Clean UK and US job-title datasets joined to ESCO skills at import (`scripts/import-esco-skills.ts`, `scripts/career-map/`):**
  - **UK titles:** Confirm `scripts/career-map/sources.ts` (`sources.index.entries`) already reads the exact ONS SOC 2020 coding-index workbook (`~/amiunderpaid-data/ons/soc2020-coding-index/soc2020volume2thecodingindexexcel03122025.xlsx`) that seeded `job_titles` (`29,239` inverted `INDEXOCC` rows plus `228` `}}}}` continuation entries), and already takes **Column V (`INDEXOCC-natural_word_order`)** (`32,142` rows), where `"Analyst, business"` is already `"Business analyst"`. Add a pure `cleanRoleTitle` helper in `shared/utils/skills.ts` (un-inverting `"Noun, modifier"` if given raw inverted input, dropping non-titles: single characters, civil service/pay grades and bands such as `A1`–`A7`, `Band 0`–`Band 6`, `Grade 1`–`Grade 13`, `Payband 1`–`4`, `1 technician`–`2b technician`, footnote-tagged entries such as `Higher (d) executive officer`, and pure uppercase acronyms/codes such as `AA`, `AB`, `HEO`, `KP`, leaving `28,810` unique cleaned `(soc, title)` pairs across all `412` SOCs). Keep per-title `semanticTitleMatcher` matches (`>= 0.85`, `6,441` titles collapsed into `2,466` ESCO-occupation groups across `397` SOCs). **Unmatched titles:** for the `397` SOCs with at least one matched title, keep only the ESCO-matched `titleGroups` so a union-blended fallback cannot outrank specific ESCO-matched roles; for the `15` UK `isco-fallback` SOCs (`145` link targets), collapse their cleaned titles into one fallback `SocTitleGroup` using the group's `doc.skills` (picking the title closest to the SOC group title; `5443` Florists has `skills: []`).
  - **US titles (BLS 2018 SOC Direct Match Title File vs O\*NET Alternate Titles / Sample of Reported Titles):** Recommend **BLS's 2018 SOC Direct Match Title File** (`https://www.bls.gov/soc/2018/`, `soc_2018_direct_match_title_file.xlsx` in `~/amiunderpaid-data/bls/`, US Federal Government public domain under 17 U.S.C. § 105, directly keyed 1-to-1 by 6-digit detailed 2018 SOC `^\d{2}-\d{4}$`, zero attribution/edits burden unlike O\*NET's CC BY 4.0 Alternate Titles / Sample of Reported Titles, and matching Josh's 28 Dec 2026 decision). **No raw US title collection (changed at build):** nothing would read one, so the titles are stored only as `titleGroups` on `usa_soc_skills`, as the UK titles are on `uk_soc_skills`; the source file stays in `~/amiunderpaid-data/bls/`. Match each BLS title by meaning (`embedTexts` + `semanticTitleMatcher` cosine `>= 0.85`) against the ESCO occupations linked to its 2018 SOC via `scripts/career-map/onet.ts`, collapsing onto `usa_soc_skills` `titleGroups` (with leaf SOCs that have zero title matches falling back to `doc.skills`, and the `302` US umbrella groups storing `titleGroups: []`).
- **Store collapsed `titleGroups` on `uk_soc_skills` and `usa_soc_skills` (`shared/utils/skills.ts`):**
  - Add `SocTitleGroup` (`{ titles: string[]; essentialSkillIds?: string[]; desirableSkillIds?: string[] }`) and optional `titleGroups?: SocTitleGroup[]` onto `SocSkillsDoc` beside `links` and `neighbourSkills`, with zero new collection reads on the request path (`CODE_STANDARDS.md` §7).
  - Measured UK doc-size impact: `+4.78 MB` across `412` docs (`~16.8 MB` total, max doc `199 KB` on `2129`, well within `MAX_DOC_BYTES = 900 KiB` and `BATCH_BYTES = 8 MiB`). US `302` umbrella docs add `0` bytes and leaf docs stay well under `MAX_DOC_BYTES` (enforced by `withScoringView`).
- **Pure ranking function (`shared/utils/skills.ts`):**
  - Add `OTHER_ROLES_MAX = 5`, `OTHER_ROLES_MAX_PER_GROUP = 2`, `cleanRoleTitle`, `titleGroupWeightMap`, `rankOtherRoles`, and `OtherRoleItem` / `OtherRolesResponse` types in `shared/utils/skills.ts` (relative imports only, reusing `overlap`, `skillWeightMap`, `ESSENTIAL_WEIGHT`, `OPTIONAL_WEIGHT`, `skillImportanceOf`).
  - Rank by `matchedSkillCount` descending (`"Uses N of your skills"`) when a scored CV has matched ESCO skills, tie-breaking by `overlap(userCvWeights, titleWeights)` descending, `linkOverlap` descending, `soc` ascending, and `title` ascending; without a scored CV (or with `0` CV skill matches), rank by `overlap(skillWeightMap(userGroupSkills), titleWeights)` descending with `matchedSkillCount: null`. Cap at `2` roles per linked group in pass 1 (falling back to pass 2 only when fewer than `5` roles exist across all linked groups) so one group cannot take all `5` while two strong titles can share a group.
- **Authenticated endpoint & shared helpers (`server/api/account/other-roles.get.ts`, `server/utils/consumer/otherRoles.ts`, `server/utils/skills.ts`, `server/utils/consumer/moneyAndPlace.ts`, `server/utils/consumer/pay.ts`, `server/utils/cv/versions.ts`):**
  - Add `GET /api/account/other-roles` behind `requireConsumerAccountsEnabled()`, `limitConsumerByIp(event, 'otherRolesRead')` (`CONSUMER_IP_LIMITS`), `requireConsumer`, and `Cache-Control: private, no-store`, reading exclusively from `consumer_accounts/{uid}` (no query params, no Reed/Jooble calls).
  - Generalise `server/utils/skills.ts` (`SocLinksResult.titleGroups` + `getSocSkillsBatch` using `db.getAll` for cache misses in the `2000`-entry 6h cache), add `readLatestCvMatchedSkills` in `server/utils/cv/versions.ts`, extract `resolveWorkComparisonSalary` in `server/utils/consumer/pay.ts`, and add `typicalPaysFor` in `server/utils/consumer/moneyAndPlace.ts` (fetching regional typical pay **only for the at most `5` distinct groups in the final top `5`** via `typicalPayFor` / `typicalPayForUs` in `Promise.all`, sharing `baselines.ts`'s `2000`-entry 6h cache with zero composite-index queries).
  - Handle all states cleanly: `missing_job_group` (`socCode === null`), `coming_soon` (US while `usAccountsEnabled` is `false`), US umbrella groups with links (rank linked leaf jobs as normal; the response carries no umbrella flag, as nothing on the card would use it), `no_links` (`links.length === 0`: `24` UK, `59` US), and `ready` with `hasCvScore: true | false`.
- **Dashboard card & composable (`app/components/Account/Dashboard/OtherRolesCard.vue`, `app/composables/useOtherRoles.ts`, `app/pages/account/index.vue`, `i18n/locales/*`):**
  - Render `AccountDashboardOtherRolesCard` on `/account` directly under `AccountDashboardNextMove` (leaving `what-next-jobs` untouched), hidden when `socCode === null` or US while `usAccountsEnabled` is `false`.
  - Render each role in its own panel (`title`, `groupTitle` category in small text, regional `typicalPay`, `payDifference` from their salary, `"Uses N of your skills"` only with a scored CV, and a Jobs link via `buildConsumerJobsRoute`). Render the `no_links` empty state (no 6b link until 6b ships) and isolated error/retry.
  - Add `clearOtherRoles()` calls in `useConsumerAccount.ts` and `useSalaryHistory.ts`. Add all new copy to `en-GB` and `en-US` marked `[JOSH_WORDING: ...]`, writing any `@` as `{'@'}`.

## Scope

Phase **6a+** (`other-roles`) from `docs/user-login-feature/user-login-feature.md`: title clean-up and `titleGroups` import for UK (`uk_soc_skills`) and US (`usa_soc_skills`), pure ranking in `shared/utils/skills.ts`, `GET /api/account/other-roles`, `useOtherRoles`, `AccountDashboardOtherRolesCard` on `/account`, `en-GB` / `en-US` copy, unit tests (≥80% per-file coverage), Playwright e2e test against mocked endpoints, and post-merge production re-import + `seed:pull` before archiving.

## Non-goals

- Phase **6b**–**6e** career tree, `"See where these roles lead"` link, `"similar move vs big career change"` choice, interactive web, filters, path ratings, credits, AI reads, or saved reports.
- Calling Reed or Jooble from `/account` or computing pay from job adverts (`CODE_STANDARDS.md` §9.9).
- Changing `what-next-jobs` (`"Jobs that match you — Coming soon"` in `app/components/Account/Dashboard/NextMove.vue`).
- Enabling `usAccountsEnabled` in production.

## Capabilities

### New Capabilities

- _(None — extends `skills-data-import` and `dashboard`.)_

### Modified Capabilities

- `skills-data-import`: Cleans UK coding-index titles and joins US BLS 2018 SOC Direct Match titles, stores collapsed ESCO-matched `titleGroups` on `uk_soc_skills` / `usa_soc_skills`, adds pure `rankOtherRoles` / `cleanRoleTitle` in `shared/utils/skills.ts`, and adds `getSocSkillsBatch` in `server/utils/skills.ts`.
- `dashboard`: Adds `GET /api/account/other-roles`, `useOtherRoles`, and `AccountDashboardOtherRolesCard` below `"Your next move"` on `/account` (UK and US behind `usAccountsEnabled`).

## Impact

- **Dependencies (`package.json`):** None.
- **New files (and why each could not be an extension of an existing file):**
  - `server/utils/consumer/otherRoles.ts` (+ `server/utils/consumer/tests/otherRoles.spec.ts`): Consumer orchestration modules under `server/utils/consumer/` are split one-per-domain (`pay.ts`, `moneyAndPlace.ts`, `regionsRanking.ts`, `jobComparisons.ts`); mixing CV-skill role ranking into `pay.ts` or `moneyAndPlace.ts` would combine unrelated concerns.
  - `server/api/account/other-roles.get.ts` (+ `server/api/account/tests/otherRoles.spec.ts`): Nuxt file-based routing maps each Nitro endpoint to its own route file (`pay.get.ts`, `money-and-place.get.ts`, `regions-ranking.get.ts`).
  - `app/composables/useOtherRoles.ts` (+ `app/composables/tests/useOtherRoles.spec.ts`): Each `/account` endpoint has its own `useState`-backed composable (`useConsumerPay.ts`, `useMoneyAndPlace.ts`, `useRegionsRanking.ts`) with per-`uid` isolation and a required sibling test (`scripts/structure-lint.ts`).
  - `app/components/Account/Dashboard/OtherRolesCard.vue`: Each dashboard card lives in its own component (`ScoreCard.vue`, `PayCard.vue`, `MoneyCard.vue`, `NextMove.vue`, `ProgressCard.vue`, `ReportsCard.vue`); `NextMove.vue` holds the unrelated `what-next-jobs` coming-soon placeholder.
  - `e2e/other-roles.spec.ts`: Keeps Phase 6a+ Playwright scenarios separate from `e2e/dashboard.spec.ts` (4a/4b layout assertions), reusing `e2e/support/consumerCv.ts` for shared mocks.
- **Modified files:**
  - `shared/utils/skills.ts`, `shared/utils/tests/skills.spec.ts`
  - `server/utils/skills.ts`, `server/utils/tests/skills.spec.ts`
  - `server/utils/cv/versions.ts`, `server/utils/cv/tests/versions.spec.ts`
  - `server/utils/consumer/account.ts`, `server/utils/consumer/tests/account.spec.ts`
  - `server/utils/consumer/pay.ts`, `server/utils/consumer/tests/pay.spec.ts`
  - `server/utils/consumer/moneyAndPlace.ts`, `server/utils/consumer/tests/moneyAndPlace.spec.ts`
  - `scripts/career-map/sources.ts`, `scripts/career-map/map.ts`, `scripts/career-map/onet.ts`, `scripts/career-map/tests/careerMap.spec.ts`, `scripts/career-map/tests/onet.spec.ts`
  - `scripts/import-esco-skills.ts`, `scripts/tests/import-esco-skills.spec.ts`
  - `app/pages/account/index.vue`
  - `app/composables/useConsumerAccount.ts`, `app/composables/tests/useConsumerAccount.spec.ts`
  - `app/composables/useSalaryHistory.ts`, `app/composables/tests/useSalaryHistory.spec.ts`
  - `i18n/locales/en-GB/account.json`, `i18n/locales/en-US/account.json`
  - `e2e/support/consumerCv.ts`
  - `DEV.md`

## Changes made while building (Claude, 28 Dec 2026)

- **No `usa_job_titles` collection.** Nothing reads it: US titles live only as `titleGroups` on `usa_soc_skills`, as UK titles do on `uk_soc_skills`. So no rules, rules test or seed entry; the `firestore-rules` and `local-dev-environment` deltas are dropped.
- **`getSocSkillsBatch`, not `getSocLinksBatch`.** Ranking needs each linked group's skills (the fallback for a title group without its own) as well as its titles, so the batch returns the skills docs.
- **`cleanRoleTitle` doesn't re-order titles.** Both sources arrive in natural word order (the coding index's column V; BLS's list), and a re-ordering guess would mangle titles like "Registrar of births, deaths and marriages".
- **The card hides** for `missing_job_group` and `coming_soon` as well as when the profile has no job group.
- **US titles follow in a second PR.** BLS refused the scripted download, so the file waits for Josh to fetch it in a browser. US accounts are off in production, and until then a US account's card shows the "no close roles" line (its groups have no titles yet).
