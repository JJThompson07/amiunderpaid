<!-- cspell:ignore esco isco onet usdol -->

## 1. Pre-flight Checks (CODE_STANDARDS §10 — Verify Real Data & Build)

- [ ] 1.1 Confirm local input files exist and match expected headers before writing import code:
  - `~/amiunderpaid-data/onet/esco-crosswalk-2026-12-27/ONET_Occupations_0_updated.csv` (16-line metadata block, header `O*NET Id,O*NET Title,O*NET Description,ESCO or ISCO URI,ESCO or ISCO Title,ESCO or ISCO Description,Type of Match`, 4,253 rows).
  - `~/amiunderpaid-data/onet/crosswalks-2026-12-27/2019_to_SOC_Crosswalk.xlsx` (row 4 header `O*NET-SOC 2019 Code`, `O*NET-SOC 2019 Title`, `2018 SOC Code`, `2018 SOC Title`).
  - `~/amiunderpaid-data/esco/v1.2.1/` (`occupations_en.csv`, `occupationSkillRelations_en.csv`, `skills_en.csv`).
  - `.emulator-seed/usa_job_groups.ndjson` (1,111 `usa_job_groups` docs; run `pnpm seed:pull` if absent).
- [ ] 1.2 Confirm `app/pages/privacy-policy.vue` and `i18n/locales/{en-GB,en-US}/privacy-policy.json` require no edits (`usa_soc_skills` is public reference data with zero personal data, and no user data is sent to ESCO or USDOL/O\*NET).

## 2. Generalize Shared Skills Primitives (`shared/utils/skills.ts`)

- [ ] 2.1 Update `shared/utils/skills.ts` using relative imports only (`CODE_STANDARDS.md` §8):
  - Import `type ConsumerCountry` and `socCountryOf` from `./consumerAccount` (replacing `SOC_CODE_PATTERN`).
  - Add `USA_SOC_SKILLS_COLLECTION = 'usa_soc_skills'`, `SOC_SKILLS_COLLECTIONS: Record<ConsumerCountry, string>`, and `socSkillsCollectionFor(country: ConsumerCountry): string`.
  - Generalize `ukSocSkillsDocId(soc, version)` → `socSkillsDocId(soc, version = ESCO_VERSION): string`, validating via `socCountryOf(soc)` and returning `` `${country}-${soc}-esco-${version}` `` (`uk-<soc>-esco-v1.2.1` or `usa-<soc>-esco-v1.2.1`).
  - Add `CrosswalkMatchTier = 'exactMatch' | 'closeMatch' | 'narrowMatch' | 'broadMatch'`, extend `SocSkillJoinMethod` with `'crosswalk-close' | 'crosswalk-broad' | 'group-fallback'`, generalize `SocSkillsDoc.country` to `ConsumerCountry`, and add optional `matchTiers?: CrosswalkMatchTier[]` (`type` aliases and `T[]` array syntax per `CODE_STANDARDS.md` §11).
- [ ] 2.2 Update `shared/utils/tests/skills.spec.ts` for `socSkillsDocId`, `SOC_SKILLS_COLLECTIONS`, and `socSkillsCollectionFor` covering both UK (`'2134'` → `'uk-2134-esco-v1.2.1'`) and US (`'15-1252'` → `'usa-15-1252-esco-v1.2.1'`) codes, invalid formats (`'213'`, `'15-125'`, `'15-1252/x'`), and ≥80% per-file coverage across all four metrics.

## 3. Offline US Crosswalk Join & Import (`scripts/career-map/`, `scripts/import-esco-skills.ts`)

- [ ] 3.1 Update `scripts/career-map/sources.ts` to:
  - Add `ONET_SOURCE_FILES` (`crosswalk`, `soc2019To2018`).
  - Extract `loadEscoBase(ignoredLabels)` (shared ESCO `occupations_en.csv`, `occupationSkillRelations_en.csv`, `skills_en.csv`, and `skillLabels` reader) and have `loadSkillsSources()` reuse it.
