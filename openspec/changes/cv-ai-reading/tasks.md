<!-- cspell:ignore anthropic subcollection Thamesford -->

## 1. Pre-flight Checks & Dependency Setup (CODE_STANDARDS §10)

- [ ] 1.1 Verify Anthropic's live Commercial Terms of Service (`https://www.anthropic.com/legal/commercial-terms`) and Privacy Center (`https://privacy.claude.com`) confirm commercial API inputs and outputs are not used for model training by default, and cite the verified pages in the PR description.
- [ ] 1.2 Move `"@anthropic-ai/sdk"` (`^1.22.0`) from `devDependencies` to `dependencies` in `package.json`, run `pnpm install`, and confirm from the installed `@anthropic-ai/sdk` types (`resources/messages/messages.d.ts`, `core/error.d.ts`, `client.d.ts`) the exact `output_config.format` (`type: 'json_schema'`), `output_config.effort`, `cache_control: { type: 'ephemeral' }` system-block syntax, `stop_reason` union, and retry defaults.
- [ ] 1.3 Run a live pre-flight timing check (using a temporary local script or `scripts/model-harness/run.ts` against a test-pack CV with `claude-fable-5-2`, effort `'medium'`) to measure Fable's live CV read duration against Vercel's function max duration, and verify whether `CV_PROMPT` meets Anthropic's minimum cacheable token count for `cache_control: { type: 'ephemeral' }`. Update `vercel.json` (or Nitro route config) `maxDuration` and choose bounded SDK `timeout` / `maxRetries` values so retries cannot exceed the serverless timeout.
- [ ] 1.4 Register `anthropicApiKey: process.env.ANTHROPIC_API_KEY` in private `runtimeConfig` in `nuxt.config.ts` (`CODE_STANDARDS.md` §9.1–§9.2; never under `public`), and run `NITRO_PRESET=vercel pnpm build` to verify `@anthropic-ai/sdk` bundles cleanly into the Vercel Nitro output with zero missing imports.
- [ ] 1.5 Confirm all unapproved user-facing wording (Section 3 Anthropic processor entry, Section 7 CV reading paragraph, depth choice labels/descriptions, free-read-used notice, and verification/503 messages) uses `[JOSH_WORDING: ...]` placeholders rendered only while `consumerAccountsEnabled` is `true`, and list every placeholder in the PR description for Josh's approval.

## 2. Shared Schema, Types, Validator & Sanitization

- [ ] 2.1 Create `shared/utils/cvRead.ts` exporting `AI_DEPTHS` (`['base', 'deeper', 'deepest']`), `AiDepth`, `CV_SCHEMA` (moved from `scripts/model-harness/schemas.ts`), `CvReadData` (and nested `CvReadRole`, `CvReadCareerBreak`, `CvReadEducation`, `CvReadCertification`, `CvReadProject`, `CvReadLanguage` types matching `CV_SCHEMA` exactly), `CvReadRequest` (`{ anonymisedText, employerMap, depth, aiConsent }`), `CvReadResponse` (`{ cv, depth }`), and pure runtime validator `parseCvReadData(value)` checking every required property, nullable date, array element, and enum (`completed`/`in_progress`, `held`/`in_progress`/`part_qualified`, `project`/`volunteering`). Update `scripts/model-harness/schemas.ts` to re-export `CV_SCHEMA` via relative import (`CODE_STANDARDS.md` §8). Create `shared/utils/tests/cvRead.spec.ts` testing valid `CV_SCHEMA` payloads and every invalid-shape rejection with ≥80% per-file coverage.
- [ ] 2.2 Update `shared/utils/cvUpload.ts` (`CV_ERROR_REASONS`) to add `'email-verification-required'`, `'free-read-already-used'`, `'ai-unavailable'`, `'ai-timeout'`, and `'ai-output-invalid'`, updating `shared/utils/tests/cvUpload.spec.ts` and verifying `pnpm test:coverage`.
- [ ] 2.3 Update `shared/utils/consumerAccount.ts` to add `freeCvReadUsedAt: string | null` and `freeCvReadDepth: AiDepth | null` to `ConsumerAccountProfile`, updating `shared/utils/tests/consumerAccount.spec.ts` and verifying ≥80% per-file coverage.
- [ ] 2.4 Update `redactCredentials` in `shared/utils/sanitize.ts` to scrub Anthropic API keys (`sk-ant-...`) alongside existing query/path credentials (`CODE_STANDARDS.md` §9.6), add unit tests in `shared/utils/tests/sanitize.spec.ts`, and verify ≥80% per-file coverage.

