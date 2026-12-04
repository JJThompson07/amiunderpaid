## ADDED Requirements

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
