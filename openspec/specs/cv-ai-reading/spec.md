# cv-ai-reading Specification

## Purpose

Defines UK-only, switch-gated AI reading of server-anonymised CV text via Anthropic (`claude-sonnet-5-5`, `claude-opus-5-5`, `claude-fable-5-2`) into `CV_SCHEMA`, depth selection for the one-time free first read, Redis-locked concurrency protection, strict output validation, employer restoration, opaque error handling without regex fallback, and minimal server persistence until 3a's confirm form.

## Requirements

### Requirement: Depth choice, one-time free first read enforcement and concurrent-read lock

After saving a CV on `/account/cv` (or when viewing an unread saved CV on `/account/cvs`), a verified consumer with an unused free first read SHALL be able to choose one of three AI depths (`base` → `claude-sonnet-5-5`, `deeper` → `claude-opus-5-5`, `deepest` → `claude-fable-5-2`) or skip with `"Not now"`. User-facing depth labels and descriptions MUST come from i18n (`en-GB` and `en-US`) as `[JOSH_WORDING: ...]` placeholders until final labels are chosen (never exposing internal working names `Base`, `Deeper`, or `Deepest` as final copy). Once `consumer_accounts/{uid}.freeCvReadUsedAt` is set, the UI MUST disable further AI reads (informing the user that re-reads switch on with credits) and `POST /api/account/cv/read` MUST refuse subsequent requests with HTTP 403 (`reason: 'free-read-already-used'`). Concurrent submissions for the same user MUST be guarded by an Upstash Redis lock (`SET cv-read-lock:<uid> <token> NX EX 120`, falling back to a per-instance in-memory lock only when Redis is not configured or unavailable) released in `finally` across both success and failure paths, refusing an overlapping request with HTTP 409 (`reason: 'read-in-progress'`) without calling Anthropic or marking the free read used.

#### Scenario: Free first read succeeds at any chosen depth

- **WHEN** a verified consumer with `freeCvReadUsedAt: null` chooses `base`, `deeper`, or `deepest` and submits `{ cvId, depth }` for one of their saved CVs
- **THEN** `POST /api/account/cv/read` acquires the per-user lock, loads `anonymisedText` and `employerMap` from `consumer_accounts/{uid}/saved_cvs/{cvId}`, calls the mapped Anthropic model, validates and restores the structured CV, atomically records `freeCvReadUsedAt` and `freeCvReadDepth` on `consumer_accounts/{uid}` and stores `{ data, depth, readAt }` on `saved_cvs/{cvId}`, releases the lock, and returns HTTP 200 with `{ cvId, cv, depth, readAt }`

#### Scenario: User skips the optional AI read after saving

- **WHEN** a user saves a CV on `/account/cv` and clicks `"Not now"` on the AI read panel
- **THEN** no AI read request is sent, `freeCvReadUsedAt` remains `null`, and the saved CV shows `"Not read"` on `/account/cvs`

#### Scenario: Subsequent read is refused until credits launch

- **WHEN** a consumer whose `consumer_accounts/{uid}.freeCvReadUsedAt` is non-null views `/account/cv`, `/account/cvs`, or calls `POST /api/account/cv/read`
- **THEN** the UI shows that their free first read is used and re-reads switch on with credits (even if they deleted the previously read CV), and `POST /api/account/cv/read` responds with HTTP 403 (`reason: 'free-read-already-used'`) without calling Anthropic

#### Scenario: Concurrent duplicate read is refused without calling Anthropic

- **WHEN** a second `POST /api/account/cv/read` request for the same `uid` arrives while `cv-read-lock:<uid>` is held
- **THEN** the server responds with HTTP 409 (`reason: 'read-in-progress'`) without calling Anthropic or altering `freeCvReadUsedAt`, and the first request releases the lock when it finishes or fails

### Requirement: Strict output validation, employer restoration and zero regex fallback

