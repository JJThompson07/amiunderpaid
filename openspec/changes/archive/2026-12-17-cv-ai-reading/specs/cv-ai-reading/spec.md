<!-- cspell:ignore anthropic Thamesford -->

## Purpose

Defines UK-only, switch-gated AI reading of server-anonymised CV text via Anthropic (`claude-sonnet-5-5`, `claude-opus-5-5`, `claude-fable-5-2`) into `CV_SCHEMA`, depth selection for the one-time free first read, Redis-locked concurrency protection, strict output validation, employer restoration, opaque error handling without regex fallback, and minimal server persistence until 3a's confirm form.

## ADDED Requirements

### Requirement: Feature switch, UK-only gating, verified consumer auth and rate limits for AI CV reading

The AI CV reading endpoint (`POST /api/account/cv/read`) MUST remain behind the `consumerAccountsEnabled` feature switch (`requireConsumerAccountsEnabled()` called first, returning HTTP 404 when off), MUST be wrapped in `defineConsumerHandler`, MUST require a signed-in UK consumer (`requireConsumer(event)`), MUST enforce per-IP and per-user rate limits (`limitConsumerByIp` and `limitConsumerByUser`, returning HTTP 429 with `Retry-After`), MUST require a verified email address (`emailVerified === true`, rejecting unverified callers with HTTP 403 `reason: 'email-verification-required'`), MUST validate the confirm-shaped payload (`text`, `candidateName`, `employerMode`, `editedText`, `aiConsent`, `payDataConsent`) plus `depth` with the same bounds and checks as `POST /api/account/cv/confirm`, and MUST reject requests without `aiConsent === true` (`400`, `reason: 'ai-consent-required'`).

#### Scenario: AI CV read returns 404 when feature switch is off

- **WHEN** `consumerAccountsEnabled` is `false` and a client calls `POST /api/account/cv/read`
- **THEN** the server responds with HTTP 404 and an opaque error message without reading the body, touching Firestore, or calling Anthropic

#### Scenario: Unauthenticated or unverified caller is rejected

- **WHEN** `consumerAccountsEnabled` is `true` and a caller invokes `POST /api/account/cv/read` without a valid Firebase Bearer ID token, or with an unverified email (`emailVerified: false`)
- **THEN** the server responds with HTTP 401 (missing/invalid token) or HTTP 403 (`reason: 'email-verification-required'`) and makes no Anthropic API call

#### Scenario: Missing AI consent is rejected

- **WHEN** `POST /api/account/cv/read` is called without `aiConsent: true`
- **THEN** the server responds with HTTP 400 (`reason: 'ai-consent-required'`) without calling Anthropic

### Requirement: Depth choice, one-time free first read enforcement and concurrent-read lock

On `/account/cv`, after reviewing their anonymised text, a verified consumer with an unused free first read SHALL be able to choose one of three AI depths (`base` → `claude-sonnet-5-5`, `deeper` → `claude-opus-5-5`, `deepest` → `claude-fable-5-2`) for their free first CV read, with user-facing depth labels and descriptions sourced from i18n (`en-GB` and `en-US`) as `[JOSH_WORDING: ...]` placeholders until final labels are chosen (never exposing internal working names `Base`, `Deeper`, or `Deepest` as final copy). Once `consumer_accounts/{uid}.freeCvReadUsedAt` is set, `/account/cv` MUST disable further AI reads (informing the user that re-reads switch on with credits) and `POST /api/account/cv/read` MUST refuse subsequent requests with HTTP 403 (`reason: 'free-read-already-used'`). Concurrent submissions for the same user MUST be guarded by an Upstash Redis lock (`SET cv-read-lock:<uid> <token> NX EX 120`, falling back to a per-instance in-memory lock only when Redis is not configured or unavailable) released in `finally` across both success and failure paths, refusing an overlapping request with HTTP 409 (`reason: 'read-in-progress'`) without calling Anthropic or marking the free read used.

#### Scenario: Free first read succeeds at any chosen depth

- **WHEN** a verified consumer with `freeCvReadUsedAt: null` chooses `base`, `deeper`, or `deepest` and submits their CV confirm payload with `aiConsent: true`
- **THEN** `POST /api/account/cv/read` acquires the per-user lock, rebuilds the anonymised text server-side, calls the mapped Anthropic model, validates and restores the structured CV, records `freeCvReadUsedAt` and `freeCvReadDepth` on `consumer_accounts/{uid}`, releases the lock, and returns HTTP 200 with `{ cv, depth }`

