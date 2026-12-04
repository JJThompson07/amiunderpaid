## 1. Pre-flight (confirm the real state before risky steps)

- [x] 1.1 C3: confirm the production Firebase project has a default Storage bucket, and list any objects under `recruiter_logos/`. This is a read-only production check, so the user runs it or approves it. Record the bucket name and object count in this file. If there's no bucket, change task 4.3 to leave `storage` out of `deploy:rules` and record why.
  - **Result (2026-12-04, read-only, approved by the user):** project `amiunderpaid-5a509` has the default bucket `amiunderpaid-5a509.firebasestorage.app` (US-EAST1). Its only top-level folder is `recruiter_logos/`, with 3 objects, left in place (non-goal: no deletion). Storage rules can deploy, so 4.3 goes ahead.
- [x] 1.2 C5: in Stripe **test mode**, on the pinned `2026-03-25.dahlia` API, find how a subscription's first invoice reaches its payment for a refund (`invoice.payments` → payment intent or charge). Retrieve a real test invoice and record the exact field path in this file before writing any refund code.
  - **Result (2026-12-03):** on `2026-03-25.dahlia` invoices have no `payment_intent` field. The path is `invoices.list({ subscription, expand: ['data.payments'] })`, then the invoice with `billing_reason === 'subscription_create'`, then each `payments.data[]` entry with `status === 'paid'` and `payment.type === 'payment_intent'`, then `refunds.create({ payment_intent: payment.payment_intent })`. Two of five test subscriptions had a £0 first invoice (`amount_paid: 0`, empty `payments`), so a duplicate can have nothing to refund. Cancel it and say so in the alert.
- [x] 1.3 C5: in Stripe test mode, confirm `checkout.sessions.list({ customer, status: 'open' })` and `checkout.sessions.expire` behave as design.md assumes for a subscription-mode session. Record the result.
  - **Result (2026-12-03):** with a throwaway test customer, two subscription-mode sessions were both returned by `checkout.sessions.list({ customer, status: 'open' })`. `expire` set each to `expired`, and the list was then empty. The customer was deleted afterwards (0 probe customers left).
- [x] 1.4 C2: confirm `nuxt-gtag` 4.1.0's `initMode: 'manual'` plus `useGtag().initialize()` loads nothing until called. In a production build (`pnpm build && pnpm preview`, analytics hosts blocked with `page.route`), check that no `googletagmanager.com` request is attempted before `initialize()`. Record the result.
  - **Result (2026-12-03):** `nuxt-gtag` 4.1.0's client plugin runs `initGtag` (`dataLayer` plus queued `js`/`config` commands, no network) and returns before injecting the script when `initMode === 'manual'`. `useGtag().initialize()` injects it. Anything queued before that is sent when GA starts, so pre-consent `gtag('event')` calls must not be made at all (8.1). `e2e/consent.spec.ts` (8.5) proves no request is made against the production build.

## 2. C8 — engine fixes (tests first: each fails on today's code)

- [x] 2.1 (a) In `shared/utils/uk.ts`, pass `microRegionalData !== null` to `calculateConfidenceScore`. Add a case to the uk tests (under `shared/utils/tests/`) where a national-only result gets no regional credit, and check that it fails before the fix and passes after.
- [x] 2.2 (b) In `server/utils/engine/computeBenchmark.ts`, give `buildEngineContext` the priced count (`live.sampleSize`, else the bucket sum).
  - Confirm with grep that `server/utils/api/handlers/benchmark.ts` and `server/api/engine/benchmark.get.ts` (the only `computeBenchmark` callers) still display the listing total where they show `count`.
  - Add a `server/utils/engine/tests/computeBenchmark.spec.ts` case: 160 listings with 4 priced use the low-confidence weights.
- [x] 2.3 (c) Rework the seniority guardrail in `server/utils/searchRelevance.ts` to the level ladder in design.md:
  - `senior` leaves `SCOPE_MODIFIERS`;
  - `principal` moves to the lead level;
  - `intermediate`/`mid` mark base;
  - `mid_core` nouns stop counting as a level but stay required;
  - acceptance is same level plus one towards base, while head and executive take their own level only.
  - Add the spec's junior, senior, lead and base scenarios to `server/utils/tests/searchRelevance.spec.ts`, and keep its existing head-of-finance cases passing.
  - Update any `jobTiering` and `extractSearchAnchorPhrase` tests the move of `senior`/`principal` changes, with a one-line reason each in the commit.
  - **Done differently (2026-12-03):** `SENIORITY_TIERS`/`SCOPE_MODIFIERS` are unchanged so provider queries stay the same; the ladder is a separate `LEVEL_RANK` (see design.md). No `jobTiering` or anchor tests needed changing, and all 1,424 server tests pass.
