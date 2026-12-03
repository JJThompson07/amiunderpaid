## 1. Pre-flight

- [x] 1.1 Against the emulator (`pnpm dev`, project `demo-amiunderpaid`), not production, confirm the shapes design.md's Context relies on: an `api_accounts` doc created through `/api/developer/account` has `createdAt` as an ISO string; an active `api_keys` doc has `revokedAt: null`, so `where('revokedAt', '==', null)` matches it; and the Upstash client in `server/utils/api/redis.ts` exposes `mget`. Record anything that differs in this task before writing code. _Done 2026-12-03 from the code that writes these docs (`createAccount`: ISO `createdAt`; `createKey`: `revokedAt: null`; `@upstash/redis` `Redis.mget` exists). Local dev has no Redis, so the real-data check is in 4.3._

## 2. Bonus calls in the account model and billing path

- [x] 2.1 `server/utils/api/plans.ts`: add `bonusCalls: Record<string, number>` to `ApiAccount`, parsed in `toAccount` with the same finite-number filter as `monthlyAllowance`, and export `bonusFor(bonusCalls, month)` (taking the map, so `reportUsage.ts` can use it on raw doc data) (missing or negative → 0). Unit tests in `server/utils/api/tests/` cover a missing map, a non-numeric entry, a negative entry and a normal entry.
- [x] 2.2 `server/utils/api/metering.ts`: `checkQuota` takes `{ bonus }` (default 0). Free is capped at `monthlyIncluded + bonus`, with `remaining` including it. Hobby and Team hit the ceiling at `monthlyIncluded × SAFETY_CEILING_MULTIPLE + bonus`. Unit tests cover the spec scenario "Free plan with bonus calls" (1,000 bonus, allowed at 1,200 and 1,499, refused at 1,500), the raised ceiling, and the default 0.
- [x] 2.3 `server/utils/api/auth.ts`: `runAsAccount` passes `bonusFor(account, usageMonth(now))` to `checkQuota`. Extend the existing auth tests: a Free account with a bonus gets past 500, and `X-Quota-Remaining` includes the bonus.
- [x] 2.4 `server/utils/api/reportUsage.ts`: `claim` reads `bonusCalls[month]` from its transaction snapshot and uses `allowance + bonus`. Unit tests cover the two spec scenarios ("Bonus calls before overage is reported": nothing sent at 5,800 with 1,000 bonus, 1 unit at 6,001; "Bonus calls after overage is reported": no credit back, nothing until 6,800) and a month whose bonus is on a different month than the one being reported.
- [x] 2.5 `server/api/developer/usage.get.ts` returns `included` with the bonus added and a new `bonus` field. `app/composables/useDeveloperAccount.ts` types it, and `app/pages/dashboard.vue` shows a line saying how many of the included calls are a bonus when `bonus > 0`, using a new key `developers.dashboard.usage.bonus` in both `i18n/locales/en-GB` and `en-US` (no hardcoded string, §6). Extend `server/api/developer/tests/developer.spec.ts` with the spec scenario "Bonus calls shown" (Free + 500 bonus → `included` 1,000, `bonus` 500).

## 3. Admin endpoints

- [x] 3.1 `server/utils/firebase.ts`: `verifyAdmin` returns `{ uid }` from the decoded token or session cookie. Extend its tests to assert the uid for both paths, and check with `pnpm typecheck` that existing callers still compile.
- [x] 3.2 New `server/utils/api/adminAccounts.ts`: `buildAdminAccountsReport({ db, redis, auth, now, month })` following design D4 (one query each for `api_accounts` and active `api_keys`; `auth.getUsers` in chunks of 100; one Redis `mget` plus one `db.getAll` for fallback usage; per-account allowance, bonus, overage and reportedOverage; totals per plan level; newest sign-up first). Unit tests in `server/utils/api/tests/adminAccounts.spec.ts` cover:
  - the spec scenario "Paid account over its allowance" (6,200 used, 5,000 + 500 bonus → overage 700);
  - the previous month;
  - Enterprise (allowance and overage null);
  - Free (overage null);
  - an unknown plan reported as `free`;
  - a uid with no Auth user (`email: null`);
  - more than 100 accounts (two `getUsers` chunks);
  - Redis throwing or not configured (fallback counts only, `complete: false`);
  - fallback plus Redis summed;
  - revoked keys excluded, with the latest `lastUsedAt` picked;
  - the per-plan totals.
