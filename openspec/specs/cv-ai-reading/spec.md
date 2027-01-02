# cv-ai-reading Specification

## Purpose

Defines UK-only, switch-gated AI reading of server-anonymised CV text via Anthropic (`claude-sonnet-5-5`, `claude-opus-5-5`, `claude-fable-5-2`) into `CV_SCHEMA`, depth selection for the one-time free first read, Redis-locked concurrency protection, strict output validation, employer restoration, opaque error handling without regex fallback, and minimal server persistence until 3a's confirm form.

## Requirements

### Requirement: Depth choice, one-time free first read enforcement and concurrent-read lock

After saving a CV on `/account/cv` (or when viewing a saved CV on `/account/cvs`), a verified consumer SHALL be able to choose one of three AI depths (`base` → `claude-sonnet-5-5`, `deeper` → `claude-opus-5-5`, `deepest` → `claude-fable-5-2`) in `CvReadPanel.vue` (or skip with `"Not now"` on `/account/cv` post-save). User-facing depth labels and descriptions MUST come from shared i18n keys (`account.depths.*` in `en-GB` and `en-US`).

- **Free first read:** While both `consumer_accounts/{uid}.freeCvReadUsedAt` and the email's `consumer_email_claims` record say the free read is unused, the read is free at any depth: `CvReadPanel.vue` shows no credit prices, buttons read `"Read my CV"`, and `POST /api/account/cv/read` executes `claimFreeCvReadAndSaveResult` without spending credits.
- **Paid reads (after the free first read):** Every subsequent CV AI read — both a never-read CV and reading an already-read CV again — costs credits by depth from the server-side settings doc (`getToolCreditCost('cv_reread', depth)`, defaulting to `1 / 2 / 3` for `base / deeper / deepest`), shown via live `toolCosts` in `CvReadPanel.vue`. `CvReadPanel.vue` shows each depth's credit price, displays `"You have {balance} credits"` beside `"Read with AI · {cost} credits"` (one press spends), allows selecting an unaffordable depth to view its price while disabling the submit button with `"You need {cost} credits, you have {balance}."` and a `"Top up"` link carrying `returnTo` to `/account/credits` (returning back to the CV after checkout with `"100 credits added. You can read your CV now."`). `POST /api/account/cv/read` resolves `cost` once before checking the balance, calling Anthropic, and passing that same `cost` into the saving transaction, refusing short balances with HTTP `402` (`reason: 'insufficient-credits'`) without saving or charging.
- **Default AI depth:** When `profile.defaultAiDepth` is `null`, no depth is pre-selected; when set, that depth is pre-selected with a `"Your default"` tag. Whenever the chosen depth differs from `defaultAiDepth`, `"Make this my default"` tickbox appears above the submit button; ticking it persists `defaultAiDepth` when the read succeeds.
- **Concurrent-read lock:** Concurrent submissions for the same user MUST remain guarded by the Upstash Redis lock (`SET cv-read-lock:<uid> <token> NX EX 120`, falling back to per-instance memory only when Redis is not configured or unavailable) released in `finally` across both success and failure paths, refusing an overlapping request with HTTP `409` (`reason: 'read-in-progress'`) so two simultaneous reads can never spend the same credits or run Anthropic twice.

#### Scenario: Free first read succeeds at any chosen depth

- **WHEN** a verified consumer whose email has not used its free CV read chooses `base`, `deeper`, or `deepest` and submits `{ cvId, depth }` for one of their saved CVs
- **THEN** `CvReadPanel.vue` shows no credit prices, `POST /api/account/cv/read` acquires the per-user lock, calls Anthropic, atomically records `freeCvReadUsedAt`, `freeCvReadDepth`, `consumer_email_claims.freeCvReadUsed`, and `{ data, depth, readAt }` on `saved_cvs/{cvId}` without deducting credits, releases the lock, and returns HTTP `200` with `{ cvId, cv, depth, readAt }`

#### Scenario: User skips the optional AI read after saving

- **WHEN** a user saves a CV on `/account/cv` and clicks `"Not now"` on the AI read panel
- **THEN** no AI read request is sent, `freeCvReadUsedAt` remains `null`, and the saved CV shows `"Not read"` on `/account/cvs`

