## 1. Pre-flight

- [x] 1.1 Confirm on gov.uk (Tax on your private pension contributions; HMRC PTM guidance on relief at source for Scottish taxpayers) that relief-at-source relief above 20% is given at the taxpayer's marginal rate, for both rest-of-UK and Scottish taxpayers, so design D2's "net-pay tax minus 20%" formula holds. Also confirm that salary sacrifice lowers the earnings student loans are worked out on. Record the URLs in design.md. If either doesn't hold, stop and revise D1/D2 with the user before task 2.
- [x] 1.2 Re-check that no caller passes `pensionPct` today (`grep -rn pensionPct app server shared`), so changing the default method moves no existing figure. Record the result in design.md's risk line.

## 2. Calculation (`shared/utils/takeHomePay.ts`)

- [x] 2.1 Add `PensionMethod` (`salary_sacrifice` | `net_pay` | `relief_at_source`) and a `PENSION_METHODS` constant, plus `pensionMethod` on `TakeHomeInput` (default `salary_sacrifice`). Apply the method table from design D1 in `deductions()`. Add `pensionMethod` and `pensionContribution` to `TakeHome`, and keep `gross − incomeTax − nationalInsurance − studentLoan − pension = net`. Update the header comment (salary sacrifice is no longer out of scope). In `shared/utils/tests/takeHomePay.spec.ts`, add the spec scenarios (£65k / Plan 1 / 5%: salary sacrifice £3,603, net pay £3,573, relief at source £3,519 with £2,600 taken and £3,250 contributed; default = salary sacrifice; 0% equals no pension for every method), a Scottish salary-sacrifice case, a taper case (£110k with 10% salary sacrifice brings back the allowance), and the identity check for every method. Verify with `pnpm test shared/utils/tests/takeHomePay.spec.ts`.
- [x] 2.2 Add `pensionReliefClaimable` per design D2 (relief at source only, never below 0). Tests: £65k rUK 5% → £650, £30k rUK 5% → £0, a Scottish higher-rate case matching the 1.1 rule, and 0 for the other two methods. Verify with the same spec file, with coverage ≥80% on all four metrics for the file (`pnpm test:coverage`).

## 3. Living costs card

- [x] 3.1 `app/composables/useLivingCosts.ts`: add `pensionPct` and `pensionMethod` refs with storage keys `living_costs_pension_pct` / `living_costs_pension_method`, validated on load (out of range, non-numeric or unknown values fall back to 0 / `salary_sacrifice`), saved with try/catch, and clamped to 0–100 when set. Pass them to `calculateTakeHome` in `userTakeHome`. Extend `app/composables/tests/useLivingCosts.spec.ts` (in `effectScope()`, per CODE_STANDARDS §8): load/save, invalid stored values, storage throwing, clamping, `userTakeHome` and `userRentShare` with a pension. Verify with `pnpm test app/composables/tests/useLivingCosts.spec.ts`.
- [x] 3.2 `app/components/Section/LivingCosts/TakeHome.vue` and `Section.vue`: a pension % input and a method select (disabled at 0%) inside the existing `<ClientOnly>` block, plus the relief-at-source note when `pensionReliefClaimable > 0`, with `data-testid`s. All text via new `living-costs.take-home.pension.*` keys (label, method names, the note with an `{amount}` param) in `i18n/locales/en-GB/living-costs.json` and `en-US/living-costs.json` (no hardcoded strings, §6). The role-median line is unchanged. Verify with `pnpm typecheck` and the spellcheck in `pnpm lint`.
- [x] 3.3 `e2e/living-costs.spec.ts`: with `?compare=65000`, Plan 1 and 5%, the card shows £3,603; switching to relief at source shows the claim note; reload keeps the choices; the server-rendered HTML for two `?compare` values is still identical (existing test stays green). Use the existing mocks and decline the cookie banner (CODE_STANDARDS §10). Verify with `pnpm test:e2e e2e/living-costs.spec.ts`.

## 4. API

- [x] 4.1 `server/utils/api/handlers/benchmark.ts`: parse `pension` (number 0–100) and `pension_method` (`PENSION_METHODS`), add both to `QUERY_PARAMS` (repeated → refused), give `invalid_request` reasons per design D4, and pass both to `calculateTakeHome`. Extend `server/utils/api/handlers/tests/benchmark.spec.ts`: default method, each method, invalid `pension` (−1, 101, `abc`), invalid method, method without pension, repeated param. Verify with `pnpm test server/utils/api/handlers/tests/benchmark.spec.ts`.
- [x] 4.2 `public/benchmarkmyrole-openapi.json`: add the `pension` and `pension_method` parameters (with the default and an example) and `pensionMethod`, `pensionContribution`, `pensionReliefClaimable` on the takeHome schema (required), and update the example response. Verify with `pnpm test server/routes/tests/openapi.json.spec.ts`.
- [x] 4.3 `app/pages/playground.vue` and `i18n/locales/{en-GB,en-US}/developers.json`: add `pension` (number input) and `pension_method` (select of the three methods, default salary sacrifice) to the benchmark fields, with labels and placeholders in both locales. Verify in `pnpm typecheck` and by running the playground locally against the emulators (`pnpm dev`), checking the request carries both params. (Done 2026-12-04: verified by a new e2e test in `e2e/developer-portal.spec.ts` that captures the playground request body, instead of a manual run.)

## 5. Privacy

- [x] 5.1 `i18n/locales/{en-GB,en-US}/privacy-policy.json`: in the "Some features store what you choose" paragraph, list the pension percentage and method next to the student loan plan. Verify that `/privacy-policy` shows it in both locales (an existing privacy e2e or a quick check under `pnpm dev`).

## 6. Gate

- [x] 6.1 Run `pnpm test:verify > <scratchpad>/verify.log 2>&1; echo "verify-exit=$?" >> <scratchpad>/verify.log` and confirm `verify-exit=0` (lint, unit + ≥80% per-file coverage, e2e, rules).
