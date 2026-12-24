<!-- cspell:ignore mockups testid testids unscored amiunderpaid tickbox noindex WinAnsi checkmarks nosniff gtag -->

# Tasks

> **Delivery:** one PR on `feat/report-framework` (cut from `docs/5c-decisions`, carrying its four 5c decisions doc commits) into `main`, UK-only (`country: 'uk'`), gated behind `consumerAccountsEnabled`, with zero production data writes. Execute Sections **1–7** in order.

## 1. Shared Pure Utilities, Types & Unit Tests (`CODE_STANDARDS.md` §8)

- [x] 1.1 Create `shared/utils/reports.ts` and `shared/utils/tests/reports.spec.ts`:
  - Define `REPORT_TOOL_IDS` (`'cv_score' | 'define_your_path' | 'climb_job_title' | 'climb_job_advert' | 'climb_interview_prep' | 'make_your_case'`), `REPORT_STYLES = ['bold', 'light'] as const`, `DEFAULT_REPORT_STYLE = 'bold'`, `isReportStyle(value)`, `ConsumerReport`, `ReportVersion`, `ReportSharing`, `ReportListItem`, `ReportDetailResponse`, `ReportHeadline`, `PublicReportView`, and `PUBLIC_REPORT_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/`.
  - Define `REPORT_AREA_STYLES` (icon name, light tint `[bg, fg]`, and bold 3-stop gradient `[from, via, to]` for the 5 CV score areas, reusable by future report areas) and pure helpers:
    - `areaStrength(score, maxScore)` returning `'strong'` (`>= 0.85`), `'good'` (`>= 0.7`), or `'grow'` (`< 0.7` or `maxScore <= 0`);
    - `splitBarSegments(area)` returning earned and per-reason missed segments (plus any unattributed remainder) summing exactly to `area.maxScore`;
    - `cvScoreVerdict(total)` and `cvScoreAtAGlance(score)` (strongest area, area with most to gain, best three fixes gain and projected score);
    - `toPublicReportView(input)` projecting **only** `{ toolId, scoredAt, who: { showName, displayName: showName ? displayName : null }, total, areas: [{ id, score, maxScore }] }` and stripping reasons, tips, CV details, job title, band, salary, and `pdfName`;
    - `defaultReportSharing()` (`{ enabled: false, publicId: null, showName: false, enabledAt: null, version: null }`);
    - `reportPdfLayout(report, context, style)`: the one pure layout model (pages, sections, order, solid colours, text) that both `renderReportPdf` and the `PdfModal` preview draw from, so the preview always matches the file. (Built in its own file, `shared/utils/reportPdfLayout.ts`, with `shared/utils/cvScoreMessages.ts` holding the reason and highlight wording it shares with the score page; tested in `shared/utils/tests/reportPdfLayout.spec.ts`.)
  - Unit-test all helpers in `shared/utils/tests/reports.spec.ts` (including split-bar maths, strength label boundaries, `showName` off by default, and `toPublicReportView` exclusion guarantees), confirming `>= 80%` coverage on all 4 metrics.
- [x] 1.2 Extend `shared/utils/cvScore.ts` and `shared/utils/tests/cvScore.spec.ts`:
  - Add `CvScoreHighlightCode` and `CvScoreHighlight` (`{ id: string; code: CvScoreHighlightCode; params: Record<string, string | number> }`) and optional `highlights?: CvScoreHighlight[]` on `CvScoreArea`.
  - Compute deterministic `highlights` inside `calculateCvScore` for all 5 areas (quantified/current role achievements, present completeness sections, matched & role-shown skills, newest-first/dated/gap-free timeline, clean readability) with zero hardcoded English and zero user comparisons (Platform decision 1), keeping `CV_SCORE_RULES_VERSION = 1`.
  - Update `shared/utils/tests/cvScore.spec.ts` covering `highlights` across all 5 areas and edge cases (`>= 80%` coverage on all 4 metrics).
