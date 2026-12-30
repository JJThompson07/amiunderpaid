<!-- cspell:ignore esco govuk isco oews onet -->

# Tasks: Define Your Path — Whole Tree, Qualifications & Closest Move (Phase 6d-1)

## 1. Whole Tree, Filter Facts & Closest Move (`shared/utils/skills.ts`)

- [ ] 1.1 Extend `shared/utils/skills.ts` using relative imports only (`CODE_STANDARDS.md` §8) and `T[]` array types (`CODE_STANDARDS.md` §11):
  - Add types `TreeJobMeta` (`{ title, groupTitle, nationalPay, isManagement, needsQualification }`), `StoredTreeRoute` (`{ socs, overlaps, score }`), `StoredCareerPathTree` (`{ jobs, routes }`), and `UkRegulatedProfessionDoc` (`{ country, slug, name, nations, regulators, sectors, regulationType, matchedSocs, dataYear, importedAt }`).
  - Export `UK_REGULATED_PROFESSIONS_COLLECTION = 'uk_regulated_professions'` and deterministic doc-id helper `ukRegulatedProfessionDocId(slug, dataYear)` (`uk-${slug}-${dataYear}`).
  - Extend `SocCareerPathsSummary` with `tree?: StoredCareerPathTree`; extend `CareerPathNode` with `needsQualification?: boolean`; extend `SocSkillsDoc` with `needsQualification?: boolean`, `typicalEducation?: string | null` (US), and `qualificationSources?: string[]` (UK); extend `CareerPathsResponse` (`'ready'` variant) with optional `unlocked?: boolean` for 6d-2 reuse (no parallel response type).
  - Generalise `buildCareerPaths(startSoc, nodesBySoc, displayTitles?, options?)` (extending the existing function, not adding a parallel one):
    - Reserve one slot in `free` for the single `1`-move route to the closest job (`overlap >= CLOSE_OVERLAP`, `0.30`) paying the same or more (`startPay > 0 && endPay >= startPay`), breaking 2-decimal overlap ties (`Math.round(overlap * 100)`) by `score` descending (so `6135` selects `6136 Senior care workers` over `6134`), before filling the remaining slots under `PATH_MAX_PER_END_JOB` (`2`) and `PATH_MAX_PER_FIRST_STEP` (`2`) and keeping `free` sorted by `routes` rank.
    - Build `tree: { jobs, routes }` whenever `routes.length > 0`, recording each distinct step SOC once in `jobs` (`isManagement: startCountry === 'uk' ? node.major === 1 : soc.startsWith('11-')` derived from `soc` / `major`, `needsQualification: node.needsQualification === true`) and keeping `overlaps` rounded to `1e4` on every route.
- [ ] 1.2 Extend `shared/utils/tests/skills.spec.ts` (`>= 80%` per-file coverage across all 4 metrics) to cover:
  - Full `tree` size, route order, `jobs` deduplication, `isManagement` (UK major `1` and US `11-xxxx`), `needsQualification`, and `overlaps` precision for every filter fact.
  - Closest-move reservation: a `6135` care-worker fixture (`6136` at `0.4321`/`+9%` and `6134` at `0.4334`/`+5%` beating higher-pay `6117 -> 6116`), ties, no qualifying close same-or-more-pay move (`startPay === null`, all pay cuts, or `overlap < CLOSE_OVERLAP`), and strict adherence to `PATH_MAX_PER_END_JOB` and `PATH_MAX_PER_FIRST_STEP`.
  - `ukRegulatedProfessionDocId` validation and deterministic formatting.

## 2. Qualification Parsing, Matching & Source Loaders (`scripts/career-map/`)

