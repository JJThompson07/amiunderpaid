<!-- cspell:ignore esco govuk isco oews onet -->

# Design: Define Your Path — Whole Tree, Qualifications & Closest Move (Phase 6d-1)

## Context

Measured baseline on `.emulator-seed/uk_soc_skills.ndjson` (`412` units, `388` with paths) and `.emulator-seed/usa_soc_skills.ndjson` (`1,111` groups, `776` non-umbrella + `276` umbrella with paths):

- **Current doc sizes:** median `34.1 KB` (max `204.8 KB`) UK; median `19.7 KB` (max `92.9 KB`) US.
- **Whole tree size (no essential skills duplicated):**
  - Storing `jobs: Record<string, TreeJobMeta>` once per distinct step SOC (median `28` UK / `32` US, max `77` UK / `96` US) plus `routes: { socs, overlaps, score }[]` (median `171` UK / `262` US routes, max `570` / `555`) adds median `19.3 KB` (max `49.3 KB`) UK and median `27.3 KB` (max `54.3 KB`) US (or `15.2 KB` / `22.4 KB` median with 1-letter keys).
  - Largest total doc stays `~254 KB` UK and `~147 KB` US — under `29%` of `MAX_DOC_BYTES` (`900 KiB`).
- **Essential skills measurement (Requirement 3):**
  - `2134 -> 2133`: `2133` has `13` essential skills, `2` are essential in `2134` -> `11` essential skills `2133` needs that `2134` lacks (matching `docs/user-login-feature/user-login-feature.md`).
  - Duplicating `essentialSkillIds` + a `skillLabels` dictionary onto every doc's `tree` adds `+38.3 KB` median (`+127.6 KB` max) UK and `+44.2 KB` median (`+211.3 KB` max) US (`~70 MB` added across `.emulator-seed/`, inflating every `getSocSkills` call for CV score, Other roles, and un-unlocked Paths).
  - Reading distinct tree SOCs on unlocked requests via `getSocSkillsBatch` (`server/utils/skills.ts`): **0** extra reads for un-unlocked users; on unlocked 6d-2 requests, **1 `db.getAll`** for median `28` UK / `32` US (max `77` / `96`) docs cold, and **0 Firestore reads warm** (`SKILLS_CACHE_MAX_ENTRIES = 2000` holds all `1,523` UK+US docs in memory).
- **Pre-flight on UK Regulated Professions Register (29–30 Dec 2026):**
  - `https://www.regulated-professions.service.gov.uk/professions/search` serves all `281` entries on one public HTML page under **Open Government Licence v3.0 (OGL v3.0), © Crown copyright** (`licensing` `156`, `certification` `42`, `accreditation` `83`).
  - `https://www.gov.uk/government/publications/professions-regulated-by-law-in-the-uk-and-their-regulators/uk-regulated-professions-and-their-regulators` (`210` rows, `156` distinct statutory names, OGL v3.0) is a subset of `licensing` + `certification`.
  - Naive matching against all `32,376` coding-index titles produces false positives (`"Architect"` in `2133` IT architects, `"Advocate"` in `3229` welfare advocates, `"Electro-Technical Officer"` in `8` unrelated SOCs, `"School Teacher"` in `3432` sports coaches, and Wales/NI care-worker registrations on `6135`).

## Decisions Layer by Layer

### 1. Whole Tree & Closest-Move Rule (`shared/utils/skills.ts`)

Extend existing types and functions rather than adding parallel ones:

- **Extended types on `SocSkillsDoc.paths` (`SocCareerPathsSummary`):**
  ```ts
  export type TreeJobMeta = {
    title: string;
    groupTitle: string;
    nationalPay: number | null;
    isManagement: boolean;
    needsQualification: boolean;
  };

  export type StoredTreeRoute = {
    socs: string[];
    overlaps: number[];
    score: number;
  };

  export type StoredCareerPathTree = {
    jobs: Record<string, TreeJobMeta>;
    routes: StoredTreeRoute[];
  };
  ```
  `SocCareerPathsSummary` adds `tree?: StoredCareerPathTree`.
  - `isManagement`: `node.major === 1` for UK (`1xxx`), `soc.startsWith('11-')` for US (`11-xxxx`).
  - `needsQualification`: passed on `CareerPathNode` (`needsQualification?: boolean`, defaulting to `false`), populated at import from the qualification mapping below.
  - `overlaps`: rounded to `1e4` (`Math.round(o * 1e4) / 1e4`), preserving `CLOSE_OVERLAP = 0.3` precision (`0.2999` vs `0.3000`).
  - Why store `socs`, `overlaps`, `score` and omit `label` / `weakestOverlap` / `nationalGainPct`: `label` derives directly from `score >= PATH_STRONG_SCORE` / `PATH_GOOD_SCORE`, `weakestOverlap` is `Math.min(...overlaps)`, and `nationalGainPct` derives from `jobs[endSoc].nationalPay` vs `startPay` (or regional `typicalPay` vs `userPay` at request time in 6d-2).
