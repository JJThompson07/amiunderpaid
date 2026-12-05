# living-costs-context Specification

## Purpose

The Living costs section on UK location result pages, which sets a role's pay against local rent, house prices and inflation. Cached pages carry only role-level figures, the visitor's own figures render after hydration, and estimated inputs are labelled as estimates.

## Requirements

### Requirement: Living costs section on UK location result pages

UK salary result pages with a location SHALL show a Living costs section with take-home pay, rent burden, house-price-to-earnings and inflation-versus-pay-growth cards, each citing its dataset and month. The section MUST NOT render on USA pages or on UK pages without a location.

#### Scenario: UK page with location

- **WHEN** a visitor opens `/salary/software-engineer/uk/manchester`
- **THEN** the Living costs section shows all four cards with figures for Manchester (or its nearest area with data) and a source line on each

#### Scenario: USA page

- **WHEN** a visitor opens `/salary/software-engineer/usa/texas`
- **THEN** no Living costs section is rendered

### Requirement: Cached pages never contain visitor-specific figures

Living-costs figures in server-rendered HTML MUST depend only on the page path (role and location), computed at the role's typical pay for the area. Figures that depend on the visitor's own salary MUST be computed and rendered only after hydration.

#### Scenario: Two visitors with different salaries

- **WHEN** the cached HTML for `/salary/actuary/uk/leeds` is fetched with `?compare=41000` and with `?compare=99000`
- **THEN** both responses contain identical Living costs figures and neither contains the visitor's salary

#### Scenario: Visitor's own take-home

- **WHEN** a visitor's page hydrates with `compare=52000` for an Edinburgh location
- **THEN** the take-home card shows their take-home at £52,000 using Scottish income tax bands

### Requirement: Estimated inputs are disclosed

When the role's pay figure used by a living-costs ratio has a regional `basis` other than `regional`, the affected cards MUST show the same "estimated" note used on the pay card.

#### Scenario: Estimated regional pay

- **WHEN** the role's regional pay basis is `regional-parent`
- **THEN** the rent burden and house-price cards show the estimated note

### Requirement: Pension on the visitor's take-home

The take-home card SHALL let a visitor enter an employee pension percentage (0–100, decimals allowed) and choose a method (salary sacrifice, net pay or relief at source, salary sacrifice by default). The visitor's own take-home, and the rent share worked out from it, MUST use the choices. The browser MUST remember both choices the way it remembers the student loan plan, and the card MUST still work when storage is unavailable. With relief at source and a relief claimable above zero, the card MUST say how much a year the visitor can claim back. The role-median take-home MUST stay pension-free and MUST NOT depend on these choices.

#### Scenario: Visitor adds a salary-sacrifice pension

- **WHEN** a visitor's UK page hydrates with `compare=65000`, the student loan set to Plan 1, and 5% entered
- **THEN** the card shows their take-home as £3,603 a month, and the role-median figure is unchanged

#### Scenario: Choice is remembered

- **WHEN** the visitor enters 5% and chooses net pay, then opens another UK result page
- **THEN** the card starts at 5% with net pay selected

#### Scenario: Relief-at-source note

- **WHEN** the visitor chooses relief at source at £65,000 with 5%
- **THEN** the card says they can claim about £650 a year back

#### Scenario: Invalid stored value

- **WHEN** the stored percentage is not a number between 0 and 100, or the stored method is unknown
- **THEN** the card starts at 0% and salary sacrifice
