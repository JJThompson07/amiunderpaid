<!-- cspell:ignore esco isco Competences -->

## 1. Pre-flight Checks (CODE_STANDARDS §10 — Verify Real Data & Build)

- [x] 1.1 Confirm the local source files and exact column headers in `~/amiunderpaid-data/`:
  - `~/amiunderpaid-data/ons/soc2020-coding-index/soc2020volume2thecodingindexexcel03122025.xlsx` (`SOC2020 framework` cols E/F; `SOC2020 coding index` cols G/H/M/V).
  - `~/amiunderpaid-data/esco/v1.2.1/occupations_en.csv` (`conceptUri`, `iscoGroup`, `preferredLabel`, `altLabels`), `occupationSkillRelations_en.csv` (`occupationUri`, `skillUri`, `relationType`), and `skills_en.csv` (`conceptUri`, `preferredLabel`, `altLabels`, `skillType`, `reuseLevel`, `description`, `modifiedDate` — noting the 21 duplicate `conceptUri` rows with identical `preferredLabel` and differing `modifiedDate`).
- [x] 1.2 Confirm `@huggingface/transformers` remains in `devDependencies` (not `dependencies`) in `package.json` and is never imported by `app/`, `server/`, or `shared/`. After implementing Layers 1–5, verify `NITRO_PRESET=vercel pnpm build` leaves `@huggingface/transformers` and `~/amiunderpaid-data` out of `.vercel/output`.

## 2. Shared Skills Primitives (`shared/utils/skills.ts`)

- [x] 2.1 Create `shared/utils/skills.ts` exporting:
  - `ESCO_VERSION = 'v1.2.1'`, `ESCO_SKILLS_COLLECTION = 'esco_skills'`, `UK_SOC_SKILLS_COLLECTION = 'uk_soc_skills'`.
  - Weight & overlap constants: `ESSENTIAL_WEIGHT = 1`, `OPTIONAL_WEIGHT = 0.5`, `CORE_WEIGHT = 0.5`, `ESSENTIAL_SHARE = 0.5`, `USABLE_CORE_SKILLS = 5`, `CLOSE_OVERLAP = 0.3`, `MIN_TRANSFER = 0.1`, `MAX_TRANSFER = 0.5`.
  - Deterministic ID helpers: `extractEscoSkillId(conceptUri)`, `escoSkillDocId(skillId, version)`, and `ukSocSkillsDocId(soc, version)` (validating 4-digit SOC code and non-empty URL-safe skill ID).
  - Types (`SkillImportance`, `EscoSkillType`, `EscoReuseLevel`, `EscoSkillDoc`, `SocSkillEntry`, `SocSkillJoinMethod`, `SocSkillsDoc`) using `type` (not `interface`) and `T[]` array syntax (`CODE_STANDARDS.md` §11).
  - Pure scoring/overlap helpers: `skillImportanceOf`, `overlap`, `transferFactor`, `skillWeightMap`, `transferFactorBetween`.
- [x] 2.2 Create `shared/utils/tests/skills.spec.ts` covering ID extraction/validation, `skillImportanceOf` boundary (an `essentialShare` of `0.5` vs `< 0.5`), weighted Jaccard `overlap`, `transferFactor` curve (`0` → `0.1`, `0.15` → `0.3`, `0.3` → `0.5`, `0.9` → `0.5`), and `transferFactorBetween` (including empty lists), achieving ≥80% coverage across statements, branches, functions, and lines.

## 3. Reuse & Extend `scripts/career-map/`

- [x] 3.1 Update `scripts/career-map/map.ts` to import `CLOSE_OVERLAP`, `CORE_WEIGHT`, `ESSENTIAL_WEIGHT`, `MAX_TRANSFER`, `MIN_TRANSFER`, `OPTIONAL_WEIGHT`, `USABLE_CORE_SKILLS`, `overlap`, and `transferFactor` from `../../shared/utils/skills` using a relative import (`CODE_STANDARDS.md` §8) and re-export them for `report.ts` and `run.ts`.
- [x] 3.2 Update `scripts/career-map/sources.ts` to:
  - Define `IGNORED_ESCO_LABELS` as `'driver'` only (Josh, 18 Dec 2026, from the 7.1 label report: `'mover'` decided no title) and filter them in `escoOccupations(records, ignoredLabels = IGNORED_ESCO_LABELS)`. Add another label only after the label report in 7.1 shows it causing false matches and Josh agrees.
  - Add `escoSkills(records)` parsing `skills_en.csv` with `column()`, deduplicating by `conceptUri` keeping the latest `modifiedDate`, and extracting `extractEscoSkillId` via relative import from `../../shared/utils/skills`.
  - Extract `loadSkillsSources()` (ONS SOC 2020 coding index + ESCO CSVs without requiring ASHE Table 14.7a) and have `loadSources()` reuse it.
