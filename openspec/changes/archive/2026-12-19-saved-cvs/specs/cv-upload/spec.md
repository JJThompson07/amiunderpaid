## MODIFIED Requirements

### Requirement: Feature switch and UK-only route gating for CV upload

All CV pages (`/account/cv`, `/account/cvs`) and API endpoints (`/api/account/cv`, `/api/account/cv/**`) MUST remain behind the `consumerAccountsEnabled` feature switch (`server/middleware/consumer-account-gate.ts`, `app/middleware/consumer-enabled.ts`, and `requireConsumerAccountsEnabled()` called first in every handler), MUST be served only on the UK consumer host (`www.amiunderpaid.co.uk`, with `www.amiunderpaid.com/account/*` redirecting to `.co.uk` via existing `/account/*` edge rules), and MUST require a signed-in consumer (`app/middleware/consumer.ts` on pages; `requireConsumer(event)` + `limitConsumerByIp` + `defineConsumerHandler` on every API route).

#### Scenario: CV routes return 404 when the feature switch is off

- **WHEN** `consumerAccountsEnabled` is `false` and a client requests `/account/cv`, `/account/cvs`, `GET /api/account/cv`, `POST /api/account/cv`, `PATCH /api/account/cv/:id`, `DELETE /api/account/cv/:id`, `POST /api/account/cv/upload`, or `POST /api/account/cv/confirm`
- **THEN** the server responds with HTTP 404 and an opaque error message without reading multipart data, invoking parsers, or accessing Firestore

#### Scenario: Signed-out user is redirected from /account/cv

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-out visitor opens `/account/cv`
- **THEN** they are redirected to `/account/login?redirect=/account/cv` without rendering the upload page

#### Scenario: Signed-out user is redirected from /account/cvs

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-out visitor opens `/account/cvs`
- **THEN** they are redirected to `/account/login?redirect=/account/cvs` without rendering the saved CVs page

#### Scenario: Unauthenticated API request is rejected

- **WHEN** `consumerAccountsEnabled` is `true` and a client calls any `/api/account/cv` or `/api/account/cv/**` endpoint without a valid Firebase Bearer ID token
- **THEN** the server responds with HTTP 401 and an opaque error message

### Requirement: Word (.docx) and PDF upload with content-based validation, size and safety caps, and immediate deletion

