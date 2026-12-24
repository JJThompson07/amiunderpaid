<!-- cspell:ignore mockups testid testids unscored amiunderpaid tickbox noindex -->

# Proposal

## Why

Phases 6–8 (`Define Your Path`, `Climb the Ladder`, and `Make Your Case`) all need a shared way to store generated reports, export a finished A4 PDF, generate a share image and controllable public link, manage up to three paid versions with a favourite, and delete reports cleanly. Building and proving this shared report framework now—shipping with the free **CV score** as its first real report—lets every upcoming paid tool plug straight into tested building blocks instead of reinventing persistence, exports, sharing, and version comparison per tool (`docs/user-login-feature/user-login-feature.md`, "5c decisions (Josh, 23 Dec 2026)").

## What Changes

### Scope

- **Shared report store & versions model (`shared/utils/reports.ts`, `server/utils/reports/`):**
  - Store reports under `consumer_accounts/{uid}/reports/{reportId}` (server-only via `firestore.rules`) with tool metadata, sharing state (`enabled: false`, `publicId: null`, `showName: false` by default), optional `paidCredits` / `paidDepth` / `maxRegenerations` / `favouriteVersion`, and `versions/{version}` sub-collections for multi-version paid reports.
  - Store the free **CV score** as one `cv_score` report per account whose `cvVersionNumber` points at the latest full-scored `consumer_accounts/{uid}/cv_versions/{version}` document rather than copying the profile or score breakdown; auto-sync it whenever a career profile version is scored or recounted, and lazily backfill pre-5c scored accounts once.
  - Build and unit-test the paid-report versions model (`createPaidReport`, `addReportVersion`, `setFavouriteVersion`, up to 2 regenerations / 3 versions total) with fixtures, with no Phase 6–8 tool or paid-report generation endpoint reachable by users in 5c.
- **CV score ✓ highlights (`shared/utils/cvScore.ts`, `server/utils/cv/versions.ts`):**
  - Extend `CvScoreArea` in `calculateCvScore` with deterministic, i18n-keyed `highlights` (`✓` lines for what earned points, without bumping `CV_SCORE_RULES_VERSION` or fabricating user comparisons), silently backfill `highlights` on existing `rulesVersion: 1` latest scores from stored `ScoringState` with zero AI call or monthly cap consumption, and provide a safe display fallback if an older score lacks stored `ScoringState`.
- **Dashboard-style report view & reusable building blocks (`app/pages/account/reports/`, `app/components/Account/Reports/`):**
  - New `/account/reports` page ("Your reports", newest first, tool filter pills with unbuilt Phase 6–8 tools disabled) and `/account/reports/[id]` report detail page matching `docs/user-login-feature/private/mockups/reports.html`.
  - Reusable building blocks (`Gauge`, `SplitBar`, `AreaIcon`, `AtAGlanceCard`, `AreaCard`, `VersionsView`, `PdfModal`, `ShareModal`, `DeleteModal`) with mobile stacking (`min-w-0`): half-circle gauge + verdict + delta since last score; at-a-glance row (strongest area, most to gain, best three fixes); a **Bold / Light** style switch (defaulting to **Bold**: deep per-area colour gradients with white text like the dashboard header, vs **Light**: white cards with coloured icons) remembered on the consumer account; per-area cards with icon, colour tint/gradient, strength label (`Strong` / `Good` / `Room to grow`), segmented earned/missed bar, and `✓` / `−n` lines; and `"Include my past scores"` trend toggle.
  - Paid-report `VersionsView` component (side-by-side comparison of any two versions, `"Make favourite"` / `"Favourite"` badge, disabled `"Regenerate (none left)"`), tested with fixtures in unit and mocked e2e tests.
- **Server-built A4 PDF with live preview (`server/api/account/reports/[id]/pdf.get.ts`, `server/utils/reports/pdf.ts`, `app/components/Account/Reports/PdfModal.vue`):**
  - Clicking `"Download PDF"` opens a live preview modal of **both pages** (Page 1 / Page 2 tabs) with the same **Bold / Light** style selector (starting on the style currently viewed; **Light** noting it uses less ink when printed). The preview updates immediately as the user switches and draws exactly what the file contains (solid area colours in Bold, since the PDF uses solid fills).
  - Build finished 2-page A4 PDFs on demand in either **Bold** or **Light** style using `pdf-lib` (moved from `devDependencies` to `dependencies` in `package.json`) with a pluggable per-tool renderer registry and the on-screen card style: Page 1 is the summary (gauge with verdict and change, at-a-glance tiles, a row of small area tiles, best three fixes, optional past-scores trend when `includePast=1`, `"Prepared for {pdfName || displayName}"`); Page 2, `"Where you earned and lost points"`, has the five area cards with split bars and `✓` / `−n` lines. Bold uses each area's solid colour (Josh, 23 Dec 2026: solid rather than gradients in the PDF). Never stored on disk or Cloud Storage; a per-user rate limit (`reportPdf`) caps generation.
- **Optional `"Name on your PDFs"` & remembered `"Report style"` (`shared/utils/consumerAccount.ts`, `server/utils/consumer/account.ts`, `app/pages/account/settings.vue`):**
  - Add validated optional `pdfName` (`2–80` characters, `null` clears) and `reportStyle` (`'bold' | 'light'`, defaulting to `'bold'`) on `consumer_accounts/{uid}` and `PATCH /api/account`; `pdfName` is editable in `/account/settings`, never sent to Anthropic, and never shown on share images or public links.