## 3. Server Utilities & Unit Tests (Mocked SDK Only — Never Call Anthropic)

- [ ] 3.1 Create `server/utils/cv/prompt.ts` exporting `AI_DEPTH_MODELS` (`base: 'claude-sonnet-5-5'`, `deeper: 'claude-opus-5-5'`, `deepest: 'claude-fable-5-2'`), `AI_EFFORT = 'medium'`, `AI_MAX_TOKENS = 16_000`, `formatPromptToday(now = new Date())` (UTC `'Month YYYY'`), `CV_PROMPT_TEMPLATE`, and `buildCvPrompt(today)`. Update `scripts/model-harness/prompts.ts` to reuse it via relative import (`CODE_STANDARDS.md` §8) while keeping `TODAY = 'December 2026'` in the harness. Create `server/utils/cv/tests/prompt.spec.ts` achieving ≥80% coverage across all four metrics.
- [ ] 3.2 Update `server/utils/cv/errors.ts` to map `email-verification-required` and `free-read-already-used` to HTTP `403` and `ai-unavailable`, `ai-timeout`, and `ai-output-invalid` to opaque HTTP `503` (never naming Anthropic or internal routing, `CODE_STANDARDS.md` §9.3–§9.4).
- [ ] 3.3 Create `server/utils/cv/readWithAi.ts` implementing `readCvWithAi({ anonymisedText, employerMap, depth }, options?)`:
  - Read `useRuntimeConfig().anthropicApiKey`; throw opaque `500` (`CODE_STANDARDS.md` §9.4) if missing/blank (never instantiating `new Anthropic()` without an explicit `apiKey`).
  - Call `client.messages.create` with `model: AI_DEPTH_MODELS[depth]`, `max_tokens: AI_MAX_TOKENS`, `system: [{ type: 'text', text: buildCvPrompt(), cache_control: { type: 'ephemeral' } }]`, `messages: [{ role: 'user', content: anonymisedText }]`, `output_config: { effort: AI_EFFORT, format: { type: 'json_schema', schema: CV_SCHEMA } }`, and **no `temperature`**.
  - Never log the API key, request payload, or CV text; pass any diagnostic error string through `redactCredentials` (`CODE_STANDARDS.md` §9.6).
  - Map `RateLimitError` (429), `OverloadedError` (529), `InternalServerError`, `APIConnectionError`, and `APIError` to opaque `503` (`ai-unavailable`); map `APIConnectionTimeoutError` / `RequestTimeoutError` (408) to opaque `503` (`ai-timeout`); reject non-`'end_turn'` `stop_reason` (`'refusal'`, `'max_tokens'`, etc.), malformed JSON, and `parseCvReadData(...) === null` with opaque `503` (`ai-output-invalid`) with **zero regex fallback**.
  - Restore employer names on the validated `CvReadData` using `restoreEmployerPlaceholders` (`shared/utils/cvUpload.ts`).
  - Create `server/utils/cv/tests/readWithAi.spec.ts` **mocking `@anthropic-ai/sdk` completely (zero live API calls)** and testing missing API key (`500`), prompt/schema/no-temperature/cache_control request parameters, `429`, `529` overloaded, timeout, `refusal`, `max_tokens`, invalid JSON, schema mismatch, employer placeholder restoration, and zero secret/CV-text logging, achieving ≥80% per-file coverage.