The upload endpoint (`POST /api/account/cv/upload`) SHALL first verify that the signed-in user currently has fewer than 10 saved CVs (`CV_MAX_SAVED`, responding with HTTP 409 `reason: 'cv-limit-reached'` before reading multipart data when 10 already exist), and SHALL accept only Word (`.docx`) and PDF (`.pdf`) files up to 4 MB (`4,194,304` bytes, fitting safely inside Vercel's 4.5 MB function body limit). File type MUST be verified by content (PDF `%PDF-` magic bytes; `.docx` ZIP `PK\x03\x04` signature plus `word/document.xml` in the ZIP Central Directory), never by filename extension or `Content-Type` header. Before full extraction, `.docx` archives MUST pass a ZIP Central Directory safety check (at most 200 entries, at most 25 MB total uncompressed size, compression ratio at most 100:1 on entries over 10 KB, no nested archive files, and no path traversal entries), and PDFs MUST be checked for at most 10 pages with no code evaluation or PDF scripting. Extraction MUST enforce a 10-second processing timeout, reject password-protected/encrypted files, reject image-only or empty files producing fewer than 50 non-whitespace characters, and reject extracted text exceeding 150,000 characters.

The uploaded file MUST exist only in ephemeral in-memory request buffers during processing and MUST NEVER be written to disk, Firebase Storage, or Firestore. Its memory buffer and parser document handles MUST be released and zeroed before the handler returns (including on errors). Every error response MUST be opaque (`CODE_STANDARDS.md` §9.3–§9.4), carrying a structured machine-readable `reason` so the UI displays a clear translated explanation. Photos and scanned CVs are not read yet. The translated messages for `unsupported-file-type` and `no-extractable-text` MUST say so, and MUST say that support for photos and scans is coming.

#### Scenario: File larger than 4 MB is rejected

- **WHEN** a user selects or uploads a file larger than 4 MB
- **THEN** the client rejects it before uploading (and if sent directly, the server or platform returns HTTP 413), and the UI displays the translated file-too-large message

#### Scenario: Disguised or unsupported file type is rejected

- **WHEN** a user uploads a legacy `.doc` file, a `.txt` file renamed to `.pdf`, or a `.zip`/`.xlsx` archive without `word/document.xml` renamed to `.docx`
- **THEN** `POST /api/account/cv/upload` responds with HTTP 400 (`reason: 'unsupported-file-type'`) and does not invoke text extraction

#### Scenario: Unsafe .docx archive (ZIP bomb) is rejected before decompression

- **WHEN** a user uploads a `.docx` whose ZIP Central Directory declares more than 25 MB total uncompressed size, more than 200 entries, a compression ratio above 100:1, or a nested archive
- **THEN** `POST /api/account/cv/upload` responds with HTTP 400 (`reason: 'unsafe-archive'`) without decompressing the archive

#### Scenario: PDF over 10 pages or image-only PDF is rejected

- **WHEN** a user uploads an 11-page PDF or a scanned image-only PDF with fewer than 50 extracted non-whitespace characters
- **THEN** `POST /api/account/cv/upload` responds with HTTP 400 (`reason: 'too-many-pages'` or `reason: 'no-extractable-text'`)

#### Scenario: Uploaded file is never stored

- **WHEN** a valid `.docx` or `.pdf` CV is uploaded to `POST /api/account/cv/upload`
- **THEN** no file is written to disk, Firebase Storage, or Firestore, and the raw binary buffer is zeroed and released before the response completes

#### Scenario: A photo or scan is turned away with a "coming soon" note

- **WHEN** a user uploads a PNG or JPG photo of a CV, or a scanned image-only PDF
- **THEN** the UI shows the translated `unsupported-file-type` or `no-extractable-text` message, which asks for the original Word or PDF and says that photos and scans are coming soon

#### Scenario: Upload is refused when 10 CVs are already saved

- **WHEN** a signed-in user already has 10 saved CVs and opens `/account/cv` or calls `POST /api/account/cv/upload`
- **THEN** `/account/cv` displays a clear message telling them to delete a saved CV first (linking to `/account/cvs`), and `POST /api/account/cv/upload` responds with HTTP 409 (`reason: 'cv-limit-reached'`) without reading multipart data or parsing the file

## REMOVED Requirements

### Requirement: Agreed user notice and checkboxes, with nothing from the CV saved

**Reason:** Reversed by Josh on 2026-12-19: users now confirm and save the anonymised CV text (never the uploaded file or contact details) to their account.

## ADDED Requirements

### Requirement: Agreed user notice, checkboxes, and confirming and saving anonymised CVs

The CV upload screen SHALL display the exact agreed notice above the upload button (`"We remove your personal details before an AI reads your CV, and delete the file straight after."` with a `"How this works"` explainer link whose step 5 reflects saving the anonymised CV text rather than discarding it), the required AI-consent checkbox (`"I agree to an AI reading my anonymised CV."`), and the optional pay-data checkbox (`"Add my anonymised data to help others check their pay."`, unticked by default, visually separate, labelled `"Optional"`, syncing to `consumer_accounts/{uid}.payDataConsent`). `POST /api/account/cv/confirm` and `POST /api/account/cv` MUST reject requests without `aiConsent === true` (`400`, `reason: 'ai-consent-required'`). All user-visible text MUST come from i18n files (`en-GB` and `en-US`), with unapproved personal-data/AI/privacy copy marked as `[JOSH_WORDING: …]` placeholders.

After `POST /api/account/cv/confirm` returns the server-anonymised preview (including a suggested job-title CV name when available), `/account/cv` SHALL present a **Confirm and save** step with the anonymised text beside a sticky `"Happy with it?"` panel on desktop (`min-[900px]:`), containing:

- a **CV name** field (editable, max 60 characters, pre-filled from the CV's job title if available or the profile job title);
- a **"Use this CV for my results"** checkbox (ticked by default; if other CVs exist, naming the currently in-use CV it will replace; if no CVs exist yet, the first saved CV is always `"In use"`);
- **Save CV** (persisting via `POST /api/account/cv`) and **Upload a different CV** (returning to upload without saving);
- a lock note explaining that the anonymised text is saved, along with any employer names the user chose to hide from the AI (so they can be put back in results), never the file or contact details, and that it can be deleted at any time or with the account.

Once saved, the anonymised text SHALL collapse into a named card (expandable and collapsible via the CSS Grid `grid-rows-[0fr]` / `grid-rows-[1fr]` pattern) alongside the optional post-save AI read step and a link to `/account/cvs`.

#### Scenario: Confirming prepares a stateless preview before saving

- **WHEN** a user uploads a CV and submits the review step with any employer mode
- **THEN** `POST /api/account/cv/confirm` returns the anonymised text, employer mapping, and suggested title without persisting a saved CV until the user submits the Confirm and save form

#### Scenario: Confirm or save without AI consent is rejected

- **WHEN** `POST /api/account/cv/confirm` or `POST /api/account/cv` is called without `aiConsent: true`
- **THEN** the server responds with HTTP 400 (`reason: 'ai-consent-required'`) and saves no CV

#### Scenario: Saving stores the server-anonymised CV and collapses it into a named card

- **WHEN** a user checks the anonymised preview, edits or keeps the pre-filled CV name (up to 60 chars), leaves `"Use this CV for my results"` ticked, and clicks Save CV
- **THEN** `POST /api/account/cv` re-runs server anonymisation on the original confirm payload, saves the anonymised CV document under `consumer_accounts/{uid}/saved_cvs`, and `/account/cv` collapses the text into a toggleable named card and presents the optional AI read panel

#### Scenario: Agreed notice and checkboxes render with exact copy

- **WHEN** a signed-in UK user with fewer than 10 saved CVs opens `/account/cv` with `consumerAccountsEnabled` enabled
- **THEN** the exact agreed notice above the upload button, the required AI-consent checkbox, and the visually separate optional pay-data checkbox (unticked by default when not previously opted in) are displayed

### Requirement: Saved CV limit, single in-use invariant, and Firestore size cap

Each consumer account SHALL hold at most 10 saved CVs (`CV_MAX_SAVED = 10`) in the server-only sub-collection `consumer_accounts/{uid}/saved_cvs/{cvId}`. The server MUST enforce the 10-CV limit (`409`, `reason: 'cv-limit-reached'`), the 1–60 character trimmed CV name rule (`400`, `reason: 'invalid-cv-name'`), and the `"exactly one CV in use whenever any exist"` invariant inside Firestore transactions:

- The first saved CV MUST always be saved with `inUse: true`.
- Saving a new CV with `inUse: true` or switching another CV via `PATCH /api/account/cv/[id]` `{ inUse: true }` MUST atomically set `inUse: false` on any previously active CV in the same transaction.
- Deleting the currently `inUse` CV via `DELETE /api/account/cv/[id]` MUST atomically set `inUse: true` on the newest remaining saved CV (by `createdAt`) in the same transaction; deleting the last saved CV leaves none in use.
- Stored `anonymisedText` MUST NOT exceed 500 KB UTF-8 bytes and the total serialized `saved_cvs/{cvId}` document (text + `employerMap` + optional `read`) MUST NOT exceed 850 KB (`CV_MAX_DOC_BYTES`), protecting against Firestore's 1 MiB document limit (`400`, `reason: 'text-too-long'`).

#### Scenario: Server rejects saving an 11th CV even under concurrent requests

- **WHEN** a user already has 10 saved CVs and submits `POST /api/account/cv`
- **THEN** the transaction rejects the write with HTTP 409 (`reason: 'cv-limit-reached'`) and the account retains 10 CVs

#### Scenario: Deleting the in-use CV promotes the newest remaining CV

- **WHEN** a user has three saved CVs, deletes the one marked `inUse: true` via `DELETE /api/account/cv/[id]`
- **THEN** the deleted CV is removed and the newest remaining saved CV atomically becomes `inUse: true`

#### Scenario: Oversized saved CV text is rejected before writing to Firestore

- **WHEN** `POST /api/account/cv` receives text whose anonymised UTF-8 byte length or serialized document size exceeds the Firestore safety cap
- **THEN** the server responds with HTTP 400 (`reason: 'text-too-long'`) without writing to Firestore

### Requirement: Saved CVs management view on /account/cvs

`/account/cvs` SHALL display `"N of 10 saved"` and all saved CVs (never using browser `alert`/`confirm`/`prompt` dialogs). On desktop (`min-[900px]:`), `/account/cvs` SHALL show the saved-CV list on the left and a sticky open-CV viewer on the right; below `900px`, tapping a CV SHALL toggle its detail panel inline as a CSS Grid `grid-rows-[0fr]` / `grid-rows-[1fr]` accordion. Each CV SHALL display its saved date, `"AI read · <depth>"` or `"AI not read"`, `"In use"` status, anonymised text, any stored AI read result, and inline actions to:

- set as **"Use for my results"** (`PATCH /api/account/cv/[id]`);
- **Rename** in place (`PATCH /api/account/cv/[id]`, max 60 chars);
- **Delete** with inline confirmation (`DELETE /api/account/cv/[id]`).

When 10 CVs are saved, the `"Upload a CV"` control on `/account/cvs` SHALL display a clear inline message telling the user to delete a CV first.

#### Scenario: Desktop selects into the sticky viewer and mobile toggles the accordion

- **WHEN** a signed-in user with saved CVs opens `/account/cvs` at desktop width (`1280px`) and then at mobile width (`390px`)
- **THEN** desktop shows the list beside the open CV viewer, while mobile expands and collapses the selected CV inline inside the list

#### Scenario: User switches in-use CV, renames in place, and deletes with inline confirmation

- **WHEN** a user clicks `"Use for my results"` on another CV, renames a CV inline, and deletes a CV via the inline confirmation controls
- **THEN** the corresponding `PATCH` and `DELETE` calls update Firestore and the UI updates the `"In use"` badge, CV name, and `"N of 10 saved"` counter without any browser dialog
