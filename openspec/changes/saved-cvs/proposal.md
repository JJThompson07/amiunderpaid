<!-- cspell:ignore testid testids -->

# Proposal

## Why

Today the CV flow (`app/components/Account/CvUpload.vue`: upload → review → preview → extracted) ends with the anonymised text held only in tab memory and nothing kept. On 2026-12-19 Josh reversed his 2026-12-15 decision ("Nothing from the CV is saved"): consumers should be able to confirm they are happy with the anonymised text, name it, save up to 10 anonymised CVs in their account (never the uploaded file, never contact details), choose which one is used for their results, reopen/rename/delete them later, and store each CV's AI read result alongside the CV it read.

## What Changes

### 1. Reversing the "nothing from the CV is saved" promise everywhere

Every place in the codebase, i18n copy, privacy policy, and OpenSpec specifications that currently states or enforces that nothing from the CV is saved must be updated cleanly:

- **Code comments & JSDoc:**
  - `server/api/account/cv/confirm.post.ts` (line 3: `"Nothing from the CV is saved (Josh, 2026-12-15)"`)
  - `server/api/account/cv/read.post.ts` (lines 1–4: `"Nothing from the CV is saved; the only write is the free-read marker"`)
  - `app/components/Account/CvUpload.vue` (lines 291–293: `"Nothing from the CV is saved except the free-read marker; the page holds the rest in memory until it closes."`)
  - `app/composables/useCvUpload.ts` (lines 1–3: `"Nothing from the CV is saved on the server."`)
  - `shared/utils/cvUpload.ts` (lines 64–69: `CvConfirmResponse` JSDoc)
  - `shared/utils/cvRead.ts` (lines 122–129: `CvReadRequest` and `CvReadResponse` JSDoc)
- **i18n strings (`i18n/locales/en-GB/account.json` & `i18n/locales/en-US/account.json`):**
  - `account.cv.how-it-works-modal.body.5`: replace `"Nothing from your CV is saved, only that you've used your free read."` with `[JOSH_WORDING: ...]` copy explaining that you see the exact anonymised text first, can name and save that anonymised text to your account (never your file or contact details), can optionally have an AI read the saved CV (keeping the read result with that CV), and can delete it or your account at any time.
  - `account.cv.preview.note`: replace `"No AI has read it yet, and nothing from your CV has been saved."` with `[JOSH_WORDING: This is exactly what we'd save, and what an AI would read if you ask it to. No AI has read it yet.]`.
  - `account.consumer.home.cv-title`, `cv-body`, `cv-link` (and new empty/list/action keys): update `/account`'s CV card from single-upload copy to "Your CVs" (listing saved CVs, `"N of 10"`, `"In use"` badge, `"Manage CVs"`, `"Upload a CV"`).
  - `account.delete.warning`: update `[JOSH_WORDING: ...]` copy so it explicitly names saved CVs (and their AI read results) among the data permanently deleted.
  - Keep `account.cv.notice` (`"We remove your personal details before an AI reads your CV, and delete the file straight after."`) unchanged as agreed in `cv-upload`.
- **Privacy policy (`app/pages/privacy-policy.vue`, `i18n/locales/en-GB/privacy-policy.json`, `i18n/locales/en-US/privacy-policy.json`):**
  - Update `privacy-policy.consumers.body.4` (and `body.3` / a new `body.5` if separated in `privacy-policy.vue`, keeping `consumerAccountsEnabled` gating so nothing shows while the switch is off) using `[JOSH_WORDING: ...]` placeholders to state:
    - **What we keep:** the anonymised CV text (never the uploaded Word/PDF file or contact details), the name you give each CV, the employer names you chose to hide from the AI (kept so we can put them back in your results), and any AI read results you ask for (which include those employer names).
    - **Why:** so you can reopen your saved CVs and use your selected CV and its extracted details in account features without re-uploading.
    - **How long:** until you delete the CV or delete your account.
    - **How to delete:** delete an individual CV (and its AI read result) from Your CVs at any time, or delete your account from account settings to remove all saved CVs.
- **OpenSpec specs:** update `cv-upload`, `cv-ai-reading`, `privacy-disclosures`, `firestore-rules`, and `consumer-profile` (detailed under **Capabilities** below).

### 2. New "Confirm and save" & post-save AI read flow (`/account/cv`)

