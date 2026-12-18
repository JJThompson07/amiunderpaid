<!-- cspell:ignore esco isco Competences -->

## Context

`scripts/career-map/` already implements the career map test (`csv.ts`, `embed.ts`, `sources.ts`, `map.ts`, `report.ts`, `run.ts`) against local files in `~/amiunderpaid-data/`:

- ONS SOC 2020 coding index v13 (`~/amiunderpaid-data/ons/soc2020-coding-index/soc2020volume2thecodingindexexcel03122025.xlsx`):
  - `'SOC2020 framework'` sheet: 412 4-digit unit groups (code at column index `4`, title at column index `5`).
  - `'SOC2020 coding index'` sheet: 32,376 entries (`32,142` with a 4-digit `SOC_2020` at index `6` and a valid `ISCO-08 code based on SOC2020` at index `12`; `SOC_2020_ext` at index `7`; `INDEXOCC-natural_word_order` at index `21`).
- ESCO v1.2.1 English classification CSVs (`~/amiunderpaid-data/esco/v1.2.1/`):
  - `occupations_en.csv` (3,043 rows): `conceptUri`, `iscoGroup`, `preferredLabel`, `altLabels`.
  - `occupationSkillRelations_en.csv` (126,051 rows): `occupationUri`, `skillUri`, `relationType` (`'essential'` | `'optional'`).
  - `skills_en.csv` (13,960 rows; 13,939 unique `conceptUri`s — 21 duplicate `conceptUri` rows with identical `preferredLabel` and different `modifiedDate`): `conceptUri`, `preferredLabel`, `altLabels`, `skillType`, `reuseLevel`, `description`, `modifiedDate`.

