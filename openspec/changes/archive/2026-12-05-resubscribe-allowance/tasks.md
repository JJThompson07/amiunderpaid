## 1. Allowance on a new subscription

- [x] 1.1 In `server/utils/api/billing.ts`, add a new subscription's first month to the allowance of a paid plan that ended or lapsed in the same month (`resubscribeAllowance`); with nothing recorded, use that plan's full allowance; a recorded figure below 0 counts as that plan's full allowance.
- [x] 1.2 Record `lapsedPlan` and `lapsedMonth` when a plan lapses after failed payments.
- [x] 1.3 Leave a month alone when no plan ended or lapsed in it (a figure the hourly run recorded for a plan cancelled at the previous period end is replaced, as before).
- [x] 1.4 Paid safety ceiling (`checkQuota`): 20 times the level, plus the carried-over allowance, the overage billed before the carry-over (`carriedOverage`) and bonus calls.
- [x] 1.5 Record a lapse's month from when the plan stopped (`ended_at`, else the event's time), not its current period end, which Stripe rolls on for an unpaid subscription.
- [x] 1.6 Clear `lapsedPlan`/`lapsedMonth` with the ended fields once the month's tail is over (`reportUsage.ts`), leaving `lapsedSubscription`.
- [x] 1.7 Record the old plan's end or lapse when a new checkout takes over from a subscription Stripe has already ended, before its own event arrives.
- [x] 1.8 With a plan both ended and lapsed in the month and nothing recorded, carry over the larger.
- [x] 1.9 Spec: "The safety ceiling covers the new plan, not a carry-over"; "Plan limits" points to it.
- [x] 1.10 Record `carriedOverage[month]` (the month's reported overage) with a carry-over. The ended plan's final report stays as it is: overage it hasn't reported by then is absorbed, never billed twice (`BACKLOG.md`).
- [x] 1.11 The dashboard's `included`, the admin overage and the overdue cap count `carriedOverage`.
- [x] 1.12 The ended and lapsed cleanups each have their own try.

## 2. Tests

- [x] 2.1 `server/utils/api/tests/billing.spec.ts`: ended plan with a recorded month; lapsed plan with and without a recorded month; nothing recorded after an end; a plan that ended the month before; a recorded figure below 0; a later event for the new subscription adds nothing; activation by the update ahead of the checkout; both an ended and a lapsed plan in the month; the lapse write records plan and month, including when applied late. `metering.spec.ts`: the ceiling from a higher recorded allowance. `reportUsage.spec.ts`: the lapse fields cleared after the tail.

## 3. Verification

- [ ] 3.1 `pnpm test:verify` passes.
- [ ] 3.2 Code review against `fix/main-review-5` (agy out of quota until about 2026-12-08): findings fixed or logged.

## 4. Docs

- [x] 4.1 `BACKLOG.md`: the re-subscribe entry moves to Resolved; the written-off renewal, the draft final invoice and support refunds stay open.
