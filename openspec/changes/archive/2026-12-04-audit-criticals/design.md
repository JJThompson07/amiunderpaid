## Context

See proposal.md for the why. The findings were checked against the code on 2026-12-03:

- **C2:** `nuxt-gtag` 4.1.0 is configured with only an `id`, so it uses `initMode: 'auto'`.
  - `analytics.client.ts` sets `ga-disable-<id> = false` on every non-admin navigation and sends `page_nav` with `to.fullPath`.
  - `app.vue` writes `localStorage.last_session_logged` and POSTs `/api/analytics/session` without checking consent.
  - `useAnalytics().trackEvent` already checks consent; `trackSearch` sends `current_salary`.
  - `search_history` documents hold title, country, location, salary, schedule, contract, category, brand and a timestamp, with no IP, uid or cookie id.
  - `user_sessions` holds per-day counters by country and city only.
  - Both layouts render `SectionSharedCookieBanner`. `BMR_ALLOWLIST` has no `privacy-policy`, so benchmarkmyrole redirects it to the consumer policy.
- **C3:** `storage.rules` allows public reads and owner writes under `recruiter_logos/`. `firebase.json` has no `storage` key, and `deploy:rules` deploys only `firestore:rules`. Nothing in `app/` or `server/` uses Storage; only `nuxt.config.ts` passes `storageBucket` to the Firebase client config.
- **C4:** `useAdminAuth.login` compares the key with `config.public.adminAccessKey`, which is serialised into every page.
- **C5:**
  - Checkout only refuses when `account.plan !== 'free'`, which stays `free` until the webhook lands. It passes `customer_email` when no customer is stored.
  - `applyApiBillingEvent` treats a checkout for a subscription other than the current one as a `newPurchase` and overwrites `subscriptionId`.
  - The pinned Stripe API version is `2026-03-25.dahlia`.
- **C6:** `parseLiveSearch` lowercases `jobType` and `contractType` verbatim, and `liveCacheKey` appends them to the document id.
  - The UI offers `full-time`/`part-time`/`all` and `permanent`/`contract`/`all`.
  - `reed.ts` also understands `temp`.
- **C7:** `AmIButton` renders `<div role="button">`, so `type="submit"` does nothing.
  - `reset-password.vue`'s Save button has no click handler.
  - Five users wrap `AmIButton` in a `NuxtLink`.
  - `Login.vue` and `BaseSearchForm.vue` pass `type="submit"` with `@click.prevent`.
- **C8:** reproduced in a throwaway vitest probe.
  - A "Senior Software Engineer" search keeps junior, plain and principal listings.
  - A "Junior Software Engineer" search keeps senior and principal listings.
  - `calculateLivePercentile(50000, [{ value: 50000, count: 5 }])` returns `1`.
  - `computeBenchmark` passes `live.count` (every relevant listing) where the percentile uses `sampleSize` (priced, trimmed listings).
  - `uk.ts` tests `microNationalData !== null && title !== 'All'` for regional confidence; `usa.ts` correctly tests `microRegionalData !== null`.

## Goals / Non-Goals

**Goals:**

- Fix the seven issues, each with a test that fails on today's code.
- Make the consent rule mechanical, so later tracking code can't skip it.

**Non-Goals:**

- Everything in proposal.md's Non-goals.
- Server-side consent (the server can't know the browser's choice). `search_history` is anonymous and disclosed instead of consent-gated.

## Decisions

### C2: one consent source, GA started manually

- **The consent cookie is the only switch.** `useAnalytics().analyticsConsent` (the `analytics_consent` cookie) stays the single source of truth.
- **GA starts manually.** `gtag` gets `initMode: 'manual'`. `useGtag().initialize()` is called in two places only:
  - by the analytics plugin on load when consent is already `granted`;
  - by `CookieBanner.accept()`.
- **Both tracking paths check consent.**
  - The plugin's `ga-disable` toggling and `page_nav` both check consent, and `page_nav` sends `to.path`.
  - The session logger in `app.vue` runs only when consent is `granted`, including right after Accept: a `watch` on consent, inside the existing 2s delay and bot checks.
