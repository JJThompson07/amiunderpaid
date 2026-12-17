<!-- cspell:ignore anthropic Thamesford -->

## Purpose

Defines UK-only, switch-gated AI reading of anonymised CV text via Anthropic (`claude-sonnet-5-5`, `claude-opus-5-5`, `claude-fable-5-2`) into `CV_SCHEMA`, depth selection for the one-time free first read, strict output validation, employer restoration, opaque error handling without regex fallback, and minimal server persistence until 3a's confirm form.

## ADDED Requirements

### Requirement: Feature switch, UK-only gating, verified consumer auth and rate limits for AI CV reading

The AI CV reading endpoint (`POST /api/account/cv/read`) MUST remain behind the `consumerAccountsEnabled` feature switch (`requireConsumerAccountsEnabled()` called first, returning HTTP 404 when off), MUST be wrapped in `defineConsumerHandler`, MUST require a signed-in UK consumer (`requireConsumer(event)`), MUST enforce per-IP and per-user rate limits (`limitConsumerByIp` and `limitConsumerByUser`, returning HTTP 429 with `Retry-After`), MUST require a verified email address (`emailVerified === true`, rejecting unverified callers with HTTP 403 `reason: 'email-verification-required'`), and MUST reject requests without `aiConsent === true` (`400`, `reason: 'ai-consent-required'`).

#### Scenario: AI CV read returns 404 when feature switch is off

- **WHEN** `consumerAccountsEnabled` is `false` and a client calls `POST /api/account/cv/read`
- **THEN** the server responds with HTTP 404 and an opaque error message without reading the body, touching Firestore, or calling Anthropic

#### Scenario: Unauthenticated or unverified caller is rejected

- **WHEN** `consumerAccountsEnabled` is `true` and a caller invokes `POST /api/account/cv/read` without a valid Firebase Bearer ID token, or with an unverified email (`emailVerified: false`)
- **THEN** the server responds with HTTP 401 (missing/invalid token) or HTTP 403 (`reason: 'email-verification-required'`) and makes no Anthropic API call

#### Scenario: Missing AI consent is rejected

- **WHEN** `POST /api/account/cv/read` is called without `aiConsent: true`
- **THEN** the server responds with HTTP 400 (`reason: 'ai-consent-required'`) without calling Anthropic

### Requirement: Depth choice and one-time free first read enforcement

On `/account/cv`, after reviewing their anonymised text, a verified consumer with an unused free first read SHALL be able to choose one of three AI depths (`base` → `claude-sonnet-5-5`, `deeper` → `claude-opus-5-5`, `deepest` → `claude-fable-5-2`) for their free first CV read, with user-facing depth labels and descriptions sourced from i18n (`en-GB` and `en-US`) as `[JOSH_WORDING: ...]` placeholders until final labels are chosen (never exposing internal working names `Base`, `Deeper`, or `Deepest` as final copy). Once `consumer_accounts/{uid}.freeCvReadUsedAt` is set, `/account/cv` MUST disable further AI reads (informing the user that re-reads switch on with credits) and `POST /api/account/cv/read` MUST refuse subsequent requests with HTTP 403 (`reason: 'free-read-already-used'`). Concurrent duplicate submissions for the same user MUST be guarded by an in-flight lock without marking a failed read as used.

#### Scenario: Free first read succeeds at any chosen depth

- **WHEN** a verified consumer with `freeCvReadUsedAt: null` chooses `base`, `deeper`, or `deepest` and submits their anonymised CV text with `aiConsent: true`
- **THEN** `POST /api/account/cv/read` calls the mapped Anthropic model, validates and restores the structured CV, records `freeCvReadUsedAt` and `freeCvReadDepth` on `consumer_accounts/{uid}`, and returns HTTP 200 with `{ cv, depth }`

#### Scenario: Subsequent read is refused until credits launch

- **WHEN** a consumer whose `consumer_accounts/{uid}.freeCvReadUsedAt` is non-null opens `/account/cv` or calls `POST /api/account/cv/read`
- **THEN** the UI shows that their free first read is used and re-reads switch on with credits, and `POST /api/account/cv/read` responds with HTTP 403 (`reason: 'free-read-already-used'`) without calling Anthropic

### Requirement: Anonymised-text-only Anthropic call with structured CV schema and prompt caching

