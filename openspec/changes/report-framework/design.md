<!-- cspell:ignore mockups testid testids unscored amiunderpaid tickbox noindex WinAnsi checkmarks nosniff offscreen resvg gtag dialog -->

# Technical Design

## Context

See `proposal.md` for motivation and scope. Verified current state on `docs/5c-decisions` (post-`spend-credits` #229):

- **Consumer accounts & deletion (`shared/utils/consumerAccount.ts`, `server/utils/consumer/account.ts`):** `consumer_accounts/{uid}` is server-only (`firestore.rules` denies all client reads/writes on `consumer_accounts/{uid}` and `{document=**}`). `deleteConsumerAccount` checks `api_accounts/{uid}`, `users/{uid}`, and Auth custom claims before writing `consumer_email_claims` and calling `db.recursiveDelete(ref)`.
- **CV score & versions (`shared/utils/cvScore.ts`, `server/utils/cv/versions.ts`, `server/utils/cv/scoreVersion.ts`):** `consumer_accounts/{uid}/cv_versions/{version}` keeps the last `10` career profile versions. Only the latest scored version keeps the full `CvScoreResult`, `scoringRead`, `scoringBasis`, and `scoringHash`; `commitScore` trims every older scored version to `CvScoreSummary` (`{ total, rulesVersion, scoredAt }`). `listCvVersions` calls `rescoreForRules` (free, zero AI call) when `full.rulesVersion < CV_SCORE_RULES_VERSION`.
- **Dashboard & Progress (`app/pages/account/index.vue`, `app/pages/account/progress.vue`, `shared/utils/progressView.ts`):** `/account` loads profile, CVs, career profile versions, salary history, pay summary, and credits independently. `buildProgressHistory` merges `version`, `salary`, and `cv` items newest first.
- **PDF & images (`package.json`, `scripts/model-harness/documents.ts`):** `pdf-lib` (`^1.17.1`) is currently listed in `devDependencies` (used only by `scripts/model-harness/documents.ts`). No image generation package is installed.
- **Host routing, analytics & gating (`shared/utils/hostRouting.ts`, `server/middleware/consumer-account-gate.ts`, `app/composables/useAnalyticsConsent.ts`):** `hostRouting.ts` redirects `.com/account/**` and `.com/explorer` to `www.amiunderpaid.co.uk`. `useAnalyticsConsent.ts` sends `page_location: origin + path` and `page_nav: { page: to.path, page_title: document.title }` once consent is granted.

## Goals / Non-Goals

**Goals:**

- Deliver a reusable report persistence, rendering, PDF export, image/link sharing, version comparison, and deletion framework in `shared/utils/reports.ts`, `server/utils/reports/`, `app/components/Account/Reports/`, and `/account/reports*` + `/r/[id]`.
- Ship the free **CV score** as the first live report (`reports/cv_score`), backed by `cv_versions` without duplicating CV or score payloads.
- Keep Phase 6–8 paid-report generation completely unreachable to users while proving the multi-version, favourite, and comparison layers with unit and mocked-e2e fixtures.
- Preserve strict privacy boundaries: `pdfName` never reaches Anthropic, share images, or public links; public links expose headline results only; analytics never log public link IDs, salaries, or scores.

**Non-Goals:**

- Phase 6–8 tools, paid report generation, or live regeneration endpoints.
- Any separate feature switch (everything stays behind `consumerAccountsEnabled`).
- Any comparison with other users' scores (Platform decision 1) or production Firestore writes.

## Decisions

### 1. Report Store, Versions Model & CV Score Pointer (`shared/utils/reports.ts`, `server/utils/reports/store.ts`)

- **Collections:**
  - `consumer_accounts/{uid}/reports/{reportId}` (inherits server-only `allow read, write: if false;` from `firestore.rules`).
  - `consumer_accounts/{uid}/reports/{reportId}/versions/{version}` (sub-collection for multi-version paid reports; `version` `'1' | '2' | '3'`).
  - `public_report_links/{publicId}` (top-level server-only collection with explicit `allow read, write: if false;` in `firestore.rules` for O(1) signed-out lookup without collection-group queries).
- **Document shapes (`ConsumerReport` / `ReportVersion`):**
  - `ConsumerReport` (`reports/{reportId}`):
    - `id: string` (`'cv_score'` for the account's CV score report; generated doc id for paid reports)
    - `toolId: ReportToolId` (`'cv_score' | 'define_your_path' | 'climb_job_title' | 'climb_job_advert' | 'climb_interview_prep' | 'make_your_case'`)
    - `title: string` (summary title, e.g. matched role or target transition; for `cv_score`, kept up-to-date or resolved from the pointed `cv_version`)
    - `subtitle: string | null`
    - `isPaid: boolean` (`false` for `cv_score`, `true` for Phase 6–8 tools)
    - `paidCredits: number` (`0` for `cv_score`)
    - `paidDepth: AiDepth | null` (`null` for `cv_score`)
    - `maxRegenerations: number` (`0` for `cv_score`, `2` for paid tools -> 3 versions max)
    - `versionCount: number` (`1` for `cv_score`, `1..3` for paid tools)
    - `favouriteVersion: number` (`1` default)
    - `cvVersionNumber: number | null` (for `cv_score` only: pointer to `cv_versions/{version}`)
    - `sharing: { enabled: boolean; publicId: string | null; showName: boolean; enabledAt: string | null; version: number | null }` (defaults: `enabled: false`, `publicId: null`, `showName: false`, `version: null`). `version` is the paid-report version the link shows: set to the favourite when the link is turned on, changeable in the Share panel to any existing version (Josh: any version can still be shared); always `null` for `cv_score`.
    - `createdAt: string`, `updatedAt: string`
  - `ReportVersion` (`reports/{reportId}/versions/{version}`, used by paid reports):
    - `version: number` (`1..3`), `depth: AiDepth | null`, `creditsSpent: number`, `tone: 'softer' | 'recommended' | 'bolder' | null`, `headline: ReportHeadline` (`{ total, verdictKey, areas: [{ id, score, maxScore }] }`), `payload: Record<string, unknown>`, `createdAt: string`.
- **Decision — One `cv_score` report per account pointing to the latest scored `cv_version` (rather than one report per scored version):**
  - _Why:_ `server/utils/cv/versions.ts` trims every superseded `cv_version` to `{ total, rulesVersion, scoredAt }` (`CvScoreSummary`), deleting `areas`, `reasons`, `topFixes`, and `scoringRead`. An older `cv_version` therefore lacks the breakdown required to render area cards, split bars, `✓` / `−n` lines, best three fixes, PDFs, or public area bars. Keeping one deterministic `reports/cv_score` document that points to `cvVersionNumber` (the latest full-scored `cv_version`) and updates whenever a new version is scored or recounted directly satisfies `"shows the current profile's score by default"` while `"Include my past scores"` toggles the historical score series from `cv_versions`.
  - _Alternative considered:_ Creating a separate report document per scored `cv_version` and copying the full `CvScoreResult` into each report. Rejected because it contradicts `"points at the career profile version it scores rather than copying it"`, duplicates career profile breakdowns that Phase 3 intentionally trims after supersession, and clutters "Your reports" with duplicate entries for minor profile tweaks.
  - _Pre-5c backfill & deletion behaviour:_ Whenever `saveCvVersion`, `scoreCvVersion`, or `answerCvScore` produces a scored version, it creates/updates `reports/cv_score` (`cvVersionNumber`, `updatedAt`) and clears `cvScoreReportDeletedAt` on `consumer_accounts/{uid}`. On `GET /api/account/reports`, if `reports/cv_score` is absent and neither `cvScoreReportBackfilledAt` nor `cvScoreReportDeletedAt` is set on `consumer_accounts/{uid}`, the server lazily creates `reports/cv_score` pointing to the latest full-scored `cv_version` and sets `cvScoreReportBackfilledAt` inside a transaction (matching 4b's lazy salary backfill). Deleting `reports/cv_score` sets `cvScoreReportDeletedAt` so it does not reappear on list reads until the user scores a new version or opens `/account/score` and clicks `"Open report"`. Deleting a report never deletes `cv_versions`.
- **Paid report versions helper (`createPaidReport`, `addReportVersion`, `setFavouriteVersion`):**
  - Implemented and tested in `server/utils/reports/store.ts` with `fakeDb` (using the snapshot-on-read pattern from `credits.spec.ts`), capping versions at `1 + maxRegenerations` (`3`), enforcing `favouriteVersion` in `1..versionCount`, and integrating `regenerationCostFor` metadata (`regenerationsLeft`). No HTTP creation/regeneration endpoint is mounted in 5c so paid reports remain unreachable to users until Phase 6–8.

### 2. CV Score `✓` Highlights Without Bumping `rulesVersion` (`shared/utils/cvScore.ts`, `server/utils/cv/versions.ts`)

- **Decision — Extend `calculateCvScore` to emit `highlights: CvScoreHighlight[]` on each `CvScoreArea`, keep `CV_SCORE_RULES_VERSION = 1`, silently backfill on latest `ScoringState`, and provide a conservative display fallback:**
  - _Shape:_ `CvScoreHighlight = { id: string; code: CvScoreHighlightCode; params: Record<string, string | number> }` on optional `CvScoreArea.highlights?: CvScoreHighlight[]`. All copy lives in `i18n/locales/{en-GB,en-US}/account.json`, never in `cvScore.ts`.
  - _Examples computed deterministically by area:_
    - `achievements`: roles with quantified results (`quantifiedCount` of `totalRoles`), current/latest role leading with a result, or unquantified outcomes recognised.
    - `completeness`: expected sections present (`summary`, `roles`, `skills`, and `education`/`projects` when applicable or marked not relevant).
    - `skills`: matched skills count (`matchedCount` of `targetCount` in `soc_list` mode, or related skills count in `general` mode), and top skills shown in roles (`shownSkills`).
    - `timeline`: newest-first role order, all roles dated, no unexplained gaps over 6 months (or gaps explained by career breaks).
    - `readability`: no spelling/grammar flags (or remaining flags after accepted words), clear sentence/summary length, plain wording without filler, consistent person/tense.
  - _Why NOT bump `CV_SCORE_RULES_VERSION`:_ Bumping `CV_SCORE_RULES_VERSION` to `2` triggers `"We've updated how we score"` banners on `/account/score` and `"Scores before and after a rules change aren't strictly comparable"` dashed markers on `/account/progress` even though zero points, weights, or thresholds changed. Instead, when `listCvVersions` or report loading sees a latest `scoreStatus === 'scored'` version whose `areas` lack `highlights` and whose `ScoringState` (`scoringRead` + `scoringBasis`) is present, `versions.ts` runs `recountScore(state, now)` silently (zero AI call, zero cap use, `rulesUpdated: false`) to populate `highlights`.
  - _Fallback when an older/fixture score has `highlights === undefined` and no `ScoringState`:_ Display helper (`app/helpers/reportView.ts`) emits conservative area-level `✓` lines derived strictly from `area.score` / `area.maxScore` (`"Full marks in {area}"` when `score === maxScore`, or `"{score} of {maxScore} points earned"` when `score > 0`, and nothing when `score === 0`). Never fabricates specific counts (like `"2 of 4 roles"`) without stored evidence and never compares against other users' scores (Platform decision 1).

### 3. Live PDF Preview Modal & On-Demand Server PDF Generation (`app/components/Account/Reports/PdfModal.vue`, `server/utils/reports/pdf.ts`, `server/api/account/reports/[id]/pdf.get.ts`)

- **Live preview modal (`AccountReportsPdfModal.vue`):**
  - Clicking `"Download PDF"` opens a modal (`role="dialog"`, `aria-modal="true"`) showing a scaled preview of **both pages** (`Page 1` / `Page 2` tabs) alongside a `Style` radio group (`Bold`: `"Coloured cards, like the report on screen, in solid colours. Best for reading on a screen."`, `Light`: `"White pages with coloured details. Uses less ink if you print it."`).
  - **The preview matches the file.** It is drawn from the same layout model as `renderReportPdf` (same sections, same order, same solid area colours in Bold, same text), never from the on-screen gradient cards, so what they see is what downloads. A unit test checks the preview model and the PDF renderer take the same input and list the same sections.
  - The style choice initialises to the report style currently viewed on screen (persisted `reportStyle`) and updates the preview live on change without modifying the user's saved account `reportStyle` preference unless they toggle the report switch itself.
  - Responsive sizing keeps Page 1 scaled cleanly inside the modal (`max-w-[298px]` / `aspect-[595/842]`) with zero horizontal overflow on `390px` phones.
- **Decision — Build 2-page A4 PDFs on demand in both `Bold` and `Light` styles with `pdf-lib` (`StandardFonts.Helvetica` / `HelveticaBold`) + vector SVG paths, never stored:**
  - Move `pdf-lib` (`^1.17.1`) from `devDependencies` to `dependencies` in `package.json`.
  - _Why `pdf-lib` + `StandardFonts` + vector paths:_ Zero new runtime dependencies, zero `.ttf` font files or `.wasm` binaries that could fail Vercel NFT file tracing (`CODE_STANDARDS.md` §10). A pre-flight verification task runs `NITRO_PRESET=vercel pnpm build` and confirms `pdf-lib` exists under `.vercel/output/functions/__fallback.func/node_modules/`.
  - _Endpoint & validation:_ `GET /api/account/reports/[id]/pdf` accepts `?style=bold|light` (defaulting to the account's `reportStyle`, i.e., `'bold'`, and rejecting any invalid explicit `style` with HTTP `400` `invalid-report-style`), plus `?includePast=1` and optional `?version=N`.
  - _Graphics & typography details:_
    - Page size: standard A4 (`[595.28, 841.89]`), 2 pages (`Page 1 of 2` summary + `Page 2 of 2` area breakdowns & reasons).
    - Gauge, segmented area bars, area icons (Lucide SVG path data), and checkmarks are drawn via `page.drawSvgPath` / `drawRectangle` / cubic Bezier arc commands (`arcCubicPath`), avoiding `WinAnsi` encoding failures on glyphs like `✓` or `−`.
    - User-provided strings (`pdfName`, `displayName`, job title, skill names, reason text) pass through `toPdfWinAnsiText(value)` (normalising typographic punctuation such as en/em dashes, curly quotes, ellipsis, and stripping characters outside Latin-1/WinAnsi) before `drawText` so unusual characters never crash PDF generation.
  - _Pluggable layout registry (Bold & Light):_ `renderReportPdf(report, context, options)` dispatches via `REPORT_PDF_RENDERERS: Record<ReportToolId, ReportPdfRenderer>` using shared layout primitives (`drawBrandHeader`, `drawFooter`, `drawHalfGauge`, `drawSplitBar`, `drawAreaIcon`). In 5c, `'cv_score'` renders both styles:
    - The layout follows the approved preview in `reports.html` (screen 5, both pages, both styles). Solid fills only: Bold uses each area's `grad[1]` as a solid colour (Josh, 23 Dec 2026, happy with solid over gradients in the PDF).
    - **Page 1 (summary):** header band (`Bold`: solid primary band with white text; `Light`: white with a primary `2pt` rule), `"CV score report · Page 1 of 2"`, `"Prepared for {pdfName || displayName} · {date}"`, `"CV scored {total} out of 100"`, `"{job} · {band}"`; the vector half-circle gauge with the verdict and the change since the last score, beside the three at-a-glance tiles (strongest, most to gain, best three fixes); `"Your areas at a glance"`, a row of five small area tiles (icon, name, `score/max`; Bold solid area colour with white text, Light white with tinted icon); `"Your three best fixes"`; optional past-scores summary when `includePast=1`; footer `"What earned and lost each point is on page 2"`.
    - **Page 2 (the area cards):** `"Where you earned and lost points"` and the five area cards in a two-column grid, as on screen: icon, name, strength label, `score/max`, split bar (earned plus one block per missed reason), `✓` highlights and `−n` reasons (`Bold`: solid area colour with white text; `Light`: white bordered cards with tinted icons and teal / amber bars); footer key (`Bold`: `"Solid: points earned · Faded: points missed, one block per reason"`; `Light`: `"Teal: points earned · Amber: points missed, one block per reason"`).
  - _Rate limit:_ `limitConsumerByUser(event, uid, 'reportPdf')` (new `CONSUMER_USER_LIMITS.reportPdf: { limit: 30, windowSeconds: 15 * 60 }`) plus `limitConsumerByIp(event, 'reportPdf')` (`20`/min), since each PDF costs server time; over the limit returns the usual opaque `429`.
  - _Headers:_ `Content-Type: application/pdf`, `Content-Disposition: attachment; filename="cv-score-report.pdf"`, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`.
  - _Alternative considered:_ Headless Chromium / Puppeteer HTML-to-PDF or `pdfkit`. Rejected because Chromium exceeds Vercel serverless size/cold-start budgets and `pdfkit` loads `.afm` font files dynamically from disk (`__dirname`) and adds a new dependency when `pdf-lib` is already in `package.json`.

### 4. On-Demand Share Image (`app/helpers/shareImage.ts`)

- **Decision — Generate the `1200 × 630` PNG client-side using Canvas 2D primitives when requested, sharing via Web Share API with download fallback:**
  - _How & size:_ `renderShareImageBlob(model)` creates an offscreen `1200 × 630` `<canvas>`, draws the `reports.html` Screen 3 card using pure Canvas 2D primitives (`createLinearGradient` `#14868d -> #16464b`, brand eyebrow `"AM I UNDERPAID?"`, headline `"{displayName}'s CV scored"` if `showName` else `"A CV scored"` — **never `pdfName`** — large `"{total} / 100"`, footer `"Get your free CV score at amiunderpaid.co.uk"`), and exports `image/png` via `canvas.toBlob`. Pure Canvas 2D avoids SVG-in-`<img>` cross-browser canvas tainting on Safari.
  - _Share vs download:_ `"Share image"` creates `new File([blob], 'cv-score.png', { type: 'image/png' })`, checks `navigator.canShare?.({ files: [file] })` and calls `navigator.share({ files: [file], title })` (ignoring user `AbortError`, falling back to download if unsupported or failing); `"Download image"` triggers a transient `URL.createObjectURL(blob)` `<a download>` and revokes it immediately.
  - _Why client-side Canvas 2D over server-side PNG rendering:_ Complies with `openspec/config.yaml` (`"Do not propose new runtime dependencies without explicit justification"`), introduces zero native `.node` binaries (`@resvg/resvg-js`, `sharp`, `canvas`) or `.wasm`/font files into Vercel serverless, stores zero files on any server, and works identically in mocked Playwright Chromium and Firefox runs. Because no server runtime dependency is added for share images, the `NITRO_PRESET=vercel pnpm build` runtime-file check passes with zero extra server files. (A pure layout model helper `buildShareImageModel(report, showName, displayName)` and Web Share fallback wrapper in `app/helpers/shareImage.ts` are unit-tested at >=80% coverage.)

### 5. Public Link Route, Security, Caching & Signed-Out Reads (`/r/[id]`, `GET /api/reports/public/[id]`)

- **ID & storage:**
  - Turning public sharing on (`PATCH /api/account/reports/[id]` with `{ publicEnabled: true }`) generates a fresh `randomBytes(16).toString('base64url')` (`22` chars, 128-bit entropy), writes `public_report_links/{publicId}` (`{ uid, reportId, createdAt }`) and updates `reports/{reportId}.sharing` (`enabled: true`, `publicId`, `enabledAt`) in one transaction, deleting any prior `public_report_links/{oldId}` if one existed.
  - Turning public sharing off (`{ publicEnabled: false }`) deletes `public_report_links/{oldPublicId}` and updates `sharing` (`enabled: false`, `publicId: null`) in one transaction. Turning it back on always mints a **new** `publicId` so old links stay dead.
  - Input validation: `PUBLIC_REPORT_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/` checked before any Firestore call; invalid ids return opaque `404`.
- **Signed-out reads & strict projection (`GET /api/reports/public/[id]`):**
  1. Verify `requireConsumerAccountsEnabled()` (`404` when off) and `limitConsumerByIp(event, 'publicReportRead')` (`60/min`, `429` with `Retry-After`).
  2. Read `public_report_links/{publicId}`. Missing -> opaque `404` (`{ statusCode: 404, statusMessage: 'Report not available.' }`).
  3. Read `consumer_accounts/{uid}/reports/{reportId}`. Missing, `!report.sharing.enabled`, or `report.sharing.publicId !== publicId` -> same opaque `404`.
  4. Read the target payload: for `cv_score`, read `cv_versions` to resolve the latest full-scored version (`fullCvScore(score)`), so the link **always shows the current score** (Josh, 23 Dec 2026: an old post at 77 opens a page showing 82 after they improve); for paid reports, read `versions/{sharing.version ?? favouriteVersion}`.
  5. Read `consumer_accounts/{uid}` **only** when `report.sharing.showName === true` to read `displayName` (never `pdfName`, `email`, `salary`, `jobTitle`, `socCode`, `location`, or `uid`).
  6. Construct the response via a strict allowlist builder `toPublicReportView(...)` containing **only**: `{ toolId, scoredAt, who: { showName, displayName }, total, areas: [{ id, score, maxScore }] }`. Zero `reasons`, `highlights`, `tips`, `topFixes`, `profile`, `roles`, `jobTitle`, `matchedRole`, `band`, `salary`, `pdfName`, `uid`, or `reportId` fields are ever included.
- **Caching, SEO, Host Routing, Gating & Analytics:**
  - `GET /api/reports/public/[id]` sets `Cache-Control: private, no-store` and `X-Robots-Tag: noindex, nofollow`.
  - `app/pages/r/[id].vue` declares `definePageMeta({ country: 'uk', middleware: ['consumer-enabled'] })`, `useSeoMeta({ title: () => t('reports.public.meta.title'), robots: 'noindex, nofollow' })` (no score or name in `<title>`), sets `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow` on the SSR response event, and fetches `GET /api/reports/public/[id]` client-side on mount (so SSR never touches Firestore, rate limits see the real client IP, and Playwright `page.route` mocks `/r/[id]` cleanly).
  - Unknown, deleted, and switched-off links all receive the exact same opaque `404` from the API and render the identical `"This report isn't shared any more"` message + sign-up prompt on `/r/[id]`, preventing ID enumeration.
  - `shared/utils/hostRouting.ts`: add `{ host: hosts.us, src: '^/r(/.*)?$', location: '${uk}/r$1' }` (so `.com/r/**` redirects to `.co.uk`; `.bmr/r/**` already redirects to `.co.uk` via non-allowlisted catch-all).
  - `server/middleware/consumer-account-gate.ts`: return `404` for `/r/` paths (using `routedPathname`) when `consumerAccountsEnabled` is `false`.
  - `app/composables/useAnalyticsConsent.ts`: add `analyticsPath(path)` mapping `/r/...` to `/r/[id]` and `/account/reports/...` to `/account/reports/[id]` before passing `page_location` and `page_nav.page` to `gtag`, ensuring no GA event ever carries a public link id, salary, or score (`CODE_STANDARDS.md` §9.8).

### 6. `"Name on your PDFs"` (`pdfName`), `"Report style"` (`reportStyle`), Deletion & Dashboard/History Integration

- **Remembered `reportStyle` (`shared/utils/reports.ts`, `shared/utils/consumerAccount.ts`, `server/utils/consumer/account.ts`):**
  - `REPORT_STYLES = ['bold', 'light'] as const` (`ReportStyle = 'bold' | 'light'`), defaulting to `'bold'` when unset on new or pre-5c `consumer_accounts/{uid}` documents (`toProfile` normalises missing/invalid values to `'bold'`).
  - `PATCH /api/account` accepts `reportStyle` in `PROFILE_FIELDS`; non-`'bold'`/`'light'` inputs fail with HTTP `400` (`reason: 'invalid-report-style'`).
  - On `/account/reports/[id]`, the `Bold` / `Light` toggle updates local state immediately and persists `{ reportStyle }` via `PATCH /api/account` so every report opens in the reader's chosen style; a failed save reverts or warns without losing the toggle.
  - Bold area cards render each area's 3-stop `135deg` gradient (`REPORT_AREA_STYLES[id].grad`) with white text, translucent circle accents (matching `Dashboard/Banner.vue`), white/faded split bars, and a `Solid: points earned` / `Faded: points missed` legend; Light area cards keep white cards with tinted icon pills, coloured split bars, and a `Points earned` / `Points missed` legend.
- **Optional `pdfName` (`shared/utils/consumerAccount.ts`, `server/utils/consumer/account.ts`, `app/pages/account/settings.vue`):**
  - `normalizePdfName(value)`: trims, collapses whitespace, rejects control chars, enforces `2–80` characters with at least one letter/digit, returns `null` when invalid (`null` clears the field in `PATCH /api/account`; `400` `invalid-pdf-name` on malformed strings).
  - Placed in `/account/settings` under `#account` beside Display name, explaining that it appears on downloaded PDFs only, falls back to display name when blank, never appears on share images or public links, and is never sent to the AI.
  - `server/utils/cv/readWithAi.ts` and `server/utils/cv/scoreReadWithAi.ts` never accept or read `pdfName`.
- **Deletion (`DELETE /api/account/reports/[id]`, `DELETE /api/account`):**
  - `deleteConsumerReport(uid, reportId)` deletes `public_report_links/{publicId}` (if set), recursively deletes `reports/{reportId}/versions/*`, deletes `reports/{reportId}`, and for `'cv_score'` marks `cvScoreReportDeletedAt` on `consumer_accounts/{uid}`.
  - `deleteConsumerAccount(uid)` queries `public_report_links` where `uid == uid` (and reads any `publicId`s on `reports/*` as defence in depth) and deletes all of them before `db.recursiveDelete(ref)` removes `consumer_accounts/{uid}` (including `reports` and `versions`).
- **Dashboard & Progress History:**
  - `/account`: add `AccountDashboardReportsCard.vue` after `AccountDashboardProgressCard.vue`, loading `GET /api/account/reports` independently (so failure isolates to the card), showing the newest report (title, date, tool badge, shared/private tag, link to `/account/reports/[id]`, and `"All reports"` -> `/account/reports`) or an empty prompt.
  - `/account/progress`: extend `HistoryItem` in `shared/utils/progressView.ts` with `kind: 'report'` (`buildProgressHistory` accepts optional `reports: ReportListItem[] = []`), rendered in `HistoryCard.vue` with `AwardIcon` linking to `/account/reports/${item.reportId}`.
  - `/account/score`: add a link (`"View as report & download PDF"`) to `/account/reports/cv_score` when scored.

## Risks / Trade-offs

- **[Risk] Pre-5c accounts have a scored `cv_version` but no `reports/cv_score` document** → _Mitigation:_ Idempotent transactional backfill on first `GET /api/account/reports` gated by `cvScoreReportBackfilledAt` and `cvScoreReportDeletedAt` on `consumer_accounts/{uid}`, zero production migration scripts needed.
- **[Risk] `pdf-lib` `WinAnsi` throws on Unicode symbols (`✓`, `−`, emojis) in user names or reasons** → _Mitigation:_ Draw checkmarks and icons as vector SVG paths, use ASCII `-` where text renders, and pass all dynamic strings through a tested `toPdfWinAnsiText` normaliser.
- **[Risk] A public link id in `/r/<id>` could leak into GA `page_location` or `page_nav`** → _Mitigation:_ Redact `/r/*` and `/account/reports/*` paths in `useAnalyticsConsent.ts` (`analyticsPath`), keep `<title>` free of scores/names, and cover with unit tests.
- **[Risk] `public_report_links` orphaned if `deleteConsumerAccount` crashes mid-delete** → _Mitigation:_ Delete `public_report_links` docs first (before `recursiveDelete(ref)`), so a retryable failure leaves the account intact and `GET /api/reports/public/[id]` also verifies the target report still exists and is `enabled: true` (returning `404` even for any stale link).
- **[Risk] `pdf-lib` missing from Vercel serverless bundle after moving to `dependencies`** → _Mitigation:_ Explicit pre-flight task running `NITRO_PRESET=vercel pnpm build` and checking `.vercel/output/functions/__fallback.func/node_modules/pdf-lib`.