- [x] 3.3 Carry an essential share through `scripts/career-map/map.ts`: `occupationSkills` also records `1` for an essential skill and `0` for an optional one, and `buildIscoProfiles`, `buildSocProfiles` and `buildTitleProfiles` blend it with the same shares as `weight` into `SocProfile.essential`. `weight`, overlaps, `coreSkillCount` and the career map report stay unchanged (the existing tests must pass untouched apart from `CLOSE_OVERLAP`).
- [x] 3.4 Update `scripts/career-map/tests/careerMap.spec.ts` for `CLOSE_OVERLAP = 0.3` (`transferFactor(0.15) === 0.3`, `transferFactor(0.3) === 0.5`), `IGNORED_ESCO_LABELS` filtering, `escoSkills` deduplication/validation, and the essential share (a unit matched to one occupation: optional skill weight `0.5` / share `0`, essential skill `1` / `1`; a skill essential in one of two equally weighted occupations and optional in the other: share `0.5`), confirming all tests in `scripts/career-map/tests/` pass.

## 4. Offline ESCO Import Script (`scripts/import-esco-skills.ts`)

- [x] 4.1 Create `scripts/import-esco-skills.ts` using relative imports only (`CODE_STANDARDS.md` §8), reusing `scripts/career-map/` (`embed.ts`, `sources.ts`, `map.ts`) and `../../shared/utils/skills`:
  - `buildImportPayload(sources, vectors, now)` runs the semantic join (`Xenova/bge-small-en-v1.5`, threshold `0.85`, same ISCO-08 group, ISCO-08 fallback), builds `EscoSkillDoc[]` and `SocSkillsDoc[]` (with `weight` and `essentialShare` rounded to 6 decimals, `importance: skillImportanceOf(essentialShare)`, `coreSkillCount`, `skillLevel`, `country: 'uk'`), and validates invariants (412 SOC units, valid weights, no missing skill references, valid doc IDs) before any write.
  - `parseImportFlags(argv)` parses `--execute`, `--emulator`, `--production` and refuses invalid combinations (`--emulator` + `--production`, or `--execute` without a target).
  - Default mode (no `--execute`): read-only dry run printing counts, coverage, zero-skill units (`5443`), sample SOC summaries with their essential and desirable counts, and the label report (for each ignored label, the occupations it's removed from and the index titles it would have matched; title-joined / fallback / with-skills counts with and without the ignore list), with zero Firestore writes.
  - `--emulator --execute`: checks `FIRESTORE_EMULATOR_HOST` and a `demo-` project ID (`GCLOUD_PROJECT || FIREBASE_PROJECT_ID`) **before the first write**, then writes `esco_skills` and `uk_soc_skills` in 500-doc `WriteBatch` commits.
  - `--production --execute`: refuses if `FIRESTORE_EMULATOR_HOST` is set, loads `.env` (`FIREBASE_SERVICE_ACCOUNT_BASE64`), and writes `esco_skills` and `uk_soc_skills` in 500-doc `WriteBatch` commits.
- [x] 4.2 Add `"import:esco": "tsx scripts/import-esco-skills.ts"` to `package.json`.
- [x] 4.3 Create `scripts/tests/import-esco-skills.spec.ts` testing:
  - Flag parsing & safety gates (dry run writes nothing, `--execute` without target throws, `--emulator` + `--production` throws, `--emulator --execute` refuses missing `FIRESTORE_EMULATOR_HOST` or non-`demo-` project before any write, `--production --execute` refuses when `FIRESTORE_EMULATOR_HOST` is set).
  - `buildImportPayload` (essential vs desirable from `essentialShare`, including an optional-only skill at weight `0.5` staying desirable, deterministic IDs, empty-skill fallback unit like `5443`, invariant errors).
  - Batched Firestore writes (500-doc batch splitting).
  - `"runs under plain tsx"` import-graph walk confirming zero `~~`, `~`, or `#` Nuxt aliases anywhere in `scripts/import-esco-skills.ts`'s dependency tree (`CODE_STANDARDS.md` §8).

## 5. Server Read Model (`server/utils/skills.ts`)

- [x] 5.1 Create `server/utils/skills.ts` using relative import `../../shared/utils/skills` and `./firebase` (`useAdminFirestore()`):
  - `getUkSocSkills(soc, options?)` returning `SocSkillsDoc | null` (validating `SOC_CODE_PATTERN`, bounded TTL cache, propagating Firestore errors uncached).
  - `getTransferFactorForSocs(fromSoc, toSoc, options?)` returning `MAX_TRANSFER` when `fromSoc === toSoc`, `transferFactorBetween` when both exist, and `MIN_TRANSFER` when either is missing or empty.
  - Test helpers `clearSkillsCache()` and `skillsCacheSize()`.
- [x] 5.2 Create `server/utils/tests/skills.spec.ts` (mocking `useAdminFirestore()`) covering valid/invalid SOC codes, missing docs, cache hits/expiry/eviction, Firestore error propagation (not cached), and `getTransferFactorForSocs` (same SOC, overlapping SOCs, missing SOC), achieving ≥80% per-file coverage across all four metrics.

## 6. Firestore Security Rules & ESCO Attribution

- [x] 6.1 Update `firestore.rules` to add `match /esco_skills/{id} { allow read, write: if false; }` and `match /uk_soc_skills/{id} { allow read, write: if false; }`.
- [x] 6.2 Update `tests/firestore.spec.ts` to add `'esco_skills'` and `'uk_soc_skills'` to the server-only collection denial tests (unauthenticated, authenticated, and admin clients all denied) and run `pnpm test:rules`.
- [x] 6.3 Update `app/pages/data-sources.vue`, `i18n/locales/en-GB/data-sources.json`, and `i18n/locales/en-US/data-sources.json` (`CODE_STANDARDS.md` §6):
  - Add `{ id: 'esco', icon: Layers, href: 'https://esco.ec.europa.eu/' }` under `uk` in `GROUPS`, rendered (card and `licence.esco` sentence) only when `useRuntimeConfig().public.consumerAccountsEnabled === true`, mirroring `app/pages/privacy-policy.vue`.
  - Add `sources.esco` (`heading`, `body`, `cadence`, `attribution`) and `licence.esco` in both `en-GB` and `en-US`, rendered inside `data-sources-licence`. The licence's sentence `"This service uses the ESCO classification of the European Commission."` is used as written; the modification notice, heading, body, cadence and `licence.esco` are `[JOSH_WORDING: …]` drafts (draft notice: `"Am I Underpaid has modified this classification by mapping ESCO v1.2.1 occupations onto UK SOC 2020 unit groups."`).
  - Update `cspell.config.json` if `pnpm spellcheck` flags any ESCO terms (`esco`, `isco`, `Competences`), and run `pnpm lint:i18n`.
- [x] 6.4 Update `e2e/living-costs.spec.ts` (the `/data-sources` test; e2e builds have the switch on) to assert `#esco` is visible, links to `https://esco.ec.europa.eu/`, and displays `"This service uses the ESCO classification of the European Commission."` plus the modification notice (declining analytics consent and blocking GA/GTM per `CODE_STANDARDS.md` §10).

## 7. Local Verification Gate (`CODE_STANDARDS.md` §5 & `AGENTS.md` §3)

- [x] 7.1 Run the offline dry run (`pnpm import:esco`) and confirm 13,939 ESCO skills, 412 SOC units and zero errors. Report the counts (title-joined, ISCO-fallback, with skills, with 5+ essential skills; the career map test had 397 / 15 / 411 before the ignore list), the essential/desirable split for `2134`, `8214` and `9252`, and the label report to Josh, and wait for his OK on the ignore list before the emulator import.
- [x] 7.2 Test the emulator import end-to-end against local emulators (`pnpm import:esco:emulator --execute` with `pnpm dev` stopped: it starts the emulators itself and exports to `.emulator-data` on exit) and confirm `esco_skills` (`13,939` docs) and `uk_soc_skills` (`412` docs) populate in the emulator without touching production.
- [x] 7.3 Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage` with ≥80% per-file coverage across all four metrics, `pnpm test:e2e`, `pnpm test:rules`) and confirm 0 errors and 0 warnings.
- [x] 7.4 Run `NITRO_PRESET=vercel pnpm build` and verify `@huggingface/transformers` and `~/amiunderpaid-data` do not appear in the Nitro output.
- [x] 7.5 Run `agy-pr-review -p -b main`, verify every finding against the code, fix real findings in their own commits, re-run `pnpm test:verify`, and confirm `[APPROVE AND MERGE]`.

## 8. Deploy & Post-Merge Production Import

- [x] 8.1 Merge PR to `main` so CI deploys `firestore.rules` (locking `esco_skills` and `uk_soc_skills` as server-only) and the updated `/data-sources` page to production.
- [x] 8.2 Run `pnpm import:esco` (dry run) locally, then run `pnpm import:esco:production --execute` (it loads `.env` for `FIREBASE_SERVICE_ACCOUNT_BASE64`; `FIRESTORE_EMULATOR_HOST` must be unset) to populate production Firestore.
- [x] 8.3 Verify production Firestore counts (`esco_skills` = `13,939` `esco-v1.2.1-*` docs; `uk_soc_skills` = `412` `uk-*-esco-v1.2.1` docs, spot-checking `uk-2134-esco-v1.2.1`, `uk-8214-esco-v1.2.1` without `"hearse driver"`, and `uk-5443-esco-v1.2.1`), and verify `https://www.amiunderpaid.co.uk/data-sources` does **not** show the ESCO card or licence line yet (the consumer switch is off in production; e2e covers the card with it on).
- [x] 8.4 Add `esco_skills` and `uk_soc_skills` to `SEED_COLLECTIONS` in `scripts/emulator-seed.ts` (with its test), run `pnpm seed:pull`, and confirm `pnpm dev` loads both collections into the emulator. Small follow-up PR.
- [ ] 8.5 Before the switch goes on (3a): Josh signs off the ESCO `[JOSH_WORDING]` strings in `data-sources.json` with the rest of the user section's wording. **Carried forward at archive (2026-12-18):** tracked in FEATURE_STEPS.md under 2c and to be a task in the 3a change; it can't be done before 3a.
- [x] 8.6 Once production import and verification pass, archive this change (`pnpm dlx @fission-ai/openspec archive skills-data-import --yes`) in a follow-up PR (`AGENTS.md` Phase 3 archive exception for post-merge rollout tasks).