- [ ] 3.4 Update `server/utils/consumer/account.ts` to add `cvRead` to `CONSUMER_IP_LIMITS` (`10` / min) and `CONSUMER_USER_LIMITS` (`5` / 15 min), map `freeCvReadUsedAt` and `freeCvReadDepth` in `toProfile` / `EMPTY_PROFILE_FIELDS` (never exposing them in `PROFILE_FIELDS` for `PATCH /api/account`), and add `claimFreeCvRead(uid, depth, options?)` using a Firestore transaction/precondition (`freeCvReadUsedAt === null`). Add tests in `server/utils/consumer/tests/account.spec.ts` achieving ≥80% per-file coverage.

## 4. Server Endpoint `POST /api/account/cv/read`

- [ ] 4.1 Create `server/api/account/cv/read.post.ts` wrapped in `defineConsumerHandler`:
  - Call `requireConsumerAccountsEnabled()` first (`404` when off), then `limitConsumerByIp(event, 'cvRead')`, `requireConsumer(event)` (`401`), require `emailVerified === true` (`403`, `reason: 'email-verification-required'`), and `limitConsumerByUser(event, uid, 'cvRead')` (`429`).
  - Validate request body: `anonymisedText` within `CV_MIN_TEXT_LENGTH`..`CV_MAX_TEXT_LENGTH`, `employerMap` as a bounded `Record<string, string>`, `depth` in `AI_DEPTHS` (`400`), and `aiConsent === true` (`400`, `reason: 'ai-consent-required'`).
  - Check `getConsumerAccount(uid)` (`404` if missing; `403` `reason: 'free-read-already-used'` if `freeCvReadUsedAt !== null`), guard concurrent in-flight requests per `uid`, call `readCvWithAi(...)`, persist **only** `freeCvReadUsedAt` and `freeCvReadDepth` via `claimFreeCvRead(uid, depth)` **after** validation succeeds (never saving CV files or CV text, and never marking `freeCvReadUsedAt` on any failure), and return `{ cv, depth }`.
- [ ] 4.2 Create `server/api/account/cv/tests/read.spec.ts` (mocking `readCvWithAi` / `@anthropic-ai/sdk`, never calling Anthropic) testing switch OFF (`404` without reading body/Firestore), `401`, unverified email (`403`), missing `aiConsent` (`400`), invalid `depth`/`anonymisedText`/`employerMap` (`400`), `429` IP and user limits, `freeCvReadUsedAt !== null` (`403`), missing API key (`500`), every `503` failure path confirming `claimFreeCvRead` is **never** called, concurrent-read lock behaviour, and successful read confirming only `freeCvReadUsedAt`/`freeCvReadDepth` are written (zero CV text or file stored), achieving ≥80% per-file coverage.

## 5. Client Composable, UI, i18n & Privacy Policy

- [ ] 5.1 Extend `app/composables/useCvUpload.ts` with `readCv(request: CvReadRequest)` (`POST /api/account/cv/read` with Bearer ID token), `cvDraft` (`useState<CvReadResponse | null>('consumer-cv-read-draft', () => null)` holding 2b's structured output in client memory for 3a's confirm form), and `403` / AI error reason mappings in `errorMessage(error)`. Update `app/composables/tests/useCvUpload.spec.ts` achieving ≥80% per-file coverage.
- [ ] 5.2 Add all new i18n keys for depth choices (`[JOSH_WORDING: ...]`), free-first-read / re-read-disabled notices (`[JOSH_WORDING: ...]`), structured CV read display headings and date/title/employer verification reminder, email-verification prompt, and AI error messages (`email-verification-required`, `free-read-already-used`, `ai-unavailable`, `ai-timeout`, `ai-output-invalid`) to both `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json` (zero hardcoded visual strings, `CODE_STANDARDS.md` §6).
- [ ] 5.3 Update `i18n/locales/en-GB/privacy-policy.json`, `i18n/locales/en-US/privacy-policy.json`, and `app/pages/privacy-policy.vue`:
  - Add `'anthropic'` to `PROCESSORS` in Section 3 **only when `consumerAccountsEnabled` is `true`**, using a `[JOSH_WORDING: ...]` description.
  - Update `privacy-policy.consumers.body.4` (`[JOSH_WORDING: ...]`) to disclose AI reading of anonymised CV text by Anthropic (no training on API data, no CV file or raw CV text stored, only the free-first-read marker recorded until confirmed CV versions arrive).
  - Run `pnpm lint:i18n` to verify `en-GB` and `en-US` locale files are 100% synchronized.
