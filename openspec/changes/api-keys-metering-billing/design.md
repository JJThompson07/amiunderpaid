## Context

- After `site-separation`, `shared/utils/hostRouting.ts` is the single host-rule table, compiled into `nitro.vercel.config.routes` and mirrored in dev by a `process.dev` middleware. `www.benchmarkmyrole.com/` renders the developer landing from `app/pages/index.vue` (chosen by host) on the `developer` layout. The table is redirect-only, because Vercel rewrites into Nitro 404.
- After the three data changes:
  - `computeBenchmark(event, input)` returns resolution, baselines with `basis`, a live block with `provider`, and the score.
  - `getGeoEconomics(location)` and `resolveUkLocation` exist.
- Stripe:
  - SDK 22.0.1 pinned to `2026-03-25.dahlia`. `server/api/stripe/webhook.post.ts` verifies signatures and dedupes via `stripe_events` with `t.create()`.
  - Only territory products exist today.
- Firestore rules are deny-by-default. `users/{uid}` lets owners write any field not on a denylist.
- Vercel Pro allows hourly crons. No Redis is provisioned yet.

## Goals / Non-Goals

**Goals:**

- A request is authenticated, rate-limited, metered and answered with one Firestore read (cached) and two Redis round-trips beyond the engine's own work.
- Billing is exactly-once per request, even with retries and cron overlap.
- A leaked database snapshot doesn't yield usable API keys.

**Non-Goals:**

- Sub-second exactness of the free-tier cap across instances. Small overshoot at the boundary is acceptable.

## Decisions

### D1. Host and path layout

Revised 2026-11-30 before implementation: the original table reached the API and the portal through Vercel rewrites (`/v1/*` → `/api/v1/*`, `/docs` → `/developers/docs`). A Build Output rewrite into a Nitro function hands it the original URL, so it 404s (CODE_STANDARDS §2, and the header of `hostRouting.ts`), and a rewritten page breaks on hydration because the client router routes from `window.location`. Everything is served at its real path instead, and the host rule table stays redirect-only.

- **API:** handlers live in `server/routes/v1/**`, so Nitro serves them at `/v1/...` directly. `server/routes/openapi.json.get.ts` serves `public/benchmarkmyrole-openapi.json` at `/openapi.json`.
- **API single-host gate:** `server/middleware/api-host.ts` answers `/v1/**` and `/openapi.json` with the JSON 404 envelope on the known non-API hosts (the two amiunderpaid hosts and `www.benchmarkmyrole.com`, production and dev). Unknown hosts (Vercel previews, plain `localhost`) pass, the same convention as `resolveHostRoute`, so previews and e2e can call the API. These paths are never ISR-cached, so the middleware sees the real host.
- **Edge rules** (added to the redirect table, matched before the BMR catch-all):

| Host                      | Path                                                                      | Result                                            |
| ------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------- |
| `api.benchmarkmyrole.com` | anything except `/v1/**` and `/openapi.json`                              | redirect → `https://www.benchmarkmyrole.com/docs` |
| `www.benchmarkmyrole.com` | `/developers/(docs\|pricing\|playground\|dashboard\|login\|signup)(/.*)?` | redirect → `/$1$2`                                |
| `www.benchmarkmyrole.com` | `/developers` and anything else under it                                  | redirect → `/` (existing rule)                    |
| amiunderpaid hosts        | `/(docs\|pricing\|playground\|dashboard\|login\|signup)(/.*)?`            | redirect → `https://www.benchmarkmyrole.com/$1$2` |

- The six portal paths join `BMR_ALLOWLIST`. Redirects use `REDIRECT_STATUS` like every other rule (302 until the site-separation burn-in flips it to 301).
- The API host joins `HostSet` (`api`) with dev host `api.localhost:3000`. Redirecting its stray paths at the edge, rather than answering a JSON 404 from Nitro, also covers ISR-cached paths like `/salary/**`, which Vercel would otherwise serve from cache on any host.
- **Portal pages** are `app/pages/{docs,pricing,playground,dashboard,login,signup}.vue`, each with `definePageMeta({ layout: 'developer' })`. None of those paths exist today. `/` keeps choosing the developer landing by host in `app/pages/index.vue`.

