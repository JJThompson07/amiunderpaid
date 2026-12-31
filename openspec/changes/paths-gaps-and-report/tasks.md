<!-- cspell:ignore esco onet -->

# Tasks: Define Your Path — Skill Gaps, Keep Going & Report (Phase 6d-2b)

## 1. Shared Summary Split, Skill Gaps, Keep Going & Report Models (`shared/utils/`)

- [x] 1.1 Generalise `shared/utils/skills.ts` (relative imports only — `scripts/import-esco-skills.ts` runs under plain `tsx`, `CODE_STANDARDS.md` §8):
  - Add `SocEssentialSkill = { id: string; l: string }`, `SocEssentialSkillsPartDoc`, `SUMMARY_SKILLS_PART_MAX_BYTES = 300_000`, `EssentialSkillsSlice = { labels: Record<string, string>; jobs: Record<string, string[]> }`, `MAX_KEPT_PATHS = 5`, `StepSkillGapsResult`, and `KeepGoingResponse`.
  - Extend `SocSkillsSummaryDoc` with `essentialSkillsParts?: number`.
  - Add `socSkillsEssentialPartDocId(country, part, version = ESCO_VERSION)`, `splitEssentialSkillsParts(docs, country, importedAt, version = ESCO_VERSION)` (keeping each part `<= 300_000` bytes JSON so Firestore doc size stays well under `1 MiB`), and `sliceEssentialSkills(all, socs)`.
  - Add `stepSkillGaps(fromSoc, toSoc, skills, cvMatchedSkillIds)` returning CV-based gaps (`mode: 'cv'`) when `cvMatchedSkillIds` is non-empty and job-to-job gaps (`mode: 'job'`) otherwise, handling missing/empty skill lists cleanly.
  - Add `isKeepGoingTopOfPath(basePay, paths)` returning `true` when none of the stored top paths pays more than `basePay` and at least one pays less.
  - Generalise `CareerPathsResponse`'s unlocked variant with `essentialSkills: EssentialSkillsSlice`, `cvMatchedSkillIds: string[] | null`, `keptPathKeys: string[]`, and `keptCount: number`.
  - Extend `shared/utils/tests/skills.spec.ts` (`>= 80%` per-file coverage) covering part splitting & byte caps, `sliceEssentialSkills`, both `stepSkillGaps` modes (including UK `2134 -> 2133 = 11` and empty lists), and `isKeepGoingTopOfPath` (`1137` downward paths vs upward paths).
- [x] 1.2 Generalise `shared/utils/reports.ts` and `shared/utils/reportPdfLayout.ts`:
  - Add `'define_your_path'` to `LIVE_REPORT_TOOLS` in `shared/utils/reports.ts`.
  - Add `pathsReportId(socCode)` (`path_${socCode}` matching `REPORT_ID_PATTERN`), `pathSocCode?: string | null` on `ConsumerReport`, `showPay?: boolean` on `ReportSharing` / `ReportSharingPatch` / `parseReportSharingPatch` (defaulting to `true` for `define_your_path`), `DefineYourPathReportDetail` (`kind: 'define_your_path'`, `socCode`, `country`, `currency`, `workAreaName`, `jobTitle`, `jobGroupTitle`, `userPay`, `isCurrentJobGroup`, `chosenPath`, `keptPaths`, `topPaths`, `essentialSkills`, `cvMatchedSkillIds`) in `ReportDetailResponse`, and `define_your_path` fields on `PublicReportView` (with optional `endPay: number | null` when `showPay !== false` and `currency`; zero personal salary, skill gaps, kept paths, or `pdfName`).
  - Generalise `shared/utils/reportPdfLayout.ts` (extracting/sharing layout types for both `cv_score` and `define_your_path` so the PDF modal preview and server PDF stay identical, in `GBP` / `USD` and `en-GB` / `en-US`).
  - Extend `shared/utils/tests/reports.spec.ts` and `shared/utils/tests/reportPdfLayout.spec.ts` (`>= 80%` per-file coverage).

## 2. Offline Skills Import Split Summary & Dry-Run Reporting (`scripts/`)

