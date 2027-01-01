<!-- cspell:ignore mockups testid testids unscored amiunderpaid tickbox noindex nosniff gtag -->

## MODIFIED Requirements

### Requirement: Live PDF preview modal and on-demand server-built A4 PDF export

Clicking `"Download PDF"` on a report SHALL open a preview modal (`"Download your report as a PDF"`) showing a live scaled preview of all pages (`Page 1` .. `Page N` tabs) alongside a `Bold` / `Light` radio selector starting on the style currently viewed on screen (`Light` noting it uses less ink when printed) and updating the preview immediately when switched. The preview MUST match the downloaded file: both are drawn from one layout model (`reportPdfLayout`), with solid area colours in `Bold` (the PDF uses solid fills, not gradients). `GET /api/account/reports/[id]/pdf` MUST accept `?style=bold|light` (defaulting to the account's `reportStyle`, and rejecting invalid values with HTTP `400`), and MUST build a finished A4 PDF on demand with `pdf-lib` in the requested style and the account's locale/currency (`en-GB` / `GBP` or `en-US` / `USD` via `serverTranslate`, never persisted to disk or Cloud Storage), using a pluggable per-tool renderer registry (`REPORT_PDF_RENDERERS`).

- For `cv_score`, the layout MUST follow the card style of the report on screen. Page 1 MUST display `"Am I Underpaid?"` branding (solid primary header band in `Bold`, white header with teal rule in `Light`), `"Prepared for {pdfName || displayName}"` with date, score headline, role/band subtitle, the vector half-circle gauge with verdict and change since the last score, the three at-a-glance tiles, a row of five small area tiles (`"Your areas at a glance"`), `"Your three best fixes"`, optional past-scores summary (the newest eight, in the preview and the file alike) when `?includePast=1` is passed and 2+ scored versions exist, and footer. Page 2 (`"Where you earned and lost points"`) MUST display the five area cards with icon, strength label, score, split bar, `✓` highlights and `−n` reasons (solid area colours with white text in `Bold`, white bordered cards in `Light`).
- For `define_your_path`, Page 1 MUST display branding, `"Prepared for {pdfName || displayName}"` with date, job group title, `"Your chosen path"` (steps, pay in work currency, hard-requirement notices, and skill gaps — or a prompt if none is chosen yet) and `"Your top 5 paths"` short list; when the chosen path is dived, the pages after Page 1 MUST display its plan (`chosenPlan`, its favourite version: rough total time + varies note, coverage note when part-planned such as `"Covers moves 1 to K of N"`, each planned move's actions and watch-outs, and an unplanned-moves notice after the last planned move when `plannedMoves < steps.length`, on as many pages as it needs, a move split across pages repeating its heading); the last page MUST display `"Paths you kept"` (steps, pay, skill gaps, or an empty note) and footer, **never** including plans on other kept paths (`keptPlans`).
- The endpoint MUST be rate-limited per user and per IP (`reportPdf`), returning an opaque `429` when exceeded. Responses MUST include `Content-Type: application/pdf`, `Content-Disposition: attachment`, `Cache-Control: private, no-store`, and `X-Content-Type-Options: nosniff`.

#### Scenario: PDF preview opens on the viewed style, updates live, and downloads in either style

- **WHEN** a consumer viewing a report in `Bold` with `displayName: "Sam"` and `pdfName: "Sam Taylor"` (or `pdfName: null`) clicks `"Download PDF"`, sees the `Bold` preview of all pages, switches to `Light`, and clicks `"Download PDF"` in the modal
- **THEN** the preview updates immediately from solid coloured header/cards to white header/cards on every page, and `GET /api/account/reports/cv_score/pdf?style=light` returns HTTP 200 with `Content-Type: application/pdf` and a valid 2-page `%PDF-` binary containing `"Prepared for Sam Taylor"` (or `"Prepared for Sam"` when `pdfName` is null), the gauge, area bars, and top three fixes, with zero stored files created

#### Scenario: Define Your Path report PDF previews and downloads with chosen path, gaps, kept paths, and top 5

- **WHEN** a UK or US consumer whose chosen path has a dive plan (`chosenPlan`, including a part-planned `3`-of-`8` plan) and another kept path also has a dive plan (`keptPlans`) opens `"Download PDF"` on `/account/reports/path_2134` (or `path_15-1252`)
- **THEN** the modal previews all pages matching `GET /api/account/reports/path_2134/pdf`, and downloading returns a valid `%PDF-` binary in their currency (`£` / `$`) containing their chosen path with skill gaps, the favourite version of `chosenPlan` (per-move actions and watch-outs, plus the unplanned-moves notice when part-planned), top 5 short list, and kept paths — while omitting any plan actions/watch-outs from other kept paths

#### Scenario: Invalid PDF style query parameter is rejected

- **WHEN** an authenticated caller requests `GET /api/account/reports/cv_score/pdf?style=sepia`
- **THEN** the server responds with HTTP 400 and an opaque error message

#### Scenario: PDF downloads past the rate limit are refused

- **WHEN** a signed-in consumer requests more report PDFs than the `reportPdf` per-user limit allows within its window
- **THEN** the server responds with HTTP 429 and an opaque message, builds no PDF, and the modal shows a try-again-later message instead of a broken download

### Requirement: Define Your Path report detail view with chosen path, skill gaps, "Paths you kept" (max 5), and top 5 short list

`/account/reports/path_{socCode}` MUST render:

- Header (`Define Your Path`, job group title, date, `"Download PDF"`, `"Share"`, link to `/account/paths` or note when viewing an older tree after moving job group),
- **Your chosen path:** live `chosenPath` with pay in work currency, hard-requirement notices, and step skill gaps (`stepSkillGaps` — CV mode `"You may already have some of these"` or job-to-job with `"Add your CV"`), followed by its favourite dive plan (`chosenPlan`: coverage summary if part-planned, per-move actions and watch-outs, remaining unplanned moves notice if part-planned, and link to `/account/paths/plan/[id]` for full detail, rewrites, extensions, and versions) when present, or an empty prompt if none is chosen yet,
- **Paths you kept:** free-kept paths (up to `5`, each with a **"Remove"** button calling `POST /api/account/paths/kept` with `{ socCode, remove }`) plus automatically kept dived paths (`dived: true`, excluded from the `5`-path cap and without a free-kept Remove button, whether part-planned or full), with skill gaps and readable dive plans (`keptPlans`, noting any remaining unplanned moves) on the page + links to `/account/paths/plan/[id]`. A kept path that is also the current chosen path shows once, under **Your chosen path**, and (if free-kept, not dived) still counts toward the `5`,
- **Your top 5 paths:** short list from `getSocSkills(socCode).paths.free` with pay & rating,
- **Delete this report** action.

#### Scenario: Older unlocked tree stays readable in its report with removable kept paths

- **WHEN** a consumer unlocks `2134`, free-keeps `P1`, dives `P2` (part-planned or full), moves their profile `socCode` to `9231`, opens `/account/reports/path_2134`, and clicks `"Remove"` on `P1`
- **THEN** `/account/reports/path_2134` still displays `2134`'s chosen path (with `chosenPlan` if dived), kept paths (`P1` removable, `P2` showing its plan and any unplanned-moves notice on the page and not counting toward the `5`-path cap), skill gaps, and top 5, and removing `P1` calls `POST /api/account/paths/kept` with `{ socCode: '2134', remove: ... }` and removes `P1` from `"Paths you kept"`

### Requirement: Share image and public link never include path dive plans

`buildPathShareImageModel` (`app/helpers/shareImage.ts`), `ShareModal.vue`, `getPublicPathData` (`server/utils/consumer/paths.ts`), `resolvePublicReport` (`server/utils/reports/store.ts`), and `/r/[id]` (`app/pages/r/[id].vue`) MUST NEVER include any dive plan (`chosenPlan`, `keptPlans`, `plannedMoves`, actions, rough times, or watch-outs) even when the chosen path or other kept paths have full or part-planned paid dives.

#### Scenario: Shared Define Your Path link and share image omit dive plans

- **WHEN** a consumer whose chosen path has a part-planned or 3-version dive plan generates a share image or enables the public link `/r/<id>`
- **THEN** `buildPathShareImageModel`, `GET /api/reports/public/<id>`, and `/r/<id>` render only the route, rating, optional official national typical end pay, and optional `displayName`, with zero dive actions, watch-outs, or planned-move counts in the payload or rendered DOM
