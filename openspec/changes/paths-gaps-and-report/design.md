<!-- cspell:ignore esco onet -->

# Design: Define Your Path — Skill Gaps, Keep Going & Report (Phase 6d-2b)

## Verified Measurements (30 Dec 2026)

Measured directly against `.emulator-seed/uk_soc_skills.ndjson` (`412` units, `388` with trees) and `.emulator-seed/usa_soc_skills.ndjson` (`1,111` groups, `1,052` with trees):

- **Whole-country essential skills (`importance === 'essential'`):**
  - **UK:** `412` jobs, `8,082` essential skill entries (`3,282` unique skill IDs). Stored as `{ id, l }[]` per job: **`660,663` bytes (`0.66 MB`)** of JSON. Even for UK, Firestore's per-map-entry overhead (`~164` bytes per `{ id, l }` object vs `~82` bytes JSON) puts an unsplit `8,082`-object map near/above Firestore's `1 MiB` (`1,048,576` byte) doc limit, so splitting at `SUMMARY_SKILLS_PART_MAX_BYTES = 300_000` (`300 KB` JSON per part) is safer for **both** countries: **`3` parts** for UK (`~220–290 KB` JSON / `~450–580 KB` Firestore bytes each) and **`6` parts** for US (`1,746,851` bytes JSON across `21,438` entries -> `~291 KB` JSON / `~585 KB` Firestore bytes each). All parts stay well under `batchDocs`' `4 MiB` JSON limit (`1` batch per country).
- **Where gaps are worked out & bytes reaching the browser:**
  - Sending a deduplicated tree slice `{ labels: Record<string, string>, jobs: Record<string, string[]> }` for `[own.soc, ...Object.keys(tree.j)]` (alongside `cvMatchedSkillIds: string[] | null`, `<= ~2 KB`) on `GET /api/account/paths` when unlocked:
    - **UK largest essential-skill tree (`7111`, `56` jobs):** **`131,646` bytes (`131.6 KB`)** JSON (`~28 KB` gzipped); median UK tree (`28` jobs): **`~25–30 KB`** JSON.
    - **US largest essential-skill tree (`19-3039`, `88` jobs):** **`224,751` bytes (`224.8 KB`)** JSON (`~45 KB` gzipped); median US tree (`32` jobs): **`~30–35 KB`** JSON.
    - By contrast, precomputing `(fromSoc -> toSoc)` edge gap lists across the tree's `151` UK / `228` US edges produces **`278.9 KB` UK / `343.9 KB` US** JSON (larger, because target skills repeat across incoming edges) and would not handle CV-matched gaps or Keep going.
  - Computing gaps in the browser with pure `stepSkillGaps` in `shared/utils/skills.ts` from that deduplicated slice takes `< 2 ms`, uses zero extra network calls across filters/Web/List, and shares the exact same `stepSkillGaps` function with the server PDF generator (`server/utils/reports/pdf.ts`).
- **Worked checks from `.emulator-seed/uk_soc_skills.ndjson`:**
  - `2134` (`12` essential skills) -> `2133` (`13` essential skills): **`11` job-to-job gaps** (matching `6d decisions`).
  - `1137 Information technology directors` (`nationalPay: 98127`): all `5` stored `paths.free` routes either pay less (`-34%` to `-54%`) or have `null` end pay (`5243`), confirming the `"this may be the top of this path"` check.

## Decisions Layer by Layer

### 1. Country Essential-Skills Summary Split (`shared/utils/skills.ts`, `scripts/import-esco-skills.ts`, `server/utils/skills.ts`)

- **Why keep `<country>-summary-esco-<version>` small and store essential skills on `<country>-summary-esco-<version>-skills-<part>`:**
  `getSocScoringContext` (`server/utils/skills.ts`) reads `<country>-summary-esco-<version>` on every CV score just to get `medianCoreSkillCount`. Keeping `essentialSkillsParts: number` on `SocSkillsSummaryDoc` and placing the heavy `Record<string, SocEssentialSkill[]>` maps on `socSkillsEssentialPartDocId(country, part, version)` avoids loading `0.66–1.75 MB` during CV scoring, keeps every Firestore document under `~585 KB` Firestore bytes (`< 60%` of the `1 MiB` limit), and lets `getCountryEssentialSkills(country)` fetch all parts in a single `db.getAll(...)` on cold cache and serve from the `2000`-entry 6-hour cache thereafter (`0` reads warm).
- **Pre-re-import window (`CODE_STANDARDS.md` §10):** If `summary?.essentialSkillsParts` is absent or `0` before the post-merge production re-import runs, `getCountryEssentialSkills` returns `{}` cleanly without throwing.
- **US switch:** `getCountryEssentialSkills('usa')` checks `usAccountsOn()` in `server/utils/skills.ts` and returns `{}` when off, keeping the US-switch gate in one place.

### 2. Instant Skill Gaps (`shared/utils/skills.ts`, `server/utils/consumer/paths.ts`)

