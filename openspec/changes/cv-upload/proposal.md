<!-- cspell:ignore arjunpatel behance PGCE MCIOB CSCS -->

## Why

Phase 1 (`consumer-auth` #206 and `consumer-profile` #209) gave UK users an account, profile fields, and GDPR account deletion behind the `consumerAccountsEnabled` switch. Sub-phase **2a** (`cv-upload`) builds the CV upload, layout-aware text extraction, personal-details stripping, three-way employer-name choice, and user notice so that before any AI model is chosen or called in 2b (after the spec's hard stop), every uploaded Word or PDF CV is safely parsed in memory, stripped of personal details, and immediately discarded.

## What Changes

- **New UK-only CV upload page at `/account/cv`** (`app/pages/account/cv.vue`, linked from `/account` once display name is set; default layout, `ssr: false` via existing `/account/**` route rules, `definePageMeta({ country: 'uk', middleware: ['consumer-enabled', 'consumer'] })`, `robots: 'noindex, nofollow'`, behind `consumerAccountsEnabled` and `server/middleware/consumer-account-gate.ts`).
- **Word (`.docx`) and PDF upload with strict safety limits:**
  - Accepts `.docx` and `.pdf` only, verified by **file content** (magic bytes `%PDF-` / ZIP `PK\x03\x04` + presence of `word/document.xml` in the ZIP Central Directory), never by filename extension or `Content-Type` header. Rejects legacy `.doc`, `.xlsx`, `.txt`, and disguised files.
  - **4 MB upload cap** (leaving ~500 KB headroom under Vercel's 4.5 MB function request body ceiling; client rejects oversized files before sending, server rejects with `413` + `reason: 'file-too-large'`, and the UI handles Vercel edge `413` responses identically).
  - **Upload hardening:** `.docx` ZIP Central Directory guard before decompression (max 200 entries, max 25 MB total uncompressed size, max 100:1 per-entry compression ratio, no nested archives or path traversal), PDF max **10 pages**, `isEvalSupported: false`, encrypted/password-protected file rejection, minimum 50-character text check (rejecting image-only/scanned PDFs), maximum 150,000-character extracted text cap, and a **10-second processing timeout**.
  - **Zero file persistence:** Uploaded files live strictly in an in-memory Node `Buffer` during the single Nitro request (reusing the `readMultipartFormData` pattern from `server/api/admin/parse-coding-index.post.ts`), never written to disk (`/tmp`), Firestore, or Firebase Storage (`storage.rules` stays `allow read, write: if false`). PDF resources are destroyed and the raw `Buffer` is zeroed (`buffer.fill(0)`) in a `finally` block before returning.
- **Layout-aware text extraction (`mammoth` + `pdfjs-dist`):**
  - `.docx`: `mammoth.extractRawText({ buffer })`.
  - `.pdf`: `pdfjs-dist/legacy/build/pdf.mjs` using each `TextItem`'s `transform` (`x`, `y`) coordinates so two-column layouts (e.g. test pack **CV 11** and **CV 18** in a two-column template) are detected by vertical gutter analysis and read column by column rather than interleaved, while preserving full-width top headers and internal page-break boundaries.
- **Deterministic personal-details stripping (`server/utils/cv/stripPersonalDetails.ts`):**
  - Strips emails, UK and international phone numbers, full UK postcodes (CVs 1, 2, 4) and contact-line outward postcodes (CVs 3, 5–19, preserving technical standards like `BS 7671` in **CV 3**), street addresses (**CV 4**), and whole links including protocol-less profile URLs and bare personal domains (`linkedin.com/in/...` **CV 2**, `github.com/...` **CV 5**, `arjunpatel-fake.dev` **CV 15**, `behance.net/...` **CV 18**, while preserving `Node.js` in **CV 5**).
  - **Top-of-CV name check:** Proposes the real name from the top line after stripping 3+-space sidebar gaps (**CV 11**), spaced title separators `-`/`—`/`|` (**CV 5**, **CV 18**, preserving hyphenated names like `Anne-Marie`), and post-nominal credentials (`BSc PGCE QTS` **CV 7**, `RN` **CV 8**, `MCIOB` **CV 10**, `ACA` **CV 16**). Shows `"We found '<name>' at the top of your CV. We'll replace it with your display name"` so the user can correct or clear it before anonymisation.
  - **Whole-word `[Candidate]` replacement with common-word guard:** Replaces full name first, then individual name parts as whole words with `[Candidate]` (never the user's display name), guarding common words so e.g. `Ward` (**CV 16**), `Mark` (**CV 19**), `Black` (**CV 10** `CSCS Black Card`), `Grace` (**CV 8**), `Turner` (**CV 14**), and `Parker` (**CV 9**) are never stripped out of ordinary phrases like `"surgical ward"` or `"CSCS Black Card"`.
- **Three-way employer-name choice (`server/utils/cv/employers.ts`):**
  - **Keep them:** employer names remain as written (option copy states so).
  - **Remove them myself:** user edits the contact-and-name-stripped text directly before confirming.
  - **Remove them for me:** deterministic rules detect employer names (deduplicating internal promotions across CVs 4, 8, 10, 12, 13, 16, 18, 19 and carrying employers across page breaks per CV 20 lessons), replace them with `Employer 1`, `Employer 2`, …, and build a reversible mapping plus a `restoreEmployerPlaceholders` helper for 2b; option copy states that rules can miss prose-only roles (**CV 9**, **CV 17**) or one-line career summaries (**CV 16**).
- **Agreed user notice and checkboxes (Core Engine Step 1, exact wording):**
  - Notice above the upload button: `"We remove your personal details before an AI reads your CV, and delete the file straight after."` + `"How this works"` explainer link.
  - Required AI-consent checkbox (subject to Question 2 below): `"I agree to an AI reading my anonymised CV."`
  - Optional pay-data checkbox (unticked by default, visually separate, labelled `"Optional"`, syncing to `consumer_accounts/{uid}.payDataConsent`): `"Add my anonymised data to help others check their pay."`
  - Any non-agreed user-facing wording (explainer text, employer-option descriptions, new privacy-policy draft paragraph) uses `[JOSH_WORDING: …]` placeholders visible only while `consumerAccountsEnabled` is `true`.
- **New authenticated Nitro endpoints under `/api/account/cv/**`** (all wrapped in `defineConsumerHandler`, calling `requireConsumerAccountsEnabled()` first, `limitConsumerByIp`, and `requireConsumer`, with opaque errors per `CODE_STANDARDS.md` §9.3–§9.4):
  - `POST /api/account/cv/upload`: validates & parses uploaded file in memory, strips regex PII, proposes candidate name and detected employers, zeroes & discards the file buffer, and returns the preview payload (nothing stored in Firestore yet).
  - `POST /api/account/cv/confirm`: applies the user's confirmed real-name override, employer mode (`keep` / `remove_myself` / `remove_for_me`), and optional edits on the server (never trusting client-side stripping), returns the final anonymised text, and (under Question 1's recommended Option A) stores a 24-hour staging draft under `consumer_accounts/{uid}/cv_uploads/current` (automatically denied to clients by existing `firestore.rules` and deleted by 1b's `db.recursiveDelete(ref)`).
  - `GET /api/account/cv`: returns the user's non-expired staging draft (if Question 1 Option A is chosen) or `{ draft: null }`.
- **Privacy policy update (behind `consumerAccountsEnabled`):**
  - Adds one `[JOSH_WORDING]` paragraph to Section 7 (`privacy-policy.consumers.body.4` in `i18n/locales/*/privacy-policy.json`, rendered only while `consumerAccountsEnabled` is `true`) explaining in-memory CV processing, immediate file deletion, personal-details stripping, and account deletion coverage. Section 3 (processors) is untouched because no AI provider or external processor is called in 2a (naming the AI provider is 2b's responsibility).

## Scope

Sub-phase **2a** from `docs/user-login-feature/user-login-feature.md`: `.docx` and `.pdf` upload, upload safety validation and limits, in-memory layout-aware text extraction (`mammoth` + `pdfjs-dist`), personal-details stripping with test-pack coverage, top-of-CV name proposal and correction, three-way employer-name choice with page-break carry and reversible placeholders, agreed notice/checkbox UI, server-only staging draft under `consumer_accounts/{uid}/cv_uploads/current`, and switch-gated privacy-policy disclosure.

## Non-goals

- **No AI calls, SDKs, or model choice:** Choosing the AI provider/models and running AI extraction into the Phase 3 CV schema belong to **2b**, after the spec's mandatory **Hard stop before 2b** (model test harness + Josh's written confirmation).
- **No skills taxonomy import:** O\*NET / LMI for All skills mapping is **2c** (blocked by licence check).
- **No confirm form or manual CV entry form:** Structured CV editing and `"Enter manually"` live in **3a** (3a adds the `"Enter manually"` link beside Upload CV on `/account/cv`).
- **No CV score, credits, or Stripe billing:** CV scoring is **3b**; credits and Am I Underpaid Stripe are **5a/5b**.
- **No AI provider named in the privacy policy:** Naming the AI processor happens in **2b** once the provider is chosen.
- **No USA support:** `/account/cv` is UK-only at launch (Platform decision 7); `www.amiunderpaid.com/account/*` already redirects to `.co.uk` at the edge.

## Questions for Josh

1. **Where does the 2a flow end (and what is kept, and for how long)?**
   - **Recommended (Option A — preview + 24-hour staging draft):** After confirming the name check and employer choice, the user sees the exact anonymised text (`[Candidate]`, `Employer N`) that will be sent to the AI in 2b, with a note that AI reading comes next — and nothing further runs. On confirm, the server saves a single staging draft at `consumer_accounts/{uid}/cv_uploads/current` (holding only `anonymisedText`, `employerMode`, `employerMap`, `updatedAt`, `expiresAt` — never the binary file, real name, or contact details), overwritten on re-upload, automatically expired after **24 hours** (and deleted once 2b reads it or immediately on `DELETE /api/account` via `recursiveDelete`). This lets 2b plug directly into `cv_uploads/current` without re-uploading.
   - **Alternative (Option B — stateless preview only):** Keep nothing in Firestore in 2a; `POST /api/account/cv/confirm` returns the anonymised text in the response for on-screen review only, and persistence waits until 2b.
   - _Both options share the exact same two-step upload → confirm pipeline; choosing Option B simply omits the Firestore write in `confirm.post.ts` and `GET /api/account/cv`._

2. **Does 2a show the required AI-consent checkbox and the "an AI reads your CV" notice yet, given no AI runs until 2b?**
   - **Recommended (Option A — show both in 2a behind `consumerAccountsEnabled`):** Render the agreed notice (`"We remove your personal details before an AI reads your CV, and delete the file straight after."` + `"How this works"` explainer), the required `"I agree to an AI reading my anonymised CV."` checkbox, and the optional `"Add my anonymised data to help others check their pay."` checkbox in 2a. Because everything stays hidden behind `consumerAccountsEnabled` until the full launch (after 2b/3a), no live visitor sees it early, the agreed UI/copy is verified now, and the preview screen notes that no AI call is made yet.
   - **Alternative (Option B — defer the required AI-consent checkbox to 2b):** Show only the stripping/file-deletion notice in 2a and enable the required AI-consent checkbox when 2b wires up the AI provider.
   - _The checkbox is an isolated gate on `AccountCvUpload.vue` and `confirm.post.ts`; deferring it to 2b changes no extraction, stripping, or storage design._

## Capabilities

### New Capabilities

- `cv-upload`: UK-only Word (`.docx`) and PDF CV upload, content-based validation and safety caps, in-memory layout-aware text extraction, deterministic personal-details stripping, top-of-CV name confirmation, three-way employer-name choice with page-break carry and reversible placeholders, user notice/consent UI, and server-only staging under `consumer_accounts/{uid}/cv_uploads/current`.

### Modified Capabilities

- `privacy-disclosures`: Adds a switch-gated `[JOSH_WORDING]` paragraph in Section 7 (`privacy-policy.consumers`, visible only while `consumerAccountsEnabled` is `true`) disclosing in-memory CV processing, immediate file deletion, personal-details stripping, and deletion with the account.

## Impact

- **New runtime dependencies (explicitly required by `docs/user-login-feature/user-login-feature.md`, Phase 2):**
  - `mammoth`: extracts raw text from `.docx` `Buffer`s in Node with zero native bindings.
  - `pdfjs-dist`: extracts PDF `TextItem`s with `transform` (`x`, `y`) coordinates via `pdfjs-dist/legacy/build/pdf.mjs` so two-column layouts are read column by column.
- **New files:**
  - `shared/utils/cvUpload.ts` (+ `shared/utils/tests/cvUpload.spec.ts`)
  - `server/utils/cv/validateFile.ts` (+ `server/utils/cv/tests/validateFile.spec.ts`)
  - `server/utils/cv/extractText.ts` (+ `server/utils/cv/tests/extractText.spec.ts`)
  - `server/utils/cv/stripPersonalDetails.ts` (+ `server/utils/cv/tests/stripPersonalDetails.spec.ts`)
  - `server/utils/cv/employers.ts` (+ `server/utils/cv/tests/employers.spec.ts`)
  - `server/utils/cv/store.ts` (+ `server/utils/cv/tests/store.spec.ts`)
  - `server/api/account/cv/upload.post.ts`, `confirm.post.ts`, `index.get.ts` (+ `server/api/account/cv/tests/cv.spec.ts`)
  - `app/composables/useCvUpload.ts` (+ `app/composables/tests/useCvUpload.spec.ts`)
  - `app/components/Account/CvUpload.vue`, `app/components/Account/CvHowItWorksModal.vue`
  - `app/pages/account/cv.vue`
  - `e2e/cv-upload.spec.ts` (with synthetic `.docx`/`.pdf` fixtures generated from the fake CVs in `cv-model-test-pack.md`, never real CVs)
- **Modified files:**
  - `package.json` & `pnpm-lock.yaml` (adds `mammoth` and `pdfjs-dist`)
  - `nuxt.config.ts` (if pre-flight shows Nitro needs `externals`/`rollupConfig` rules for `pdfjs-dist/legacy/build/pdf.worker.mjs` on Vercel)
  - `server/utils/consumer/account.ts` (+ `server/utils/consumer/tests/account.spec.ts`) — adds `cvUpload` and `cvConfirm` buckets to `CONSUMER_IP_LIMITS` and verifies `deleteConsumerAccount` removes `cv_uploads` via `recursiveDelete`
  - `app/pages/account/index.vue` — adds link/card to `/account/cv` once display name is set
  - `app/pages/privacy-policy.vue` — renders `privacy-policy.consumers.body.4` while `consumerAccountsEnabled` is `true`
  - `i18n/locales/en-GB/account.json`, `i18n/locales/en-US/account.json`, `i18n/locales/en-GB/privacy-policy.json`, `i18n/locales/en-US/privacy-policy.json`
  - `tests/firestore.spec.ts` — adds explicit client-denial assertion on `consumer_accounts/{uid}/cv_uploads/current`
- **Untouched:** `firestore.rules` (already denies all reads/writes on `consumer_accounts/{uid}/{document=**}`), `storage.rules` (already denies everything), `shared/utils/hostRouting.ts` (`^/account(/.*)?$` already routes `/account/cv` as UK-only), `server/middleware/consumer-account-gate.ts` (already 404s `/account/**` when off).