- [x] 2.1 Generalise `withScoringView`, `renderSummary`, `renderUsSummary`, and `main` in `scripts/import-esco-skills.ts`:
  - Have `withScoringView` call `splitEssentialSkillsParts` to produce `essentialSkillParts` and record `essentialSkillsParts` on `summary.data` (both UK and `--usa`).
  - Print essential-skills total entries, total JSON size, part count, largest part JSON size, and `batchDocs` (`<= 4 MiB` JSON) batch count in `renderSummary` and `renderUsSummary`.
  - Have `main()` write `[...payload.socSkills, payload.summary, ...payload.essentialSkillParts]` through `writeDocs` / `batchDocs`.
  - Extend `scripts/tests/import-esco-skills.spec.ts` testing essential-skill split parts, summary `essentialSkillsParts`, dry-run output lines, and preserving the `"runs under plain tsx"` relative-import check.

## 3. Server Skills Cache, Paths Endpoints, Report Store & PDF (`server/`)

- [x] 3.1 Generalise `server/utils/skills.ts` and `server/utils/tests/skills.spec.ts` (`>= 80%` per-file coverage):
  - Add `getCountryEssentialSkills(country, options?)` reading `<country>-summary-esco-<version>` (`getSocSkillsSummary`) + one `db.getAll` over its `-skills-<0..N-1>` part docs, cached in the `2000`-entry 6-hour TTL cache (`0` reads warm, `{}` when `usAccountsActive` is `false` for `'usa'` or before re-import when `essentialSkillsParts` is absent, propagating Firestore errors uncached). Keep `getSocScoringContext` reading only the small main summary doc.
