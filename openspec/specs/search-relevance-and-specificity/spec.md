# search-relevance-and-specificity Specification

## Purpose

Defines server-side search specificity, role title relevance scoring, seniority hierarchy consistency filtering, and statistical outlier salary trimming to ensure market benchmark data accurately reflects the searched job title.

## Requirements

### Requirement: Server-Side Job Title Relevance Scoring

The server-side market data pipeline SHALL score each candidate job listing against the searched role title and return both a Tier 1 (exact-match) result set and a Tier 2 (similar/anchor-match) result set simultaneously, up to 100 results per provider, deduplicated so that no job listing appears in both sets.

Search tokens (following punctuation stripping, stop-word removal, and domain stemming) SHALL be partitioned into three disjoint categories:

1. **Scope-modifier tokens**: Tokens present in `SCOPE_MODIFIERS`.
2. **Hierarchy-level tokens**: Tokens present in the `executive`, `head_director`, `manager_lead`, or `junior_entry` tiers of `SENIORITY_TIERS` (excluding `mid_core`).
3. **Domain-specific tokens**: All other tokens, including `mid_core` role-nouns (e.g. `engineer`, `nurse`, `analyst`) — these are professions, not synonyms of one another, and MUST NOT be treated as interchangeable merely because they share a tier rank.

A candidate job listing MUST contain 100% of the domain-specific search tokens present in the search title (accounting for `DOMAIN_STEMS`). If any domain-specific token from the search title is absent in the candidate job title tokens, the system SHALL NOT classify the listing as Tier 1.

Scope-modifier tokens are optional and SHALL NOT be required for a candidate to be accepted into Tier 1. Hierarchy-level tokens SHALL be evaluated exclusively via `isSeniorityCompatible`'s tier-rank comparison (a candidate's highest hierarchy-level tier rank must be >= the search's), not via literal token identity — words within the same hierarchy-level tier (e.g. `head` and `director`, both `head_director`) are equivalent for this purpose. Once all domain-specific tokens match and hierarchy-level compatibility holds, the candidate SHALL be accepted into Tier 1.

Tier 2 candidate job listings SHALL be fetched using relaxed keywords or extracted search anchor phrases and filtered for seniority compatibility. Any candidate that appears in Tier 1 SHALL be excluded from the Tier 2 results list to ensure strict deduplication.

`SENIORITY_TIERS.mid_core` SHALL include cross-vertical role-nouns spanning Healthcare, Education, Legal, Science, Operations, and Trades (including `nurse`, `doctor`, `teacher`, `solicitor`, `coordinator`, `technician`, `electrician`, and related role-nouns) to ensure accurate classification between generic role nouns and domain-defining qualifiers.

#### Scenario: Matching job title with identical or synonymous terms

- **WHEN** a candidate job title contains the primary role domain terms matching the search title (e.g., "Group Head of Finance" matching "Head of Finance - Group")
- **THEN** the system SHALL score the job above the minimum relevance threshold and include it in statistical calculations.

#### Scenario: Rejecting irrelevant or divergent job titles

- **WHEN** a candidate job title lacks primary role domain tokens or matches only generic noise words
- **THEN** the system SHALL reject the listing from statistical aggregates and search results.

#### Scenario: Rejecting 3+-word listing missing domain token despite matching hierarchy-level token

- **WHEN** a user searches for `"Lead Software Engineer"` (domain tokens: `"software"`, `"engineer"`; hierarchy-level token: `"lead"`)
- **AND** a candidate job listing has the title `"Lead Mechanical Engineer"`, `"Lead Electrical Engineer"`, or `"RF Lead Engineer"`
- **THEN** the system SHALL reject the candidate listing because it lacks the 100%-required domain token `"software"`, even though its hierarchy-level token `"lead"` (and, for the first two, `"engineer"`) matches.

#### Scenario: Accepting 3+-word listing with full domain match and compatible seniority

- **WHEN** a user searches for `"Lead Software Engineer"` (domain tokens: `"software"`, `"engineer"`; hierarchy-level token: `"lead"`)
- **AND** a candidate job listing has the title `"Lead Software & Cloud Engineer"`
- **THEN** the system SHALL accept the candidate listing because all domain tokens (`"software"`, `"engineer"`) are present and the hierarchy-level token `"lead"` matches.

#### Scenario: Rejecting a listing that substitutes one mid_core role-noun for another

- **WHEN** a user searches for `"Lead Software Engineer"` (domain tokens: `"software"`, `"engineer"`)
- **AND** a candidate job listing has the title `"Lead Software Developer"`
- **THEN** the system SHALL reject the candidate listing because the domain token `"engineer"` is absent — `"developer"` is a distinct `mid_core` profession token, not a literal or `DOMAIN_STEMS` match for `"engineer"`, and `mid_core` role-nouns are not treated as interchangeable with one another.