- [x] 3.3 New `server/api/admin/api-accounts.get.ts`: `?month=current|previous` (anything else → 400), resolved from the server clock with `usageMonth`, sets `Cache-Control: no-store`, and turns unexpected failures into an opaque 503 (`Temporarily unavailable.`, §9.3), with the logged error passed through `redactCredentials` (§9.6). Tests in `server/api/admin/tests/api-accounts.spec.ts` cover both months, the spec scenario "Older month requested" (400), and the 503 path.
- [x] 3.4 New `server/api/admin/api-accounts/[uid]/bonus.post.ts` following design D2: body `{ change }` as a non-zero integer with `|change| ≤ 100,000` (else 400); the current month from the server clock; one transaction that 404s a missing account, 400s Enterprise or a balance below zero, writes `bonusCalls.<month>` and creates `api_accounts/{uid}/bonus_adjustments/{auto}` with `{ month, change, balance, adminUid, at }`; then `forgetAccount(uid)`. Error messages are opaque and plain (§9.3). Endpoint tests in `server/api/admin/tests/api-accounts.spec.ts` (shared with 3.3) and transaction tests in `server/utils/api/tests/adminAccounts.spec.ts` cover every spec scenario under "Admins adjust bonus calls" that the endpoint owns:
  - add 500;
  - +1,000 then −300 → 700 with two adjustment docs;
  - remove 500 from 200 → 400, unchanged;
  - 0, 2.5 and 100,001 → 400;
  - Enterprise → 400;
  - a missing account → 404;
  - the month always being the server's current one, even if the body names another;
  - the admin uid recorded;
  - the plan, status and `monthlyAllowance` untouched.
- [x] 3.5 `tests/firestore.spec.ts`: extend the "denies a developer their own API account" test so a signed-in user (including the account's owner) can't read or write `api_accounts/{uid}/bonus_adjustments/*` or update `bonusCalls` on their own account. Run `pnpm test:rules`.

## 4. Admin page

- [x] 4.1 New `app/pages/admin/api-accounts.vue` following design D6:
  - `definePageMeta({ middleware: 'admin' })`, data through `useAdminFetch`;
  - a current/previous month toggle and a totals strip by plan;
  - an `AmITable` with sign-up date, email, plan, status, requests, allowance (with bonus), overage, reported overage, active keys and last used;
  - a bonus cell with a `+`/`−` select, a number input (`min=1`, `max=100000`, `step=1`) and Apply, shown only for the current month and non-Enterprise rows (spec scenario "Previous month is read-only");
  - the row refreshes on success, and the server's message shows inline on error;
  - a notice when `complete` is false.

  Every string goes under `admin.api-accounts` in `i18n/locales/en-GB/admin.json` and `en-US/admin.json`, matching the existing admin pages.

- [x] 4.2 `app/components/AmI/NavBar.vue`: add `/admin/api-accounts` to the Admin children, with `navbar.api-accounts` in both locales' `navbar.json`.
- [x] 4.3 Check the page by hand on the emulator (`pnpm dev`): seed two accounts (Free and `hobby_5k`) with keys and usage through `/api/developer/*` and a few API calls. Confirm the figures match `/api/developer/usage` for each. Add 500 then remove 200 on the Free account, check `/dashboard` shows the 300 bonus, and check that removing 1,000 shows the error. Switch to the previous month and confirm there are no controls. Nothing in production is touched (§10). _Done 2026-12-03 over HTTP against the emulator, with every figure as specified: report for the Free `developer@local.test` matched `/api/developer/usage`; a seeded `hobby_5k` at 6,200 used / 5,000 paid / +500 bonus showed allowance 5,500, overage 700, reported 600; +500 then −200 → 300, with 2 audit docs naming `local-admin`; −1,000 → 400 below zero; 2.5 → 400; unknown uid → 404; non-admin → 403; `?month=2026-10` → 400; previous month showed 0 bonus; `/dashboard` data `included` 800, `bonus` 300. Seeded data removed afterwards. Not done: a visual check of the page. The admin login needs the Nuxt admin password, which I don't have, so the user checks the page by eye._

## 5. Standards and specs

- [x] 5.1 Multi-tenant check (AGENTS.md §7): the API and its accounts are not country-scoped (the paid API is UK-only and accounts carry no country), so the page has no country filter. Note this in the PR body rather than adding a selector.
- [x] 5.2 `openspec validate admin-api-accounts --strict` passes.

## 6. Verification

- [x] 6.1 `pnpm test:verify` passes (lint, unit tests with ≥80% per file on the new and changed `server/**` files, e2e, Firestore rules). Capture the real exit code.
