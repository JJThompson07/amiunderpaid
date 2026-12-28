<!-- cspell:ignore esco isco onet usdol -->

# Proposal: US CV Skills (Phase 10c)

## Why

Until now, US occupation groups (`usa_job_groups`, 2018 SOC `^\d{2}-\d{4}$`) have had no ESCO skills profiles, so US users' CV scores fall back to the `'general'` rating with no skills checklist, career profile skill suggestions return empty, and two distinct US roles (or a UK and a US role) receive the minimum transfer factor (`0.1`). Phase **10c** (`us-cv-skills`) joins ESCO v1.2.1 skills onto all `1,111` `usa_job_groups` codes through the ESCO–O\*NET crosswalk so US CV scoring, the skills checklist, career-profile skill suggestions, and cross-border/US experience-band transfer factors work identically to UK accounts (`docs/user-login-feature/user-login-feature.md`, "10c decisions (Josh, 27 Dec 2026)").

## What Changes

- **Dedicated US skills collection & generalized shared primitives (`shared/utils/skills.ts`):**
  - Add `USA_SOC_SKILLS_COLLECTION = 'usa_soc_skills'` and `SOC_SKILLS_COLLECTIONS` / `socSkillsCollectionFor(country)` (`CODE_STANDARDS.md` §7: one collection per source table).
  - Generalize `ukSocSkillsDocId(soc, version)` → `socSkillsDocId(soc, version)` supporting both UK (`uk-<soc>-esco-v1.2.1`) and US (`usa-<soc>-esco-v1.2.1`) deterministic code-based IDs without cache collision.
  - Reuse `SocSkillsDoc` across both countries (`country: ConsumerCountry` instead of `'uk'`), extend `SocSkillJoinMethod` with `'crosswalk-close' | 'crosswalk-broad' | 'group-fallback'`, and add optional `matchTiers?: CrosswalkMatchTier[]` on crosswalk-linked docs so each US document records the tier used, linked ESCO occupation labels (or donor SOC codes on `'group-fallback'`), and the same `SocSkillEntry` (`weight`, `essentialShare`, `importance`).
- **Offline US crosswalk join module (`scripts/career-map/onet.ts`, new file) + extended import script (`scripts/import-esco-skills.ts`, `scripts/career-map/sources.ts`):**
  - _Why `scripts/career-map/onet.ts` is a new file:_ `scripts/career-map/map.ts` (544 lines) and `scripts/career-map/sources.ts` (243 lines) already hold the UK ONS coding index, ISCO-08 join, embedding matcher, and career ladder/branch test. Isolating the O\*NET–ESCO CSV metadata parser, `2019_to_SOC_Crosswalk.xlsx` reader, tier selection, and SOC 2018 hierarchy fallback in `scripts/career-map/onet.ts` keeps every file small and single-purpose while reusing `csvObjects`, `occupationSkills`, `occupationEssentials`, `loadEscoBase()` (extracted in `sources.ts`), and `shared/utils/skills.ts` via relative imports (`CODE_STANDARDS.md` §8).
  - Extend `scripts/import-esco-skills.ts` with `--usa` (reusing `parseImportFlags`, `dryRunNote`, `emulatorProblem`, `productionProblem`, `batchDocs`, `writeDocs`, `initFirestore`, `runInEmulators`, `MAX_DOC_BYTES`), plus `import:esco:usa`, `import:esco:usa:emulator`, and `import:esco:usa:production` scripts in `package.json`.
  - Join `~/amiunderpaid-data/onet/esco-crosswalk-2026-12-27/ONET_Occupations_0_updated.csv` (skipping the 16-line metadata block, skipping `exactISCO` rows, and skipping the 3 ESCO v1.1.0 URIs absent from v1.2.1) to 2018 SOC via `~/amiunderpaid-data/onet/crosswalks-2026-12-27/2019_to_SOC_Crosswalk.xlsx`, and map onto all `1,111` `usa_job_groups` docs (read from `.emulator-seed/usa_job_groups.ndjson` in dry run/emulator and from production `usa_job_groups` on `--production --execute`):
    - **Closest matches first:** prefer `exactMatch` / `closeMatch` / `narrowMatch` (`crosswalk-close`, `711` of `810` crosswalk SOCs; `668` of `763` linked `usa_job_groups`); use `broadMatch` only when none of those remain (`crosswalk-broad`, `99` of `810` crosswalk SOCs; `95` of `763` linked `usa_job_groups`). Multiple O\*NET-SOC 2019 codes mapping to one 2018 SOC combine by deduplicating ESCO occupation URIs in the chosen tier and counting every linked ESCO occupation equally (`1 / uris.length`).
    - **Group fallback:** the `348` unlinked `usa_job_groups` (`39` unlinked detailed groups such as `19-1099` and `25-9099`, plus `309` broad/minor/major/all-occupations groups) borrow from the linked 2018 SOC profiles in the closest populated ancestor group: they keep only the skills listed by at least half of the donor jobs (`DONOR_SHARE = 0.5`: "skills shared across the jobs in the same wider group", 10c decisions), each averaged equally (`1 / donors.length`) over all donors, (`XX-XXX` broad → `XX-X` minor → `XX-` major); `00-0000` ("All Occupations") receives `skills: []`, `coreSkillCount: 0`, `matchedShare: 0`.
    - Groups with `< 5` essential skills (`essentialShare >= 0.5`) fall back to `'general'` rating at scoring time.
