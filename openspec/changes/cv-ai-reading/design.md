<!-- cspell:ignore anthropic subcollection Thamesford -->

## Context

Sub-phase **2a** (`cv-upload`) established `/account/cv`, `POST /api/account/cv/upload`, and `POST /api/account/cv/confirm` behind `consumerAccountsEnabled` (`nuxt.config.ts`), `server/middleware/consumer-account-gate.ts`, `app/middleware/consumer-enabled.ts`, and `app/middleware/consumer.ts`. `POST /api/account/cv/confirm` returns `{ anonymisedText, employerMode, employerMap }` in memory and saves nothing from the CV.

The pre-2b model harness (`scripts/model-harness/`) verified `@anthropic-ai/sdk@1.22.0` against Anthropic's Claude 5.x models (`claude-sonnet-5-5`, `claude-opus-5-5`, `claude-fable-5-2`) using `output_config: { effort: 'medium', format: { type: 'json_schema', schema: CV_SCHEMA } }` and `max_tokens: 16_000` with no `temperature` setting (unsupported on these models). `@anthropic-ai/sdk` is currently in `devDependencies` in `package.json`, `nuxt.config.ts` has no `anthropicApiKey` yet, and `vercel.json` currently sets no function `maxDuration`.

## Goals / Non-Goals

**Goals:**

- Send only 2a's anonymised text (`[Candidate]`, `Employer N`) to Anthropic from a new `POST /api/account/cv/read` endpoint behind `consumerAccountsEnabled`, UK-only, verified-consumer-authenticated.
- Support the three chosen models (`base` → `claude-sonnet-5-5`, `deeper` → `claude-opus-5-5`, `deepest` → `claude-fable-5-2`) with prompt caching, strict `stop_reason` + runtime `CV_SCHEMA` validation, `restoreEmployerPlaceholders`, and opaque `503` errors with zero regex fallback.
- Enforce the one-time free first read at any depth (`freeCvReadUsedAt` / `freeCvReadDepth` on `consumer_accounts/{uid}`), never marking it on any failure, while leaving re-reads off until 5b credits.
- Keep zero CV file or raw CV text persistence, hold 2b's structured `CvReadData` output in client memory ready for 3a's confirm form, and update `/privacy-policy` behind `consumerAccountsEnabled` to name Anthropic.

**Non-Goals:**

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
   - Exports `CvReadRequest` (`{ anonymisedText: string; employerMap: EmployerMap; depth: AiDepth; aiConsent: boolean }`) and `CvReadResponse` (`{ cv: CvReadData; depth: AiDepth }`).
   - Exports pure `parseCvReadData(input: unknown): CvReadData | null` (no `zod` runtime dependency needed in `package.json`, easy 100% branch/line coverage): verifies `input` is a non-null plain object, checks every required field type, array element shape, and enum (`education[].status`, `certifications[].status`, `projects[].kind`), returning `null` on any mismatch.
2. **`server/utils/cv/prompt.ts`:**
   - Exports `AI_DEPTH_MODELS: Record<AiDepth, string>` (`base: 'claude-sonnet-5-5'`, `deeper: 'claude-opus-5-5'`, `deepest: 'claude-fable-5-2'`), `AI_EFFORT = 'medium'`, and `AI_MAX_TOKENS = 16_000`.
   - Exports `formatPromptToday(now = new Date()): string` (UTC `'Month YYYY'`, e.g. `'December 2026'`) and `buildCvPrompt(today = formatPromptToday()): string` using the tested `CV_PROMPT` text from `scripts/model-harness/prompts.ts` (and `scripts/model-harness/prompts.ts` re-exports/uses the same prompt string with `TODAY = 'December 2026'` so test-pack scoring stays deterministic).
   - Keeping `today` constant across an entire UTC calendar month ensures Anthropic prompt caching hits on the system block across every CV read in the month.
3. **`shared/utils/cvUpload.ts` & `server/utils/cv/errors.ts`:**
   - Extend `CV_ERROR_REASONS` with `'email-verification-required'`, `'free-read-already-used'`, `'ai-unavailable'`, `'ai-timeout'`, `'ai-output-invalid'`.
   - Map `email-verification-required` and `free-read-already-used` to `403`, and `ai-unavailable`, `ai-timeout`, `ai-output-invalid` to opaque `503` in `server/utils/cv/errors.ts`.
4. **`shared/utils/sanitize.ts`:**
   - Extend `redactCredentials` to scrub Anthropic keys (`sk-ant-[A-Za-z0-9_-]+`) alongside existing query/path credentials (`CODE_STANDARDS.md` §9.6).

