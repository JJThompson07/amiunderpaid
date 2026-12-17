<!-- cspell:ignore anthropic subcollection Thamesford -->

## Context

Sub-phase **2a** (`cv-upload`) established `/account/cv`, `POST /api/account/cv/upload`, and `POST /api/account/cv/confirm` behind `consumerAccountsEnabled` (`nuxt.config.ts`), `server/middleware/consumer-account-gate.ts`, `app/middleware/consumer-enabled.ts`, and `app/middleware/consumer.ts`. `POST /api/account/cv/confirm` rebuilds the anonymised text server-side from `CvConfirmRequest` and returns `{ anonymisedText, employerMode, employerMap }` in memory, saving nothing from the CV.

The pre-2b model harness (`scripts/model-harness/`) verified `@anthropic-ai/sdk@1.22.0` against Anthropic's Claude 5.x models (`claude-sonnet-5-5`, `claude-opus-5-5`, `claude-fable-5-2`) using `output_config: { effort: 'medium', format: { type: 'json_schema', schema: CV_SCHEMA } }` and `max_tokens: 16_000` with no `temperature` setting (unsupported on these models). `@anthropic-ai/sdk` is currently in `devDependencies` in `package.json`, `nuxt.config.ts` has no `anthropicApiKey` yet, and `vercel.json` currently sets no function `maxDuration`.

## Goals / Non-Goals

**Goals:**

- Rebuild the anonymised text (`[Candidate]`, `Employer N`) and `employerMap` on the server using the shared 2a anonymisation logic (`server/utils/cv/anonymise.ts`), so unstripped contact details or names from a bugged or tampered client can never reach Anthropic.
- Support the three chosen models (`base` → `claude-sonnet-5-5`, `deeper` → `claude-opus-5-5`, `deepest` → `claude-fable-5-2`) with strict `stop_reason` + runtime `CV_SCHEMA` validation, `restoreEmployerPlaceholders`, and opaque `500`/`503` errors with zero regex fallback.
- Guard against concurrent double reads with an Upstash Redis lock (`SET cv-read-lock:<uid> <token> NX EX 120` via `getRedis()`, per-instance in-memory fallback when Redis is unset/unavailable) released in `finally`.
- Enforce the one-time free first read at any depth (`freeCvReadUsedAt` / `freeCvReadDepth` on `consumer_accounts/{uid}`), never marking it on any failure, while leaving re-reads off until 5b credits.
- Keep zero CV file or raw CV text persistence, hold 2b's structured `CvReadData` output in client memory ready for 3a's confirm form, and update `/privacy-policy` behind `consumerAccountsEnabled` to name Anthropic.

**Non-Goals:**

- Enabling `consumerAccountsEnabled` in production between 2b and 3a (the switch stays `false` until 3a adds `cv_versions` persistence).
- Editable confirm form, `"Enter manually"`, experience bands, or saving `cv_versions` in Firestore (3a).
- Skills taxonomy import (2c) or CV scoring (3b).
- Credits, Stripe Checkout, or paid re-reads (5a/5b).
- Cross-deletion email-hash tombstone enforcement (left as an open question for Josh).

## Architecture Layer by Layer

### Layer 1: Runtime Config, Pre-flight & SDK Integration

1. **Dependencies & Config:**
   - Move `"@anthropic-ai/sdk": "^1.22.0"` from `devDependencies` to `dependencies` in `package.json`.
   - Add `anthropicApiKey: process.env.ANTHROPIC_API_KEY` to private `runtimeConfig` in `nuxt.config.ts` (`CODE_STANDARDS.md` §9.1–§9.2).
   - Instantiate `new Anthropic({ apiKey })` inside `server/utils/cv/readWithAi.ts` exclusively from `useRuntimeConfig().anthropicApiKey` (never calling `new Anthropic()` with no args, which falls back to `process.env['ANTHROPIC_API_KEY']`). If `anthropicApiKey` is missing/blank, throw opaque HTTP `500` (`CODE_STANDARDS.md` §9.4).
