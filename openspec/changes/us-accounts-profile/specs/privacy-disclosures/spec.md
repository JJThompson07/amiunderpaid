<!-- cspell:ignore amiunderpaid XUDLUSS ccpa cpra payCurrency paidSalary homeSocCode salaryConversion -->

# privacy-disclosures Specification (Delta)

## MODIFIED Requirements

### Requirement: Consumer accounts, US state privacy rights, currency fields, and exchange-rate disclosures

While `consumerAccountsEnabled` is `true` and `usAccountsEnabled` is `true`, `/privacy-policy` (`app/pages/privacy-policy.vue`, `en-GB` and `en-US` in lockstep, using `[JOSH_WORDING: ...]` until approved) MUST also disclose:

- Consumer accounts cover both UK (`www.amiunderpaid.co.uk`) and US (`www.amiunderpaid.com`) users, alongside **US state privacy rights** (such as California residents' rights to know/access, delete, and correct personal data, and that we do not sell or share personal information).
- The new stored fields on `consumer_accounts/{uid}` and `salary_history`: `"Paid in"` currency (`payCurrency`), amount as paid (`paidSalary`), converted home-currency gross (`salary`), exchange rate and date used (`salaryConversion` and per-entry FX metadata), and the second matched job group (`homeSocCode` / `homeMatchedRole`) when working and living in different countries, all permanently deleted with the account.
- The exchange-rate source (European Central Bank euro reference rates), explicitly stating that **no user or personal data is sent** to the European Central Bank (only public daily rates are fetched on our server).

When `usAccountsEnabled` is `false`, `/privacy-policy` MUST NOT render any US-account, US-state-privacy, FX-field, or European Central Bank copy or `[JOSH_WORDING]` placeholders.

#### Scenario: Privacy policy shows US rights, currency fields, and European Central Bank non-sharing when US switch is on

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are both `true` and a visitor opens `/privacy-policy`
- **THEN** the consumer privacy section discloses US accounts and US state privacy rights (including California), lists pay currency, paid amount, converted gross, exchange rate/date, and second job group, and states that zero user data is sent to the European Central Bank

#### Scenario: Privacy policy hides US-account disclosures when usAccountsEnabled is false

- **WHEN** `consumerAccountsEnabled` is `true` and `usAccountsEnabled` is `false`
- **THEN** `/privacy-policy` renders the UK consumer disclosures unchanged without any US-account or European Central Bank passages