- [x] 1.3 Extend `shared/utils/consumerAccount.ts` and `shared/utils/tests/consumerAccount.spec.ts`:
  - Add `pdfName: string | null` and `reportStyle: ReportStyle` (`'bold' | 'light'`, default `'bold'`) to `ConsumerAccountProfile` and `ConsumerProfilePatch`, plus `CONSUMER_PDF_NAME_MIN = 2`, `CONSUMER_PDF_NAME_MAX = 80`, and `normalizePdfName(value)`.
  - Unit-test `normalizePdfName` (valid, trimmed, collapsed-whitespace, too-short, too-long, punctuation-only, control-character inputs) and `isReportStyle` (`>= 80%` coverage on all 4 metrics).
- [x] 1.4 Extend `shared/utils/progressView.ts` and `shared/utils/tests/progressView.spec.ts`:
  - Add `{ kind: 'report'; id: string; date: string; reportId: string; toolId: ReportToolId; title: string; total: number | null; isPaid: boolean }` to `HistoryItem` and accept optional `reports: ReportListItem[] = []` in `buildProgressHistory`.
  - Unit-test newest-first ordering and tie-breaking alongside versions, salary entries, and saved CVs (`>= 80%` coverage on all 4 metrics).
- [x] 1.5 Update `shared/utils/hostRouting.ts` and `shared/utils/tests/hostRouting.spec.ts`:
  - Add `{ host: hosts.us, src: '^/r(/.*)?$', location: `${uk}/r$1` }` to `buildRules` so `/r` and `/r/**` serve on `www.amiunderpaid.co.uk` and redirect from `.com` (and `.bmr`) to `www.amiunderpaid.co.uk`, preserving query strings and ignoring `/recruiter` and `/robots.txt`.
  - Unit-test `/r/<id>` routing across `uk`, `us`, `bmr`, `api`, and non-matching `/r*` paths (`>= 80%` coverage on all 4 metrics).

## 2. Firestore Rules, Server Stores, PDF Export, API Routes & Unit Tests (`CODE_STANDARDS.md` §7–§9)

- [x] 2.1 Update `firestore.rules` and `tests/firestore.spec.ts`:
  - Add `match /public_report_links/{id} { allow read, write: if false; }` (`consumer_accounts/{uid}/reports/{id}` and its `versions` sub-collection are already covered by `match /consumer_accounts/{uid} { match /{document=**} { allow read, write: if false; } }`).
  - Add tests in `tests/firestore.spec.ts` verifying authenticated, owner, and unauthenticated clients are denied read/write access on `public_report_links/{id}` and `consumer_accounts/{uid}/reports/{id}`.
- [x] 2.2 Move `pdf-lib` (`^1.17.1`) from `devDependencies` to `dependencies` in `package.json` (run `pnpm install --lockfile-only` or verify lockfile clean).
- [x] 2.3 Update `server/utils/consumer/account.ts` and `server/utils/consumer/tests/account.spec.ts`:
  - Support `pdfName` (`null` clears; invalid string throws `400` `invalid-pdf-name`) and `reportStyle` (default `'bold'` in `EMPTY_PROFILE_FIELDS` and `toProfile`; `PROFILE_FIELDS` accepts `'bold' | 'light'`, throwing `400` `invalid-report-style` otherwise) in `resolveProfileUpdate`.
  - Add `publicReportRead: 60` and `reportPdf: 20` to `CONSUMER_IP_LIMITS`, and `reportPdf: { limit: 30, windowSeconds: 15 * 60 }` to `CONSUMER_USER_LIMITS`.
  - Update `deleteConsumerAccount` to query `public_report_links` where `uid == uid` (and collect any `publicId`s on `reports/*`) and delete them before `db.recursiveDelete(ref)`.
  - Unit-test `pdfName` save/clear/validation, `reportStyle` default (`'bold'`) / update (`'light'`/`'bold'`) / validation (`400`), and `deleteConsumerAccount` removing reports and `public_report_links` (`>= 80%` coverage on all 4 metrics).
- [x] 2.4 Verify `pdfName` never reaches Anthropic (`server/utils/cv/scoreReadWithAi.ts` and `readWithAi.ts`):
  - Confirm `scoringPayload` and `readCvWithAi` never read or transmit `pdfName`, and add an explicit assertion in `server/utils/cv/tests/scoreReadWithAi.spec.ts`.