2. **Pre-flight checks before coding (`CODE_STANDARDS.md` §10):**
   - **Vercel Nitro bundle check:** Run `NITRO_PRESET=vercel pnpm build` after moving `@anthropic-ai/sdk` to `dependencies` and verify the built `.vercel/output` / `.output` bundle resolves `@anthropic-ai/sdk` cleanly with no missing dynamic imports.
   - **Fable live latency vs Vercel function limit:** Sonnet (`3.3s`) and Opus (`4.7s`) are measured; Fable (`claude-fable-5-2`, effort `'medium'`) is unmeasured. Measure Fable on a representative test-pack CV against Vercel's function timeout (`vercel.json` currently sets no `functions` block). If Fable approaches or exceeds default limits, configure `maxDuration` for `server/api/account/cv/read.post.ts` (e.g. via Nitro route config or `vercel.json` `functions`) and set the SDK client `timeout` and `maxRetries` (`maxRetries: 1` or `0` on slow calls) so retries cannot overrun the serverless timeout.
   - **Prompt caching threshold check:** `CV_PROMPT` is about 720 tokens, below Anthropic's minimum prompt-caching threshold. Verify in pre-flight 1.3 whether all three models (`claude-sonnet-5-5`, `claude-opus-5-5`, `claude-fable-5-2`) cache a prompt of that size; keep `cache_control` omitted unless pre-flight proves all three meet the minimum (if kept, record the exact threshold observed).
   - **Pre-flight result (2026-12-17, test-pack CV 02):** Fable 7.2s cold / 4.5s cached, Sonnet 4.2s, Opus 4.9s, all `end_turn`. The minimum cacheable prompt is 512 tokens on all three models and the cached prefix (prompt + schema) is 2,634 tokens, so `cache_control` is set on the system text block only (never on the CV text). Vercel's default 300s function limit is kept; the SDK client uses `timeout: 50_000` and `maxRetries: 1` (about 100s worst case), so the lock TTL is 120s rather than 60s, outliving the slowest read.
   - **Anthropic Commercial Terms verification:** Confirm Anthropic's live Commercial Terms of Service (`https://www.anthropic.com/legal/commercial-terms`) and Privacy Center (`https://privacy.claude.com`) confirm API inputs/outputs are not used to train models by default (default 30-day safety retention, zero training).

### Layer 2: Shared Schema, Depth Mapping, Prompt & Runtime Validator

1. **`shared/utils/cvRead.ts` (pure, shared between client, server, and harness):**
   - Exports `AI_DEPTHS = ['base', 'deeper', 'deepest'] as const` and `type AiDepth = (typeof AI_DEPTHS)[number]`.
   - Exports `CV_SCHEMA` (moved from `scripts/model-harness/schemas.ts`, which re-imports it via relative path per `CODE_STANDARDS.md` §8 so `pnpm tsx` works without Nuxt aliases).
   - Exports TypeScript types matching `CV_SCHEMA` exact shape:
     - `CvReadRole`: `{ title: string; employer: string | null; start: string | null; end: string | null; partTime: boolean; responsibilities: string[]; achievements: string[] }`
     - `CvReadCareerBreak`: `{ start: string | null; end: string | null }`
     - `CvReadEducation`: `{ level: string; title: string; institution: string | null; grade: string | null; endYear: string | null; status: 'completed' | 'in_progress' }`
     - `CvReadCertification`: `{ name: string; status: 'held' | 'in_progress' | 'part_qualified' }`
     - `CvReadProject`: `{ kind: 'project' | 'volunteering'; title: string; description: string | null; start: string | null; end: string | null }`
     - `CvReadLanguage`: `{ language: string; level: string | null }`
     - `CvReadData`: `{ summary: string | null; roles: CvReadRole[]; careerBreaks: CvReadCareerBreak[]; skills: string[]; education: CvReadEducation[]; certifications: CvReadCertification[]; projects: CvReadProject[]; languages: CvReadLanguage[] }`
   - Exports `CvReadRequest = CvConfirmRequest & { depth: AiDepth }` (so the server receives the raw `strippedText` + user choices and rebuilds anonymisation itself) and `CvReadResponse = { cv: CvReadData; depth: AiDepth }`.
   - Exports pure `parseCvReadData(input: unknown): CvReadData | null` (no `zod` runtime dependency needed in `package.json`, easy 100% branch/line coverage): verifies `input` is a non-null plain object, checks every required field type, array element shape, and enum (`education[].status`, `certifications[].status`, `projects[].kind`), returning `null` on any mismatch.
