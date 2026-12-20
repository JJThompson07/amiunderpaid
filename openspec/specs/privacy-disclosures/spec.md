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
