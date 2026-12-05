## 1. Allowance on a new subscription

- [x] 1.1 In `server/utils/api/billing.ts`, add a new subscription's first month to the allowance of a paid plan that ended or lapsed in the same month (`resubscribeAllowance`); with nothing recorded, use that plan's full allowance; a recorded figure below 0 counts as 0.
- [x] 1.2 Record `lapsedPlan` and `lapsedMonth` when a plan lapses after failed payments.
- [x] 1.3 Leave a month alone when no plan ended or lapsed in it (a figure the hourly run recorded for a plan cancelled at the previous period end is replaced, as before).

## 2. Tests

- [x] 2.1 `server/utils/api/tests/billing.spec.ts`: ended plan with a recorded month; lapsed plan with and without a recorded month; nothing recorded after an end; a plan that ended the month before; a recorded figure below 0; a later event for the new subscription adds nothing; the lapse write records plan and month.

## 3. Verification

- [ ] 3.1 `pnpm test:verify` passes.
- [ ] 3.2 Code review against `fix/main-review-5` (agy out of quota until about 2026-12-08): findings fixed or logged.

## 4. Docs

- [x] 4.1 `BACKLOG.md`: the re-subscribe entry moves to Resolved; the written-off renewal, the draft final invoice and support refunds stay open.
