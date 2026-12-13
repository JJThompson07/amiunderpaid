<!-- cspell:ignore hmac -->

## MODIFIED Requirements

### Requirement: The privacy policy states what is stored

The privacy policy MUST state, in every supported locale, that:

- each salary search is kept as an anonymous record (job title, location, salary if entered, filters, date) with no name, account, IP address or cookie id;
- daily visit counts are kept by city and country, only for visitors who accepted analytics;
- optional UK consumer accounts on amiunderpaid.co.uk keep an email address, a display name (no real name asked), country, annual salary, SOC-normalised job title, UK area/GSS code (no raw postcode), and optional pay-data consent choice;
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
- every processor that receives data: Google Cloud/Firebase, Vercel, Google Analytics (only with consent), Algolia, Reed, Jooble, Stripe, Resend (for account emails across both sites, including verification, password reset, and developer billing emails) and Upstash.

#### Scenario: Declining is described accurately

- **WHEN** a visitor reads the cookies section
- **THEN** it states that declining means no analytics cookies, no analytics requests and no visit count

#### Scenario: Resend processor description covers both sites

- **WHEN** a visitor reads the processors section for Resend
- **THEN** it states that Resend sends account emails across both Am I Underpaid and BenchmarkMyRole (not developer billing emails alone)

## ADDED Requirements

### Requirement: Consumer accounts, deletion and optional pay-data consent disclosures

The privacy policy MUST include a consumer accounts section in every supported locale stating:

- what consumer account data is stored and why, and that no real name is required;
- how the optional pay-data consent (`"Add my anonymised data to help others check their pay."`) works, that consented data is reserved for future anonymised, aggregated benchmarks and is not yet shown on the website or served by the BenchmarkMyRole API, and how to change consent in settings;
- how UK GDPR account deletion removes consumer profile data, preserves the shared Firebase login when a developer account or admin role is attached, and retains a non-reversible one-way HMAC-SHA256 fingerprint of a verified email with perk-claim flags solely to prevent duplicate sign-up promos.

All new personal-data passages MUST be drafted via `[JOSH_WORDING]` placeholders during implementation and reviewed by someone qualified before the consumer accounts switch is enabled in production.

#### Scenario: Visitor reads consumer account and deletion disclosures

- **WHEN** a visitor opens `/privacy-policy`
- **THEN** the consumer accounts section explains stored profile data, optional pay-data consent for future anonymised benchmarks, and account deletion including the retained email fingerprint for promo eligibility