- [x] 2.4 (d) In `shared/utils/math.ts` `calculateLivePercentile`, a salary equal to a single bucket's value returns 50. Add tests to the math tests under `shared/utils/tests/` for at (50), below (minimum) and above (unchanged).
- [x] 2.5 Remove the C8(a) entry from `BACKLOG.md` (the `calculateConfidenceScore` line, ~36). Record before/after scores for the fixed fixtures above in this change's PR notes.

## 3. C6 — live search allowlist

- [x] 3.1 In `server/utils/liveSearch.ts` `parseLiveSearch`, map `jobType` into `{full-time, part-time, all}` and `contractType` into `{permanent, contract, temp, all}`, falling back to `full-time` / `permanent`.
  - Test in `server/utils/tests/liveSearch.spec.ts`: `a/b/c`, `xyz` and mixed case fall back, allowed values keep today's cache key, and no key contains `/`.
  - Grep every `parseLiveSearch` caller (`server/api/market-data/jobs.ts`, `server/api/market-data/salary.ts`, and any other) and confirm none bypasses it.
- [x] 3.2 Remove the C6 entry from `BACKLOG.md` (~31).

## 4. C3 — Storage deny-all

- [x] 4.1 Replace `storage.rules` with deny-all on `/{allPaths=**}`.
- [x] 4.2 Add `"storage": { "rules": "storage.rules" }` and a `storage` emulator port to `firebase.json`. Add `tests/storage.spec.ts` with `@firebase/rules-unit-testing` (already a dependency; confirm in `package.json`):
  - a signed-in owner write to `recruiter_logos/<uid>/x.png` is denied;
  - an anonymous read is denied.
  - Run it through `pnpm test:rules`, extending that script and `vitest.rules.config.ts` to include it.
- [x] 4.3 Change `package.json` `deploy:rules` to `--only firestore:rules,storage`, using the outcome of 1.1. Confirm `.github/workflows/ci.yml`'s `deploy-rules` job needs no other change.
  - The `deploy-rules` job has no path filter and runs `pnpm run deploy:rules`, so only its step name changed ("Deploy Firestore and Storage Rules"). It authenticates with the same `FIREBASE_TOKEN`.
- [x] 4.4 Replace the recruiter-logo note in any docs that mention it (`grep -rn recruiter_logos --exclude-dir=node_modules` outside `openspec/changes/archive`).

## 5. C4 — remove the admin access key

- [x] 5.1 Remove the access key:
  - remove `adminAccessKey` from `runtimeConfig.public` in `nuxt.config.ts`;
  - remove `NUXT_ADMIN_ACCESS_KEY` from `.env.example`;
  - remove the `accessKey` parameter and check from `app/composables/useAdminAuth.ts`, updating `app/composables/tests/useAdminAuth.spec.ts`;
  - remove the access-key field from `app/pages/admin/login.vue`.
- [x] 5.2 Remove now-unused i18n keys (e.g. `auth.errors.invalid_access_key`, and any access-key label) from both locales, then confirm with grep that nothing references them.
- [x] 5.3 Add a unit test asserting `nuxt.config.ts`'s `runtimeConfig.public` has no `adminAccessKey`, and no key that looks like a secret (`/key|secret|token|password/i` other than the existing public Firebase/Algolia search keys, listed explicitly).
- [x] 5.4 Log "Admin TOTP 2FA" in `BACKLOG.md` as the agreed follow-up proposal:
  - needs Identity Platform verified on the Firebase project;
  - needs an enrolment screen;
  - `verifyAdmin` would require `firebase.sign_in_second_factor`.

## 6. C7 — native AmIButton

- [x] 6.1 Rewrite `app/components/AmI/Button.vue`:
  - `type` prop, default `'button'`;
  - a `to` prop that renders `NuxtLink`;
  - otherwise a `<button :type :disabled>`;
  - a `<span>` in place of the inner `<section>`;
  - drop `role="button"`.
  - Add `app/components/AmI/tests/Button.spec.ts` (`@vue/test-utils`, globals stubbed per CODE_STANDARDS §8) covering:
    - the native button and its type;
    - a disabled button emits no click;
    - link mode renders one anchor and no button.