Before returning, the server MUST verify `stop_reason === 'end_turn'` (rejecting `'refusal'`, `'max_tokens'`, or any other stop reason), parse the JSON text response, validate the full object structure against `CV_SCHEMA` (`summary`, `roles`, `careerBreaks`, `skills`, `education`, `certifications`, `projects`, `languages`), and restore real employer names via `restoreEmployerPlaceholders` using the server-built `employerMap`. On any runtime provider or output failure (HTTP 429 rate limit, 529 overloaded, 5xx, connection error, timeout, refusal, `max_tokens`, invalid JSON, or schema validation failure), the server MUST return an opaque HTTP 503 (`reason: 'ai-unavailable'`, `'ai-timeout'`, or `'ai-output-invalid'`) without naming Anthropic, MUST NOT fall back to regex parsing, MUST release the lock, and MUST NOT mark `freeCvReadUsedAt`.

#### Scenario: Provider rate limit, overload, 5xx, connection failure, or timeout returns opaque 503 without using the free read

- **WHEN** Anthropic returns HTTP 429, HTTP 529 (overloaded), 5xx, fails to connect, or times out
- **THEN** `POST /api/account/cv/read` responds with an opaque HTTP 503 (never naming Anthropic), `freeCvReadUsedAt` remains `null`, the lock is released, and the UI offers Retry (noting manual entry arrives in 3a)

#### Scenario: Refusal, max_tokens truncation, or schema mismatch is rejected without using the free read

- **WHEN** Anthropic responds with `stop_reason: 'refusal'`, `stop_reason: 'max_tokens'`, malformed JSON, or JSON missing required `CV_SCHEMA` fields
- **THEN** `POST /api/account/cv/read` responds with an opaque HTTP 503 (`reason: 'ai-output-invalid'`) without calling `restoreEmployerPlaceholders` or setting `freeCvReadUsedAt`, and releases the lock

#### Scenario: Employer placeholders are restored from the server-built map in the validated output

- **WHEN** the server-built `employerMap` maps `"Employer 1"` to `"Thamesford Manufacturing Ltd"` and Anthropic returns valid `CV_SCHEMA` JSON containing `"Employer 1"`
- **THEN** the response returns `"Thamesford Manufacturing Ltd"` in every restored string field

### Requirement: Feature switch, UK-only gating, verified consumer auth and rate limits for saved-CV AI reading

The AI CV reading endpoint (`POST /api/account/cv/read`) MUST remain behind the `consumerAccountsEnabled` feature switch (`requireConsumerAccountsEnabled()` called first, returning HTTP 404 when off), MUST be wrapped in `defineConsumerHandler`, MUST require a signed-in UK consumer (`requireConsumer(event)`), MUST enforce per-IP and per-user rate limits (`limitConsumerByIp` and `limitConsumerByUser`, returning HTTP 429 with `Retry-After`), MUST require a verified email address (`emailVerified === true`, rejecting unverified callers with HTTP 403 `reason: 'email-verification-required'`), and MUST validate `{ cvId, depth }` (`cvId` non-empty valid saved-CV document id; `isAiDepth(depth)`), rejecting invalid payloads with HTTP 400 and missing saved CVs with HTTP 404 (`reason: 'cv-not-found'`).

#### Scenario: AI CV read returns 404 when feature switch is off

- **WHEN** `consumerAccountsEnabled` is `false` and a client calls `POST /api/account/cv/read`
- **THEN** the server responds with HTTP 404 and an opaque error message without reading the body, touching Firestore, or calling Anthropic

#### Scenario: Unauthenticated or unverified caller is rejected

- **WHEN** `consumerAccountsEnabled` is `true` and a caller invokes `POST /api/account/cv/read` without a valid Firebase Bearer ID token, or with an unverified email (`emailVerified: false`)
- **THEN** the server responds with HTTP 401 (missing/invalid token) or HTTP 403 (`reason: 'email-verification-required'`) and makes no Anthropic API call

#### Scenario: Missing or unknown saved CV id is rejected

- **WHEN** `POST /api/account/cv/read` is called with an empty `cvId`, an unknown `depth`, or a `cvId` not present under `consumer_accounts/{uid}/saved_cvs`
- **THEN** the server responds with HTTP 400 (invalid payload) or HTTP 404 (`reason: 'cv-not-found'`) without calling Anthropic

