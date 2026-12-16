<!-- cspell:ignore subcollection EOCD behance dribbble linktr stackoverflow priyashah tomfletcher elliemorgan arjunpatel Hons PGCE ACCA CIMA CIPD MCIOB FCIOB MRICS FRICS MRCGP FRCS FHEA Mensah Oakview Sparkline Arlo Clearpath Thamesford zipcage unpdf -->

## Context

Phase 1 (`consumer-auth` #206 and `consumer-profile` #209) established the consumer foundation on `main` (`f9d090c4`):

- **Feature switch & routing:** `runtimeConfig.public.consumerAccountsEnabled` (`nuxt.config.ts`) defaults to `false` in production, is enabled in `pnpm dev` (`scripts/dev-emulated.ts`) and `E2E=true` builds, and gates `/account/**` via both `server/middleware/consumer-account-gate.ts` (real HTTP 404 on server) and `app/middleware/consumer-enabled.ts` (404 on client SPA navigation). `shared/utils/hostRouting.ts` already redirects `/account` and `/account/*` on `www.amiunderpaid.com` and `www.benchmarkmyrole.com` to `www.amiunderpaid.co.uk`, `nuxt.config.ts` sets `'/account/**': { ssr: false }`, and `server/routes/robots.txt.ts` disallows `/account/`.
- **Consumer API & storage patterns:** `server/utils/consumer/account.ts` provides `requireConsumerAccountsEnabled()`, `requireConsumer(event)`, `limitConsumerByIp(event, route)`, `defineConsumerHandler(handler)`, and `deleteConsumerAccount(uid)` (which calls `db.recursiveDelete(ref)` on `consumer_accounts/{uid}`). `firestore.rules` already denies all client reads and writes on `consumer_accounts/{uid}` and `match /{document=**}`. `storage.rules` denies all Firebase Storage access (`allow read, write: if false`).
- **Existing upload precedent:** `server/api/admin/parse-coding-index.post.ts` reads uploaded files in memory with `readMultipartFormData(event)` from `h3` (never writing to disk). Note that unlike that admin handler (which returns `{ success: false, error: error.message }`), consumer routes MUST use `defineConsumerHandler` and throw opaque h3 errors (`CODE_STANDARDS.md` §9.3–§9.4).
- **Privacy policy & draft wording pattern:** `app/pages/privacy-policy.vue` renders Section 7 (`privacy-policy.consumers`, containing `[JOSH_WORDING: …]` placeholders in `i18n/locales/*/privacy-policy.json`) strictly when `consumerAccountsEnabled` is `true`, so live production never displays draft text while the switch is off.
- **Dependencies today:** `package.json` (Node `>=24.0.0`, Nuxt `4.5.1`) does not yet include `mammoth` or `pdfjs-dist`.

## Goals / Non-Goals

**Goals:**

- Accept Word (`.docx`) and PDF (`.pdf`) CV uploads on `/account/cv` behind `consumerAccountsEnabled`, UK-only, authenticated via `requireConsumer`.
- Validate uploaded files by content (magic bytes + ZIP Central Directory structure), enforce strict size/archive/page/text/time caps within Vercel's 4.5 MB body limit, and guarantee the uploaded binary file is processed solely in memory and zeroed/discarded before returning.
- Extract `.docx` text via `mammoth` and layout-aware `.pdf` text via `pdfjs-dist` (`x`/`y` coordinates reading two-column CVs column by column).
- Deterministically strip emails, phones, postcodes, street addresses, and whole links (including protocol-less and bare domains), propose the candidate's real name with Step 1's trimming rules, and replace confirmed name occurrences with `[Candidate]` using whole-word matching and a common-word guard — verified against the fake CVs in `docs/user-login-feature/cv-model-test-pack.md`.
- Implement the three-way employer-name choice (`keep`, `remove_myself`, `remove_for_me`) with page-break employer carry-forward, numbered placeholders (`Employer 1`, `Employer 2`, …), and a reversible restore helper ready for 2b.
- Render the exact agreed notice and checkbox copy from Core Engine Step 1 (the required AI-consent checkbox included), keep any non-agreed wording as switch-gated `[JOSH_WORDING: …]` placeholders, and save nothing from the CV (Josh's answers in `proposal.md`).

**Non-Goals:**

- Calling any AI provider, installing AI SDKs, or choosing a model (blocked by **Hard stop before 2b**).
- Skills taxonomy import (2c), confirm form / manual CV entry (3a), CV scoring (3b), credits/Stripe (5a/5b), or naming an AI processor in Section 3 of the privacy policy (2b).

## Architecture Layer by Layer

### Layer 1: Upload Transport, Size Ceiling & Zero-Persistence Lifecycle

- **Vercel 4.5 MB ceiling → 4 MB file cap (`CV_MAX_FILE_BYTES = 4 * 1024 * 1024`):**
  - Vercel Functions enforce a hard 4.5 MB request body limit at the platform edge before Nitro runs. Setting the application file cap to **4 MB** leaves ~500 KB headroom for multipart boundaries and headers so valid files up to 4 MB never hit Vercel's platform-default edge 413.
  - **Failure path at every layer:**
    1. Browser (`useCvUpload.ts` / `AccountCvUpload.vue`): checks `file.size > CV_MAX_FILE_BYTES` before submitting and shows the translated error immediately.
    2. Server (`POST /api/account/cv/upload`): checks `Content-Length` header (`> 4.25 MB`) before reading and `file.data.byteLength > CV_MAX_FILE_BYTES` after `readMultipartFormData(event)`, throwing HTTP `413` (`statusMessage: 'File is too large.'`, `data: { reason: 'file-too-large' }`).
    3. Platform fallback: if a client bypasses browser checks with a > 4.5 MB body, Vercel returns HTTP `413`; `useCvUpload.errorMessage()` maps HTTP `413` to the exact same translated file-too-large message.
- **Where the file lives & proof it is gone afterwards:**
  - `readMultipartFormData(event)` reads the upload directly into an ephemeral in-memory Node `Buffer` (`file.data`) inside the serverless invocation.
  - Never written to `/tmp`, local filesystem, Firestore, or Firebase Storage (`storage.rules` stays `allow read, write: if false`).
  - Wrapped in `try / finally`: `finally` destroys any open `pdfjs-dist` `PDFDocumentProxy` / `PDFDocumentLoadingTask` (`await doc?.destroy()`), overwrites `file.data.fill(0)`, and drops buffer references before the response returns — whether extraction succeeds, rejects, or times out.
  - Unit tests assert no `node:fs` or Storage calls occur and spy on Firestore to confirm `upload.post.ts` performs zero Firestore writes and `confirm.post.ts` writes nothing except an optional `payDataConsent` change on `consumer_accounts/{uid}`.

### Layer 2: Content-Based File Validation & ZIP Safety Guard (`server/utils/cv/validateFile.ts`)

Never trusts `file.filename` extension or multipart `file.type` header:

1. **Magic bytes inspection:**
   - **PDF (`kind: 'pdf'`):** Buffer starts with `%PDF-` (`0x25 0x50 0x44 0x46 0x2D`).
   - **DOCX candidate:** Buffer starts with ZIP local file header `PK\x03\x04` (`0x50 0x4B 0x03 0x04`).
   - **Explicit rejections (`400`, `reason: 'unsupported-file-type'`):** Legacy OLE2 `.doc` (`0xD0 0xCF 0x11 0xE0`), plain text, RTF, HTML, executables, empty buffers (`byteLength === 0`), or any other signature.
2. **Pure-Buffer ZIP Central Directory guard (`inspectDocxArchive`, zero extra npm dependencies):**
   - Scans from the end of the buffer for the End of Central Directory (EOCD) signature (`0x06054b50`), validates single-disk layout (`diskNumber === 0`, `centralDirDisk === 0`) and valid Central Directory bounds.
   - Walks every Central Directory header (`0x02014b50`) **before `mammoth` decompresses anything**:
     - Rejects malformed/truncated headers or ZIP64 overflow (`400`, `reason: 'unsafe-archive'`).
     - Enforces **max 200 entries** (`CV_MAX_DOCX_ENTRIES = 200`).
     - Enforces **max 25 MB total uncompressed size** (`CV_MAX_DOCX_UNCOMPRESSED_BYTES = 25 * 1024 * 1024`).
     - Enforces **max 100:1 compression ratio** on any entry with uncompressed size `> 10 KB` (blocks single-entry ZIP bombs / CWE-409).
     - Rejects **path traversal** (`..`, leading `/`, backslash `\`) and **nested archive extensions** (`.zip`, `.docx`, `.gz`, `.tar`, `.rar`, `.7z`).
     - Rejects encrypted ZIP entries (general purpose bit flag bit 0 set → `400`, `reason: 'password-protected'`).
     - Tracks whether `word/document.xml` exists: if absent (e.g. an `.xlsx`, `.pptx`, or plain `.zip` renamed to `.docx`), rejects with `400`, `reason: 'unsupported-file-type'`.

### Layer 3: Layout-Aware Text Extraction (`server/utils/cv/extractText.ts`)

- **Word (`.docx`):**
  - Uses `mammoth.extractRawText({ buffer })` (`mammoth` npm package, pure JS, built-in TypeScript types).
  - Normalises CRLF/CR line endings and collapses excess blank lines.
- **PDF (`.pdf`) via `pdfjs-dist` on Nitro / Vercel Node 24:**
  - Imports from `pdfjs-dist/legacy/build/pdf.mjs` (the legacy ESM build avoids browser-only DOM globals like `DOMMatrix` / `Path2D` during headless text extraction).
  - **Worker configuration on Nitro/Vercel (verified in pre-flight 1.2, `pdfjs-dist` 6.5.438):** in Node, `pdfjs` runs its worker on the main thread and loads it with a dynamic `import(GlobalWorkerOptions.workerSrc)`. Vercel's file tracing cannot follow that, so a `NITRO_PRESET=vercel` build copies `pdf.mjs` but not `pdf.worker.mjs`, and every PDF upload would fail in production. Fix: `extractText.ts` statically imports `pdfjs-dist/legacy/build/pdf.worker.mjs` and sets `globalThis.pdfjsWorker` to it, which `pdfjs` checks before the dynamic import. With that, both the Vercel trace and `.output/server/node_modules` include the worker, and a built `node .output/server/index.mjs` extracted a real PDF and `.docx`. No `nuxt.config.ts` change is needed. Also verified: `getTextContent()` returns whitespace-only items that span the gutter (e.g. `' '`, 282pt wide), so gutter detection drops items whose `str` is only whitespace.
  - Calls `getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, disableFontFace: true, verbosity: 0 })`:
    - No code evaluation: `pdfjs-dist` 6 removed its eval path and with it the `isEvalSupported` option (verified in the installed 6.5.438 build), and PDF scripting stays off unless `enableScripting: true` is passed.
    - Immediately checks `pdfDocument.numPages > CV_MAX_PDF_PAGES` (`10`) → throws `400` (`reason: 'too-many-pages'`).
    - Catches `PasswordException` → throws `400` (`reason: 'password-protected'`).
  - **Two-column / sidebar layout algorithm (`extractPdfPageLines`, pure function testable independently of PDF binary decoding):**
    1. Filter `page.getTextContent().items` to `TextItem`s with non-empty `str`; read `x = item.transform[4]`, `y = item.transform[5]`, `width = item.width`, `height = Math.abs(item.height || item.transform[3] || 10)`, convert to top-down `top = pageHeight - y`.
    2. **Gutter detection:** Project body items' horizontal intervals `[x, x + width]` onto `[0, pageWidth]`. Search within `[0.20 * pageWidth, 0.80 * pageWidth]` for the widest empty vertical gutter (`>= 0.03 * pageWidth`) that splits body items into left and right groups where:
       - At least **50% of body lines** stay strictly on one side of the gutter (does not split single-column pages that merely have right-aligned dates on 2–3 role headers while full-width bullet lines cross the middle).
       - Both left and right columns contain at least **3 distinct text lines** spanning vertically (prevents misclassifying a short right-aligned header or page number as a column).
    3. Any items strictly above the first split-column line whose span crosses the gutter are kept as a **full-width top header** (so a banner name stays on line 1).
    4. Within each column (left column first, then right column), group items into lines within `y`-tolerance (`0.5 * medianHeight`), sort left-to-right by `x`, join adjacent tokens with a space when horizontal gap exceeds a space threshold, and insert paragraph breaks on larger vertical gaps.
    5. Join pages with an internal non-printable sentinel `\u000C` (form-feed / page break) so `employers.ts` knows exact page-break boundaries. The markers stay in the `strippedText` the upload returns: the upload step saves nothing, so the client's copy is the only copy, and `confirm.post.ts` needs the markers to carry an employer across a page break. Confirm turns them into `\n\n` only after `applyEmployerChoice`. The UI shows a marker as a blank line, sends the text back unchanged for `keep` / `remove_for_me`, and gives `remove_myself` a marker-free copy to edit (no detection runs in that mode).
- **Post-extraction caps & timeout:**
  - Enforces **10-second processing timeout** (`CV_PARSE_TIMEOUT_MS = 10_000`) around extraction (calling `loadingTask.destroy()` on timeout and throwing `503` with `data: { reason: 'processing-timeout' }`, opaque `statusMessage: 'Could not process this file in time.'`). This is a `Promise.race`: `pdfjs-dist` runs on the main thread in Node, so the timeout fires only between async steps, not during one long synchronous step. The 10-page cap and 4 MB cap bound that work; it is not a hard CPU limit.
  - Enforces **minimum length** (`< 50` non-whitespace characters → `400`, `reason: 'no-extractable-text'`, catching scanned/image-only PDFs) and **maximum length** (`> 150,000` characters → `400`, `reason: 'text-too-long'`, defending against spoofed ZIP Central Directory uncompressed-size headers).

### Layer 4: Deterministic Personal-Details Stripping (`server/utils/cv/stripPersonalDetails.ts`)

Pure, deterministic functions verified against every fake CV in `docs/user-login-feature/cv-model-test-pack.md`:

1. **`stripContactDetails(text)`:**
   - **Emails:** `/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi` (CVs 1–19).
   - **Phone numbers:** UK mobile/landline (`+44`, `0044`, `07xxx`, `01xxx`, `02x`, optional `(0)`, spaces/hyphens) and international `+` phone numbers (CVs 1–19 `07700 900xxx`). Guarded so date ranges like `2018 - 2023` or salary figures like `£45,000` are never matched.
   - **Full UK postcodes:** `/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/gi` (CV 1 `LS6 2AB`, CV 2 `M14 5RT`, CV 4 `B23 6QP`).
   - **Outward UK postcodes on contact/header lines** (lines containing stripped contact details, location delimiters `|`/`•`/`·`/`//`, or within the top 6 lines): `/\b(?:[A-Z]{1,2}\d[A-Z\d]?)\b/g` validated against UK postcode area prefixes (CV 3 `BS5`, CV 5 `BN1`, CV 6 `LE2`, CV 7 `CF14`, CV 8 `SE15`, CV 9 `DN4`, CV 10 `G41`, CV 11 `NG7`, CV 12 `BT9`, CV 13 `EH6`, CV 14 `RG1`, CV 15 `CB4`, CV 16 `RG4`, CV 17 `MK9`, CV 18 `BA1`, CV 19 `PL2`). Never matches `BS 7671` (CV 3 — space before 4 digits) or `PL-300` (CV 11 — hyphen before 3 digits).
   - **Street addresses:** House/flat number + street name + UK street suffix (`Road`, `Rd`, `Street`, `St`, `Avenue`, `Ave`, `Lane`, `Ln`, `Drive`, `Dr`, `Close`, `Cl`, `Way`, `Court`, `Ct`, `Place`, `Pl`, `Crescent`, `Gardens`, `Terrace`, `Square`, `Grove`, `Mews`, `Walk`, `Row`, `Hill`, `Park`) — strips `12 Fernhill Road` in **CV 4** while leaving `The Lanes Bistro` in **CV 5** untouched (no leading street number).
   - **Whole links (including protocol-less and bare personal domains — Lessons from CV 20):**
     - Protocol URLs: `https?://[^\s<>)"']+` and `www\.[^\s<>)"']+`.
     - Protocol-less profile/portfolio URLs: `(?:linkedin\.com|github\.com|gitlab\.com|behance\.net|dribbble\.com|twitter\.com|x\.com|medium\.com|linktr\.ee|notion\.site|stackoverflow\.com|instagram\.com|facebook\.com|youtube\.com)\/[^\s|,;)"']+` (**CV 2** `linkedin.com/in/priyashah-fake`, **CV 5** `github.com/tomfletcher-fake`, **CV 18** `behance.net/elliemorgan-fake`).
     - Bare personal domains: `\b[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|co\.uk|org\.uk|uk|org|net|dev|io|me|app|design|studio|tech|ai|xyz|info|site|online|portfolio|page|cc)(?:\/[^\s|,;)"']*)?\b` (**CV 15** `arjunpatel-fake.dev`), applied **only on contact/header lines** (the same line rule as outward postcodes below). In body text the endings `net`, `io`, `ai`, `app` and `dev` are also technology names, so `ASP.NET`, `Socket.io` or `Next.app` in a skills list must survive; `.js` is excluded everywhere so `Node.js` (**CV 5**) is never touched. Protocol URLs, `www.` URLs and the profile-site patterns above apply everywhere.
   - **Separator cleanup:** Tidies orphaned separators (`|`, `•`, `·`, `//`, `/`, trailing commas/dashes) left behind on stripped contact lines without collapsing meaningful content lines.
2. **`proposeCandidateName(text)` (Core Engine Step 1 trimming rules):**
   - Takes the first non-empty line (skipping generic titles like `CURRICULUM VITAE` or `CV`).
   - Trims in strict order:
     1. Cut at any run of **3 or more spaces** (`\s{3,}.*$`) — **CV 11**: `MEI LIN                                   CONTACT` → `"MEI LIN"`.
     2. Cut at any **spaced title separator** (`\s+[-–—|•·]\s+.*$`) — **CV 5**: `Tom Fletcher - Junior Web Developer` → `"Tom Fletcher"`; **CV 18**: `Ellie Morgan — Graphic Designer` → `"Ellie Morgan"`. Requires whitespace on both sides so hyphenated names like `Anne-Marie Smith` stay whole.
     3. Strip trailing **post-nominal credentials** (iteratively from the right against a curated UK post-nominal set: `BSc`, `BA`, `MSc`, `MA`, `MEng`, `BEng`, `PhD`, `LLB`, `MBA`, `Hons`, `PGCE`, `QTS`, `ACA`, `ACCA`, `CIMA`, `AAT`, `CIPD`, `MCIOB`, `FCIOB`, `CEng`, `IEng`, `MRICS`, `FRICS`, `RN`, `RMN`, `RGN`, `MBBS`, `BDS`, `MRCGP`, `FRCS`, `FHEA`, `CMgr`, `DipPFS`, `CFA`) — **CV 7** (`Daniel Hughes BSc PGCE QTS` → `"Daniel Hughes"`), **CV 8** (`Grace Mensah RN` → `"Grace Mensah"`), **CV 10** (`RICHARD ALLEN MCIOB` → `"RICHARD ALLEN"`), **CV 16** (`Elizabeth Ward ACA` → `"Elizabeth Ward"`).
   - Sanity check: returns `null` if the remaining candidate string is empty, contains digits, or has > 5 words (so a prose-only first line doesn't propose a whole sentence).
3. **`replaceCandidateName(text, confirmedName)`:**
   - Fixed replacement token: **`[Candidate]`** (never the user's display name, per Step 1).
   - Escapes regex special characters in `confirmedName`.
   - Pass 1: replaces the full confirmed name as a whole-word, case-insensitive match (`(?<![A-Za-z0-9'-])<fullName>(?![A-Za-z0-9'-])`).
   - Pass 2: splits `confirmedName` into individual parts (keeping hyphenated given names intact AND checking components ≥ 3 characters), skips any part whose lowercase value is in `COMMON_NAME_WORDS` (curated guard set including `ward` **CV 16**, `mark` **CV 19**, `black` **CV 10**, `grace` **CV 8**, `turner` **CV 14**, `parker` **CV 9**, plus other common English/CV words like `brown`, `white`, `green`, `cook`, `baker`, `smith`, `mason`, `taylor`, `lane`, `hill`, `wood`, `hall`, `king`, `young`, `long`, `grant`, `may`, `march`, `june`, `read`, `reed`, `cash`, `price`, `field`, `ford`, `banks`, `wells`, `west`, `north`, `south`, `east`, `day`, `lead`, `care`, `home`, `shop`, `work`, `team`, `bank`, `fold`, `loop`, `bright`, `swift`, `summer`, `winter`, `spring`, `autumn`), and replaces remaining non-common parts as whole words with `[Candidate]`.

### Layer 5: Employer Detection, Page-Break Carry & Reversible Placeholders (`server/utils/cv/employers.ts`, `shared/utils/cvUpload.ts`)

- **`detectEmployers(textWithPageBreaks)`:**
  - Scans lines within experience/career sections (and structured role lines across the document when headings are non-standard, as in **CV 14** `"My journey so far"` and **CV 13** `"Kitchen career"`):
    - Recognises structured UK role-header patterns:
      - `Role, Employer, Date` / `Role - Employer - Date` / `Role | Employer | Date` / `Role — Employer — Date` (CVs 1, 2, 5, 6, 7, 10, 12, 13, 15, 16, 18, 19)
      - `Employer - Role (Date)` (CV 4 `Oakview Care Home - Senior Care Assistant`)
      - `Date   Role, Employer` (CV 3 `09/2022 - Present   Apprentice Electrician, Sparkline Electrical Ltd`)
      - `Role at Employer, Date` (CV 14 `HR Advisor at Arlo Retail Group`)
      - Multi-line role header (`Role\nEmployer • Date` or `Role\nEmployer\nDate` — CV 8 `Kingsmere Hospital NHS Trust`, CV 11 `Riverside Energy` / `Clearpath Insurance`)
    - Filters out non-employer tokens (dates, `Present`, `Self-employed`, `Freelance`, `Career break`, locations alone, degree/qualification titles, education universities under Education headings unless also listed as an employer like `University of Manchester` Student Ambassador in **CV 2**).
    - **Page-break carry-forward (Lessons from CV 20):** Tracks `lastEmployer` as lines are walked across `\u000C` page-break boundaries. When a role heading immediately following a page break has a job title and date range but no employer heading of its own, it inherits `lastEmployer` and records the carried attribution (and annotates the continuation line if needed, e.g. `Role — Employer N, Date`, when replacing employers so 2b's AI sees the employer explicitly).
    - **Deduplication:** Normalises case/whitespace when deduplicating so internal promotions (**CV 4** `Oakview Care Home`, **CV 8** `Kingsmere Hospital NHS Trust`, **CV 10** `Caledon Construction Ltd`, **CV 12** `Ulster Northern Bank`, **CV 13** `The Shore Kitchen`, **CV 16** `Thamesford Manufacturing Ltd`, **CV 18** `Fold Studio`, **CV 19** `Royal Navy`) reuse the same `Employer N` placeholder.
- **`applyEmployerChoice(textWithPageBreaks, mode, options)`:**
  - `keep`: strips `\u000C`, returns `{ anonymisedText, employerMap: {} }`.
  - `remove_myself`: uses the user's edited, marker-free text (re-running `stripContactDetails` and `replaceCandidateName` server-side as defence in depth), returns `{ anonymisedText, employerMap: {} }`.
  - `remove_for_me`: replaces every detected employer (longest names first to prevent partial-prefix collisions, whole-word/boundary matched, case-insensitive) with `Employer 1`, `Employer 2`, …, strips `\u000C`, and returns `{ anonymisedText, employerMap: { 'Employer 1': '...', ... } }`.
- **`restoreEmployerPlaceholders(input, employerMap)` (`shared/utils/cvUpload.ts`):**
  - Pure helper replacing placeholder keys longest-first (so `Employer 10` is swapped before `Employer 1`) in a string (or recursively across structured CV strings in 2b). Unit-tested in 2a so 2b reuses it directly. In 2a the mapping is only shown on the preview screen; nothing keeps it.

### Layer 6: No CV Storage in 2a (Josh, 2026-12-15)

- `confirm.post.ts` returns `{ anonymisedText, employerMode, employerMap }` for the preview screen and saves none of it. There is no `server/utils/cv/store.ts`, no `GET /api/account/cv`, and no `consumer_accounts/{uid}/cv_uploads` subcollection, so `firestore.rules`, `tests/firestore.spec.ts` and `deleteConsumerAccount` need no change.
- The only write in the whole flow is an optional `payDataConsent` / `payDataConsentAt` change on `consumer_accounts/{uid}` (the same field and timestamp rule as 1b's profile).
- 2b decides what to save once there is a structured result (the spec: "We keep only that data and delete the file").

### Layer 7: Server API Routes (`server/api/account/cv/`)

All routes use `defineConsumerHandler`, call `requireConsumerAccountsEnabled()` first, apply `limitConsumerByIp`, and verify the Firebase ID token via `requireConsumer(event)` (`CODE_STANDARDS.md` §7):

- **`POST /api/account/cv/upload` (`server/api/account/cv/upload.post.ts`):**
  - `requireConsumerAccountsEnabled()` → `limitConsumerByIp(event, 'cvUpload')` (10/min per IP) → `requireConsumer(event)` → per-uid rate limit (`uid:cv-upload:${uid}`, 10 per 15 min via `checkRateLimit`).
  - Pre-checks `Content-Length` (`> 4.25 MB` → `413` `reason: 'file-too-large'`).
  - Reads multipart `file` via `readMultipartFormData(event)` → validates size ≤ 4 MB, content magic bytes, ZIP guard / PDF limits → extracts text in memory → strips contact details → proposes candidate name → detects employers → zeroes & discards buffer in `finally`.
  - Returns `200`: `{ strippedText, proposedName, detectedEmployers, pageCount }`, where `strippedText` keeps the `\u000C` page-break markers (Layer 3, step 5). Zero Firestore writes.
- **`POST /api/account/cv/confirm` (`server/api/account/cv/confirm.post.ts`):**
  - `requireConsumerAccountsEnabled()` → `limitConsumerByIp(event, 'cvConfirm')` (20/min per IP) → `requireConsumer(event)`.
  - Validates JSON body `{ text, candidateName, employerMode, editedText?, aiConsent, payDataConsent? }`:
    - Checks `text` / `editedText` length (`50..150,000`), validates `employerMode` (`'keep' | 'remove_myself' | 'remove_for_me'`), requires `aiConsent === true` (otherwise `400`, `reason: 'ai-consent-required'`).
    - Re-runs `stripContactDetails`, `replaceCandidateName(text, candidateName)`, and `applyEmployerChoice` server-side on the marker-bearing `text` (never trusting client stripping), then turns markers into `\n\n`.
    - If `payDataConsent` boolean is supplied and differs from stored `consumer_accounts/{uid}.payDataConsent`, updates `payDataConsent` and `payDataConsentAt` on `consumer_accounts/{uid}` using the same timestamp rule as 1b. No other write.
  - Returns `200`: `{ anonymisedText, employerMode, employerMap }`.

### Layer 8: Client Composable, UI Components, Pages & Privacy Policy

- **`app/composables/useCvUpload.ts`:**
  - Uses `useCurrentUser()` for reactivity and `useFirebaseAuth()?.authStateReady()` only before `getIdToken()` (`CODE_STANDARDS.md` §3).
  - Exposes `uploadCv(file)` (client pre-checks `file.size > CV_MAX_FILE_BYTES`, sends `FormData` with `Authorization: Bearer <token>` to `POST /api/account/cv/upload`), `confirmCv(payload)` (`POST /api/account/cv/confirm`), and `errorMessage(error)` mapping every structured `reason` and HTTP status (`400`, `401`, `413`, `429`, `503`) to translated i18n strings.
- **Components:**
  - `app/components/Account/CvHowItWorksModal.vue`: wraps `ModalGeneric`, displays the detailed explanation of what is stripped, how `[Candidate]` and employer placeholders work, and that files are deleted immediately (`[JOSH_WORDING]` placeholder body).
  - `app/components/Account/CvUpload.vue`: multi-step flow:
    1. **Upload step:** Displays the exact agreed notice above the upload button (`"We remove your personal details before an AI reads your CV, and delete the file straight after."` + `"How this works"` button opening `CvHowItWorksModal`), file picker / dropzone (`accept=".docx,.pdf"`), 4 MB limit hint, required AI-consent checkbox (`"I agree to an AI reading my anonymised CV."`; Confirm stays disabled until it is ticked), and visually separate optional pay-data checkbox (`"Optional"` badge, `"Add my anonymised data to help others check their pay."`, unticked by default unless the user already opted in on their profile).
    2. **Review & employer choice step:** Shows the name check (`"We found '<name>' at the top of your CV. We'll replace it with your display name"`) with editable input to correct/clear the name; shows the three-way employer choice (`Keep them` / `Remove them myself` with editable textarea / `Remove them for me` with detected employers list and prose/summary caveat); Confirm button calls `confirmCv`.
    3. **Anonymised preview step (end of 2a):** Displays the exact anonymised text (`[Candidate]`, `Employer N`), summary of what was stripped/mapped (when `remove_for_me` is selected, shows the placeholder key), a button to upload a different file, and a clear note that no AI reads the CV yet and nothing from it is saved.
- **Pages:**
  - `app/pages/account/cv.vue`: `definePageMeta({ country: 'uk', middleware: ['consumer-enabled', 'consumer'] })`, `useSeoMeta({ title: ..., robots: 'noindex, nofollow' })`, default layout (zero `$siteBrand` branching, `CODE_STANDARDS.md` §4).
  - `app/pages/account/index.vue`: adds a clean `"Your CV"` card linking to `/account/cv` (shown once `profile.displayName !== null`). Note: 3a will add the `"Enter manually"` option beside Upload CV once the confirm form exists.
- **Privacy policy (`app/pages/privacy-policy.vue` & `i18n/locales/*/privacy-policy.json`):**
  - Renders `privacy-policy.consumers.body.4` inside the existing `v-if="consumerAccountsEnabled"` Section 7 block (so zero draft text ever renders in live production while the switch is off). Section 3 (`PROCESSORS`) stays unchanged until 2b chooses and names the AI provider.

## Decisions

### D1. Two-step API (`POST /api/account/cv/upload` → `POST /api/account/cv/confirm`) with zero binary file persistence

- **Decision:** Extract & contact-strip the uploaded binary in memory during `upload.post.ts`, zero and discard the `Buffer` before returning, then apply user-confirmed name correction and employer choice in `confirm.post.ts`.
- **Rationale:** The user must review the proposed real name and choose Keep / Remove myself / Remove for me _after_ we read the file. Keeping extraction stateless and discarding the binary immediately guarantees zero raw files ever touch disk, Cloud Storage, or Firestore — even if the user abandons mid-flow. Re-running PII + `[Candidate]` stripping inside `confirm.post.ts` also guarantees the server never trusts client-edited text to be PII-free.
- **Alternative rejected:** Storing the uploaded file temporarily in Firebase Storage or `/tmp` between Step 1 and Step 2. Violates the spec's "never keep files" promise and would require opening `storage.rules` (currently locked down after audit C3) plus a cleanup cron.

### D2. 4 MB upload cap (below Vercel's 4.5 MB platform ceiling)

- **Decision:** Enforce `CV_MAX_FILE_BYTES = 4 * 1024 * 1024` (4 MB) on both client and server, with a `4.25 MB` `Content-Length` pre-check and HTTP `413` mapping in `useCvUpload`.
- **Rationale:** Vercel Functions reject request bodies above 4.5 MB at the platform edge before Nitro runs. 4 MB gives generous room for any real Word/PDF CV while leaving ~500 KB for multipart overhead so normal oversized uploads get our own structured `413` response, and anything > 4.5 MB still maps cleanly to the same translated UI error.

### D3. Pure-Buffer ZIP Central Directory guard before `mammoth` + `pdfjs-dist/legacy/build/pdf.mjs`

- **Decision:** Validate `.docx` archives by parsing the ZIP EOCD and Central Directory directly on the `Buffer` before invoking `mammoth.extractRawText({ buffer })`, and use `pdfjs-dist/legacy/build/pdf.mjs` with no code evaluation (`pdfjs-dist` 6), 10-page cap, and 10s timeout for PDFs.
- **Rationale:** `mammoth` does not enforce uncompressed size limits or entry caps; inspecting the Central Directory directly requires zero extra dependencies, verifies `word/document.xml` (rejecting `.xlsx`/`.zip` masquerading as `.docx`), and blocks ZIP bombs before decompression. Using `pdfjs-dist`'s legacy ESM build matches Node 24 serverless without canvas/DOM crashes (exact Nitro/Vercel worker bundling verified in Pre-flight Task 1.1 before implementing `extractText.ts`).
- **Alternative rejected:** Adding a third-party ZIP security dependency (`yauzl`/`zipcage`) — unnecessary runtime dependency for a ~90-line, thoroughly unit-tested Central Directory parser; or `unpdf` — the build spec explicitly specifies `pdfjs-dist` with `x`/`y` item positions for two-column extraction.

### D4. Gutter-based two-column PDF extraction with right-aligned-date protection

- **Decision:** Detect two-column layouts per page via horizontal interval projection searching for a vertical gutter between 20% and 80% of page width where ≥ 50% of body lines stay on one side and both columns have ≥ 3 vertical lines, keeping full-width top headers above the split.
- **Rationale:** Solves **CV 11** (Mei Lin sidebar) and **CV 18** (two-column template) deterministically without splitting standard single-column CVs that right-align date ranges on role header lines.

### D5. No saved draft in 2a (Josh, 2026-12-15)

- **Decision:** `confirm.post.ts` returns the anonymised text and employer mapping for the preview and saves nothing from the CV.
- **Rationale:** The spec keeps only the structured result and deletes the file; a saved draft of anonymised text isn't in it. A 24-hour draft would also have needed a real expiry (a Firestore TTL policy or a cron), because deleting it only when read lets an abandoned draft live forever. 2b decides what to save.
- **Consequence:** the page-break markers must survive the round trip through the client (Layer 3, step 5), since the server keeps no copy between upload and confirm.

### D6. AI consent required from 2a (Josh, 2026-12-15)

- **Decision:** The required `"I agree to an AI reading my anonymised CV."` checkbox is built in 2a, and `confirm.post.ts` rejects a confirm without `aiConsent === true`.
- **Rationale:** Satisfies Build order 2a ("user notice") with the exact Step 1 copy while staying invisible in production behind `consumerAccountsEnabled` until launch.

### D7. `privacy-policy.consumers.body.4` behind `consumerAccountsEnabled`; Section 3 unchanged until 2b

- **Decision:** Add a single `[JOSH_WORDING]` paragraph to Section 7 of `privacy-policy.json` (rendered only while `consumerAccountsEnabled` is `true`) and leave Section 3 (`PROCESSORS`) unchanged.
- **Rationale:** `mammoth` and `pdfjs-dist` execute strictly inside our own Vercel serverless function (already listed in Section 3); no AI processor exists until 2b.

## Risks / Trade-offs

- **`pdfjs-dist` worker bundling on Vercel / Nitro (`Cannot find module './pdf.worker.mjs'`):** `pdfjs-dist` v5's worker resolution behaves differently under `vitest`/`nuxt dev` vs. a compiled Nitro production build (`pnpm build`). **Mitigation:** Pre-flight Task 1.1 builds with `pnpm build` and runs a real PDF extraction against the built server output before writing the rest of the pipeline, locking in the exact `GlobalWorkerOptions.workerSrc` / `nitro.externals` setup.
- **Spoofed ZIP Central Directory headers:** A crafted ZIP can under-declare `uncompressedSize` in the Central Directory so it passes the 25 MB header check before inflating larger text. **Mitigation:** Combine the Central Directory check with the 10-second processing timeout and the 150,000-character post-extraction text ceiling (plus Vercel's per-invocation memory cap).
- **Bare-domain stripping vs technology names:** `ASP.NET`, `Socket.io` and similar look like bare domains. **Mitigation:** bare-domain matching runs only on contact/header lines (Layer 4), with unit tests that body-text technology names survive.
- **Heuristic employer detection limitations:** Prose-only CVs (**CV 9**, **CV 17**) and one-line summaries (**CV 16** `"audit and management accounting roles at Hartley & Co and Pennington Foods"`) cannot be 100% matched by deterministic rules alone. **Mitigation:** As required by Core Engine Step 1, the `"Remove them for me"` option explicitly warns that rules can miss prose-only roles and one-line summaries, displays the detected list/preview so the user can inspect it, and offers `"Remove them myself"` right beside it for full manual control.
- **Hard stop before 2b:** After 2a merges, **stop** — do not pick a model or start 2b until the model test harness has run on `cv-model-test-pack.md` + CV 20 and Josh has confirmed the three AI depth models and credit prices in writing.

## Implementation Notes (2a build, 2026-12-15)

Where the build departs from the layers above, and why:

- **`pdfjs-dist` 6.5.438, not v5.** It has no `isEvalSupported` option (no eval path at all), so none is passed. In Node it loads its worker with a dynamic import that Vercel's tracing drops; `extractText.ts` imports the worker statically and sets `globalThis.pdfjsWorker` (pre-flight 1.2). Its type lives in `shared/types/pdfjs-worker.d.ts`, the one place every TypeScript project picks up.
- **pdfjs's copy of the bytes can't be zeroed.** `getDocument` takes over (detaches) the array it is given, and `destroy()` releases it. `readCvFile` zeroes the upload's own buffer, and its copy only if pdfjs never took it.
- **Layout code in its own file.** `extractPdfPageLines` lives in `server/utils/cv/pdfLayout.ts`, tested on positioned items. `extractText.failures.spec.ts` fakes pdfjs for the cases a generated file can't produce (encrypted PDF, timeout).
- **Column check.** Instead of "50% of body lines on one side", each column needs 3+ lines and the smaller one at least 10% of the text, so right-aligned dates (little text) never become a column. A header may cross the gutter if it sits in the top quarter of the page (at most 6 lines).
- **Contact block, not "top 6 lines".** Outward postcodes, bare domains and street addresses are removed from the lines that held an email, phone, link or full postcode, plus two lines either side. Read column by column, CV 11's `Nottingham NG7` sits in the sidebar, far from the top; a top-6 rule would also strip things like `B2B` from a job title.
- **Name parts of 2+ characters, not 3+.** A three-character minimum would leave short surnames such as Li, Ng or Wu in the text. Instead `COMMON_NAME_WORDS` also holds the two-letter English words, the titles Mr/Ms/Dr and short CV acronyms (AI, HR, IT, UX…), so a part like `Do` or `He` is only replaced inside the full name (review run 2).
- **The name is proposed from the raw text**, before stripping, so the three-space gap on CV 11's name line survives.
- **Word files have no page count:** `pageCount` is `null` for a `.docx`, and carrying an employer across a page break only happens for PDFs.
- **Carry only into the same section.** The carry applies only to the first line of a page when that page continues the Experience section. A heading, or a line from another section, ends it, so a page 2 that starts `Experience (continued)` doesn't carry; a missed carry leaves a line without the placeholder, a wrong one names the wrong employer. A line that names an employer with `at`, even one already found, never carries (review run 3).
- **Per-user upload limit** is `limitConsumerByUser` in `server/utils/consumer/account.ts` (key `uid:consumer-cvUpload:<uid>`, 10 per 15 minutes), next to the per-IP limiter.
- **The AI tick comes before the upload:** Upload stays disabled until a file is chosen and the required box is ticked, since the notice and consent sit on the upload step. Confirm still sends `aiConsent: true` and the server still requires it.
- **Error shape** for every CV refusal comes from `cvError(reason)` in `server/utils/cv/errors.ts`: an opaque message and the `reason` the page translates.