### Layer 3: Anthropic Client, Prompt Caching & Error Handling (`server/utils/cv/readWithAi.ts`)

1. **Request construction (verified against `@anthropic-ai/sdk@1.22.0` `messages.d.ts`):**
   ```ts
   await client.messages.create({
     model: AI_DEPTH_MODELS[depth],
     max_tokens: AI_MAX_TOKENS,
     system: [
       {
         type: 'text',
         text: buildCvPrompt(today),
         cache_control: { type: 'ephemeral' }
       }
     ],
     messages: [{ role: 'user', content: anonymisedText }],
     output_config: {
       effort: AI_EFFORT,
       format: { type: 'json_schema', schema: CV_SCHEMA }
     }
   });
   ```
   - `temperature` is never passed.
   - Pre-flight confirms whether `CV_PROMPT` meets the minimum cacheable token threshold for `cache_control: { type: 'ephemeral' }` (Anthropic ignores `cache_control` below threshold without failing).
   - Dependency injection option (`client?: Pick<Anthropic, 'messages'>`) allows unit tests to test every branch with a mocked SDK client and zero network calls.
2. **Error & stop-reason matrix (no regex fallback, nothing charged/marked on failure):**
   - `APIConnectionTimeoutError` / `RequestTimeoutError` (408) → `cvError('ai-timeout')` (HTTP `503`).
   - `RateLimitError` (429), `OverloadedError` (529), `InternalServerError` (5xx), `APIConnectionError`, or other `APIError` → `cvError('ai-unavailable')` (HTTP `503`, opaque `statusMessage`, never naming Anthropic). Note: `AuthenticationError` (401) / `PermissionDeniedError` (403) from Anthropic indicates server key misconfiguration → log redacted summary (never the key, payload, or CV text) and return opaque `503` (or `500` when key is missing locally).
   - `message.stop_reason === 'refusal'` or `'max_tokens'` or any non-`'end_turn'` value → `cvError('ai-output-invalid')` (HTTP `503`).
   - Missing `text` block, `JSON.parse` failure, or `parseCvReadData(parsed) === null` → `cvError('ai-output-invalid')` (HTTP `503`).
   - On success: call `restoreEmployerPlaceholders(validated, employerMap)` (`shared/utils/cvUpload.ts`) and return `CvReadData`.

### Layer 4: Endpoint `POST /api/account/cv/read` & Profile Marker

1. **`shared/utils/consumerAccount.ts` & `server/utils/consumer/account.ts`:**
   - Add `freeCvReadUsedAt: string | null` and `freeCvReadDepth: AiDepth | null` to `ConsumerAccountProfile` (defaulting to `null` for existing 1a/1b/2a docs via `toProfile` and `EMPTY_PROFILE_FIELDS`). Never editable via `PATCH /api/account` (`PROFILE_FIELDS` remains unchanged!).
   - Add `cvRead` to `CONSUMER_IP_LIMITS` (`10` / min) and `CONSUMER_USER_LIMITS` (`5` / 15 min) in `server/utils/consumer/account.ts`.
   - Add server helper `claimFreeCvRead(uid, depth, { db, now })` (or Firestore transaction checking `freeCvReadUsedAt === null` and setting `{ freeCvReadUsedAt: at, freeCvReadDepth: depth, updatedAt: at }`), called **only after** `readCvWithAi(...)` returns validated, employer-restored `CvReadData`.
   - Because `deleteConsumerAccount` (`server/utils/consumer/account.ts`) calls `db.recursiveDelete` on `consumer_accounts/{uid}`, `freeCvReadUsedAt` is automatically deleted on account deletion; cross-deletion persistence stays an open question for Josh.
2. **`server/api/account/cv/read.post.ts`:**
   - Order of checks:
     1. `requireConsumerAccountsEnabled()` (404 when switch is off)
     2. `limitConsumerByIp(event, 'cvRead')` (429)
     3. `const { uid, emailVerified } = await requireConsumer(event)` (401)
     4. `if (!emailVerified) throw cvError('email-verification-required')` (403)
     5. `await limitConsumerByUser(event, uid, 'cvRead')` (429)
     6. Validate request body (`anonymisedText` within `CV_MIN_TEXT_LENGTH`..`CV_MAX_TEXT_LENGTH`, valid `employerMap` record, valid `depth` in `AI_DEPTHS`, `aiConsent === true` → `400` / `ai-consent-required`)
     7. Load `getConsumerAccount(uid)`: if missing → 404; if `profile.freeCvReadUsedAt !== null` → `throw cvError('free-read-already-used')` (403)
     8. Acquire a short-lived per-user in-flight lock (e.g. Redis `SET NX EX 60` via existing Upstash/memory rate-limit store or in-memory guard with `try/finally` release) so rapid double-clicks cannot fire two parallel Anthropic calls while never marking failed reads as used
     9. Call `readCvWithAi({ anonymisedText, employerMap, depth })`
     10. Persist `freeCvReadUsedAt` and `freeCvReadDepth` on `consumer_accounts/{uid}`
     11. Return `{ cv, depth }`

