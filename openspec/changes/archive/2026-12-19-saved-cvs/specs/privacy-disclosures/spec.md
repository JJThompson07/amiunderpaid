## MODIFIED Requirements

### Requirement: Consumer accounts, deletion and optional pay-data consent disclosures

While `consumerAccountsEnabled` is on, the privacy policy MUST include a consumer accounts section in every supported locale stating:

- what consumer account data is stored and why, and that no real name is required;
- how the optional pay-data consent (`"Add my anonymised data to help others check their pay."`) works, that consented data is reserved for future anonymised, aggregated benchmarks and is not yet shown on the website or served by the BenchmarkMyRole API, and how to change consent in settings;
- how UK GDPR account deletion removes all consumer profile data and all saved CVs (and their AI read results), and preserves the shared Firebase login only when a developer account or admin role is attached;
- how uploaded Word/PDF CVs are processed in memory and deleted immediately after text extraction (never stored as files), that personal details are stripped before saving or sending to Anthropic (and that Anthropic does not train models on API data), and—when the user chooses to save a CV—what is kept (the anonymised CV text, the name the user gives it, the employer names the user chose to hide from the AI (so they can be put back in the read results), and any AI read results, which include those employer names), why (so the user can reopen saved CVs and use their chosen CV in account features without re-uploading), how long (until the user deletes the CV or deletes their account), and how to delete it (from Your CVs at any time, or by deleting the account).

While the switch is off, none of these consumer passages render, so the live policy never shows draft text. All new personal-data passages MUST be drafted via `[JOSH_WORDING]` placeholders during implementation and reviewed by someone qualified before the consumer accounts switch is enabled in production.

#### Scenario: Visitor reads consumer account and deletion disclosures

- **WHEN** a visitor opens `/privacy-policy`
- **THEN** the consumer accounts section explains stored profile data, optional pay-data consent for future anonymised benchmarks, and account deletion removing profile data and saved CVs

#### Scenario: Visitor reads CV upload privacy disclosure while switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 7 explains immediate file deletion, personal-details stripping, saving the anonymised CV text, the user-given CV name, any employer names the user chose to hide from the AI, and AI read results (why, kept until deleted or account deleted, and how to delete), and AI reading of that anonymised text via Anthropic (with no model training on API data)
- **AND** Section 3 names Anthropic as a processor

#### Scenario: Switch off hides the consumer passages

- **WHEN** `consumerAccountsEnabled` is `false` and a visitor opens `/privacy-policy`
- **THEN** no consumer account, saved CV, CV reading, or Anthropic processor entry or `[JOSH_WORDING]` placeholder renders