2. **`server/utils/cv/prompt.ts`:**
   - Exports `AI_DEPTH_MODELS: Record<AiDepth, string>` (`base: 'claude-sonnet-5-5'`, `deeper: 'claude-opus-5-5'`, `deepest: 'claude-fable-5-2'`), `AI_EFFORT = 'medium'`, and `AI_MAX_TOKENS = 16_000`.
   - Exports `formatPromptToday(now = new Date()): string` (UTC `'Month YYYY'`, e.g. `'December 2026'`) and `buildCvPrompt(today = formatPromptToday()): string` using the tested `CV_PROMPT` text from `scripts/model-harness/prompts.ts` (and `scripts/model-harness/prompts.ts` re-exports/uses the same prompt string with `TODAY = 'December 2026'` so test-pack scoring stays deterministic).
   - `formatPromptToday` keeps `TODAY` accurate as calendar months advance past December 2026.
3. **`shared/utils/cvUpload.ts` & `server/utils/cv/errors.ts`:**
   - Extend `CV_ERROR_REASONS` with `'email-verification-required'`, `'free-read-already-used'`, `'read-in-progress'`, `'ai-unavailable'`, `'ai-timeout'`, `'ai-output-invalid'`.
   - Map `email-verification-required` and `free-read-already-used` to `403`, `read-in-progress` to `409`, and `ai-unavailable`, `ai-timeout`, `ai-output-invalid` to opaque `503` in `server/utils/cv/errors.ts`.
4. **`shared/utils/sanitize.ts`:**
   - Extend `redactCredentials` to scrub Anthropic keys (`sk-ant-[A-Za-z0-9_-]+`) alongside existing query/path credentials (`CODE_STANDARDS.md` §9.6).

### Layer 3: Anthropic Client & Error Handling (`server/utils/cv/readWithAi.ts`)

