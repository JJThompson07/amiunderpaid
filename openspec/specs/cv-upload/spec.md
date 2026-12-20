# cv-upload Specification

## Purpose

Defines the UK-only, switch-gated CV upload: content-checked Word and PDF files read in memory and deleted at once, layout-aware text extraction, deterministic removal of contact details and the confirmed name (`[Candidate]`), the three-way employer-name choice with reversible placeholders, and a stateless preview that saves nothing from the CV.

## Requirements

### Requirement: Feature switch and UK-only route gating for CV upload

All CV pages (`/account/cv`, `/account/cvs`, `/account/profile`) and API endpoints (`/api/account/cv`, `/api/account/cv/**`) MUST remain behind `consumerAccountsEnabled` (`server/middleware/consumer-account-gate.ts`, `app/middleware/consumer-enabled.ts`, `requireConsumerAccountsEnabled()`), MUST serve only `www.amiunderpaid.co.uk` (with `.com/account/*` redirecting to `.co.uk`), and MUST require a signed-in consumer (`app/middleware/consumer.ts`; `requireConsumer`, `limitConsumerByIp`, `defineConsumerHandler`).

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

#### Scenario: Upload page offers manual entry right beside the upload and never hides it

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK consumer opens `/account/cv` (both when under the 10-CV limit and when at the 10-CV limit)
- **THEN** `/account/cv` displays a clear `"Enter manually instead"` link to `/account/profile?mode=manual` right beside the upload flow, requiring no CV file and no AI consent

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

### Requirement: Layout-aware text extraction for Word and two-column PDFs

Text extraction SHALL extract `.docx` text cleanly and SHALL extract `.pdf` text using each text item's `x`/`y` coordinates (`transform[4]` and `transform[5]`) so two-column and sidebar PDFs (such as test-pack **CV 11** Mei Lin and **CV 18** Ellie Morgan in a two-column template) are detected by vertical gutter analysis and read column by column rather than interleaved across columns, while keeping full-width top headers at the top and keeping single-column CVs with right-aligned dates intact. Internal page-break boundaries SHALL be preserved during extraction and in the text the upload returns, so employer carry-forward still works at confirm (the server keeps no copy between the two), and SHALL be stripped from the final anonymised text.

#### Scenario: Two-column PDF is read column by column without interleaving

- **WHEN** a two-column PDF containing **CV 11** (Mei Lin, main experience column on the left and contact/skills/education sidebar on the right) is uploaded
- **THEN** the extracted text reads the left column's roles and bullets continuously without interleaving sidebar items like `"Power BI"` or `"Tableau"` mid-sentence, followed by the sidebar column

#### Scenario: Single-column PDF with right-aligned dates is not misclassified as two columns

- **WHEN** a single-column PDF has job titles aligned left and dates aligned right on role lines, with full-width bullet descriptions below
- **THEN** each role title stays paired with its date on the same line rather than splitting dates into a separate column

### Requirement: Deterministic personal-details stripping, top-of-CV name proposal and common-word guard

Personal-details stripping SHALL deterministically remove:

- email addresses;
- UK and international phone numbers;
- full UK postcodes (e.g. **CV 1** `LS6 2AB`, **CV 2** `M14 5RT`, **CV 4** `B23 6QP`) and contact-line outward postcodes (e.g. **CV 3** `BS5`, **CV 5** `BN1`, **CV 8** `SE15`) without stripping technical standards such as `BS 7671` (**CV 3**);
- street addresses (e.g. **CV 4** `12 Fernhill Road`);
- whole URLs and links, including links with no `https://` protocol and bare personal domains on contact/header lines (e.g. **CV 2** `linkedin.com/in/priyashah-fake`, **CV 5** `github.com/tomfletcher-fake`, **CV 15** `arjunpatel-fake.dev`, **CV 18** `behance.net/elliemorgan-fake`) without stripping technology names such as `Node.js` (**CV 5**), `ASP.NET` or `Socket.io`.

From the top of the CV, the system SHALL propose the candidate's real name after removing:

