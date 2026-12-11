# take-home-pay Specification

## Purpose

UK take-home pay: net pay calculated from gross salary using a rate table versioned by tax year, where every rate cites its gov.uk source.

## Requirements

### Requirement: UK take-home calculation from a versioned, sourced rate table

The system SHALL calculate annual and monthly take-home pay from gross salary using a rate table keyed by tax year, where every rate cites its gov.uk source. It MUST apply the personal allowance taper, MUST apply Scottish income tax bands when the tax region is Scotland, and SHALL include employee National Insurance, any selected student loan plans (1, 2, 4, 5, postgraduate) and any employee pension contribution given as a percentage of gross salary.

#### Scenario: Scottish taxpayer

- **WHEN** take-home is calculated for £45,000 with `taxRegion: 'scotland'`
- **THEN** income tax uses the Scottish bands for that tax year and differs from the rest-of-UK result

#### Scenario: Allowance taper

- **WHEN** take-home is calculated for £110,000
- **THEN** the personal allowance is reduced by £1 for every £2 above £100,000

#### Scenario: Location implies Scotland

- **WHEN** `/v1/benchmark` is called with an Edinburgh location and no `tax_region`
- **THEN** take-home uses Scottish bands

### Requirement: Pension methods

A pension contribution SHALL be applied by one of three methods, and the method MUST default to salary sacrifice when none is given:

- **Salary sacrifice:** the contribution reduces the pay that income tax (including the allowance taper), National Insurance and student loan repayments are calculated on.
- **Net pay:** the contribution is deducted before income tax and reduces adjusted net income for the taper, but National Insurance and student loans are calculated on the full gross.
- **Relief at source:** income tax, National Insurance and student loans are calculated on the full gross. The amount taken from pay is 80% of the contribution, because the pension provider adds basic-rate relief.

The result MUST report the method, the amount taken from pay, and the total contribution paid into the pension. No pension (0% or none given) MUST give the same figures as before this change.

#### Scenario: Salary sacrifice matches a real payslip

- **WHEN** take-home is calculated for £65,000, rest of UK, Plan 1, 5% pension, salary sacrifice
- **THEN** monthly take-home is £3,603 (to the pound)

#### Scenario: Net pay

- **WHEN** the same inputs use net pay
- **THEN** monthly take-home is £3,573 (to the pound), and National Insurance and the student loan are the same as with no pension

#### Scenario: Relief at source on the payslip

- **WHEN** the same inputs use relief at source
- **THEN** £2,600 a year is taken from pay, £3,250 goes into the pension, and monthly take-home is £3,519 (to the pound)

#### Scenario: Method defaults to salary sacrifice

- **WHEN** a 5% pension is given without a method
- **THEN** the result equals the salary-sacrifice result and reports method `salary_sacrifice`

#### Scenario: No pension is unchanged

- **WHEN** take-home is calculated with no pension or 0%
- **THEN** every figure equals the result with no pension input, whichever method is given

### Requirement: Relief-at-source relief claimable

For relief at source, the result SHALL report the extra yearly relief a taxpayer can claim back above the 20% given at source. That figure is the income tax saved when adjusted net income is lowered by the gross contribution and the basic band and every band above it are extended by it. The Scottish starter band is not extended. The figure is never less than zero and MUST stay correct when the contribution takes pay below the personal allowance. Take-home MUST NOT include it, because payroll doesn't pay it. For every other method it MUST be zero.

#### Scenario: Higher-rate taxpayer

- **WHEN** take-home is calculated for £65,000, rest of UK, 5%, relief at source
- **THEN** relief claimable is £650 a year

#### Scenario: Basic-rate taxpayer

- **WHEN** take-home is calculated for £30,000, rest of UK, 5%, relief at source
- **THEN** relief claimable is £0

#### Scenario: Contribution larger than taxable pay

- **WHEN** take-home is calculated for £60,000, rest of UK, 100%, relief at source
- **THEN** relief claimable is £1,946 (20% on the £9,730 taxed at 40%)

#### Scenario: Other methods

- **WHEN** the method is salary sacrifice or net pay
- **THEN** relief claimable is £0
