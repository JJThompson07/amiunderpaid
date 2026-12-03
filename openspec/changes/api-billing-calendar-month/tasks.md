## 1. Pre-flight

- [x] 1.1 Stripe test mode, Checkout: `billing_cycle_anchor` to the next 1st is accepted and Stripe prorates (461p for Hobby 5k on 3 Dec); a one-off `price_data` line is accepted with `create_prorations`; `proration_behavior: 'none'` is rejected with a one-time price. Test sessions expired. (2026-12-03)
- [x] 1.2 Stripe test mode, test clock: after a `cancel_at_period_end` subscription ends, its final invoice is a draft and a meter event timestamped inside the ended period, sent then, is billed on it. Test clock deleted. (2026-12-03)
- [x] 1.3 Stripe test mode: `subscriptions.update` with `proration_behavior: 'always_invoice'`, `proration_date` and an `add_invoice_items` `price_data` line puts the top-up on the same proration invoice. Result (2026-12-03, test clock): one `subscription_update` invoice, paid, with −33p unused Hobby 5k, +67p remaining Hobby 15k and the 50p top-up line. Test clock deleted.

## 2. Arithmetic

- [x] 2.1 `shared/utils/apiBilling.ts`: `nextMonthStart`, `proRataShare`, `proRataPence`, `startChargePence` and `levelChangePence` (£1 minimum on a charge; an upgrade itemised as Stripe does), `allowanceFor` (rounded towards zero), per design D3.
- [x] 2.2 Unit tests in `shared/utils/tests/apiBilling.spec.ts`: the spec's worked examples (16 Dec Hobby 15k → 516p, 7,740; 29 Dec Hobby 5k → 48p → 100p, 1,000; upgrade 5k → 15k on 16 Dec → 258p, +5,160; downgrade → −5,160), month lengths (28/29/30/31 days), the first second and last second of a month, and a December → January rollover.

## 3. Checkout and level changes

- [x] 3.1 `checkout.post.ts`: `subscription_data.billing_cycle_anchor` = `nextMonthStart(now)`, `proration_behavior: 'create_prorations'`, and a "minimum first charge" one-off line when `proRataPence` < 100. Update its tests.
- [x] 3.2 `change-level.post.ts`: pass `proration_date`; on an upgrade under the minimum, add the top-up with `add_invoice_items`. Update its tests (declined card still 402).
- [x] 3.3 `applyApiBillingEvent` (`billing.ts`): in the applying transaction, write `monthlyAllowance[month]` for a new paid subscription (from `start_date`) and adjust it for a level change (from the subscription's previous and new level and the proration instant). A duplicate event changes nothing. Tests for each, including a redelivered event.

## 4. Final overage on cancellation

- [x] 4.1 `applyApiBillingEvent`: on `customer.subscription.deleted` for a paid account, set `endedPlan` with `plan: 'free'`, then report the ended month's overage through `reportMonth` (export it), timestamped inside that month. A failed report is logged and doesn't fail the webhook. Tests: reported then downgraded; report fails, downgrade still applied; no usage over the allowance sends nothing.
- [x] 4.2 `reportUsage`: use the stored `monthlyAllowance[month]` when present (stop overwriting it); during the 48-hour tail also report accounts with `endedPlan` for the ended month; clear `endedPlan` after the tail. Tests, including exactly-once with the webhook send (same identifier).

## 5. Dashboard and copy

- [x] 5.1 `GET /api/developer/usage` returns the month's recorded allowance as `included`, falling back to the level's. Tests.
- [x] 5.2 i18n: "billed on the 1st, first month pro rata (minimum £1)" in `i18n/locales/en-GB/developers.json` and `en-US/developers.json`, shown on `app/pages/pricing.vue` and the dashboard plan card (`app/pages/dashboard.vue`). No hardcoded strings.

## 6. Backlog and verification

- [x] 6.1 BACKLOG.md: immediate cancellations (dashboard, dunning) don't bill final usage without `invoice_now`.
- [ ] 6.2 Update `openspec/specs/api-metering-billing` via the archive; spell out the final-report behaviour in the module comments of `billing.ts` and `reportUsage.ts`.
- [x] 6.4 Review fixes (agy-pr-review run 1): a renewal doesn't replay the last level change (pre-flight 4 confirmed the renewal's `previous_attributes`); `endedMonth` from the base item's period end; a failed send releases its claim; the £1 minimum on any upgrade; the billing note under the dashboard's upgrade cards; a late checkout doesn't overwrite a level change's allowance; the top-up line's tax behaviour.
- [x] 6.5 Defer the £1 minimum to the 1st (the user's call, 2026-12-03): pre-flight 5 in Stripe test mode; the `bmr_api_minimum` price in the setup script (created in test mode); checkout's `proration_behavior: 'none'` and `minimum: deferred`; the webhook's pending £1; an upgrade under £1 with no proration and the minimum on the 1st; copy in both locales.
- [x] 6.6 Review fixes (agy-pr-review run 2): the first month recorded from whichever event activates the subscription; level-change allowances stored unclamped and clamped on read; the plan line shows the level's allowance; checkout sessions expire before their anchor; `clearEnded` batched; an empty `proratedAt` ignored. Also: the setup script ran under plain `tsx` again (a `~~` import), with a test and a CODE_STANDARDS §8 rule.
- [x] 6.7 Review fixes (agy-pr-review run 3): checkout pauses (503) in a month's last 35 minutes, since Stripe rejects an anchor more than a month away (checked in test mode); an unrecorded month's level change seeds from the account's level; a non-numeric stored allowance counts as nothing recorded in the hourly report.
- [ ] 6.3 `pnpm test:verify`, then `agy-pr-review -p -b feature/benchmarkmyrole-api` to APPROVE AND MERGE; fix real findings as their own commits.
