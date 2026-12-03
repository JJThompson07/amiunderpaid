## Why

The BenchmarkMyRole API has self-serve accounts, keys and paid plans, but admin has no view of any of it: nothing in `app/pages/admin/` reads `api_accounts`, `api_keys`, the usage counters or Firebase Auth. Answering "who signed up, what plan are they on, how close are they to their limit" means opening the Firestore console and Upstash by hand. There's also no way to give a customer extra calls for a month (goodwill, after an outage, or to unblock a Free trial at its 500-call cap) other than editing billing fields directly, which the webhook and the hourly overage run can then overwrite.

## What Changes

- New admin page `/admin/api-accounts`, linked from the admin nav. Per account it shows the sign-up date, email, plan, subscription status, the month's requests against its allowance (paid-for allowance plus bonus calls), overage (computed and already reported to Stripe), and active keys with when each was last used. Above the table are totals by plan (accounts, requests, overage). It can show the current UTC month or the previous one, which is all the 60-day Redis counters keep.
- New admin endpoint `GET /api/admin/api-accounts?month=current|previous` that builds that view server-side from `api_accounts`, `api_keys`, the usage counters (Redis plus the `api_usage_fallback` docs) and Firebase Auth emails. It is read-only and never calls Stripe.
- **Bonus calls.** Each row shows the account's bonus calls for the month. For the current month, a per-account control (a `+`/`−` selector and a number input) adds or removes any whole number of bonus calls, up to 100,000 per adjustment, through the new admin endpoint `POST /api/admin/api-accounts/{uid}/bonus`. A removal can't take the month's bonus below zero. Bonus calls are stored as `bonusCalls[YYYY-MM]` on `api_accounts`, separate from `monthlyAllowance`, with an audit record (admin uid, signed amount, time) for each adjustment.
  - Free: the hard cap becomes 500 + that month's bonus.
  - Hobby and Team: bonus calls count as included. Overage is billed only beyond the paid-for allowance + bonus, and overage already reported to Stripe is never credited back. The 20× safety ceiling rises by the bonus.
  - Enterprise: no bonus calls (it's already unlimited).
- The developer dashboard's monthly allowance includes that month's bonus calls and says how many of them were a bonus.
- `verifyAdmin` returns the verified admin's uid so each bonus adjustment's audit record can name who made it. Existing callers ignore the return value.

## Capabilities

### New Capabilities

- `admin-api-accounts`: the admin report of API accounts and usage, and admin adjustments (add or remove) of bonus calls for the current month.

### Modified Capabilities

- `api-metering-billing`: "Plan limits" (the Free cap and the paid safety ceiling include the month's bonus calls) and "A month's allowance is what was paid for" (the month's allowance for overage is the paid-for allowance plus bonus calls).
- `developer-portal`: "Self-serve sign-up and dashboard" (the usage figure's allowance includes bonus calls, and they're shown).

## Scope

- Reporting on API accounts (`api_accounts` and its keys and usage) for the current and previous UTC month.
- Adding or removing bonus calls (whole numbers, 1–100,000 per adjustment) for the current month only.

## Non-goals

- Revenue, invoices or MRR: Stripe's dashboard stays the source for money. The page makes no Stripe calls.
- Changing an account's plan (including putting it on Enterprise), revoking keys, or deleting accounts.
- Crediting back overage already reported to Stripe when bonus calls are added late. A refund for that stays a manual Stripe action.
- Consumer (amiunderpaid) user reporting, which comes with the consumer login later.
- Usage older than the previous month, which Redis no longer holds.
- Pagination: the endpoint reads every account in one go, which is fine at the current handful of accounts. Pagination is a follow-up if the number grows into the thousands.

## Impact

- New: `server/api/admin/api-accounts.get.ts`, `server/api/admin/api-accounts/[uid]/bonus.post.ts`, `server/utils/api/adminAccounts.ts` (and their tests), `app/pages/admin/api-accounts.vue`, plus admin i18n keys and the nav entry in `app/components/AmI/NavBar.vue`.
- Changed: `server/utils/api/plans.ts` (`ApiAccount.bonusCalls`), `server/utils/api/metering.ts` (`checkQuota` takes the bonus), `server/utils/api/auth.ts` (passes it), `server/utils/api/reportUsage.ts` (the allowance includes it), `server/api/developer/usage.get.ts` and `app/pages/dashboard.vue` (show it), `server/utils/firebase.ts` (`verifyAdmin` returns the uid).
- Firestore: new fields `bonusCalls` on `api_accounts` and a server-only subcollection `api_accounts/{uid}/bonus_adjustments`, both covered by the existing deny rules (rules test added). No migration: a missing `bonusCalls` means no bonus.
- No new dependencies and no new secrets.
