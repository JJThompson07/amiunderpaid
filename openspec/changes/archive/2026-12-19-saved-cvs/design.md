<!-- cspell:ignore testid testids -->

# Design: Saved CVs (`saved-cvs`)

## Context

`account-layout` (`app/components/Account/PageShell.vue`, `app/pages/account/index.vue`, `app/pages/account/settings.vue`, `app/pages/account/cv.vue`) provides the `max-w-6xl` container, `bg-secondary-100/60` tinted wrapper, and `min-[900px]:` desktop breakpoint. Currently, the CV pipeline stops after a stateless preview (`POST /api/account/cv/confirm`) and an in-memory AI read (`POST /api/account/cv/read`) that re-accepts the entire `CvConfirmRequest` payload from the client.

Josh's 2026-12-19 decisions require saving up to 10 server-anonymised CVs per consumer account (never the uploaded file, never contact details), maintaining a single `"In use"` CV whenever any exist, storing each CV's AI read result with that CV, reading saved CVs by ID instead of re-sending text, and reversing every "nothing from the CV is saved" promise across code comments, i18n, privacy policy, and OpenSpec specs.

## Goals / Non-Goals

**Goals:**

- Server-only persistence under `consumer_accounts/{uid}/saved_cvs/{cvId}` accessed exclusively through authenticated `/api/account/cv/**` endpoints.
- Atomic Firestore transactions enforcing the 10-CV limit, the `"exactly one inUse CV whenever any exist"` invariant, and atomic `{ freeCvReadUsedAt, saved_cvs/{cvId}.read }` updates.
- Server-side anonymisation guarantee: `POST /api/account/cv` re-runs `anonymiseCvRequest` on the confirm payload rather than trusting client-supplied anonymised text or `employerMap`, and `POST /api/account/cv/read` reads only the server-stored `anonymisedText` and `employerMap` by `cvId`.
- Safe margin under Firestore's 1 MiB document size limit (`CV_MAX_SAVED_TEXT_BYTES` and `CV_MAX_DOC_BYTES`).
- Approved mockup UX matching `cv-confirm.html`, `cv-saved.html`, and `account-home.html` with `account-layout`'s `min-[900px]:` responsive grid and CSS Grid `grid-rows-[0fr]` / `grid-rows-[1fr]` animations (`CODE_STANDARDS.md` §5).

**Non-Goals:**

- Client-side Firestore SDK access (`vuefire` reads/writes) on `saved_cvs` — everything stays server-routed (`CODE_STANDARDS.md` §7, `firestore.rules`).
- Editable `CvReadData` form (`cv_versions`, Phase 3a), CV score / career move recommendations (Phase 3), or paid credit re-reads (Phase 5b).
- Resetting `freeCvReadUsedAt` when a read CV is deleted.

## Architecture Layer by Layer

### Layer 1: Shared Types, Constants, and Pure Helpers (`shared/utils/`)

