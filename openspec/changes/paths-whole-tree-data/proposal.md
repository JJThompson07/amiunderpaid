<!-- cspell:ignore anesthetists esco govuk isco oews onet -->

# Proposal: Define Your Path — Whole Tree, Qualifications & Closest Move (Phase 6d-1)

## Why

Phase **6b** (`define-your-path`) stored only the free top `5` paths and locked counts (`moreRoutes`, `moreEndJobs`) on each `uk_soc_skills` / `usa_soc_skills` doc, and Phase **6c** (`paths-web`) built the interactive web over those `5` paths. Phase **6d-1** (`paths-whole-tree-data`, `docs/user-login-feature/user-login-feature.md`, "6d decisions (Josh, 29 Dec 2026)") is the **data-only** foundation for 6d-2 (1-credit unlock, free filters, skill gaps, Keep going, saved chosen path, report) and 6d-3 (the AI dive). It ships no new UI, keeps `GET /api/account/paths` returning the exact same shape to un-unlocked users (zero locked routes ever sent), and fixes one live bug found on UK care workers (`6135`): reserving a place in the free `5` for the closest close move paying the same or more.

## What Changes

1. **Whole tree stored on each `uk_soc_skills` / `usa_soc_skills` doc (`shared/utils/skills.ts`, `scripts/import-esco-skills.ts`):**
   - Extend `buildCareerPaths` and `SocCareerPathsSummary` (`paths` on `SocSkillsDoc`) with `tree?: StoredCareerPathTree` holding:
     - `jobs`: a per-SOC lookup map (`Record<string, TreeJobMeta>`) stored once per distinct step SOC in the tree (`{ title, groupTitle, nationalPay, isManagement, needsQualification }`) instead of repeating job facts on every route (`28` median / `77` max UK jobs; `32` median / `96` max US jobs).
     - `routes`: every valid cycle-free route of `1`–`3` moves (`PATH_MAX_MOVES = 3`), rated (`rateCareerPath`) and sorted identically to `free`, storing `{ socs, overlaps, score }` (`overlaps` rounded to `1e4` so 6d-2 can evaluate "fewer big changes" `<= 1` move below `CLOSE_OVERLAP = 0.3` and "biggest pay cut on the way" `10/20/30/40%` + "same pay or more at the end" in the browser with zero further reads).
   - Verified on `.emulator-seed/`: `tree` adds median `19.3 KB` UK / `27.3 KB` US (max `49.3 KB` / `54.3 KB`; or `15.2 KB` / `22.4 KB` median with short keys), keeping the largest doc under `~255 KB` — well within `MAX_DOC_BYTES` (`900 KiB`).
   - Verified every count in the `6d decisions` filter table (`60 / 93 / 129 / 153`, `93`, `123`, `13` UK; `61 / 98 / 140 / 193`, `155`, `244`, `51` US) reproduces directly from `tree.routes` + `tree.jobs`.
   - **Locked-content boundary:** `uk_soc_skills` and `usa_soc_skills` remain server-only (`allow read, write: if false;` in `firestore.rules`). `GET /api/account/paths` (`getConsumerPaths` in `server/utils/consumer/paths.ts`) reads only `stored.free`, `stored.moreRoutes`, and `stored.moreEndJobs` and never sends `stored.tree` to anyone who has not unlocked (`CareerPathsResponse` extended in place for 6d-2 without creating parallel types).

2. **Skill-gap data strategy (`CODE_STANDARDS.md` §7 — measured choice):**
   - **Decision: read essential skills on unlocked requests via `getSocSkillsBatch` (`server/utils/skills.ts`), never duplicate them onto every tree doc.**
   - **Measured evidence:** Duplicating each tree job's essential skills (`{ skillId, label }` / `essentialSkillIds` + dictionary) onto every job's `paths.tree` adds `+38.3 KB` median (`+127.6 KB` max) UK and `+44.2 KB` median (`+211.3 KB` max) US (~`70 MB` of 77×–96× duplicated skill lists across `.emulator-seed/`), inflating every `getSocSkills` read for CV score, Other roles, and un-unlocked Paths. By contrast, `getSocSkillsBatch` already reads only the distinct tree SOCs (`28` median UK / `32` median US, max `77` / `96`) in **1 `db.getAll` RPC cold** and **0 Firestore reads warm** from `server/utils/skills.ts`'s `2000`-entry 6-hour cache (which holds all `1,523` UK + US docs), while un-unlocked requests issue **0** extra reads. Verified `2134 -> 2133` essential skill difference gives `11` (`13` essential in `2133`, `2` essential in `2134`).

