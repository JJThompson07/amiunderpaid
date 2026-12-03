## Context

See proposal.md for why. The facts the approach rests on (read 2026-12-03 on `feature/benchmarkmyrole-api` @ 3c16fcf):

- `api_accounts/{uid}` (`server/utils/api/plans.ts`) holds `plan`, `createdAt` (ISO string, written by `createAccount`), `activeKeyCount`, `stripeCustomerId`, `subscriptionId`, `status`, `monthlyAllowance{YYYY-MM}`, and the reporting fields `reportedOverage{month}` / `pendingOverage{month}` (`server/utils/api/reportUsage.ts`). `toAccount` parses it into `ApiAccount`, which `getAccount` caches for 60s per instance.
- `api_keys/{hmac}` holds `uid`, `name`, `last4`, `createdAt`, `revokedAt` (null while active) and `lastUsedAt` (ISO, written at most hourly by `markKeyUsed`).
- A month's usage is Redis `usage:{uid}:{YYYY-MM}` (60-day TTL) plus `api_usage_fallback/{uid}_{YYYY-MM}`. `readUsage` already combines the two and reports `complete: false` when Redis can't be read.
- `checkQuota(uid, plan)` reads only Redis and `PLANS[plan].monthlyIncluded`. It knows nothing of per-account allowances. `withApi`'s `runAsAccount` (`server/utils/api/auth.ts`) has the cached `ApiAccount` in hand when it calls it.
- `reportUsage.ts`'s `claim` computes `overage = used − allowance`, where `allowance` is `monthlyAllowance[month]` or the level's. It sends only when the cumulative overage exceeds `reportedOverage[month]`, so a raised allowance is never credited back.
- The webhook (`server/utils/api/billing.ts`) writes `monthlyAllowance[month]` on starts and level changes. Any value an admin put there would be overwritten or mixed into proration arithmetic.
- `/api/admin/**` is gated by `server/middleware/admin-guard.ts` → `verifyAdmin(event)` (`server/utils/firebase.ts`), which returns `void` today. Admin pages are vuefire- or `adminFetch`-driven (`app/composables/useAdminClient.ts`), use `definePageMeta({ middleware: 'admin' })` and `AmITable`, and take their strings from `i18n/locales/{en-GB,en-US}/admin.json` even though §6 exempts admin.
- `firestore.rules` denies `api_accounts/{id}` to clients. Subcollections fall to the global deny-by-default rule.

## Goals / Non-Goals

**Goals:**

- One admin request builds the whole report, with a bounded number of reads: one query per collection, batched Auth and Redis lookups, and nothing per account in sequence.
- Bonus calls flow through the same three places a paid-for allowance does (quota check, overage report, developer dashboard), with no other change to billing behaviour.

**Non-Goals:**

- No Stripe calls from either admin endpoint.
- No pagination or search in v1 (see proposal Non-goals).

## Decisions

### D1. Bonus calls live in their own field, `bonusCalls{YYYY-MM}`

They're stored as a map on `api_accounts/{uid}` keyed by month, like `monthlyAllowance`. `ApiAccount` gains `bonusCalls: Record<string, number>`, parsed in `toAccount` with the same finite-number filter. A helper `bonusFor(account, month)` returns `max(0, value)`, or 0 when missing.

- *Alternative: add the bonus into `monthlyAllowance[month]`.* Rejected. The webhook rewrites that entry on level changes and treats it as paid-for when prorating, so a bonus would be silently lost or turned into money arithmetic. A separate field also makes "what was paid for" and "what was given" readable on their own in the report.

### D2. One adjustment endpoint with a signed amount, transactional

`POST /api/admin/api-accounts/{uid}/bonus` takes the body `{ change: integer }`. `change` is non-zero with `|change| ≤ 100,000`; the UI sends +n or −n from its selector. In one Firestore transaction it:

1. reads the account (404 if missing, 400 if Enterprise);
2. computes `next = current + change` for the **current** UTC month (`usageMonth(now)`), returning 400 when `next < 0`;
3. writes `bonusCalls.<month> = next`;
4. creates `api_accounts/{uid}/bonus_adjustments/{auto}` with `{ month, change, balance: next, adminUid, at }`.

Then it calls `forgetAccount(uid)` and returns `{ month, bonus: next }`. The month comes from the server clock, never the body, so a page left open over midnight on the 1st can't write to last month.

- *Alternative: `FieldValue.increment`.* Rejected because it can't enforce the never-below-zero rule. The transaction also serialises concurrent adjustments (spec: "combine correctly").
- *Alternative: fixed +100/+500/+1,000 buttons.* That was the first plan, replaced by the user's request (2026-12-03) for an add/remove selector with a number input.

