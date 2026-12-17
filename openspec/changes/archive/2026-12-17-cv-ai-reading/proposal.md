<!-- cspell:ignore subcollection anthropic -->

## Why

Sub-phase **2a** (`cv-upload`) gave UK consumers a switch-gated upload flow that reads `.docx` and `.pdf` files in memory, discards the file, strips contact details and confirmed names (`[Candidate]`), and optionally replaces employer names with reversible placeholders. With the pre-2b model harness complete and Anthropic selected (`claude-sonnet-5-5`, `claude-opus-5-5`, `claude-fable-5-2`), sub-phase **2b** (`cv-ai-reading`) wires the AI extraction step: rebuilding the anonymised text on the server, sending only that anonymised text to Anthropic for structured extraction into `CV_SCHEMA`, restoring employer names via `restoreEmployerPlaceholders`, disclosing Anthropic as a processor in the privacy policy, and recording the user's one-time free first CV read behind `consumerAccountsEnabled`.

## What Changes

- **Anthropic SDK promoted to runtime dependency & API key registered:** Move `@anthropic-ai/sdk` (`^1.22.0`) from `devDependencies` to `dependencies` in `package.json`. Register `anthropicApiKey: process.env.ANTHROPIC_API_KEY` in private `runtimeConfig` in `nuxt.config.ts` (`CODE_STANDARDS.md` §9.1–§9.2), never under `public`.
- **Shared CV schema, prompt, types, and runtime output validation (`shared/utils/cvRead.ts`, `server/utils/cv/prompt.ts`):**
  - Extract `CV_SCHEMA` from `scripts/model-harness/schemas.ts` and `CV_PROMPT` from `scripts/model-harness/prompts.ts` into shared/server modules (keeping `scripts/model-harness/` importing from them so the harness and production share one source of truth). Replace the static `TODAY = 'December 2026'` constant in production with a UTC month-year helper (`formatPromptToday`) so the prompt stays accurate after December 2026.
  - Define `AI_DEPTHS` (`'base'`, `'deeper'`, `'deepest'`) mapping to `claude-sonnet-5-5`, `claude-opus-5-5`, and `claude-fable-5-2`, plus `CvReadData`, `CvReadRequest` (`CvConfirmRequest & { depth: AiDepth }`), `CvReadResponse`, and a pure runtime validator `parseCvReadData` checking all required fields, nullable dates, enums, and nested arrays against `CV_SCHEMA`.
  - Add AI read error reasons (`email-verification-required`, `free-read-already-used`, `read-in-progress`, `ai-unavailable`, `ai-timeout`, `ai-output-invalid`) to `shared/utils/cvUpload.ts` (`CV_ERROR_REASONS`) and `server/utils/cv/errors.ts`.
- **Shared server-side anonymisation (`server/utils/cv/anonymise.ts`):**
  - Extract request validation (`parseCvConfirmRequest`) and server-side anonymisation (`anonymiseCvRequest`: `stripContactDetails`, `replaceCandidateName`, `applyEmployerChoice`) from `server/api/account/cv/confirm.post.ts` into a shared server utility called by both `confirm.post.ts` and `read.post.ts` (zero duplication).
