<!-- cspell:ignore dived unbuilt unscored amiunderpaid -->

## MODIFIED Requirements

### Requirement: Define Your Path report detail view with chosen path, skill gaps, "Paths you kept" (max 5), and top 5 short list

`/account/reports/path_{socCode}` MUST render:

- Header (`Define Your Path`, job group title, date, `"Download PDF"`, `"Share"`, link to `/account/paths` or note when viewing an older tree after moving job group),
- **Your chosen path:** live `chosenPath` with pay in work currency, hard-requirement notices, and step skill gaps (`stepSkillGaps` — CV mode `"You may already have some of these"` or job-to-job with `"Add your CV"`), followed by its favourite dive plan (`chosenPlan`: coverage summary if part-planned, per-move actions and watch-outs, remaining unplanned moves notice if part-planned, and link to `/account/paths/plan/[id]` for full detail, rewrites, extensions, and versions) when present, or an empty prompt if none is chosen yet,
- **Paths you kept:** free-kept paths (up to `5`, each with a **"Remove"** button calling `POST /api/account/paths/kept` with `{ socCode, remove }`) plus automatically kept dived and compared paths (`dived: true` or `compared: true`, excluded from the `5`-path cap and without a free-kept Remove button, whether part-planned or full), with skill gaps and readable dive plans (`keptPlans`, noting any remaining unplanned moves) on the page + links to `/account/paths/plan/[id]`. A kept path that is also the current chosen path shows once, under **Your chosen path**, and (if free-kept, neither dived nor compared) still counts toward the `5`,
- **Path comparisons:** when `comparisons` has saved detailed comparisons on this tree, renders each comparison's two paths, favourite verdict, trade-offs, risks and checks, version count, and link to reopen it on `/account/paths?compare={compareId}` when `isCurrentJobGroup`,
- **Your top 5 paths:** short list from `getSocSkills(socCode).paths.free` with pay & rating,
- **Delete this report** action.

#### Scenario: Older unlocked tree stays readable in its report with removable kept paths

- **WHEN** a consumer unlocks `2134`, free-keeps `P1`, dives `P2` (part-planned or full), buys a detailed comparison of `(P3, P4)`, moves their profile `socCode` to `9231`, opens `/account/reports/path_2134`, and clicks `"Remove"` on `P1`
- **THEN** `/account/reports/path_2134` still displays `2134`'s chosen path (with `chosenPlan` if dived), kept paths (`P1` removable, `P2` showing its plan and any unplanned-moves notice on the page and not counting toward the `5`-path cap, `P3` and `P4` kept without `"Remove"` and excluded from the `5`-path cap), skill gaps, `"Path comparisons"` showing `(P3, P4)`'s favourite summary, and top 5, and removing `P1` calls `POST /api/account/paths/kept` with `{ socCode: '2134', remove: ... }` and removes `P1` from `"Paths you kept"`

## ADDED Requirements

### Requirement: Detailed path comparisons never appear in the PDF, share image, or public link

`pathReportPdfLayout` (`shared/utils/reportPdfLayout.ts`), `PathPdfPages.vue`, `drawPathReportPdf` (`server/utils/reports/pdf.ts`), `buildPathShareImageModel` (`app/helpers/shareImage.ts`), `ShareModal.vue`, `getPublicPathData` (`server/utils/consumer/paths.ts`), `resolvePublicReport` (`server/utils/reports/store.ts`), and `/r/[id]` (`app/pages/r/[id].vue`) MUST NEVER read, return, or render any detailed path comparison (`comparisons`, verdicts, trade-offs, risks/checks) or free comparison output.

#### Scenario: PDF, share image, and public link omit detailed path comparisons

- **WHEN** a consumer whose Define Your Path report holds saved detailed comparisons downloads its PDF, previews its PDF, generates a share image, or enables the public link `/r/<id>`
- **THEN** `pathReportPdfLayout`, `GET /api/account/reports/path_<soc>/pdf`, `buildPathShareImageModel`, `GET /api/reports/public/<id>`, and `/r/<id>` expose zero comparison verdicts, trade-offs, or risks in the PDF binary, image model, API payload, or rendered DOM