### D2. Request pipeline

`server/utils/api/auth.ts` `withApi(handler)` wraps every v1 handler:

1. Generate `requestId` (`req_` + 16 hex) and set `X-Request-Id`.
2. Parse `Authorization: Bearer bmr_live_…`. If missing or malformed: 401 `invalid_api_key`.
3. Compute `hash = HMAC-SHA256(apiKeyPepper, key)` and read `api_keys/{hash}`, using a 60s in-memory positive cache and a 10s negative cache. Both caches are hard-capped (positive 5,000 entries, negative 5,000 entries): on insert, expired entries are swept and, if the cap is still reached, the oldest entry is evicted (FIFO via `map.keys().next()`). A flood of random invalid keys therefore costs bounded memory and only churns the negative cache. If not found or revoked: 401.
4. Read the plan from `api_accounts/{uid}` (cached 60s).
5. Rate limit: Redis `INCR rl:{keyHash}:{epochSecond}` + `EXPIRE 2`. Over `plan.rps`: 429 `rate_limited` with `Retry-After: 1`.
6. Quota (Free only): Redis `GET usage:{uid}:{YYYY-MM}` ≥ `plan.monthlyIncluded`: 429 `quota_exceeded`. Hobby and Team aren't hard-capped, except for a safety ceiling of `plan.monthlyIncluded × 20`, which returns 429 `quota_exceeded` and emails support. Enterprise has no cap.
7. Run the handler.
8. On a 2xx, one pipelined Redis round-trip: `INCR usage:{uid}:{YYYY-MM}` + `EXPIRE … 5184000 NX` (60 days). This is the billable count, and every usage key has a TTL. The original hourly keys and `active:{H}` set were dropped with the D5 rewrite: the reporting cron reads each paid account's month counter instead.
9. Set `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-Quota-Remaining` (free plan), and wrap the response in the envelope.

Redis errors at steps 5 and 6 fail open: an in-memory per-instance limiter applies and a warning is logged. A Redis error at step 8 writes `FieldValue.increment(1)` to `api_usage_fallback/{uid}_{YYYY-MM}`, so billable usage is never lost. An account's month usage is always Redis plus that doc.

### D3. Key format and storage

