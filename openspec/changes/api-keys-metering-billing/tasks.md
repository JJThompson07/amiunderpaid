## 1. Pre-flight (decisions and real infrastructure state)

- [x] 1.1 **User decision:** plans, prices, included requests, overage and requests/second. Record them in design.md D4. Implementation of `plans.ts` waits on this.
  - 2026-11-30: Free (500/month, 2 rps, hard cap); Hobby £5/5k, £10/15k, £15/30k (5 rps); Team £20/50k, £30/100k, £50/250k (20 rps; first decided as £25/£45/£95, re-priced the same day); overage £1 per 1,000 on Hobby and Team; Enterprise unlimited, "Contact us", 50 rps, set by hand. Key limits (1 Free/Hobby, 5 Team, 20 Enterprise) per the user's "hobby is one key"; Free and Enterprise key counts are defaults. Live market data is in no plan. Recorded in D4; the proposal and the `api-keys` / `api-metering-billing` specs were updated to match (old `starter`/`pro` and the flat 5-key limit replaced, a level-change requirement added).
- [x] 1.2 Confirm `site-separation`, `server-side-mca-engine`, `uk-geo-economics-ingestion` and `reed-percentiles-and-geo-cascade` are merged: `shared/utils/hostRouting.ts`, `server/utils/engine/`, `server/utils/economics.ts` and `server/utils/liveCascade.ts` exist.
- [x] 1.3 Stripe, test mode (throwaway objects, cleaned up):
  - Confirm `billing.meterEvents.create` accepts `identifier` and rejects a duplicate on the pinned `2026-03-25.dahlia` version, using a throwaway meter that's deactivated afterwards.
  - Confirm `billing_portal.configurations.list` returns a usable default.
  - With a test clock, a throwaway customer and subscription on two graduated metered prices: send meter events, swap the base and metered items mid-period with `subscriptions.update`, advance the clock past the period end, and record how the invoice bills the usage before and after the swap. Clean up the customer, clock and meter afterwards.
  - Record both results in design.md D5/D6.
  - 2026-11-30, temp script (deleted), key checked to be test-mode first:
    - **Dedup works:** a second `meterEvents.create` with the same `identifier` gets a 400 "An event already exists with identifier …".
    - **No Billing Portal configuration exists** in test mode (`configurations.list` → `[]`). The setup script (6.1) now creates one.
    - **Swapping the metered item mid-period loses usage.** 7,000 requests then a 5k → 15k swap then 3,000 more: the invoice billed the old metered item at qty **0** and the new one at 3,000. The 2,000 over the 5k allowance were never billed. The base swap prorated correctly (−£3.33 / +£6.67).
    - With a test clock, meter event timestamps must be at or before the clock's time (+5 min), not real time.
    - User decision the same day: one shared overage price, with only overage reported (D4, D5 rewritten; D2 step 8 simplified). Team re-priced to £20/£30/£50.
    - Leftovers: the throwaway meters are deactivated (meters can't be deleted), the prices and product archived, and the clocks deleted with their customers.
- [x] 1.4 Verify every 2026-27 rate the `takeHomePay` table needs on gov.uk and record each source URL:
  - rUK and Scottish income tax bands and rates
  - personal allowance and taper
  - employee Class 1 NI thresholds and rates
  - student loan plan 1/2/4/5/postgraduate thresholds and rates

  Don't write any rate from memory.

  - 2026-11-30, read from gov.uk (6 April 2026 to 5 April 2027). Bands are on taxable income, i.e. above the personal allowance:
    - [Rates and thresholds for employers 2026 to 2027](https://www.gov.uk/guidance/rates-and-thresholds-for-employers-2026-to-2027) (published 30 January 2026, updated 1 September 2026):
      - Personal allowance £12,570. rUK (England, Wales and Northern Ireland, identical): basic 20% up to £37,700; higher 40% £37,701–£125,140; additional 45% above £125,140.
      - Scotland: starter 19% up to £3,967; basic 20% £3,968–£16,956; intermediate 21% £16,957–£31,092; higher 42% £31,093–£62,430; advanced 45% £62,431–£125,140; top 48% above £125,140.
      - Employee Class 1 NI (category A): primary threshold £12,570, upper earnings limit £50,270; 8% between them, 2% above. Lower earnings limit £6,708 (0% band, no deduction).
      - Student loans at 9% over the threshold: Plan 1 £26,900, Plan 2 £29,385, Plan 4 £33,795, Plan 5 £25,000. Postgraduate loan 6% over £21,000.
    - [Income Tax rates and Personal Allowances](https://www.gov.uk/income-tax-rates): the allowance "goes down by £1 for every £2" of adjusted net income over £100,000, and is zero from £125,140.

- [x] 1.5 Ask the user to provision **Upstash Redis via the Vercel Marketplace** on project `prj_PgKmh9wzUPm96dEfkN6mF8Dvpvog`, for the Production and Preview environments. Then list the injected env var **names** (`vercel env ls`) and register exactly those names in `runtimeConfig`.
  - 2026-11-30: the user provisioned Upstash Redis `bmr-api-redis` via the Marketplace (Pay As You Go, primary region `lhr1`/London, no read regions, eviction off, auto-upgrade off, no prefix, Sensitive), connected to Production and Preview. Injected names: `KV_URL`, `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `KV_REST_API_READ_ONLY_TOKEN`, `REDIS_URL`; the app uses the two REST ones. London rather than the planned us-east-1, because Firestore is in `eur3`; functions currently run in `iad1` (`x-vercel-id`), and moving them to `lhr1` is a separate follow-up.
- [x] 1.6 Inspect the live-mode Stripe webhook endpoints (the user does this in the Dashboard, or runs a read-only listing): note each endpoint's URL host and enabled events. If `customer.subscription.updated` isn't enabled on the endpoint the app uses, list it as a task 6.1 dashboard step for the user.
  - 2026-11-30: the live endpoint had only `checkout.session.completed`. The user added `customer.subscription.updated` and `customer.subscription.deleted` to the same endpoint (`customer.subscription.created` deliberately left off: nothing handles it, and checkout completion links the subscription). Enabling `deleted` also activates the existing recruiter-territory cancellation branch for future cancellations; it never ran in live before.
- [x] 1.7 Build locally with `NITRO_PRESET=vercel` after task 2.1. Check that `.vercel/output/config.json` has the new redirect routes ahead of the filesystem handle, and that `/v1/*` and `/openapi.json` route to the Nitro function (names and route order only; don't print anything else from `.vercel/output`).
  - 2026-11-30: `NITRO_PRESET=vercel pnpm build` passes. In `config.json`, all host-conditioned redirects (the api-host redirect that excludes `/v1/*` and `/openapi.json`, `/developers/*` → BMR, amiunderpaid portal paths → BMR, and BMR consumer paths → amiunderpaid) sit at routes 0–16, ahead of `handle: filesystem` (27). `/v1/*` and `/openapi.json` have no static file and fall through to `/(.*)` → `/__fallback`, the Nitro function.
  - 2026-11-30: D1 revised before implementation. The planned rewrites would 404 (CODE_STANDARDS §2), so the API is served from `server/routes/v1/**` with a host-gate middleware, and the portal pages at real paths. Approved by the user. This task now just confirms the routes compile in order.

## 2. Host routing

- [x] 2.1 `shared/utils/hostRouting.ts`, per design D1: add `api` to `HostSet` (`api.benchmarkmyrole.com`, dev `api.localhost:3000`), the API host's redirect of non-API paths to `/docs`, the six portal paths in `BMR_ALLOWLIST`, the `/developers/<portal path>` redirects ahead of the existing `/developers` rule, and the amiunderpaid redirects of the portal paths to benchmarkmyrole. Export a `isApiHost` / known-host helper for the middleware. Extend `shared/utils/tests/hostRouting.spec.ts` with every scenario in `specs/site-host-routing` and `specs/developer-portal`, plus the compiled-route equivalence test.
- [x] 2.2 `server/middleware/api-host.ts`: JSON 404 envelope with a docs link for `/v1/**` and `/openapi.json` on the known non-API hosts; unknown hosts pass (+ test). `server/routes/openapi.json.get.ts` serves the document (+ test).

## 3. API core utilities (code + tests together)

- [x] 3.1 Register private runtime config in `nuxt.config.ts`:
  - Secrets: `apiKeyPepper` and the Redis names from 1.5.
  - Non-secret server values: `apiLiveDataEnabled` (default false), `apiCheckoutEnabled` (default false) and `apiVersion`.
  - 2026-11-30, partial: `apiKeyPepper` (`API_KEY_PEPPER`), `apiLiveDataEnabled` and `apiCheckoutEnabled` (both `NUXT_…=true` to enable, default false) are registered. The API version is the `API_VERSION` constant in `envelope.ts` rather than config, since it's part of the response contract, not an environment setting. The Redis names wait on 1.5.
  - 2026-11-30: `redisRestUrl` (`KV_REST_API_URL`) and `redisRestToken` (`KV_REST_API_TOKEN`) registered; all names documented in `.env.example`.
- [x] 3.2 `pnpm add @upstash/redis`. `server/utils/api/redis.ts` provides a lazy client from runtimeConfig, with a test using a mocked client.
  - 2026-11-30, partial: `@upstash/redis` pinned to **1.41.0** (1.41.1 was six days old; supply-chain caution). `getRedis()` reads our own `redisRestUrl` / `redisRestToken` config keys, with one 50ms retry and a 1s per-request timeout (the default is 5 retries over ~11s). Mapping those keys to the env names Vercel injects waits on 1.5.
  - 2026-11-30: done. `getRedis()` now reads the registered keys.
- [x] 3.3 `server/utils/api/keys.ts`: `generateKey`, `hashKey` (HMAC-SHA256 with the pepper), `createKey(uid, name)` (transaction: verified email, ≤5 active), `revokeKey` (idempotent: no-op if already revoked, count clamped at 0, evicts the hash from the local positive cache), `listKeys`, and the lookup with 60s positive / 10s negative caches, each capped at 5,000 entries with expired-sweep then FIFO eviction per design D2.
  - Tests: format and entropy length, a hash that's stable and pepper-dependent, the limit, revocation (including a duplicate revoke leaving the count unchanged and an immediate local 401 after revoke), the cache TTLs, both caches staying at their cap under a flood of distinct invalid keys, and that the raw key never appears in any Firestore write.
- [x] 3.4 `server/utils/api/plans.ts`: `PLANS` (the eight levels in design D4, with `maxKeys`, `monthlyIncluded: null` for Enterprise) and `getAccount(uid)` with a 60s cache (+ tests). `createKey` in 3.3 uses the plan's `maxKeys`.
- [x] 3.5 `server/utils/api/rateLimit.ts`: Redis per-second window, in-memory fallback on error (+ tests: under, over, Redis error).
- [x] 3.6 `server/utils/api/metering.ts`: `checkQuota`, `recordBillable` (one pipeline: INCR month with `EXPIRE … NX` per design D2; Firestore `api_usage_fallback/{uid}_{YYYY-MM}` increment on Redis error), `readUsage` (Redis + fallback doc) (+ tests, including asserting every written key gets a TTL).
- [x] 3.7 `server/utils/api/envelope.ts`: `ok(data, meta)`, `fail(code, status, details?)` and the request-id generator (+ tests: shape, and messages never contain provider names).
- [x] 3.8 `server/utils/api/auth.ts`: `withApi(handler)` running pipeline steps 1–9 of design D2.
  - Tests: every 401 path, 429 rate and quota, free vs paid quota behaviour, the safety ceiling (alert sent), only 2xx metered, headers set, and the raw key never passed to `console.*`.
- [x] 3.9 `shared/utils/takeHomePay.ts` per design D8 with the task 1.4 table.
  - Tests: `shared/utils/tests/takeHomePay.spec.ts`. Cover personal allowance boundaries, the taper (£100k–£125,140 range), each rUK and Scottish band edge, NI thresholds, each student loan plan, combined plans and zero/negative input.
- [x] 3.10 Extract the suggestion upsert from `server/api/market-data/update-match.post.ts` into `server/utils/suggestions.ts` `recordSuggestion({ term, code, title, country, source })` and use it there (+ tests).

## 4. v1 endpoints

- [x] 4.1 `server/routes/v1/benchmark.get.ts`: validate input (400 `invalid_request`), resolve the location (422 `unsupported_country`), call `computeBenchmark` plus `getGeoEconomics` plus `calculateTakeHome` (when there's a salary). Apply strict mode (422 `role_unresolved`), strip `live` unless `apiLiveDataEnabled`, record fuzzy resolutions with `source: 'api'`, and fill `meta.sources`.
  - Tests: every scenario in `specs/public-api`, an engine 503 → `service_unavailable`, and `live` absent when the flag is off.
  - 2026-11-30 deviation: rather than stripping `live` from the engine's output, the endpoint passes `includeLive: apiLiveDataEnabled` to `computeBenchmark` (new engine input). Stripping alone would still call Reed on every API request (spending the budget) and score from the live histogram, so the API's score would be Reed-derived. With the flag off there is no provider call and the score uses official baselines only.
- [x] 4.2 `server/routes/v1/roles/search.get.ts`: ≤10 candidates (+ tests).
- [x] 4.3 `server/routes/v1/geo/[location]/economics.get.ts` (+ tests, including 404).
- [x] 4.4 `public/benchmarkmyrole-openapi.json`: OpenAPI 3.1 for the three endpoints, the envelope, errors, auth scheme, rate-limit headers and examples. Add a unit test that every route in `server/routes/v1/` appears in the document.
  - 2026-11-30: `live` is left out of the document while `apiLiveDataEnabled` is off, so the docs don't advertise a field no client receives. Add it when the flag is turned on. The test also checks the reverse direction (no documented path without a route), that every `$ref` resolves and that the error-code enum matches `ERROR_STATUS`.

## 5. Accounts and developer endpoints

- [x] 5.1 `server/api/developer/account.post.ts`: verify the ID token and create `api_accounts/{uid}` if absent (+ tests).
- [x] 5.2 `server/api/developer/keys.get.ts`, `keys.post.ts` and `keys/[id].delete.ts`, with token-verified ownership checks (+ tests, including another user's key → 404).
- [x] 5.3 `server/api/developer/usage.get.ts`: current month and plan (+ tests).
- [x] 5.4 `server/api/developer/playground.post.ts`: token-verified, verified email only; runs the v1 handler logic in-process as the account and is metered (+ tests).
  - 2026-11-30: to run the handlers from a POST body, `ApiContext` gained `params` (the query plus route params for a key request, the body's flat `params` for the playground). The playground also 404s a caller with no account before running, rather than the pipeline's `invalid_api_key`, which would make no sense without a key.
- [x] 5.5 Add `account.post`, `keys.post` and `playground.post` to Redis-backed per-IP limits through `rateLimit.ts` at 5/min, 10/min and 30/min (+ tests).
  - 2026-11-30: limits are this task's 5/10/30 per minute; design D6's "5/min" for key creation is superseded by it. The client-IP helper moved from `server/middleware/rate-limit.ts` to `server/utils/clientIp.ts` so both limiters use one implementation. Sign-up itself is Firebase Auth on the client and has Firebase's own abuse limits; the server-side step it triggers is `account.post`, limited here.
- [x] 5.6 `firestore.rules`: `api_keys`, `api_accounts` and `api_usage_fallback` server-only. Add rules tests to the existing suite.

## 6. Stripe

- [x] 6.1 `scripts/stripe-setup-api-billing.ts`: idempotently create the meter, the Hobby and Team products, the six base prices and the one shared £0.001/unit overage price (design D4) by lookup key, and the Billing Portal configuration (by `metadata.product`, subscription update off), for whichever mode the key is in, and print the created ids. Run it in **test** mode and record the output in the PR.
  - 2026-11-30, run in **test** mode: meter `mtr_test_61Vqpy5ORQXSvkIeV41DVw554hmnwF4S`; products hobby `prod_VitoNvMG6AXyTz`, team `prod_Vito3OgHWWAPh2`, overage `prod_Vito0a27rNBedV`; seven prices (`bmr_api_hobby_5k/15k/30k`, `bmr_api_team_50k/100k/250k`, `bmr_api_overage`); portal configuration `bpc_1UhS0mDVw554hmnwmMDVgUxJ`. A second run reused all 12 objects and created nothing. The overage price has its own product so invoices show it as a separate line. Prices are `tax_behavior: exclusive` (D4 prices exclude VAT). The script refuses a live key without `--live`; the live run is task 8.4.
- [x] 6.2 `server/api/developer/checkout.post.ts`: gated by `apiCheckoutEnabled` (403 if false). Subscription Checkout with the level's base price and the overage price (by lookup key), Free accounts only, `metadata` and `subscription_data.metadata` = `{ product: 'bmr_api', uid, plan }`, reusing or creating the customer (+ tests).
  - 2026-11-30: also requires a verified email (403) and answers 409 for an account already on a plan (level changes go through 6.3a). Checkout gets `customer_email` from the ID token when there's no Stripe customer yet.
- [x] 6.3 `server/api/developer/billing-portal.post.ts`, using the `bmr_api` portal configuration from 6.1 (+ tests).
- [x] 6.3a `server/api/developer/change-level.post.ts`: token-verified; Hobby/Team only; swaps only the base item with `subscriptions.update` (prorations), leaving the overage item, per design D4, and updates `api_accounts/{uid}.plan` on the webhook rather than optimistically (+ tests: up, down, Hobby → Team, Free or Enterprise refused, an unknown level 400).
- [x] 6.4 `server/api/stripe/webhook.post.ts`: an API branch first for `checkout.session.completed` / `customer.subscription.updated` / `customer.subscription.deleted` with `product === 'bmr_api'`, inside the existing dedup.
  - Tests: each event, territory events don't touch `api_accounts`, API events don't touch territory collections, and duplicate events are ignored.
  - 2026-11-30: the dedup lives in `applyApiBillingEvent` (`server/utils/api/billing.ts`): one transaction reads `stripe_events/{id}`, writes the account and creates the event doc, matching the territory branches. A subscription event for a subscription other than the account's current one is recorded and ignored, so a stale cancellation can't downgrade a newer subscription. `past_due` keeps the level while Stripe retries; `incomplete` records only the status. **The live webhook endpoint must be subscribed to `customer.subscription.updated`** for level changes to land: check under task 1.6.
- [x] 6.5 `server/api/cron/report-usage.get.ts` per design D5: `CRON_SECRET` via `verifyCronSecret` (from `uk-geo-economics-ingestion`), Hobby/Team accounts query + one `MGET` of month counters plus the fallback doc, overage delta reported with `${uid}-${M}-${overage}` identifiers, `pendingOverage`/`reportedOverage` per D5, the previous month for 48h, fallback docs deleted once their month closes, per-account failure isolation, failure-only email.
  - Tests: under the allowance sends nothing; over it sends the delta; a second run on the same count sends nothing; a duplicate rejection counts as success; a crash after the Stripe call (pending set) re-sends the same identifier; an upgrade making delta negative sends nothing; the previous month reported within 48h and not after; Free and Enterprise skipped; one account's failure doesn't stop the rest; fallback usage included.
  - 2026-11-30: fallback clean-up deletes every month up to the closed one (`month <= M`), so a month a stopped cron missed is still cleaned. If the counts can't be read at all, the run reports nothing and records one failure; the next run catches up because the identifiers are cumulative. A stale `pendingOverage` that equals what was reported is just cleared.
- [x] 6.6 `vercel.json`: `{ "path": "/api/cron/report-usage", "schedule": "5 * * * *" }`.

## 7. Developer portal UI

- [x] 7.1 Extend i18n `developers.json` (en-GB and en-US) with landing, pricing, docs, sign-up/login, dashboard, playground, errors and email-verification copy (§6, no hardcoded strings).
- [x] 7.2 `app/pages/signup.vue` and `login.vue`: Firebase email/password, `sendEmailVerification`, then `POST /api/developer/account`. Use `useCurrentUser()` for reactivity (Golden Rule) and `useFirebaseAuth()` only for SDK calls.
  - _Note:_ both pages share `app/components/Developer/AuthForm.vue`; `?redirect=` is honoured only for same-site paths. `/dashboard`, `/playground`, `/login` and `/signup` are `ssr: false` in both `nuxt.config.ts` route-rule branches, like `/recruiter/**`.
- [x] 7.2a `app/middleware/developer.ts` (named route middleware, applied to `dashboard.vue` and `playground.vue`): `await getCurrentUser()` (same pattern as `app/middleware/recruiters.ts`, not `useCurrentUser()`, which is `undefined` before auth hydrates) and, if signed out, `navigateTo` the developer login with `redirect` set to the requested path. Redirected `/recruiter/*` visitors (from `recruiter-deprecation-and-regional-explorer`) land here. Covered by the 7.8 e2e: signed-out `/dashboard` → login.
- [x] 7.3 `app/pages/dashboard.vue`: keys list/create (show-once modal `ModalApiKeyCreated.vue`)/revoke, usage meter, plan card, upgrade (hidden when checkout is disabled) and billing portal button. Toasts via `useSystemToast`.
- [x] 7.4 `app/pages/docs.vue`, with renderer component `app/components/Developer/OpenApiOperation.vue`. If it carries real logic (parameter/schema flattening), add `app/components/Developer/tests/OpenApiOperation.spec.ts` (§8).
  - _Note:_ the flattening logic lives in `shared/utils/openapiDoc.ts` (tested in `shared/utils/tests/openapiDoc.spec.ts`, against the real OpenAPI document), so `OpenApiOperation.vue` is presentational and needs no test of its own.
- [x] 7.5 `app/pages/playground.vue`: form for the 3 endpoints, JSON viewer, verify-email gate.
- [x] 7.6 `app/pages/pricing.vue`: driven by a public, non-secret plan summary from `GET /api/developer/plans` (+ test). Free, Hobby and Team show their levels and the overage rate; Enterprise shows "Contact us" (mailto support). Update the developer landing (`app/components/Developer/Landing.vue`, from `site-separation`) from "coming soon" to the launch landing. Every portal page sets `definePageMeta({ layout: 'developer' })`.
- [x] 7.7 New composable `app/composables/useDeveloperAccount.ts` (token fetch + developer endpoints) with `app/composables/tests/useDeveloperAccount.spec.ts`.
- [x] 7.8 e2e: `e2e/developer-portal.spec.ts` with **mocked** developer endpoints and Firebase (no live calls, §10). Decline the cookie banner and block GA/GTM. Cover sign-up → dashboard → create key (shown once) → revoke.
  - _Note:_ the developer layout has no cookie banner, so there is nothing to decline; GA/GTM are still blocked. The middleware is covered by signed-out `/playground` → `/login?redirect=…`. Passes in Chromium and Firefox.

## 8. Rollout

- [ ] 8.1 Preview: deploy and exercise sign-up, key creation, a v1 call via the preview URL's `/v1/*` (preview hosts are unknown hosts, so the gate passes them; confirm), a test-card upgrade, the webhook, the next hourly report in the Stripe test meter, and a downgrade.
- [ ] 8.2 Ask the user to add `api.benchmarkmyrole.com` to the Vercel project and DNS. Verify TLS and `curl https://api.benchmarkmyrole.com/openapi.json`.
- [ ] 8.3 Production with `apiCheckoutEnabled=false`. Smoke-test from a curl script:
  - a v1 call with a real free key → 200 with headers
  - a bad key → 401
  - an amiunderpaid `/v1/benchmark` → JSON 404
  - `https://api.benchmarkmyrole.com/` → redirect to `/docs`
  - BMR `/dashboard` served
  - BMR `/developers/docs` → redirect `/docs`, and amiunderpaid `/pricing` → BMR `/pricing`
- [ ] 8.4 On the user's explicit go-ahead only: run the setup script in **live** mode, set `apiCheckoutEnabled=true`, and verify one real upgrade and cancellation with the user's own card. This is reversible by refund.
- [x] 8.5 Propose a CODE_STANDARDS.md addition (and mirror it in `openspec/config.yaml` context), worded for the user's approval:
  - "Public API handlers under `server/routes/v1/` MUST be wrapped in `withApi`."
  - "API keys and the Authorization header MUST never be logged or persisted unhashed."
  - 2026-11-30: approved by the user and added as CODE_STANDARDS.md §9.7, mirrored in the `openspec/config.yaml` ARCHITECTURE block.

## 9. Verification

- [x] 9.1 Gate: `pnpm test:verify` passes, with 80% per-file coverage on every new `server/utils/api/*.ts`, `server/routes/v1/**`, `server/api/developer/**`, the cron, `takeHomePay.ts` and `useDeveloperAccount.ts`; e2e green with mocks; rules tests green.
  - 2026-11-30: `pnpm test:verify` exit 0: 180 test files, 2,209 unit tests, ≥80% on every file; 54 e2e (mocked); 33 rules tests. Antigravity review (`agy-pr-review -p -b feature/benchmarkmyrole-api`): APPROVE AND MERGE, 0 critical, 0 improvements, 2 nitpicks (one fixed, one resolved by the Redis wiring).
