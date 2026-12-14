## MODIFIED Requirements

### Requirement: The privacy policy states what is stored

The privacy policy MUST state, in every supported locale, that:

- each salary search is kept as an anonymous record (job title, location, salary if entered, filters, date) with no name, account, IP address or cookie id;
- daily visit counts are kept by city and country, only for visitors who accepted analytics;
- while `consumerAccountsEnabled` is on, that optional UK consumer accounts on amiunderpaid.co.uk keep an email address, a display name (no real name asked), country, annual salary, SOC-normalised job title, UK area/GSS code (no raw postcode), and optional pay-data consent choice;
- developer accounts on benchmarkmyrole.com keep an email address, plan, usage counts and billing records.

#### Scenario: A visitor reads what happens to their search

- **WHEN** a visitor opens `/privacy-policy`
- **THEN** the page states that searches are kept as anonymous records and lists the fields kept
- **AND** it does not state that entered data is used solely to generate results

## ADDED Requirements

### Requirement: Consumer accounts, deletion and optional pay-data consent disclosures

While `consumerAccountsEnabled` is on, the privacy policy MUST include a consumer accounts section in every supported locale stating:

- what consumer account data is stored and why, and that no real name is required;
- how the optional pay-data consent (`"Add my anonymised data to help others check their pay."`) works, that consented data is reserved for future anonymised, aggregated benchmarks and is not yet shown on the website or served by the BenchmarkMyRole API, and how to change consent in settings;
- how UK GDPR account deletion removes all consumer profile data, and preserves the shared Firebase login only when a developer account or admin role is attached.

While the switch is off, none of these consumer passages render, so the live policy never shows draft text. All new personal-data passages MUST be drafted via `[JOSH_WORDING]` placeholders during implementation and reviewed by someone qualified before the consumer accounts switch is enabled in production.

#### Scenario: Visitor reads consumer account and deletion disclosures

- **WHEN** a visitor opens `/privacy-policy`
- **THEN** the consumer accounts section explains stored profile data, optional pay-data consent for future anonymised benchmarks, and account deletion

#### Scenario: Switch off hides the consumer passages

- **WHEN** `consumerAccountsEnabled` is `false` and a visitor opens `/privacy-policy`
- **THEN** no consumer account passage or `[JOSH_WORDING]` placeholder renders
