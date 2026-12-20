## MODIFIED Requirements

### Requirement: Consumer accounts, deletion and optional pay-data consent disclosures

While `consumerAccountsEnabled` is on, the privacy policy MUST include a consumer accounts section in every supported locale explaining stored profile data, optional pay-data consent, UK GDPR account deletion (removing profile data, saved CVs, and confirmed career profile versions), immediate CV file deletion + personal-details stripping + saved CVs + Anthropic processing, and confirmed/manual career profile versions (`cv_versions`, up to 10 structured versions, never storing CV files, sending nothing to Anthropic on manual entry, and matching Josh's confirmed employer-names decision without promising unbuilt stripping behaviour). New wording MUST use `[JOSH_WORDING]` placeholders until approved and stay hidden when the switch is off.

#### Scenario: Visitor reads consumer account and deletion disclosures

- **WHEN** a visitor opens `/privacy-policy`
- **THEN** the consumer accounts section explains stored profile data, optional pay-data consent for future anonymised benchmarks, and account deletion removing profile data, saved CVs, and confirmed career profile versions

#### Scenario: Visitor reads CV upload privacy disclosure while switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 7 explains immediate file deletion, personal-details stripping, saving the anonymised CV text, the user-given CV name, any employer names the user chose to hide from the AI, and AI read results (why, kept until deleted or account deleted, and how to delete), and AI reading of that anonymised text via Anthropic (with no model training on API data)
- **AND** Section 3 names Anthropic as a processor

#### Scenario: Switch off hides the consumer passages

- **WHEN** `consumerAccountsEnabled` is `false` and a visitor opens `/privacy-policy`
- **THEN** no consumer account, saved CV, CV reading, confirmed career profile, or Anthropic processor entry or `[JOSH_WORDING]` placeholder renders

#### Scenario: Visitor reads confirmed career profile privacy disclosure while switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 7 explains confirmed/manual career profile versions (`cv_versions`, up to 10 structured versions, never storing CV files, sending nothing to Anthropic for manual entry, and reflecting the confirmed employer-names rule without promising unbuilt stripping)