- **Pure helper `stepSkillGaps` in `shared/utils/skills.ts`:**
  ```ts
  export type StepSkillGapsResult = {
    mode: 'cv' | 'job';
    /** Essential skills of `toSoc` missing from CV (mode 'cv') or `fromSoc` (mode 'job'). */
    gaps: SocEssentialSkill[];
    /** True when `toSoc` has zero essential skills in the summary data. */
    noListedSkills: boolean;
  };
  ```
  - **CV mode (`cvMatchedSkillIds !== null && cvMatchedSkillIds.length > 0`):** reads `readLatestCvMatchedSkills(uid)` (`server/utils/cv/versions.ts`), extracts unique non-null `matchedSkillId`s (`cvMatchedSkillIds`), and returns `toSkills.filter(s => !cvSet.has(s.id))`. Because the CV score matches CV skills only against the user's _current_ job's skills (`scoreReadWithAi.ts`), `PathList`, `ChosenPathPanel`, and the report display `"You may already have some of these"` (`6d-2b decisions`).
  - **Job mode (`cvMatchedSkillIds === null` or `0` matched IDs):** returns `toSkills.filter(s => !fromSet.has(s.id))` using `fromSoc` (their own job for step 1, the step immediately before for steps 2–3), labelled `"Skills this job needs that {previousJob} usually don't list"` with an `"Add your CV"` link to `/account/cv`.
- **Isolated slice helper `sliceEssentialSkills(all, socs)` in `shared/utils/skills.ts`:** extracts `{ labels, jobs }` for `[own.soc, ...Object.keys(tree.j)]` (for `GET /api/account/paths` when unlocked) and for `[target.soc, ...stepSocs]` (for `GET /api/account/paths/keep-going`). Never sent when `unlocked === false`.

### 3. Keep Going (`GET /api/account/paths/keep-going`, `server/utils/consumer/paths.ts`, `PathList.vue`)

- **Endpoint & §7 justification:** `GET /api/account/paths/keep-going?soc=<endSoc>` (`requireConsumerAccountsEnabled()`, `pathsRead` IP rate limit `60/min`, `requireConsumer`, `Cache-Control: private, no-store`) checks `readUnlockState(db, account.uid, account.socCode)` (`403 'paths-locked'` if locked), reads **1** cached `getSocSkills(soc)` doc (within `CODE_STANDARDS.md` §7 — `0` reads warm), cached `getCountryEssentialSkills(account.country)` (`0` reads warm), and `typicalPaysFor` for only the `<= 15` step SOCs in `target.paths.free` (no Reed/Jooble calls).
- **"Top of this path" check (`isKeepGoingTopOfPath`):** checks each route in `target.paths.free` against `basePay` (work-area typical pay for `target`, falling back to `target.nationalPay`), using live `endPay - basePay` when both exist or `stored.nationalGainPct` otherwise. Returns `true` when **no** route pays more (`> 0`) and **at least one** route has a negative change (`< 0`), surfacing `"this may be the top of this path"` in `PathList.vue`.
- **Chaining:** `useCareerPaths` caches `KeepGoingResponse` per `soc` in memory (cleared with `clearCareerPaths()`). Each expanded path row in `PathList.vue` offers `"Keep going from {endJob}"`, expanding an inline `KeepGoing` section whose own paths each offer `"Keep going from {nextEndJob}"` recursively.

### 4. Kept Paths (`"Keep it"`, max 5) & Define Your Path Report (`reports/path_{socCode}`)

