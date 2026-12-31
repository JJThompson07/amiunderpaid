<!-- cspell:ignore esco onet -->

# Proposal: Define Your Path — Skill Gaps, Keep Going & Report (Phase 6d-2b)

## Why

Phase **6d-2a** (`paths-unlock`, shipped 30 Dec 2026 behind `consumerAccountsEnabled`) gave signed-in UK and US (`usAccountsEnabled`) consumers the 1-credit whole-tree unlock, the five instant filters, the top-25 + **Show all** web, the paged list, licence reason lines, and one saved chosen path on `path_unlocks/{socCode}`. Phase **6d-2b** (`paths-gaps-and-report`, the second 6d-2 PR behind `consumerAccountsEnabled`, `docs/user-login-feature/user-login-feature.md` "6d decisions", "6d-2 decisions", and "6d-2b decisions") completes the unlocked experience: per-move **skill gaps**, chainable **Keep going** from any path's end job, **"Keep it"** when replacing a chosen path (up to 5 per tree), and the free **Define Your Path report** joining the Phase 5c report framework (Reports list, detail page, PDF export, share image, and public link).

## What Changes

1. **Every job's essential skills stored once per country at import (`shared/utils/skills.ts`, `scripts/import-esco-skills.ts`, `server/utils/skills.ts`):**
   - Extend `scripts/import-esco-skills.ts` (`withScoringView`) and the existing `<country>-summary-esco-<version>` summary (`socSkillsSummaryDocId` in `shared/utils/skills.ts`, adding `essentialSkillsParts?: number`) to write each job's essential skill IDs and labels (`SocEssentialSkill = { id, l }`) across split summary part docs (`<country>-summary-esco-<version>-skills-<index>` via `socSkillsEssentialPartDocId` and `splitEssentialSkillsParts` capped at `SUMMARY_SKILLS_PART_MAX_BYTES = 300_000` bytes of JSON per part).
   - Verified on `.emulator-seed/`: UK (`412` jobs, `8,082` essential entries) is `660,663` bytes of JSON (`3` parts), and US (`1,111` jobs, `21,438` essential entries) is `1,746,851` bytes of JSON (`6` parts) — keeping every Firestore doc well under Firestore's `1 MiB` limit (even after ~2× map-entry overhead) and every `writeDocs` batch well within `batchDocs`' `4 MiB` JSON cap (`CODE_STANDARDS.md` §10). Print full size and part counts in `renderSummary` / `renderUsSummary`.
   - Extend `server/utils/skills.ts` with `getCountryEssentialSkills(country, options?)` reading `<country>-summary-esco-<version>` + one `db.getAll(...)` for its part docs, cached in the existing `2000`-entry 6-hour TTL cache (`0` reads warm, `{}` when `usAccountsActive` is `false` for `'usa'` or before re-import, uncached error propagation on Firestore failure). Existing `getSocScoringContext` continues reading only the small main summary doc without loading essential skills.

2. **Instant skill gaps on every unlocked path (`shared/utils/skills.ts`, `server/utils/consumer/paths.ts`, `app/components/Account/Paths/PathList.vue`, `app/components/Account/Paths/ChosenPathPanel.vue`):**
   - Generalise `GET /api/account/paths` (`getConsumerPaths`) so when `unlocked === true` it also attaches:
     - `essentialSkills`: a normalised `{ labels, jobs }` slice for **only** `[own.soc, ...Object.keys(tree.j)]` from `getCountryEssentialSkills(account.country)` (measured max on `.emulator-seed/`: `131.6 KB` JSON for UK `7111` / `224.8 KB` JSON for US `19-3039`, `~25–35 KB` median — `0` bytes sent when `unlocked === false`),
     - `cvMatchedSkillIds`: `string[] | null` from `readLatestCvMatchedSkills(uid)` (`server/utils/cv/versions.ts`, reused from `server/utils/consumer/otherRoles.ts`), `null` when unscored or zero skills matched (`0` AI calls at unlock; omitted when `unlocked === false`).
   - Add pure `stepSkillGaps` in `shared/utils/skills.ts` (shared by browser UI and server PDF rendering):
     - **With a scored CV (`cvMatchedSkillIds` non-empty):** each step's essential skills not in `cvMatchedSkillIds`, worded honestly with `"You may already have some of these"` (`6d-2b decisions` — CV score matches CV skills only against the current job's skills).
     - **Without a scored CV (`cvMatchedSkillIds === null`):** job-to-job gaps — each step's essential skills not in the immediately preceding job's essential skills (`2134 -> 2133` gives `11` skills), labelled `"Skills this job needs that {previousJob} usually don't list"` with an `"Add your CV"` link to `/account/cv`.