- [x] 3.2 Extend `server/utils/consumer/account.ts` (`CONSUMER_IP_LIMITS.pathsKept: 30`) and `server/utils/consumer/tests/account.spec.ts` (`>= 80%` per-file coverage).
- [x] 3.3 Generalise `server/utils/consumer/paths.ts` and `server/utils/consumer/tests/paths.spec.ts` (`>= 80%` per-file coverage):
  - Extend `StoredPathUnlockDoc` with `keptPaths?: StoredChosenPath[]` and `reportDeletedAt?: string | null` (covered by `consumer_accounts/{uid}/{document=**}` `allow read, write: if false;` in `firestore.rules`).
  - Generalise `getConsumerPaths`: when unlocked, read `getCountryEssentialSkills(account.country)` (cached) and `readLatestCvMatchedSkills(uid)` (`server/utils/cv/versions.ts`, reused from `otherRoles.ts`), returning `essentialSkills` (`sliceEssentialSkills` over `[own.soc, ...Object.keys(tree.j)]`), `cvMatchedSkillIds` (`null` when unscored or zero matched skills, no AI call), `keptPathKeys`, and `keptCount`; omit all of them when locked.
  - Generalise `unlockConsumerPaths` and `saveConsumerChosenPath`: atomically create `reports/path_{socCode}` (`syncPathsReportInTx` from task 3.5's `pathsReport.ts`, never copying tree/chosen/kept data) inside the unlock / free-unlock transaction, and touch `reports/path_{socCode}.updatedAt` when `chosenPath` updates (creating if absent and clearing `reportDeletedAt`, as `syncCvScoreReport` does for a new CV score).
  - Add `getConsumerPathKeepGoing(account, soc)` reading **1** cached `getSocSkills(soc)` doc (`CODE_STANDARDS.md` §7), cached `getCountryEssentialSkills`, and `typicalPaysFor` for `paths.free` steps (zero Reed/Jooble calls), returning `mayBeTopOfPath` (`isKeepGoingTopOfPath`) and `essentialSkills` slice; return `403` `'paths-locked'` when locked.
  - Add `updateConsumerKeptPaths(account, input)` (`{ socCode?, socs }` to keep or `{ socCode?, remove: socs }` to remove) inside one Firestore transaction: verify unlock (`403` `'paths-locked'`), validate route against that `socCode`'s `own.paths.tree.r` (`400` otherwise), keep without duplicates, enforce `MAX_KEPT_PATHS = 5` (`409` `'kept-paths-limit'`), allow removing from an older unlocked tree (`socCode` differs from `account.socCode`), and update `reports/path_{socCode}.updatedAt` only when the report exists (never recreating a deleted one). Choosing a path that is already kept leaves it kept.
- [x] 3.4 Create new Nitro endpoint handlers (justified: Nitro file-based routing requires one handler file per HTTP route+method alongside `paths.get.ts`, `unlock.post.ts`, `chosen.post.ts`, `pay.get.ts`) and extend `server/api/account/tests/paths.spec.ts` (`>= 80%` per-file coverage):
  - `server/api/account/paths/keep-going.get.ts` (`requireConsumerAccountsEnabled()`, `pathsRead` IP limit, `requireConsumer`, `Cache-Control: private, no-store`).
  - `server/api/account/paths/kept.post.ts` (`requireConsumerAccountsEnabled()`, `pathsKept` IP limit, `requireConsumer`, `Cache-Control: private, no-store`).
- [x] 3.5 Generalise `server/utils/reports/{store,pdf,translate}.ts` and `server/api/account/reports/[id]/pdf.get.ts`, plus `server/utils/reports/tests/{store,pdf,translate}.spec.ts` and `server/api/account/reports/tests/reports.spec.ts` (`>= 80%` per-file coverage):
  - Create `server/utils/reports/pathsReport.ts` + `server/utils/reports/tests/pathsReport.spec.ts` (`>= 80%` per-file coverage), mirroring `cvScoreReport.ts`: `PATH_REPORTS_BACKFILLED_AT`, `pathsReportId`'s report shape (`newPathsReport`), `syncPathsReportInTx`, and the backfill, with tests for a deleted report staying deleted on backfill and on keep, and coming back on a new chosen path.
  - Support `PATH_REPORTS_BACKFILLED_AT` one-off backfill in `listConsumerReports` (creating `reports/path_{socCode}` once for 6d-2a unlocks lacking `reportDeletedAt`) and direct-visit creation in `getConsumerReport('path_<soc>')`.
  - Resolve `DefineYourPathReportDetail` live from `path_unlocks/{socCode}` (`chosenPath`, `keptPaths`) + `getSocSkills(socCode)` (`paths.free`) + cached `getCountryEssentialSkills` + `readLatestCvMatchedSkills(uid)` + `typicalPaysFor`, working cleanly even after the user switches `account.socCode` (`isCurrentJobGroup`).
  - Update `deleteConsumerReport` so deleting `reports/path_{socCode}` deletes the report and its public link, sets `path_unlocks/{socCode}.reportDeletedAt`, and **preserves `path_unlocks/{socCode}`** unlocked.
  - Update `resolvePublicReport` (and `PATCH /api/account/reports/[id]`) for `define_your_path` following `path_unlocks/{socCode}.chosenPath` and `sharing.showPay` (default `true`; includes the end job's official **national** typical pay when true (never the work-area figure), route steps in official job-group names (never `jobTitle`) and omits pay when false, never exposing CV skills, skill gaps, kept paths, personal salary, or `pdfName`).
  - Generalise `serverTranslate` (`server/utils/reports/translate.ts`) and `pdf.get.ts` for `country: 'uk' | 'usa'` (`en-GB` vs `en-US`, `Europe/London` vs `America/New_York`; `translate.ts` today imports only `en-GB/account.json`), covering the existing `cv_score` PDF as well (a test builds a US `cv_score` PDF with en-US dates and US wording), and register `define_your_path` in `REPORT_PDF_RENDERERS` (`server/utils/reports/pdf.ts`).

## 4. Client State, UI Components, Pages & i18n (`app/`, `i18n/`)

- [x] 4.1 Generalise `app/composables/useCareerPaths.ts` and `app/composables/tests/useCareerPaths.spec.ts` (`>= 80%` per-file coverage):
  - Add cached `keepGoing(soc)` (`GET /api/account/paths/keep-going?soc=`, cleared in `clearCareerPaths`), `keepPath(socs)` / `removeKeptPath(socCode, socs)` (`POST /api/account/paths/kept`, syncing `keptPathKeys` & `keptCount` on `careerPaths`), and `previousChosenPath` state for the `"Keep it"` banner after replacing a chosen path.
- [x] 4.2 Generalise `app/composables/useConsumerReports.ts` and `app/composables/tests/useConsumerReports.spec.ts` (`>= 80%` per-file coverage) to remove a kept path from a report (`removeKeptPath(socCode, socs)` refreshing the cached detail and list).
- [x] 4.3 Generalise `app/helpers/{pathsView,reportView,shareImage}.ts` and `app/helpers/tests/{pathsView,reportView,shareImage}.spec.ts` (`>= 80%` per-file coverage):
  - `pathsView.ts`: add skill-gap formatting/summary helpers for `stepSkillGaps` and Keep going chains.
  - `reportView.ts`: format dates by the account's country (today hardcoded `en-GB` / `Europe/London`, which US `cv_score` rows also use), and handle `define_your_path` row titles/meta (`"Define Your Path · {title}"`, `"Free"` / kept count) and public headlines.
  - `shareImage.ts`: generalise `buildShareImageModel` and `renderShareImageBlob` (`1200 × 630` PNG) to support `define_your_path` (route in official job-group names + rating + the end job's official national typical pay when `showPay` is true, omitted when `showPay` is false, `displayName` only when `"Show my name"` is ticked, never `pdfName` or personal salary, US `.com` vs UK `.co.uk` footer).
- [x] 4.4 Generalise `app/components/Account/Paths/PathList.vue`, `app/components/Account/Paths/ChosenPathPanel.vue`, and `app/pages/account/paths.vue`:
  - `PathList.vue`: when unlocked (`essentialSkills` present), render per-step skill gaps (CV-based with `"You may already have some of these"` vs job-to-job `"Skills this job needs that {previousJob} usually don't list"` + `"Add your CV"` link to `/account/cv`), and render `"Keep going from {endJob}"` + inline chainable Keep going paths with `"this may be the top of this path"` when `mayBeTopOfPath` is true (board 3).
  - `ChosenPathPanel.vue`: show skill gaps on the saved chosen path, show `"Keep it"` banner when a previous chosen path was replaced (forgotten if ignored; disabled/noted at `5` kept paths), never offer `"Keep it"` for a path already kept, and link to the report (`/account/reports/path_{socCode}`).
- [x] 4.5 Generalise `app/pages/account/reports/index.vue`, `app/pages/account/reports/[id].vue`, `app/components/Account/Reports/{PdfModal,ShareModal,DeleteModal}.vue`, and `app/pages/r/[id].vue`:
  - `reports/index.vue`: `"Define Your Path"` filter chip active; distinct route icon & title/meta for `define_your_path`.
  - `reports/[id].vue`: render `DefineYourPathReportDetail` (chosen path with pay, licences, and skill gaps; `"Paths you kept"` up to `5` with per-item **"Remove"**, showing a kept path that is also the chosen path only once, under the chosen path; top `5` short list; link to `/account/paths` or older-tree note; `"Download PDF"`, `"Share"`, `"Delete this report"`).
  - `PdfModal.vue`, `ShareModal.vue`, `DeleteModal.vue`: support both `cv_score` and `define_your_path` (including `DeleteModal` note explaining `define_your_path` deletion keeps their tree unlocked, and `ShareModal` showing `"Show typical end pay"` checked by default for `define_your_path`, handling no-chosen-path state cleanly).
  - `app/pages/r/[id].vue`: render `define_your_path` public view (showing route, rating, and official typical end pay when `showPay` is true, omitting pay when unticked, never exposing CV skills, skill gaps, kept paths, personal salary, or `pdfName`).
  - Update `app/components/Account/Reports/tests/ReportsComponents.spec.ts` (move paid-version fixture `toolId` to `'climb_job_title'` and add tests for `define_your_path` modal/preview props).
- [x] 4.6 Update `i18n/locales/en-GB/{account,privacy-policy}.json` and `i18n/locales/en-US/{account,privacy-policy}.json` in lockstep (`[JOSH_WORDING: ...]`, `'@'` written as `{'@'}`, US `"license"` vs UK `"licence"`):
  - All new strings for skill gaps (CV & job-to-job, `"You may already have some of these"`, `"Add your CV"`), Keep going (`"this may be the top of this path"`), `"Keep it"` & cap of 5, Define Your Path report/PDF/share/public link, and privacy policy (`consumers.body.3`, `consumers.body.12` `"and any paths you chose to keep"`, `consumers.body.9`).
  - Check US accounts remain off in production (`usAccountsEnabled`) while all new paths, Keep going, and report flows work for both `uk` and `usa`.

## 5. E2E, Local Emulator Import & Pre-Merge Verification

- [ ] 5.1 Update `e2e/support/{consumerCv,reportsMock}.ts`, `e2e/reports.spec.ts` (move 5c paid fixture to `'climb_job_title'`, verify `'define_your_path'` filter chip is live), and add/extend mocked e2e tests in `e2e/paths-gaps-and-report.spec.ts` (new file justified to keep `paths-unlock.spec.ts` and `reports.spec.ts` focused while reusing `e2e/support/consumerCv.ts` and `e2e/support/reportsMock.ts`), running desktop (`1280×900`) and phone (`390×844`) in `chromium` & `firefox`, signing in via `signInTo` (already sets `analytics_consent=denied`, `CODE_STANDARDS.md` §10) and mocking all endpoints:
  - Skill gaps with a scored CV (`"You may already have some of these"`) and without a CV (job-to-job + `"Add your CV"`).
  - Keep going and chaining it, including `"this may be the top of this path"`.
  - Replacing a chosen path -> `"Keep it"` -> cap of 5 -> report in `/account/reports` with `"Paths you kept"` and removing one (including after switching job group).
  - Deleting the report, keeping a path (it stays deleted), then choosing a new path (it comes back).
  - A US account's Define Your Path and CV score reports show `en-US` dates and `$`.
  - PDF preview & download, Share modal (`"Show my name"` off by default, `"Show typical end pay"` on by default and switched on/off), and signed-out `/r/[id]` with and without typical end pay.
- [ ] 5.2 Re-import locally into the emulators (`pnpm import:esco:emulator --execute` and `pnpm import:esco:usa:emulator --execute`), confirm the split summary part docs and dry-run sizes, and run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage >= 80%` per file, `pnpm test:e2e`, `pnpm test:rules`).
- [ ] 5.3 Run `agy-pr-review -p -b main`, fix every real finding as its own commit, re-run `pnpm test:verify`, and confirm `[APPROVE AND MERGE]`. (Do NOT archive yet: rollout tasks in Section 6 run post-merge per `AGENTS.md` Phase 3 step 5.)

## 6. Post-Merge Production Rollout & Follow-Up Archive (`CODE_STANDARDS.md` §10)

- [ ] 6.1 **Wait for Josh to merge the 6d-2b PR to `main`** (code only; production data stays untouched until Josh's sign-off).
- [ ] 6.2 **Pre-flight read-only dry run against production:** Run `pnpm import:esco:production` and `pnpm import:esco:usa:production` (without `--execute`), printing the split essential-skills summary doc sizes (`<= 300 KB` JSON per part), part counts (`3` UK, `6` US), `batchDocs` counts (`<= 4 MiB` JSON per batch), and verifying zero unexpected changes to existing `uk_soc_skills` / `usa_soc_skills` docs.
- [ ] 6.3 **Josh's go-ahead:** Present the Section 6.2 dry-run output to Josh and obtain explicit approval before writing production.
- [ ] 6.4 **Production re-import:** Run `pnpm import:esco:production --execute` and `pnpm import:esco:usa:production --execute` (`batchDocs` at `4 MiB` JSON per batch).
- [ ] 6.5 **Refresh emulator seed:** Run `pnpm seed:pull` to update `.emulator-seed/` with the split essential-skills summary part docs, and verify `pnpm seed:emulator`.
- [ ] 6.6 **Follow-up archive PR:** Archive `paths-gaps-and-report` (`pnpm dlx @fission-ai/openspec archive paths-gaps-and-report --yes`), run `git diff main --word-diff=plain -- openspec/specs` to confirm zero unintended rule deletions (`AGENTS.md` Phase 4 step 3), run `pnpm test:verify` and `agy-pr-review -p -b main`, and open the archive PR (`AGENTS.md` Phase 3 step 5).
