<!-- cspell:ignore DVLA esco govuk isco licxocc occcode oews onet stfips -->

# Tasks: Define Your Path — Whole Tree, Hard Requirements & Closest Move (Phase 6d-1)

## 1. Whole Tree (`short keys`), Filter Facts & Closest Move (`shared/utils/skills.ts`)

- [ ] 1.1 Extend `shared/utils/skills.ts` using relative imports only (`CODE_STANDARDS.md` §8) and `T[]` array types (`CODE_STANDARDS.md` §11), leaving `CareerPathsResponse` untouched:
  - Add types `TreeJobMeta` (`{ t, g, p, m, h }` with JSDoc comments mapping each short key to `title`, `groupTitle`, `nationalPay`, `isManagement`, `hasHardRequirement`), `StoredTreeRoute` (`{ s, o, sc }` mapped to `socs`, `overlaps`, `score`), `StoredCareerPathTree` (`{ j, r }`), and `UkRegulatedProfessionDoc` (`{ country, slug, name, nations, regulators, sectors, regulationType, matchedSocs, dataYear, importedAt }`).
  - Export `UK_REGULATED_PROFESSIONS_COLLECTION = 'uk_regulated_professions'` and deterministic doc-id helper `ukRegulatedProfessionDocId(slug, dataYear)` (`uk-${slug}-${dataYear}`).
  - Extend `SocCareerPathsSummary` with `tree?: StoredCareerPathTree`; extend `CareerPathNode` with `hasHardRequirement?: boolean`; extend `SocSkillsDoc` with `hasHardRequirement?: boolean` and `requirementSources?: string[]`.
  - Generalise `buildCareerPaths(startSoc, nodesBySoc, displayTitles?)` (extending the existing function, not adding a parallel one):
    - Reserve one slot in `free` for the single `1`-move route to the closest job (`overlap >= CLOSE_OVERLAP`, `0.30`) paying the same or more (`startPay > 0 && endPay >= startPay`), breaking 2-decimal overlap ties (`Math.round(overlap * 100)`) by `score` descending (so `6135` selects `6136 Senior care workers` over `6134`), before filling remaining slots under `PATH_MAX_PER_END_JOB` (`2`) and `PATH_MAX_PER_FIRST_STEP` (`2`) and keeping `free` sorted by `routes` rank.
    - Build `tree: { j, r }` whenever `routes.length > 0`, recording each distinct step SOC once in `j` (`m: startCountry === 'uk' ? node.major === 1 : soc.startsWith('11-')`, `h: node.hasHardRequirement === true`) and keeping `o` rounded to `1e4` on every route in `r`.
- [ ] 1.2 Extend `shared/utils/tests/skills.spec.ts` (`>= 80%` per-file coverage across all 4 metrics) to cover:
  - Full `tree` short-key structure, route order, `j` deduplication, `m` (UK major `1` and US `11-xxxx`), `h`, and `o` precision for every filter fact.
  - Closest-move reservation: a `6135` care-worker fixture (`6136` at `0.4321`/`+9%` and `6134` at `0.4334`/`+5%` beating higher-pay `6117 -> 6116`), ties, no qualifying close same-or-more-pay move (`startPay === null`, all pay cuts, or `overlap < CLOSE_OVERLAP`), and strict adherence to `PATH_MAX_PER_END_JOB` and `PATH_MAX_PER_FIRST_STEP`.
  - `ukRegulatedProfessionDocId` validation and deterministic formatting.

## 2. Hard-Requirement Data, Parsing & Matching (`scripts/career-map/`, `package.json`)