The semantic join (`Xenova/bge-small-en-v1.5`, cosine `>= 0.85`, searched within each entry's own ISCO-08 group, ISCO-08 join fallback) joins 397 of 412 SOC unit groups by title and 15 via ISCO-08 fallback. One unit (`5443` Florists, 10 index entries in ISCO `7549`) has 0 ESCO occupations in ISCO `7549` and therefore 0 skills.

## Goals / Non-Goals

**Goals:**

- Make `shared/utils/skills.ts` the single source of truth for ESCO/SOC collection names, versioned doc ID builders, types, `essential`/`desirable` classification, `CLOSE_OVERLAP = 0.3`, weighted Jaccard `overlap`, and `transferFactor`.
- Reuse `scripts/career-map/` (`csv.ts`, `embed.ts`, `sources.ts`, `map.ts`) with minimal, clean extensions (`IGNORED_ESCO_LABELS`, `escoSkills`, `loadSkillsSources`, shared `CLOSE_OVERLAP = 0.3`) and relative imports (`CODE_STANDARDS.md` §8).
- Import ESCO v1.2.1 into two dedicated, server-only Firestore collections (`esco_skills` and `uk_soc_skills`) with deterministic versioned doc IDs, dry-run default, explicit `--execute` flag, and strict `--emulator` vs `--production` checks (`CODE_STANDARDS.md` §7 & §10).
- Provide a cached server read model (`server/utils/skills.ts`) with zero runtime ML dependencies (`@huggingface/transformers` stays in `devDependencies`).
- Keep ESCO's own essential/optional flag: a skill is `essential` for a unit when ESCO marks it essential for at least half of the unit's matched occupations, not when its blended weight is high.
- Display the required European Commission ESCO credit and modification notice on `/data-sources#esco` in both locales, behind `consumerAccountsEnabled`.

**Non-Goals:**

- Importing O*NET Job Zones, LMI for All, or preparation levels.
- Running embeddings or vector search in Nitro or the browser.
- Building UI or API endpoints for confirm form (`3a`), CV score (`3b`), career graph (`6a`), or Climb the Ladder (`8c`).
- Supporting US SOC / BLS skills data (`country: 'uk'` only).

## Architecture Layer by Layer

### Layer 1: Shared Skills Primitives (`shared/utils/skills.ts`)

1. **Constants & Collection Names:**
   - `ESCO_VERSION = 'v1.2.1'`
   - `ESCO_SKILLS_COLLECTION = 'esco_skills'`
   - `UK_SOC_SKILLS_COLLECTION = 'uk_soc_skills'`
   - `ESSENTIAL_WEIGHT = 1`
   - `OPTIONAL_WEIGHT = 0.5`
   - `CORE_WEIGHT = 0.5` (the career map's "core skill" bar for `coreSkillCount`; not used for essential/desirable)
   - `ESSENTIAL_SHARE = 0.5`
   - `USABLE_CORE_SKILLS = 5`
   - `CLOSE_OVERLAP = 0.3` (calibrated from `0.5` after the 18 Dec 2026 career map test)
   - `MIN_TRANSFER = 0.1`
   - `MAX_TRANSFER = 0.5`
2. **Deterministic Code-Based Doc IDs (`CODE_STANDARDS.md` §7):**
   - `extractEscoSkillId(conceptUri: string): string` extracts the trailing UUID/code segment from `http://data.europa.eu/esco/skill/<uuid>`, validating non-empty and no `/` or whitespace (throws on invalid URI).
   - `escoSkillDocId(skillId: string, version = ESCO_VERSION): string` → `` `esco-${version}-${skillId}` `` (e.g. `esco-v1.2.1-0005c151-5b5a-4a66-8aac-60e734beb1ab`).
   - `ukSocSkillsDocId(soc: string, version = ESCO_VERSION): string` → `` `uk-${soc}-esco-${version}` `` (e.g. `uk-2134-esco-v1.2.1`). Validates 4-digit SOC code via `/^\d{4}$/`.
   - Including `version` in both doc IDs ensures re-importing `v1.2.1` is idempotent (overwrites in place) while a future ESCO release (e.g. `v1.2.2`) can be imported alongside or deleted cleanly by version without colliding.
3. **Types:**
   - `SkillImportance = 'essential' | 'desirable'`
   - `EscoSkillType = 'skill/competence' | 'knowledge' | ''`
   - `EscoReuseLevel = 'sector-specific' | 'occupation-specific' | 'cross-sector' | 'transversal' | ''`
   - `EscoSkillDoc`:
     - `escoVersion: string`
     - `skillId: string`
     - `conceptUri: string`
     - `preferredLabel: string`
     - `altLabels: string[]`
     - `skillType: EscoSkillType`
     - `reuseLevel: EscoReuseLevel`
     - `description: string`
     - `importedAt: string`
   - `SocSkillEntry`:
     - `skillId: string`
     - `label: string`
     - `weight: number` (rounded to 6 decimal places, `(0, 1]`; 4 would round the smallest ISCO-fallback weights, about `1e-5`, to `0`): the blended essential-1 / optional-0.5 weight used for overlap
     - `essentialShare: number` (rounded to 6 decimal places, `[0, 1]`): the share of the unit's matched ESCO occupations, weighted exactly as `weight` is, that list the skill as **essential**
     - `importance: SkillImportance` (`'essential'` when `essentialShare >= ESSENTIAL_SHARE`, `'desirable'` otherwise)
   - `SocSkillJoinMethod = 'title' | 'isco-fallback'`
   - `SocSkillsDoc`:
     - `country: 'uk'`
     - `escoVersion: string`
     - `soc: string`
     - `title: string`
     - `major: number`
     - `skillLevel: number`
     - `method: SocSkillJoinMethod`
     - `matchedShare: number`
     - `coreSkillCount: number`
     - `occupations: string[]`
     - `skills: SocSkillEntry[]` (sorted descending by `weight`, then ascending by `skillId`)
     - `importedAt: string`
4. **Pure Functions:**
   - `skillImportanceOf(essentialShare: number): SkillImportance` → `essentialShare >= ESSENTIAL_SHARE ? 'essential' : 'desirable'`. It must not be derived from `weight`: an optional skill is worth `OPTIONAL_WEIGHT` (`0.5`), so a unit matched to a single ESCO occupation gives every optional skill a weight of exactly `0.5`, which a `weight >= 0.5` rule would call essential.
   - `overlap(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): number` → weighted Jaccard.
   - `transferFactor(score: number): number` → `0.1` at `score <= 0`, rising linearly to `0.5` at `score >= CLOSE_OVERLAP (0.3)`, rounded to 2 decimal places.
   - `skillWeightMap(skills: readonly SocSkillEntry[]): Map<string, number>`.
   - `transferFactorBetween(a: readonly SocSkillEntry[], b: readonly SocSkillEntry[]): number`.

### Layer 2: Reusing `scripts/career-map/` (`sources.ts` & `map.ts`)

1. **`scripts/career-map/map.ts`:**
   - Imports `CLOSE_OVERLAP`, `CORE_WEIGHT`, `ESSENTIAL_WEIGHT`, `MAX_TRANSFER`, `MIN_TRANSFER`, `OPTIONAL_WEIGHT`, `USABLE_CORE_SKILLS`, `overlap`, `transferFactor` from `../../shared/utils/skills` (relative path, zero Nuxt aliases per `CODE_STANDARDS.md` §8) and re-exports them so `report.ts` and `run.ts` stay untouched.
   - Carries an essential share alongside the weight: `occupationSkills` also records, per occupation, `1` for an essential skill and `0` for an optional one, and `buildIscoProfiles`, `buildSocProfiles` and `buildTitleProfiles` blend it with exactly the same shares they use for `weight`, into a new `SocProfile.essential: SkillWeights`. `weight` and every existing output (overlaps, `coreSkillCount`, the report) stay unchanged.
2. **`scripts/career-map/sources.ts`:**
   - Adds `IGNORED_ESCO_LABELS: ReadonlySet<string>`, holding `'driver'` only: an alternative label of hearse driver, it matched the bare `Driver` entries in 8213, 8214 and 8219. `'mover'` was tried and dropped (Josh, 18 Dec 2026): the label report showed it decided no title, since removal titles reach the mover occupation through its other labels. Another label joins the list only when the dry run's label report (Layer 3) shows it matching index titles in a unit it doesn't describe, and Josh agrees.
   - Updates `escoOccupations(records, ignoredLabels = IGNORED_ESCO_LABELS)` to strip ignored labels from `labels` (keeping multi-word labels such as `'car and van delivery driver'`, `'hearse driver'`, `'removal man'`, `'warehouse worker'`). An occupation whose labels are all ignored keeps no labels to match by, but stays in its ISCO-08 group for the ISCO fallback.
   - Adds `escoSkills(records)` parsing `skills_en.csv` (`conceptUri`, `preferredLabel`, `altLabels`, `skillType`, `reuseLevel`, `description`, `modifiedDate`) using `column()`, deduplicating by `conceptUri` keeping the latest `modifiedDate`.
   - Extracts `loadSkillsSources()` (ONS SOC 2020 coding index + ESCO CSVs, no ASHE dependency) and makes `loadSources()` build on it plus ASHE medians.

### Layer 3: Offline Import Script (`scripts/import-esco-skills.ts`)

1. **Pure build & validation helper (`buildImportPayload`) separated from CLI/Firestore I/O:**
   - Calls `loadSkillsSources()`, embeds coding-index titles and filtered ESCO labels via `embedTexts(..., RESULTS_DIR)` (`Xenova/bge-small-en-v1.5`, cached in gitignored `scripts/career-map/results/`), runs `buildIscoProfiles`, `buildSocProfiles`, and `buildTitleProfiles(..., semanticTitleMatcher(..., 0.85), ...)`.
   - Converts all 412 SOC units into `SocSkillsDoc[]` (`uk-<soc>-esco-v1.2.1`) and all 13,939 deduplicated ESCO skills into `EscoSkillDoc[]` (`esco-v1.2.1-<uuid>`).
   - Validates invariants before any write:
     - Exactly 412 SOC units (all unique 4-digit codes).
     - No `NaN` or out-of-range weights (`0 < weight <= 1`, `0 <= essentialShare <= 1`).
     - Every `SocSkillEntry.skillId` exists in `escoSkills`.
     - `method` is `'title'` or `'isco-fallback'` (never `'isco'`).
     - Document IDs are deterministic and contain no `/`.
2. **Safety gates & CLI modes (`CODE_STANDARDS.md` §10):**
   - `parseImportFlags(argv)` parses `--execute`, `--emulator`, `--production`. Refuses if `--emulator` and `--production` are both passed, or if `--execute` is passed without `--emulator` or `--production`.
   - **Dry run (default, no `--execute`):** Builds & validates the payload, prints summary statistics (skills count, SOC units count, title-joined vs ISCO-fallback counts, units with skills, units with 5 or more essential skills, zero-skill units such as `5443`, sample SOC units `2134` / `8214` / `9252` with their essential and desirable counts), and exits 0 without initializing Firebase or touching Firestore. Counts are reported, not asserted: the ignore list changes them from the career map test's 397 / 15 / 411.
   - **Label report (dry run):** for each ignored label, the occupations it is removed from and the index titles it would have matched, and the title-joined / fallback / with-skills counts with and without the ignore list, so Josh can check every ignored label earns its place.
   - **Emulator target (`--emulator --execute`):** Calls `emulatorTargetProblem(process.env)` checking `FIRESTORE_EMULATOR_HOST` is set and `GCLOUD_PROJECT || FIREBASE_PROJECT_ID` starts with `demo-` **before the first write** (throwing and exiting non-zero if missing). Writes `esco_skills` and `uk_soc_skills` in 500-doc `WriteBatch` chunks.
   - **Production target (`--production --execute`):** Refuses if `FIRESTORE_EMULATOR_HOST` is set, loads `.env` via `dotenv`, requires `FIREBASE_SERVICE_ACCOUNT_BASE64`, initializes Firebase Admin SDK, and writes `esco_skills` and `uk_soc_skills` in 500-doc `WriteBatch` chunks.

### Layer 4: Server Read Model (`server/utils/skills.ts`)

1. Uses relative import `../../shared/utils/skills` (`CODE_STANDARDS.md` §8) and `./firebase` (`useAdminFirestore()`).
2. Bounded in-memory caches (`SKILLS_CACHE_TTL_MS = 6 * 60 * 60 * 1000`, `SKILLS_CACHE_MAX_ENTRIES = 500`):
   - `getUkSocSkills(soc, options?)`: validates 4-digit SOC code (returns `null` if invalid format), reads `uk_soc_skills/${ukSocSkillsDocId(soc, version)}`, caches non-error results (Firestore errors propagate without caching).
   - `getTransferFactorForSocs(fromSoc, toSoc, options?)`: if `fromSoc === toSoc` returns `MAX_TRANSFER` (`0.5`); otherwise loads both profiles via `getUkSocSkills` and returns `transferFactorBetween(a.skills, b.skills)` (returning `MIN_TRANSFER` `0.1` if either unit is missing or has empty skills).
   - No whole-collection read: loading all 412 units (~5 MB per server instance) waits for the change that needs it (6a, the career graph).
3. Test hooks `clearSkillsCache()` and `skillsCacheSize()` mirroring `server/utils/economics.ts`.

### Layer 5: Security Rules & ESCO Attribution

1. **`firestore.rules` & `tests/firestore.spec.ts`:**
   - Add `match /esco_skills/{id} { allow read, write: if false; }` and `match /uk_soc_skills/{id} { allow read, write: if false; }`.
   - Add `'esco_skills'` and `'uk_soc_skills'` to `tests/firestore.spec.ts` server-only read/write denial tests.
2. **ESCO Credit Placement (`app/pages/data-sources.vue` + i18n), behind `consumerAccountsEnabled`:**
   - Add `{ id: 'esco', icon: Layers, href: 'https://esco.ec.europa.eu/' }` under `uk` in `GROUPS` (`app/pages/data-sources.vue`), rendered (card and its `licence.esco` sentence) only when `useRuntimeConfig().public.consumerAccountsEnabled === true`, the same way `app/pages/privacy-policy.vue` shows its consumer passages.
   - Add `sources.esco` (`heading`, `body`, `cadence`, `attribution`) and `licence.esco` in both `i18n/locales/en-GB/data-sources.json` and `i18n/locales/en-US/data-sources.json`.
   - The licence's required sentence is used as written in `data-sources.sources.esco.attribution`: `"This service uses the ESCO classification of the European Commission."` The modification notice, heading, body, cadence and `licence.esco` are `[JOSH_WORDING: …]` drafts, signed off with the rest of the user section's wording before the switch goes on. Draft modification notice: `"Am I Underpaid has modified this classification by mapping ESCO v1.2.1 occupations onto UK SOC 2020 unit groups."`
   - Downstream consumer features (`3a`, `3b`, `6a`, `8c`) that display ESCO skills or career-overlap outputs will link to `/data-sources#esco` or render the compact credit alongside their output.

## Decisions

1. **Two dedicated Firestore collections (`esco_skills` and `uk_soc_skills`) instead of mixing into `uk_job_groups`:**
   - Follows `CODE_STANDARDS.md` §7 ("each imported source table gets its own Firestore collection"). `uk_job_groups` continues to hold ONS job titles and Algolia search payloads without bloating client/benchmark queries with hundreds of skills per document.
2. **`essential` / `desirable` come from ESCO's own flag (`essentialShare >= 0.5`), not from `weight`:**
   - Josh decided 2c keeps ESCO's essential/optional distinction, and 3b scores essential skills double. `weight` can't carry it: an optional skill is worth `0.5`, so a `weight >= 0.5` rule would call every optional skill of a single-occupation unit essential. Each `SocSkillEntry` keeps the continuous `weight` for weighted Jaccard `overlap()` and `transferFactor()` (3a/6a) and adds `essentialShare`, the share of the unit's matched occupations (weighted the same way) that list the skill as essential. `importance` is `essential` when at least half do.
3. **Add `esco_skills` / `uk_soc_skills` to `scripts/emulator-seed.ts` `SEED_COLLECTIONS` only after the production import (deploy stage):**
   - `assertSnapshotsExist` fails if any collection in `SEED_COLLECTIONS` lacks a local `.emulator-seed/*.ndjson` file, so adding them before production holds the data would break `pnpm dev`. Until then the emulator is seeded with `scripts/import-esco-skills.ts --emulator --execute`. Once production holds both collections, a small follow-up adds them to `SEED_COLLECTIONS` and re-runs `pnpm seed:pull`, so local dev keeps the skills data across emulator restarts like every other reference collection.
4. **Show `/data-sources#esco` only while `consumerAccountsEnabled` is on (Josh, 18 Dec 2026):**
   - No page uses ESCO data until 3a, so nothing on the live site needs the credit yet. Behind the switch, its wording is signed off with the rest of the user section's `[JOSH_WORDING]` strings, and it appears the moment ESCO-derived output does.

## Risks / Trade-offs

- **One unit group (`5443` Florists) has 0 ESCO skills:** Verified against ESCO v1.2.1 (`ISCO 7549` contains 0 ESCO occupations). Importing `uk-5443-esco-v1.2.1` with `skills: []` and `coreSkillCount: 0` avoids silent missing-document errors in `3a`/`3b`/`6a` (`transferFactor` gracefully returns `0.1`).
- **Firestore write volume on initial import (~14,351 docs across 29 batches):** Re-running overwrites deterministic IDs in place; any partial batch failure can be resumed by re-running the idempotent import.
- **Offline model download on fresh machines:** `Xenova/bge-small-en-v1.5` (~33 MB quantised) downloads from Hugging Face only on the first offline import run if `scripts/career-map/results/` lacks the embedding cache; production builds and servers never touch it.
