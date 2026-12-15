## MODIFIED Requirements

### Requirement: Consumer accounts, deletion and optional pay-data consent disclosures

While `consumerAccountsEnabled` is on, the privacy policy MUST include a consumer accounts section in every supported locale stating:

- what consumer account data is stored and why, and that no real name is required;
- how the optional pay-data consent (`"Add my anonymised data to help others check their pay."`) works, that consented data is reserved for future anonymised, aggregated benchmarks and is not yet shown on the website or served by the BenchmarkMyRole API, and how to change consent in settings;
- how UK GDPR account deletion removes all consumer profile data, and preserves the shared Firebase login only when a developer account or admin role is attached;
- how uploaded Word/PDF CVs are processed in memory and deleted immediately after text extraction (never stored as files), that personal details are stripped before saving anonymised text and any chosen employer-name mapping in the user's account, and that deleting the account removes them too. Naming the AI provider as a processor remains deferred to sub-phase 2b once the AI model and provider are chosen.

While the switch is off, none of these consumer passages render, so the live policy never shows draft text. All new personal-data passages MUST be drafted via `[JOSH_WORDING]` placeholders during implementation and reviewed by someone qualified before the consumer accounts switch is enabled in production.

#### Scenario: Visitor reads consumer account and deletion disclosures

- **WHEN** a visitor opens `/privacy-policy`
- **THEN** the consumer accounts section explains stored profile data, optional pay-data consent for future anonymised benchmarks, and account deletion

#### Scenario: Visitor reads CV upload privacy disclosure while switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 7 explains that uploaded CV files are deleted immediately after text extraction, personal details are stripped, and account deletion removes any saved CV data
- **AND** Section 3 (processors) does not yet name an AI provider

#### Scenario: Switch off hides the consumer passages

- **WHEN** `consumerAccountsEnabled` is `false` and a visitor opens `/privacy-policy`
- **THEN** no consumer account or CV upload passage or `[JOSH_WORDING]` placeholder renders
