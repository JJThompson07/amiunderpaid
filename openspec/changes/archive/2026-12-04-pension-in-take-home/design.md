## Context

`shared/utils/takeHomePay.ts` (`calculateTakeHome`) already has a `pensionPct` input, applied as a net-pay arrangement. No caller passes it: not `useLivingCosts` (`app/composables/useLivingCosts.ts`), not the `/v1/benchmark` handler (`server/utils/api/handlers/benchmark.ts`), and not the engine's role-median figure (`server/utils/engine/economics.ts`). The response type already has a `pension` field, which is always 0 today. The student loan selector on `app/components/Section/LivingCosts/TakeHome.vue` is the pattern to follow: a `localStorage` key validated on read, try/catch around storage, and rendering inside `<ClientOnly>` because the visitor's salary comes from `?compare`, which ISR ignores (CODE_STANDARDS §2).

## Goals / Non-Goals

**Goals:** one calculation shared by the card and the API, so the same inputs give the same figure; the payslip figure for every method.

**Non-Goals:** see proposal.md (employer contributions, qualifying earnings, the 2029 NI cap, the role-median figure).

## Decisions

### D1. The method is an input to `calculateTakeHome`, defaulting to salary sacrifice

Add `pensionMethod?: 'salary_sacrifice' | 'net_pay' | 'relief_at_source'` to `TakeHomeInput`. Inside `deductions()`:

| Method           | Pay for tax / taper | Pay for NI and student loans | Taken from pay | Into pension |
| ---------------- | ------------------- | ---------------------------- | -------------- | ------------ |
| salary_sacrifice | gross − C           | gross − C                    | C              | C            |
| net_pay          | gross − C           | gross                        | C              | C            |
| relief_at_source | gross               | gross                        | 0.8 × C        | C            |

C = gross × pct / 100. The default changes from net pay to salary sacrifice. No caller passes a pension today, so no existing figure moves. Every caller then gets the user's decision (2026-12-04) without repeating the default.

`TakeHome` gains `pensionMethod` (the method applied, so a caller can see the default) and `pensionContribution`. `pension` keeps its meaning of "taken from pay", which is the figure that adds up with the others to give `net`. `gross` stays the salary the caller gave, not the post-sacrifice pay, so `gross − incomeTax − nationalInsurance − studentLoan − pension = net` holds for every method. That works because for salary sacrifice the sacrificed amount is reported as `pension`.

_Alternative considered:_ a separate `salarySacrifice` boolean. Rejected because three methods are mutually exclusive.

### D2. Relief claimable models the Self Assessment band extension

`pensionReliefClaimable = max(0, incomeTax(full gross) − incomeTax(full gross, with adjusted net income lowered by C and the basic band and every band above it extended by C))`, rounded to pennies, for relief at source only. The Scottish starter band is not extended, because relief at source already gives a starter-rate taxpayer the full 20%. Payroll works out tax on the full gross, so the 20% added at source isn't in either figure, and the difference is exactly the relief still to claim.

_Revised after review run 2 (2026-12-04)._ The first version took a net-pay shortcut: `incomeTax − incomeTax(gross − C) − 0.2 × C`. That shortcut is exact only while gross − C stays above the personal allowance and the Scottish starter band. A contribution that takes pay below the allowance has its tax floored at £0, but 20% of the whole contribution is still subtracted. At £60k with 100% it gave £0 instead of £1,946, and Scotland at £50k with 70% was £15 short. The band extension stays exact up to 100%, and in every normal case it gives the same figures as before (£650, £660 and £4,200 in the tests).

Pre-flight (task 1.1, checked 2026-12-04):

- Relief above 20% is given at the marginal rate, up to the income taxed at each rate. Rest of UK: "20% up to the amount of any income you have paid 40% tax on", "25% … 45%". Scotland: 1% (21%), 22% (42%), 25% (45%), 28% (48%). A Scottish starter-rate (19%) taxpayer keeps the full 20% ("You do not need to pay the difference"). Sources: https://www.gov.uk/tax-on-your-private-pension/pension-tax-relief and https://www.gov.uk/hmrc-internal-manuals/pensions-tax-manual/ptm044220.
- Adjusted net income takes off the grossed-up relief-at-source contribution: "take off the 'grossed-up' amount - what you paid plus the basic rate of tax". So the taper uses gross − C, which is what the net-pay calculation already does. Source: https://www.gov.uk/guidance/adjusted-net-income.
- Student loan deductions use "the same gross pay amount that you would use to work out your employer's secondary Class 1 National Insurance contributions" (https://www.gov.uk/guidance/special-rules-for-student-loans), and salary sacrifice "may reduce the cash earnings on which National Insurance contributions are charged" (https://www.gov.uk/guidance/salary-sacrifice-and-the-effects-on-paye). So salary sacrifice lowers the student loan base too, as D1's table has it.
- Lowering adjusted net income captures relief from the taper. Per-slice arithmetic (rate minus 20% on each slice of C) would miss it: at £110k it would give 0.3 × C where the real saving is 0.4 × C.

`marginalRate` is still worked out from `net`, so for relief at source it excludes the claimable relief. That's consistent with the payslip framing.

### D3. Card state lives in `useLivingCosts`

Add `pensionPct: Ref<number>` and `pensionMethod: Ref<PensionMethod>`, each with its own storage key (`living_costs_pension_pct`, `living_costs_pension_method`), loaded and saved with the same try/catch helpers as the student loan. A stored value outside 0–100, a value that isn't a number, or an unknown method loads as 0 and salary sacrifice. `userTakeHome` passes both, so `userRentShare` follows automatically.

`TakeHome.vue` gets a number input (`min=0 max=100 step=0.5`, `inputmode="decimal"`) and a method `<select>`. The select is disabled while the % is 0, so the default is visible but can't confuse anyone. The relief note shows only when `pensionReliefClaimable` rounds to at least £1, so it never says "about £0". Every label, option and the note go through `living-costs.take-home.*` keys in both locale files (UK-only section, but both locales ship the file). Values the input can't parse (empty, negative, above 100) are clamped in the composable, not the template, so they're unit-tested.

### D4. API parsing follows the existing param pattern

`parseBenchmarkQuery` adds `pension` and `pension_method` to `QUERY_PARAMS`, so repeated params are refused. Invalid values give `invalid_request` with the parameter name and a reason (`a percentage from 0 to 100`; `salary_sacrifice, net_pay or relief_at_source`). A method without a pension is accepted and does nothing. The handler passes both to `calculateTakeHome`. The OpenAPI document gains the two params and the three response fields (`server/routes/tests/openapi.json.spec.ts` checks them). The playground's benchmark field list gains `pension` (number) and `pension_method` (select).

## Risks / Trade-offs

- [The default flips from net pay to salary sacrifice inside a shared utility] → No caller passes a pension today (checked 2026-12-04, task 1.2: `grep -rn pensionPct app server shared` finds only `takeHomePay.ts` itself), and the existing spec tests run with no pension and must stay green.
- [Salary sacrifice under a real scheme can't take pay below the minimum wage, and from April 2029 NI relief is capped at £2,000] → Out of scope for 2026–27. The cap goes in a later tax year's rate table.
- [A percentage of total gross isn't how qualifying-earnings schemes work] → The card's label says "% of salary". Qualifying earnings is a named non-goal.

## Migration Plan

Additive only: new optional inputs and response fields. Rollback means reverting the PR. Stored choices left behind are ignored by older code.
