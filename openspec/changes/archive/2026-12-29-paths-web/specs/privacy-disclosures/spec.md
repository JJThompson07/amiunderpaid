## MODIFIED Requirements

### Requirement: The privacy policy lists storage a visitor asks for

The privacy policy MUST list, in every supported locale, each choice the site remembers in the browser because the visitor asked it to. That includes the student loan plan and the pension percentage and method on the living costs breakdown, and while `consumerAccountsEnabled` is `true`, the remembered view and layout choices on Define Your Path (never rendered when `consumerAccountsEnabled` is `false`), and it MUST say these are not used for tracking.

#### Scenario: Pension choice disclosed

- **WHEN** a visitor reads the privacy policy's browser storage section
- **THEN** it names the pension percentage and method alongside the student loan plan

#### Scenario: Define Your Path choices disclosed only when consumer switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor reads the privacy policy's browser storage section in `en-GB` or `en-US`
- **THEN** one paragraph names the view and layout choices on Define Your Path alongside the living costs choices, dismissed offers and sign-in session (replacing the paragraph shown when the switch is off, so nothing is listed twice), and states they are not used for tracking
- **AND WHEN** `consumerAccountsEnabled` is `false`
- **THEN** it lists the living costs choices, dismissed offers, and sign-in session without Define Your Path wording or `[JOSH_WORDING]` placeholders
