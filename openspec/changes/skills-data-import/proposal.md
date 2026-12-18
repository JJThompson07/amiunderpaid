<!-- cspell:ignore esco isco Competences -->

## Why

Sub-phases **3a** (confirm form and experience-band transfer factors), **3b** (free CV score), **6a** (Define Your Path career graph), and **8c** (Climb the Ladder match rater) all depend on UK SOC 2020 unit groups having an imported ESCO skills list with `essential` vs `desirable` importance and weighted skill profiles for role-to-role overlap.

With the pre-2c career map test and licence checks closed on 18 Dec 2026 (`docs/user-login-feature/user-login-feature.md`, "Before 2c: career map test" and "Skills data licences"), Josh selected **ESCO v1.2.1** joined to ONS SOC 2020 unit groups by job title matched by meaning (`Xenova/bge-small-en-v1.5`, cosine `>= 0.85`, searched within the title's own ISCO-08 group, with exact matches kept and the ISCO-08 join as the fallback), leaving O*NET Job Zones (preparation level) for a later change and LMI for All out permanently (discontinued). Sub-phase **2c** (`skills-data-import`) builds the offline import pipeline, Firestore datasets, server/shared skills read & scoring primitives, security rules, and ESCO attribution.

## What Changes

- **Shared skills types, doc IDs, and overlap/transfer-factor math (`shared/utils/skills.ts` + `shared/utils/tests/skills.spec.ts`):**
  - Define `ESCO_VERSION = 'v1.2.1'`, collection constants (`ESCO_SKILLS_COLLECTION = 'esco_skills'`, `UK_SOC_SKILLS_COLLECTION = 'uk_soc_skills'`), deterministic code-based doc ID builders (`escoSkillDocId(skillId, version)` → `esco-v1.2.1-<uuid>`, `ukSocSkillsDocId(soc, version)` → `uk-<soc>-esco-v1.2.1`), `extractEscoSkillId(conceptUri)`, `EscoSkillDoc`, `SocSkillsDoc`, `SocSkillEntry`, and `SkillImportance` (`'essential' | 'desirable'`).
  - Move the pure scoring/overlap constants and functions out of `scripts/career-map/map.ts` into `shared/utils/skills.ts` as the single source of truth (`ESSENTIAL_WEIGHT = 1`, `OPTIONAL_WEIGHT = 0.5`, `CORE_WEIGHT = 0.5`, `ESSENTIAL_SHARE = 0.5`, `USABLE_CORE_SKILLS = 5`, `CLOSE_OVERLAP = 0.3` updated from `0.5`, `MIN_TRANSFER = 0.1`, `MAX_TRANSFER = 0.5`, `skillImportanceOf`, `overlap`, `transferFactor`, `skillWeightMap`, `transferFactorBetween`), so `3a`, `3b`, `6a`, `8c`, and `scripts/career-map/` share identical rules.
- **Reuse and extend `scripts/career-map/` (`sources.ts`, `map.ts`, `tests/careerMap.spec.ts`):**
  - Update `scripts/career-map/map.ts` to import shared constants and `overlap` / `transferFactor` from `../../shared/utils/skills` via relative import (`CODE_STANDARDS.md` §8), keeping re-exports for `report.ts` and `run.ts`.
  - Extend `scripts/career-map/sources.ts` with:
    - `IGNORED_ESCO_LABELS` filtering generic ESCO labels inside `escoOccupations(records, ignoredLabels)`, holding `"driver"` only (an alternative label of hearse driver; Josh dropped `"mover"` on 18 Dec 2026 after the label report showed it decided no title). More join only on evidence from the dry run's label report, with Josh's agreement.
    - An essential share carried alongside each skill's weight through the profile builders, so a unit's skills keep ESCO's essential/optional flag.
    - `escoSkills(records)` reading `skills_en.csv` (`conceptUri`, `preferredLabel`, `altLabels`, `skillType`, `reuseLevel`, `description`, `modifiedDate`) and deduplicating by `conceptUri` keeping the latest `modifiedDate` (the v1.2.1 CSV has 21 duplicate `conceptUri` rows with identical `preferredLabel`).
    - `loadSkillsSources()` loading only the ONS coding index and ESCO CSVs (without requiring ASHE Table 14.7a).
  - Update `scripts/career-map/tests/careerMap.spec.ts` for `CLOSE_OVERLAP = 0.3`, `IGNORED_ESCO_LABELS`, and `escoSkills`.
- **Offline ESCO import script (`scripts/import-esco-skills.ts` + `scripts/tests/import-esco-skills.spec.ts`):**
  - Runs offline only (`@huggingface/transformers` stays in `devDependencies`; the Nuxt app and Nitro server never run the model or search vectors).
  - Reuses `scripts/career-map/` (`csv.ts`, `embed.ts`, `sources.ts`, `map.ts`) via relative imports (`CODE_STANDARDS.md` §8), embeds coding-index titles and filtered ESCO occupation labels with `Xenova/bge-small-en-v1.5`, runs the semantic join at `0.85` cosine within each title's ISCO-08 group with ISCO-08 fallback, converts each SOC unit's skills into sorted `SocSkillEntry[]` carrying `weight`, `essentialShare` and `importance: 'essential' | 'desirable'` (essential when ESCO lists the skill as essential for at least half of the unit's matched occupations), and handles empty-skill units (such as `5443` Florists, whose ISCO `7549` has no ESCO occupations) cleanly.
  - Safety gates (`CODE_STANDARDS.md` §10):
    - Default (no `--execute`): **read-only dry run** validating shapes and printing counts/coverage/sample units, plus a label report (what each ignored label removes, and the counts with and without the ignore list), with zero Firestore reads or writes.
    - Requires explicit `--execute` paired with exactly one target flag (`--emulator` or `--production`).
    - `--emulator` runs an emulator check (`FIRESTORE_EMULATOR_HOST` set and `GCLOUD_PROJECT`/`FIREBASE_PROJECT_ID` starting with `demo-`) **before the first write**.
    - `--production` refuses if `FIRESTORE_EMULATOR_HOST` is set and requires `FIREBASE_SERVICE_ACCOUNT_BASE64` from `.env`.
    - Writes in 500-doc batches to `esco_skills` (`esco-v1.2.1-<uuid>`) and `uk_soc_skills` (`uk-<soc>-esco-v1.2.1`).
- **Server-side skills read model (`server/utils/skills.ts` + `server/utils/tests/skills.spec.ts`):**
  - Provides `getUkSocSkills(soc, options?)` and `getTransferFactorForSocs(fromSoc, toSoc, options?)` reading `uk_soc_skills` via `useAdminFirestore()` with a bounded TTL in-memory cache (mirroring `server/utils/economics.ts`) and relative imports to `../../shared/utils/skills`.
- **Firestore Security Rules (`firestore.rules`, `tests/firestore.spec.ts`):**
  - Add `match /esco_skills/{id} { allow read, write: if false; }` and `match /uk_soc_skills/{id} { allow read, write: if false; }` (`CODE_STANDARDS.md` §7), and add both collections to the server-only test suite in `tests/firestore.spec.ts`.
- **Required ESCO credit on `/data-sources`, behind `consumerAccountsEnabled` (`app/pages/data-sources.vue`, `i18n/locales/en-GB/data-sources.json`, `i18n/locales/en-US/data-sources.json`, `e2e/living-costs.spec.ts`):**
  - Add an `#esco` card under the UK sources group in `app/pages/data-sources.vue` linking to `https://esco.ec.europa.eu/`, displaying the required European Commission credit (`"This service uses the ESCO classification of the European Commission."`, as the licence words it) and a modification note, plus an ESCO sentence in `data-sources-licence`. Both show only while the switch is on (Josh, 18 Dec 2026), like the privacy policy's consumer passages. Everything but the licence's own sentence is a `[JOSH_WORDING: …]` draft.
  - Document the placement rule in the spec so downstream consumer features (`3a`, `3b`, `6a`, `8c`) also link to `/data-sources#esco` or show the compact credit where ESCO-derived skills or career overlaps appear.

## Scope

Sub-phase **2c** from `docs/user-login-feature/user-login-feature.md`: `shared/utils/skills.ts`, `scripts/career-map/` updates (`CLOSE_OVERLAP = 0.3`, `IGNORED_ESCO_LABELS`, `escoSkills`, `loadSkillsSources`), `scripts/import-esco-skills.ts` (dry run, `--emulator`, `--production`, `--execute`), `server/utils/skills.ts`, `firestore.rules` + rules tests for `esco_skills` and `uk_soc_skills`, `/data-sources#esco` attribution in `en-GB` and `en-US`, unit tests (≥80% per file) and e2e checks, and deploying + running the production ESCO v1.2.1 import.

## Non-goals

- **No O\*NET or LMI for All import, and no preparation level:** O*NET Job Zones (via the O*NET–ESCO crosswalk) are a separate later change; LMI for All is discontinued.
- **No runtime ML or vector search:** `@huggingface/transformers` stays in `devDependencies`; the Nuxt app and Nitro routes never load embeddings or run similarity models.
- **No UI or scoring endpoints yet:** Confirm form (`3a`), free CV score (`3b`), career graph (`6a`), and Climb the Ladder (`8c`) consume `server/utils/skills.ts` and `shared/utils/skills.ts` in their own OpenSpec changes.
- **No USA skills data:** UK SOC 2020 only (`uk_soc_skills`, `country: 'uk'`, `AGENTS.md` §7).
- **No `SEED_COLLECTIONS` change before the production import:** adding the collections before production holds them would break `pnpm dev`'s snapshot check. They're added at the deploy stage (task 8.4).

## Capabilities

### New Capabilities

- `skills-data-import`: Offline ESCO v1.2.1 + ONS SOC 2020 semantic join import pipeline (`Xenova/bge-small-en-v1.5`, cosine `>= 0.85`, same ISCO-08 group, ignored generic labels, ISCO-08 fallback), versioned Firestore dataset collections (`esco_skills`, `uk_soc_skills`), shared `essential`/`desirable` + `0.3` close-overlap transfer-factor utilities, server read model, and required ESCO credit on `/data-sources#esco`.

### Modified Capabilities

- `firestore-rules`: Marks `esco_skills` and `uk_soc_skills` as server-only (`allow read, write: if false`) with rules tests covering unauthenticated, authenticated, and admin clients.

## Impact

- **Dependencies (`package.json`):** No new runtime dependencies; `@huggingface/transformers` remains in `devDependencies`. Add `"import:esco": "tsx scripts/import-esco-skills.ts"` convenience script.
- **New files:**
  - `shared/utils/skills.ts` (+ `shared/utils/tests/skills.spec.ts`)
  - `server/utils/skills.ts` (+ `server/utils/tests/skills.spec.ts`)
  - `scripts/import-esco-skills.ts` (+ `scripts/tests/import-esco-skills.spec.ts`)
- **Modified files:**
  - `scripts/career-map/map.ts`, `scripts/career-map/sources.ts`, `scripts/career-map/tests/careerMap.spec.ts`
  - `firestore.rules`, `tests/firestore.spec.ts`
  - `app/pages/data-sources.vue`, `i18n/locales/en-GB/data-sources.json`, `i18n/locales/en-US/data-sources.json`
  - `cspell.config.json` (if needed for `esco` / `isco` / `Competences`)
  - `e2e/living-costs.spec.ts` (verify `#esco` anchor and ESCO credit on `/data-sources`)
  - `package.json` (`import:esco` script)
- **Untouched:** `nuxt.config.ts`, `app/pages/account/**`, `server/api/**`. `scripts/emulator-seed.ts` changes only at the deploy stage, after the production import (task 8.4).
