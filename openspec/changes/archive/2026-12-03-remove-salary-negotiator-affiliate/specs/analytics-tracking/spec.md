## MODIFIED Requirements

### Requirement: Centralized Partner Slugs and Verdict Derivation

The system SHALL use stable partner slugs (`purple-cv`, `cv-library`) rather than localized display names, supported placements (`negotiation-grid`, `standalone-xl`, `toast`), and SHALL determine the salary verdict using a single-source calculation against the market baseline (`meanSalary || marketAverage`):

- If `userSalary <= 0` or the baseline (`meanSalary || marketAverage`) is `<= 0` or unavailable, verdict is `'unknown'`.
- The diff percent is rounded to a whole percent (capped at 100) exactly as `getRawDiffPercentage` does, so the verdict matches the one shown in the comparison cards.
- If `diffPercent < -2.5%`, verdict is `'underpaid'`.
- If `diffPercent > 2.5%`, verdict is `'overpaid'`.
- If within `[-2.5%, 2.5%]`, verdict is `'fair'`.

#### Scenario: Retired partner slug

- **WHEN** an affiliate event is tracked after The Salary Negotiator's programme ended
- **THEN** its `partner` is `purple-cv` or `cv-library`, never `salary-negotiator`.

#### Scenario: Deriving verdict with missing or non-positive salary data

- **WHEN** the user's salary or the market baseline is less than or equal to 0, or unavailable
- **THEN** the verdict is resolved as `'unknown'`.

#### Scenario: Deriving verdict for salary below market threshold

- **WHEN** the user's salary is more than 2.5% below the market baseline (diff percent < -2.5)
- **THEN** the verdict is resolved as `'underpaid'`.

#### Scenario: Deriving verdict for salary above market threshold

- **WHEN** the user's salary is more than 2.5% above the market baseline (diff percent > 2.5)
- **THEN** the verdict is resolved as `'overpaid'`.

#### Scenario: Deriving verdict for salary within market parity band

- **WHEN** the user's salary is within ±2.5% of the market baseline
- **THEN** the verdict is resolved as `'fair'`.

#### Scenario: Consistent verdict calculation across page placements

- **WHEN** verdict is evaluated for cards in the negotiation grid and the standalone card on the same page view
- **THEN** both placements calculate the verdict using the shared baseline (`meanSalary || marketAverage`), ensuring consistent verdict reporting across all placements.