- [ ] 5.4 Update `app/pages/account/cv.vue` and `app/components/Account/CvUpload.vue` (`<script setup lang="ts">`, `useCurrentUser()`, `$t(...)`, Tailwind v4, `CODE_STANDARDS.md` §2–§6):
  - Pass `freeCvReadUsedAt` from `profile` and `emailVerified` from `useCurrentUser()` into `AccountCvUpload.vue`.
  - When `freeCvReadUsedAt !== null`, show the `[JOSH_WORDING]` re-reads-unavailable notice (until 5b credits) and disable AI read submission; when `!emailVerified`, prompt email verification before reading.
  - On Step 3 (`preview`), display the three depth radio choices (`base`, `deeper`, `deepest`) with `[JOSH_WORDING]` labels/descriptions and a note that the first read is free at any depth, submitting via `readCv`.
  - On Step 4 (`extracted`), render the in-memory `CvReadData` sections (`summary`, `roles`, `careerBreaks`, `skills`, `education`, `certifications`, `projects`, `languages`) with restored employer names, `profile.displayName` shown in place of `[Candidate]`, and a clear prompt to verify dates, job titles, and employers (noting the editable confirm form arrives in 3a).
  - On `503` error, display the opaque translated error and a Retry button (noting manual entry arrives in 3a).

## 6. Playwright E2E Tests (Mocked Only, Decline Consent — CODE_STANDARDS §10)

- [ ] 6.1 Update `e2e/cv-upload.spec.ts` (mocking all Firebase Auth, Firestore, `/api/account`, and `/api/account/cv/**` endpoints — **never calling Anthropic**, declining any cookie banner and blocking GA/GTM) to cover:
  - Depth selection on the preview screen (no raw `Base`/`Deeper`/`Deepest` internal copy leaked if unapproved) → mocked `POST /api/account/cv/read` → structured CV result screen displaying restored employer names (`Thamesford Manufacturing Ltd`) and `profile.displayName`;
  - Mocked `503` provider failure (`ai-unavailable`) offering Retry without naming Anthropic;
  - Account with `freeCvReadUsedAt !== null` showing re-reads disabled;
  - Unverified email prompting verification before AI read;
  - `/privacy-policy` naming Anthropic in Section 3 and updating Section 7 when `consumerAccountsEnabled` is `true`, and hiding Anthropic/Section 7 when `false`.
- [ ] 6.2 Run `pnpm test:e2e` on `e2e/cv-upload.spec.ts`, `e2e/consumer-auth.spec.ts`, `e2e/consumer-profile.spec.ts`, and `e2e/consent.spec.ts` to confirm all pass.

## 7. Final Verification & Review Gate

- [ ] 7.1 Run `pnpm lint:i18n` and `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage` with ≥80% per-file coverage across all four metrics, `pnpm test:e2e`, and `pnpm test:rules`) and confirm 0 errors and 0 warnings.
- [ ] 7.2 Run `pnpm build` (and `NITRO_PRESET=vercel pnpm build`) to confirm production and Vercel Nitro builds succeed cleanly.
- [ ] 7.3 Run `agy-pr-review -p -b main`, verify every finding against the code, fix all real issues (re-running `pnpm test:verify`), archive the change (`pnpm dlx @fission-ai/openspec archive cv-ai-reading --yes`), and re-run `pnpm test:verify` before opening the PR.
