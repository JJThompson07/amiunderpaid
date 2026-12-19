# privacy-disclosures Specification

## Purpose

What the privacy policy, landing-page privacy note and FAQ must tell visitors and developers about the data both sites keep, the cookies and browser storage they use, and the processors they rely on.

## Requirements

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

### Requirement: The privacy policy lists cookies, storage and processors

The privacy policy MUST list:

- the analytics cookies set only after Accept;
- the consent cookie;
- the browser storage the site uses after Accept;
- every processor that receives data: Google Cloud/Firebase, Vercel, Google Analytics (only with consent), Algolia, Reed, Jooble, Stripe, Resend, Upstash, and—only while `consumerAccountsEnabled` is `true`—Anthropic (for AI CV reading, with `[JOSH_WORDING]` copy until approved).

#### Scenario: Declining is described accurately

- **WHEN** a visitor reads the cookies section
- **THEN** it states that declining means no analytics cookies, no analytics requests and no visit count

#### Scenario: Anthropic appears as a processor only while the consumer switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 3 lists Anthropic among the processors
- **AND** when `consumerAccountsEnabled` is `false`, Section 3 does not list Anthropic

### Requirement: Short-form copy agrees with the policy

The landing-page privacy note and the FAQ answers about data MUST NOT contradict the privacy policy, and MUST point to it.

#### Scenario: Landing privacy note

- **WHEN** the search form's privacy note renders
- **THEN** it says searches are kept anonymously and links to the privacy policy, instead of saying the data is used solely to generate results

### Requirement: The privacy policy lists storage a visitor asks for

The privacy policy MUST list, in every supported locale, each choice the site remembers in the browser because the visitor asked it to. That includes the student loan plan and the pension percentage and method on the living costs breakdown, and it MUST say these are not used for tracking.

#### Scenario: Pension choice disclosed

- **WHEN** a visitor reads the privacy policy's browser storage section
- **THEN** it names the pension percentage and method alongside the student loan plan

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