- **`shared/utils/cvUpload.ts`**:
  - Add constants:
    - `CV_MAX_SAVED = 10`
    - `CV_SAVED_NAME_MAX = 60`
    - `CV_MAX_SAVED_TEXT_BYTES = 500 * 1024` (500 KB UTF-8 cap on `anonymisedText`, leaving ample room for `employerMap` and a `16_000`-token `CvReadData` inside Firestore's 1 MiB limit)
    - `CV_MAX_DOC_BYTES = 850 * 1024` (850 KB serialized JSON ceiling, leaving ~200 KB headroom below Firestore's `1,048,576`-byte limit for field names, document path, and protobuf framing)
  - Add pure helper `normalizeSavedCvName(value: unknown): string | null` (rejects control characters, trims, collapses internal whitespace runs, enforces `1..60` Unicode codepoints).
  - Add `proposeCvTitle(anonymisedText: string, fallbackTitle?: string | null): string | null`: inspects the top lines of `anonymisedText` (lines 1–4, skipping `[Candidate]`-only lines, empty lines, and section headings) for a short non-date header title `<= 60` chars, falling back to `fallbackTitle` truncated cleanly to 60 chars, or `null`.
  - Extend `CvConfirmResponse` with optional `proposedTitle?: string | null` (backward-compatible with existing tests using `toMatchObject`).
  - Add `SavedCvRead`: `{ data: CvReadData; depth: AiDepth; readAt: string }`.
  - Add `SavedCv` (client-facing shape returned by `/api/account/cv/**`, omitting internal `employerMap`):
    `{ id: string; name: string; anonymisedText: string; wordCount: number; employerMode: EmployerMode; inUse: boolean; read: SavedCvRead | null; createdAt: string; updatedAt: string }`.
  - Add `CvSaveRequest`: `CvConfirmRequest & { name: string; inUse?: boolean }`.
  - Add `CvUpdateRequest`: `{ name?: string; inUse?: true }`.
  - Extend `CV_ERROR_REASONS` with `'cv-limit-reached'`, `'cv-not-found'`, `'invalid-cv-name'`.
- **`shared/utils/cvRead.ts`**:
  - Update `CvReadRequest` to `{ cvId: string; depth: AiDepth }` (no longer extends `CvConfirmRequest`).
  - Update `CvReadResponse` to `{ cvId: string; cv: CvReadData; depth: AiDepth; readAt: string }`.
  - Update stale JSDoc comments on `CvReadRequest` / `CvReadResponse`.

### Layer 2: Server Firestore Store, Transactions, and Size Checks (`server/utils/cv/saved.ts`, `server/utils/consumer/account.ts`)

- **Sub-collection path:** `consumer_accounts/{uid}/saved_cvs/{cvId}` (`SAVED_CVS_SUBCOLLECTION = 'saved_cvs'`).
  - `firestore.rules` already enforces `allow read, write: if false` on `consumer_accounts/{uid}/{document=**}` — confirmed in `firestore.rules` lines 92–97. `tests/firestore.spec.ts` adds explicit assertions for `consumer_accounts/alice/saved_cvs/cv1`.
  - `deleteConsumerAccount` in `server/utils/consumer/account.ts` line 402 already calls `await db.recursiveDelete(ref)` on `consumer_accounts/{uid}`, which deletes `saved_cvs` and all stored `read` data automatically. `server/utils/consumer/tests/account.spec.ts` adds a unit test asserting `saved_cvs` docs are deleted when the account is deleted.
- **Document size guard (`assertSavedCvFitsFirestoreLimit`):**
  - Checks `Buffer.byteLength(anonymisedText, 'utf8') <= CV_MAX_SAVED_TEXT_BYTES` and `Buffer.byteLength(JSON.stringify(docPayload), 'utf8') <= CV_MAX_DOC_BYTES`.
  - Throws `cvError('text-too-long')` (HTTP 400) if exceeded before any Firestore write runs.
- **Firestore transaction invariants (`server/utils/cv/saved.ts`):**
  - All mutations read the `saved_cvs` collection reference (`<= 10` small docs) inside `db.runTransaction(async (tx) => ...)`:
    - `countSavedCvs(uid, { db })`: fast count check (`saved_cvs.count().get()` or `.get().size`) used as an early pre-flight guard in `POST /api/account/cv/upload` before reading multipart bytes.
    - `listSavedCvs(uid, { db })`: reads `saved_cvs` ordered by `createdAt` desc and maps to client-safe `SavedCv[]` (omitting `employerMap`).
    - `getSavedCvForServer(uid, cvId, { db })`: reads a single `saved_cvs/{cvId}` doc including `employerMap` for `read.post.ts`, throwing `cvError('cv-not-found')` if absent.
    - `saveSavedCv(uid, input, { db, now })`: inside `runTransaction`, checks `consumer_accounts/{uid}` exists (`404`), reads `saved_cvs`, rejects `snapshot.size >= CV_MAX_SAVED` with `cvError('cv-limit-reached')`, forces `inUse = snapshot.empty ? true : (input.inUse ?? true)`, clears `inUse: false` on any existing doc with `inUse === true` when `inUse` is `true`, creates the new doc with `doc()` auto-id, and returns the client-safe `SavedCv`.
    - `updateSavedCv(uid, cvId, patch, { db, now })`: inside `runTransaction`, reads `saved_cvs`, finds `cvId` (or throws `cvError('cv-not-found')`), validates `name` / `inUse === true`, clears `inUse: false` on other active docs if switching `inUse`, updates target doc + `updatedAt`, and returns `{ cv, cvs }`.
    - `deleteSavedCv(uid, cvId, { db, now })`: inside `runTransaction`, reads `saved_cvs` ordered by `createdAt` desc, finds `cvId` (or throws `cvError('cv-not-found')`), deletes it, and if it was `inUse` (or no remaining doc has `inUse`), promotes the newest remaining doc to `inUse: true`. Returns `{ deleted: true, inUseId: string | null }`.
    - `claimFreeCvReadAndSaveResult(uid, cvId, read, { db, now })`: single Firestore transaction that checks `consumer_accounts/{uid}.freeCvReadUsedAt === null` and `saved_cvs/{cvId}` exists, verifies doc size with `read` fits `CV_MAX_DOC_BYTES`, then atomically writes `freeCvReadUsedAt` + `freeCvReadDepth` on `consumer_accounts/{uid}` AND `read` on `saved_cvs/{cvId}`. (Replaces calling `claimFreeCvRead` alone in `read.post.ts`, preventing partial state where the free read is consumed but the result fails to save.)
- **Doc ID validation:** `isValidSavedCvId(id)` rejects empty strings, `/`, `.` / `..`, or overly long IDs (`<= 128` chars) with HTTP 400 before touching Firestore.

### Layer 3: Server API Handlers (`server/api/account/cv/**`)

All handlers follow `defineConsumerHandler`, call `requireConsumerAccountsEnabled()` first (`404` when off), rate-limit (`limitConsumerByIp` + `limitConsumerByUser` on costly writes/reads), authenticate with `requireConsumer(event)`, and return opaque messages (`CODE_STANDARDS.md` §9.3–§9.4):

| Route                          | Rate limits (`CONSUMER_IP_LIMITS` / `CONSUMER_USER_LIMITS`)              | Behaviour                                                                                                                                                                                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/account/cv`          | IP `cvList: 60/min`                                                      | Lists `{ cvs: SavedCv[] }` newest first (no `employerMap`).                                                                                                                                                                                                   |
| `POST /api/account/cv`         | IP `cvSave: 20/min`, User `cvSave: 20/15min`                             | Validates `CvSaveRequest`, re-runs `anonymiseCvRequest`, checks size caps, saves via `saveSavedCv` transaction; returns `201` `{ cv: SavedCv }`.                                                                                                              |
| `PATCH /api/account/cv/[id]`   | IP `cvUpdate: 30/min`                                                    | Validates `id` and `{ name?: string, inUse?: true }`, updates via `updateSavedCv` transaction; returns `{ cv: SavedCv, cvs: SavedCv[] }`.                                                                                                                     |
| `DELETE /api/account/cv/[id]`  | IP `cvDelete: 20/min`                                                    | Validates `id`, deletes via `deleteSavedCv` transaction; returns `{ deleted: true, inUseId: string                                                                                                                                                            | null }`. |
| `POST /api/account/cv/upload`  | Existing `cvUpload` IP + User                                            | Checks `countSavedCvs(uid) < 10` before reading multipart body (`409 cv-limit-reached`); then extracts & strips as before.                                                                                                                                    |
| `POST /api/account/cv/confirm` | Existing `cvConfirm` IP                                                  | Stateless preview: runs `anonymiseCvRequest`, syncs changed `payDataConsent`, returns `{ anonymisedText, employerMode, employerMap, proposedTitle }`.                                                                                                         |
| `POST /api/account/cv/read`    | Existing `cvRead` IP + User + `emailVerified` + `acquireCvReadLock(uid)` | Parses `{ cvId, depth }`, checks `freeCvReadUsedAt === null` inside lock, loads `saved_cvs/{cvId}`, calls `readCvWithAi({ anonymisedText, employerMap, depth })`, saves atomically via `claimFreeCvReadAndSaveResult`, returns `{ cvId, cv, depth, readAt }`. |

### Layer 4: Client Composables (`app/composables/`)

- **`app/composables/useSavedCvs.ts`**:
  - Holds `useState<{ uid: string; items: SavedCv[]; loaded: boolean } | null>('consumer-saved-cvs', () => null)` scoped by `useCurrentUser()?.uid` so a user switch or sign-out in the same tab never leaks another user's CVs.
  - Exposes `cvs` (computed sorted newest-first, `[]` if wrong/null `uid`), `inUseCv`, `count`, `isAtLimit` (`count >= 10`), `loading`, `error`, `loadCvs(force?)`, `saveCv(request)`, `renameCv(id, name)`, `setInUseCv(id)`, `deleteCv(id)`, `applyReadResult(response)`, `clearSavedCvs()`, and `errorMessage(error)`.
- **`app/composables/useCvUpload.ts`**:
  - Keeps `uploadCv`, `confirmCv`, `readCv({ cvId, depth })` (calls `POST /api/account/cv/read` and updates `useSavedCvs().applyReadResult(response)`), and `errorMessage` (supporting the new `CV_ERROR_REASONS`). Removes the old "nothing from the CV is saved" comment and `cvDraft` tab-only draft workaround (since `read` is now persisted on the `SavedCv` in `useSavedCvs`).
- **`app/composables/useConsumerAccount.ts`**:
  - Calls `useSavedCvs().clearSavedCvs()` on `signOut` and `deleteAccount` so state is always cleared immediately.

### Layer 5: Pages & Components (`app/pages/account/`, `app/components/Account/`, `app/pages/privacy-policy.vue`)

- **`app/components/Account/CvUpload.vue`** and **`app/pages/account/cv.vue`**:
  - `cv.vue` loads both `profile` and `useSavedCvs().loadCvs()` on mount. If `isAtLimit` (`>= 10`), renders a clear cap-reached notice with a `<NuxtLink to="/account/cvs">` instead of the upload form.
  - `CvUpload.vue` renders a 4-step breadcrumb (`Upload` → `Check details` → `Confirm and save` → `AI read (optional)`).
  - Steps 1 (`upload`) and 2 (`review`) render inside a white `rounded-3xl` card.
  - Step 3 (`preview` = Confirm and save) renders the `min-[900px]:grid-cols-3` two-column layout: preview card (`col-span-2`) + sticky `"Happy with it?"` panel (`col-span-1`, `cvName` max 60 chars pre-filled with `proposedTitle ?? profile.jobTitle`, `"Use this CV for my results"` checkbox ticked by default & naming the replaced in-use CV, `Save CV`, `Upload a different CV`, lock privacy note).
  - Step 4 (`saved`) renders the confirmation banner, collapsed named CV card (`grid-rows-[0fr]` / `grid-rows-[1fr]` toggle with `overflow-hidden` direct child) + `"See all your CVs"` link (`/account/cvs`), beside the optional `"Have an AI read it?"` panel (`"Read my CV"` calling `POST /api/account/cv/read` with `{ cvId: savedCv.id, depth }`, `"Not now"` dismissing to a quiet note with link to `/account/cvs`). When the AI read completes, displays `<AccountCvReadResult :cv="savedCv.read.data" :display-name="displayName" />`.
- **`app/pages/account/cvs.vue`** & **`app/components/Account/SavedCvDetail.vue`**:
  - Uses `<AccountPageShell>`, header `"Back to your account"` (`/account`), `"Your CVs"`, subtitle, `"Upload a CV"` control (at 10 CVs, shows inline message `"You already have 10 saved CVs. Delete one first."` instead of navigating).
  - Shows `"N of 10 saved"`. Empty state links to `/account/cv`.
  - Desktop (`min-[900px]:grid-cols-5`): selectable CV list (`col-span-2`, each row showing name, saved date, `"AI read · <depth>"` or `"AI not read"`, `"In use"` pill) beside sticky `<section data-testid="saved-cvs-viewer">` (`col-span-3`) containing `<AccountSavedCvDetail />`.
  - Mobile (`< 900px`): each list item expands/collapses `<AccountSavedCvDetail />` inside `<div class="min-[900px]:hidden grid transition-all duration-300 ease-in-out" :class="isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'">` (`CODE_STANDARDS.md` §5).
  - Selecting via `?cv=<id>` query param opens that CV on initial load (falling back to the `inUse` CV or newest CV on desktop).
  - `<AccountSavedCvDetail />` handles:
    - Inline rename form (`maxlength="60"`, Enter or Save submits `PATCH`, Cancel aborts).
    - `"Use for my results"` button (`PATCH { inUse: true }`) or `"Used for your results"` badge.
    - `"Delete"` button revealing inline confirmation (`Delete "<name>"? This can't be undone.` + `Delete` / `Cancel`, never `window.confirm`). When `cv.read !== null`, the confirmation also says its AI read is deleted with it and the free read is not given back.
    - Anonymised text `<pre>` + stored `<AccountCvReadResult />` when `cv.read !== null` (or optional free AI read trigger when `cv.read === null`, `emailVerified`, and `!freeReadUsed`).
  - Note on Playwright strict selectors: desktop viewer lives under `data-testid="saved-cvs-viewer"` and mobile accordion lives under `data-testid="saved-cvs-list"` so tests can scope selectors to the active container without duplicate-testid collisions.
- **`app/pages/account/index.vue`**:
  - Calls `loadCvs()` on mount alongside `loadProfile()` (independently caught so a CV fetch failure degrades only the CV card with a retry button, never hiding the profile dashboard).
  - Renders `"Your CVs"` card (`min-[900px]:col-span-2`) with `"N of 10"` count, saved CV rows (showing up to 3, `inUse` CV first and outlined with `"In use"` badge, each linking to `/account/cvs?cv=<id>`), `"Manage CVs"` (`/account/cvs`), and `"Upload a CV"` (`/account/cv`, or disabled/message at 10).
- **`app/pages/privacy-policy.vue`**:
  - Keeps Section 7 gated on `consumerAccountsEnabled`; updates `privacy-policy.consumers.body.4` (and `body.3` / optional `body.5` if added to the loop) with `[JOSH_WORDING: ...]` copy detailing saved anonymised text, CV names, AI read results, purpose, retention, and deletion.

## Risks / Trade-offs

- **Real employer names are stored (Josh, 2026-12-19).** With "Remove them for me", `employerMap` holds the real names behind the placeholders and the stored read contains them. Josh chose to keep them so reads show real names, and to say so in the privacy policy and the lock note; the never-sent-to-the-AI promise is unchanged.
- **Save re-anonymises from the original request.** `POST /api/account/cv` runs `anonymiseCvRequest` again rather than storing the preview; it is deterministic, and a test pins that the saved text equals what confirm returned for the same request.

- **Existing mocked e2e specs intercepting `/api/account`:** Both `e2e/consumer-auth.spec.ts` and `e2e/consumer-profile.spec.ts` have catch-all `method === 'GET'` handlers on `/\/api\/account(\/|$)/` that assume `GET` is `GET /api/account`. When `app/pages/account/index.vue` calls `GET /api/account/cv` on mount, those mocks must explicitly route `path === '/api/account/cv'` to `{ cvs: [] }` first. Explicitly tasked in `tasks.md`.
- **Two-column desktop vs. mobile accordion DOM duplication:** Rendering `<AccountSavedCvDetail>` in both the desktop viewer and mobile accordion avoids hydration mismatches and CSS resize flickers, at the cost of having inactive DOM nodes hidden by responsive Tailwind classes. Scoping test assertions to `saved-cvs-viewer` (desktop) vs. `saved-cvs-list` (mobile) and keeping `renamingId`/`deletingId` state lifted in `cvs.vue` prevents divergent state across viewport resizes.
- **Per-file 80% coverage threshold (`vitest.config.ts`):** Every new `server/**` file (`server/utils/cv/saved.ts`, `server/api/account/cv/index.get.ts`, `index.post.ts`, `[id].patch.ts`, `[id].delete.ts`) and `app/composables/useSavedCvs.ts` must have dedicated unit tests achieving ≥ 80% statements, branches, functions, and lines.
- **No production data migration needed:** No CVs were persisted before this change (`saved_cvs` is brand new); existing `consumer_accounts/{uid}` documents with `freeCvReadUsedAt` set simply remain read-locked for the free read and show `0 of 10` CVs until the user uploads and saves one.