- **Country-aware server skills read model & callers (`server/utils/skills.ts`, `server/utils/cv/scoreVersion.ts`, `server/utils/cv/scoreReadWithAi.ts`, `server/api/account/skills/suggest.get.ts`, `server/api/account/cv/transfer-factors.post.ts`):**
  - Generalize `getUkSocSkills` → `getSocSkills(soc, options?)` (routing UK vs US via `socCountryOf(soc)` and keying cache by `socSkillsDocId`, bumping `SKILLS_CACHE_MAX_ENTRIES` from `500` to `2000` so UK + US fit together without collision).
  - Update `getTransferFactorForSocs(fromSoc, toSoc, options?)` to compare across `uk_soc_skills` and `usa_soc_skills` for US↔US, UK↔UK, and UK↔US pairs (both use ESCO v1.2.1 `skillId`s), and remove the `"until 10c"` comment.
  - Generalize `UkSocScoringContext` / `getUkSocScoringContext` → `SocScoringContext` / `getSocScoringContext(soc, options?)` and **stop loading the whole collection to score one CV** (Josh, 28 Dec 2026). Today the scoring catalogue reads every `uk_soc_skills` doc (`412` docs, `11.0 MB`) on each cold instance and every 6 hours, only to find the job's close neighbours and the general rating's median; for the US that would be `1,111` docs. The import now works both out once, for both countries: each job doc carries its `neighbourSkills` (the top `JOB_SKILLS_NEIGHBOUR_MAX = 40`, worked out within its own country by today's rule), and one summary doc per country holds `medianCoreSkillCount`. A score reads the job's doc and the summary doc: 2 reads instead of a whole collection. The catalogue cache and its loader are removed. Update `scoreVersion.ts` to pass `args.account.country` and generalize `buildCvScoringPrompt` in `scoreReadWithAi.ts`.
  - Check the US switch once, inside `getSocSkills` and `getSocScoringContext`: while `usAccountsActive` is `false`, a US code has no skills, so `GET /api/account/skills/suggest` returns `{ soc, skills: [], unavailable: true }`, `POST /api/account/cv/transfer-factors` gives `MIN_TRANSFER` between distinct US codes, and the CV score uses the general rating, with no checks repeated in the endpoints.
  - Confirm `cv_skill_match_cache` (`server/utils/cv/scoreCache.ts`) and `useConfirmedCvProfile` caches (`app/composables/useConfirmedCvProfile.ts`) require zero changes because UK and US SOC code formats are disjoint and both map to ESCO v1.2.1 skill IDs.
- **Standards addition (`CODE_STANDARDS.md` §7, `openspec/config.yaml`):** a new rule that request paths read only the docs they need and never a whole collection, with anything that needs every doc worked out at import or sync. Josh: data and skills must load instantly; only AI reads may make a user wait (28 Dec 2026).
- **Security rules (`firestore.rules`, `tests/firestore.spec.ts`):**
  - Mark `usa_soc_skills` server-only (`allow read, write: if false;`) with rules tests covering unauthenticated, authenticated, and admin clients.
- **Attribution on `/data-sources` (`app/pages/data-sources.vue`, `i18n/locales/en-GB/data-sources.json`, `i18n/locales/en-US/data-sources.json`, `cspell.config.json`):**
  - Add `#onet-crosswalk` under the `usa` group and `licence.onet` in `data-sources-licence`, gated behind `usAccountsOn` (`consumerAccountsEnabled && usAccountsEnabled`), crediting USDOL/ETA, O\*NET® (with O\*NET's "edits or additions" wording, CC BY 4.0 link, crosswalk/ESCO versions, and `support{'@'}amiunderpaid.com`), and ESCO, in lockstep across `en-GB` and `en-US` with `[JOSH_WORDING: ...]` for new sentences.
- **UI & Privacy Policy verification:**
  - Confirm no new screens are added and existing UI (`app/pages/account/score.vue`, `app/components/Account/CvScore/Checklist.vue`, `app/components/Account/CvScore/Areas.vue`, `app/components/Account/ConfirmProfileForm.vue`, `app/pages/account/profile.vue`, `app/pages/account/reports/[id].vue`) already handles `skillsRatingMode: 'soc_list'` and ESCO credit links for US accounts once the server returns `usa_soc_skills` data.
  - Confirm `/privacy-policy` needs no change: `usa_soc_skills` is public reference data containing zero personal data, no user data is sent to ESCO or USDOL/O\*NET, and `cv_versions` / `cv_skill_match_cache` disclosures in `i18n/locales/*/privacy-policy.json` are already country-neutral.

## Scope

Phase **10c** (`us-cv-skills`) from `docs/user-login-feature/user-login-feature.md`: `shared/utils/skills.ts` generalization, `scripts/career-map/onet.ts` + `sources.ts` + `scripts/import-esco-skills.ts` `--usa` import, `server/utils/skills.ts` generalization + callers (`scoreVersion.ts`, `scoreReadWithAi.ts`, `suggest.get.ts`, `transfer-factors.post.ts`), `firestore.rules` + rules tests, `/data-sources#onet-crosswalk` attribution (`en-GB` and `en-US`), unit and mocked Playwright e2e tests, and post-merge emulator/production import + `scripts/emulator-seed.ts` follow-up.

## Non-goals

- Importing O\*NET's own skills list, O\*NET named software/technology skills, or O\*NET Job Zones (ladder preparation level).
- Runtime ML, embeddings, or vector search.
- US live job advert comparisons (Phase 10d, Jooble) or credits in dollars (Phase 10e).
- Turning `usAccountsEnabled` on in production (waits until all of Phase 10 ships and Josh tests it).
- Changes to `/privacy-policy` (no new personal data or processors).

## Capabilities

### New Capabilities

- _(None — extends existing capabilities below.)_

### Modified Capabilities

- `skills-data-import`: Adds the offline ESCO–O\*NET crosswalk + `2019_to_SOC_Crosswalk.xlsx` join and SOC 2018 wider-group fallback (`usa_soc_skills`), generalizes shared ID/doc helpers and the cached server read model (`getSocSkills`, `getTransferFactorForSocs`, `getSocScoringContext` with per-country catalogues), and adds O\*NET® + ESCO attribution on `/data-sources#onet-crosswalk` behind `consumerAccountsEnabled && usAccountsEnabled`.
- `cv-score`: Enables `usa_soc_skills`-backed skills checklists, `soc_list` scoring, US-median `'general'` fallback, and country-neutral scoring prompt wording for US career profiles while keeping UK behavior unchanged.
- `cv-confirm-form`: Replaces the pre-10c US placeholder behavior in `GET /api/account/skills/suggest`, `POST /api/account/cv/transfer-factors`, and `saveCvVersion` with real ESCO skills and US↔US / UK↔US transfer factors when `usAccountsEnabled` is `true`.
- `firestore-rules`: Marks `usa_soc_skills` as server-only (`allow read, write: if false;`) with rules tests covering unauthenticated, authenticated, and admin clients.

## Impact

- **Dependencies (`package.json`):** No new runtime or dev dependencies; add `import:esco:usa`, `import:esco:usa:emulator`, and `import:esco:usa:production` scripts.
- **New files:**
  - `scripts/career-map/onet.ts` (+ `scripts/career-map/tests/onet.spec.ts`)
- **Modified files:**
  - `shared/utils/skills.ts`, `shared/utils/tests/skills.spec.ts`
  - `scripts/career-map/sources.ts`, `scripts/import-esco-skills.ts`, `scripts/tests/import-esco-skills.spec.ts`
  - `server/utils/skills.ts`, `server/utils/tests/skills.spec.ts`
  - `server/utils/cv/scoreVersion.ts`, `server/utils/cv/tests/scoreVersion.spec.ts`
  - `server/utils/cv/scoreReadWithAi.ts`, `server/utils/cv/tests/scoreReadWithAi.spec.ts`
  - `server/api/account/skills/suggest.get.ts`, `server/api/account/skills/tests/suggest.spec.ts`
  - `server/api/account/cv/transfer-factors.post.ts`, `server/api/account/cv/tests/transferFactors.spec.ts`
  - `firestore.rules`, `tests/firestore.spec.ts`
  - `app/pages/data-sources.vue`, `app/pages/tests/data-sources.spec.ts`, `i18n/locales/en-GB/data-sources.json`, `i18n/locales/en-US/data-sources.json`, `cspell.config.json`
  - `e2e/cv-score.spec.ts`, `e2e/cv-confirm-form.spec.ts`, `e2e/us-take-home-living.spec.ts`
  - `package.json`
  - Post-merge follow-up PR after production import: `scripts/emulator-seed.ts`, `scripts/tests/emulator-seed.spec.ts`
- **Untouched:** `server/utils/cv/scoreCache.ts`, `shared/utils/cvScore.ts`, `shared/utils/cvConfirm.ts`, `shared/utils/experienceBand.ts`, `app/composables/useConfirmedCvProfile.ts`, `app/pages/privacy-policy.vue`, `i18n/locales/*/privacy-policy.json`, `nuxt.config.ts`.
