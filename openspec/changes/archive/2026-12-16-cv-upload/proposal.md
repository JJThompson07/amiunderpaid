<!-- cspell:ignore subcollection arjunpatel behance PGCE MCIOB CSCS -->

## Why

Phase 1 (`consumer-auth` #206 and `consumer-profile` #209) gave UK users an account, profile fields, and GDPR account deletion behind the `consumerAccountsEnabled` switch. Sub-phase **2a** (`cv-upload`) builds the CV upload, layout-aware text extraction, personal-details stripping, three-way employer-name choice, and user notice so that before any AI model is chosen or called in 2b (after the spec's hard stop), every uploaded Word or PDF CV is safely parsed in memory, stripped of personal details, and immediately discarded.

## What Changes

- **New UK-only CV upload page at `/account/cv`** (`app/pages/account/cv.vue`, linked from `/account` once display name is set; default layout, `ssr: false` via existing `/account/**` route rules, `definePageMeta({ country: 'uk', middleware: ['consumer-enabled', 'consumer'] })`, `robots: 'noindex, nofollow'`, behind `consumerAccountsEnabled` and `server/middleware/consumer-account-gate.ts`).
- **Word (`.docx`) and PDF upload with strict safety limits:**
  - Accepts `.docx` and `.pdf` only, verified by **file content** (magic bytes `%PDF-` / ZIP `PK\x03\x04` + presence of `word/document.xml` in the ZIP Central Directory), never by filename extension or `Content-Type` header. Rejects legacy `.doc`, `.xlsx`, `.txt`, and disguised files.
  - **4 MB upload cap** (leaving ~500 KB headroom under Vercel's 4.5 MB function request body ceiling; client rejects oversized files before sending, server rejects with `413` + `reason: 'file-too-large'`, and the UI handles Vercel edge `413` responses identically).
  - **Upload hardening:** `.docx` ZIP Central Directory guard before decompression (max 200 entries, max 25 MB total uncompressed size, max 100:1 per-entry compression ratio, no nested archives or path traversal), PDF max **10 pages**, no code evaluation or PDF scripting (`pdfjs-dist` 6 has neither by default), encrypted/password-protected file rejection, minimum 50-character text check (rejecting image-only/scanned PDFs), maximum 150,000-character extracted text cap, and a **10-second processing timeout**.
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
  - Required AI-consent checkbox, shown from 2a behind the switch (Josh, 2026-12-15): `"I agree to an AI reading my anonymised CV."` `confirm.post.ts` refuses a confirm without it.
  - Optional pay-data checkbox (unticked by default, visually separate, labelled `"Optional"`, syncing to `consumer_accounts/{uid}.payDataConsent`): `"Add my anonymised data to help others check their pay."`
  - Any non-agreed user-facing wording (explainer text, employer-option descriptions, new privacy-policy draft paragraph) uses `[JOSH_WORDING: …]` placeholders visible only while `consumerAccountsEnabled` is `true`.
- **New authenticated Nitro endpoints under `/api/account/cv/**`** (all wrapped in `defineConsumerHandler`, calling `requireConsumerAccountsEnabled()` first, `limitConsumerByIp`, and `requireConsumer`, with opaque errors per `CODE_STANDARDS.md` §9.3–§9.4):
  - `POST /api/account/cv/upload`: validates & parses uploaded file in memory, strips regex PII, proposes candidate name and detected employers, zeroes & discards the file buffer, and returns the preview payload. The returned text keeps the internal page-break markers (`\u000C`) so employer carry-forward still works at confirm. Zero Firestore writes.
  - `POST /api/account/cv/confirm`: requires `aiConsent === true`, applies the user's confirmed real-name override, employer mode (`keep` / `remove_myself` / `remove_for_me`), and optional edits on the server (never trusting client-side stripping), and returns the final anonymised text and employer mapping for on-screen review. **Nothing from the CV is saved** (Josh, 2026-12-15): the only write is an optional `payDataConsent` change on `consumer_accounts/{uid}`.
- **Privacy policy update (behind `consumerAccountsEnabled`):**
  - Adds one `[JOSH_WORDING]` paragraph to Section 7 (`privacy-policy.consumers.body.4` in `i18n/locales/*/privacy-policy.json`, rendered only while `consumerAccountsEnabled` is `true`) explaining in-memory CV processing, immediate file deletion, personal-details stripping, and that nothing from the CV is saved yet. Section 3 (processors) is untouched because no AI provider or external processor is called in 2a (naming the AI provider is 2b's responsibility).

## Scope

Sub-phase **2a** from `docs/user-login-feature/user-login-feature.md`: `.docx` and `.pdf` upload, upload safety validation and limits, in-memory layout-aware text extraction (`mammoth` + `pdfjs-dist`), personal-details stripping with test-pack coverage, top-of-CV name proposal and correction, three-way employer-name choice with page-break carry and reversible placeholders, agreed notice/checkbox UI, an on-screen anonymised preview (nothing from the CV saved), and switch-gated privacy-policy disclosure.

## Non-goals

- **No AI calls, SDKs, or model choice:** Choosing the AI provider/models and running AI extraction into the Phase 3 CV schema belong to **2b**, after the spec's mandatory **Hard stop before 2b** (model test harness + Josh's written confirmation).
- **No skills taxonomy import:** O\*NET / LMI for All skills mapping is **2c** (blocked by licence check).
- **No confirm form or manual CV entry form:** Structured CV editing and `"Enter manually"` live in **3a** (3a adds the `"Enter manually"` link beside Upload CV on `/account/cv`).
- **No CV score, credits, or Stripe billing:** CV scoring is **3b**; credits and Am I Underpaid Stripe are **5a/5b**.
- **No AI provider named in the privacy policy:** Naming the AI processor happens in **2b** once the provider is chosen.
- **No CV storage:** 2a saves no CV text, employer mapping or draft. 2b decides what to save once there's a structured result (the spec keeps only that data).
- **No USA support:** `/account/cv` is UK-only at launch (Platform decision 7); `www.amiunderpaid.com/account/*` already redirects to `.co.uk` at the edge.

## Decisions from Josh (2026-12-15)

1. **Where the 2a flow ends:** Option B, a stateless preview. `POST /api/account/cv/confirm` returns the anonymised text and employer mapping for on-screen review only. Nothing from the CV goes to Firestore in 2a, so there is no `server/utils/cv/store.ts`, no `GET /api/account/cv` and no `cv_uploads` subcollection. 2b decides how to save once it has a structured result.
2. **AI consent in 2a:** Option A. The agreed notice, the required `"I agree to an AI reading my anonymised CV."` checkbox and the optional pay-data checkbox are built in 2a behind `consumerAccountsEnabled`. The preview screen says no AI call happens yet.

## Capabilities

### New Capabilities

- `cv-upload`: UK-only Word (`.docx`) and PDF CV upload, content-based validation and safety caps, in-memory layout-aware text extraction, deterministic personal-details stripping, top-of-CV name confirmation, three-way employer-name choice with page-break carry and reversible placeholders, user notice/consent UI, and an on-screen anonymised preview with nothing from the CV saved.

### Modified Capabilities

- `privacy-disclosures`: Adds a switch-gated `[JOSH_WORDING]` paragraph in Section 7 (`privacy-policy.consumers`, visible only while `consumerAccountsEnabled` is `true`) disclosing in-memory CV processing, immediate file deletion, personal-details stripping, and that nothing from the CV is saved yet.

## Impact

- **New runtime dependencies (explicitly required by `docs/user-login-feature/user-login-feature.md`, Phase 2):**
  - `mammoth`: extracts raw text from `.docx` `Buffer`s in Node with zero native bindings.
  - `pdfjs-dist`: extracts PDF `TextItem`s with `transform` (`x`, `y`) coordinates via `pdfjs-dist/legacy/build/pdf.mjs` so two-column layouts are read column by column.
- **New dev dependencies (tests only):** `docx` and `pdf-lib`, used inside the unit tests to build real `.docx`/`.pdf` files from the fake CVs in memory, so `mammoth` and `pdfjs-dist` are tested on real bytes (a two-column PDF positioned with `pdf-lib`'s `x`/`y`, a two-page PDF for the page break). No binary fixtures are committed.
- **New files:**
  - `shared/utils/cvUpload.ts` (+ `shared/utils/tests/cvUpload.spec.ts`)
  - `server/utils/cv/validateFile.ts` (+ `server/utils/cv/tests/validateFile.spec.ts`)
  - `server/utils/cv/extractText.ts` (+ `server/utils/cv/tests/extractText.spec.ts`)
  - `server/utils/cv/stripPersonalDetails.ts` (+ `server/utils/cv/tests/stripPersonalDetails.spec.ts`)
  - `server/utils/cv/employers.ts` (+ `server/utils/cv/tests/employers.spec.ts`)
  - `server/api/account/cv/upload.post.ts`, `confirm.post.ts` (+ `server/api/account/cv/tests/cv.spec.ts`)
  - `app/composables/useCvUpload.ts` (+ `app/composables/tests/useCvUpload.spec.ts`)
  - `app/components/Account/CvUpload.vue`, `app/components/Account/CvHowItWorksModal.vue`
  - `app/pages/account/cv.vue`
  - `e2e/cv-upload.spec.ts` (with synthetic `.docx`/`.pdf` fixtures generated from the fake CVs in `cv-model-test-pack.md`, never real CVs)
- **Modified files:**
  - `package.json` & `pnpm-lock.yaml` (adds `mammoth` and `pdfjs-dist`)
  - `nuxt.config.ts` (if pre-flight shows Nitro needs `externals`/`rollupConfig` rules for `pdfjs-dist/legacy/build/pdf.worker.mjs` on Vercel)
  - `server/utils/consumer/account.ts` (+ `server/utils/consumer/tests/account.spec.ts`) — adds `cvUpload` and `cvConfirm` buckets to `CONSUMER_IP_LIMITS`
  - `app/pages/account/index.vue` — adds link/card to `/account/cv` once display name is set
  - `app/pages/privacy-policy.vue` — renders `privacy-policy.consumers.body.4` while `consumerAccountsEnabled` is `true`
  - `i18n/locales/en-GB/account.json`, `i18n/locales/en-US/account.json`, `i18n/locales/en-GB/privacy-policy.json`, `i18n/locales/en-US/privacy-policy.json`
- **Untouched:** `firestore.rules` and `tests/firestore.spec.ts` (2a adds no collection or subcollection), `storage.rules` (already denies everything), `shared/utils/hostRouting.ts` (`^/account(/.*)?$` already routes `/account/cv` as UK-only), `server/middleware/consumer-account-gate.ts` (already 404s `/account/**` when off).
