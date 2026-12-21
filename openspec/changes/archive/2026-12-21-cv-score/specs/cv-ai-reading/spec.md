# cv-ai-reading Specification (Delta)

## MODIFIED Requirements

### Requirement: Server-stored anonymised-text-only Anthropic call with structured CV schema

`POST /api/account/cv/read` MUST read `anonymisedText` and `employerMap` solely from `consumer_accounts/{uid}/saved_cvs/{cvId}` (never client-supplied text/maps), read `anthropicApiKey` solely from private `useRuntimeConfig()` (`500` if unset), and call Anthropic with `buildCvPrompt()`, `max_tokens: 16_000`, `output_config: { effort: 'medium', format: { type: 'json_schema', schema: CV_SCHEMA } }`, and no `temperature`. `buildCvPrompt()` MUST require verbatim copying of role and project lines (mistakes included) and `hasLink: boolean` detection from `[Link]` markers; pre-3b stored docs missing `hasLink` MUST default to `false` on read without logging secrets or CV text.

#### Scenario: Client-supplied text or employer map in POST /api/account/cv/read is ignored

- **WHEN** a caller sends extra `text`, `anonymisedText`, or `employerMap` fields alongside `{ cvId, depth }` to `POST /api/account/cv/read`
- **THEN** the server uses only the `anonymisedText` and `employerMap` stored in `consumer_accounts/{uid}/saved_cvs/{cvId}` and never sends unstripped personal details to the SDK

#### Scenario: Missing or invalid server API key returns opaque 500 without logging secrets

- **WHEN** `anthropicApiKey` is unset in `runtimeConfig`, or Anthropic rejects credentials with HTTP 401/403
- **THEN** the server responds with an opaque HTTP 500, logs at most a redacted message (never the key, payload, or CV text), marks nothing on `consumer_accounts/{uid}` or `saved_cvs/{cvId}`, and releases the lock

#### Scenario: Saved anonymised text is sent with structured output schema and no temperature

- **WHEN** `POST /api/account/cv/read` calls Anthropic for a valid request
- **THEN** it passes `buildCvPrompt()` (requiring verbatim line copying with mistakes preserved and `hasLink` detection from `[Link]` markers) as the system prompt, the stored `anonymisedText` as the user message, `output_config` with `effort: 'medium'` and `format: { type: 'json_schema', schema: CV_SCHEMA }` (including `projects[].hasLink`), and omits `temperature`

#### Scenario: Pre-3b stored AI read without project hasLink loads safely

- **WHEN** `server/utils/cv/saved.ts` reads a pre-3b `saved_cvs/{cvId}` document whose `read.data.projects` entries omit `hasLink`
- **THEN** it normalizes each project with `hasLink: false` and preserves the stored `read` result