- [x] 2.5 Create `server/utils/reports/store.ts` and `server/utils/reports/tests/store.spec.ts` (using `fakeDb` with snapshot-on-read cloning matching `server/utils/consumer/tests/credits.spec.ts`):
  - Implement:
    - `syncCvScoreReport(uid, cvVersionNumber, { db, now })` (creates/updates `reports/cv_score` pointer without copying CV/score data, clears `cvScoreReportDeletedAt`);
    - `listConsumerReports(uid, { db, now })` (runs one-time lazy backfill for pre-5c scored accounts gated by `cvScoreReportBackfilledAt` and `cvScoreReportDeletedAt`, resolves current `cv_score` + paid report summaries newest first);
    - `getConsumerReport(uid, reportId, { db, now })` (returns full detail for `cv_score` including `pastScores` or for paid report with `versions`);
    - `updateConsumerReportSharing(uid, reportId, patch, { db, now })` (`publicEnabled`, `showName`, `favouriteVersion`, `sharedVersion` (paid reports only: any existing version; set to the favourite when the link is turned on; `400` otherwise); enabling generates a new 128-bit `randomBytes(16).toString('base64url')` in `public_report_links/{publicId}` and deletes any prior link; disabling deletes `public_report_links/{oldPublicId}` and clears `publicId`);
    - `deleteConsumerReport(uid, reportId, { db, now })` (deletes `public_report_links/{publicId}`, recursively deletes `versions`, deletes `reports/{id}`, sets `cvScoreReportDeletedAt` when `id === 'cv_score'`, never deletes `cv_versions`);
    - `resolvePublicReport(publicId, { db })` (validates `PUBLIC_REPORT_ID_PATTERN`, reads `public_report_links/{publicId}` -> `reports/{reportId}` -> the latest full-scored `cv_versions` entry (the link always shows the current score) or `versions/{sharing.version ?? favouriteVersion}` -> `displayName` ONLY when `showName === true`, returns `toPublicReportView(...)` or `null`);
    - `createPaidReport`, `addReportVersion`, and `setFavouriteVersion` (capping at `1 + maxRegenerations = 3` versions, tested with fixtures).
  - Unit-test every branch and concurrency/idempotency case (`>= 80%` coverage on all 4 metrics).
- [x] 2.6 Create `server/utils/reports/pdf.ts` and `server/utils/reports/tests/pdf.spec.ts`:
  - Implement `renderReportPdf` with `REPORT_PDF_RENDERERS` registry supporting both `style: 'bold' | 'light'`, drawing from `reportPdfLayout` (task 1.1) and matching the approved preview in `reports.html` screen 5: 2-page A4 (`pdf-lib`, `StandardFonts.Helvetica` / `HelveticaBold`, solid fills only), Page 1 summary (header band, gauge with verdict and change, at-a-glance tiles, row of five small area tiles, best three fixes) and Page 2 `"Where you earned and lost points"` with the five area cards (icon, strength label, score, split bar, `✓` highlights and `−n` reasons; Bold solid area colours with white text, Light white bordered cards), vector half-circle gauge (`arcCubicPath`), segmented area split bars, vector Lucide area icons & checkmarks, `toPdfWinAnsiText` normaliser, `"Prepared for {pdfName || displayName}"`, best three fixes, and optional past-scores section (`includePast`).
  - Unit-test `%PDF-` magic header, 2-page output in both `'bold'` and `'light'` styles, `reportPdfLayout` listing the same sections as the preview, `pdfName` vs `displayName` fallback, `includePast` inclusion/omission, and non-WinAnsi character sanitisation (`>= 80%` coverage on all 4 metrics).
- [x] 2.7 Update `server/utils/cv/versions.ts` and `server/utils/cv/tests/versions.spec.ts`:
  - Silently recount `highlights` on latest `scoreStatus === 'scored'` `rulesVersion: 1` versions lacking `highlights` when `ScoringState` is present (zero AI call, zero cap, `rulesUpdated: false`).
  - Call `syncCvScoreReport` when `saveCvVersion`, `scoreCvVersion`, or `answerCvScore` commits a scored version.
  - Unit-test silent `highlights` backfill and `reports/cv_score` pointer sync (`>= 80%` coverage on all 4 metrics).