3. **Keep going from any path's end job (`shared/utils/skills.ts`, `server/utils/consumer/paths.ts`, `server/api/account/paths/keep-going.get.ts`, `app/composables/useCareerPaths.ts`, `app/components/Account/Paths/PathList.vue`):**
   - Add `GET /api/account/paths/keep-going?soc=<endSoc>` (`getConsumerPathKeepGoing`, gated behind `requireConsumerAccountsEnabled()`, `pathsRead`, `requireConsumer`, and unlocked tree check `403 'paths-locked'`).
   - Reads **1** cached `getSocSkills(soc)` doc (within `CODE_STANDARDS.md` §7), cached `getCountryEssentialSkills(account.country)`, and `typicalPaysFor` for only the distinct step SOCs in `target.paths.free` (`<= 15` SOCs, zero Reed/Jooble calls), returning `target`'s top paths (`paths.free`), `basePay`, `mayBeTopOfPath` (`isKeepGoingTopOfPath` when none of the stored top paths pays more and at least one pays less, e.g. `1137` Technology director), and `essentialSkills` for the new SOCs.
   - Cache results by `soc` in `useCareerPaths` and allow inline, chainable `"Keep going from {endJob}"` expansion inside `PathList.vue` (showing `"this may be the top of this path"` when `mayBeTopOfPath` is true).