- **Unlock document (`StoredPathUnlockDoc` in `server/utils/consumer/paths.ts`):**
  - Add `keptPaths?: StoredChosenPath[]` (default `[]`) and `reportDeletedAt?: string | null` (optional, set when `DELETE /api/account/reports/path_{socCode}` runs).
  - Cap: `MAX_KEPT_PATHS = 5` (`shared/utils/skills.ts`). `POST /api/account/paths/kept` validates `{ socCode?, socs }` or `{ socCode?, remove: socs }` against `socCode`'s `own.paths.tree.r` inside a Firestore transaction:
    - Keeping a path already in `keptPaths` is idempotent (no duplicate, doesn't consume a slot).
    - Keeping a 6th distinct path throws `409` (`reason: 'kept-paths-limit'`).
    - Removing filters `keptPaths` by `routeKey(socs)`.
    - Note for 6d-3 (out of scope): when paid dives ship in 6d-3, a path with a dive will be added to `keptPaths` automatically and guarded against quiet drop.
- **Report pointer (`consumer_accounts/{uid}/reports/path_{socCode}`):**
  - Deterministic ID `pathsReportId(socCode) = 'path_' + socCode` (matches `REPORT_ID_PATTERN`).
  - `ConsumerReport` adds optional `pathSocCode?: string | null`. `isPaid: false`, `paidCredits: 0`, `paidDepth: null`, `maxRegenerations: 0`, `versionCount: 1`.
  - **Live pointer rule:** `reports/path_{socCode}` stores **only** `{ id, toolId: 'define_your_path', title: jobGroupTitle, ..., pathSocCode: socCode, sharing, createdAt, updatedAt }` — never copies `chosenPath`, `keptPaths`, or `paths.free`.
  - **Creation & backfill:**
    - `unlockConsumerPaths` (and `saveConsumerChosenPath` when creating a `free_from_tree` doc) creates `reports/path_{socCode}` atomically inside the same Firestore transaction (new `syncPathsReportInTx` in a new `server/utils/reports/pathsReport.ts`, mirroring `syncCvScoreReport` in `cvScoreReport.ts`). `saveConsumerChosenPath` updates `reports/path_{socCode}.updatedAt` so the report moves to the top of Reports (`sharing` untouched), and recreates a deleted report, clearing `reportDeletedAt`, as a new CV score does (a new chosen path is a new report to see). `updateConsumerKeptPaths` updates `updatedAt` only when the report exists and never recreates it.
    - Pre-6d-2b unlocks (from 6d-2a) get their report via a one-off transaction backfill in `listConsumerReports` gated by `PATH_REPORTS_BACKFILLED_AT` (`pathReportsBackfilledAt` on `consumer_accounts/{uid}`, respecting `reportDeletedAt` on `path_unlocks/{socCode}`), mirroring `CV_SCORE_REPORT_BACKFILLED_AT`. Opening `/account/reports/path_{socCode}` directly (`getConsumerReport`) also recreates `reports/path_{socCode}` when `path_unlocks/{socCode}` exists (clearing `reportDeletedAt`, mirroring `cvScoreDetail`).
  - **Chosen and kept at once:** choosing a path that is already kept leaves it in `keptPaths` (it still counts toward `5`); the report and PDF show it once, under the chosen path, and **Keep it** is never offered for a path already kept.
  - **Report detail (`DefineYourPathReportDetail`), PDF, Share, Public link, and US support:**
    - `getConsumerReport` resolves `path_unlocks/{socCode}`, `getSocSkills(socCode)`, `getCountryEssentialSkills(country)`, `readLatestCvMatchedSkills(uid)`, and `typicalPaysFor` for steps in `chosenPath`, `keptPaths`, and `paths.free`, returning `DefineYourPathReportDetail` (`kind: 'define_your_path'`, `socCode`, `country`, `currency`, `workAreaName`, `jobTitle`, `jobGroupTitle`, `userPay`, `isCurrentJobGroup`, `chosenPath`, `keptPaths`, `topPaths`, `essentialSkills`, `cvMatchedSkillIds`).
    - `server/utils/reports/translate.ts` & `server/api/account/reports/[id]/pdf.get.ts` accept `country: ConsumerCountry` (`en-GB` / `Europe/London` vs `en-US` / `America/New_York`, `amiunderpaid.co.uk` vs `amiunderpaid.com`), and `REPORT_PDF_RENDERERS.define_your_path` renders a matching 2-page A4 PDF (`Page 1`: summary + chosen path + skill gaps; `Page 2`: `"Paths you kept"` + top 5 short list) in Bold or Light style, previewed identically in `PdfModal.vue`. US support covers the existing CV score report too: `translate.ts` today imports only `en-GB/account.json`, and `pdf.get.ts` and `app/helpers/reportView.ts` hardcode `en-GB` / `Europe/London`.
    - `ShareModal.vue`, `app/helpers/shareImage.ts`, and `app/pages/r/[id].vue` branch cleanly on `toolId === 'define_your_path'`, displaying the chosen path's route, rating, and (by default, via `sharing.showPay !== false` and the `"Show typical end pay"` checkbox in `ShareModal.vue`) the end job's official **national** typical pay (never the work-area figure, so a public page doesn't hint where the user works; Josh, 31 Dec 2026), omitting pay when unticked, route steps in official job-group names (never the user's own `jobTitle`), and showing `displayName` only when `"Show my name"` is ticked (never `pdfName`, never personal salary or gain, never skill gaps). Note: in `e2e/support/reportsMock.ts` and `ReportsComponents.spec.ts`, move the 5c paid-version fixture's `toolId` from `'define_your_path'` to `'climb_job_title'` so `define_your_path` is tested cleanly as live & free.
    - Note for 6d-3 (out of scope): the AI dive card ("How do I get here?") will sit directly beneath the chosen path's skill gaps section (and on each dive-backed kept path) in `/account/reports/[id]`.

## Risks / Trade-offs

- **Pre-re-import window in production:** Between merging 6d-2b code and running Section 6's production re-import, `uk_soc_skills` / `usa_soc_skills` summary docs lack `essentialSkillsParts`. Returning `{}` cleanly in `getCountryEssentialSkills` ensures the unlocked tree, Keep going, and report all work without errors until the re-import lands.
- **Large trees in browser state:** Keeping `essentialSkills` sliced to `[own.soc, ...Object.keys(tree.j)]` caps the worst-case US tree at `224.8 KB` JSON (`~45 KB` gzipped) instead of sending the `1.75 MB` country file to the browser.
