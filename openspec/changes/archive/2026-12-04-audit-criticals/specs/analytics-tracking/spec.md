## MODIFIED Requirements

### Requirement: Session Tracking on Mount

The system SHALL track a visitor session at most once per day, and only for a visitor who has accepted analytics. Without consent the system MUST NOT write the session marker to browser storage or call `/api/analytics/session`.

#### Scenario: Client connects

- **WHEN** the application mounts on the client, is not in development mode, and analytics consent is `granted`
- **THEN** it checks local storage to ensure a session hasn't been logged today, and if not, logs it to `/api/analytics/session`

#### Scenario: Visitor has not accepted

- **WHEN** the application mounts and analytics consent is unanswered or `denied`
- **THEN** no session marker is written and `/api/analytics/session` is not called

#### Scenario: Visitor accepts during the visit

- **WHEN** a visitor clicks Accept on the cookie banner
- **THEN** the session is logged for that day, once

## ADDED Requirements

### Requirement: Google Analytics loads only after consent

The site MUST NOT load the Google tag, set Google Analytics cookies or send any Google Analytics event until analytics consent is `granted`. This applies on both amiunderpaid domains and on benchmarkmyrole.com.

#### Scenario: Before the banner is answered

- **WHEN** a new visitor loads any page and navigates within the site without answering the banner
- **THEN** no request is made to `googletagmanager.com` or `google-analytics.com`

#### Scenario: After Decline

- **WHEN** a visitor clicks Decline and keeps navigating
- **THEN** no request is made to `googletagmanager.com` or `google-analytics.com`

#### Scenario: After Accept

- **WHEN** a visitor clicks Accept, or returns with consent already `granted`
- **THEN** the Google tag initialises and page navigation events are sent

### Requirement: Analytics events carry no salary or query string

Analytics events MUST NOT include the visitor's salary or a page's query string. Page navigation events MUST send only the path.

#### Scenario: Results page with a compared salary

- **WHEN** a consenting visitor opens a results page with `?compare=41000`
- **THEN** the navigation event's page is the path without `?compare=41000`

#### Scenario: Search event

- **WHEN** a consenting visitor runs a search with a salary entered
- **THEN** the `search` event has no salary field