3. **Qualification data for both countries (`scripts/career-map/qualifications.ts`, `scripts/career-map/sources.ts`, `scripts/import-esco-skills.ts`, `firestore.rules`, `tests/firestore.spec.ts`):**
   - **US (`~/amiunderpaid-data/bls/employment-projections/occupation.xlsx`, `Table 1.2`):** Read `Typical education needed for entry` (col M) for `2025 National Employment Matrix code` (col B). Covers `808` of `809` non-umbrella `usa_soc_skills` codes (`11-1031 Legislators` absent -> `false`). Propose flagging **`Doctoral or professional degree` + `Master's degree`** (`113` detailed SOCs, capturing doctors, dentists, pharmacists, lawyers, PAs, NPs, nurse anesthetists, OTs, SLPs, therapists, etc., leaving median `138` routes / `38` zero-route jobs — vs `73` SOCs / `187` median for `Doctoral or professional degree` only). The `302` US umbrella groups (`'—'` in Table 1.2) aggregate from their detailed child codes (`widerPrefixes(soc)`, `needsQualification: true` when `>= 50%` of member codes need one, matching `DONOR_SHARE = 0.5`).
   - **UK (Regulated Professions Register + professional bodies — pre-flight verified):**
     - **Pre-flight result:** `https://www.regulated-professions.service.gov.uk/professions/search` serves all `281` entries on one public HTML page under **Open Government Licence v3.0 (OGL v3.0), © Crown copyright**. Fetching the three `regulationTypes[]` views (`licensing` `156`, `certification` `42`, `accreditation` `83`) partitions every entry cleanly with zero detail-page scraping; the GOV.UK `"UK regulated professions and their regulators"` table (`210` rows / `156` distinct statutory entries, also OGL v3.0) is a statutory subset.
     - Store downloaded HTML snapshots under `~/amiunderpaid-data/govuk/regulated-professions/` (never fetched live during dry runs or tests).
     - Store the parsed RPR table in its own collection `uk_regulated_professions` (`CODE_STANDARDS.md` §7: deterministic doc IDs `uk-<slug>-2026` with `dataYear: 2026`), locked down with `allow read, write: if false;` in `firestore.rules`, a test in `tests/firestore.spec.ts`, and added to `SEED_COLLECTIONS` (with `assertSnapshotsExist` guard) in `scripts/emulator-seed.ts`.
     - Match UK/England RPR entries (`licensing`, `certification`, and expected professional-body `accreditation` entries — excluding devolved-only care-worker registrations so `6135` stays clean and optional post-nominals like `Chartered Manager`) plus curated non-statutory professional-body groups (`2421 Chartered and certified accountants`, `2422`, `2423`, `2435`, `2452`, `2453`, `2454`, `2224`) to SOC 2020 unit groups via explicit `RPR_SOC_OVERRIDES` + `bge-small` matching (`>= 0.85`) restricted to unit titles and unambiguous coding-index titles. Dry run prints every matched UK SOC (flagging Major `5`–`9` operational licences and `2121` for Josh's review) and sample unmatched entries before any write.

4. **A place in the free `5` for the closest move (`shared/utils/skills.ts`):**
   - Reserve one of the `PATH_FREE_MAX` (`5`) places in `buildCareerPaths` for the single `1`-move route to the closest job (`overlap >= CLOSE_OVERLAP`, `0.30`) paying the same or more (`startPay > 0 && endPay >= startPay`), when one exists, before filling the remaining places under `PATH_MAX_PER_END_JOB` (`2`) and `PATH_MAX_PER_FIRST_STEP` (`2`).
   - **Data check finding:** On `6135 Care workers and home carers`, `6134 Houseparents and residential wardens` (`0.4334`, `+5.1%`) and `6136 Senior care workers` (`0.4321`, `+9.1%`) both sit at `0.43` overlap. Tie-breaking 2-decimal overlap (`Math.round(overlap * 100)`) by `score` descending selects `6136 Senior care workers` (`+9%`) as intended (`21` UK / `212` US free `5`s change; `3` UK / `34` US where no free path even starts with that job). The dry run prints **every changed free `5`** (UK and US) for Josh's sign-off before production import.

## Scope

Data-only Phase **6d-1** across: `shared/utils/skills.ts`, `shared/utils/tests/skills.spec.ts`, `scripts/career-map/qualifications.ts` (new), `scripts/career-map/tests/qualifications.spec.ts` (new), `scripts/career-map/sources.ts`, `scripts/import-esco-skills.ts`, `scripts/tests/import-esco-skills.spec.ts`, `scripts/emulator-seed.ts`, `scripts/tests/emulator-seed.spec.ts`, `server/utils/consumer/paths.ts`, `server/utils/consumer/tests/paths.spec.ts`, `firestore.rules`, `tests/firestore.spec.ts`, plus post-merge rollout tasks (`--production` dry run, Josh's go-ahead, `--production --execute`, `pnpm seed:pull`, `pnpm seed:emulator`, and follow-up archive PR).

## Non-goals

- Phase **6d-2** and **6d-3**: credit unlock and `TOOL_CREDIT_COSTS` changes, filters UI, skill-gap UI, Keep going UI, saving a chosen path, 5c report, AI dive, violet/plum theme colours, `/data-sources` attribution updates for RPR/BLS Employment Projections.
- Reed/Jooble calls from `/account` or at import (`CODE_STANDARDS.md` §9.9).
- Enabling US accounts in production (`usAccountsEnabled` stays off; US data still imports).

## Capabilities

### New Capabilities

- _(None — extends `skills-data-import`, `dashboard`, and `firestore-rules`.)_

### Modified Capabilities

- `skills-data-import`: Extends `buildCareerPaths` (full `tree` with per-job filter metadata + closest-move place in `free`), adds US BLS Table 1.2 and UK RPR + professional-body qualification mapping (`uk_regulated_professions` collection + per-SOC flags), updates `scripts/import-esco-skills.ts` dry-run reporting (sizes, filter summary, every changed free `5`, qualification matches) and `scripts/emulator-seed.ts` `SEED_COLLECTIONS`.
- `dashboard`: Clarifies that `GET /api/account/paths` (`getConsumerPaths`) strips/ignores `paths.tree` and returns only the free `5` and counts (`CareerPathsResponse`) for un-unlocked users (all users in 6d-1).
- `firestore-rules`: Locks `uk_regulated_professions` (`allow read, write: if false;`) with rules tests in `tests/firestore.spec.ts`.

## Impact

- **Dependencies (`package.json`):** None.
- **New files (and why each could not extend an existing file):**
  - `scripts/career-map/qualifications.ts` (+ `scripts/career-map/tests/qualifications.spec.ts`): `scripts/career-map/map.ts` (657 lines) owns UK ESCO/ISCO joins and `scripts/career-map/onet.ts` (327 lines) owns US O\*NET crosswalk joins; keeping BLS Employment Projections Table 1.2 parsing and GOV.UK Regulated Professions Register HTML parsing + SOC matching in `qualifications.ts` mirrors `onet.ts`'s separation without bloating `map.ts` or `onet.ts`, while reusing `embed.ts` / `map.ts` / `sources.ts` via relative imports (`CODE_STANDARDS.md` §8).
- **Modified files (all verified existing):**
  - `shared/utils/skills.ts`, `shared/utils/tests/skills.spec.ts`
  - `scripts/career-map/sources.ts`
  - `scripts/import-esco-skills.ts`, `scripts/tests/import-esco-skills.spec.ts`
  - `scripts/emulator-seed.ts`, `scripts/tests/emulator-seed.spec.ts`
  - `server/utils/consumer/paths.ts`, `server/utils/consumer/tests/paths.spec.ts`
  - `firestore.rules`, `tests/firestore.spec.ts`
- **Untouched:** `app/**`, `i18n/**`, `server/api/account/paths.get.ts`, `server/utils/skills.ts`, `nuxt.config.ts`, `vitest.config.ts`.