1. **Request construction (verified against `@anthropic-ai/sdk@1.22.0` `messages.d.ts`):**
   ```ts
   await client.messages.create({
     model: AI_DEPTH_MODELS[depth],
     max_tokens: AI_MAX_TOKENS,
     system: buildCvPrompt(today),
     messages: [{ role: 'user', content: anonymisedText }],
     output_config: {
       effort: AI_EFFORT,
       format: { type: 'json_schema', schema: CV_SCHEMA }
     }
   });
   ```
   - `temperature` is never passed.
   - `cache_control` is omitted because `CV_PROMPT` is ~720 tokens (below Anthropic's caching minimum), unless pre-flight 1.3 finds all three models support caching at that length.
   - Dependency injection option (`client?: Pick<Anthropic, 'messages'>`) allows unit tests to test every branch with a mocked SDK client and zero network calls.
2. **Error & stop-reason matrix (no regex fallback, nothing charged/marked on failure):**
   - Missing/blank `anthropicApiKey` → opaque HTTP `500` (`CODE_STANDARDS.md` §9.4).
   - `AuthenticationError` (401) or `PermissionDeniedError` (403) from Anthropic → log a redacted error summary (`redactCredentials`, never logging the key, payload, or CV text) and throw opaque HTTP `500` (`CODE_STANDARDS.md` §9.4 — misconfigured server credentials).
   - `APIConnectionTimeoutError` / `RequestTimeoutError` (408) → `cvError('ai-timeout')` (HTTP `503`).
   - `RateLimitError` (429), `OverloadedError` (529), `InternalServerError` (5xx), `APIConnectionError`, or other runtime `APIError` → `cvError('ai-unavailable')` (HTTP `503`, opaque `statusMessage`, never naming Anthropic).
   - `message.stop_reason === 'refusal'` or `'max_tokens'` or any non-`'end_turn'` value → `cvError('ai-output-invalid')` (HTTP `503`).
   - Missing `text` block, `JSON.parse` failure, or `parseCvReadData(parsed) === null` → `cvError('ai-output-invalid')` (HTTP `503`).
   - On success: call `restoreEmployerPlaceholders(validated, employerMap)` (`shared/utils/cvUpload.ts`) using the server-built `employerMap` and return `CvReadData`.

### Layer 4: Shared Anonymisation, Redis Lock, `POST /api/account/cv/read` & Profile Marker

1. **`server/utils/cv/anonymise.ts` (shared between `confirm.post.ts` and `read.post.ts`):**
   - Exports `parseCvConfirmRequest(body: unknown): CvConfirmRequest` (validates `text`, `candidateName`, `employerMode`, `editedText`, `aiConsent === true`, `payDataConsent` with the exact limits and checks currently in `server/api/account/cv/confirm.post.ts`).
   - Exports `anonymiseCvRequest(request: CvConfirmRequest): { anonymisedText: string; employerMode: EmployerMode; employerMap: EmployerMap }` running `stripContactDetails`, `replaceCandidateName`, and `applyEmployerChoice`.
   - `confirm.post.ts` and `read.post.ts` both call `parseCvConfirmRequest` and `anonymiseCvRequest` instead of duplicating anonymisation logic.
2. **`server/utils/cv/readLock.ts` (shared double-read guard):**
   - Uses `getRedis()` from `server/utils/api/redis.ts`.
   - Before calling Anthropic, attempts `redis.set('cv-read-lock:' + uid, token, { nx: true, ex: 120 })`.
   - When `getRedis()` returns `null` (not configured) or throws, falls back to a **per-instance** in-memory `Map<string, { token: string; expiresAt: number }>` (noting explicitly that this fallback only prevents concurrent reads within the same serverless instance, mirroring `server/utils/api/rateLimit.ts`).
   - If the lock is already held, throws `cvError('read-in-progress')` (HTTP `409`) without calling Anthropic.
   - Releases the lock in `finally` (only removing it when the stored token matches) across both success and every error path.
3. **`shared/utils/consumerAccount.ts` & `server/utils/consumer/account.ts`:**
   - Add `freeCvReadUsedAt: string | null` and `freeCvReadDepth: AiDepth | null` to `ConsumerAccountProfile` (defaulting to `null` for existing 1a/1b/2a docs via `toProfile` and `EMPTY_PROFILE_FIELDS`). Never editable via `PATCH /api/account` (`PROFILE_FIELDS` remains unchanged).
   - Add `cvRead` to `CONSUMER_IP_LIMITS` (`10` / min) and `CONSUMER_USER_LIMITS` (`5` / 15 min) in `server/utils/consumer/account.ts`.
   - Add server helper `claimFreeCvRead(uid, depth, { db, now })` (Firestore transaction checking `freeCvReadUsedAt === null` and setting `{ freeCvReadUsedAt: at, freeCvReadDepth: depth, updatedAt: at }`), called **only after** `readCvWithAi(...)` returns validated, employer-restored `CvReadData`.
   - Because `deleteConsumerAccount` (`server/utils/consumer/account.ts`) calls `db.recursiveDelete` on `consumer_accounts/{uid}`, `freeCvReadUsedAt` is automatically deleted on account deletion; cross-deletion persistence stays an open question for Josh.
4. **`server/api/account/cv/read.post.ts`:**
   - Order of checks:
     1. `requireConsumerAccountsEnabled()` (404 when switch is off)
     2. `limitConsumerByIp(event, 'cvRead')` (429)
     3. `const { uid, emailVerified } = await requireConsumer(event)` (401)
     4. `if (!emailVerified) throw cvError('email-verification-required')` (403)
     5. `await limitConsumerByUser(event, uid, 'cvRead')` (429)
     6. Parse and validate body (`parseCvConfirmRequest` + valid `depth` in `AI_DEPTHS` → `400` / `ai-consent-required`)
     7. Acquire `cv-read-lock:<uid>` via `acquireCvReadLock(uid)` (`409` `read-in-progress` if held), then in `try / finally` (releasing the lock in `finally`):
     8. Load `getConsumerAccount(uid)`: if missing → 404; if `profile.freeCvReadUsedAt !== null` → `throw cvError('free-read-already-used')` (403). This check sits inside the lock (a change made at implementation), so a request that waited behind another read sees that read's marker and never makes a second billed call.
     9. Rebuild `{ anonymisedText, employerMap }` server-side via `anonymiseCvRequest(confirmRequest)`
     10. Call `readCvWithAi({ anonymisedText, employerMap, depth })`
     11. Persist `freeCvReadUsedAt` and `freeCvReadDepth` on `consumer_accounts/{uid}` via `claimFreeCvRead(uid, depth)`; if the transaction finds the read already claimed, refuse with `free-read-already-used`
     12. Return `{ cv, depth }`

### Layer 5: Client State, `/account/cv` UI & Privacy Policy

1. **`app/composables/useCvUpload.ts`:**
   - Add `readCv(request: CvReadRequest): Promise<CvReadResponse>` calling `POST /api/account/cv/read` with Bearer ID token (`CvConfirmRequest & { depth }`).
   - Add `cvDraft = useState<CvReadResponse | null>('consumer-cv-read-draft', () => null)` (cleared on sign-out / new upload) so 2b's structured output is held in client memory ready for 3a's confirm form (`cv_versions` persistence arrives in 3a).
   - Map `403`, `409`, and new `CV_ERROR_REASONS` in `errorMessage(error)`.
2. **`app/components/Account/CvUpload.vue` & `app/pages/account/cv.vue`:**
   - Pass `emailVerified` and `freeCvReadUsedAt` from `cv.vue` (`useCurrentUser()` + `profile`) to `AccountCvUpload.vue`.
   - When `freeCvReadUsedAt !== null`, show a clear `[JOSH_WORDING]` message that the free first read has been used and re-reads switch on with credits in 5b (disabling the read button).
   - When `!emailVerified`, prompt the user to verify their email before running the AI read.
   - On Step 3 (`preview`), display the three depth radio options (`base`, `deeper`, `deepest`) with `[JOSH_WORDING: ...]` labels/descriptions and a `"Read my CV"` button sending the `CvConfirmRequest` fields (`text: preview.strippedText`, `candidateName`, `employerMode`, `editedText`, `aiConsent`) plus `depth`.
   - On Step 4 (`extracted`), render the structured `CvReadData` sections (`summary`, `roles`, `careerBreaks`, `skills`, `education`, `certifications`, `projects`, `languages`), replacing `[Candidate]` with `profile.displayName` for display (Step 1 rule) and showing a prominent `[JOSH_WORDING]` notice prompting the user to check extracted job titles, employers, and dates carefully (with a note that the editable confirm form arrives in 3a).
   - On `503` failure, show the opaque error alert with a Retry button (noting manual entry arrives in 3a).
3. **`app/pages/privacy-policy.vue` & i18n (`en-GB` & `en-US`):**
   - Conditionally include `'anthropic'` in `PROCESSORS` in Section 3 only when `consumerAccountsEnabled === true` (matching `privacy-disclosures` spec so production shows no draft copy while the switch is off).
   - Update `privacy-policy.consumers.body.4` in `i18n/locales/*/privacy-policy.json` with `[JOSH_WORDING: ...]` describing Anthropic AI reading of anonymised text, no model training on API data, and no CV file or raw CV text stored.

## Decisions

1. **Separate `POST /api/account/cv/read` endpoint reusing `server/utils/cv/anonymise.ts`:**
   - Keeping `confirm.post.ts` and `read.post.ts` separate preserves 2a's preview step where the user inspects the exact anonymised text before choosing an AI depth, while sharing `server/utils/cv/anonymise.ts` ensures the server always rebuilds the anonymised text and `employerMap` itself rather than trusting browser input.
2. **Upstash Redis `cv-read-lock:<uid>` (`NX EX 120`) with per-instance fallback:**
   - Uses the existing `getRedis()` client (`server/utils/api/redis.ts`) so overlapping reads across Vercel serverless instances are refused with `409` (`read-in-progress`), falling back cleanly to a per-instance map when Redis is not configured in local dev/tests.
3. **Runtime validator `parseCvReadData` in `shared/utils/cvRead.ts` instead of adding `zod`:**
   - `zod` is not a direct dependency in `package.json`. A small pure validator has zero dependency impact, runs identically on client/server, and achieves full branch coverage easily.
4. **Monthly UTC `TODAY` for `CV_PROMPT` without prompt caching:**
   - Keeps `TODAY` accurate after December 2026 (`formatPromptToday`), while omitting `cache_control` because `CV_PROMPT` (~720 tokens) is below Anthropic's minimum caching size unless pre-flight 1.3 shows all three models cache it.

## Risks / Trade-offs

- **Vercel timeout on Fable (`claude-fable-5-2`):** Fable's live read time was not measured in the harness. Pre-flight timing against Vercel's function `maxDuration` mitigates production 504s before implementation proceeds.
- **In-memory output between 2b and 3a (deploy gate):** Because `CvReadData` lives only in client memory until 3a adds `cv_versions` persistence, a page refresh loses the read result while `freeCvReadUsedAt` stays set. **`consumerAccountsEnabled` MUST NOT be switched on in production between 2b and 3a.**
- **Delete-and-rejoin loophole until open question resolves:** Deleting `consumer_accounts/{uid}` clears `freeCvReadUsedAt`; cross-deletion enforcement waits on Josh's unified decision for 1b/2b/5a.
