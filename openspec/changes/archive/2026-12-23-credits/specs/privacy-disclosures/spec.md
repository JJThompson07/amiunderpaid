<!-- cspell:ignore mockups testid testids unscored hmac -->

## MODIFIED Requirements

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

### Requirement: Consumer accounts, deletion and optional pay-data consent disclosures

While `consumerAccountsEnabled` is on, `/privacy-policy` MUST include consumer disclosures in every locale covering stored profile data, dated salary history entries (amount, date, source such as onboarding/settings/nudge/confirmation/backfill, and current role at the time, plus nudge dismissal state), pay-data consent, account deletion (`salary_history`, `saved_cvs`, `cv_versions`, `credit_ledger`, and scores), CV stripping (`[Link]`) + Anthropic reading, career profile versions (`cv_versions`, up to 10 versions, Base-depth scoring reads without personal or employer names on both uploaded and manual routes, plus stored scores/answers), and the credits system (credit balance, `credit_ledger` entries with Stripe payment/refund references, Resend receipt emails, non-refundable deletion of remaining credits with Stripe retaining payment records, and the keyed-HMAC once-per-email record `consumer_email_claims` retained after account deletion without storing the email address). Use `[JOSH_WORDING: ...]` until approved.

#### Scenario: Visitor reads consumer account and deletion disclosures

- **WHEN** a visitor opens `/privacy-policy` with `consumerAccountsEnabled` `true`
- **THEN** the consumer accounts section explains stored profile data, dated salary history entries (including pre-existing account backfill and salary reminder dismissals), optional pay-data consent for future anonymised benchmarks, credit purchases/ledger/receipts, the keyed-HMAC once-per-email record kept after deletion, and account deletion permanently removing profile data, salary history, saved CVs, confirmed career profile versions, and remaining credits

#### Scenario: Visitor reads CV upload privacy disclosure while switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 7 explains immediate file deletion, personal-details stripping, saving the anonymised CV text, the user-given CV name, any employer names the user chose to hide from the AI, and AI read results (why, kept until deleted or account deleted, and how to delete), and AI reading of that anonymised text via Anthropic (with no model training on API data)
- **AND** Section 3 names Anthropic as a processor

#### Scenario: Switch off hides the consumer passages

- **WHEN** `consumerAccountsEnabled` is `false` and a visitor opens `/privacy-policy`
- **THEN** no consumer account, salary history, credits, once-per-email hash record, saved CV, CV reading, confirmed career profile, or Anthropic processor entry or `[JOSH_WORDING]` placeholder renders

#### Scenario: Visitor reads confirmed career profile privacy disclosure while switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 7 explains confirmed/manual career profile versions (`cv_versions`, up to 10 structured versions, never storing CV files), discloses that both uploaded and manual career profiles are sent without personal names or employer names to Anthropic for the Base-depth CV score read, and notes that resulting CV scores and answers are stored per version until deleted