#### Scenario: Subsequent read is refused until credits launch

- **WHEN** a consumer whose `consumer_accounts/{uid}.freeCvReadUsedAt` is non-null opens `/account/cv` or calls `POST /api/account/cv/read`
- **THEN** the UI shows that their free first read is used and re-reads switch on with credits, and `POST /api/account/cv/read` responds with HTTP 403 (`reason: 'free-read-already-used'`) without calling Anthropic

#### Scenario: Concurrent duplicate read is refused without calling Anthropic

- **WHEN** a second `POST /api/account/cv/read` request for the same `uid` arrives while `cv-read-lock:<uid>` is held
- **THEN** the server responds with HTTP 409 (`reason: 'read-in-progress'`) without calling Anthropic or altering `freeCvReadUsedAt`, and the first request releases the lock when it finishes or fails

### Requirement: Server-rebuilt anonymised-text-only Anthropic call with structured CV schema

The server MUST NOT accept pre-stripped text or an employer map from the client: `POST /api/account/cv/read` MUST rebuild the anonymised text (`[Candidate]` and `Employer N` placeholders when chosen, never the uploaded file or unstripped contact details) and `employerMap` itself using the shared server anonymisation logic before calling Anthropic. The server MUST read `anthropicApiKey` solely from private `useRuntimeConfig()` (returning an opaque HTTP 500 if unset). Requests MUST pass `system: buildCvPrompt()` (with a monthly UTC `TODAY` string so the prompt remains current after December 2026, and with `cache_control` on the system text block only, never on the CV text, since the pre-flight showed all three models cache the 2,634-token prompt-and-schema prefix), `max_tokens: 16_000`, `output_config: { effort: 'medium', format: { type: 'json_schema', schema: CV_SCHEMA } }`, and MUST NOT send a `temperature` parameter. Neither the API key, the request payload, nor CV text SHALL ever be logged.

#### Scenario: Unstripped contact details or candidate name in request text are stripped server-side before AI call

- **WHEN** a caller sends `POST /api/account/cv/read` with `text` still containing an email, phone number, candidate name, and employer name under `remove_for_me`
- **THEN** the server strips the email, phone number, and candidate name (`[Candidate]`) and replaces the employer with a server-generated placeholder before calling Anthropic, so none of the unstripped personal details reach the SDK

#### Scenario: Missing or invalid server API key returns opaque 500 without logging secrets

- **WHEN** `anthropicApiKey` is unset in `runtimeConfig`, or Anthropic rejects credentials with HTTP 401/403
- **THEN** the server responds with an opaque HTTP 500, logs at most a redacted message (never the key, payload, or CV text), marks nothing on `consumer_accounts/{uid}`, and releases the lock

#### Scenario: Server-anonymised text is sent with structured output schema and no temperature

- **WHEN** `POST /api/account/cv/read` calls Anthropic for a valid request
- **THEN** it passes `buildCvPrompt()` as the system prompt, the server-anonymised text as the user message, `output_config` with `effort: 'medium'` and `format: { type: 'json_schema', schema: CV_SCHEMA }`, and omits `temperature`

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

### Requirement: Minimal storage and in-memory hand-off until confirm form (3a)

No CV file or raw/anonymised CV text SHALL be stored in Firestore, Firebase Storage, or server logs. Only `freeCvReadUsedAt` and `freeCvReadDepth` SHALL be persisted on `consumer_accounts/{uid}` (server-only in `firestore.rules`, automatically deleted by `DELETE /api/account`). Until 3a adds the editable confirm form and `cv_versions` persistence, the structured `CvReadData` response SHALL be held in client memory on `/account/cv`, displaying `profile.displayName` in place of `[Candidate]` and prompting the user to check extracted job titles, employers, and dates carefully.

#### Scenario: Structured CV output displays in memory with verification prompt and no CV text saved

- **WHEN** `POST /api/account/cv/read` succeeds for `"Employer 1"` (`"Thamesford Manufacturing Ltd"`) and `[Candidate]`
- **THEN** `/account/cv` renders the structured sections (`summary`, `roles`, `careerBreaks`, `skills`, `education`, `certifications`, `projects`, `languages`) with restored employer names, `profile.displayName` shown back, and a prompt to check titles, employers, and dates, while Firestore holds only `freeCvReadUsedAt` and `freeCvReadDepth` on `consumer_accounts/{uid}`