- **Format:** `bmr_live_` + base62(32 bytes from `crypto.randomBytes`). Displayed once at creation; afterwards only `bmr_live_…` + the last 4 characters.
- **`api_keys/{hmacHex}`:** `{ uid, name, last4, createdAt, revokedAt: null, lastUsedAt }`. `lastUsedAt` is written at most once an hour per key, using the in-memory cache's timestamp to throttle.
- **Pepper:** `apiKeyPepper`, a new private runtime secret. Without the pepper, a Firestore export can't be turned into working keys.
- **Limits:** at most the plan's `maxKeys` non-revoked keys per uid (D4: 1 on Free and Hobby, 5 on Team, 20 on Enterprise), enforced in a transaction on `api_accounts/{uid}.activeKeyCount`. Moving to a plan with fewer keys doesn't revoke any; it only blocks creating more until the count is under the new limit.
- **Revocation:** a transaction that is a no-op if `revokedAt` is already set (so a duplicate request can't double-decrement), otherwise sets `revokedAt` and writes `activeKeyCount = Math.max(0, count - 1)`. The instance handling the revocation evicts the hash from its own positive cache immediately. Other instances' 60s positive caches can serve a revoked key for up to 60s. That's documented in the docs and acceptable.
- **Rules:** `api_keys`, `api_accounts` and `api_usage_fallback` are all `allow read, write: if false`. The dashboard goes through server routes.

### D4. Plans as config

Decided by the user on 2026-11-30 (task 1.1), with Team re-priced the same day from £25/£45/£95 to £20/£30/£50 so the steps up stay small and Team starts just above Hobby's top level. Prices are monthly, in GBP, excluding VAT.

| Plan       | Level        | Price      | Included requests/month | Keys | Requests/second | Over the included requests      |
| ---------- | ------------ | ---------- | ----------------------- | ---- | --------------- | ------------------------------- |
| Free       | `free`       | £0         | 500                     | 1    | 2               | hard stop, 429 `quota_exceeded` |
| Hobby      | `hobby_5k`   | £5         | 5,000                   | 1    | 5               | £1 per 1,000 (overage)          |
| Hobby      | `hobby_15k`  | £10        | 15,000                  | 1    | 5               | £1 per 1,000                    |
| Hobby      | `hobby_30k`  | £15        | 30,000                  | 1    | 5               | £1 per 1,000                    |
| Team       | `team_50k`   | £20        | 50,000                  | 5    | 20              | £1 per 1,000                    |
| Team       | `team_100k`  | £30        | 100,000                 | 5    | 20              | £1 per 1,000                    |
| Team       | `team_250k`  | £50        | 250,000                 | 5    | 20              | £1 per 1,000                    |
| Enterprise | `enterprise` | by contact | unlimited               | 20   | 50              | n/a                             |

- Overage (£1 per 1,000, i.e. £0.001 a request) is dearer than every level's own rate (£0.38–£1 per 1,000), so moving up a level is always cheaper than living on overage. Per 1,000 included requests the ladder runs £1.00, £0.67, £0.50 (Hobby) and £0.40, £0.30, £0.20 (Team).
- **Enterprise is "Contact us"**: the pricing page links an email, and its plan is set on `api_accounts/{uid}` by hand (Firestore console) with no Stripe subscription. It has no monthly cap or safety ceiling, and its usage is never reported to Stripe (billed by agreement). Free and Hobby keys-per-plan and the Enterprise key count and rate are implementation defaults, not user decisions; change them here if needed.
- **Live (Reed) market data is not in any plan.** `apiLiveDataEnabled` stays false. The user's view (2026-11-30) is that it would be its own tier, if offered at all, once the Reed licence allows it.
- `server/utils/api/plans.ts` defines `PLANS: Record<PlanLevel, { family: 'free'|'hobby'|'team'|'enterprise', monthlyIncluded: number | null, rps, maxKeys, priceGbp: number | null, stripeBasePriceLookupKey: string | null }>`, with `PlanLevel` the level ids above. `monthlyIncluded: null` means unlimited.
- Lookup keys decouple code from Stripe price ids. `scripts/stripe-setup-api-billing.ts` creates the products (one per family: Hobby, Team), prices and meter idempotently by lookup key, run against test mode first.
- **Meter:** `event_name: 'bmr_api_request'`, `default_aggregation: sum`, `customer_mapping: by stripe_customer_id`, `value_settings.event_payload_key: 'value'`.
- **One overage price for every level**: `bmr_api_overage`, metered on the meter above, flat £0.001 a unit (`unit_amount_decimal: '0.1'` pence). Every Hobby and Team subscription has two items, its level's base price and this overage price. The meter receives **only requests over the level's allowance**, which we compute (D5), so the included allowance is never a Stripe tier.
  - Why not a graduated metered price per level: task 1.3 found that swapping a subscription's metered item mid-period bills the removed item's usage as **0**. 7,000 requests sent before a 5k → 15k swap disappeared from the invoice, 2,000 of them over the allowance. With one shared overage price that never changes, there's nothing to swap.
  - The allowance follows the UTC calendar month, the same month as the Free cap, the dashboard and `X-Quota-Remaining`, not the subscription's billing anniversary.
- **Base prices** have lookup keys `bmr_api_<level>` (e.g. `bmr_api_hobby_5k`).
- **Changing level** (e.g. Hobby 5k → 15k, or Hobby → Team) on an existing subscription goes through `POST /api/developer/change-level`, which swaps only the base item in `subscriptions.update` with prorations; the overage item is left alone. The new allowance applies to the whole current month at the next report: overage already reported isn't credited back after an upgrade, and a downgrade's extra overage is billed from then on.
- **Billing Portal:** test mode had **no** portal configuration (task 1.3), so the setup script also creates one idempotently (found by `metadata.product = 'bmr_api'`) with payment-method update, invoice history and cancellation, and subscription update **off** (level changes go through our endpoint). The billing-portal endpoint passes that configuration's id.

### D5. Usage reporting (exactly-once, overage only)

`GET /api/cron/report-usage` runs hourly at `:05`. Rewritten 2026-11-30 after task 1.3 (see D4): Stripe receives only the requests over a level's allowance.

1. List the Hobby and Team accounts (`api_accounts` whose `plan` is a Hobby or Team level, with a `stripeCustomerId`). Free and Enterprise are never reported. Accounts are few, so this is one query, with no Redis `SCAN` and no per-hour active set.
2. For the current UTC month `M`, and also the previous month during the first 48 hours of a new month (so a month's last hour is still reported), per account: `used = usage:{uid}:{M}` (one `MGET` for all accounts) + `api_usage_fallback/{uid}_{M}`, and `overage = max(0, used − PLANS[plan].monthlyIncluded)`.
3. If `api_accounts/{uid}.pendingOverage[M]` is set, a previous run died after calling Stripe: re-send that event (same identifier, so Stripe rejects it as a duplicate if it landed), then move it to `reportedOverage[M]` and clear `pendingOverage[M]`.
4. `delta = overage − reportedOverage[M]` (0 if absent). If `delta > 0`: write `pendingOverage[M] = overage`, call `stripe.billing.meterEvents.create({ event_name: 'bmr_api_request', payload: { stripe_customer_id, value: delta }, identifier: \`${uid}-${M}-${overage}\`, timestamp: now })`, then set `reportedOverage[M] = overage`and clear`pendingOverage[M]`. The identifier is fixed by the cumulative overage, so overlapping runs that read the same count send the same identifier and Stripe rejects the second (task 1.3: a 400 "An event already exists with identifier …"). A duplicate rejection counts as success.
5. A negative `delta` (an upgrade raised the allowance after overage was reported) sends nothing and isn't credited back.
6. `api_usage_fallback/{uid}_{M}` docs are kept until month `M` is closed (after its 48-hour tail), then deleted by the same cron. They only exist during a Redis outage.

Failures for one account don't stop the others, and a summary is emailed only if there were failures.

### D6. Accounts, sign-up and Stripe

- **Sign-up** (`/signup`): Firebase `createUserWithEmailAndPassword`, then `sendEmailVerification`, then `POST /api/developer/account`. That endpoint verifies the ID token and creates `api_accounts/{uid}` = `{ plan: 'free', createdAt, stripeCustomerId: null, activeKeyCount: 0 }` with the admin SDK. The `users` doc isn't touched, so the existing rules denylist doesn't need changing.
- **Key creation** requires `email_verified` on the token.
- **Abuse:** sign-up, account creation and key creation are added to the shared limiter (Redis-backed via the same helper) at 5/min per IP.
- **Upgrade:** `POST /api/developer/checkout` (from Free only) creates a Checkout session in subscription mode with the level's base price and the shared overage price, `metadata: { product: 'bmr_api', uid, plan }` (`plan` is the level id), and reuses or creates the Stripe customer. Enterprise isn't offered.
- **Change level:** `POST /api/developer/change-level` per D4.
- **Manage:** `POST /api/developer/billing-portal` opens a Billing Portal session.
- **Webhook:**
  - `checkout.session.completed` with `metadata.product === 'bmr_api'` sets `api_accounts/{uid}` to `{ plan, stripeCustomerId, subscriptionId, status }`.
  - `customer.subscription.updated` / `.deleted` for subscriptions carrying `metadata.product = 'bmr_api'` (copied onto the subscription via `subscription_data.metadata`) update or downgrade the account to `free`.
  - This branch runs before the territory branches, and the existing `stripe_events` dedup applies.

### D7. v1 response contracts

- **Envelope:** `{ data, meta: { requestId, version: '2026-11-01', dataYear, sources: [{ name, licence, url }] } }`.
- **Errors:** `{ error: { code, message, requestId } }`, using the codes `invalid_api_key`, `rate_limited`, `quota_exceeded`, `invalid_request`, `not_found`, `unsupported_country`, `role_unresolved` (strict mode) and `service_unavailable`. Messages are opaque per §9.3.
- **`/v1/benchmark`:**
  - `location` is required. The role comes from either `soc` or `role`.
  - `data` contains `role { soc, title, resolution }`, `location { name, gss, region }`, `pay { national, regional, regionalBasis, regionalModifier }` (each percentile set `{ p10..p90, median, mean }` with nulls where unpublished) and `economics { cpih, rent, rentToMedianPayRatio }`.
  - When `salary` is given: `score { mca, confidence, breakdown }` and `takeHome { … }`.
  - `live` only when `apiLiveDataEnabled`.
  - A location that doesn't resolve to the UK gives 422 `unsupported_country`.
  - With `strict=true`, a non-`soc`/`synonym` resolution gives 422 `role_unresolved` with alternatives in `error.details`.
- **Data sources** are listed in `meta.sources` with licence text (OGL v3.0 for ONS data), as OGL attribution requires.

### D8. Take-home pay

`shared/utils/takeHomePay.ts` exports `calculateTakeHome({ gross, taxYear, taxRegion: 'rUK'|'scotland', studentLoans: Plan[], pensionPct? })`. It returns `{ incomeTax, nationalInsurance, studentLoan, pension, net, netMonthly, marginalRate, bands[] }`.

- **Rates** live in `TAX_YEARS: Record<'2026-27', {...}>`, each value with a `source` gov.uk URL. They're verified against gov.uk at implementation time (task 1.4), not taken from memory.
- **Covered:** the personal allowance taper above £100k, and Scottish bands applied when `taxRegion` is `scotland`. For `/v1/benchmark` the default `taxRegion` is derived from the location (region `S92000003` → `scotland`) and can be overridden with `tax_region`.
- **Not covered:** marriage allowance, the blind person's allowance and salary sacrifice beyond a flat pension %. Documented as out of scope.

### D9. Portal and playground

- **Pages:** at their real paths (D1), all on the `developer` layout and fully i18n'd.
- **Docs:** render `public/benchmarkmyrole-openapi.json` with a small in-house renderer component (operations, parameters, example responses), not a third-party docs bundle.
- **Playground:** posts to `POST /api/developer/playground` with the user's Firebase ID token. The server calls the same v1 handler logic in-process as that account, counted and billed as normal, so the page needs no API key in the browser.
- **Unverified users** see the playground disabled with a verify-email prompt.

## Risks / Trade-offs

- **[Risk] Redis outage means unmetered or over-limit usage.**
  → Billable counts fall back to Firestore (D2 step 8), so revenue isn't lost. Rate limiting degrades to per-instance only, which is acceptable for an outage window.
- **[Risk] The webhook mixes territory and API flows until `recruiter-deprecation-and-regional-explorer`.**
  → The API branch is keyed strictly on `metadata.product === 'bmr_api'` and returns before territory logic. Tests assert that territory events never touch `api_accounts` and vice versa.
- **[Risk] Exposing Reed-derived data without a licence.**
  → The flag defaults false. A test asserts the `live` key is absent from v1 responses when the flag is false, including on cached engine outputs.
- **[Risk] Key leakage through logs.**
  → The `Authorization` header is never logged. Error paths log `last4` only, and a unit test asserts `withApi` never passes the raw key to `console.*`.
- **[Trade-off] Up to 60s of revoked-key validity across instances**, in exchange for one Firestore read per minute per key instead of one per request.

## Migration Plan

1. Provision Upstash Redis via the Marketplace on the project (Preview + Production envs).
2. Run the Stripe setup script in **test** mode, then deploy to preview and exercise the full flow with test cards.
3. Add the `api.benchmarkmyrole.com` domain and DNS.
4. Deploy to production with paid checkout disabled (`apiCheckoutEnabled` server flag false), so only the free plan is available. The Stripe secret key is project-wide (live in Production), so paid plans can't go live until the live-mode products exist.
5. On the user's go-ahead, run the setup script in **live** mode, flip `apiCheckoutEnabled`, and verify one real upgrade and downgrade.

Rollback: remove the API host's edge rules (one commit) or detach the domain. Data is additive.