- **Extended `CareerPathsResponse` (`'ready'` variant):**
  Add optional `unlocked?: boolean` and `tree?: ...` (or keep `tree` omitted whenever not unlocked) so 6d-2 reuses `CareerPathsResponse` without introducing a parallel response type.
- **Closest-move reservation in `buildCareerPaths`:**
  1. Walk and rate all `1`–`3`-move routes and sort `routes` identically to 6b (`score` desc, `weakestOverlap` desc, `byGainDesc`, `socs.length` asc, `endSoc` asc, `chain` asc).
  2. Find the `closestSameOrMore` `1`-move route: among `routes` with `socs.length === 1`, `startPay !== null && startPay > 0`, `endPay !== null && endPay >= startPay`, and `overlaps[0] >= CLOSE_OVERLAP` (`0.30`), pick the highest overlap grouped at `2` decimal places (`Math.round(overlap * 100)`), breaking ties by `routes.indexOf` (i.e. `rating.score` desc, then `byGainDesc`, then `soc` asc).
     - Why `>= CLOSE_OVERLAP` (`0.30`): avoids forcing weak `0.11`–`0.25` overlap moves (like `1150 -> 1134` at `0.1075`) into `103` UK free `5`s, and aligns with Josh's check ("only 4 UK and 30 US jobs leave a close first move out today").
     - Why 2-decimal overlap tie-break: on `6135 Care workers and home carers`, `6134 Houseparents` (`0.4334`, `+5.1%`) and `6136 Senior care workers` (`0.4321`, `+9.1%`) are both `0.43`; breaking the `0.43` tie by `score` picks `6136 Senior care workers`, matching Josh's stated fix.
  3. If `closestSameOrMore` exists, pick it first into `free` (incrementing `perEnd` and `perFirst` so `PATH_MAX_PER_END_JOB = 2` and `PATH_MAX_PER_FIRST_STEP = 2` remain strictly enforced), then run the existing two-pass selection loop until `free.length === PATH_FREE_MAX`, and sort `free` by `routes.indexOf`.
  4. Build `tree: { jobs, routes }` whenever `routes.length > 0` (collecting `jobs` once per distinct `soc` across all `routes`).

### 2. Qualification Data & Matching (`scripts/career-map/qualifications.ts`, `scripts/career-map/sources.ts`)

- **US (`occupation.xlsx` `Table 1.2`):**
  - Parse `Table 1.2` (`code` col B `^\d{2}-\d{4}$`, `title` col A, `type` col C, `typicalEducation` col M).
  - Map `needsQualification`: `true` when `typicalEducation` is in `US_QUALIFICATION_LEVELS = new Set(['Doctoral or professional degree', "Master's degree"])` (`113` detailed SOCs; missing `11-1031 Legislators` defaults to `false`).
  - Aggregate `302` US umbrella groups (`'—'` in `Table 1.2`): find detailed member codes via `widerPrefixes(soc)` (matching `buildUsGroupProfiles` / `DONOR_SHARE = 0.5` in `scripts/career-map/onet.ts`); set `needsQualification = true` when `>= 50%` of detailed members have `needsQualification = true`, and record the modal `typicalEducation` among members.
  - Store `typicalEducation?: string | null` and `needsQualification?: boolean` on `SocSkillsDoc` (`usa_soc_skills`).
