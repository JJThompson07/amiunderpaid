<!-- cspell:ignore anesthetists arcdata Boatmasters careeronestop DVLA esco govuk isco oews onet stfips -->

# Proposal: Define Your Path — Whole Tree, Hard Requirements & Closest Move (Phase 6d-1)

> Built 30 Dec 2026: see design.md, "Implementation notes", for what changed against this plan (a hand-checked UK table instead of embedding matches, per-group US exclusions, `uk_regulated_professions` kept out of the emulator seed).

## Why

Phase **6b** (`define-your-path`) stored only the free top `5` paths and locked counts (`moreRoutes`, `moreEndJobs`) on each `uk_soc_skills` / `usa_soc_skills` doc, and Phase **6c** (`paths-web`) built the interactive web over those `5` paths. Phase **6d-1** (`paths-whole-tree-data`, `docs/user-login-feature/user-login-feature.md`, "6d decisions (Josh, 29–30 Dec 2026)") is the **data-only** foundation for 6d-2 (1-credit unlock, free filters, skill gaps, Keep going, saved chosen path, report) and 6d-3 (the AI dive). It ships no new UI, keeps `GET /api/account/paths` returning the exact same `CareerPathsResponse` shape to un-unlocked users (zero locked routes ever sent), and fixes one live bug found on UK care workers (`6135`): reserving a place in the free `5` for the closest close move paying the same or more.

## What Changes