- [ ] 3.2 Create `scripts/career-map/onet.ts` (relative imports only, `CODE_STANDARDS.md` §8) reusing `csvObjects` (`./csv`), `occupationSkills` and `occupationEssentials` (`./map`), `loadEscoBase` and `ONET_SOURCE_FILES` (`./sources`), and `shared/utils/skills`:
  - `parseOnetCrosswalkCsv(text)`: dynamically locate the `O*NET Id,` header row (skipping the 16-line metadata block) and parse rows.
  - `onetToSoc2018Map(rows)`: read `O*NET-SOC 2019 Code` → `2018 SOC Code` from `2019_to_SOC_Crosswalk.xlsx`.
  - `buildCrosswalkSocProfiles(links, onetToSoc, escoOccupations, relations)`: skip `exactISCO` rows (`43`) and URIs missing from ESCO v1.2.1 `occupations_en.csv` (`3`), map O\*NET-SOC 2019 codes to 2018 SOC (throwing if unmapped), deduplicate ESCO occupation URIs per 2018 SOC selecting `exactMatch`/`closeMatch`/`narrowMatch` (`method: 'crosswalk-close'`) before falling back to `broadMatch` (`method: 'crosswalk-broad'`), weight every linked ESCO occupation equally (`1 / uris.length`), and record `matchTiers`.
  - `buildUsGroupProfiles(groups, linkedProfiles)`: resolve all `usa_job_groups` (`{ soc, title }`), using all `810` linked 2018 SOC profiles as the donor pool so unlinked detailed groups (including OEWS-consolidated codes like `13-1020`, `21-1018`, `31-1120`) and broad/minor/major groups borrow from the donors in the closest populated ancestor prefix: keep only the skills listed by at least half of the donor jobs (`DONOR_SHARE = 0.5`: "skills shared across the jobs in the same wider group", 10c decisions), each averaged equally (`1 / donors.length`) over all donors, (`XX-XXX` → `XX-X` → `XX-`), recording `method: 'group-fallback'` and sorted donor SOC codes in `occupations`; emit `skills: []` and `matchedShare: 0` for `00-0000`.
  - `loadUsSources(jobGroups)`: read local O\*NET crosswalk files + `loadEscoBase(new Set())`.
- [ ] 3.3 Create `scripts/career-map/tests/onet.spec.ts` covering metadata-block skipping, `exactISCO` filtering, missing ESCO v1.2.1 URI skipping (including forcing a job from close to `broadMatch`), multi-O\*NET-SOC combination onto one 2018 SOC with equal occupation weights, `crosswalk-close` vs `crosswalk-broad` selection, `group-fallback` for an "All Other" unlinked detailed job and broad/major groups, `< 5` essential skills, and `00-0000` empty fallback (≥80% per-file coverage).
- [ ] 3.4 Extend `scripts/import-esco-skills.ts` (relative imports only, `CODE_STANDARDS.md` §8) and `package.json`:
  - Update `ukSocSkillsDocId` → `socSkillsDocId` across `buildImportPayload`.
  - Extend `parseImportFlags(argv)` to accept `--usa` (`country: 'uk' | 'usa'`, defaulting to `'uk'`).
  - Extract shared `toSocSkillEntries(...)` and `validateSocDocSize(...)` helpers reused by both UK `buildImportPayload` and new `buildUsImportPayload(jobGroups, escoSkills, usProfiles, importedAt)` (setting `country: 'usa'`, `skillLevel: 0`, `coreSkillCount`, `socSkillsDocId(unit.soc)`).
  - Read `usa_job_groups` from `.emulator-seed/usa_job_groups.ndjson` for dry run and `--emulator --execute` (throwing a clear `pnpm seed:pull` message if missing), and from `db.collection('usa_job_groups').get()` for `--production`, with and without `--execute` (the production dry run reads but never writes, so it previews exactly what `--execute` will write); print US dry-run summary (crosswalk totals, skipped `exactISCO` & missing v1.2.1 URIs, `crosswalk-close` / `crosswalk-broad` / `group-fallback` counts, usable `>= 5` essential count, zero-skill groups, and sample docs `15-1252`, `19-1099`, `15-1250`, `11-0000`).
  - Under `--usa --execute`, enforce `emulatorProblem` / `productionProblem` before any write and write `USA_SOC_SKILLS_COLLECTION` (`usa_soc_skills`) via `writeDocs`/`batchDocs` (`500` docs / `8 MiB` byte cap).
  - Add `"import:esco:usa"`, `"import:esco:usa:emulator"`, and `"import:esco:usa:production"` scripts to `package.json`.