- [ ] 2.1 Create `scripts/career-map/qualifications.ts` (new file — justified because UK ESCO joins live in `map.ts` and US O\*NET crosswalk joins live in `onet.ts`; qualification parsing reads two separate datasets — BLS Employment Projections `Table 1.2` and GOV.UK Regulated Professions Register HTML — via relative imports only per `CODE_STANDARDS.md` §8):
  - Parse BLS Employment Projections `Table 1.2` (`parseBlsEducationTable(rows)`), flag `US_QUALIFICATION_LEVELS` (`Doctoral or professional degree`, `Master's degree`), and aggregate `302` US umbrella groups from their detailed members via `widerPrefixes` (`resolveUsQualifications(groups, eduBySoc)`, flagging `>= 50%` member share per `DONOR_SHARE`).
  - Parse the three GOV.UK Regulated Professions Register HTML search files (`parseRprSearchHtml(html, regulationType)`), filter to UK/England entries and `licensing` + `certification` + curated `accreditation` professional bodies, and match to UK SOC 2020 unit groups (`matchUkQualifications`) via `RPR_SOC_OVERRIDES` + `bge-small` semantic similarity (`>= 0.85`) restricted to unit titles and unambiguous coding-index titles.
  - Build `uk_regulated_professions` docs (`buildUkRegulatedProfessionDocs`) with deterministic IDs (`uk-${slug}-2026`) and `dataYear`.
- [ ] 2.2 Extend `scripts/career-map/sources.ts` to add `BLS_SOURCE_FILES.employmentProjections` (`~/amiunderpaid-data/bls/employment-projections/occupation.xlsx`), `RPR_SOURCE_DIR` (`~/amiunderpaid-data/govuk/regulated-professions`), `loadBlsEducationRows()`, and `loadRegulatedProfessionsHtml()` (reading local snapshots only, failing clearly with fetch instructions if missing).
- [ ] 2.3 Create `scripts/career-map/tests/qualifications.spec.ts` (`>= 80%` per-file coverage) covering US `Table 1.2` parsing, `Doctoral` + `Master's` mapping, umbrella aggregation (`>= 50%` vs `< 50%`), missing `11-1031` fallback, UK RPR HTML parsing across `licensing`/`certification`/`accreditation`, devolved-only exclusion (`6135` unflagged), `RPR_SOC_OVERRIDES` (`2421`, `2411`, `2412`, `2211`–`2259`, `2451`–`2454`), unambiguous semantic matching, and deterministic doc IDs.

## 3. Offline Import & Emulator Seed (`scripts/`)

- [ ] 3.1 Extend `scripts/import-esco-skills.ts` (relative imports only, `CODE_STANDARDS.md` §8):
  - Add `--fetch-rpr` helper mode (optional convenience to save the 3 OGL v3.0 RPR search pages to `~/amiunderpaid-data/govuk/regulated-professions/`).
  - Wire `matchUkQualifications` into `ukPayload` / `buildImportPayload` and `resolveUsQualifications` into `usPayload` / `buildUsImportPayload`, setting `needsQualification` (plus `typicalEducation` / `qualificationSources`) on each `SocSkillsDoc` before `withScoringView` builds `paths.tree`, and returning `ukRegulatedProfessions` docs for `writeDocs`.
  - Verify every `uk_soc_skills` / `usa_soc_skills` doc stays under `MAX_DOC_BYTES` (`900 KiB`) and writes split cleanly via `batchDocs` (`500` docs / `8 MiB` JSON).
  - Extend `renderSummary` and `renderUsSummary` (via pure helpers `treeSummaryLines`, `changedFreePathsLines`, `qualificationSummaryLines`) to print: tree byte sizes (median/max tree KB, largest doc KB), filter-table route counts, **every changed free `5`** (before vs after closest-move reservation), and **every matched UK SOC** (flagging Major `5`–`9` licences and `2121` for review) + sample unmatched RPR entries + US education counts.
- [ ] 3.2 Extend `scripts/tests/import-esco-skills.spec.ts` (`>= 80%` per-file coverage) covering qualification wiring in `buildImportPayload` and `buildUsImportPayload`, `tree` storage + `MAX_DOC_BYTES` check, `changedFreePathsLines` + `qualificationSummaryLines` + `treeSummaryLines` output, and the existing `"runs under plain tsx"` alias-free import test across all imported modules (`qualifications.ts` included).
- [ ] 3.3 Extend `scripts/emulator-seed.ts` (`SEED_COLLECTIONS`, keeping `assertSnapshotsExist` guard intact) to include `'uk_regulated_professions'`, and update `scripts/tests/emulator-seed.spec.ts` (`>= 80%` coverage).

