## MODIFIED Requirements

### Requirement: Seniority & Role-Hierarchy Guardrails

Titles are placed on a level ladder: junior → base → senior → lead → head → executive.

- **Base** is a title with no level word, or with "intermediate" or "mid".
- **Lead** includes manager, supervisor, controller and principal.
- **Head** includes director and partner.
- **Executive** includes chief, VP and C-suite titles.

A search with a junior, senior or lead level word MUST accept candidates at the same level and at the one level towards base, and MUST reject every other level. A head or executive search MUST accept only candidates at its own level. An explicit base search ("Intermediate …") accepts only base-level candidates. A search with no level word accepts any level. Role nouns (engineer, nurse, analyst, …) MUST NOT count as a level.

#### Scenario: Rejecting mid-level roles on an executive or head-level search

- **WHEN** a user searches for "Group Head of Finance"
- **AND** a candidate listing has the title "Group Financial Accountant" or "Finance Analyst"
- **THEN** the system SHALL identify the seniority mismatch and reject the listing from the dataset.

#### Scenario: Preserving qualified leadership variations

- **WHEN** a user searches for "Group Head of Finance"
- **AND** a candidate listing has the title "Head of Finance & Corporate Accounting" or "Director of Group Finance"
- **THEN** the system SHALL accept the listing as matching the leadership hierarchy.

#### Scenario: Junior search

- **WHEN** a user searches for "Junior Software Engineer"
- **THEN** "Junior Software Engineer", "Software Engineer" and "Intermediate Software Engineer" are accepted
- **AND** "Senior Software Engineer" and "Principal Software Engineer" are rejected

#### Scenario: Senior search

- **WHEN** a user searches for "Senior Software Engineer"
- **THEN** "Senior Software Engineer" and "Software Engineer" are accepted
- **AND** "Junior Software Engineer" and "Lead Software Engineer" are rejected

#### Scenario: Lead search

- **WHEN** a user searches for "Lead Software Engineer"
- **THEN** "Lead Software Engineer", "Principal Software Engineer" and "Senior Software Engineer" are accepted
- **AND** "Software Engineer" is rejected

#### Scenario: Intermediate search

- **WHEN** a user searches for "Intermediate Software Engineer"
- **THEN** "Intermediate Software Engineer" and "Software Engineer" are accepted
- **AND** "Junior Software Engineer" and "Senior Software Engineer" are rejected

#### Scenario: Base search

- **WHEN** a user searches for "Software Engineer"
- **THEN** listings at every level are accepted, as before