- [ ] 3.5 Update `scripts/tests/import-esco-skills.spec.ts` for `socSkillsDocId`, `--usa` flag parsing, US dry-run summary, `buildUsImportPayload` (including `broadMatch`-only job, "All Other" `group-fallback` job, `< 5` essential skills job, missing v1.2.1 URI, and `MAX_DOC_BYTES` check), and verify the `"runs under plain tsx"` import-graph walk covers `scripts/career-map/onet.ts` with zero `~~`, `~`, or `#` aliases.

## 4. Generalize Server Skills Read Model & Callers

- [ ] 4.1 Update `server/utils/skills.ts` (relative imports only, `CODE_STANDARDS.md` §8):
  - Generalize `getUkSocSkills` → `getSocSkills(soc, options?)` routing by `socCountryOf(soc)` to `socSkillsCollectionFor(country)` (`uk_soc_skills` or `usa_soc_skills`), keyed by `socSkillsDocId(soc, version)`, bumping `SKILLS_CACHE_MAX_ENTRIES` from `500` to `2000`, returning `null` for invalid codes without querying Firestore, returning `null` for a US code without querying Firestore while `usAccountsActive(useRuntimeConfig().public)` is false (the one place the US switch is checked for skills: suggestions, transfer factors and the CV score all go through it), and throwing Firestore errors without caching.
  - Update `getTransferFactorForSocs(fromSoc, toSoc, options?)` to call `getSocSkills` for both codes (supporting US↔US, UK↔UK, and UK↔US overlap across ESCO v1.2.1 `skillId`s, returning `MIN_TRANSFER` when either is missing/empty and `MAX_TRANSFER` for identical valid codes) and remove the `"until 10c"` comment.
  - Generalize `UkSocScoringContext` → `SocScoringContext` and `getUkSocScoringContext` → `getSocScoringContext(soc, options?)` (adding optional `country?: ConsumerCountry`) with per-country cached catalogues (`Map<string, ...>` keyed by `${country}:${version}`, `singleFlight(\`soc-catalog:${country}:${version}\`, ...)`) reading `socSkillsCollectionFor(country)`(a US code with the US switch off gets no usable list and the general rating, without reading`usa_soc_skills`) so UK and US medians and close neighbours stay isolated, propagating Firestore failures uncached.
- [ ] 4.2 Update `server/utils/tests/skills.spec.ts` (renaming `getUkSocSkills` → `getSocSkills`, `getUkSocScoringContext` → `getSocScoringContext`, replacing the pre-10c US test) to cover UK & US `getSocSkills`, US↔US and UK↔US `getTransferFactorForSocs`, per-country `getSocScoringContext` isolation & separate `medianCoreSkillCount`, `< 5` essential skills fallback, `soc: null` with `country: 'usa'`, and uncached Firestore errors (≥80% per-file coverage).
- [ ] 4.3 Update CV scoring callers and tests:
  - `server/utils/cv/scoreVersion.ts`: add optional `country?: ConsumerCountry` to `ScoreProfileArgs['account']`, import `SocScoringContext` and `getSocScoringContext`, and call `getSocScoringContext(soc, { country: args.account.country })` (preserving error propagation so no score is computed when `usa_soc_skills` fails to load).
  - `server/utils/cv/scoreReadWithAi.ts`: generalize `buildCvScoringPrompt` (`"You read a career profile..."` instead of `"You read a UK career profile..."`).
  - `server/utils/cv/tests/scoreVersion.spec.ts` & `server/utils/cv/tests/scoreReadWithAi.spec.ts`: update `getUkSocScoringContext` mock → `getSocScoringContext`, verify `country` forwarding for US profiles (including `soc: null`), and verify prompt wording.
