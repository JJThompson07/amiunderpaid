<!-- cspell:ignore FICA Proc FAMLI PFML acsdt fips CUUR -->

## Purpose

US employee take-home pay for 2026: net annual and monthly pay calculated from gross salary using a rate table versioned by tax year, where every rate cites its official IRS, SSA, or state revenue/labor department source URL.

## ADDED Requirements

### Requirement: US take-home calculation from a versioned, sourced 2026 rate table

The system SHALL provide a pure US take-home calculation separate from the UK calculation (`shared/utils/usTakeHomePay.ts`), keyed by calendar tax year (`US_TAX_YEARS['2026']`), where every federal, FICA, state income tax, and state payroll tax rate carries its official source URL. From annual gross salary, `state` (`US-AL`..`US-WY`, `US-DC`), `filingStatus` (`'single'` or `'head_of_household'`, defaulting to `'single'`), and `retirement401kPct` (`0`–`100`, defaulting to `0`), the calculation MUST compute:

- **Pre-tax 401(k) deferral:** `gross * clampedPct / 100`. It MUST lower federal taxable income and MUST lower state taxable income only where the state conforms to federal pre-tax 401(k) treatment (e.g., Pennsylvania does NOT exclude 401(k) elective deferrals from state income tax). It MUST NOT lower Social Security, Medicare, or state disability/family-leave payroll wages unless a state statute specifies otherwise.
- **2026 federal income tax (IRS Rev. Proc. 2025-32):** Standard deduction of `$16,100` for `'single'` and `$24,150` for `'head_of_household'`, applied before the 2026 7-bracket federal rate schedule (`10%` to `37%`) for the chosen filing status.
- **2026 FICA (SSA & IRS):** Social Security at `6.2%` of gross up to `$184,500`; Medicare at `1.45%` of all gross plus Additional Medicare Tax at `0.9%` of gross above `$200,000`.
- **2026 state income tax across all 50 states and DC:** Applying each state's verified 2026 rate(s), brackets, standard deduction or personal exemption for `'single'` and `'head_of_household'`, and ordinary-employee credits (verified against each state's revenue department and cross-checked against the Tax Foundation's 2026 table), with `$0` state income tax for states without a broad-based wage income tax.
- **Mandatory employee state disability, paid family leave, and long-term care payroll taxes:** Including all verified 2026 employee-paid statewide payroll deductions (California SDI, Colorado FAMLI, Connecticut Paid Leave, Delaware PFML, Hawaii TDI, Maine PFML, Massachusetts PFML, Minnesota PFML, New Jersey TDI/FLI, New York PFL/DBL, Oregon Paid Leave, Rhode Island TDI/TCI, Washington PFML and WA Cares, plus any verified mandatory employee SUI deductions), each up to its 2026 wage or weekly cap.
- **City and county income tax disclosure flag:** Each state entry MUST record `hasLocalIncomeTax: boolean` (true where municipalities, counties, or school districts levy wage/income taxes, such as New York, Pennsylvania, Ohio, Indiana, Maryland, Michigan, Missouri, Kentucky, Delaware, Oregon, Alabama) so the UI warns that local income taxes are not included and take-home may be lower. City and county income taxes MUST NOT be calculated.

#### Scenario: California single filer with 5% 401(k)

- **WHEN** US take-home is calculated for `$142,000` in California (`US-CA`) with `filingStatus: 'single'` and `retirement401kPct: 5`
- **THEN** 401(k) deferral is `$7,100`, federal income tax uses `$142,000 - $7,100 - $16,100 = $118,800` taxable income under 2026 single brackets, Social Security is `6.2%` on `$142,000`, Medicare is `1.45%` on `$142,000`, California income tax deducts California's 2026 standard deduction and applies California's personal exemption credit, California SDI deducts `1.30%` on `$142,000` (uncapped), and `hasLocalIncomeTax` is `false`

#### Scenario: Social Security cap and Additional Medicare threshold

- **WHEN** US take-home is calculated for `$250,000` in Texas (`US-TX`) with `0%` 401(k)
- **THEN** Social Security is capped at `$184,500 * 6.2% = $11,439`, Medicare is `$250,000 * 1.45% + ($250,000 - $200,000) * 0.9% = $4,075`, and Texas state income tax and state payroll tax are `$0`

#### Scenario: Pennsylvania taxes 401(k) elective deferrals and flags local income taxes

- **WHEN** US take-home is calculated for `$80,000` in Pennsylvania (`US-PA`) with `retirement401kPct: 10`
- **THEN** federal taxable income decreases by `$8,000` (to `$80,000 - $8,000 - $16,100`), Pennsylvania state income tax is calculated on the full `$80,000` without subtracting the `$8,000` 401(k) deferral, `taxes401k` is `true`, and `hasLocalIncomeTax` is `true`

#### Scenario: 0% and 100% 401(k) edge inputs

- **WHEN** US take-home is calculated with `retirement401kPct: 0` or `retirement401kPct: 100`
- **THEN** `0%` matches omitted `retirement401kPct`, and `100%` reduces federal and conforming state income tax to `$0` while still computing FICA on the full gross and clamping `net` at `>= 0`