- **Rejected: Google Consent Mode v2 defaults (`ad_storage: denied`).** It still loads gtag.js and sends cookieless pings, which the policy's "your visit will not be tracked" rules out.
- **Salary out of GA.** `current_salary` is removed from the `search` event. Other events carry no salary or query string; the tasks confirm this per event.

### C2: one privacy policy, both sites

- **One `/privacy-policy` page, both hosts.** `privacy-policy` joins `BMR_ALLOWLIST`, and the developer layout's footer links to it.
- **A developer section is added.** It covers the account (email via Firebase Auth), billing (Stripe), emails (Resend) and rate limiting (Upstash).
- **Rejected: a separate developer policy page.** Two policies would need to agree about shared processors (Firebase, Vercel, Algolia), which a single page avoids.
- **The policy names every processor.** Firebase/Google Cloud, Vercel, Google Analytics (only with consent), Algolia, Reed, Jooble, Stripe, Resend and Upstash.
- **The user approves the wording before merge.** That's a human gate in tasks.md.

### C3: deny-all Storage

- `allow read, write: if false` on `/{allPaths=**}`.
- Registered in `firebase.json`, with `deploy:rules` deploying `firestore:rules,storage`.
- A pre-flight confirms the default bucket exists. Deploying Storage rules to a project without a bucket fails, and would break the CI `deploy-rules` job on `main`.
- **Rules test:** the Storage emulator is added to `firebase.json`, with a test beside `tests/firestore.spec.ts` under `vitest.rules.config.ts`, so `pnpm test:rules` covers it.

### C4: no key

- The field, the i18n strings, the public config entry, `.env.example` and the composable parameter are deleted.
- Admin access is Firebase sign-in plus `verifyAdmin` on every admin handler (enforced by `handlers-verify-admin.spec.ts`) plus `admin-guard.ts`.

### C5: prevent, then contain

- **Prevent.** In `checkout.post.ts`, after the existing account checks:
  1. Ensure a customer. If `stripeCustomerId` is null, call `stripe.customers.create({ email, metadata: { uid, product } }, { idempotencyKey: 'bmr-customer-<uid>' })`. Store the id with a transaction that keeps any id another request stored first, and use whichever id won.
  2. Refuse with 409 when `stripe.subscriptions.list({ customer, status: 'all' })` has any subscription in `active`, `trialing`, `past_due`, `incomplete` or `unpaid`.
  3. Expire the customer's `open` Checkout sessions before creating the new one, so at most one can complete.
- **Contain.** In `applyApiBillingEvent`, a `newPurchase` whose account already holds a different subscription that is not ended doesn't overwrite it.
  - The event is recorded as `ignored` with reason `duplicate-subscription`.
  - The decision is made inside the transaction, against the account as the transaction reads it. If that subscription isn't the one checked in Stripe (the other tab's checkout landed in between), it's checked and the transaction re-run, at most twice before the event fails for Stripe to redeliver. The outcome carries the kept subscription to the webhook. _(Added after `agy-pr-review`, 2026-12-04: a pre-transaction read let two racing checkouts both apply.)_
  - In that race the deferred £1 minimum can already be on the duplicate as a pending invoice item, so containment deletes the duplicate's pending items too.
  - After the transaction, the webhook cancels the duplicate (`subscriptions.cancel`, idempotent) and refunds the payment of its first invoice in full (idempotency key `bmr-duplicate-refund-<subscriptionId>`).
  - It then emails `support@amiunderpaid.com`, with the uid, both subscription ids and the refund id. Only ids go in the email, no keys or full error text (CODE_STANDARDS §9.6).
- **How the refund finds the payment.** On `2026-03-25.dahlia` the invoice's payment is reached through `invoice.payments` (the old `invoice.payment_intent` field is gone). A pre-flight task confirms the exact path in Stripe test mode before any refund code is written.
- **When the refund fails.** If the refund or cancel call fails, the alert still sends with what failed. The webhook returns 2xx so Stripe doesn't redeliver into a duplicate refund; the idempotency keys also make a retry safe.
- **Rejected: cancel-only.** The user chose an automatic full refund (2026-12-03).

### C6: allowlist at the parser