### D3. Where the bonus applies

- **Quota.** `checkQuota(uid, plan, { bonus })`. Free is capped at `monthlyIncluded + bonus`. Hobby and Team hit the ceiling at `monthlyIncluded × 20 + bonus`. `X-Quota-Remaining` includes it. `runAsAccount` passes `bonusFor(account, usageMonth(now))` from the `ApiAccount` it already has, so this adds no Firestore read per request.
- **Overage.** `claim` in `reportUsage.ts` reads `bonusCalls[month]` from the same transaction snapshot and uses `allowance + bonus`. Because only `value > reported` is ever sent, a late bonus never credits back reported overage, and a removal only lets overage resume from where it was reported (spec scenarios).
- **Dashboard.** `/api/developer/usage` returns `included` (paid-for or level allowance + bonus) and a new `bonus` field. `app/pages/dashboard.vue` shows a "includes N bonus calls" line when `bonus > 0` (new i18n key under `developers.dashboard`).

### D4. The report is built server-side in one handler

`GET /api/admin/api-accounts?month=current|previous` resolves the month from the server clock, runs `buildAdminAccountsReport({ db, redis, auth, now, month })` in `server/utils/api/adminAccounts.ts`, and returns `{ month, complete, totals, accounts }`. It:

- reads all `api_accounts` docs (one query) and all `api_keys` with `revokedAt == null` (one query), grouping keys by uid for the active count and the latest `lastUsedAt` (key names and masks aren't needed);
- reads emails with `getAuth().getUsers()` in chunks of 100 (its limit). A uid with no Auth user shows `email: null`;
- reads usage with one Redis `mget` over the `usageKey`s plus one `db.getAll` over the `api_usage_fallback` docs, summed per account. A Redis failure leaves Redis counts at 0 and sets `complete: false`, the same contract as `readUsage`;
- computes, per account: `allowance` (null for Enterprise; otherwise `monthlyAllowance[month]` or the level's, `max(0, ·)`), `bonus`, `overage = max(0, used − allowance − bonus)` for Hobby/Team (null otherwise) and `reportedOverage[month]`. The totals are per plan level: count, requests, overage.

Sort order is newest sign-up first. Accounts on unknown plans are reported as `free`, as in `toAccount`.

- *Alternative: per-account `readUsage` / `getAccount` calls.* Rejected: N sequential round trips to two stores.
- *Alternative: read the data client-side through vuefire, like `sessions.vue`.* Not possible: these collections are server-only in `firestore.rules`, and emails and Redis aren't reachable from the client anyway.

### D5. `verifyAdmin` returns the admin's uid

It returns `{ uid }` from the decoded token or session cookie. The bonus handler calls `verifyAdmin(event)` itself (the middleware has already checked, but the handler needs the uid, and this is the pattern `economics-status.get.ts` already follows). Existing callers that ignore the return value are unaffected.

### D6. The page

`app/pages/admin/api-accounts.vue` uses `definePageMeta({ middleware: 'admin' })`, loads through `adminFetch`, has a current/previous month toggle, a totals strip by plan, and an `AmITable` with one row per account. The bonus cell shows the month's bonus; for the current month and a non-Enterprise account it also has a `+`/`−` select, a number input (`min=1`, `max=100000`, `step=1`) and an Apply button. On success the row refreshes in place. On error the server's message shows inline, and a 400 for removing too much says so. The strings live in `admin.json` under `admin.api-accounts`, in en-GB and en-US. The nav entry goes in the Admin group of `app/components/AmI/NavBar.vue`, with a `navbar.api-accounts` key.

## Risks / Trade-offs

- [A bonus reaches other server instances up to 60s late (the `getAccount` cache)] → Acceptable for a manual admin action. The granting instance forgets its cache entry immediately, and overage reporting reads Firestore in a transaction, so billing is never stale.
- [Bonus calls added after overage was reported don't refund it] → By design (spec). The page shows `reportedOverage` beside the overage so the admin can see it before adjusting; a refund stays a manual Stripe action.
- [Removing bonus calls below current usage on Free cuts the account off at once] → Intended: that's what a removal means. The control shows the account's usage next to it.
- [The full scan of `api_accounts` and `api_keys` grows with accounts] → Fine at today's scale. Pagination is a listed follow-up.
- [Emails are personal data shown in admin] → Admin-only endpoint behind `verifyAdmin`, `Cache-Control: no-store`, never logged.

## Migration Plan

No data migration: a missing `bonusCalls` reads as 0. Deploys with the integration branch. Rollback is a code revert; any `bonusCalls` written are then ignored.
