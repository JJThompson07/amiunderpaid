## Why

Re-subscribing to an API plan in the same month an earlier plan ended billed the earlier plan's usage again. The new subscription's part-month allowance replaced `monthlyAllowance[month]` instead of adding to it, so the hourly report billed the month's whole usage beyond the smaller figure, including requests the earlier plan had already covered, and the new plan could hit its 20× safety ceiling straight away. The spec already said a month's allowance is the sum of what was paid for it; the code didn't do that.

The earlier fix (#198, a usage baseline recorded when the new subscription starts) was reverted: it needed Redis in the webhook, raced the hourly report, and every usage reader had to subtract the baseline.

## What Changes

- A subscription's first month adds to the allowance an earlier paid plan recorded for that month, when that plan ended or lapsed in the same month. With nothing recorded, the ended plan counts at its full allowance (it renewed on the 1st, before the hourly run recorded it).
- A lapse (a plan ended by failed payments) now records `lapsedPlan` and `lapsedMonth`, as a normal end records `endedPlan` and `endedMonth`.
- A figure recorded for the month with no plan ending or lapsing in it isn't added: the hourly run records a full month for any account that still looks paid, including one whose period-end cancellation hasn't arrived yet.
- Decided 2026-12-05: unused allowance from the earlier plan carries over for the rest of the month, even from a plan whose failed month was written off. The alternative (reading the month's usage at the start) is #198's approach.

## Impact

- `server/utils/api/billing.ts` (`resubscribeAllowance`, the lapse record) and its tests.
- `api-metering-billing` spec: a new requirement, "A new subscription adds to the month's allowance", and "A month's allowance is what was paid for" points to it, since a lapsed plan's carried-over month was never paid for.
- `server/utils/api/metering.ts`: the paid safety ceiling is 20 times the level, plus the allowance carried over and the overage billed against the ended plan (`endedOverage`), so a heavy month on the ended plan doesn't block the new one, and a carried-over or written-off month never raises it 20 times (a new requirement, "The safety ceiling covers the new plan, not a carry-over", and "Plan limits" points to it).
- A checkout that takes over from a subscription Stripe has already ended, before that subscription's own event arrives, records the old plan's end or lapse itself.
- `server/utils/api/reportUsage.ts`: the lapse fields are cleared after the month's tail, like the ended ones.
- `server/utils/api/reportUsage.ts`: the ended plan's final report bills against its own allowance (`endedAllowance`, recorded with a carry-over), once, recording `endedOverage`; the hourly run makes it for a paying account whose webhook report didn't happen. The ended and lapsed cleanups fail independently.
- The developer dashboard and the admin accounts page count the ended plan's billed overage, so "included" and "overage" match what's billed.
- Otherwise no change to how `reportUsage.ts` reports overage: it already reports only the increase over what was reported, so each plan's overage is billed once.

## Non-goals

- Refunds or credits support issues by hand when cancelling. The carried-over allowance doesn't subtract them; support adjusts the month's allowance (BACKLOG).
- Re-billing a written-off month's overage, and a failed plan's draft final invoice (BACKLOG).