- **Server Anthropic client, CV reader, and error/redaction guard (`server/utils/cv/readWithAi.ts`):**
  - Instantiate `new Anthropic({ apiKey })` solely from `useRuntimeConfig().anthropicApiKey` (throwing an opaque `500` if unset, `CODE_STANDARDS.md` §9.4).
  - Send only the server-built anonymised CV text with `system: buildCvPrompt()` (omitting `cache_control` because `CV_PROMPT` is ~720 tokens, below Anthropic's caching minimum, unless pre-flight 1.3 shows all three models cache it), `max_tokens: 16_000`, `output_config: { effort: 'medium', format: { type: 'json_schema', schema: CV_SCHEMA } }`, and **no `temperature` parameter** (Claude 5.x models reject it).
  - Reject non-`end_turn` stop reasons (`refusal`, `max_tokens`), parse and validate JSON against `CV_SCHEMA`, restore real employer names via `restoreEmployerPlaceholders` (`shared/utils/cvUpload.ts`) using the server-built `employerMap`, map provider `AuthenticationError` (401) and `PermissionDeniedError` (403) to opaque `500` with a redacted log line (`CODE_STANDARDS.md` §9.4), and map runtime provider/output failures (`429`, `529` overloaded, `5xx`, connection errors, timeouts, refusals, `max_tokens`, schema errors) to opaque `503` responses (`CODE_STANDARDS.md` §9.3–§9.4) with **zero regex fallback**.
  - Extend `redactCredentials` in `shared/utils/sanitize.ts` to scrub `sk-ant-...` API keys, and ensure neither the API key, the request payload, nor CV text ever appears in server logs (`CODE_STANDARDS.md` §9.6).
- **New authenticated endpoint `POST /api/account/cv/read` (`server/api/account/cv/read.post.ts`) & Redis lock (`server/utils/cv/readLock.ts`):**
  - Follows 2a's exact handler pattern: wrapped in `defineConsumerHandler`, calls `requireConsumerAccountsEnabled()` first, `limitConsumerByIp(event, 'cvRead')`, `requireConsumer(event)`, `limitConsumerByUser(event, uid, 'cvRead')`, and enforces `emailVerified === true` (`403`, `reason: 'email-verification-required'`), `CvConfirmRequest` validation + `aiConsent === true` (`400`, `reason: 'ai-consent-required'`), valid `depth` (`400`), and `consumer_accounts/{uid}.freeCvReadUsedAt === null` (`403`, `reason: 'free-read-already-used'`).
  - Rebuilds `{ anonymisedText, employerMap }` on the server from `CvConfirmRequest` (never accepting pre-stripped text or `employerMap` from the browser).
  - Acquires an Upstash Redis lock via `getRedis()` (`SET cv-read-lock:<uid> <token> NX EX 120`, falling back to a per-instance in-memory lock only when Redis is not configured/unavailable, and releasing in `finally`) so concurrent requests return HTTP `409` (`reason: 'read-in-progress'`) without calling Anthropic, while **never** marking `freeCvReadUsedAt` on any failure. Only after the read succeeds, passes schema validation, and restores employer names does the server write `freeCvReadUsedAt` and `freeCvReadDepth` to `consumer_accounts/{uid}` and return `{ cv, depth }`.
  - Extends `ConsumerAccountProfile` (`shared/utils/consumerAccount.ts`) and `server/utils/consumer/account.ts` with `freeCvReadUsedAt: string | null` and `freeCvReadDepth: AiDepth | null` (and adds `cvRead` to `CONSUMER_IP_LIMITS` and `CONSUMER_USER_LIMITS`).
- **What is stored and where:**
  - **Never stored:** CV files and raw or anonymised CV text are never written to Firestore, Storage, or logs.
  - **Stored on `consumer_accounts/{uid}` (server-only):** `freeCvReadUsedAt` and `freeCvReadDepth` only, marking that the user's one-time free first CV read has been used (re-reads remain disabled until credits launch in 5b). Deleted automatically by `DELETE /api/account` (`db.recursiveDelete`).
  - **Where 2b's structured output lives until 3a:** `POST /api/account/cv/read` returns `{ cv, depth }` to `/account/cv`, where it is held in client memory (`useState` / `CvUpload.vue` state) for on-screen review and hand-off to 3a's confirm form (`cv_versions` Firestore persistence belongs to 3a).
- **UI & composable extension (`app/composables/useCvUpload.ts`, `app/components/Account/CvUpload.vue`, `app/pages/account/cv.vue`):**
  - Extend `useCvUpload` with `readCv(payload)` calling `POST /api/account/cv/read` with `CvConfirmRequest & { depth }` and mapping the new error reasons (`403`, `409`, `503`).
  - On `/account/cv`, once the user confirms their anonymised preview, offer the three-way depth choice (using `[JOSH_WORDING: ...]` labels — never surfacing internal working names `Base`, `Deeper`, or `Deepest` as final copy — and clearly stating the first read is free at any depth), run the AI read, and display the extracted structured CV sections (displaying `profile.displayName` anywhere `[Candidate]` appears) with an explicit prompt to check dates, job titles, and employers carefully (since only `claude-fable-5-2` held every title, employer, and date fixed across reruns; editable form arrives in 3a).
  - If `profile.freeCvReadUsedAt !== null`, disable further reads and show a `[JOSH_WORDING: ...]` notice that re-reads switch on with credits in 5b. If `user.emailVerified === false`, prompt verification before allowing the AI read. On `503` failure, show an opaque retry action (and note manual entry arrives in 3a).
- **Privacy policy & i18n updates (`app/pages/privacy-policy.vue`, `i18n/locales/en-GB/*.json`, `i18n/locales/en-US/*.json`):**
  - Add Anthropic to Section 3 (`PROCESSORS`) **gated by `consumerAccountsEnabled`**, and update Section 7 (`privacy-policy.consumers.body.4`) to disclose AI reading of the anonymised CV by Anthropic (no model training on API data, no CV file or raw CV text stored), using `[JOSH_WORDING: ...]` placeholders for Josh's approval.
  - Add all new UI, depth-label, status, and error strings in both `en-GB` and `en-US` with zero hardcoded strings.

## Scope

Sub-phase **2b** from `docs/user-login-feature/user-login-feature.md`: promoting `@anthropic-ai/sdk` to a runtime dependency, registering `anthropicApiKey` in private `runtimeConfig`, pre-flight checks (Vercel Nitro bundling, Fable live latency against function `maxDuration`, `CV_PROMPT` minimum token check, Anthropic API training terms), shared server-side anonymisation, Redis `cv-read-lock:<uid>` double-read guard, `POST /api/account/cv/read` with `CV_PROMPT` + `CV_SCHEMA` + strict runtime validation + `restoreEmployerPlaceholders`, `freeCvReadUsedAt` tracking on `consumer_accounts/{uid}`, depth selection and structured read display on `/account/cv`, and switch-gated privacy policy updates naming Anthropic.

## Non-goals

- **No production switch enablement between 2b and 3a:** Because 2b's read result lives only in client memory until 3a adds `cv_versions` persistence, refreshing the page loses the read result while `freeCvReadUsedAt` stays set. **`consumerAccountsEnabled` MUST NOT be switched on in production between 2b and 3a.**
- **No editable confirm form or `cv_versions` Firestore persistence:** Confirming/editing sections, `"Enter manually"`, experience band calculation, and saving the last 10 `cv_versions` belong to **3a**.
- **No CV score or skills taxonomy:** O\*NET / LMI for All skills import is **2c**; deterministic CV scoring is **3b**.
- **No credits, Stripe Checkout, or paid re-reads:** Credits and charging for re-reads/depths belong to **5a/5b**; until 5b, only the one-time free first read is enabled.
- **No job advert parsing or matching:** Job advert reading and match rating belong to **8b/8c**.
- **No cross-deletion email-hash tombstone collection:** How the free first read stays once per verified email after account deletion remains an open question for Josh.
- **No USA support:** `/account/cv` and `/api/account/cv/**` remain UK-only behind `consumerAccountsEnabled` (Platform decision 7).

## Decisions from Josh (2026-12-17)

1. **Verified email required before AI read:** `POST /api/account/cv/read` requires `emailVerified === true` (`403`, `reason: 'email-verification-required'`), and `/account/cv` prompts unverified users to verify before running the AI read.
2. **Depth choice on Step 3 (`preview`):** Users inspect the exact anonymised text first on the preview screen, then pick their AI depth and submit to Anthropic.
3. **Minimal 2b interim behaviour before 3a:** Keep 2b minimal behind `consumerAccountsEnabled` — `503` failures offer Retry + a note that `"Enter manually"` arrives in 3a, structured `CvReadData` stays in client memory until 3a adds `cv_versions`, and `freeCvReadUsedAt` / `freeCvReadDepth` are stored on `consumer_accounts/{uid}`.

## Open Questions & Feature-Doc Discrepancies

1. **Depth labels users see (open question):** Working names are `Base`, `Deeper`, and `Deepest`. Until Josh supplies the final labels and descriptions, the UI uses `[JOSH_WORDING: ...]` placeholders.
2. **Delete and re-join (open question):** Account deletion (`DELETE /api/account`) deletes `consumer_accounts/{uid}`, which also deletes `freeCvReadUsedAt`. How the free first read (alongside 5a's 10 sign-up credits and Junior first-job-hunt offer) remains strictly once per verified email across delete-and-rejoin (e.g., a salted email-hash tombstone collection) is left open for Josh to decide across 1b/2b/5a.
3. **Final AI and privacy-policy wording (open question):** Naming Anthropic in Section 3 (switch-gated), updating Section 7 (`privacy-policy.consumers.body.4`), and any new user-facing copy about AI reading or depth choice use `[JOSH_WORDING: ...]` placeholders for Josh's approval before `consumerAccountsEnabled` is turned on.
4. **Discrepancy — `temperature: 0` vs Claude 5.x models:** `docs/user-login-feature/user-login-feature.md` ("Hard stop before 2b" and "Step 2: AI reading") specifies zero temperature, but Anthropic's `claude-sonnet-5-5`, `claude-opus-5-5`, and `claude-fable-5-2` reject a `temperature` parameter (`scripts/model-harness/plan.ts` omits it and uses `output_config.effort = 'medium'`). 2b follows the tested harness configuration.
5. **Discrepancy — Rerun consistency vs Sonnet/Opus:** The feature doc requires identical reruns at every depth, whereas the 17 Dec 2026 model test showed only Fable (`claude-fable-5-2`) held every title, employer, and date identical across reruns. All three models remain enabled per Josh's decision, with `/account/cv` highlighting that users should check extracted dates, titles, and employers carefully (ahead of 3a's editable confirm form).

## Capabilities

### New Capabilities

- `cv-ai-reading`: UK-only, switch-gated AI extraction of server-anonymised CV text into `CV_SCHEMA` using Anthropic (`claude-sonnet-5-5`, `claude-opus-5-5`, `claude-fable-5-2`) with depth selection, Redis-locked free-first-read tracking on `consumer_accounts/{uid}`, runtime schema validation, employer name restoration via `restoreEmployerPlaceholders`, opaque `500`/`503` error handling without regex fallback, and in-memory structured output display on `/account/cv`.

### Modified Capabilities

- `privacy-disclosures`: Adds Anthropic as a data processor in Section 3 (`PROCESSORS`, rendered only while `consumerAccountsEnabled` is `true`) and updates Section 7 (`privacy-policy.consumers.body.4`) to disclose AI CV reading with Anthropic (no training on API data; no CV file or raw CV text stored), using `[JOSH_WORDING: ...]` placeholders.

## Impact

- **Deploy note:** Keep `consumerAccountsEnabled` set to `false` in production between 2b and 3a so users cannot lose an in-memory read result on refresh while `freeCvReadUsedAt` stays set.
- **Dependencies (`package.json` & `pnpm-lock.yaml`):** Moves `@anthropic-ai/sdk` from `devDependencies` to `dependencies`.
- **Configuration (`nuxt.config.ts`, `vercel.json` if needed):** Adds `anthropicApiKey: process.env.ANTHROPIC_API_KEY` to private `runtimeConfig`; updates `vercel.json` function `maxDuration` if pre-flight Fable timing requires more than the default.
- **New files:**
  - `shared/utils/cvRead.ts` (+ `shared/utils/tests/cvRead.spec.ts`)
  - `server/utils/cv/anonymise.ts` (+ `server/utils/cv/tests/anonymise.spec.ts`)
  - `server/utils/cv/prompt.ts` (+ `server/utils/cv/tests/prompt.spec.ts`)
  - `server/utils/cv/readLock.ts` (+ `server/utils/cv/tests/readLock.spec.ts`)
  - `server/utils/cv/readWithAi.ts` (+ `server/utils/cv/tests/readWithAi.spec.ts`)
  - `server/api/account/cv/read.post.ts` (+ `server/api/account/cv/tests/read.spec.ts`)
- **Modified files:**
  - `shared/utils/cvUpload.ts` (+ `shared/utils/tests/cvUpload.spec.ts`) — adds AI and lock error reasons to `CV_ERROR_REASONS`
  - `shared/utils/consumerAccount.ts` (+ `shared/utils/tests/consumerAccount.spec.ts`) — adds `freeCvReadUsedAt` and `freeCvReadDepth` to `ConsumerAccountProfile`
  - `shared/utils/sanitize.ts` (+ `shared/utils/tests/sanitize.spec.ts`) — scrubs Anthropic API key tokens (`sk-ant-...`) in `redactCredentials`
  - `server/utils/cv/errors.ts` — maps new error reasons to opaque HTTP statuses (`403`, `409`, `503`)
  - `server/utils/consumer/account.ts` (+ `server/utils/consumer/tests/account.spec.ts`) — adds `cvRead` rate limits, reads/writes `freeCvReadUsedAt` & `freeCvReadDepth`
  - `server/api/account/cv/confirm.post.ts` (+ `server/api/account/cv/tests/cv.spec.ts`) — calls shared `server/utils/cv/anonymise.ts`
  - `scripts/model-harness/prompts.ts`, `scripts/model-harness/schemas.ts`, `scripts/model-harness/plan.ts` — reuse shared `CV_SCHEMA` / `CV_PROMPT` (relative import per `CODE_STANDARDS.md` §8)
  - `app/composables/useCvUpload.ts` (+ `app/composables/tests/useCvUpload.spec.ts`)
  - `app/components/Account/CvUpload.vue`, `app/pages/account/cv.vue`
  - `app/pages/privacy-policy.vue`
  - `i18n/locales/en-GB/account.json`, `i18n/locales/en-US/account.json`, `i18n/locales/en-GB/privacy-policy.json`, `i18n/locales/en-US/privacy-policy.json`
  - `e2e/cv-upload.spec.ts` (mocked `/api/account/cv/read` and privacy-policy checks)
- **Untouched:** `firestore.rules` and `tests/firestore.spec.ts` (`consumer_accounts/{uid}` already denies all client reads/writes), `storage.rules` (already denies all), `shared/utils/hostRouting.ts`, `server/middleware/consumer-account-gate.ts`.
