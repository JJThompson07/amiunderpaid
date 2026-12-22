## MODIFIED Requirements

### Requirement: Consumer accounts, deletion and optional pay-data consent disclosures

While `consumerAccountsEnabled` is on, `/privacy-policy` MUST include consumer disclosures in every locale covering stored profile data, dated salary history entries (amount, date, source such as onboarding/settings/nudge/confirmation/backfill, and current role at the time, plus nudge dismissal state), pay-data consent, account deletion (`salary_history`, `saved_cvs`, `cv_versions`, and scores), CV stripping (`[Link]`) + Anthropic reading, and career profile versions (`cv_versions`, up to 10 versions, Base-depth scoring reads without personal or employer names on both uploaded and manual routes, plus stored scores/answers). Use `[JOSH_WORDING]` until approved.

#### Scenario: Visitor reads consumer account and deletion disclosures

- **WHEN** a visitor opens `/privacy-policy` with `consumerAccountsEnabled` `true`
- **THEN** the consumer accounts section explains stored profile data, dated salary history entries (including pre-existing account backfill and salary reminder dismissals), optional pay-data consent for future anonymised benchmarks, and account deletion permanently removing profile data, salary history, saved CVs, and confirmed career profile versions

#### Scenario: Visitor reads CV upload privacy disclosure while switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 7 explains immediate file deletion, personal-details stripping, saving the anonymised CV text, the user-given CV name, any employer names the user chose to hide from the AI, and AI read results (why, kept until deleted or account deleted, and how to delete), and AI reading of that anonymised text via Anthropic (with no model training on API data)
- **AND** Section 3 names Anthropic as a processor

#### Scenario: Switch off hides the consumer passages

- **WHEN** `consumerAccountsEnabled` is `false` and a visitor opens `/privacy-policy`
- **THEN** no consumer account, salary history, saved CV, CV reading, confirmed career profile, or Anthropic processor entry or `[JOSH_WORDING]` placeholder renders

#### Scenario: Visitor reads confirmed career profile privacy disclosure while switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 7 explains confirmed/manual career profile versions (`cv_versions`, up to 10 structured versions, never storing CV files), discloses that both uploaded and manual career profiles are sent without personal names or employer names to Anthropic for the Base-depth CV score read, and notes that resulting CV scores and answers are stored per version until deleted