#### Scenario: Accepting a listing that omits an optional scope-modifier token

- **WHEN** a user searches for `"Senior Financial Analyst"` (domain token: `"finance"`, via `DOMAIN_STEMS`; scope-modifier token: `"senior"`)
- **AND** a candidate job listing has the title `"Financial Analyst"`
- **THEN** the system SHALL accept the candidate listing because the domain token `"finance"` is present and `"senior"` is an optional scope-modifier that is not required for acceptance.

#### Scenario: Accepting a listing that substitutes a same-tier hierarchy-level word

- **WHEN** a user searches for `"Head of Operations"` (domain token: `"operations"`; hierarchy-level token: `"head"`, tier `head_director`)
- **AND** a candidate job listing has the title `"Director of Operations"`
- **THEN** the system SHALL accept the candidate listing because the domain token `"operations"` is present and `"director"` shares the `head_director` tier with `"head"`, satisfying hierarchy-level compatibility via tier rank rather than literal token match.

#### Scenario: Rejecting a listing whose only shared tokens are cross-profession mid_core role-nouns at the same rank

- **WHEN** a user searches for `"Senior Engineer"` (domain token: `"engineer"`; scope-modifier token: `"senior"`)
- **AND** a candidate job listing has the title `"Senior Nurse"`
- **THEN** the system SHALL reject the candidate listing because the domain token `"engineer"` is absent, even though `"nurse"` shares the same `mid_core` tier rank as `"engineer"` — tier-rank compatibility alone MUST NOT substitute for the domain-token match requirement on `mid_core` role-nouns.

#### Scenario: Domain matching in non-IT multi-word roles

- **WHEN** a user searches for `"Lead Veterinary Nurse"` (domain tokens: `"veterinary"`, `"nurse"`; hierarchy-level token: `"lead"`)
- **AND** a candidate job listing has the title `"Lead Dental Nurse"`
- **THEN** the system SHALL reject the listing due to the missing domain token `"veterinary"`.

#### Scenario: Returning both Tier 1 exact matches and Tier 2 similar roles

- **WHEN** a provider (Reed, Adzuna, Jooble) returns candidate jobs from both Tier 1 (exact phrase/title) and Tier 2 (anchor phrase/broader keywords) searches
- **THEN** the system SHALL return `results` populated with Tier 1 exact matches
- **AND** return `similarResults` populated with Tier 2 similar matches deduplicated against Tier 1
- **AND** compute statistical aggregates (mean, histogram) prioritizing the combined relevant sample.

### Requirement: Seniority & Role-Hierarchy Guardrails

Titles are placed on a level ladder: junior → base → senior → lead → head → executive.

- **Base** is a title with no level word, or with "intermediate" or "mid".
- **Lead** includes manager, supervisor, controller and principal.
- A manager, supervisor or controller that **ends** a part of the title names the job with that word ("Financial Controller", "Project Manager"): there it is a role noun, which a candidate MUST contain like any other role noun, and not a level. A title's parts are split at qualifier separators (" - ", "|", "(", ")", ","; not "/", which sits inside job names like "UI/UX Lead Designer"), and scope words after the word don't count ("Project Manager UK"). Every other word, qualifiers included, counts towards the title's level, so the rule errs towards rejecting a listing: "Senior Financial Controller - Head Office" reads as head level, and "Maternity Cover - Senior Accountant" is never read as base. Elsewhere in a title, manager, supervisor and controller are the lead level.
- **Head** includes director and partner.
- **Executive** includes chief, VP and C-suite titles.

A search with a junior, senior or lead level word MUST accept candidates at the same level and at the one level towards base, and MUST reject every other level. A head or executive search MUST accept only candidates at its own level. An explicit base search ("Intermediate …") accepts only base-level candidates. A search with no level word accepts any level, except that one ending in a manager, supervisor or controller role noun ("Financial Controller") MUST reject head and executive candidates ("Financial Controller / Finance Director"). A candidate with no level word that ends in one of those role nouns ("Project Manager") MUST suit a search short of head that ends in the same role noun ("Lead Project Manager", "Junior Project Manager"); for any other search it reads as the lead level, so "Senior Developer" rejects "Development Manager". The plurals managers, supervisors and controllers read as the singular. Role nouns (engineer, nurse, analyst, …) MUST NOT count as a level.

#### Scenario: Rejecting mid-level roles on an executive or head-level search

- **WHEN** a user searches for "Group Head of Finance"
- **AND** a candidate listing has the title "Group Financial Accountant" or "Finance Analyst"
- **THEN** the system SHALL identify the seniority mismatch and reject the listing from the dataset.