4. **Kept paths (`"Keep it"`, max 5 per tree, removable) (`server/utils/consumer/paths.ts`, `server/api/account/paths/kept.post.ts`, `app/components/Account/Paths/ChosenPathPanel.vue`):**
   - Extend `StoredPathUnlockDoc` (`consumer_accounts/{uid}/path_unlocks/{socCode}`, server-only under `firestore.rules`) with `keptPaths?: StoredChosenPath[]` (cap `MAX_KEPT_PATHS = 5` per tree).
   - When the user chooses a different path (`POST /api/account/paths/chosen`), `ChosenPathPanel.vue` notes the earlier one won't be kept unless saved and offers **Keep it** (ignored, it is forgotten; hidden/noted when already kept or at the 5-path cap).
   - Add `POST /api/account/paths/kept` (`updateConsumerKeptPaths` in `server/utils/consumer/paths.ts`) accepting `{ socCode?, socs }` to keep or `{ socCode?, remove: socs }` to remove (accepting explicit `socCode` so removing a kept path on an older tree's report works after changing job group), validating `socs` against that tree's `paths.tree.r`, enforcing `MAX_KEPT_PATHS = 5` (`409 'kept-paths-limit'`), updating `reports/path_{socCode}.updatedAt` if present, and surfacing `keptPathKeys` / `keptCount` in `getConsumerPaths`.

5. **Define Your Path report in the report framework (`shared/utils/reports.ts`, `shared/utils/reportPdfLayout.ts`, `server/utils/reports/store.ts`, `server/utils/reports/pdf.ts`, `server/utils/reports/translate.ts`, `server/api/account/reports/[id]/pdf.get.ts`, `app/pages/account/reports/`, `app/components/Account/Reports/`, `app/helpers/shareImage.ts`, `app/pages/r/[id].vue`):**
   - Add `'define_your_path'` to `LIVE_REPORT_TOOLS` in `shared/utils/reports.ts` (`isPaid: false`, `maxRegenerations: 0`, deterministic report ID `path_${socCode}` via `pathsReportId(socCode)`).
   - **Created at unlock & backfill:** Create `consumer_accounts/{uid}/reports/path_{socCode}` atomically inside `unlockConsumerPaths` (and `saveConsumerChosenPath` when creating a `free_from_tree` doc) pointing `pathSocCode` at `path_unlocks/{socCode}` without copying `chosenPath`, `keptPaths`, or top 5. Pre-6d-2b unlocks (from 6d-2a) are backfilled once via `PATH_REPORTS_BACKFILLED_AT` (`pathReportsBackfilledAt` on `consumer_accounts/{uid}`) on `listConsumerReports` (mirroring `CV_SCORE_REPORT_BACKFILLED_AT`), and `getConsumerReport('path_<soc>')` creates the pointer on direct visit if `path_unlocks/{socCode}` exists. Deleting `reports/path_{socCode}` records `reportDeletedAt` on `path_unlocks/{socCode}` (preventing automatic backfill recreation) and **keeps `path_unlocks/{socCode}` unlocked**. Choosing a new path brings a deleted report back (clearing `reportDeletedAt`), as a new CV score brings back a deleted CV score report (`syncCvScoreReport` in `server/utils/reports/cvScoreReport.ts`); keeping or removing a kept path never recreates it. These helpers live in a new `server/utils/reports/pathsReport.ts`, beside `cvScoreReport.ts`.
   - **Live report view (`/account/reports/[id]`):** Follows `path_unlocks/{socCode}.chosenPath` and `keptPaths` dynamically alongside `paths.free` (top 5 short list), showing step skill gaps (`stepSkillGaps`) on the chosen path and each kept path, `"Paths you kept"` (each with **"Remove"**), and a link to `/account/paths` (or an old-tree note when `account.socCode !== detail.socCode`).
   - **PDF, Share image, Public link & US support:** Register `'define_your_path'` in `REPORT_PDF_RENDERERS` (`server/utils/reports/pdf.ts`) and `reportPdfLayout` (`shared/utils/reportPdfLayout.ts`) + `PdfModal.vue` (`Bold` and `Light` 2-page A4 PDF); support both UK and US accounts (`en-GB`/`en-US` in `server/utils/reports/translate.ts`, `pdf.get.ts`, and `app/helpers/reportView.ts` / `shareImage.ts` — removing 5c's UK-only limitation on `/account/reports*` and `/r/[id]` when `usAccountsEnabled` is `true`); and update `ShareModal.vue`, `app/helpers/shareImage.ts`, and `app/pages/r/[id].vue` for `define_your_path` with `sharing.showPay` (on by default, removable by the user) controlling whether the end job's **official national typical pay** appears on the share image and `/r/[id]` (never the work-area figure, personal salary or pay gain).
   - **US reports include the CV score report:** `server/utils/reports/translate.ts` imports only `i18n/locales/en-GB/account.json`, and `pdf.get.ts` and `app/helpers/reportView.ts` hardcode `en-GB` / `Europe/London`, so a US account's CV score PDF, dates and share image change too and are tested in US form.

6. **Privacy policy (`app/pages/privacy-policy.vue`, `i18n/locales/{en-GB,en-US}/privacy-policy.json`):**
   - Update `consumers.body.3`, `consumers.body.12`, and `consumers.body.9` (marked `[JOSH_WORDING: ...]`) to disclose `"and any paths you chose to keep"` (deleted with the account) and what Define Your Path's share image and public link show (including that typical end pay is shown by default unless turned off, and personal salary is never shown).

## Share Image & Public Link Pay Decision (Settled by Josh, 30 Dec 2026)

- **`showPay` toggle (on by default):** For `define_your_path` reports, `ShareModal.vue` offers `"Show typical end pay"` (stored in `sharing.showPay`, defaulting to `true`) alongside `"Show my name"` (`sharing.showName`, still `false` by default).
- **Applies to both the share image (`1200 × 630` PNG) and the public link (`/r/[id]`):** When ticked (the default), both show the chosen path's route, rating, and the end job's **official ONS/BLS national typical pay** (`"Typically £X"` / `"Typically $X"`): the UK-wide or US-wide figure, not the work-area figure the user sees on `/account/paths`, so a public page never hints where they work (Josh, 31 Dec 2026). When unticked by the user, both omit all pay figures and show only the route, rating, move count, date, and optional `displayName`.
- **Personal salary stays private:** Neither the share image nor `/r/[id]` ever exposes the user's own `salary`, their personal `+£X` / `+Y%` pay gain, their own `jobTitle`, CV skills, skill gaps, kept paths, or `pdfName`. Route steps use official job-group names.

## Scope

- `shared/utils/{skills,reports,reportPdfLayout}.ts` + `shared/utils/tests/{skills,reports,reportPdfLayout}.spec.ts`
- `scripts/import-esco-skills.ts` + `scripts/tests/import-esco-skills.spec.ts`
- `server/utils/skills.ts`, `server/utils/consumer/{account,paths}.ts`, `server/utils/reports/{store,pdf,translate,pathsReport}.ts` + `server/utils/tests/skills.spec.ts`, `server/utils/consumer/tests/{account,paths}.spec.ts`, `server/utils/reports/tests/{store,pdf,translate,pathsReport}.spec.ts`
- `server/api/account/paths/{keep-going.get.ts,kept.post.ts}` (new), `server/api/account/reports/[id]/pdf.get.ts` + `server/api/account/tests/paths.spec.ts`, `server/api/account/reports/tests/reports.spec.ts`
- `app/composables/{useCareerPaths,useConsumerReports}.ts`, `app/helpers/{pathsView,reportView,shareImage}.ts` + `app/composables/tests/{useCareerPaths,useConsumerReports}.spec.ts`, `app/helpers/tests/{pathsView,reportView,shareImage}.spec.ts`
- `app/components/Account/Paths/{PathList,ChosenPathPanel}.vue`, `app/components/Account/Reports/{PdfModal,ShareModal,DeleteModal,tests/ReportsComponents.spec.ts}`
- `app/pages/account/paths.vue`, `app/pages/account/reports/{index,[id]}.vue`, `app/pages/r/[id].vue`
- `i18n/locales/{en-GB,en-US}/{account,privacy-policy}.json`
- `e2e/support/{consumerCv,reportsMock}.ts`, `e2e/{paths-unlock,reports}.spec.ts` (and/or `e2e/paths-gaps-and-report.spec.ts`)
- Post-merge rollout tasks (`--production` dry run, Josh's go-ahead, `--production --execute`, `pnpm seed:pull`, follow-up archive PR).

## Non-goals

- Phase **6d-3**: `"How do I get here?"` AI dive, background execution (`waitUntil` / job doc) and progress toast, 2 free dive rewrites, and violet/plum theme scales in `main.css`. (Only noted in `design.md` where the dive will attach to a path in the report and keep that path automatically.)
- Done ticks (`BACKLOG.md`).
- Enabling US consumer accounts in production (`usAccountsEnabled` stays `false`, though everything works for both UK and US).

## Capabilities

### Modified Capabilities

- `skills-data-import`: Split `<country>-summary-esco-<version>-skills-<n>` essential-skill part docs at import, cached `getCountryEssentialSkills`, and pure `stepSkillGaps` / `isKeepGoingTopOfPath` helpers.
- `dashboard`: Unlocked `essentialSkills` slice + `cvMatchedSkillIds` + `keptPathKeys` on `GET /api/account/paths`, `GET /api/account/paths/keep-going`, `POST /api/account/paths/kept`, atomic report creation at unlock, skill gaps on `PathList` / `ChosenPathPanel`, chainable Keep going, and **"Keep it"** (max 5).
- `reports`: Add `'define_your_path'` to `LIVE_REPORT_TOOLS`, atomic unlock report creation + `PATH_REPORTS_BACKFILLED_AT` backfill, live pointer to `path_unlocks/{socCode}`, `"Paths you kept"` (removable, max 5), top-5 short list, UK + US PDF/translate/share support, Share image & public link for Define Your Path, and report deletion preserving `path_unlocks`.
- `privacy-disclosures`: Disclose `"and any paths you chose to keep"` (deleted with the account) and what Define Your Path's share image and public link display.

## Impact

- **New files (and why each could not extend an existing file):**
  - `server/api/account/paths/keep-going.get.ts` & `server/api/account/paths/kept.post.ts`: Nitro file-based routing maps one HTTP method + path per handler file (`paths.get.ts`, `unlock.post.ts`, `chosen.post.ts`, `pay.get.ts` already each hold one endpoint).
  - `server/utils/reports/pathsReport.ts`: the Define Your Path report's creation, backfill and recreation, mirroring `server/utils/reports/cvScoreReport.ts` (which holds the CV score report's equivalents) instead of growing `store.ts`.
  - `e2e/paths-gaps-and-report.spec.ts` (optional vs extending `e2e/paths-unlock.spec.ts` and `e2e/reports.spec.ts`): keeping 6d-2b's mocked end-to-end flows in a dedicated spec file avoids making `e2e/paths-unlock.spec.ts` (`329` lines) and `e2e/reports.spec.ts` (`403` lines) oversized while reusing `e2e/support/consumerCv.ts` and `e2e/support/reportsMock.ts`.
- **Untouched:** `firestore.rules` (`consumer_accounts/{uid}/{document=**}` and `uk_soc_skills` / `usa_soc_skills` already `allow read, write: if false;`), `server/utils/cv/versions.ts` (reuses `readLatestCvMatchedSkills` unchanged), `app/assets/css/main.css` (no violet/plum theme yet), `vitest.config.ts`.
- **Pre-existing fixture adjustment:** `e2e/support/reportsMock.ts` (`paidReport`), `app/components/Account/Reports/tests/ReportsComponents.spec.ts`, and `e2e/reports.spec.ts` currently use `define_your_path` as a disabled placeholder paid report; switch those paid-version fixtures to `'climb_job_title'` and test `'define_your_path'` as live and free.