- [ ] 2.1 Install `mdb-reader` (`^3.1.0` or latest MIT, pure JS/TS with zero native dependencies) in `devDependencies` via `pnpm add -D mdb-reader` (never imported from `app/**`, `server/**`, or `shared/**`).
- [ ] 2.2 Create `scripts/career-map/hardRequirements.ts` (new file — justified because `map.ts` owns UK ESCO/ISCO joins and `onet.ts` owns US O\*NET crosswalk joins; hard-requirement parsing reads two new datasets — ARC WID `.mdb` licences and GOV.UK Regulated Professions Register HTML + GOV.UK DVLA/taxi list — via relative imports only per `CODE_STANDARDS.md` §8):
  - Parse `WID28LicenseSTallExport202410.mdb` tables (`license`, `licxocc`, `LicXInd`) via `mdb-reader`, filter to active (`inactive === '0'`), non-industry-restricted (`!LicXInd`) records across `51` jurisdictions (`stfips` `01`–`56`, excluding territories `60`, `66`, `69`, `72`, `78`) plus federal (`stfips === '00'`), reuse `onetToSoc2018Map` (`./onet`) to map `8`-digit `occcode` to `2018` SOC, flag `states.size >= 26 || federal.size > 0`, and aggregate US umbrella groups via `widerPrefixes` (`./onet`) and `DONOR_SHARE` (`0.5`).
  - Parse the three GOV.UK Regulated Professions Register HTML search files (`parseRprSearchHtml(html, regulationType)`), match UK/England `licensing` and `certification` entries (including trade/transport licences `9231`, `5315`, `8215`, `8231`, `8232`, `2121`) via `RPR_SOC_OVERRIDES` + `bge-small` (`./embed`) restricted to unit titles and unambiguous coding-index titles (zero false positives on `6135` or `2133`), merge hand-checked GOV.UK statutory licences (`8211`, `8212` via `https://www.gov.uk/become-lorry-bus-driver`; `8213` via `https://www.gov.uk/taxi-driver-licence`) and separate professional-body groups (`2224`, `2421`, `2422`, `2423`, `2435`, `2452`, `2453`, `2454`), and build `uk_regulated_professions` docs (`uk-${slug}-2026`).
- [ ] 2.3 Extend `scripts/career-map/sources.ts` to add `DOL_SOURCE_FILES.licensedOccupations` (`~/amiunderpaid-data/dol/licensed-occupations/WID28LicenseSTallExport202410.mdb`), `RPR_SOURCE_DIR` (`~/amiunderpaid-data/govuk/regulated-professions`), `loadUsLicenceDatabase()`, and `loadRegulatedProfessionsHtml()` (reading local snapshots only, failing clearly with download instructions if missing).
- [ ] 2.4 Create `scripts/career-map/tests/hardRequirements.spec.ts` (note: `vitest.config.ts` `coverage.include` excludes `scripts/**` and stays unchanged) covering:
  - US `.mdb` row filtering (`inactive`, `LicXInd`, territories vs `51` jurisdictions, `>= 26` states vs federal `00`), `onetToSoc2018Map` reuse, and `widerPrefixes` umbrella aggregation (`>= 50%` vs `< 50%`).
  - Parsing a saved RPR search HTML snapshot (matching real `rpr-listing__profession-title` markup across `licensing`/`certification`/`accreditation`, rejecting unexpected/empty HTML), devolved-only exclusion (`6135`), `RPR_SOC_OVERRIDES`, hand-checked DVLA/taxi additions (`8211`–`8213`), separate legal vs professional-body `requirementSources`, and deterministic `uk_regulated_professions` doc IDs.

## 3. Offline Import & Emulator Seed (`scripts/`)

- [ ] 3.1 Extend `scripts/import-esco-skills.ts` (relative imports only, `CODE_STANDARDS.md` §8):
  - Add `--fetch-rpr` to download the 3 OGL v3.0 RPR search views to `~/amiunderpaid-data/govuk/regulated-professions/`: validate HTTP `200`, parse non-empty profession cards (`parseRprSearchHtml`), write via `.tmp` rename only if all 3 succeed so network errors or unexpected pages never overwrite or leave partial snapshots.
  - Wire UK (`matchUkHardRequirements`) and US (`resolveUsHardRequirements`) into `ukPayload` / `buildImportPayload` and `usPayload` / `buildUsImportPayload`, setting `hasHardRequirement` and `requirementSources` on each `SocSkillsDoc` before `withScoringView` builds `paths.tree`, and writing `uk_regulated_professions` (`281` docs) during UK `--execute`.
  - Verify every `uk_soc_skills` / `usa_soc_skills` doc stays under `MAX_DOC_BYTES` (`900 KiB`) and splits writes via `batchDocs` (`500` docs / `8 MiB`).
  - Extend `renderSummary` and `renderUsSummary` (via `treeSummaryLines`, `changedFreePathsLines`, `hardRequirementSummaryLines`) to print: short-key `tree` byte sizes (median/max tree KB, largest doc KB), filter-table route counts, **every changed free `5`** (before vs after closest-move reservation), **all UK legal matches (RPR + DVLA/taxi URLs) listed separately from professional-body groups** + sample unmatched RPR entries, and US flagged/federal/umbrella counts + sample surprises.
