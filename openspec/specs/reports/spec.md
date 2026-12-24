<!-- cspell:ignore mockups testid testids unscored amiunderpaid tickbox noindex nosniff gtag -->

# reports Specification

## Purpose

Defines the shared Phase 5c consumer report framework (`consumer_accounts/{uid}/reports`, reusable dashboard building blocks, on-demand A4 PDF export, 1200×630 share image, controllable signed-out public link `/r/[id]`, paid-report multi-version model & comparison UI, and report deletion), shipping with the free **CV score** as its first live report.

## Requirements

### Requirement: Feature switch, UK-only gating, and route access for `/account/reports` and `/r/[id]`

All consumer report pages (`/account/reports`, `/account/reports/[id]`) and authenticated endpoints (`GET /api/account/reports`, `GET /api/account/reports/[id]`, `PATCH /api/account/reports/[id]`, `DELETE /api/account/reports/[id]`, `GET /api/account/reports/[id]/pdf`) as well as the public link page (`/r/[id]`) and endpoint (`GET /api/reports/public/[id]`) MUST stay behind `consumerAccountsEnabled` (`404` when off via `requireConsumerAccountsEnabled()` and `server/middleware/consumer-account-gate.ts`), MUST serve UK profiles only (`country: 'uk'`), and MUST return opaque errors (`CODE_STANDARDS.md` §9.3–§9.4). Authenticated endpoints MUST verify the caller's Firebase ID token via `requireConsumer(event)` and enforce per-IP rate limits.

#### Scenario: Report routes and endpoints return 404 when the feature switch is off

- **WHEN** `consumerAccountsEnabled` is `false` and a caller requests `/account/reports`, `/account/reports/cv_score`, `/r/k7Qx2mVb9TzL4pWn`, `GET /api/account/reports`, or `GET /api/reports/public/k7Qx2mVb9TzL4pWn`
- **THEN** the server responds with HTTP 404 and an opaque message without touching Firestore or Redis

#### Scenario: Unauthenticated callers are rejected from private report endpoints

- **WHEN** `consumerAccountsEnabled` is `true` and a caller requests `GET /api/account/reports`, `PATCH /api/account/reports/cv_score`, `DELETE /api/account/reports/cv_score`, or `GET /api/account/reports/cv_score/pdf` without a valid Firebase Bearer ID token
- **THEN** the server responds with HTTP 401 and an opaque message

### Requirement: Server-only report store and CV score pointer without copying CV data

Reports MUST be stored in `consumer_accounts/{uid}/reports/{reportId}` (and paid-report versions in `consumer_accounts/{uid}/reports/{reportId}/versions/{version}`), server-only under `firestore.rules`. The free **CV score** report (`reports/cv_score`) MUST NOT copy the user's career profile or `CvScoreResult`; instead, it stores `cvVersionNumber` pointing to the latest full-scored `consumer_accounts/{uid}/cv_versions/{version}` document, has zero versions/regenerations (`isPaid: false`, `maxRegenerations: 0`), and resolves live score data from `cv_versions`. Pre-5c accounts with a scored career profile version MUST be lazily backfilled once on first `GET /api/account/reports` read using `cvScoreReportBackfilledAt` (unless previously deleted via `cvScoreReportDeletedAt`).

#### Scenario: CV score report points at the current career profile version instead of copying it

- **WHEN** a user has a scored career profile Version 3 and opens `/account/reports` or `GET /api/account/reports/cv_score`
- **THEN** `consumer_accounts/{uid}/reports/cv_score` stores `cvVersionNumber: 3`, `isPaid: false`, `maxRegenerations: 0`, and `sharing` defaults (`enabled: false`, `publicId: null`, `showName: false`) without duplicating `profile` or `areas`, and the response resolves Version 3's full score breakdown dynamically

#### Scenario: Pre-5c scored account gets one lazy backfill report without duplicates

- **WHEN** an account with a scored `cv_version` from before 5c calls `GET /api/account/reports` twice (including concurrently)
- **THEN** at most one `reports/cv_score` document is created, `cvScoreReportBackfilledAt` prevents duplicate creation, and if the user later deletes `reports/cv_score`, `cvScoreReportDeletedAt` prevents automatic recreation until a newer version is scored

### Requirement: `/account/reports` list with newest-first sorting and tool filters

