## MODIFIED Requirements

### Requirement: Data-driven Affiliate Offer Ordering by Verdict and Country

The system SHALL organize affiliate offers through a centralized registry that filters offers by user country and orders them by relevance to the user's salary verdict (`'underpaid'`, `'fair'`, `'overpaid'`, or `'unknown'`), placing the lead offer first in the negotiation section. The registry SHALL NOT include The Salary Negotiator, whose affiliate programme has ended.

#### Scenario: Underpaid user viewing negotiation grid

- **WHEN** an underpaid UK user (`country === 'UK'` and `verdict === 'underpaid'`) views the negotiation section
- **THEN** CV-Library is presented as the lead offer first in the grid, followed by PurpleCV.

#### Scenario: Unknown verdict UK user viewing negotiation grid

- **WHEN** a UK user whose verdict is unknown (`verdict === 'unknown'`) views the negotiation section
- **THEN** CV-Library is presented as the lead offer first in the grid, followed by PurpleCV.

#### Scenario: Fairly paid UK user viewing negotiation grid

- **WHEN** a fairly paid UK user (`country === 'UK'` and `verdict === 'fair'`) views the negotiation section
- **THEN** PurpleCV is presented as the lead offer first in the grid, followed by CV-Library.

#### Scenario: Overpaid UK user viewing negotiation grid

- **WHEN** an overpaid UK user (`country === 'UK'` and `verdict === 'overpaid'`) views the negotiation section
- **THEN** PurpleCV is presented as the lead offer first in the grid, followed by CV-Library.

#### Scenario: US user viewing negotiation grid

- **WHEN** a US user (`country === 'USA'`) views the negotiation section
- **THEN** PurpleCV and CV-Library are filtered out, and the grid presents only the custom email script.

#### Scenario: No offer toast without an offer

- **WHEN** a US user's salary results finish loading
- **THEN** no affiliate offer toast is scheduled or displayed, because no offer serves their country.

#### Scenario: Standalone desktop card slot removed

- **WHEN** an XL desktop user in the UK views the salary results page
- **THEN** no standalone CV-Library card is rendered above the negotiation grid, and CV-Library only appears within the grid.

## REMOVED Requirements

### Requirement: Comprehensive Verdict-Specific Toast Messaging

**Reason**: Its scenarios describe The Salary Negotiator's toast copy, and that partner's affiliate programme has ended.

**Migration**: Replaced by "Verdict-Specific Toast Messaging per Offered Partner", which keeps the PurpleCV copy and adds CV-Library's as lead offer.

## ADDED Requirements

### Requirement: Verdict-Specific Toast Messaging per Offered Partner

The system SHALL define toast headline and description copy for every supported partner and verdict combination so that every valid (country, verdict) search resolves to complete localization keys in both `en-GB` and `en-US`.

#### Scenario: Underpaid CV-Library toast copy

- **WHEN** CV-Library is shown to an underpaid UK user (`verdict === 'underpaid'`)
- **THEN** the toast copy focuses on finding a better-paid role by registering a CV so employers come to the user.

#### Scenario: Unknown verdict CV-Library toast copy

- **WHEN** CV-Library is shown to a UK user whose verdict is unknown (`verdict === 'unknown'`)
- **THEN** the toast copy focuses on discovering what employers will pay by registering a CV.

#### Scenario: Fair salary PurpleCV toast copy

- **WHEN** PurpleCV is shown to a fairly paid UK user (`verdict === 'fair'`)
- **THEN** the toast copy focuses on professional CV review and interview readiness.

#### Scenario: Overpaid salary PurpleCV toast copy

- **WHEN** PurpleCV is shown to an overpaid UK user (`verdict === 'overpaid'`)
- **THEN** the toast copy focuses on executive positioning, leadership storytelling, and next-level career progression.
