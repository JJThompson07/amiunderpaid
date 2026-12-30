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
- every processor that receives data: Google Cloud/Firebase, Vercel, Google Analytics (only with consent), Algolia, Reed, Jooble, Stripe (describing BenchmarkMyRole API plans when `consumerAccountsEnabled` is `false`, and also Am I Underpaid credit bundles when `consumerAccountsEnabled` is `true`, marked `[JOSH_WORDING: ...]`), Resend, Upstash, and—only while `consumerAccountsEnabled` is `true`—Anthropic (for AI CV reading and career-profile scoring reads without personal or employer names, with `[JOSH_WORDING]` copy until approved).

#### Scenario: Declining is described accurately

- **WHEN** a visitor reads the cookies section
- **THEN** it states that declining means no analytics cookies, no analytics requests and no visit count

#### Scenario: Anthropic appears as a processor only while the consumer switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 3 lists Anthropic among the processors for CV reading and career-profile scoring reads
- **AND** when `consumerAccountsEnabled` is `false`, Section 3 does not list Anthropic

#### Scenario: Consumer Stripe payments appear in processors only while the consumer switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 3 notes Stripe for both BenchmarkMyRole API plans and Am I Underpaid credit bundles
- **AND** when `consumerAccountsEnabled` is `false`, Section 3 describes Stripe for paid API plans only

### Requirement: Short-form copy agrees with the policy

The landing-page privacy note and the FAQ answers about data MUST NOT contradict the privacy policy, and MUST point to it.

#### Scenario: Landing privacy note

- **WHEN** the search form's privacy note renders
- **THEN** it says searches are kept anonymously and links to the privacy policy, instead of saying the data is used solely to generate results

### Requirement: The privacy policy lists storage a visitor asks for

The privacy policy MUST list, in every supported locale, each choice the site remembers in the browser because the visitor asked it to. That includes the student loan plan and the pension percentage and method on the living costs breakdown, and while `consumerAccountsEnabled` is `true`, the remembered view, layout, and filter choices on Define Your Path (never rendered when `consumerAccountsEnabled` is `false`), and it MUST say these are not used for tracking.

#### Scenario: Pension choice disclosed

- **WHEN** a visitor reads the privacy policy's browser storage section
- **THEN** it names the pension percentage and method alongside the student loan plan

#### Scenario: Define Your Path choices disclosed only when consumer switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor reads the privacy policy's browser storage section in `en-GB` or `en-US`
- **THEN** paragraph `4-accounts` names Define Your Path's remembered view, layout, and filter choices alongside living costs choices, dismissed offers, and sign-in session (replacing paragraph `4` so nothing is listed twice) and states they are not used for tracking
- **AND WHEN** `consumerAccountsEnabled` is `false`
- **THEN** it lists the living costs choices, dismissed offers, and sign-in session without Define Your Path wording or `[JOSH_WORDING]` placeholders

### Requirement: Consumer accounts, deletion and optional pay-data consent disclosures

While `consumerAccountsEnabled` is on, `/privacy-policy` MUST include consumer disclosures in every locale covering stored profile data (including work region, optional home region and `"I live where I work"` choice, optional student loan plan and pension percentage/payment method, any saved default AI depth, report display style preference, and optional `"Name on your PDFs"`), use of saved salary, home region, student loan plan, and pension settings, read on our server while signed in, for salary pages and job-advert comparisons (explicitly stating that saved salary, place, take-home settings, and comparisons are never sent to Reed or Jooble, never written into cached page HTML or URLs, and never added to analytics events), dated salary history entries, pay-data consent, account deletion (`path_unlocks` deleted alongside `homeLocation`, `salary_history`, `saved_cvs`, `cv_versions`, `credit_ledger`, `reports`, `public_report_links`, etc.), CV stripping (`[Link]`) + Anthropic reading, career profile versions, credits (`credits`, `credit_ledger`, `consumer_email_claims`), reports framework, and Define Your Path unlocks (`path_unlocks/{socCode}`: which job-group trees were unlocked, how, and the saved chosen path per tree, kept until the account is deleted and never shared with job boards or analytics). Use `[JOSH_WORDING: ...]` until approved.

**US accounts (10a, 10b, 10d & 10e):** While `consumerAccountsEnabled` is `true` and `usAccountsEnabled` is `true`, `/privacy-policy` (`app/pages/privacy-policy.vue`, `en-GB` and `en-US` in lockstep, using `[JOSH_WORDING: ...]` until approved) MUST also disclose US state privacy rights, FX fields, US take-home settings, non-sharing with public statistics sources, and gated `privacy-policy.consumers.us.tax`.

