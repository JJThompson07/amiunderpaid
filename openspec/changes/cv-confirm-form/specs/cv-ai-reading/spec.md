## MODIFIED Requirements

### Requirement: Strict output validation, employer restoration and zero regex fallback

Before returning, the server MUST verify `stop_reason === 'end_turn'`, parse the JSON response, validate against `CV_SCHEMA`, and restore real employer names via `restoreEmployerPlaceholders`. On any runtime provider or output failure (429, 529, 5xx, timeout, refusal, `max_tokens`, malformed JSON, or schema mismatch), the server MUST return an opaque HTTP 503 without naming Anthropic, MUST NOT fall back to regex parsing, MUST release the lock, and MUST NOT mark `freeCvReadUsedAt`.

#### Scenario: Provider rate limit, overload, 5xx, connection failure, or timeout returns opaque 503 without using the free read

- **WHEN** Anthropic returns HTTP 429, HTTP 529 (overloaded), 5xx, fails to connect, or times out
- **THEN** `POST /api/account/cv/read` responds with an opaque HTTP 503 (never naming Anthropic), `freeCvReadUsedAt` remains `null`, the lock is released, and the UI offers Retry alongside a direct link to `/account/profile?mode=manual`

#### Scenario: Refusal, max_tokens truncation, or schema mismatch is rejected without using the free read

- **WHEN** Anthropic responds with `stop_reason: 'refusal'`, `stop_reason: 'max_tokens'`, malformed JSON, or JSON missing required `CV_SCHEMA` fields
- **THEN** `POST /api/account/cv/read` responds with an opaque HTTP 503 (`reason: 'ai-output-invalid'`) without calling `restoreEmployerPlaceholders` or setting `freeCvReadUsedAt`, and releases the lock

#### Scenario: Employer placeholders are restored from the server-built map in the validated output

- **WHEN** the server-built `employerMap` maps `"Employer 1"` to `"Thamesford Manufacturing Ltd"` and Anthropic returns valid `CV_SCHEMA` JSON containing `"Employer 1"`
- **THEN** the response returns `"Thamesford Manufacturing Ltd"` in every restored string field

### Requirement: Persist AI read results on the saved CV and display status per CV

`saved_cvs/{cvId}` SHALL persist `read: { data: CvReadData; depth: AiDepth; readAt: string } | null`. On a successful read, the server MUST check `CV_MAX_DOC_BYTES` and atomically set `freeCvReadUsedAt` / `freeCvReadDepth` on `consumer_accounts/{uid}` and `read` on `saved_cvs/{cvId}`. Deleting a saved CV MUST delete its `read` without clearing `freeCvReadUsedAt`. Saved CVs with `read !== null` SHALL display `"AI read · <depth>"`, render `CvReadData` (substituting `profile.displayName` for `[Candidate]`), and offer `"Confirm & edit your profile"` (`/account/profile?cv=<cvId>`).

#### Scenario: Structured CV output is stored on the CV and reopens on /account/cvs

- **WHEN** `POST /api/account/cv/read` succeeds for saved CV `cv1` at depth `deeper`
- **THEN** `consumer_accounts/{uid}/saved_cvs/cv1` stores `{ data, depth: 'deeper', readAt }` with restored employer names, `/account/cvs` labels `cv1` with the translated `deeper` read status, and reopening `cv1` later displays the stored structured sections without another AI call

#### Scenario: Deleting a read CV deletes its read result while keeping the free-read marker

- **WHEN** a user deletes `cv1` (which has a stored AI read) via `DELETE /api/account/cv/cv1`
- **THEN** `cv1` and its stored `read` result are removed from Firestore, while `consumer_accounts/{uid}.freeCvReadUsedAt` remains set

#### Scenario: Completed AI read links straight to the confirm profile form

- **WHEN** a saved CV has `read !== null` on `/account/cv` or `/account/cvs`
- **THEN** the UI displays a `"Confirm & edit your profile"` action linking to `/account/profile?cv=<cvId>`