#### Scenario: A read after the free one is a paid read, refused without calling the AI when credits are short

- **WHEN** a consumer whose `freeCvReadUsedAt` is non-null (or whose email used the free read on a deleted account) views `CvReadPanel.vue` or calls `POST /api/account/cv/read` with insufficient credits
- **THEN** the read is treated as a paid read (using the live `cv_reread` prices by depth — never `"coming soon"` or `free-read-already-used`), `POST /api/account/cv/read` responds with HTTP `402` (`reason: 'insufficient-credits'`) when credits are short without calling Anthropic, and when credits are sufficient it charges the depth cost on AI success

#### Scenario: Paid CV read succeeds on an already-read CV and spends free credits first

- **WHEN** a verified consumer with `freeCvReadUsedAt` set and `12` credits (`10` welcome + `2` bought) reads an already-read CV again at `deeper` (`2` credits)
- **THEN** `POST /api/account/cv/read` calls Anthropic, atomically writes the `'spend'` ledger entry (`-2`, `toolId: 'cv_reread'`, `depth: 'deeper'`, `targetId`, `targetName`, free-first allocation), updates `creditsBalance` to `10` and `saved_cvs/{cvId}.read`, and returns the updated read and balance

#### Scenario: Insufficient credits disables read button and Top up returns to the CV after checkout

- **WHEN** a verified consumer with `1` credit selects `deepest` (`3` credits) on a paid CV read
- **THEN** `CvReadPanel.vue` displays `"You need 3 credits, you have 1."`, disables the submit button, and provides `"Top up"` linking to `/account/credits?returnTo=/account/cvs?cv={id}#buy`, which returns to `/account/cvs?cv={id}&depth=deepest&toppedUp=100` after checkout showing `"100 credits added. You can read your CV now."` with `deepest` still picked, and then removes `toppedUp` and `depth` from the address so a refresh doesn't show the banner again

#### Scenario: Default depth pre-selects choice and Make this my default updates it on read

- **WHEN** a consumer with `defaultAiDepth: null` selects `deeper`, ticks `"Make this my default"`, and completes a CV read
- **THEN** `defaultAiDepth` is persisted as `'deeper'`, subsequent `CvReadPanel.vue` panels pre-select `deeper` with `"Your default"`, and `"Make this my default"` is hidden until they select a different depth

#### Scenario: Concurrent duplicate read is refused without calling Anthropic

- **WHEN** a second `POST /api/account/cv/read` request for the same `uid` arrives while `cv-read-lock:<uid>` is held
- **THEN** the server responds with HTTP `409` (`reason: 'read-in-progress'`) without calling Anthropic, altering `freeCvReadUsedAt`, or spending credits, and the first request releases the lock when it finishes or fails

### Requirement: Strict output validation, employer restoration and zero regex fallback

Before returning, the server MUST verify `stop_reason === 'end_turn'`, parse the JSON response, validate against `CV_SCHEMA`, and restore real employer names via `restoreEmployerPlaceholders`. On any runtime provider or output failure (429, 529, 5xx, timeout, refusal, `max_tokens`, malformed JSON, or schema mismatch), the server MUST return an opaque HTTP `503` without naming Anthropic, MUST NOT fall back to regex parsing, MUST release the lock, MUST NOT mark `freeCvReadUsedAt`, and MUST NOT deduct any credits, while the UI displays `"We couldn't read your CV just now. No credits were taken."` and changes the button to `"Try again"`.

#### Scenario: Provider rate limit, overload, 5xx, connection failure, or timeout returns opaque 503 without using the free read

- **WHEN** Anthropic returns HTTP 429, HTTP 529 (overloaded), 5xx, fails to connect, or times out
- **THEN** `POST /api/account/cv/read` responds with an opaque HTTP `503` (never naming Anthropic), `freeCvReadUsedAt` and `creditsBalance` remain untouched, the lock is released, and `CvReadPanel.vue` displays `"We couldn't read your CV just now. No credits were taken."` with `"Try again"` and a link to `/account/profile?mode=manual`