### Layer 5: Client State, `/account/cv` UI & Privacy Policy

1. **`app/composables/useCvUpload.ts`:**
   - Add `readCv(request: CvReadRequest): Promise<CvReadResponse>` calling `POST /api/account/cv/read` with Bearer ID token.
   - Add `cvDraft = useState<CvReadResponse | null>('consumer-cv-read-draft', () => null)` (cleared on sign-out / new upload) so 2b's structured output is held in client memory ready for 3a's confirm form (`cv_versions` persistence arrives in 3a).
   - Map `403` and new `CV_ERROR_REASONS` in `errorMessage(error)`.
2. **`app/components/Account/CvUpload.vue` & `app/pages/account/cv.vue`:**
   - Pass `emailVerified` and `freeCvReadUsedAt` from `cv.vue` (`useCurrentUser()` + `profile`) to `AccountCvUpload.vue`.
   - When `freeCvReadUsedAt !== null`, show a clear `[JOSH_WORDING]` message that the free first read has been used and re-reads switch on with credits in 5b (disabling the read button).
   - When `!emailVerified`, prompt the user to verify their email before running the AI read.
   - On Step 3 (`preview`), display the three depth radio options (`base`, `deeper`, `deepest`) with `[JOSH_WORDING: ...]` labels/descriptions and a `"Read my CV"` button.
   - On Step 4 (`extracted`), render the structured `CvReadData` sections (`summary`, `roles`, `careerBreaks`, `skills`, `education`, `certifications`, `projects`, `languages`), replacing `[Candidate]` with `profile.displayName` for display (Step 1 rule) and showing a prominent `[JOSH_WORDING]` notice prompting the user to check extracted job titles, employers, and dates carefully (with a note that the editable confirm form arrives in 3a).
   - On `503` failure, show the opaque error alert with a Retry button (and note that manual entry arrives in 3a).
3. **`app/pages/privacy-policy.vue` & i18n (`en-GB` & `en-US`):**
   - Conditionally include `'anthropic'` in `PROCESSORS` in Section 3 only when `consumerAccountsEnabled === true` (matching `privacy-disclosures` spec so production shows no draft copy while the switch is off).
   - Update `privacy-policy.consumers.body.4` in `i18n/locales/*/privacy-policy.json` with `[JOSH_WORDING: ...]` describing Anthropic AI reading of anonymised text, no model training on API data, and no CV file or raw CV text stored.

## Decisions

1. **Separate `POST /api/account/cv/read` endpoint rather than folding AI reading into `confirm.post.ts`:**
   - Keeping `confirm.post.ts` focused on deterministic anonymisation and `read.post.ts` focused on the AI call preserves 2a's preview step where the user inspects the exact anonymised text (especially `remove_for_me`'s `"so check the preview"` warning) before choosing an AI depth and triggering an external API call.
2. **Runtime validator `parseCvReadData` in `shared/utils/cvRead.ts` instead of adding `zod`:**
   - `zod` is not a direct dependency in `package.json`. A small pure validator has zero dependency impact, runs identically on client/server, and achieves full branch coverage easily.
3. **Monthly UTC `TODAY` for `CV_PROMPT`:**
   - Keeps the prompt accurate after December 2026 while preserving a stable system prompt prefix for Anthropic prompt caching throughout each calendar month.

## Risks / Trade-offs

- **Vercel timeout on Fable (`claude-fable-5-2`):** Fable's live read time was not measured in the harness. Pre-flight timing against Vercel's function `maxDuration` mitigates production 504s before implementation proceeds.
- **Unconfirmed in-memory output between 2b and 3a:** Holding `CvReadData` in client memory until 3a avoids building throwaway draft Firestore schemas, at the cost that a tab reload in 2b drops the read output while `freeCvReadUsedAt` stays marked (acceptable behind `consumerAccountsEnabled: false`).
- **Delete-and-rejoin loophole until open question resolves:** Deleting `consumer_accounts/{uid}` clears `freeCvReadUsedAt`; cross-deletion enforcement waits on Josh's unified decision for 1b/2b/5a.