`/account/reports` (`country: 'uk'`, `middleware: ['consumer-enabled', 'consumer']`, inside `AccountPageShell`) SHALL list every report owned by the signed-in user newest first by the date each row shows (`updatedAt`: when its content last changed — made, a new version, a new score; sharing and favourite changes don't move it), with filter chips for `"All"` and each tool (`"CV score"`, and disabled chips for unbuilt `"Define Your Path"`, `"Climb the Ladder"`, `"Make Your Case"`). Each row MUST show the tool icon/colour, title, date, cost/depth/version summary, `"Shared"` or `"Private"` badge, and open `/account/reports/[id]`.

#### Scenario: Reports list renders newest first and filters by tool

- **WHEN** a consumer with a `cv_score` report opens `/account/reports`
- **THEN** `/account/reports` displays `"Your reports"`, active `"All"` and `"CV score"` filter chips, disabled chips for unbuilt Phase 6–8 tools, and the CV score report row showing its `"Shared"` or `"Private"` state and linking to `/account/reports/cv_score`

### Requirement: Dashboard-style report detail view, split bars, strength labels, and past-scores toggle

`/account/reports/[id]` MUST render a responsive dashboard layout (`min-w-0` on grid cards, stacking cleanly on mobile):

- **Top summary row & style switch:** a `Bold` / `Light` segmented switch (`role="group"`, `aria-pressed`) remembered on the consumer account (`reportStyle`, defaulting to `Bold`), a half-circle SVG gauge (`score / out of 100`), one-line verdict (`cvScoreVerdict`), delta since the previous scored version (omitted when none exists), and an `"At a glance"` card (`Strongest`, `Most to gain`, `Best three fixes` point gain and projected score).
- **Past scores toggle (CV score only):** an `"Include my past scores"` checkbox (off by default) that reveals the score-over-time trend chart when checked and forwards `includePast=1` to PDF download.
- **Per-area cards:** one card per area (`Achievements`, `Completeness`, `Skills`, `Timeline`, `Readability`), each with its icon and colour, deterministic strength pill (`Strong` at `>= 85%`, `Good` at `>= 70%`, `Room to grow` below `70%`), `score / maxScore`, split segmented bar (`earned` block + one block per point-losing reason totalling `maxScore`), and `✓` highlight lines above `−n` missed-reason lines. In **Bold** mode, each card uses a deep gradient in its own colour with white text and a `Solid: points earned` / `Faded: points missed` legend; in **Light** mode, each card keeps a white background with coloured icons and a `Points earned` / `Points missed` legend. No comparison against other users' scores SHALL be shown.
- **Actions:** `"Download PDF"` (opens the Page 1 live preview modal), `"Share"`, `"Fix these on your CV score page"` (`/account/score`), and `"Delete this report"`.

#### Scenario: Report dashboard displays gauge, at-a-glance metrics, split bars, and ✓/✗ lines

- **WHEN** a consumer opens `/account/reports/cv_score` for a career profile scored `77` (previous scored version `71`)
- **THEN** the page starts in `'bold'` style (deep coloured gradient area cards with white text and Solid/Faded legend), displays the `77` half-circle gauge, `"Up 6 from your last score"`, `"Strongest"`, `"Most to gain"`, `"Best three fixes"`, five area cards with icons, strength badges, split bars whose segments sum to each area's `maxScore`, `✓` lines before `−n` lines, and ticking `"Include my past scores"` reveals the score-over-time chart

#### Scenario: Switching between Bold and Light persists across reports and reloads

- **WHEN** a consumer switches from `Bold` to `Light` on `/account/reports/cv_score`
- **THEN** the area cards switch to white cards with coloured icons and the Points earned/missed legend, `PATCH /api/account` saves `{ reportStyle: 'light' }`, and reopening the report (or another report) loads in `Light` mode

#### Scenario: Strength labels and split-bar maths handle boundary percentages accurately

- **WHEN** `areaStrength` and `splitBarSegments` evaluate `17/20` (`85%`), `16/20` (`80%`), `10/15` (`66.7%`), and `0/0`
- **THEN** `17/20` is `'strong'`, `16/20` is `'good'`, `10/15` is `'grow'`, `0/0` is `'grow'`, and each area's split bar segments always sum exactly to `area.maxScore`

### Requirement: Live PDF preview modal and on-demand server-built A4 PDF export

Clicking `"Download PDF"` on a report SHALL open a preview modal (`"Download your report as a PDF"`) showing a live scaled preview of both pages (`Page 1` / `Page 2` tabs) alongside a `Bold` / `Light` radio selector starting on the style currently viewed on screen (`Light` noting it uses less ink when printed) and updating the preview immediately when switched. The preview MUST match the downloaded file: both are drawn from one layout model (`reportPdfLayout`), with solid area colours in `Bold` (the PDF uses solid fills, not gradients). `GET /api/account/reports/[id]/pdf` MUST accept `?style=bold|light` (defaulting to the account's `reportStyle`, and rejecting invalid values with HTTP `400`), and MUST build a finished 2-page A4 PDF on demand with `pdf-lib` in the requested style (never persisted to disk or Cloud Storage), using a pluggable per-tool renderer registry (`REPORT_PDF_RENDERERS`). For `cv_score`, the layout MUST follow the card style of the report on screen. Page 1 MUST display `"Am I Underpaid?"` branding (solid primary header band in `Bold`, white header with teal rule in `Light`), `"Prepared for {pdfName || displayName}"` with date, score headline, role/band subtitle, the vector half-circle gauge with verdict and change since the last score, the three at-a-glance tiles, a row of five small area tiles (`"Your areas at a glance"`), `"Your three best fixes"`, optional past-scores summary (the newest eight, in the preview and the file alike) when `?includePast=1` is passed and 2+ scored versions exist, and footer. Page 2 (`"Where you earned and lost points"`) MUST display the five area cards with icon, strength label, score, split bar, `✓` highlights and `−n` reasons (solid area colours with white text in `Bold`, white bordered cards in `Light`). The endpoint MUST be rate-limited per user and per IP (`reportPdf`), returning an opaque `429` when exceeded. Responses MUST include `Content-Type: application/pdf`, `Content-Disposition: attachment`, `Cache-Control: private, no-store`, and `X-Content-Type-Options: nosniff`.

#### Scenario: PDF preview opens on the viewed style, updates live, and downloads in either style

- **WHEN** a consumer viewing a report in `Bold` with `displayName: "Sam"` and `pdfName: "Sam Taylor"` (or `pdfName: null`) clicks `"Download PDF"`, sees the `Bold` preview of both pages, switches to `Light`, and clicks `"Download PDF"` in the modal
- **THEN** the preview updates immediately from solid coloured header/cards to white header/cards on both pages, and `GET /api/account/reports/cv_score/pdf?style=light` returns HTTP 200 with `Content-Type: application/pdf` and a valid 2-page `%PDF-` binary containing `"Prepared for Sam Taylor"` (or `"Prepared for Sam"` when `pdfName` is null), the gauge, area bars, and top three fixes, with zero stored files created

#### Scenario: Invalid PDF style query parameter is rejected

- **WHEN** an authenticated caller requests `GET /api/account/reports/cv_score/pdf?style=sepia`
- **THEN** the server responds with HTTP 400 and an opaque error message

#### Scenario: PDF downloads past the rate limit are refused

- **WHEN** a signed-in consumer requests more report PDFs than the `reportPdf` per-user limit allows within its window
- **THEN** the server responds with HTTP 429 and an opaque message, builds no PDF, and the modal shows a try-again-later message instead of a broken download

### Requirement: On-demand 1200×630 share image with "Show my name" off by default

Clicking `"Share"` SHALL open the Share modal showing a live preview of the `1200 × 630` share card, `"Show my name"` unticked by default (`"A CV scored {total} / 100"`), and `"Share image"` / `"Download image"` buttons. When `"Show my name"` is ticked, the image displays `{displayName}'s CV scored` (NEVER `pdfName`). Generating/downloading the PNG MUST build a `1200 × 630` PNG on demand via Canvas 2D without storing files, and `"Share image"` MUST invoke `navigator.share({ files })` when `navigator.canShare` supports it, falling back cleanly to browser download otherwise.

#### Scenario: Share modal defaults to anonymous and toggles display name without leaking pdfName

- **WHEN** a consumer with `displayName: "Sam"` and `pdfName: "Sam Taylor"` opens the Share modal
- **THEN** `"Show my name"` starts unchecked and the preview reads `"A CV scored"`, ticking `"Show my name"` updates it to `"Sam's CV scored"` (never `"Sam Taylor"`), and clicking `"Download image"` or `"Share image"` generates a `1200 × 630` PNG on demand

### Requirement: Controllable public link `/r/[id]` with headline-only projection, `noindex`, and zero enumeration

The Share modal MUST allow toggling a public link on/off (`PATCH /api/account/reports/[id]`):

- Off by default (`enabled: false`, `publicId: null`, `showName: false`, `version: null`).
- The link always shows the report's **latest** state: for `cv_score`, the current score (an old post at 77 opens a page showing 82 after the profile is scored again). For a paid report, it shows the version recorded on the link (`sharing.version`), which starts on the favourite and can be changed in the Share modal to any existing version. A version picked while the link is off is kept, so turning the link on shares it; switching the link off clears it.
- Turning on generates a fresh 128-bit random URL-safe id (`public_report_links/{publicId}`, `allow read, write: if false;` in `firestore.rules`).
- Turning off deletes `public_report_links/{oldPublicId}` and clears `sharing.publicId` immediately; turning it back on mints a brand-new `publicId`.
- Signed-out requests to `GET /api/reports/public/[id]` and `/r/[id]` MUST set `noindex, nofollow` (`X-Robots-Tag` and `<meta name="robots">`), set `Cache-Control: private, no-store`, enforce per-IP rate limits (`429` on excess), NEVER expose reasons, tips, CV details, `jobTitle`, `matchedRole`, `band`, `salary`, or `pdfName`, and show `displayName` ONLY when `showName === true`.
- Unknown, malformed, deleted, or switched-off IDs MUST return the identical opaque `404` and render `"This report isn't shared any more"` alongside the sign-up prompt (`[JOSH_WORDING: ...]`) linking to `/account/signup` and `/account/login`.
- Analytics (`useAnalyticsConsent.ts`) MUST redact `/r/<id>` (and `/account/reports/<id>`) paths and MUST NOT include scores, salaries, or public link ids in any analytics event or `document.title`.

#### Scenario: Turning public link on, viewing signed out, turning off, and turning back on

- **WHEN** a consumer turns on the public link, opens `/r/<id1>` while signed out, then turns the link off and reloads `/r/<id1>`, and finally turns the link back on as `<id2>`
- **THEN** `<id1>` shows only the gauge, date, area bars/icons/strength labels, optional `displayName` (only if `"Show my name"` is ticked), and sign-up prompt while active (zero reasons, tips, CV text, job title, pay, or `pdfName`); once turned off, `/r/<id1>` returns opaque `404` (`"This report isn't shared any more"`) immediately; and turning sharing back on creates `<id2> !== <id1>` while `<id1>` stays dead

#### Scenario: A shared CV score link shows the latest score

- **WHEN** a consumer turns the public link on at a score of 77 and later scores a new career profile version at 82
- **THEN** a signed-out visit to the same `/r/[id]` shows 82 with the new area bars, and the link id is unchanged

#### Scenario: A paid report link shares a chosen version

- **WHEN** a fixture paid report has 3 versions with favourite 2, and the consumer turns the public link on and then picks version 3 in the Share modal
- **THEN** the link starts on version 2, and after the change `GET /api/reports/public/[id]` returns version 3's headline; picking a version that doesn't exist returns HTTP 400

#### Scenario: Analytics redacts public link ID and never leaks scores or salaries

- **WHEN** a visitor who previously granted analytics consent opens `/r/k7Qx2mVb9TzL4pWn`
- **THEN** `useAnalyticsConsent` sends `/r/[id]` (never `k7Qx2mVb9TzL4pWn`) to `gtag` for `page_location` and `page_nav`, and `document.title` contains no score or link id

### Requirement: Paid report versions model and side-by-side comparison ready for Phases 6–8

The framework MUST provide server helpers (`createPaidReport`, `addReportVersion`, `setFavouriteVersion`) and UI (`AccountReportsVersionsView.vue`) supporting an initial version plus up to `2` regenerations (`3` versions max), side-by-side comparison of any two versions, marking any version as `"Favourite"` (`PATCH /api/account/reports/[id]` with `{ favouriteVersion }`, used by default by the list, PDF, and public share link), and disabling `"Regenerate (none left)"` when `0` regenerations remain. No Phase 6–8 tool or user-reachable paid report creation/regeneration endpoint SHALL be exposed in 5c.

#### Scenario: Fixture paid report supports comparing two versions and changing the favourite

- **WHEN** `AccountReportsVersionsView` (or `setFavouriteVersion` in server/unit tests) is given a 3-version paid report fixture with `favouriteVersion: 3` and `regenerationsRemaining: 0`
- **THEN** any two versions can be selected and viewed side by side, clicking `"Make favourite"` on Version 1 updates `favouriteVersion` to `1` (used as the default for PDF/share), and the `"Regenerate (none left)"` button is disabled

#### Scenario: Paid tools remain unreachable to users in 5c

- **WHEN** a real consumer uses `/account/reports` or calls `/api/account/reports` in 5c
- **THEN** paid tool filters (`Define Your Path`, `Climb the Ladder`, `Make Your Case`) are disabled and no endpoint creates or regenerates a paid report

### Requirement: Deleting a report removes all versions and public links

`DELETE /api/account/reports/[id]` MUST verify ownership, delete `public_report_links/{publicId}` (if active), recursively delete any `versions` sub-collection, delete `reports/{id}`, and (for `cv_score`) record `cvScoreReportDeletedAt` without deleting `cv_versions`. The delete confirmation modal MUST warn that every version and its public link are permanently removed, and for paid reports MUST include the warning that the credits it cost do not come back.

#### Scenario: Deleting a shared report removes the report, versions, and public link

- **WHEN** a consumer opens `"Delete this report"` on a report with an active public link `/r/<id>` (and warns on non-refundable credits when `isPaid` is true) and confirms deletion
- **THEN** `DELETE /api/account/reports/[id]` deletes the report, all `versions/*` docs, and `public_report_links/<id>`, leaving `/r/<id>` returning opaque `404` (`"This report isn't shared any more"`)