1. **Whole tree stored compactly on each `uk_soc_skills` / `usa_soc_skills` doc (`shared/utils/skills.ts`, `scripts/import-esco-skills.ts`):**
   - Extend `buildCareerPaths` and `SocCareerPathsSummary` (`paths` on `SocSkillsDoc`) with `tree?: StoredCareerPathTree` using short field names (because `tree` rides along on every `getSocSkills` read in CV score, Other roles, and Paths, and inside `server/utils/skills.ts`'s 2,000-entry cache):
     - `j`: `Record<string, TreeJobMeta>` stored once per distinct step SOC (`{ t, g, p, m, h }` for display `title`, `groupTitle`, `nationalPay`, `isManagement`, `hasHardRequirement`) instead of repeating job facts on every route (`28` median / `77` max UK jobs; `32` median / `96` max US jobs).
     - `r`: `StoredTreeRoute[]` holding every valid cycle-free route of `1`–`3` moves (`PATH_MAX_MOVES = 3`), rated (`rateCareerPath`) and sorted identically to `free`, storing `{ s, o, sc }` (`socs`, `overlaps` rounded to `1e4`, `score`) so 6d-2 can evaluate "fewer big changes" (`<= 1` move below `CLOSE_OVERLAP = 0.3`), "biggest pay cut on the way" (`10/20/30/40%`), "same pay or more at the end", "No managing people", and "No hard requirements" in the browser with zero further reads.
   - Measured on `.emulator-seed/`: short-key `tree` adds median **`15.2 KB`** (`40.2 KB` max) UK and median **`22.4 KB`** (`45.0 KB` max) US, keeping the largest total doc at `218.8 KB` UK and `113.4 KB` US — well under `MAX_DOC_BYTES` (`900 KiB`).
   - Verified every count in the `6d decisions` filter table (`60 / 93 / 129 / 153`, `93`, `123`, `13` UK) plus the new "No hard requirements" counts (`97` median / `10` zero UK; `105` median / `11` zero US) reproduce directly from `tree.r` + `tree.j`.
   - **Locked-content boundary:** `uk_soc_skills` and `usa_soc_skills` remain server-only (`allow read, write: if false;` in `firestore.rules`). `GET /api/account/paths` (`getConsumerPaths` in `server/utils/consumer/paths.ts`) reads only `stored.free`, `stored.moreRoutes`, and `stored.moreEndJobs` and never sends `stored.tree` or locked routes. `CareerPathsResponse` stays untouched in 6d-1.

2. **Skill-gap data strategy (`CODE_STANDARDS.md` §7 — measured choice):**
   - **Decision: read essential skills on unlocked requests via `getSocSkillsBatch` (`server/utils/skills.ts`), never duplicate them onto every tree doc.**
   - **Measured evidence:** Duplicating each tree job's essential skills (`essentialSkillIds` + `skillLabels`) onto every job's `paths.tree` adds `+38.3 KB` median (`+127.6 KB` max) UK and `+44.2 KB` median (`+211.3 KB` max) US (`~70 MB` of 77×–96× duplicated skill lists across `.emulator-seed/`), inflating every `getSocSkills` read. By contrast, `getSocSkillsBatch` reads only the distinct tree SOCs (`28` median UK / `32` median US, max `77` / `96`) in **1 `db.getAll` RPC cold** and **0 Firestore reads warm** (`SKILLS_CACHE_MAX_ENTRIES = 2000` fits all `1,523` UK + US docs), while un-unlocked requests issue **0** extra reads. Verified `2134 -> 2133` essential skill difference gives `11` (`13` essential in `2133`, `2` essential in `2134`).

3. **Hard-requirement licence/qualification data for both countries (`scripts/career-map/hardRequirements.ts`, `scripts/career-map/sources.ts`, `scripts/import-esco-skills.ts`, `firestore.rules`, `tests/firestore.spec.ts`):**
   - Replaces "No professional qualification needed" with **"No hard requirements"** (licences or required qualifications, trades included; typical degrees excluded). Stores `hasHardRequirement?: boolean` and `requirementSources?: string[]` on `SocSkillsDoc` (`uk_soc_skills` and `usa_soc_skills`), and `h` (`hasHardRequirement`) inside `paths.tree.j[soc]`.
   - **US (USDOL/ARC CareerOneStop Occupational Licenses dataset, replacing BLS Table 1.2):**
     - **Pre-flight verified:** `www.careeronestop.org/Developers/Data/data-downloads.aspx` sits behind Cloudflare Turnstile and its Web API requires a Bearer token, whereas the Analyst Resource Center (ARC) publishes the exact underlying USDOL/ETA dataset publicly without a key at `https://data.widcenter.org/wfinfodb/License/` (`WID28LicenseSTallExport202410.zip`, `3.33 MB` zip -> `28.8 MB` Microsoft Access `.mdb`, `2024-10-14`, public USDOL open data).
     - `mdb-reader` (MIT, pure JavaScript/TypeScript with **zero native dependencies**) reads `WID28LicenseSTallExport202410.mdb` directly under `pnpm tsx`. Using `WID28LicenseSTallExport202410.mdb` (over `COSFlatExport.mdb`) gives the `LicXInd` industry-restricted licence table (`574` rows), preventing casino/car-dealer/boxing-promoter licences from falsely flagging `41-2031 Retail Salespersons`, `11-2021 Marketing Managers`, or `11-2022 Sales Managers`.
     - **Rule:** A US occupation counts (`hasHardRequirement: true`) when **`>= 26` of the 51 jurisdictions** (`50` states + `DC`, excluding territories `60`, `66`, `69`, `72`, `78`) hold an active (`inactive === '0'`), non-industry-restricted (`!LicXInd`) licence for it **or** a federal licence (`stfips === '00'`) on the hand-checked `US_FEDERAL_LICENCES` list (licence ids that are genuinely needed to do the job, e.g. FAA airline transport pilot, USCG merchant mariner officer) is mapped to it. Unlisted federal rows (the ARC typo putting USCG maritime licences on `31-9092` Medical Assistants, and niche certificates such as `Customs Broker`, `Weather Observer`, `Parachute Rigger` on `11-3031`, `13-1082`, `13-1199`, `19-4099`, `49-2091`, `51-9199`) never flag a job; the dry run prints every federal licence id seen, listed or not, for Josh's review (Claude review, 30 Dec 2026). O*NET-SOC codes map to `2018` SOC via `onetToSoc2018Map` (`scripts/career-map/onet.ts`, reused), and the `302` US umbrella groups aggregate from their detailed members via `widerPrefixes` + `DONOR_SHARE` (`0.5`). No separate Firestore collection is needed for raw US state rows (`11,752` rows never queried at runtime).
   - **UK (Regulated Professions Register + GOV.UK required driving/taxi licences + expected professional bodies):**
     - **Pre-flight confirmed:** `https://www.regulated-professions.service.gov.uk/professions/search` serves all `281` entries on one public HTML page under **Open Government Licence v3.0 (OGL v3.0)** across `licensing` (`156`), `certification` (`42`), and `accreditation` (`83`).
     - Store fetched HTML snapshots under `~/amiunderpaid-data/govuk/regulated-professions/` (via `--fetch-rpr`, atomic write only after validation so network/page errors leave any existing snapshot intact).
     - Store the parsed `281` RPR entries in `uk_regulated_professions` (`CODE_STANDARDS.md` §7: deterministic doc IDs `uk-${slug}-2026`, `dataYear: 2026`), `allow read, write: if false;` in `firestore.rules` with a test in `tests/firestore.spec.ts`, and added to `SEED_COLLECTIONS` in `scripts/emulator-seed.ts`.
     - Match UK/England `licensing` entries (you can't do the job without registration, including statutory trade/transport licences: `9231` Security guards/Door supervisors, `5315` Gas engineers, `8215` Driving instructors, `8231` Train drivers, `8232` Boatmasters/Able Seafarer) without false positives on `6135` Care workers or `2133` IT analysts.
     - **`certification` entries (protected titles) count only when the SOC unit group is defined by the title** (Josh, 30 Dec 2026), e.g. a group whose title is the protected title itself. A protected title inside a wider group doesn't flag it: `Chartered Civil Engineer` leaves `2121` Civil engineers unflagged. Each kept `certification` match is listed in `RPR_CERTIFICATION_DEFINES_GROUP` (slug -> SOC, hand-checked), and the dry run prints every `certification` entry with its candidate SOC and whether it was kept.
     - Add hand-checked GOV.UK statutory licences omitted by RPR (`8211` HGV Cat C/C+E, `8212` Bus/Coach Cat D/D1 via `https://www.gov.uk/become-lorry-bus-driver`; `8213` Taxi/private hire via `https://www.gov.uk/taxi-driver-licence`), each with its GOV.UK source URL.
     - Keep professional-body groups (`2224`, `2421`, `2422`, `2423`, `2435`, `2452`, `2453`, `2454` — where qualification is expected though not required by law) and print them **separately from legal requirements** in the dry run for Josh's review.

4. **A place in the free `5` for the closest move (`shared/utils/skills.ts`):**
   - Reserve one of the `PATH_FREE_MAX` (`5`) places in `buildCareerPaths` for the single `1`-move route to the closest job (`overlap >= CLOSE_OVERLAP`, `0.30`) paying the same or more (`startPay > 0 && endPay >= startPay`), tie-breaking 2-decimal `overlap` (`Math.round(overlap * 100)`) by `score` descending (so `6135` selects `6136 Senior care workers` at `0.43`, `+9.1%` over `6134 Houseparents` at `0.43`, `+5.1%`), before filling remaining places under `PATH_MAX_PER_END_JOB` (`2`) and `PATH_MAX_PER_FIRST_STEP` (`2`). Changes `21` UK and `212` US free `5`s; all printed in the dry run before production writes.

## Scope

Data-only Phase **6d-1** across: `package.json`, `pnpm-lock.yaml`, `shared/utils/skills.ts`, `shared/utils/tests/skills.spec.ts`, `scripts/career-map/hardRequirements.ts` (new), `scripts/career-map/tests/hardRequirements.spec.ts` (new), `scripts/career-map/sources.ts`, `scripts/import-esco-skills.ts`, `scripts/tests/import-esco-skills.spec.ts`, `scripts/emulator-seed.ts`, `scripts/tests/emulator-seed.spec.ts`, `server/utils/consumer/paths.ts`, `server/utils/consumer/tests/paths.spec.ts`, `firestore.rules`, `tests/firestore.spec.ts`, plus post-merge rollout tasks (`--production` dry run, Josh's go-ahead, `--production --execute`, `pnpm seed:pull`, `pnpm seed:emulator`, and follow-up archive PR).

## Non-goals

- Phase **6d-2** and **6d-3**: credit unlock, `TOOL_CREDIT_COSTS` changes, `CareerPathsResponse` changes, filters UI, skill-gap UI, Keep going UI, saving a chosen path, 5c report, AI dive, violet/plum theme colours, `/data-sources` attribution updates.
- Reed/Jooble calls from `/account` or at import (`CODE_STANDARDS.md` §9.9).
- Enabling US accounts in production (`usAccountsEnabled` stays off; US data still imports).
- Widening `vitest.config.ts` `coverage.include` to `scripts/**`.

## Capabilities

### New Capabilities

- _(None — extends `skills-data-import`, `dashboard`, and `firestore-rules`.)_

### Modified Capabilities

- `skills-data-import`: Extends `buildCareerPaths` (compact short-key `tree` with per-job filter metadata + closest-move place in `free`), adds US WID/CareerOneStop `.mdb` licensing + UK RPR + DVLA/taxi + professional-body hard-requirement mapping (`uk_regulated_professions` collection + per-SOC flags/sources), updates `scripts/import-esco-skills.ts` dry-run reporting (sizes, filter summary, every changed free `5`, legal vs professional-body matches, US samples) and `scripts/emulator-seed.ts` `SEED_COLLECTIONS`.
- `dashboard`: Clarifies that `GET /api/account/paths` (`getConsumerPaths`) strips/ignores `paths.tree` and returns only the free `5` and counts (`CareerPathsResponse`) for un-unlocked users (all users in 6d-1).
- `firestore-rules`: Locks `uk_regulated_professions` (`allow read, write: if false;`) with rules tests in `tests/firestore.spec.ts`.

## Impact

- **Dependencies (`package.json`):** `mdb-reader` (MIT, pure JS/TS, zero native dependencies, `devDependencies` only — never imported by `app/**`, `server/**`, or `shared/**`).
- **New files (and why each could not extend an existing file):**
  - `scripts/career-map/hardRequirements.ts` (+ `scripts/career-map/tests/hardRequirements.spec.ts`): `scripts/career-map/map.ts` (657 lines) owns UK ESCO/ISCO joins and `scripts/career-map/onet.ts` (327 lines) owns US O\*NET crosswalk joins; keeping WID `.mdb` licence parsing and GOV.UK Regulated Professions Register HTML parsing + SOC matching in `hardRequirements.ts` mirrors `onet.ts`'s separation without bloating `map.ts` or `onet.ts`, while reusing `onetToSoc2018Map`, `widerPrefixes`, `DONOR_SHARE`, `embed.ts`, `map.ts`, and `sources.ts` via relative imports (`CODE_STANDARDS.md` §8).
- **Modified files (all verified existing):**
  - `package.json`, `pnpm-lock.yaml`
  - `shared/utils/skills.ts`, `shared/utils/tests/skills.spec.ts`
  - `scripts/career-map/sources.ts`
  - `scripts/import-esco-skills.ts`, `scripts/tests/import-esco-skills.spec.ts`
  - `server/utils/consumer/paths.ts`, `server/utils/consumer/tests/paths.spec.ts`
  - `firestore.rules`, `tests/firestore.spec.ts`
- **Untouched:** `app/**`, `i18n/**`, `server/api/account/paths.get.ts`, `server/utils/skills.ts`, `nuxt.config.ts`, `vitest.config.ts`.