### Requirement: Server-stored anonymised-text-only Anthropic call with structured CV schema

`POST /api/account/cv/read` MUST NOT accept CV text or an employer map from the client: it MUST read `anonymisedText` and `employerMap` solely from the user's server-saved `consumer_accounts/{uid}/saved_cvs/{cvId}` document (which was anonymised on the server when saved, with `[Candidate]`, contact details stripped, and `Employer N` placeholders when chosen). The server MUST read `anthropicApiKey` solely from private `useRuntimeConfig()` (returning an opaque HTTP 500 if unset). Requests MUST pass `system: buildCvPrompt()` (with a monthly UTC `TODAY` string so the prompt remains current after December 2026, and with `cache_control` on the system text block only, never on the CV text), `max_tokens: 16_000`, `output_config: { effort: 'medium', format: { type: 'json_schema', schema: CV_SCHEMA } }`, and MUST NOT send a `temperature` parameter. Neither the API key, the request payload, nor CV text SHALL ever be logged.

#### Scenario: Client-supplied text or employer map in POST /api/account/cv/read is ignored

- **WHEN** a caller sends extra `text`, `anonymisedText`, or `employerMap` fields alongside `{ cvId, depth }` to `POST /api/account/cv/read`
- **THEN** the server uses only the `anonymisedText` and `employerMap` stored in `consumer_accounts/{uid}/saved_cvs/{cvId}` and never sends unstripped personal details to the SDK

#### Scenario: Missing or invalid server API key returns opaque 500 without logging secrets

- **WHEN** `anthropicApiKey` is unset in `runtimeConfig`, or Anthropic rejects credentials with HTTP 401/403
- **THEN** the server responds with an opaque HTTP 500, logs at most a redacted message (never the key, payload, or CV text), marks nothing on `consumer_accounts/{uid}` or `saved_cvs/{cvId}`, and releases the lock

#### Scenario: Saved anonymised text is sent with structured output schema and no temperature

- **WHEN** `POST /api/account/cv/read` calls Anthropic for a valid request
- **THEN** it passes `buildCvPrompt()` as the system prompt, the stored `anonymisedText` as the user message, `output_config` with `effort: 'medium'` and `format: { type: 'json_schema', schema: CV_SCHEMA }`, and omits `temperature`

### Requirement: Persist AI read results on the saved CV and display status per CV

Each saved CV document (`consumer_accounts/{uid}/saved_cvs/{cvId}`) SHALL persist `read: { data: CvReadData; depth: AiDepth; readAt: string } | null`. On any successful AI read, the server MUST check the Firestore document size cap (`CV_MAX_DOC_BYTES`) and atomically record both `freeCvReadUsedAt` / `freeCvReadDepth` on `consumer_accounts/{uid}` and `read` on `saved_cvs/{cvId}` inside one Firestore transaction. Deleting a saved CV MUST delete its stored `read` result without clearing `freeCvReadUsedAt`. Each saved CV on `/account/cvs` SHALL display `"AI read · <depth>"` (using the translated depth label, never raw working names) when `read !== null` or `"Not read"` when `read === null`, and SHALL render the stored `CvReadData` (displaying `profile.displayName` in place of `[Candidate]` and prompting the user to check titles, employers, and dates) whenever the CV is opened.

#### Scenario: Structured CV output is stored on the CV and reopens on /account/cvs

- **WHEN** `POST /api/account/cv/read` succeeds for saved CV `cv1` at depth `deeper`
- **THEN** `consumer_accounts/{uid}/saved_cvs/cv1` stores `{ data, depth: 'deeper', readAt }` with restored employer names, `/account/cvs` labels `cv1` with the translated `deeper` read status, and reopening `cv1` later displays the stored structured sections without another AI call

#### Scenario: Deleting a read CV deletes its read result while keeping the free-read marker

- **WHEN** a user deletes `cv1` (which has a stored AI read) via `DELETE /api/account/cv/cv1`
- **THEN** `cv1` and its stored `read` result are removed from Firestore, while `consumer_accounts/{uid}.freeCvReadUsedAt` remains set