- [x] 6.2 Switch the five `NuxtLink`-wrapped usages to `to` and remove the wrapper:
  - `app/components/AmI/Card/NoData.vue`
  - `app/components/Section/Shared/IndustryTrendsCta.vue`
  - `app/components/Section/NoData.vue`
  - `app/pages/how-it-works.vue`
  - `app/pages/mca-score.vue`
  - Update `app/components/AmI/Card/tests/NoData.spec.ts` if its stubs change.
- [x] 6.3 Check every remaining `AmIButton` user still behaves the same, especially `type="submit"` + `@click.prevent` (the handler must run once, and Enter in the form must still submit once):
  - `app/components/AmI/Form/Login.vue`
  - `app/components/AmI/Card/Role.vue`
  - `app/components/AmI/Carousel.vue`
  - `app/components/Section/Government/Comparison.vue`
  - `app/components/Section/Negotiation.vue`
  - `app/components/Section/Market/Comparison.vue`
  - `app/components/BaseSearchForm.vue`
  - `app/components/Modal/ForgotPassword.vue`
  - `app/layouts/default.vue`
  - `app/pages/auth/reset-password.vue`
  - `app/pages/admin/job-groups.vue`
  - `app/pages/admin/admin-actions.vue`
  - `app/pages/admin/search-logs.vue`
  - `app/pages/admin/seed.vue`
  - `app/pages/admin/coding-index.vue`
  - Confirm with `grep -rln "<AmIButton" app` that the list is complete.