- anything after a gap of three or more spaces (e.g. **CV 11** `MEI LIN    CONTACT` → `MEI LIN`);
- anything after a title separator with spaces around it (`-`, `—`, `–`, `|`, `•`, `·`), preserving hyphenated names such as `Anne-Marie` (e.g. **CV 5** `Tom Fletcher - Junior Web Developer` → `Tom Fletcher`; **CV 18** `Ellie Morgan — Graphic Designer` → `Ellie Morgan`);
- trailing post-nominal credentials (e.g. **CV 7** `Daniel Hughes BSc PGCE QTS` → `Daniel Hughes`; **CV 8** `Grace Mensah RN` → `Grace Mensah`; **CV 10** `RICHARD ALLEN MCIOB` → `RICHARD ALLEN`; **CV 16** `Elizabeth Ward ACA` → `Elizabeth Ward`).

When the first line left at the top of the CV, after a CV title such as `Curriculum Vitae`, is a section heading made only of heading words (e.g. `Professional Profile`, `Personal Statement`, `Career Summary`, `Contact Details`, `About Me`), the system SHALL propose no name. The review step then shows its no-name message, and the user can type their name if the CV holds one.

The UI SHALL display the proposed name for user confirmation or correction (`"We found '<name>' at the top of your CV. We'll replace it with your display name"`). On confirmation, the server SHALL replace the full name first and then individual name parts as whole words only with the fixed token `[Candidate]` (never the user's display name), guarded by a common-word list so common words such as `Ward` (**CV 16**), `Mark` (**CV 19**), `Black` (**CV 10** `CSCS Black Card`), `Grace` (**CV 8**), `Turner` (**CV 14**), and `Parker` (**CV 9**) are never stripped out of ordinary phrases (e.g. `"surgical ward"` or `"CSCS Black Card"`).

#### Scenario: Post-nominals, spaced separators and sidebar headings are trimmed before name proposal

- **WHEN** **CV 5**, **CV 7**, **CV 8**, **CV 10**, **CV 11**, **CV 16**, or **CV 18** is uploaded
- **THEN** the proposed name is `"Tom Fletcher"`, `"Daniel Hughes"`, `"Grace Mensah"`, `"RICHARD ALLEN"`, `"MEI LIN"`, `"Elizabeth Ward"`, and `"Ellie Morgan"` respectively, and qualifications (`BSc`, `PGCE`, `QTS`, `RN`, `MCIOB`, `ACA`) and job titles remain intact in the CV text

#### Scenario: Hyphenated first name stays whole

- **WHEN** a CV header reads `Anne-Marie Clarke - Senior Analyst`
- **THEN** the proposed name is `"Anne-Marie Clarke"`

#### Scenario: Common-word guard protects ordinary CV words

- **WHEN** **CV 16** (`Elizabeth Ward ACA`) has a synthetic line `"Audited the surgical ward budget"` added, or a synthetic CV for `Liam Black` contains **CV 10**'s line `"SMSTS, CSCS Black Card, First Aid at Work"`
- **THEN** `"Elizabeth Ward"` and `"Elizabeth"` (and `"Liam Black"` and `"Liam"`) are replaced with `[Candidate]`, while `"surgical ward"` and `"CSCS Black Card"` remain untouched

#### Scenario: Links without protocol are stripped while Node.js is preserved

- **WHEN** **CV 2**, **CV 5**, **CV 15**, or **CV 18** is stripped
- **THEN** `linkedin.com/in/priyashah-fake`, `github.com/tomfletcher-fake`, `arjunpatel-fake.dev`, and `behance.net/elliemorgan-fake` are removed, while `Node.js` in **CV 5** remains intact

#### Scenario: Technology names in body text are not treated as domains

- **WHEN** a CV's skills section lists `ASP.NET`, `Socket.io` and `Node.js`
- **THEN** all three remain intact after stripping

#### Scenario: A CV that starts with a section heading gets no proposed name

- **WHEN** a CV with no name starts with `Professional Profile` followed by a paragraph (like the harness's CV 22)
- **THEN** no name is proposed, `Professional Profile` stays in the anonymised text unchanged, and the review step shows the no-name message

### Requirement: Three-way employer-name choice with page-break carry and reversible placeholders

Alongside the name check, the user SHALL choose one of three employer-name options before confirming:

- **Keep them:** employer names remain as written in the anonymised text, and the option text states that employer names go to the AI as written;
- **Remove them myself:** the user edits the contact-and-name-stripped text directly before confirming;
- **Remove them for me:** deterministic rules detect employer names (deduplicating repeated employers across internal promotions, carrying an employer forward across a page break when a following role heading has no employer of its own, reading an undated employer heading above dated role lines, reading an employer that follows the dates on a role line, and giving one placeholder to a heading that names one employer two ways, such as `Old Name / New Name`), replace every occurrence with numbered placeholders (`Employer 1`, `Employer 2`, …), and produce a reversible placeholder-to-employer mapping plus a restore helper for 2b; the option text states that rules can miss prose-only roles or one-line career summaries.

Inside the experience sections, sub-headings within a role (such as `Outline`, `Overview`, `Key Responsibilities`, `Responsibilities`, `Duties`, `Key Achievements`) MUST NOT end the section and MUST NOT be detected as employers.

#### Scenario: Repeated employer across internal promotions receives one placeholder

- **WHEN** **CV 16** (two roles at `Thamesford Manufacturing Ltd`) is confirmed with `remove_for_me`
- **THEN** both occurrences of `Thamesford Manufacturing Ltd` are replaced with the same placeholder (e.g. `Employer 1`), the mapping records `{ "Employer 1": "Thamesford Manufacturing Ltd" }`, and calling the restore helper swaps `Employer 1` back to `Thamesford Manufacturing Ltd`

#### Scenario: Employer carries across a page break

- **WHEN** page 1 ends with a role under `Oakview Care Home` and page 2 starts with a subsequent role heading containing only a title and dates (no employer name)
- **THEN** employer extraction attributes that continuation role to `Oakview Care Home` rather than losing its employer, including when the text the upload returned is sent back unchanged to `POST /api/account/cv/confirm` with `remove_for_me`

#### Scenario: User chooses "Remove them myself"

- **WHEN** the user selects `remove_myself`, manually replaces an employer name in the editable review box, and confirms
- **THEN** the server re-runs PII and `[Candidate]` name stripping on the edited text, stores no employer mapping (`{}`), and returns the user's edited anonymised text

#### Scenario: Employer heading above dated role lines

- **WHEN** an Experience section has `Northwind Systems, Leeds` on its own line, followed by `Lead Developer - NOV 2024 - PRESENT` and later `Front End Lead - SEPT 2023 - NOV 2024`, and the CV is confirmed with `remove_for_me`
- **THEN** `Northwind Systems` becomes `Employer 1` everywhere in the text, `Leeds` stays, and the mapping records `{ "Employer 1": "Northwind Systems" }`

#### Scenario: One employer named two ways gets one placeholder

- **WHEN** the employer heading reads `Brightpath / Bluefin Analytics, Leeds` and a bullet mentions `the rebrand from 'BrightPath' to 'Bluefin Analytics'`
- **THEN** the heading and both names in the bullet become the same placeholder (`Employer 1`), and the mapping records `{ "Employer 1": "Brightpath / Bluefin Analytics" }`

#### Scenario: Employer after the dates on a role line

- **WHEN** a role line reads `May 2016 - Jan 2018   Alarmwise, Nottingham` or `Feb 2017 – Present Hartfield Mills, London, UK` (one space after the dates), with the job title on the next line
- **THEN** `Alarmwise` and `Hartfield Mills` are detected as employers, and the towns stay

#### Scenario: Sub-headings inside a role are not employers and don't end Experience

- **WHEN** each role has `Outline`, `Key Responsibilities` and `Key Achievements` sub-headings, a role's paragraph contains a year (`grew from 1000 to 2000 staff`), a bullet starts with the verb `Outline`, and a second role follows `Key Achievements` on a new page
- **THEN** `Outline` is never an employer, the bullet's `Outline` stays as written, and the second role's employer is still detected

#### Scenario: A sidebar read between two pages of roles

- **WHEN** a two-column PDF's text has an `EXPERIENCE` section, then the sidebar's `KEY SKILLS` section, then a page break, and the next page opens with `Front End Developer - NOV 2021 - SEPT 2023` followed later by `Kestrel Ltd, York` above `Web Developer - MAY 2019 - NOV 2021`
- **THEN** the new page is read as Experience again, its first role carries the employer from before the break, and `Kestrel Ltd` is detected. A CV with no Experience heading is unaffected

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
