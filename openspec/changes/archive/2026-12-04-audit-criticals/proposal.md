## Why

The 2026-12-03 codebase audit (`~/projects/amiunderpaid-audit-2026-12-03.md`, 64/100) raised eight critical issues against `feature/benchmarkmyrole-api`. C1 (the encoded-path admin-guard bypass) was fixed in PR #192. The other seven are fixed here, before the integration branch merges to `main`. Each was checked against the code on 2026-12-03, and the engine bugs were reproduced in a throwaway unit test. Several of them are live on `main` today: tracking before consent, the public admin key, the open Storage rule, and the engine bugs.

## What Changes

- **C2 — Analytics only after consent, and an honest privacy policy.**
  - Google Analytics no longer loads, sets cookies or sends events until the visitor accepts.
  - Declining (or not answering) means no GA requests, no `localStorage` session marker and no `/api/analytics/session` call.
  - GA events never carry the query string (`?compare=<salary>`) or the visitor's salary.
  - The privacy policy, the landing-page privacy note and the FAQ disclose what is actually kept:
    - anonymous search records (`search_history`: title, location, salary, filters, no identifier);
    - daily session counts by city and country;
    - developer accounts;
    - every subprocessor.
  - benchmarkmyrole.com serves the privacy policy and links it from its footer.
- **C3 — Storage locked.** `storage.rules` denies all reads and writes; nothing in the app uses Firebase Storage since the recruiter product was retired. The rules are registered in `firebase.json` and deployed with the Firestore rules.
- **C4 — Admin access key removed. BREAKING (admin only).**
  - The key field leaves the admin login, and `runtimeConfig.public.adminAccessKey` and `NUXT_ADMIN_ACCESS_KEY` go.
  - Admin access rests on Firebase sign-in plus the server-checked admin claim (every admin handler since #192).
  - Admin 2FA (TOTP) is logged as its own follow-up proposal.
- **C5 — One API subscription per account.**
  - Checkout creates and stores the account's Stripe customer before the session, idempotently.
  - It refuses when that customer already has a live subscription, and expires the customer's other open Checkout sessions.
  - If a duplicate still completes, the webhook keeps the first subscription, cancels the duplicate, refunds its first payment in full, and emails `support@amiunderpaid.com`.
- **C6 — Live search options allowlisted.**
  - `jobType` accepts only `full-time`, `part-time` and `all`.
  - `contractType` accepts only `permanent`, `contract`, `temp` and `all`.
  - Anything else becomes the default (`full-time` / `permanent`), so it can't shape a Firestore path or bust the cache.
- **C7 — `AmIButton` is a real `<button>`.** It renders a native button (or a link when given `to`), so `type="submit"`, the keyboard and screen readers work. The password-reset page's Save button works, and the form is hidden when the reset link is missing or invalid.
- **C8 — Engine fixes.** These change scores and confidence on consumer pages and `/v1/benchmark`.
  - (a) UK results get regional confidence only when regional data was used.
  - (b) Live weighting and confidence count only listings with a salary, not every listing.
  - (c) Seniority filtering follows a level ladder: junior → base → senior → lead → head → executive. A junior, senior or lead search accepts its own level and one step towards the base title. A head or executive search accepts its own level only, and a base search is unchanged.
  - (d) A salary exactly at a single-bucket histogram's value scores the 50th percentile, not the 1st.

## Scope

- The seven audit criticals above, their tests, the copy changes they need (`en-GB` and `en-US`), and the `BACKLOG.md` entries they close (lines 29, 30, 31 and 36 as of 2026-12-03).
- A `CODE_STANDARDS.md` rule for consent-gated analytics. That gap is what let C2 happen. `openspec/config.yaml` mirrors it.

## Non-goals

- **Admin TOTP 2FA:** a follow-up proposal, which needs Identity Platform verified on the Firebase project first.
- **The audit's improvements and nitpicks** (I1–I12, N*): handled after this change, except where a task here touches the same lines.
- **MCA calibration:** the `MACRO` weighting, part-time baselines, the ±2.5% verdict band and scoring live percentiles straight from `p10–p90`. These are the audit's "Product Correctness" concerns, not code bugs.
- **No deletion of existing `search_history` or `user_sessions` data.** They hold no identifiers, so this change discloses them and doesn't purge them.
- **Consent-mode or banner redesign:** the banner keeps Accept/Decline, and changing the choice later stays a matter of clearing cookies, as the policy already says.

## Capabilities

### New Capabilities

- `privacy-disclosures`: what the privacy policy, landing note and FAQ must state about stored data, cookies, storage and subprocessors, on both sites.
- `base-button`: the shared `AmIButton` behaves as a native button or link.

### Modified Capabilities

- `analytics-tracking`: session logging and GA wait for consent, and events drop salary and query strings.
- `storage-rules-and-pricing-defaults`: the recruiter-logo Storage rule is replaced by deny-all.
- `admin-guard`: the admin login has no client-side access key.
- `stripe-checkout-security`: one live API subscription per account, with duplicate handling.
- `market-data-caching`: live search options are allowlisted before they reach a cache key.
- `benchmark-engine`: priced-listing counts, UK regional confidence, and the single-bucket percentile.
- `search-relevance-and-specificity`: the seniority guardrail becomes the level ladder.
- `site-host-routing`: benchmarkmyrole serves the privacy policy.

## Impact

- **Code by audit item:**

| Item | Files                                                                                                                                                                                                               |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C2   | `nuxt.config.ts`, `app/plugins/analytics.client.ts`, `app/composables/useAnalytics.ts`, `app/components/Section/Shared/CookieBanner.vue`, `app/app.vue`, `app/layouts/developer.vue`, `shared/utils/hostRouting.ts` |
| C3   | `storage.rules`, `firebase.json`, `package.json` (`deploy:rules`)                                                                                                                                                   |
| C4   | `app/composables/useAdminAuth.ts`, `app/pages/admin/login.vue`                                                                                                                                                      |
| C5   | `server/api/developer/checkout.post.ts`, `server/utils/api/billing.ts`                                                                                                                                              |
| C6   | `server/utils/liveSearch.ts`                                                                                                                                                                                        |
| C7   | `app/components/AmI/Button.vue` and its 20 users, `app/pages/auth/reset-password.vue`                                                                                                                               |
| C8   | `shared/utils/uk.ts`, `server/utils/engine/computeBenchmark.ts`, `server/utils/searchRelevance.ts`, `shared/utils/math.ts`                                                                                          |

- **Copy:** `i18n/locales/{en-GB,en-US}/` `privacy-policy`, `landing`, `faq`, `common` (cookie) and `auth` files. The privacy wording needs the user's approval before merge.
- **Production, after merge:**
  - The CI `deploy-rules` job starts deploying Storage rules.
  - `NUXT_ADMIN_ACCESS_KEY` is deleted from Vercel by the user.
  - GA traffic drops to consenting visitors only.
  - `/v1/benchmark` scores and confidence shift for the C8 cases.
- **No new dependencies.**