#### Scenario: Refusal, max_tokens truncation, or schema mismatch is rejected without using the free read

- **WHEN** Anthropic responds with `stop_reason: 'refusal'`, `stop_reason: 'max_tokens'`, malformed JSON, or JSON missing required `CV_SCHEMA` fields
- **THEN** `POST /api/account/cv/read` responds with an opaque HTTP `503` (`reason: 'ai-output-invalid'`) without calling `restoreEmployerPlaceholders`, setting `freeCvReadUsedAt`, or deducting credits, and releases the lock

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

### Requirement: Persist AI read results on the saved CV and display status per CV

`saved_cvs/{cvId}` SHALL persist `read: { data: CvReadData; depth: AiDepth; readAt: string } | null`. On a successful read, the server MUST check `CV_MAX_DOC_BYTES` and atomically update `saved_cvs/{cvId}.read` alongside either the free-read markers (first read) or the credit spend entry and `creditsBalance` deduction (paid reads). Deleting a saved CV MUST delete its `read` without clearing `freeCvReadUsedAt` or refunding spent credits. Saved CVs with `read !== null` SHALL display `"AI read · <depth>"`, render `CvReadData` (substituting `profile.displayName` for `[Candidate]`), offer `"Confirm & edit your profile"` (`/account/profile?cv=<cvId>`) on `/account/cv`, and continue to render `CvReadPanel.vue` on `/account/cvs` so the user can re-read the CV with credits. On `/account/cvs` (`SavedCvDetail.vue`), when `cv.read !== null`, the link to `/account/profile?cv=<cvId>` (`saved-cv-confirm-profile`) MUST be shown above the anonymised CV text (`saved-cv-text`) and `AccountCvReadResult` so the user sees it without scrolling past the whole read, and its copy (`[JOSH_WORDING: ...]`) MUST state that confirming leads to their CV score.

#### Scenario: Structured CV output is stored on the CV and reopens on /account/cvs

- **WHEN** `POST /api/account/cv/read` succeeds for saved CV `cv1` at depth `deeper`
- **THEN** `consumer_accounts/{uid}/saved_cvs/cv1` stores `{ data, depth: 'deeper', readAt }` with restored employer names, `/account/cvs` labels `cv1` with the translated `deeper` read status, and reopening `cv1` later displays the stored structured sections alongside `CvReadPanel.vue` for paid re-reads without another automatic AI call

#### Scenario: Deleting a read CV deletes its read result while keeping the free-read marker

- **WHEN** a user deletes `cv1` (which has a stored AI read) via `DELETE /api/account/cv/cv1`
- **THEN** `cv1` and its stored `read` result are removed from Firestore, while `consumer_accounts/{uid}.freeCvReadUsedAt` remains set

#### Scenario: Completed AI read links straight to the confirm profile form

- **WHEN** a saved CV has `read !== null` on `/account/cv`
- **THEN** the UI displays a `"Confirm & edit your profile"` action linking to `/account/profile?cv=<cvId>`
- **AND WHEN** a saved CV has `read !== null` on `/account/cvs` (`SavedCvDetail.vue`)
- **THEN** `saved-cv-confirm-profile` appears above `saved-cv-text` and `AccountCvReadResult`, states that confirming leads to the CV score, and links to `/account/profile?cv=<cvId>`

### Requirement: AI usage recording for CV reads

`readCvWithAi` SHALL call Anthropic exclusively through `callTrackedAi` (`server/utils/aiUsage.ts`) with `toolId: 'cv_reread'`, `depth`, and `country`, recording token usage, computed USD cost, duration, outcome (`'worked'`, `'failed'`, or `'timed_out'`), and `creditsCharged` (`0` for the free first read or any failed/timed-out read, else the charged credit cost).

#### Scenario: Free, paid, and failed CV reads record usage accurately

- **WHEN** `POST /api/account/cv/read` runs a free read, a paid read, or a read that fails after Anthropic returns `usage`
- **THEN** `ai_usage_records` and `ai_usage_summaries` record `'cv_reread'` at that `depth` and `country` with `creditsCharged: 0` (free/failed) or the charged cost (paid) and never block or fail the response if the write fails
