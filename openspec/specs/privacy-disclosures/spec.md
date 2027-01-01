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
- every processor that receives data: Google Cloud/Firebase, Vercel, Google Analytics (only with consent), Algolia, Reed, Jooble, Stripe (describing BenchmarkMyRole API plans when `consumerAccountsEnabled` is `false`, and also Am I Underpaid credit bundles when `consumerAccountsEnabled` is `true`, marked `[JOSH_WORDING: ...]`), Resend, Upstash, and—only while `consumerAccountsEnabled` is `true`—Anthropic (for AI CV reading, career-profile scoring reads, Define Your Path career-plan dives, and Define Your Path detailed path comparisons without personal or employer names, with `[JOSH_WORDING]` copy until approved).

#### Scenario: Declining is described accurately

- **WHEN** a visitor reads the cookies section
- **THEN** it states that declining means no analytics cookies, no analytics requests and no visit count

#### Scenario: Anthropic appears as a processor only while the consumer switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 3 lists Anthropic among the processors for CV reading, career-profile scoring reads, career-plan dives, and detailed path comparisons without personal or employer names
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
- **THEN** one paragraph names the view, layout, and filter choices on Define Your Path alongside the living costs choices, dismissed offers and sign-in session (replacing the paragraph shown when the switch is off, so nothing is listed twice), and states they are not used for tracking
- **AND WHEN** `consumerAccountsEnabled` is `false`
- **THEN** it lists the living costs choices, dismissed offers, and sign-in session without Define Your Path wording or `[JOSH_WORDING]` placeholders

### Requirement: Consumer accounts, deletion and optional pay-data consent disclosures

While `consumerAccountsEnabled` is on, `/privacy-policy` MUST include consumer disclosures in every locale covering stored profile data (including work region, optional home region and `"I live where I work"` choice, optional student loan plan and pension percentage/payment method, any saved default AI depth, report display style preference, and optional `"Name on your PDFs"`), use of saved salary, home region, student loan plan, and pension settings, read on our server while signed in, for salary pages and job-advert comparisons (explicitly stating that saved salary, place, take-home settings, and comparisons are never sent to Reed or Jooble, never written into cached page HTML or URLs, and never added to analytics events), dated salary history entries (amount, date, source such as onboarding/settings/nudge/confirmation/backfill/previous, and current role at the time, plus nudge dismissal state), pay-data consent, account deletion (`homeLocation`, `homeLocationGss`, `liveWhereYouWork`, `studentLoan`, `pensionPct`, `pensionMethod`, `filingStatus`, `retirement401kPct`, `salary_history`, `saved_cvs`, `cv_versions`, `credit_ledger`, `reports`, `public_report_links`, `path_unlocks` including kept paths, bought path plans/versions, and bought detailed path comparisons/versions, `path_dive_jobs`, `defaultAiDepth`, `reportStyle`, `pdfName`, and scores), CV stripping (`[Link]`) + Anthropic reading, career profile versions (`cv_versions`, up to 10 versions, Base-depth scoring reads without personal or employer names on both uploaded and manual routes, plus stored scores/answers), the credits system (credit balance, `credit_ledger` entries including welcome credits, bundle purchases with Stripe payment/refund references, spends with what was paid for, depth, saved CV/item, and date, refunds, and goodwill grants, Resend receipt emails, non-refundable deletion of remaining credits with Stripe retaining payment records, and the keyed-HMAC once-per-email record `consumer_email_claims` retained after account deletion without storing the email address), Define Your Path unlocks (`path_unlocks/{socCode}`: which job-group trees were unlocked, how, the saved chosen path per tree, any paths you chose to keep up to 5 free per tree, any path plans `"How do I get here?"` you bought—including how many moves you chose to plan, your initial version, any paid rewrites, any extensions you later added, your favourite, and active job status—automatically kept outside the 5-path limit, sent to Anthropic without your name, employers, or salary, kept until the account is deleted, and never shared with job boards or analytics, and any detailed path comparisons you bought—which two paths were compared, the comparison summaries and their versions including any paid rewrites and your favourite, whether each used your career profile, and what you paid—with both paths automatically kept outside the 5-path limit, sent to Anthropic without your name, employers, or salary, kept until the account is deleted, and never sent to job sites or analytics), and the report framework:

- stored reports (`reports`, pointing at the career profile version for CV score, pointing at `path_unlocks/{socCode}` for Define Your Path—including your chosen path's favourite plan on screen and in downloaded PDFs, and your detailed path comparisons on the report page only—and keeping versions when paid tools ship, until the report or account is deleted);
- optional `"Name on your PDFs"` (printed only on downloaded PDFs, never shown on share images or public links, never sent to the AI, and deleted with the account);
- share images and public report links (off by default; when turned on, anyone with the link can open it while signed out; displays only headline results—score, area bars, and date for CV score, and the chosen path's route (official job-group names), rating, and the end job's official national typical pay for Define Your Path by default unless the user turns typical pay off—plus display name only if `"Show my name"` is ticked; never shows CV details, tips, job title, skill gaps, kept paths, path plans or how many moves are planned, detailed path comparisons, the user's own pay or pay gain, or the PDF name; stays active until turned off, the report is deleted, or the account is deleted).

Use `[JOSH_WORDING: ...]` until approved.

**US accounts (10a, 10b, 10d & 10e):** While `consumerAccountsEnabled` is `true` and `usAccountsEnabled` is `true`, `/privacy-policy` (`app/pages/privacy-policy.vue`, `en-GB` and `en-US` in lockstep, using `[JOSH_WORDING: ...]` until approved) MUST also disclose:

- Consumer accounts cover both UK (`www.amiunderpaid.co.uk`) and US (`www.amiunderpaid.com`) users, alongside **US state privacy rights** (such as California residents' rights to know/access, delete, and correct personal data, and that we do not sell or share personal information).
- The new stored fields on `consumer_accounts/{uid}` and `salary_history`: `"Paid in"` currency (`payCurrency`), amount as paid (`paidSalary`), converted home-currency gross (`salary`), exchange rate and date used (`salaryConversion` and per-entry FX metadata), the second matched job group (`homeSocCode` / `homeMatchedRole`) when working and living in different countries, and US take-home settings (`filingStatus` and `retirement401kPct`) for US residents, all permanently deleted with the account, and used on our server for `"How far your pay goes"`, `"Where your job goes furthest"`, salary pages (UK and US), and job-advert comparisons (including converting adverts in the other currency at today's European Central Bank rate, while never sending saved details to Reed or Jooble, never putting them in cached pages or links, and never tracking them).
- The exchange-rate and official statistics sources (European Central Bank euro reference rates, US Census Bureau ACS, BLS CPI, IRS, and state tax sources), explicitly stating that **no user or personal data is sent** to any of these sources (only public daily/periodic statistics are fetched on our server).
- **Gated US sales tax billing-address disclosure (`privacy-policy.consumers.us.tax`):** Shown **only** when `consumerCreditsTaxActive` is `true` (`consumerAccountsEnabled && usAccountsEnabled && consumerCreditsTaxEnabled`), stating that when buying credits in US dollars while US sales tax is turned on, Stripe collects the billing address (country and ZIP code) at checkout to calculate sales tax, and Am I Underpaid records any tax charged with the purchase and receipt.

When `usAccountsEnabled` is `false`, `/privacy-policy` MUST NOT render any US-account, US-state-privacy, FX-field, US take-home setting, or European Central Bank / Census / BLS-CPI / IRS copy or `[JOSH_WORDING]` placeholders (and Section 7 `body.11` keeps UK-only wording). When `consumerCreditsTaxEnabled` is `false` (or either `consumerAccountsEnabled` or `usAccountsEnabled` is `false`), `/privacy-policy` MUST NOT render `privacy-consumers-us-tax` or any billing-address sales tax wording.

#### Scenario: Visitor reads consumer account and deletion disclosures

- **WHEN** a visitor opens `/privacy-policy` with `consumerAccountsEnabled` `true`
- **THEN** the consumer accounts section explains stored profile data (including default AI depth, report display style, and optional PDF name), dated salary history entries (including pre-existing account backfill, previous salaries, and salary reminder dismissals), optional pay-data consent for future anonymised benchmarks, credit purchases/spends/ledger/receipts, the keyed-HMAC once-per-email record kept after deletion, and account deletion permanently removing profile data, unlocked career-path trees, chosen paths, kept paths, bought path plans and versions, bought detailed path comparisons and versions, home region, take-home settings, salary history, saved CVs, confirmed career profile versions, saved reports/public links, and remaining credits

#### Scenario: Visitor reads CV upload privacy disclosure while switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 7 explains immediate file deletion, personal-details stripping, saving the anonymised CV text, the user-given CV name, any employer names the user chose to hide from the AI, and AI read results (why, kept until deleted or account deleted, and how to delete), and AI reading of that anonymised text via Anthropic (with no model training on API data)
- **AND** Section 3 names Anthropic as a processor

#### Scenario: Switch off hides the consumer passages

- **WHEN** `consumerAccountsEnabled` is `false` and a visitor opens `/privacy-policy`
- **THEN** no consumer account, home region, take-home settings, salary history, credits, default AI depth, PDF name, saved reports, public links, once-per-email hash record, saved CV, CV reading, confirmed career profile, Define Your Path unlock/chosen/kept paths/path plans/path comparisons, or Anthropic processor entry or `[JOSH_WORDING]` placeholder renders

#### Scenario: Visitor reads confirmed career profile privacy disclosure while switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 7 explains confirmed/manual career profile versions (`cv_versions`, up to 10 structured versions, never storing CV files), discloses that both uploaded and manual career profiles are sent without personal names or employer names to Anthropic for the Base-depth CV score read, and notes that resulting CV scores and answers are stored per version until deleted

#### Scenario: Visitor reads reports, PDF name, and public link disclosures while switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 7 discloses stored reports (including Define Your Path reports, the chosen path's favourite plan on screen and in PDFs, and detailed path comparisons on the report page only), the optional `"Name on your PDFs"` setting (PDF-only, never sent to AI), and what share images and public links display for CV score and Define Your Path (never any path plan, how many moves are planned, or detailed path comparisons, accessible to anyone with the link until turned off or deleted)

#### Scenario: Visitor reads Money and Place disclosures when consumer switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy`
- **THEN** Section 7 discloses the work region, optional home region (`"I live where I work"`), optional student loan plan and pension settings, earlier salary entries, and their use, read on our server while signed in, for UK salary pages and job comparisons (stating saved salary, region, and take-home settings are never shared with Reed or Jooble, cached publicly, or tracked), noting permanent deletion with the account

#### Scenario: Privacy policy shows US rights, currency fields, and European Central Bank non-sharing when US switch is on

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are both `true` and a visitor opens `/privacy-policy`
- **THEN** the consumer privacy section discloses US accounts and US state privacy rights (including California), lists pay currency, paid amount, converted gross, exchange rate/date, second job group, filing status, and 401(k) %, explains that saved salary, places, and UK/US take-home settings are read on our server while signed in for UK and US salary pages and job-advert comparisons (including ECB conversion for other-country adverts, never shared with job sites, cached, put in links, or tracked), and states that zero user data is sent to the European Central Bank, US Census Bureau, BLS, IRS, or state tax sources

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
- **THEN** Section 7 explains that unlocked Define Your Path job-group trees, any saved chosen path, any paths you chose to keep, any career path plans (`"How do I get here?"`, including how many moves you chose to plan, your initial plan, any rewrites you paid for, any extensions, and your favourite), and any detailed path comparisons (the two paths, the summaries and their versions including paid rewrites and your favourite, whether each used your career profile, and what you paid, sent to Anthropic without your name, employers, or salary, keeping both paths outside the 5) are kept with the account until deleted and are never sent to Reed, Jooble, or analytics
- **AND WHEN** `consumerAccountsEnabled` is `false`
- **THEN** no Define Your Path account disclosure or `[JOSH_WORDING]` placeholder renders

### Requirement: Anonymous AI and tool usage figures disclosure

While `consumerAccountsEnabled` is `true`, `/privacy-policy` MUST include a paragraph in Section 7 (`privacy-policy.consumers.body.13` in both `en-GB` and `en-US`, marked `[JOSH_WORDING: ...]` until approved) stating that anonymous usage figures are kept for AI requests and credit-charged tools (which tool was used, the AI model and depth, how many moves a path plan covered, token counts, estimated cost, how long it took, whether it worked, credits charged, whether they were free or bought credits, country, and the month it happened), and explicitly stating that no CV text, name, email address, or user id is stored in those figures so they cannot be linked back to a person. When `consumerAccountsEnabled` is `false`, this disclosure MUST NOT render.

#### Scenario: Privacy policy discloses anonymous AI usage figures when consumer switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy` in `en-GB` or `en-US`
- **THEN** Section 7 discloses anonymous AI and tool usage figures (including path plan move counts) with no CV text, name, email, or user id and only the month as timing
- **AND WHEN** `consumerAccountsEnabled` is `false`
- **THEN** no AI usage figure disclosure or `[JOSH_WORDING]` placeholder renders