## 4. Security Rules & Request-Path Isolation (`firestore.rules`, `server/`)

- [ ] 4.1 Add `match /uk_regulated_professions/{id} { allow read, write: if false; }` to `firestore.rules` and add `'uk_regulated_professions'` to the server-only and signed-out tests in `tests/firestore.spec.ts`.
- [ ] 4.2 Confirm `server/utils/consumer/paths.ts` (`getConsumerPaths`) reads only `stored.free`, `stored.moreRoutes`, and `stored.moreEndJobs` and never returns `stored.tree` or locked routes (no change to `GET /api/account/paths` output shape), and add an explicit unit test in `server/utils/consumer/tests/paths.spec.ts` with a populated `paths.tree` proving zero extra routes leave the server (`>= 80%` coverage).

## 5. Local Verification & Antigravity Review (Pre-Merge)

- [ ] 5.1 Fetch the 3 RPR HTML snapshots to `~/amiunderpaid-data/govuk/regulated-professions/` (`--fetch-rpr`), run local dry runs (`pnpm import:esco` and `pnpm import:esco:usa`), and verify tree sizes, filter counts, changed free `5`s, and qualification matches; run `pnpm import:esco:emulator --execute` and `pnpm import:esco:usa:emulator --execute`.
- [ ] 5.2 Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage` with `>= 80%` per-file coverage, `pnpm test:e2e`, `pnpm test:rules`) and resolve every failure.
- [ ] 5.3 Run `agy-pr-review -p -b main`, fix any real findings as separate commits, re-run `pnpm test:verify`, and confirm `[APPROVE AND MERGE]`. (Do NOT archive yet: rollout tasks in Section 6 run post-merge per `AGENTS.md` Phase 3 step 5.)

## 6. Post-Merge Production Rollout & Follow-Up Archive (`CODE_STANDARDS.md` §10)

- [ ] 6.1 Merge the 6d-1 PR to `main` (code only; production data stays untouched until Josh's sign-off).
- [ ] 6.2 **Pre-flight read-only dry run against production:** Run `pnpm import:esco:production` and `pnpm import:esco:usa:production` (without `--execute`), printing:
  - doc sizes (median/max tree KB, largest doc KB, `batchDocs` batch counts `<= 8 MiB`),
  - filter counts against the `6d decisions` table,
  - **every changed free `5`** (UK and US),
  - **all UK qualification SOC matches + sample unmatched RPR entries, and US education counts + sample umbrella matches**.
- [ ] 6.3 **Josh's go-ahead:** Present the Section 6.2 dry-run output to Josh and obtain explicit approval (confirming `6135` / `6136`, any Major `5`–`9` or `2121` UK qualification edge cases, and US `Master's degree` vs `Doctoral` only).
- [ ] 6.4 **Production re-import:** Execute `pnpm import:esco:production --execute` and `pnpm import:esco:usa:production --execute` (splitting batches by `500` count and `8 MiB` size via `batchDocs`), and read-only spot-check `uk_soc_skills` (`6135`, `2134`), `usa_soc_skills` (`15-1252`, `29-1141`), and `uk_regulated_professions` (`281` docs).
- [ ] 6.5 **Refresh emulator seed:** Run `pnpm seed:pull` to update `.emulator-seed/` (including `uk_regulated_professions.ndjson`) and verify `pnpm seed:emulator` loads cleanly with the `scripts/emulator-seed.ts` guard.
- [ ] 6.6 **Follow-up archive PR:** Archive `paths-whole-tree-data` (`pnpm dlx @fission-ai/openspec archive paths-whole-tree-data --yes`), sync `openspec/specs/`, run `pnpm test:verify` and `agy-pr-review -p -b main`, and open the archive PR (`AGENTS.md` Phase 3 step 5).