#### Scenario: Visitor reads consumer account and deletion disclosures

- **WHEN** a visitor opens `/privacy-policy` with `consumerAccountsEnabled` `true`
- **THEN** the consumer accounts section explains stored profile data (including default AI depth, report display style, and optional PDF name), dated salary history entries, optional pay-data consent, credit purchases/spends/ledger/receipts, the keyed-HMAC once-per-email record kept after deletion, and account deletion permanently removing profile data, unlocked career-path trees and chosen paths, home region, take-home settings, salary history, saved CVs, confirmed career profile versions, saved reports/public links, and remaining credits

#### Scenario: Visitor reads CV upload privacy disclosure while switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 7 explains immediate file deletion, personal-details stripping, saving the anonymised CV text, the user-given CV name, any employer names the user chose to hide from the AI, and AI read results, and AI reading of that anonymised text via Anthropic (with no model training on API data)
- **AND** Section 3 names Anthropic as a processor

#### Scenario: Switch off hides the consumer passages

- **WHEN** `consumerAccountsEnabled` is `false` and a visitor opens `/privacy-policy`
- **THEN** no consumer account, home region, take-home settings, salary history, credits, default AI depth, PDF name, saved reports, public links, once-per-email hash record, saved CV, CV reading, confirmed career profile, Define Your Path unlock/chosen path, or Anthropic processor entry or `[JOSH_WORDING]` placeholder renders

#### Scenario: Visitor reads confirmed career profile privacy disclosure while switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 7 explains confirmed/manual career profile versions (`cv_versions`, up to 10 structured versions, never storing CV files), discloses that both uploaded and manual career profiles are sent without personal names or employer names to Anthropic for the Base-depth CV score read, and notes that resulting CV scores and answers are stored per version until deleted

#### Scenario: Visitor reads reports, PDF name, and public link disclosures while switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 7 discloses stored reports, the optional `"Name on your PDFs"` setting (PDF-only, never sent to AI), and public links (headline results only, accessible to anyone with the link until turned off or deleted)

#### Scenario: Visitor reads Money and Place disclosures when consumer switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 7 discloses the work region, optional home region (`"I live where I work"`), optional student loan plan and pension settings, earlier salary entries, and their use, read on our server while signed in, for UK salary pages and job comparisons, noting permanent deletion with the account

#### Scenario: Privacy policy shows US rights, currency fields, and European Central Bank non-sharing when US switch is on

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are both `true` and a visitor opens `/privacy-policy`
- **THEN** the consumer privacy section discloses US accounts and US state privacy rights (including California), lists pay currency, paid amount, converted gross, exchange rate/date, second job group, filing status, and 401(k) %, explains that saved salary, places, and UK/US take-home settings are read on our server while signed in for UK and US salary pages and job-advert comparisons, and states that zero user data is sent to the European Central Bank, US Census Bureau, BLS, IRS, or state tax sources

#### Scenario: Privacy policy hides US-account disclosures when usAccountsEnabled is false

- **WHEN** `consumerAccountsEnabled` is `true` and `usAccountsEnabled` is `false`
- **THEN** `/privacy-policy` renders the UK consumer disclosures unchanged without any US-account, US take-home settings, or European Central Bank passages

#### Scenario: Billing-address sales tax line renders only when all three switches are on

- **WHEN** `consumerAccountsEnabled`, `usAccountsEnabled`, and `consumerCreditsTaxEnabled` are all `true` and a visitor opens `/privacy-policy`
- **THEN** `[data-testid="privacy-consumers-us-tax"]` renders, disclosing Stripe's billing-address collection for US sales tax and storage of tax charged
- **AND WHEN** `consumerCreditsTaxEnabled` is `false` (even with `consumerAccountsEnabled` and `usAccountsEnabled` `true`), or either `consumerAccountsEnabled` or `usAccountsEnabled` is `false`
- **THEN** `[data-testid="privacy-consumers-us-tax"]` does not render

#### Scenario: Privacy policy discloses saved career-path unlocks and chosen paths when switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 7 explains that unlocked Define Your Path job-group trees and any saved chosen path are kept with the account until deleted and are never sent to Reed, Jooble, or analytics
- **AND WHEN** `consumerAccountsEnabled` is `false`
- **THEN** no Define Your Path account disclosure or `[JOSH_WORDING]` placeholder renders
