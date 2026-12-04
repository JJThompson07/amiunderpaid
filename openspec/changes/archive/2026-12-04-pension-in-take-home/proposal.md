## Why

The take-home figure ignores workplace pensions, so it overstates almost every employee's pay. Auto-enrolment means nearly all of them pay at least 5%. A £65k Plan 1 earner with a 5% salary-sacrifice pension gets £3,603 a month, but the Living costs card shows £3,736. `shared/utils/takeHomePay.ts` can already take a pension, but only as a net-pay arrangement, and nothing passes one in: not the card, not `/v1/benchmark`.

## What Changes

- The take-home calculation takes an employee pension percentage and a method: **salary sacrifice** (the default), **net pay**, or **relief at source**.
  - Salary sacrifice lowers the pay that income tax, National Insurance and student loans are worked out on.
  - Net pay (today's behaviour) comes off before income tax only.
  - Relief at source comes out of pay after tax at 80% of the contribution. The result is the payslip figure, plus the extra relief a higher or top rate taxpayer can claim back each year.
- The Living costs take-home card gets a pension % input and a method selector next to the student loan selector. The visitor's figure uses them. The browser remembers both, the way it remembers the student loan plan. For relief at source, a note shows the yearly relief they could claim back.
- `/v1/benchmark` accepts optional `pension` (employee %, 0–100) and `pension_method` (`salary_sacrifice` | `net_pay` | `relief_at_source`; defaults to `salary_sacrifice` when `pension` is given). `data.takeHome` gains `pensionMethod`, `pensionContribution` and `pensionReliefClaimable`. These fields are additive and not breaking. The OpenAPI document, the developer playground and the docs examples are updated to match.
- The privacy policy lists the remembered pension choice next to the student loan plan.

## Scope

- UK employee pensions given as a percentage of gross salary, for the 2026–27 rate table.
- The visitor's own take-home on the card (rendered after hydration only), the API's `takeHome`, and the playground.

## Non-goals

- Employer contributions, qualifying-earnings bands, fixed-amount contributions, and the NI saving an employer passes on from salary sacrifice.
- The salary-sacrifice NI cap announced for April 2029. That belongs to a later tax year's rate table.
- Changing the role-median take-home (the server-rendered, path-only figure). It stays pension-free, because a cached page can't depend on a visitor's choices.
- USA take-home: the Living costs section is UK-only.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `take-home-pay`: the calculation takes a pension % and method, and reports the relief-at-source claimable amount.
- `living-costs-context`: the take-home card takes a remembered pension % and method for the visitor's own figure.
- `public-api`: `/v1/benchmark` accepts `pension` and `pension_method`, and returns the pension fields.
- `privacy-disclosures`: the policy names the remembered pension choice among the storage a visitor asks for.

## Impact

- `shared/utils/takeHomePay.ts` and its tests.
- `app/composables/useLivingCosts.ts`, `app/components/Section/LivingCosts/TakeHome.vue` and `Section.vue`, `i18n/locales/{en-GB,en-US}/living-costs.json`, and `e2e/living-costs.spec.ts`.
- `server/utils/api/handlers/benchmark.ts`, `public/benchmarkmyrole-openapi.json`, `app/pages/playground.vue`, and `i18n/locales/{en-GB,en-US}/developers.json`.
- `i18n/locales/{en-GB,en-US}/privacy-policy.json`.
- No new dependencies, collections, secrets or Firestore rules.