Matching `docs/user-login-feature/private/mockups/cv-confirm.html` and `account-layout`'s `AccountPageShell` (`max-w-6xl`, `min-[900px]:` desktop breakpoint):

- Add a clear 4-step indicator (`Upload / Check details / Confirm and save / AI read (optional)`).
- On Step 3 (**Confirm and save**, `step === 'preview'`):
  - Two-column desktop grid (`min-[900px]:grid-cols-3`): anonymised CV preview (`col-span-2`) beside a sticky `"Happy with it?"` panel (`col-span-1`, `min-[900px]:sticky min-[900px]:top-24`).
  - Panel includes:
    - **CV name** input (`maxlength="60"`), pre-filled from a deterministic job-title helper on the anonymised CV top lines (falling back to the user's `profile.jobTitle` truncated to 60 chars if available), editable and required (`1–60` chars).
    - **"Use this CV for my results"** checkbox, ticked by default. When no CVs are saved yet, the first CV is always in use; when CVs already exist, the label names the currently in-use CV it will replace.
    - **Save CV** primary action (`POST /api/account/cv`) and **Upload a different CV** secondary action.
    - Lock-icon privacy note beneath the buttons (`[JOSH_WORDING: ...]`: the anonymised text is saved, plus any employer names you chose to hide from the AI so we can put them back in your results; never the file or contact details; deletable any time and deleted with the account). Josh decided 2026-12-19 to store the employer map and say so.
- On Step 4 (**Saved + optional AI read**, `step === 'saved'`):
  - Confirmation banner (`"{name}" saved to your account...`).
  - Two-column desktop grid:
    - Left (`col-span-2`): the saved CV collapsed into a named card (`Saved just now · N words`, `"In use"` pill if active). Clicking toggles the anonymised text open/closed using the CSS Grid `grid-rows-[0fr]` / `grid-rows-[1fr]` pattern (`CODE_STANDARDS.md` §5), with a `"See all your CVs"` link to `/account/cvs`.
    - Right (`col-span-1`): the optional **"Have an AI read it?"** panel (`"Not now"` dismisses it quietly with a link to `/account/cvs`; `"Read my CV"` runs `POST /api/account/cv/read` with `{ cvId, depth }` against the newly saved CV, subject to email verification and `freeCvReadUsedAt`).
- Enforce the 10-CV cap before upload as well: if the user already has 10 saved CVs, `/account/cv` shows a clear notice to delete one first with a link to `/account/cvs` instead of letting them upload an 11th.

### 3. Saved CVs management page (`/account/cvs`) & Account home card (`/account`)

- **New page `app/pages/account/cvs.vue`** (`/account/cvs`, gated behind `country: 'uk'`, `middleware: ['consumer-enabled', 'consumer']`, inside `AccountPageShell`, matching `docs/user-login-feature/private/mockups/cv-saved.html`):
  - Header with `"Back to your account"` (`/account`), `"Your CVs"`, subtitle, and `"Upload a CV"` link to `/account/cv` (which shows a clear `"10 of 10 saved — delete one first"` message when at the 10-CV cap).
  - Counter `"N of 10 saved"`.
  - Desktop (`min-[900px]:grid-cols-5`): list on the left (`col-span-2`) with each row showing name, saved date, `"AI read · <depth>"` or `"AI not read"`, and `"In use"` badge; sticky open viewer on the right (`col-span-3`). Supports `?cv=<id>` query parameter so clicking a CV from `/account` opens it directly.
  - Mobile (`< 900px`): tapping a list item expands/collapses its detail panel inline as a CSS Grid `grid-rows-[0fr]` / `grid-rows-[1fr]` accordion.
  - Per-CV actions (no browser `alert`/`confirm`/`prompt` dialogs):
    - **"Use for my results"** (`PATCH /api/account/cv/[id]` `{ inUse: true }`) or `"Used for your results"` indicator when active.
    - **Rename in place** (`PATCH /api/account/cv/[id]` `{ name }`, max 60 chars).
    - **Delete with inline confirmation** (`DELETE /api/account/cv/[id]`).
  - Displays the CV's anonymised text and, when `cv.read !== null`, renders its stored `AccountCvReadResult` (`CvReadData`); when `cv.read === null`, email is verified, and `freeCvReadUsedAt === null`, lets the user trigger the optional free AI read directly on that saved CV.
- **Account home (`app/pages/account/index.vue`):**
  - Replace the static `Your CV` card with the `"Your CVs"` card matching `docs/user-login-feature/private/mockups/account-home.html`: `"N of 10"` count, list of saved CVs (highlighting the `"In use"` CV; each row links to `/account/cvs?cv=<id>`), `"Manage CVs"` (`/account/cvs`), and `"Upload a CV"` (`/account/cv`, or disabled/explained at 10).

### 4. Server persistence, transactions, size cap, and security

- **Firestore storage:** store saved CVs in `consumer_accounts/{uid}/saved_cvs/{cvId}` (server-only via existing `consumer_accounts/{uid}/{document=**}` `allow read, write: if false` in `firestore.rules`; automatically removed by `deleteConsumerAccount`'s `db.recursiveDelete(ref)` in `server/utils/consumer/account.ts`). Add explicit `saved_cvs` rules tests in `tests/firestore.spec.ts` and account-deletion sub-collection tests in `server/utils/consumer/tests/account.spec.ts`.
- **Authenticated API routes under `/api/account/cv/**`:**
  - `GET /api/account/cv` — list the user's saved CVs (newest first, omitting internal `employerMap`).
  - `POST /api/account/cv` — validate `CvConfirmRequest` + `name` (1–60 chars) + `inUse`, re-run `anonymiseCvRequest` on the server, check size caps, and create the doc inside a Firestore transaction enforcing `<= 10` CVs (`409 cv-limit-reached`) and the single-`inUse` invariant (first CV always `inUse: true`).
  - `PATCH /api/account/cv/[id]` — rename and/or switch `inUse: true` atomically inside a Firestore transaction.
  - `DELETE /api/account/cv/[id]` — delete the CV (and its stored `read`) inside a Firestore transaction; if the deleted CV was `inUse`, promote the newest remaining CV to `inUse: true`.
  - `POST /api/account/cv/upload` — check existing saved CV count `< 10` before reading/parsing the uploaded file (`409 cv-limit-reached`).
  - `POST /api/account/cv/read` — accept `{ cvId, depth }` instead of `CvConfirmRequest & { depth }`; read the server-stored `anonymisedText` and `employerMap` from `saved_cvs/{cvId}`, call Anthropic inside `acquireCvReadLock(uid)`, restore employers, verify doc size cap, and atomically record `freeCvReadUsedAt` + `freeCvReadDepth` on `consumer_accounts/{uid}` and `{ data, depth, readAt }` on `saved_cvs/{cvId}` in one Firestore transaction.
  - All handlers follow `defineConsumerHandler`, `requireConsumerAccountsEnabled()`, `requireConsumer()`, per-IP/per-user rate limiting, and opaque errors (`CODE_STANDARDS.md` §9.3–9.4).
- **Firestore 1 MiB doc limit protection:** enforce a `500 KB` UTF-8 byte cap on `anonymisedText` and an `850 KB` serialized document byte cap on the full `saved_cvs/{cvId}` document (text + `employerMap` + `read`) before writing.

## Scope

- Consumer CV persistence, management UI (`/account`, `/account/cv`, `/account/cvs`), `/api/account/cv/**` handlers, `useSavedCvs` / `useCvUpload` composables, shared types/validators, Firestore size checks, `en-GB` & `en-US` i18n copy, privacy policy updates, rules/unit/mocked-e2e tests, and OpenSpec spec deltas.

## Non-goals

- **Phase 3a editable confirm form & `cv_versions`:** Users cannot manually edit extracted `CvReadData` fields yet, and no `cv_versions` collection is created here.
- **Phase 3 CV score / career-move features:** No CV score calculation or role-recommendation features; only the `"inUse"` selection and stored `read` data that future features will read.
- **Credits / paid re-reads (Phase 5b):** The single free AI read rule (`freeCvReadUsedAt`) stays unchanged; deleting a CV does not refund or reset `freeCvReadUsedAt`.
- **Storing raw uploaded files or contact details:** Uploaded `.docx`/`.pdf` bytes remain in-memory only and are zeroed immediately on `POST /api/account/cv/upload`; contact details and confirmed candidate names are never saved.
- **US consumer accounts:** `/account/**` remains UK-only (`country: 'uk'`).

## Capabilities

### New Capabilities

<!-- None: saved CVs extend existing consumer CV and account capabilities rather than introducing a separate standalone capability namespace. -->

### Modified Capabilities

- `cv-upload`: Reverse the "nothing from the CV is saved" requirement; add the "Confirm and save" step (`name` 1–60 chars, `"Use this CV for my results"` default-ticked with replacement notice), the 10-CV per-account cap (server- and UI-enforced), the collapsed saved-CV card (`grid-rows` toggle), the `/account/cvs` management view (desktop list + sticky viewer, mobile accordion, switch in-use, inline rename, inline-confirmed delete, `"N of 10 saved"`), Firestore 1 MiB doc-size guard, and transactional single-`inUse` invariants.
- `cv-ai-reading`: Change `POST /api/account/cv/read` to run after saving using `{ cvId, depth }` against the server-stored anonymised CV instead of client-resubmitted `CvConfirmRequest` text; atomically persist `{ data, depth, readAt }` on `saved_cvs/{cvId}` alongside `freeCvReadUsedAt` / `freeCvReadDepth` on `consumer_accounts/{uid}`; display stored `"AI read · <depth>"` / `"Not read"` status and saved read output per CV; delete stored read results when the CV is deleted.
- `privacy-disclosures`: Update Section 7 consumer CV disclosures (`privacy-policy.vue` and `en-GB`/`en-US` `privacy-policy.json`) to describe saving anonymised CV text, user-given CV names, and AI read results, why they are kept, retention until deletion of the CV or account, and how to delete them.
- `firestore-rules`: Add `consumer_accounts/alice/saved_cvs/cv1` coverage to the server-only `consumer_accounts` collection requirement and scenario.
- `consumer-profile`: Update `/account`'s CV card requirement from the single `"Upload your CV"` placeholder to the `"Your CVs"` summary card (listing saved CVs, `"N of 10"`, `"In use"` highlight, `"Manage CVs"`, `"Upload a CV"`), and clarify `saved_cvs` removal under UK GDPR account deletion.

## Impact

- **New runtime dependencies:** None.
- **New files:**
  - `app/pages/account/cvs.vue`
  - `app/components/Account/SavedCvDetail.vue` (shared detail/actions/read-result panel for desktop viewer and mobile accordion)
  - `app/composables/useSavedCvs.ts` & `app/composables/tests/useSavedCvs.spec.ts`
  - `server/utils/cv/saved.ts` & `server/utils/cv/tests/saved.spec.ts` (Firestore CRUD transactions, 10-cap, single-`inUse` invariant, doc size guard, job-title name suggestion)
  - `server/api/account/cv/index.get.ts`
  - `server/api/account/cv/index.post.ts`
  - `server/api/account/cv/[id].patch.ts`
  - `server/api/account/cv/[id].delete.ts`
  - `server/api/account/cv/tests/saved.spec.ts`
  - `e2e/saved-cvs.spec.ts` (or expanded CV e2e suite alongside `e2e/cv-upload.spec.ts`)
- **Modified files:**
  - `shared/utils/cvUpload.ts`, `shared/utils/tests/cvUpload.spec.ts`, `shared/utils/cvRead.ts`, `shared/utils/tests/cvRead.spec.ts`
  - `server/utils/consumer/account.ts`, `server/utils/consumer/tests/account.spec.ts`
  - `server/utils/cv/errors.ts`, `server/utils/cv/tests/errors.spec.ts`
  - `server/api/account/cv/upload.post.ts`, `server/api/account/cv/confirm.post.ts`, `server/api/account/cv/read.post.ts`
  - `server/api/account/cv/tests/cv.spec.ts`, `server/api/account/cv/tests/read.spec.ts`
  - `app/composables/useCvUpload.ts`, `app/composables/tests/useCvUpload.spec.ts`, `app/composables/useConsumerAccount.ts`, `app/composables/tests/useConsumerAccount.spec.ts`
  - `app/components/Account/CvUpload.vue`, `app/pages/account/cv.vue`, `app/pages/account/index.vue`
  - `app/pages/privacy-policy.vue`
  - `i18n/locales/en-GB/account.json`, `i18n/locales/en-US/account.json`, `i18n/locales/en-GB/privacy-policy.json`, `i18n/locales/en-US/privacy-policy.json`
  - `tests/firestore.spec.ts`
  - `e2e/cv-upload.spec.ts`, `e2e/consumer-profile.spec.ts`, `e2e/consumer-auth.spec.ts`