- [x] 2.8 Update `server/middleware/consumer-account-gate.ts` and `server/middleware/tests/consumerAccountGate.spec.ts`:
  - Gate `/r` and `/r/**` (via `routedPathname`) behind `consumerAccountsEnabled` (`404` when off) alongside `/account/**`; unit-test encoded and unencoded `/r/%...` paths (`>= 80%` coverage on all 4 metrics).
- [x] 2.9 Create report API endpoints and endpoint unit tests (`CODE_STANDARDS.md` §7, §9.3–§9.4):
  - `server/api/account/reports/index.get.ts` (`GET /api/account/reports`)
  - `server/api/account/reports/[id].get.ts` (`GET /api/account/reports/[id]`)
  - `server/api/account/reports/[id].patch.ts` (`PATCH /api/account/reports/[id]`)
  - `server/api/account/reports/[id].delete.ts` (`DELETE /api/account/reports/[id]`)
  - `server/api/account/reports/[id]/pdf.get.ts` (`GET /api/account/reports/[id]/pdf`, rate-limited by `reportPdf` per user and per IP (opaque `429`), parsing optional `?style=bold|light` defaulting to the account's `reportStyle` and returning `400` `invalid-report-style` on invalid values, setting `Content-Type: application/pdf`, `Content-Disposition: attachment`, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`)
  - `server/api/reports/public/[id].get.ts` (`GET /api/reports/public/[id]`: `requireConsumerAccountsEnabled()`, `limitConsumerByIp(event, 'publicReportRead')`, `Cache-Control: private, no-store`, `X-Robots-Tag: noindex, nofollow`, opaque `404` for invalid/unknown/switched-off/deleted IDs, strictly returning `PublicReportView`)
  - Add `server/api/account/reports/tests/reports.spec.ts` and `server/api/reports/tests/public.spec.ts` testing auth, switch-off `404`, rate limits, opaque errors, security checks (no open redirect, no enumeration, no leaked private fields), and `>= 80%` coverage on all 4 metrics.

## 3. Internationalisation, Privacy Disclosures & Analytics (`CODE_STANDARDS.md` §6, §9.8)

- [x] 3.1 Update `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json` in lockstep (mock-up copy from `reports.html` unmarked except `[JOSH_WORDING: ...]` where marked; any new wording marked `[JOSH_WORDING: ...]`):
  - Add `account.reports.*` (list page, disabled Phase 6–8 filters, Bold / Light switch & legends, dashboard report view, verdicts, at-a-glance cards, strength labels `Strong`/`Good`/`Room to grow`, `✓` highlight templates `account.cv-score.highlights.*`, live PDF preview modal & Bold/Light style descriptions, Share modal, public link page & `"This report isn't shared any more"`, sign-up prompt `[JOSH_WORDING: ...]`, paid versions comparison view, Delete modal).
  - Add `account.consumer.settings.pdf-name.*` (`"Name on your PDFs"` label, helper note, saved confirmation, validation error), `account.consumer.home.reports-card.*` (dashboard card), `account.progress.history.report` (Progress History item), and `account.cv-score.view-report` (`/account/score` link).
- [x] 3.2 Update `app/pages/privacy-policy.vue` and `i18n/locales/{en-GB,en-US}/privacy-policy.json`:
  - Add `privacy-policy.consumers.body.9` (rendered behind `v-if="consumerAccountsEnabled"`, marked `[JOSH_WORDING: ...]`) disclosing stored reports, the remembered Bold/Light report style preference, optional `"Name on your PDFs"` (PDF-only, never sent to AI), and public links (headline results only, anyone with the link can open until turned off or deleted).
- [x] 3.3 Run `pnpm lint:i18n` and verify zero mismatched keys across `en-GB` and `en-US`, and confirm no `[JOSH_WORDING]` renders when `consumerAccountsEnabled` is `false`.
- [x] 3.4 Update `app/composables/useAnalyticsConsent.ts` and `app/composables/tests/useAnalyticsConsent.spec.ts`:
  - Add `analyticsPath(path)` redacting `/r/*` -> `/r/[id]` and `/account/reports/*` -> `/account/reports/[id]` before calling `gtag('set', { page_location })` and `gtag('event', 'page_nav', ...)`.
  - Unit-test that `/r/k7Qx2mVb9TzL4pWn` and `/account/reports/cv_score` never transmit link IDs, salaries, or scores, and nothing fires before `analytics_consent === 'granted'` (`>= 80%` coverage on all 4 metrics).

## 4. Client Helpers, Composables & Reusable Report Components (`CODE_STANDARDS.md` §3–§5, §8)

- [x] 4.1 Create `app/helpers/shareImage.ts` and `app/helpers/tests/shareImage.spec.ts`:
  - Implement `buildShareImageModel(report, showName, displayName)` (1200×630 model; `"A CV scored"` when `!showName`, `"{displayName}'s CV scored"` when `showName`; never `pdfName`), `renderShareImageBlob(model)` using Canvas 2D primitives (`1200 × 630` PNG), and `shareOrDownloadImage(blob, filename, title)` (uses `navigator.share({ files })` when `navigator.canShare?.({ files })` is true, ignores `AbortError`, falls back to `<a download>`).
  - Unit-test `buildShareImageModel` and `shareOrDownloadImage` branches (`>= 80%` coverage on all 4 metrics).
- [x] 4.2 Create `app/helpers/reportView.ts` and `app/helpers/tests/reportView.spec.ts`:
  - Implement `highlightMessages(area, t)` (translating stored `CvScoreHighlight`s, plus conservative fallback `"Full marks in {area}"` / `"{score} of {maxScore} points earned"` when `area.highlights` is absent on an older score), `triggerBlobDownload`, and report formatting helpers (`>= 80%` coverage on all 4 metrics).
- [x] 4.3 Create `app/composables/useConsumerReports.ts` and `app/composables/tests/useConsumerReports.spec.ts`, and wire `clearReports()` into `app/composables/useConsumerAccount.ts` (`signOut` & `deleteAccount`):
  - Provide `useState`-backed `reports`, `loaded`, `loading`, `loadReports`, `loadReport`, `updateSharing`, `setFavouriteVersion`, `deleteReport`, `downloadPdf`, `clearReports`, `errorMessage`, keyed per `uid`.
  - Unit-test all actions, uid isolation, and error handling (`>= 80%` coverage on all 4 metrics).
- [x] 4.4 Create reusable report building-block components under `app/components/Account/Reports/` (all grid items with `min-w-0`):
  - `Gauge.vue` (half-circle SVG gauge with light & `onDark` variants)
  - `SplitBar.vue` (segmented earned/missed bar)
  - `AreaIcon.vue` (per-area icon + colour tint pill)
  - `AtAGlanceCard.vue` (strongest, most to gain, best three fixes row)
  - `AreaCard.vue` (Bold gradient white-text mode and Light white-card mode, icon, strength badge, split bar, `✓` lines above `−n` lines)
  - `PublicAreas.vue` (compact area list with icons, strength labels, and bars for `/r/[id]`)
  - `PdfModal.vue` (live scaled preview of both pages with `Page 1` / `Page 2` tabs, drawn from `reportPdfLayout` so it matches the file, reflecting Bold/Light, `includePast`, and `pdfName || displayName`; Style radio selector starting on active report style with Light ink-saving note; link to settings; Download PDF button)
  - `ShareModal.vue` (`1200 × 630` preview, `"Show my name"` off by default, a version picker for paid reports (starting on the favourite), `"Share image"` / `"Download image"`, public link switch, Copy button, off-state explanation)
  - `DeleteModal.vue` (all versions & public link warning + paid-report non-refundable credits notice)
  - `VersionsView.vue` (side-by-side compare selects & cards, `"Make favourite"` / `"Favourite"`, disabled `"Regenerate (none left)"`, Download PDF / Share)
  - Add unit tests in `app/components/Account/Reports/tests/ReportsComponents.spec.ts` using `@vue/test-utils` (`CODE_STANDARDS.md` §8) covering `PdfModal.vue`, `ShareModal.vue`, `VersionsView.vue`, and `AreaCard.vue`.

## 5. Pages, Dashboard/Progress Integration & Packaging Pre-Flight (`CODE_STANDARDS.md` §2, §5, §10)

- [x] 5.1 Create `app/pages/account/reports/index.vue` (`/account/reports`, `country: 'uk'`, `middleware: ['consumer-enabled', 'consumer']`, `noindex`, inside `AccountPageShell`) with tool filter pills (unbuilt Phase 6–8 tools disabled), newest-first list, `"Shared"`/`"Private"` tags, and mobile stacking.
- [x] 5.2 Create `app/pages/account/reports/[id].vue` (`/account/reports/[id]`, `country: 'uk'`, `middleware: ['consumer-enabled', 'consumer']`, `noindex`, inside `AccountPageShell`) rendering the CV score dashboard (Bold / Light switch synced with `profile.reportStyle` via `PATCH /api/account`, gauge, verdict, delta, At a glance, `"Include my past scores"` trend chart, 5 `AreaCard`s, `"Download PDF"` opening `PdfModal`, `"Share"`, `"Fix these on your CV score page"`, `"Delete this report"`) and rendering `VersionsView` for multi-version paid reports.
- [x] 5.3 Create `app/pages/r/[id].vue` (`/r/[id]`, `country: 'uk'`, `middleware: ['consumer-enabled']`, `useSeoMeta` `noindex, nofollow` with score-free title, SSR `Cache-Control: no-store` & `X-Robots-Tag: noindex, nofollow`, client-side fetch to `GET /api/reports/public/[id]`):
  - Show headline gauge, date, optional `displayName` (`showName: true` only), `PublicAreas`, and `[JOSH_WORDING: ...]` sign-up prompt; show `"This report isn't shared any more"` + sign-up prompt on `404`.
- [x] 5.4 Integrate reports across Settings, Dashboard, Progress, and CV score:
  - `app/pages/account/settings.vue`: add optional `"Name on your PDFs"` form in `#account` saving via `PATCH /api/account` (`null` when cleared).
  - `app/components/Account/Dashboard/ReportsCard.vue` + `app/pages/account/index.vue`: add `"Your reports"` card after `"Your progress"` loading `GET /api/account/reports` independently, showing newest report link + `"All reports"` link.
  - `app/pages/account/progress.vue` + `app/components/Account/Progress/HistoryCard.vue`: load reports independently and pass into `buildProgressHistory` so reports appear in History and link to `/account/reports/[id]`.
  - `app/pages/account/score.vue`: add `"View as report"` link to `/account/reports/cv_score` when scored.
- [x] 5.5 **Pre-flight packaging check (`CODE_STANDARDS.md` §10):** Run `NITRO_PRESET=vercel pnpm build` and verify `.vercel/output/functions/__fallback.func/node_modules/pdf-lib` is present in the traced output and that `/r/[id]` builds without bundling secrets or server-only modules into client chunks.
  - Done 2026-12-23: `NITRO_PRESET=vercel pnpm build` exited 0; `__fallback.func/node_modules/` holds `pdf-lib` (with `tslib`) and `@pdf-lib/standard-fonts`; no client chunk references server modules or secrets; `.vercel/output/config.json` carries the `/r/(.*)` `private, no-store` and `noindex, nofollow` headers.

## 6. Playwright E2E Tests (Mocked Endpoints Only, `CODE_STANDARDS.md` §10)

- [x] 6.1 Extend `e2e/support/consumerCv.ts`:
  - Add mocked report store (`reports`, `publicLinks`, paid-report fixture support), `GET/PATCH/DELETE /api/account/reports*`, `GET /api/account/reports/[id]/pdf` (accepting `?style=bold|light` and returning real 2-page `%PDF-` bytes reflecting `style`, `pdfName || displayName`, and `includePast`), `GET /api/reports/public/[id]` (enforcing `404` when off/deleted/unknown and strict headline-only JSON), `pdfName` and `reportStyle` support in `PATCH /api/account`, and `DELETE /api/account` deleting public links.
- [x] 6.2 Create `e2e/reports.spec.ts` (Chromium & Firefox, desktop `1280×900` & mobile `390×844` checking zero horizontal overflow, mocked endpoints only, cookie banner Declined, GA/GTM aborted) covering:
  - Screen 1 (`/account/reports`: newest first, filter chips, disabled Phase 6–8 chips, Shared/Private badges);
  - Screen 2 (`/account/reports/cv_score`: default Bold gradient area cards & Solid/Faded legend, switching to Light white cards & Points earned/missed legend and persisting across reload, gauge, verdict, delta, At a glance, `"Include my past scores"` toggle, 5 area cards with split bars, `✓` & `−n` lines);
  - Screen 5 (`"Download PDF"` opening the live two-page preview (Page 1 / Page 2 tabs) starting on the viewed style, switching Bold ↔ Light live inside preview, page 2 showing the five area cards, `"Name on your PDFs"` in `/account/settings` reflected on preview & downloaded PDF, and `waitForEvent('download')` returning a real `%PDF-` file in both styles);
  - Screen 3 (Share modal: `"Show my name"` off by default, toggling `displayName` without leaking `pdfName`, image download, turning public link on -> Copy -> off -> back on producing a new id);
  - Screen 4 (Signed-out `/r/[id]` showing headline gauge, area bars, optional name, sign-up prompt, zero CV text/reasons/tips/job title/pay/`pdfName`, and `"This report isn't shared any more"` once turned off or unknown);
  - Screen 6 (Fixture paid report in mocked store: comparing two versions side by side, `"Make favourite"`, disabled `"Regenerate (none left)"`, sharing a non-favourite version and the public page showing it);
  - The CV score public link showing the newer score after the profile is scored again (the link always shows the latest);
  - The PDF rate limit returning an opaque `429` with a message, not a broken download;
  - Screen 7 (Delete modal warning & deletion removing the report and killing `/r/[id]`);
  - Dashboard `"Your reports"` card, `/account/progress` History entry, `/account/score` report link, and `consumerAccountsEnabled: false` returning `404` on `/account/reports*` and `/r/*`.
  - Done 2026-12-23 in `e2e/reports.spec.ts` (12 tests, Chromium and Firefox) over `e2e/support/reportsMock.ts`. The `consumerAccountsEnabled: false` 404s are covered by unit tests instead (`server/middleware/tests/consumer-account-gate.spec.ts` for `/account/reports*` and `/r/*`, `server/api/reports/tests/public.spec.ts` for the public endpoint): e2e runs one build with the switch on (`nuxt.config.ts`), so it can't reach the off state.
- [x] 6.3 Update `e2e/dashboard.spec.ts`, `e2e/dashboard-history.spec.ts`, and `e2e/consumer-profile.spec.ts` if any strict section-order/count assertions need to include `"Your reports"` or `"Name on your PDFs"`.
- [x] 6.4 Run `pnpm test:e2e` and confirm all Chromium, Firefox, consent, and SSR specs pass.

## 7. Final Verification Gate (`AGENTS.md` §3 Phase 3–4, §5)

- [x] 7.1 Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage` with `>= 80%` per-file coverage across all 4 metrics, `pnpm test:e2e`, and `pnpm test:rules`) and confirm exit code `0`.
- [x] 7.2 Confirm `agy-pr-review` is installed (`command -v agy-pr-review`), run `agy-pr-review -p -b main`, verify every finding against the code, fix real critical/improvement findings as separate commits per `AGENTS.md` §4, and re-run `pnpm test:verify` + re-review until `[APPROVE AND MERGE]` with zero critical issues or improvements open.
- [x] 7.3 Archive `report-framework` (`pnpm dlx @fission-ai/openspec archive report-framework --yes`), run `pnpm test:verify` again, commit per `AGENTS.md` §4, push `feat/report-framework`, and open one PR into `main` (carrying the four `docs/5c-decisions` commits) with the `AGENTS.md` §5 Verification section.