- `parseLiveSearch` maps `jobType` into `{full-time, part-time, all}` and `contractType` into `{permanent, contract, temp, all}`. Anything else falls back to `full-time` / `permanent`.
- Cache keys for valid input are unchanged, so no cache-version bump is needed.

### C7: native button with an optional link mode

- `AmIButton` gains `type` (`'button' | 'submit' | 'reset'`, default `'button'`) and `to`.
- With `to` it renders `NuxtLink`; otherwise it renders `<button :type :disabled>`. The inner `<section>` becomes a `<span>`, since a button can only hold phrasing content.
- The five `NuxtLink`-wrapped usages switch to `to`.
- The `type="submit"` + `@click.prevent` pairs in `Login.vue` and `BaseSearchForm.vue` are checked so the handler still runs exactly once.
- `reset-password.vue` shows the form only when the code verified.

### C8: engine

- **(a)** `uk.ts` passes `microRegionalData !== null`, matching `usa.ts`.
- **(b)** `computeBenchmark` gives `buildEngineContext` the priced count: `sampleSize` when present, else the bucket sum. That count drives both the weight tier and the confidence. `count` stays as the listing total wherever it's displayed.
- **(c) Seniority ladder.** Every title is placed on a level ladder:
  - The levels are `junior` → base → `senior` → `lead` → `head` → `executive`. Base means no level word, or `intermediate`/`mid`.
  - **Junior** words: today's `junior_entry` list.
  - **Senior:** `senior` stops being a scope modifier.
  - **Lead:** today's `manager_lead` words plus `principal`, which moves down from `head_director` because the user puts Principal with Lead.
  - **Head:** `head_director` minus `principal`.
  - **Executive:** unchanged.
  - **Acceptance:** a junior, senior or lead search accepts its own level and one step towards base. Head and executive searches accept their own level only. A base search keeps today's behaviour and accepts any level.
  - **The provider-query tiers don't change.** `SENIORITY_TIERS`, `SCOPE_MODIFIERS` and `extractSearchAnchorPhrase` are untouched, so Reed and Jooble queries are unchanged. The ladder is a separate `LEVEL_RANK` built from those tiers, and level words are never required tokens. An explicit `intermediate`/`mid` search accepts base listings only (decided during apply).
- **Role nouns are separate.** `mid_core` role nouns (engineer, nurse, …) stop taking part in the level comparison and stay required tokens, as today.
  - Chosen by the user, 2026-12-03.
- **(d)** In `calculateLivePercentile`, a salary equal to a single bucket's value returns 50. Below it, Scenario A's clamp still gives the minimum; above it, Scenario B is unchanged.

## Risks / Trade-offs

- **GA numbers fall to consenting visitors only.** That's expected and is what the policy promises; it's noted in the PR.
- **Engine outputs shift.** Live samples on level-marked searches shrink (more fall back regionally or nationally), and UK confidence drops on national-only results. Cached result pages pick this up on revalidation.
  - Mitigation: the PR lists before/after for fixed fixtures (the probe cases), and FEATURE_STEPS gets a spot check of a few live roles after deploy.
- **A refund is irreversible.** Mitigations:
  - the Stripe test-mode pre-flight;
  - idempotency keys;
  - a refund only when the account already holds a different, not-ended subscription;
  - the e2e suite never touches Stripe.
- **Deploying Storage rules from CI to a project with no bucket fails the `main` deploy.** Mitigation: the pre-flight task.
- **Removing the admin key also removes a weak second factor.** The admin claim is the real gate; TOTP 2FA follows as its own proposal.

## Migration Plan

- Merge with the integration branch to `main`. CI deploys Firestore and Storage rules.
- The user deletes `NUXT_ADMIN_ACCESS_KEY` from Vercel (all environments) and from local `.env`.
- Post-merge checks go in FEATURE_STEPS:
  - In a fresh incognito window on each domain, there are no `googletagmanager.com`/`google-analytics.com` requests and no `/api/analytics/session` call before the banner is answered or after Decline.
  - `/privacy-policy` on benchmarkmyrole returns 200.
- Rollback: revert the merge commit. To roll back the Storage rules, redeploy the previous `storage.rules`. Nothing else needs a data change.
