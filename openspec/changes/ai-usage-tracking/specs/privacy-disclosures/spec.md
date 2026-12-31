## ADDED Requirements

### Requirement: Anonymous AI and tool usage figures disclosure

While `consumerAccountsEnabled` is `true`, `/privacy-policy` MUST include a paragraph in Section 7 (`privacy-policy.consumers.body.13` in both `en-GB` and `en-US`, marked `[JOSH_WORDING: ...]` until approved) stating that anonymous usage figures are kept for AI requests and credit-charged tools (which tool was used, the AI model and depth, token counts, estimated cost, how long it took, whether it worked, credits charged, whether they were free or bought credits, country, and the month it happened), and explicitly stating that no CV text, name, email address, or user id is stored in those figures so they cannot be linked back to a person. When `consumerAccountsEnabled` is `false`, this disclosure MUST NOT render.

#### Scenario: Privacy policy discloses anonymous AI usage figures when consumer switch is on

- **WHEN** `consumerAccountsEnabled` is `true` and a visitor opens `/privacy-policy` in `en-GB` or `en-US`
- **THEN** Section 7 discloses anonymous AI and tool usage figures with no CV text, name, email, or user id and only the month as timing
- **AND WHEN** `consumerAccountsEnabled` is `false`
- **THEN** no AI usage figure disclosure or `[JOSH_WORDING]` placeholder renders