- [x] 6.4 In `app/pages/auth/reset-password.vue`, show the form only after the code verifies. Add an e2e (`e2e/reset-password.spec.ts`, with Firebase's `accounts:resetPassword` endpoints mocked by `page.route`) covering:
  - a missing code shows only the error;
  - a valid mocked code plus a Save click calls the reset once and shows success.
- [x] 6.5 Run the existing e2e that click `AmIButton`s (`e2e/search.spec.ts`, `e2e/job-search.spec.ts`, `e2e/developer-portal.spec.ts`) and fix any selector that relied on `div[role=button]`.

## 7. C5 — one subscription per account

- [x] 7.1 In `server/api/developer/checkout.post.ts`:
  - ensure the Stripe customer (`customers.create` with idempotency key `bmr-customer-<uid>`, stored in a Firestore transaction that keeps an id already stored);
  - refuse with 409 when the customer has a live subscription;
  - expire the customer's open Checkout sessions;
  - pass `customer` (never `customer_email`).
  - Opaque errors (CODE_STANDARDS §9.3); a Stripe failure returns 503.
  - Tests in `server/api/developer/tests/checkout.spec.ts`: first checkout creates and stores the customer; concurrent creation keeps one id; live subscription → 409; open sessions expired; Stripe error → 503.
- [x] 7.2 In `server/utils/api/billing.ts` `applyApiBillingEvent`, a `newPurchase` while the account holds a different, not-ended subscription records `ignored` with `reason: 'duplicate-subscription'` and leaves the account unchanged.
  - The webhook (`server/api/stripe/webhook.post.ts`) then:
    - cancels the duplicate;
    - refunds its first payment, using the path recorded in 1.2, with idempotency key `bmr-duplicate-refund-<subscriptionId>`;
    - emails `support@amiunderpaid.com` (ids only; error text through `redactCredentials`).
  - Tests:
    - the account is unchanged;
    - cancel and refund are called once with their idempotency keys;
    - a redelivery does nothing;
    - a refund failure still alerts and returns 2xx;
    - the alert body has no key or raw error.
- [x] 7.3 Remove the two-Checkout-tabs entry from `BACKLOG.md` (~29).

## 8. C2 — consent-gated analytics

- [x] 8.1 Set `gtag: { id: 'G-EZQYZSSRW1', initMode: 'manual' }` in `nuxt.config.ts`. In `app/plugins/analytics.client.ts`:
  - call `initialize()` on load only when consent is `granted`;
  - toggle `ga-disable` and send `page_nav` only with consent;
  - send `to.path`, not `to.fullPath`.
  - Logic moved into `app/composables/useAnalyticsConsent.ts` (tested in `app/composables/tests/useAnalyticsConsent.spec.ts`, inside the coverage gate) rather than a plugin spec. GA still initialises on localhost after Accept, disabled by `ga-disable`, so the consent e2e is meaningful there.
  - Originally planned: `app/plugins/tests/analytics.client.spec.ts` covering no init or events without consent, init with consent, and path without query.
- [x] 8.2 In `app/components/Section/Shared/CookieBanner.vue`, `accept()` calls `initialize()`. Unit-test accept and decline in an adjacent test.
- [x] 8.3 In `app/app.vue`, run the session logger only when consent is `granted`, including right after Accept, once per day as today. Move the logger into a composable (`app/composables/useSessionLogging.ts`) so it can be unit-tested, with tests for:
  - no storage write and no POST without consent;
  - one POST after Accept;
  - no second POST the same day.
- [x] 8.4 In `app/composables/useAnalytics.ts`, drop `current_salary` from `trackSearch`, updating `app/composables/tests/useAnalytics.spec.ts`.
  - **Checked (2026-12-03):** `ambiguous_search` (title, group), `result_action` (action), `fetch_distribution` (title, country, location, flag), `view_role` (title, company, location, the provider's listing URL) and the affiliate events (rebuilt field by field) carry no salary and no page query. `page_nav` sends `to.path`. `useAnalyticsConsent.ts` holds the only other `gtag('event'` call.
  - Check every `trackEvent` payload in `useAnalytics.ts` (and any other `gtag('event'` call: `grep -rn "gtag('event'" app`) for salary or query-string fields. Record each as checked in this file.
  - `trackSearch`'s callers keep compiling; the salary parameter is removed if it becomes unused.
- [x] 8.5 Add `e2e/consent.spec.ts` against the production build, recording any request to `googletagmanager.com`/`google-analytics.com` and `/api/analytics/session` with `page.route` (fulfil empty, never pass through). It covers:
  - on amiunderpaid, none before answering the banner (navigate twice);
  - on amiunderpaid, none after **Decline**;
  - the same on the developer host.
  - Never click Accept (CODE_STANDARDS §10).
- [x] 8.6 Add `privacy-policy` to `BMR_ALLOWLIST` in `shared/utils/hostRouting.ts` and a footer link in `app/layouts/developer.vue` (i18n key under `developers.*`). Update `shared/utils/tests/hostRouting.spec.ts` (benchmarkmyrole `/privacy-policy` is not redirected) and the `vercel.json`/build-output route test if routes are generated from the allowlist.
- [x] 8.7 Rewrite the privacy copy to the `privacy-disclosures` spec in both `i18n/locales/en-GB/` and `en-US/`. Show the user the full wording diff and get approval before merge (human gate).
  - **Approved by the user, 2026-12-04.**
  - **Policy (`privacy-policy.json`):**
    - collection (anonymous search records, visit counts after consent, developer accounts);
    - sources and processors (the full list);
    - cookies and storage (consent cookie, GA cookies after Accept, the session marker after Accept);
    - a developer-site section;
    - the updated date.
  - **Short copy:** `landing.json` `privacy-note`, `faq.json` `gdpr` and `searchDataUsage` answers, and `common.json` `cookie.message` if needed.
  - **Privacy note link:** `app/components/Section/Shared/PrivacyNote.vue` links to `/privacy-policy`.
- [x] 8.8 Remove the GA-before-consent entry from `BACKLOG.md` (~30).

## 9. Standards

- [x] 9.1 Add a CODE_STANDARDS.md rule (a new §9.8 "Analytics and browser storage wait for consent"):
  - no analytics script, event or non-essential browser-storage write before `analytics_consent === 'granted'`;
  - events carry no salary or query string;
  - point to `e2e/consent.spec.ts`.
  - Mirror it in `openspec/config.yaml`'s `context:` block.
- [x] 9.2 Update `FEATURE_STEPS.md` (local) post-merge items:
  - the user deletes `NUXT_ADMIN_ACCESS_KEY` from Vercel (all environments) and local `.env`;
  - incognito checks on all three domains for no GA or session requests before answering or after Decline;
  - benchmarkmyrole `/privacy-policy` returns 200;
  - the CI `deploy-rules` job deploys Storage rules;
  - spot-check three live roles (one junior, one senior, one national-only UK) on the results page and `/v1/benchmark`.

## 10. Gate

- [x] 10.1 Run `pnpm test:verify > <scratchpad>/verify.log 2>&1; echo "verify-exit=$?" >> <scratchpad>/verify.log`. It must exit 0 (lint, unit tests with 80% per-file coverage, e2e, Firestore and Storage rules).
  - **Result (2026-12-04):** `verify-exit=0`: lint clean, 180 files / 2567 tests at ≥80% per file, e2e 78/78, rules tests passed. Re-run after the review fixes and the archive.