- **UK (`uk_regulated_professions` + `uk_soc_skills`):**
  - **Source cache:** Save the three RPR search views (`licensing`, `certification`, `accreditation`) under `~/amiunderpaid-data/govuk/regulated-professions/{licensing,certification,accreditation}.html` (fetched via a helper `--fetch-rpr` flag in `scripts/import-esco-skills.ts`, never fetched during dry runs or tests).
  - **Collection (`CODE_STANDARDS.md` §7):** Write `281` docs to `uk_regulated_professions` with deterministic IDs `uk-${slug}-${dataYear}` (`dataYear = 2026`), storing `{ country: 'uk', slug, name, nations, regulators, sectors, regulationType, matchedSocs, dataYear, importedAt }`. Add `match /uk_regulated_professions/{id} { allow read, write: if false; }` in `firestore.rules`, test it in `tests/firestore.spec.ts`, and add `'uk_regulated_professions'` to `SEED_COLLECTIONS` in `scripts/emulator-seed.ts`.
  - **SOC 2020 matching:**
    1. Filter RPR entries to those covering `United Kingdom` or `England` (excluding devolved-only care-worker/FE registrations so `6135` stays clean).
    2. Keep all `licensing` and `certification` entries plus expected professional-body `accreditation` entries (`ACCREDITATION_KEEP`, e.g. `Chartered Accountant`, `Chartered Certified Accountant`, `Chartered Public Finance Accountant`, `Chartered Tax Adviser`, `Chartered Secretary`, `Chartered Governance Professional`, `Chartered Surveyor` / `Surveying` sector, `Chartered Architectural Technologist`, `Chartered Financial Planner`, `Chartered Insurance Broker`, `Chartered Insurance Underwriting Agent`, `Environmental Health Officer` — excluding optional post-nominals like `Chartered Manager`, `Chartered Director`, `Chartered Marketer`).
    3. Match each kept RPR entry via `RPR_SOC_OVERRIDES` (exact slug/name map for grouped/multi-SOC professions: `2212`, `2224`, `2225`, `2226`, `2229`, `2232`–`2237`, `2253`, `2259`, `2313`–`2316`, `2321`, `2411`, `2412`, `2419`, `2421`–`2423`, `2435`, `2451`–`2454`, `3512`, `3520`), falling back to `bge-small` semantic matching (`>= 0.85`) against the `412` unit titles and unambiguous coding-index titles (titles mapping to `<= 2` SOCs in the same `2`-digit sub-major group).
    4. Store `needsQualification?: boolean` and `qualificationSources?: string[]` on `uk_soc_skills`.
- **Dry-run verification & Josh review (`scripts/import-esco-skills.ts`):**
  - Extend `renderSummary` / `renderUsSummary` with:
    - Tree size stats (median/max tree KB, largest total doc KB) and filter-table sanity counts (routes left per filter).
    - **Every changed free `5`** (comparing `buildCareerPaths` with and without the closest-move reservation, showing before/after chains for Josh before `--production --execute`).
    - **Qualification matches:** all matched UK SOCs (grouped/flagged so Major `5`–`9` operational licences and `2121` stand out) + sample unmatched RPR entries, and US education-level counts + sample flagged/umbrella groups.

### 3. Request Isolation (`server/utils/consumer/paths.ts`)

`getConsumerPaths(account)` continues to read `stored.free`, `stored.moreRoutes`, and `stored.moreEndJobs` only, returning the exact `CareerPathsResponse` shape today and **never** forwarding `stored.tree` to the client. Tested explicitly in `server/utils/consumer/tests/paths.spec.ts` with a `SocSkillsDoc` that carries a populated `paths.tree`.

## Risks / Trade-offs

- **Closest-move `0.30` threshold & `6134`/`6136` tie-break:** Both `6134` (`0.4334`, `+5%`) and `6136` (`0.4321`, `+9%`) sit at `0.43` overlap for `6135`. Printing every changed free `5` in the dry run lets Josh verify both `6135` and every other changed UK/US job before production writes.
- **UK Major `5`–`9` trade licences (`5315`, `8152`, `8215`, `8231`, `9231`) & `2121` Civil engineers:** RPR `licensing`/`certification` includes statutory trade licences (`Door Supervisor`, `Registered Gas Engineer`, `Approved Driving Instructor`, `Train Driver`) and protected title `Chartered Civil Engineer`. Printing all ~48–52 matched UK SOCs in the dry run lets Josh confirm whether to keep or exclude any of them before `--execute`.
- **US `Master's degree` vs `Doctoral` only:** Highlighted with exact counts in the dry run (`113` vs `73` SOCs; median `138` vs `187` routes left) so Josh can confirm before `--execute`.