- [ ] 3.2 Extend `scripts/tests/import-esco-skills.spec.ts` (keeping `vitest.config.ts` unchanged) covering hard-requirement wiring in `buildImportPayload` and `buildUsImportPayload`, short-key `tree` storage + `MAX_DOC_BYTES` check, `changedFreePathsLines` + `hardRequirementSummaryLines` + `treeSummaryLines`, and the `"runs under plain tsx"` alias-free import check across all imported modules (`hardRequirements.ts` and `mdb-reader` included).
- [ ] 3.3 Extend `scripts/emulator-seed.ts` (`SEED_COLLECTIONS`, keeping `assertSnapshotsExist` guard intact) to include `'uk_regulated_professions'`, and update `scripts/tests/emulator-seed.spec.ts`.

## 4. Security Rules & Request-Path Isolation (`firestore.rules`, `server/`)

- [ ] 4.1 Add `match /uk_regulated_professions/{id} { allow read, write: if false; }` to `firestore.rules` and add `'uk_regulated_professions'` to the server-only and signed-out tests in `tests/firestore.spec.ts`.
- [ ] 4.2 Confirm `server/utils/consumer/paths.ts` (`getConsumerPaths`) reads only `stored.free`, `stored.moreRoutes`, and `stored.moreEndJobs` and never returns `stored.tree` or locked routes (unchanged `GET /api/account/paths` response), and add a unit test in `server/utils/consumer/tests/paths.spec.ts` (`>= 80%` per-file coverage) with a populated `paths.tree` proving zero extra routes leave the server.

## 5. Local Verification & Antigravity Review (Pre-Merge)

- [ ] 5.1 Run `pnpm import:esco -- --fetch-rpr`, place `WID28LicenseSTallExport202410.mdb` under `~/amiunderpaid-data/dol/licensed-occupations/`, run local dry runs (`pnpm import:esco` and `pnpm import:esco:usa`), and verify tree sizes, filter counts, changed free `5`s, and hard-requirement matches; run `pnpm import:esco:emulator --execute` and `pnpm import:esco:usa:emulator --execute`.
- [ ] 5.2 Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage` with `>= 80%` per-file coverage across `coverage.include`, `pnpm test:e2e`, `pnpm test:rules`) and resolve every failure.
- [ ] 5.3 Run `agy-pr-review -p -b main`, fix any real findings as separate commits, re-run `pnpm test:verify`, and confirm `[APPROVE AND MERGE]`. (Do NOT archive yet: rollout tasks in Section 6 run post-merge per `AGENTS.md` Phase 3 step 5.)

## 6. Post-Merge Production Rollout & Follow-Up Archive (`CODE_STANDARDS.md` §10)

- [ ] 6.1 **Wait for Josh to merge the 6d-1 PR to `main`** (code only; production data stays untouched until Josh's sign-off).
- [ ] 6.2 **Pre-flight read-only dry run against production:** Run `pnpm import:esco:production` and `pnpm import:esco:usa:production` (without `--execute`), printing short-key `tree` sizes, `batchDocs` counts, filter counts, **every changed free `5`** (UK and US), UK legal vs professional-body matches + unmatched RPR samples, and US federal/state/umbrella matches.
- [ ] 6.3 **Josh's go-ahead:** Present the Section 6.2 dry-run output to Josh and obtain explicit approval before any production write.
- [ ] 6.4 **Production re-import:** Execute `pnpm import:esco:production --execute` and `pnpm import:esco:usa:production --execute` (batches split by `500` count and `8 MiB` size via `batchDocs`), and read-only spot-check `uk_soc_skills` (`6135`, `8211`, `2421`, `2134`), `usa_soc_skills` (`15-1252`, `29-1141`, `53-3032`, `41-2031`), and `uk_regulated_professions` (`281` docs).
- [ ] 6.5 **Refresh emulator seed:** Run `pnpm seed:pull` to update `.emulator-seed/` (including `uk_regulated_professions.ndjson`) and verify `pnpm seed:emulator` loads cleanly with the `scripts/emulator-seed.ts` guard.
- [ ] 6.6 **Follow-up archive PR:** Archive `paths-whole-tree-data` (`pnpm dlx @fission-ai/openspec archive paths-whole-tree-data --yes`), sync `openspec/specs/`, run `pnpm test:verify` and `agy-pr-review -p -b main`, and open the archive PR (`AGENTS.md` Phase 3 step 5).