The server MUST send only 2a's anonymised text (`[Candidate]` and `Employer N` placeholders when chosen, never the uploaded file or unstripped contact details) to Anthropic using `@anthropic-ai/sdk`, reading `anthropicApiKey` solely from private `useRuntimeConfig()` (returning an opaque HTTP 500 if unset). Requests MUST use `CV_PROMPT` (with a monthly UTC `TODAY` string for stable prompt caching) in a cached system block (`cache_control: { type: 'ephemeral' }`), `max_tokens: 16_000`, `output_config: { effort: 'medium', format: { type: 'json_schema', schema: CV_SCHEMA } }`, and MUST NOT send a `temperature` parameter. Neither the API key, the request payload, nor CV text SHALL ever be logged.

#### Scenario: Missing server API key returns opaque 500 without logging secrets

- **WHEN** `anthropicApiKey` is unset in `runtimeConfig` and `POST /api/account/cv/read` is called
- **THEN** the server responds with an opaque HTTP 500, marks nothing on `consumer_accounts/{uid}`, and logs no credentials or CV text

#### Scenario: Anonymised text is sent with structured output schema and prompt caching

- **WHEN** `POST /api/account/cv/read` calls Anthropic for a valid request
- **THEN** it passes the cached `CV_PROMPT` system block, the anonymised text as the user message, `output_config` with `effort: 'medium'` and `format: { type: 'json_schema', schema: CV_SCHEMA }`, and omits `temperature`

### Requirement: Strict output validation, employer restoration and zero regex fallback

Before returning, the server MUST verify `stop_reason === 'end_turn'` (rejecting `'refusal'`, `'max_tokens'`, or any other stop reason), parse the JSON text response, validate the full object structure against `CV_SCHEMA` (`summary`, `roles`, `careerBreaks`, `skills`, `education`, `certifications`, `projects`, `languages`), and restore real employer names via `restoreEmployerPlaceholders`. On any provider or output failure (HTTP 429 rate limit, 529 overloaded, timeout, refusal, `max_tokens`, invalid JSON, or schema validation failure), the server MUST return an opaque HTTP 503 (`reason: 'ai-unavailable'`, `'ai-timeout'`, or `'ai-output-invalid'`) without naming Anthropic, MUST NOT fall back to regex parsing, and MUST NOT mark `freeCvReadUsedAt`.

#### Scenario: Provider rate limit, overload, or timeout returns opaque 503 without using the free read

- **WHEN** Anthropic returns HTTP 429, HTTP 529 (overloaded), or times out
- **THEN** `POST /api/account/cv/read` responds with an opaque HTTP 503 (never naming Anthropic), `freeCvReadUsedAt` remains `null`, and the UI offers Retry (noting manual entry arrives in 3a)

#### Scenario: Refusal, max_tokens truncation, or schema mismatch is rejected without using the free read

- **WHEN** Anthropic responds with `stop_reason: 'refusal'`, `stop_reason: 'max_tokens'`, malformed JSON, or JSON missing required `CV_SCHEMA` fields
- **THEN** `POST /api/account/cv/read` responds with an opaque HTTP 503 (`reason: 'ai-output-invalid'`) without calling `restoreEmployerPlaceholders` or setting `freeCvReadUsedAt`

#### Scenario: Employer placeholders are restored in the validated output

- **WHEN** Anthropic returns valid `CV_SCHEMA` JSON containing `"Employer 1"` and `employerMap` maps `"Employer 1"` to `"Thamesford Manufacturing Ltd"`
- **THEN** the response returns `"Thamesford Manufacturing Ltd"` in every restored string field

### Requirement: Minimal storage and in-memory hand-off until confirm form (3a)

No CV file or raw/anonymised CV text SHALL be stored in Firestore, Firebase Storage, or server logs. Only `freeCvReadUsedAt` and `freeCvReadDepth` SHALL be persisted on `consumer_accounts/{uid}` (server-only in `firestore.rules`, automatically deleted by `DELETE /api/account`). Until 3a adds the editable confirm form and `cv_versions` persistence, the structured `CvReadData` response SHALL be held in client memory on `/account/cv`, displaying `profile.displayName` in place of `[Candidate]` and prompting the user to check extracted job titles, employers, and dates carefully.

#### Scenario: Structured CV output displays in memory with verification prompt and no CV text saved

- **WHEN** `POST /api/account/cv/read` succeeds for `"Employer 1"` (`"Thamesford Manufacturing Ltd"`) and `[Candidate]`
- **THEN** `/account/cv` renders the structured sections (`summary`, `roles`, `careerBreaks`, `skills`, `education`, `certifications`, `projects`, `languages`) with restored employer names, `profile.displayName` shown back, and a prompt to check titles, employers, and dates, while Firestore holds only `freeCvReadUsedAt` and `freeCvReadDepth` on `consumer_accounts/{uid}`