- [ ] 4.4 Update profile API endpoints and tests:
  - `server/api/account/skills/suggest.get.ts`: call `getSocSkills(soc)` (the US switch is checked inside it, task 4.1, so the endpoint has no check of its own); preserve catch-and-redact error handling returning `{ soc, skills: [], unavailable: true }`; remove `"until 10c"` comment.
  - `server/api/account/cv/transfer-factors.post.ts`: no switch check of its own; it follows the switch through `getTransferFactorForSocs` → `getSocSkills`.
  - `server/api/account/skills/tests/suggest.spec.ts` & `server/api/account/cv/tests/transferFactors.spec.ts`: stub `usAccountsEnabled` in `useRuntimeConfig`, test US skills suggestions and transfer factors with `usAccountsEnabled` both `true` and `false` (≥80% per-file coverage).

## 5. Firestore Security Rules, Attribution & UI Verification

- [ ] 5.1 Update `firestore.rules` to add `match /usa_soc_skills/{id} { allow read, write: if false; }` alongside `uk_soc_skills`, add `'usa_soc_skills'` to both server-only denial blocks in `tests/firestore.spec.ts`, and verify `pnpm test:rules`.
- [ ] 5.2 Update `app/pages/data-sources.vue`, `i18n/locales/en-GB/data-sources.json`, `i18n/locales/en-US/data-sources.json`, and `cspell.config.json` (`CODE_STANDARDS.md` §6):
  - Add `{ id: 'onet-crosswalk', icon: Layers, href: 'https://www.onetcenter.org/crosswalks.html', modified: true, usAccounts: true }` under `usa` in `GROUPS` (gated by `usAccountsOn` = `consumerAccountsEnabled && usAccountsEnabled`).
  - Add `<p v-if="usAccountsOn">` rendering `data-sources.licence.onet` with a CC BY 4.0 link (`https://creativecommons.org/licenses/by/4.0/`) inside `data-sources-licence`.
  - Add `sources.onet-crosswalk` (`heading`, `body`, `cadence`, `attribution`, `modified`) and `licence.onet` in both `en-GB` and `en-US` in lockstep, including USDOL/ETA, CC BY 4.0, O\*NET® "edits or additions" wording, crosswalk/ESCO versions (`ESCO–O*NET Crosswalk v1`, `O*NET-SOC 2019 to 2018 SOC Crosswalk`, `ESCO v1.2.1`), ESCO required credit, modification note, `support{'@'}amiunderpaid.com` (`{'@'}`), and `[JOSH_WORDING: ...]` on new draft copy; update `cspell.config.json` if needed and run `pnpm lint:i18n`.
  - Update `app/pages/tests/data-sources.spec.ts` to assert `#onet-crosswalk` and `licence.onet` render only when both `consumerAccountsEnabled` and `usAccountsEnabled` are `true`.
- [ ] 5.3 Confirm UI components (`app/pages/account/score.vue`, `app/components/Account/CvScore/Checklist.vue`, `app/components/Account/CvScore/Areas.vue`, `app/components/Account/ConfirmProfileForm.vue`, `app/pages/account/profile.vue`, `app/pages/account/reports/[id].vue`) have no remaining UK-only guards hiding skills, checklists, or ESCO credit links for US accounts.

## 6. End-to-End Tests (Mocked Endpoints, Declined Analytics Consent)

- [ ] 6.1 Update `e2e/cv-score.spec.ts` to test a US consumer (`country: 'usa'`, `socCode: '15-1252'`) on `/account/score` receiving **1. Skills checklist** (with ESCO link `/data-sources#esco`), submitting ticked skills via `PATCH /api/account/cv/versions/[version]/score`, and seeing the Skills score without `cv-score-general-rating`, alongside the existing `noList: true` general-rating test (mocked endpoints, Decline cookie banner, block `google-analytics.com`/`googletagmanager.com`).
- [ ] 6.2 Update `e2e/cv-confirm-form.spec.ts` to test a US consumer (`country: 'usa'`, `15-1252` + `15-1253`) receiving ESCO skill suggestions and non-minimum ESCO transfer factors (`0.1`–`0.5`) on `/account/profile` (mocked endpoints, Decline cookie banner, block Google hosts).
- [ ] 6.3 Update `e2e/us-take-home-living.spec.ts` (where the US `/data-sources` cards are already tested with the US switch on) to assert `/data-sources#onet-crosswalk` is visible with USDOL/ETA, O\*NET® "edits or additions" wording, CC BY 4.0, ESCO credit, and modified notice (Decline cookie banner, block Google hosts).