#### Scenario: Preserving qualified leadership variations

- **WHEN** a user searches for "Group Head of Finance"
- **AND** a candidate listing has the title "Head of Finance & Corporate Accounting" or "Director of Group Finance"
- **THEN** the system SHALL accept the listing as matching the leadership hierarchy.

#### Scenario: Junior search

- **WHEN** a user searches for "Junior Software Engineer"
- **THEN** "Junior Software Engineer", "Software Engineer" and "Intermediate Software Engineer" are accepted
- **AND** "Senior Software Engineer" and "Principal Software Engineer" are rejected

#### Scenario: Senior search

- **WHEN** a user searches for "Senior Software Engineer"
- **THEN** "Senior Software Engineer" and "Software Engineer" are accepted
- **AND** "Junior Software Engineer" and "Lead Software Engineer" are rejected

#### Scenario: Controller, manager or supervisor ending a title

- **WHEN** a user searches for "Financial Controller"
- **THEN** "Financial Controller" and "Senior Financial Controller" are accepted
- **AND** "Senior Financial Analyst" and "Finance Lead" are rejected
- **AND** a "Senior Financial Controller" search accepts "Financial Controller - Hybrid" and "Interim - Financial Controller"

#### Scenario: Lead search

- **WHEN** a user searches for "Lead Software Engineer"
- **THEN** "Lead Software Engineer", "Principal Software Engineer" and "Senior Software Engineer" are accepted
- **AND** "Software Engineer" is rejected

#### Scenario: Intermediate search

- **WHEN** a user searches for "Intermediate Software Engineer"
- **THEN** "Intermediate Software Engineer" and "Software Engineer" are accepted
- **AND** "Junior Software Engineer" and "Senior Software Engineer" are rejected

#### Scenario: Base search

- **WHEN** a user searches for "Software Engineer"
- **THEN** listings at every level are accepted, as before

### Requirement: Search Anchor Phrase Extraction

The search relevance pipeline SHALL expose a function that derives a shortened "anchor phrase" from a full search title by stripping only a _leading run_ of tokens drawn from a defined scope-modifier list — geographic/territorial (`global`, `international`, `worldwide`, `regional`, `national`, `territory`, `area`, `emea`, `apac`, `latam`, `uk`, `us`), organizational scope (`group`, `divisional`, `corporate`, `enterprise`, `commercial`, `central`, `strategic`), contractual/engagement mode (`interim`, `fractional`, `acting`, `contract`, `permanent`, `freelance`), and the intensifier `senior` — up to the first seniority-tier token, while preserving the seniority term and role noun verbatim, for use by exact-phrase provider queries. The modifier list SHALL NOT include any word already classified in a seniority tier (`head`, `chief`, `director`, `lead`, `principal`, `junior`, `associate`, etc.), since the anchor-detection scan searches for the first seniority-tier token — stripping a tier word as a "modifier" would erase the signal the seniority guardrail depends on. If any token preceding the first seniority-tier token is not on the modifier list, or no seniority-tier token exists in the title, the function SHALL return the title unchanged rather than guess.

#### Scenario: Extracting the anchor phrase from a modified title

- **WHEN** the search title is `"Group Head of Finance"`
- **THEN** the system SHALL return `"Head of Finance"` as the anchor phrase.

#### Scenario: Anchor phrase is a no-op on an already-minimal title

- **WHEN** the search title is `"Head of Finance"`
- **THEN** the system SHALL return `"Head of Finance"` unchanged.

#### Scenario: Anchor phrase is a no-op when a pre-token is not a recognized modifier

- **WHEN** the search title is `"Finance Director"` (the token preceding the seniority term "Director" is "Finance", a domain word rather than a recognized scope modifier)
- **THEN** the system SHALL return `"Finance Director"` unchanged rather than strip "Finance".

### Requirement: Statistical Outlier Salary Trimming

The statistical processing pipeline SHALL sanitize raw salary samples by enforcing sanity bounds and trimming statistical outliers using the Interquartile Range (IQR) method before calculating mean salary and histogram distributions.

#### Scenario: Trimming abnormal salary outliers

- **WHEN** a collection of candidate salaries contains extreme values falling outside the IQR boundary `[Q1 - 1.5 * IQR, Q3 + 1.5 * IQR]`
- **THEN** the system SHALL exclude those outlier salaries from the mean calculation and histogram bucket generation.

#### Scenario: Applying full-time sanity salary floor

- **WHEN** a full-time job listing has a salary below the full-time annual sanity threshold (e.g., £15,000 for UK / $25,000 for USA) due to unparsed hourly/daily rates
- **THEN** the system SHALL exclude that entry from annual salary statistics.