- **Share image & controllable public link (`app/helpers/shareImage.ts`, `app/pages/r/[id].vue`, `server/api/reports/public/[id].get.ts`, `shared/utils/hostRouting.ts`):**
  - `"Share"` panel with `1200 × 630` PNG preview & on-demand generation (`"Show my name"` off by default, displaying `displayName` only when ticked—never `pdfName`—and using Web Share API where supported with download fallback).
  - The public link always shows the report's **latest** state (Josh, 23 Dec 2026): for the CV score, the current score, so an old post at 77 opens a page showing 82 after they improve. For a paid report it shows the version recorded on the link (`sharing.version`, starting on the favourite; any version can be shared).
  - Public link toggle creating a fresh 128-bit random id in `public_report_links/{publicId}` (server-only in `firestore.rules`); turning it off deletes the old link immediately; turning it on generates a new id; unknown, deleted, and switched-off ids return an identical opaque `404` (`"This report isn't shared any more"` + sign-up CTA).
  - `/r/[id]` and `GET /api/reports/public/[id]` enforce `noindex, nofollow`, `Cache-Control: no-store`, per-IP rate limiting, headline-only projection (total, area bars/icons/labels, date, optional `displayName`—never reasons, tips, CV details, job title, pay, or `pdfName`), UK-only routing (`shared/utils/hostRouting.ts` redirecting `.com/r/**` to `.co.uk`), and GA path redaction in `app/composables/useAnalyticsConsent.ts` so no analytics hit carries a public link id, salary, or score.
- **Dashboard, Progress History, Delete & Privacy (`app/pages/account/index.vue`, `app/pages/account/progress.vue`, `server/api/account/index.delete.ts`, `app/pages/privacy-policy.vue`):**
  - Add `"Your reports"` card on `/account` showing the newest report and linking to `/account/reports`; add `kind: 'report'` items to `buildProgressHistory` on `/account/progress`; link `/account/score` to the CV score report.
  - Delete report (`DELETE /api/account/reports/[id]`) warns that all versions and the public link are removed and paid credits are not returned, deleting the report, its versions sub-collection, and its `public_report_links` doc together; update `deleteConsumerAccount` to delete all `public_report_links` owned by the user alongside `reports`.
  - Update `/privacy-policy` (behind `consumerAccountsEnabled`, `[JOSH_WORDING: ...]`), `i18n/locales/{en-GB,en-US}/*.json` in lockstep, and `firestore.rules` + rules tests.

### Non-Goals

- Any Phase 6–8 tool (`Define Your Path`, `Climb the Ladder`, `Make Your Case`) or any user-reachable endpoint that creates or regenerates a paid report.
- Any new feature switch (everything stays behind `consumerAccountsEnabled`).
- Any comparison against other users' scores (Platform decision 1) or any production database writes.

## Capabilities

### New Capabilities

- `reports`: Shared consumer report store, CV score report projection, reusable dashboard report components (Bold & Light styles), paid-report versions & favourite model, live Page 1 PDF preview & on-demand A4 PDF export in both styles, 1200×630 share image, controllable signed-out public link (`/r/[id]`), and report deletion.

### Modified Capabilities

- `cv-score`: Add deterministic `highlights` (`✓` earned-point lines) to `CvScoreArea` with silent pre-5c backfill on latest scored versions, sync the `cv_score` report pointer when scoring/recounting, and link `/account/score` to the CV score report.
- `consumer-profile`: Add optional `pdfName` (`"Name on your PDFs"`) and `reportStyle` (`'bold' | 'light'`, default `'bold'`) on `consumer_accounts/{uid}` and `/account/settings`, remove `public_report_links` alongside `reports` on account deletion, and include `/account/reports` and `/account/reports/[id]` in the UK-only consumer shell.
- `dashboard`: Add the `"Your reports"` summary card on `/account` showing the newest report and linking to `/account/reports` and `/account/reports/[id]`.
- `dashboard-history`: Include `kind: 'report'` entries in `buildProgressHistory` and `HistoryCard.vue` on `/account/progress`.
- `site-host-routing`: Route `/r` and `/r/**` on `www.amiunderpaid.co.uk` and redirect `.com/r/**` (and `.bmr`) to `www.amiunderpaid.co.uk`.
- `privacy-disclosures`: Disclose stored reports, remembered report style, optional `"Name on your PDFs"`, and public report links under Section 7 when `consumerAccountsEnabled` is `true` (`[JOSH_WORDING: ...]`).

## Impact

- **Dependencies:** Move `pdf-lib` (`^1.17.1`) from `devDependencies` to `dependencies` in `package.json` (already installed in lockfile; no new third-party libraries added).
- **Database & Rules:** New sub-collection `consumer_accounts/{uid}/reports/{reportId}` (+ `/versions/{version}`) covered by existing `consumer_accounts` deny rule, plus new top-level `public_report_links/{publicId}` with explicit `allow read, write: if false;` in `firestore.rules` and tests in `tests/firestore.spec.ts`.
- **Routes & Hosting:** New pages `/account/reports`, `/account/reports/[id]`, `/r/[id]`; new API endpoints under `/api/account/reports/**` and `/api/reports/public/[id]`; edge redirect rule in `shared/utils/hostRouting.ts`; gate update in `server/middleware/consumer-account-gate.ts`.
- **Branch & PR:** Single PR from `feat/report-framework` (cut from `docs/5c-decisions`, carrying its four doc commits) into `main`, UK-only (`country: 'uk'`), behind `consumerAccountsEnabled`.