## 7. Local Verification Gate (`CODE_STANDARDS.md` §5 & `AGENTS.md` §3)

- [ ] 7.1 Run the offline US dry run (`pnpm import:esco:usa`), verify 0 errors, confirm crosswalk (`4,253` links, `43` `exactISCO` skipped, `3` missing v1.2.1 URIs skipped, `810` linked 2018 SOCs = `711` close + `99` broad) and `usa_job_groups` coverage (`1,111` docs: `668` `crosswalk-close`, `95` `crosswalk-broad`, `348` `group-fallback`), and inspect sample docs (`15-1252`, `19-1099`, `15-1250`, `11-0000`), and confirm the reported `usa_soc_skills` total is under `20 MB` (production `uk_soc_skills` is `11.0 MB`; the scoring catalogue loads a country's whole collection on a cold instance). If it isn't, stop and report the size before going further.
- [ ] 7.2 Run the US emulator import end-to-end (`pnpm import:esco:usa:emulator --execute` with `pnpm dev` stopped) and confirm `usa_soc_skills` (`1,111` docs) populates in the emulator without touching production.
- [ ] 7.3 Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage` with ≥80% per-file coverage across all four metrics, `pnpm test:e2e`, `pnpm test:rules`) and `NITRO_PRESET=vercel pnpm build` (confirming `~/amiunderpaid-data` and `@huggingface/transformers` are absent from `.vercel/output`), fixing any issues.
- [ ] 7.4 Run `agy-pr-review -p -b main`, verify every finding against the code, fix real issues in separate commits, re-run `pnpm test:verify`, and confirm `[APPROVE AND MERGE]`.

## 8. Deploy & Post-Merge Production Rollout (Archives in Follow-up PR per AGENTS.md §3 Phase 3.5)

- [ ] 8.1 Merge PR to `main` so CI deploys `firestore.rules` (locking `usa_soc_skills` as server-only) and `/data-sources` to production (`usAccountsEnabled` stays off in production until all of Phase 10 ships).
- [ ] 8.2 Run `pnpm import:esco:usa:production` (read-only dry run against live `usa_job_groups`) and check its summary, then `pnpm import:esco:usa:production --execute` (loads `.env`; `FIRESTORE_EMULATOR_HOST` unset) to populate production `usa_soc_skills`.
- [ ] 8.3 Run a read-only check on production `usa_soc_skills`: confirm `1,111` `usa-*-esco-v1.2.1` docs, spot-checking `usa-15-1252-esco-v1.2.1` (`crosswalk-close`), a `crosswalk-broad` doc, `usa-19-1099-esco-v1.2.1` (`group-fallback`), and `usa-00-0000-esco-v1.2.1`, and confirm `/data-sources` hides `#onet-crosswalk` while `usAccountsEnabled` is off.
- [ ] 8.4 Follow-up PR: add `'usa_soc_skills'` to `SEED_COLLECTIONS` in `scripts/emulator-seed.ts` (with `scripts/tests/emulator-seed.spec.ts`), run `pnpm seed:pull`, and confirm `pnpm dev` loads `usa_soc_skills` into local emulators.
- [ ] 8.5 Before turning `usAccountsEnabled` on in production: Josh signs off the `[JOSH_WORDING]` strings in `i18n/locales/{en-GB,en-US}/data-sources.json` (carried forward with Phase 10 sign-off if not done in 8.4).
- [ ] 8.6 Archive `us-cv-skills` (`pnpm dlx @fission-ai/openspec archive us-cv-skills --yes`) in a follow-up PR once the production import and verification pass.
