## Context

- **Usage** is counted per UTC calendar month in Redis (`usage:{uid}:{YYYY-MM}`), with a Firestore fallback (`server/utils/api/metering.ts`).
- **Quota:** Free is capped at 500 a month. Hobby and Team are never capped at their allowance; requests above it are overage, billed at £1 per 1,000, up to a 20× safety ceiling.
- **Overage reporting:** the hourly `reportUsage` (`server/utils/api/reportUsage.ts`) reports each paid account's overage for the month. It records `monthlyAllowance[month]` from the current level while the month is current, and reuses it for the 48-hour tail.
- **Checkout** (`server/api/developer/checkout.post.ts`) creates a subscription with no billing anchor, so Stripe renews it on the day it started.
- **Level changes** (`server/api/developer/change-level.post.ts`) swap the base price. An upgrade uses `always_invoice`, so the proration is paid now; a downgrade uses `create_prorations`, so its credit lands on the next invoice. The design today gives the new level's full allowance for the whole month.
- **Cancellation** is at period end only (Billing Portal, `subscription_cancel.mode: at_period_end`). When the period ends, `customer.subscription.deleted` makes `applyApiBillingEvent` set `plan: 'free'`, and `reportUsage` (which selects paid plans only) never sends the last overage.

### Pre-flight (Stripe test mode, 2026-12-03)

1. **Checkout, anchored.** Checkout accepts `subscription_data.billing_cycle_anchor` set to the next 1st, and Stripe prorates the first part-month itself. On 3 Dec at 10:05 UTC, Hobby 5k (£5) came to 461p, which is £5 × 28.58/31. A one-off `price_data` line on top was accepted with `proration_behavior: 'create_prorations'`. **`proration_behavior: 'none'` is rejected** when the session has a one-time price, so we can't replace Stripe's proration with our own charge.
2. **Final overage in the draft hour.** A test-clock subscription with `cancel_at_period_end` was advanced past its period end. It was `canceled`, and its final `subscription_cycle` invoice was a draft. A meter event sent then, timestamped one minute before the period end, was accepted and appeared on that invoice when it finalised ("5 × BenchmarkMyRole API overage"). Meter event timestamps can't be in the future.
3. Two days of Hobby 5k prorated to 33p, which is why the £1 minimum matters.
4. **What `previous_attributes` holds** (test clock, after the first review). A level change sends `items` (the base item on the old level) and `metadata`. A renewal on the 1st also sends `items`, because each item's period moves on, but its base item is still on the current level and the metadata is unchanged. A deleted subscription's base item keeps `current_period_end` at exactly 00:00 on the 1st.
5. **Deferring the minimum** (test clock, 2026-12-03, after the user asked for the £1 to be charged on the 1st). Checkout accepts `proration_behavior: 'none'` with the anchor once it has no one-time line (total £0). A subscription created that way is `active` with no invoice at all. A pending invoice item on it, and an upgrade with `proration_behavior: 'none'` plus `add_invoice_items`, both create no invoice at the time and land on the 1st's `subscription_cycle` invoice with the month (£10 + £1 + £1, paid). A subscription cancelled at period end before the 1st still pays the pending £1 on its final invoice.

## Goals / Non-Goals

**Goals:**

- The paid period equals the usage month (the calendar month), and a month's included requests equal what was paid for.
- A cancelled subscription's final overage is billed.
- No double billing: the existing identifiers keep meter events exactly-once.

**Non-Goals:**

- **Immediate cancellations** (Stripe dashboard, dunning ending in `canceled`) don't invoice final usage unless the cancellation passes `invoice_now`. That goes to BACKLOG.
- **Pay-as-you-go** is a separate later feature.
- **Migrating existing subscriptions:** API checkout isn't live, and the test-mode subscriptions are disposable.
- **Changing Free:** it already resets on the 1st, which is what a cancelled account needs.

## Decisions

**D1. Anchor every subscription to the next 1st, and let Stripe prorate.** Checkout passes `subscription_data.billing_cycle_anchor` (the next 00:00 UTC on the 1st) with `proration_behavior: 'create_prorations'`. When the pro-rata charge would be under £1, it passes `proration_behavior: 'none'` instead, so nothing is charged now, and marks the subscription `minimum: deferred`. When the account first moves onto that subscription (D2), the webhook adds a pending invoice item for the `bmr_api_minimum` price (£1, one-off, its own product "BenchmarkMyRole API minimum charge", created by the setup script), which lands on the 1st's invoice (pre-flight 5). It's added before the event is recorded, so a failure is retried, under the idempotency key `bmr-minimum-<subscription>`, so the checkout and the activating update can't both add it. The subscription metadata also carries `startPlan`, which a level change (rewriting `plan`) leaves alone.

A session expires an hour on, or a minute before its anchor if that's sooner, so it can't be paid once that 1st has passed. Stripe's shortest expiry is 30 minutes, and it rejects an anchor more than a month away ("cannot be later than next natural billing date", checked in test mode after review run 3), so checkout can't anchor to the following 1st either: in a month's last 35 minutes it answers 503 before calling Stripe, and the dashboard asks the customer to try again from midnight UTC.

- _Alternative:_ charge our own computed amount with `proration_behavior: 'none'`. Stripe rejects it (pre-flight 1).
- _Alternative:_ keep anniversary billing and count usage per billing period. It's a much larger change (metering keys, quota, fallback docs, reporting), and the user preferred billing on the 1st.

**D2. A month's allowance is recorded once per change, from the share of the month that was paid for.** `monthlyAllowance[YYYY-MM]` on `api_accounts/{uid}` becomes authoritative. It's written:

- **when the account first moves onto the subscription (webhook):** `floor(included × charged ÷ price)`, where `charged = max(£1, proRata(price, startedAt))` in pence, on the level bought (`startPlan`). That's whichever of `checkout.session.completed` and the activating `customer.subscription.updated` arrives first; an asynchronous payment only sends the update. A later event for the same subscription leaves the month alone;
- **at a level change (webhook):** the existing value ± `floor(|Δincluded| × charged ÷ |Δprice|)`, with the upgrade's charge also subject to the £1 minimum;
- **by the hourly run** for a month that has no entry yet: the level's full allowance (a renewal month).

A level change writes `fromPlan` and `proratedAt` into that update's own subscription metadata. The webhook reads them from the event's snapshot (`event.data.object`), not from the live subscription, so two changes made close together each move the allowance by their own share. An event counts as a level change only when the base level in `previous_attributes.items` is `fromPlan` and the snapshot's base level is `plan`: a renewal also carries `items` and the last change's metadata, but its base level hasn't moved (pre-flight 4). `stripe_events` stops a redelivered change applying twice.

A level change in a month with nothing recorded starts from the first month's share when the subscription started that month, otherwise from a full month. Its result is stored unclamped: changes can arrive out of order, so an upgrade and its reversal delivered the wrong way round pass through a negative figure and end where they started. The hourly report and the usage endpoint clamp at 0 when they read it.

The hourly run no longer overwrites an existing entry. Both webhook writes happen in the same transaction that applies the event, so a redelivered event (already guarded by `stripe_events`) can't apply its share twice.

- _Alternative:_ read the charged amount back from the Stripe invoice (`invoice.paid`). It's more precise to the penny, but it needs a new event type on the webhook endpoint. An unpaid or retrying invoice would also leave the month with no allowance and overbill overage. D3's arithmetic matches Stripe's to the penny for the same timestamp.

**D3. One pure module does the arithmetic.** `shared/utils/apiBilling.ts` (unit-tested, §8):

- `proRataShare(at)`: seconds left in `at`'s UTC month ÷ seconds in that month.
- `proRataPence(pricePence, at)`: rounded to the penny, as Stripe rounds.
- `startChargePence` and `levelChangePence`: the pro-rata charge, at least 100p for any upgrade, even one whose difference rounds to 0p in a month's last minutes (a downgrade credit has no minimum). An upgrade is the new level's remaining time less the old level's unused time, each rounded, as Stripe itemises it (pre-flight 1.3).
- `allowanceFor(included, chargedPence, pricePence)`: floored.
- `nextMonthStart(at)`.

Level changes pass `proration_date: at` to Stripe, so Stripe and the allowance use the same instant. Checkout can't fix the instant. Its allowance uses the subscription's `start_date`, which is the instant Stripe prorated from.

**D4. An upgrade under the minimum is charged £1 on the 1st.** When the pro-rata difference is under £1, `change-level` skips the proration (`proration_behavior: 'none'`) and passes `add_invoice_items` with the `bmr_api_minimum` price, which goes on the 1st's invoice (pre-flight 5). Otherwise the upgrade is invoiced now with `always_invoice`, and fails with 402 on a declined card as today. A downgrade has no minimum: it's a credit.

**D5. Report the final overage on deletion, then downgrade.** When an event moves a paid account to free:

1. `applyApiBillingEvent` records `endedPlan: <level>` and `endedMonth` alongside `plan: 'free'` in its transaction. `endedMonth` comes from the base item's `current_period_end` (00:00 on the 1st), not `ended_at`, which in live mode can fall after midnight (pre-flight 4).
2. The webhook then calls `reportEndedMonth` (in `reportUsage.ts`, so `billing.ts` doesn't import the reporter), which reports that month against its stored allowance, timestamped inside the month (`monthEnd`, as the tail already does).

A failure is logged and doesn't fail the webhook, because the downgrade has already happened and Stripe would redeliver to an idempotent no-op. A failed send releases its own claim and keeps the pending figure, so the :05 run, inside the draft hour, re-sends the same identifier at once instead of waiting out the 10-minute claim. `reportUsage` also selects accounts whose `endedMonth` is the previous month during the 48-hour tail and reports it, which is the retry. After the tail it clears `endedPlan` and `endedMonth`. The identifiers are unchanged (`${uid}-${month}-${cumulative}`), so the webhook send and an hourly send can't double-bill.

**D6. Copy and the dashboard.** The pricing page, the dashboard's upgrade cards and its level-change form say that plans are billed on the 1st, that a first part-month is pro rata, and that a charge under £1 waits for the 1st as £1, from `i18n/locales/{en-GB,en-US}/developers.json`. `GET /api/developer/usage` returns the month's recorded allowance as `included` (falling back to the level's), so a first part-month shows 7,740, not 15,000; the plan line shows the level's own allowance.

## Risks / Trade-offs

- **The final report has about an hour to land** (pre-flight 2). The webhook path sends it within seconds. The hourly retry (:05) may land after the invoice finalises, in which case that overage is not billed. That's acceptable: it only matters when both the webhook send and the next run's send fail, and the failure email names the account.
- **A customer who subscribes just before midnight on the last day pays £1 for 1,000+ requests of allowance.** That's the £1 minimum working as intended. The first full month is charged on the 1st.
- **Pro-rata share by seconds against Stripe's computation.** Pre-flight 1 matched (461p). The tests pin Stripe's documented rounding for the worked examples in the spec.
- **The anchor is only set at checkout.** Test-mode subscriptions created before this change keep anniversary billing. They're disposable, and the rollout runs Stripe live setup after this merges.
