## MODIFIED Requirements

### Requirement: SOC-keyed role resolution cascade

The engine MUST resolve a role to an occupation code by this cascade, stopping at the first success: a supplied code that exists in `uk_job_groups` / `usa_job_groups`; an exact match of the lowercased title in that collection's `titles` synonyms; a fuzzy search over the country's job-title index; otherwise a generic fallback with no code. When the exact title is a synonym of more than one occupation group, the engine MUST prefer a group whose name contains every word of the title (compared by word stem, so plurals and forms like "nursing" match), then the group with the highest official employment (see `soc-industry-mapping`), then the lower code, and place a group with no employment figure after every group that has one. It MUST list the other groups as alternatives in the same order. The result MUST report the method used, a confidence value, and up to 5 alternatives with distinct occupation groups.

#### Scenario: Code supplied

- **WHEN** the engine is called with `soc=2134` for the UK
- **THEN** resolution is `method: 'soc'` with confidence `1` and no search-index query is made

#### Scenario: Exact synonym

- **WHEN** the engine is called with `title=Actuary` for the UK and `actuary` is in exactly one `uk_job_groups` document's `titles`
- **THEN** resolution is `method: 'synonym'` with that document's code

#### Scenario: Synonym shared by several groups

- **WHEN** the engine is called with `title=software engineer` for the UK, and `software engineer` is in the `titles` of both 1137 (IT directors, about 157,000 employed) and 2134 (programmers and software development professionals, about 516,000 employed)
- **THEN** resolution is `method: 'synonym'` with code `2134`, and `alternatives` lists `1137`

#### Scenario: Shared synonym, one group named after the title

- **WHEN** `accountant` is a synonym of 2421 (Chartered and certified accountants) and the more employed 4122 (Book-keepers, payroll managers and wages clerks)
- **THEN** resolution is code `2421`, because only its name contains the title

#### Scenario: Shared synonym, one group without an employment figure

- **WHEN** a title is a synonym of two groups, neither named after it, and only one of them has an employment figure
- **THEN** the group with the figure is chosen, whatever the codes' order

#### Scenario: Fuzzy match with ambiguity

- **WHEN** the title has no exact synonym and the fuzzy search returns hits spanning three occupation groups
- **THEN** resolution is `method: 'fuzzy'` with the best hit's code, and `alternatives` lists the other groups (at most 5)

#### Scenario: Unknown supplied code

- **WHEN** the engine is called with a `soc` that has no `uk_job_groups` document
- **THEN** it falls through to title resolution if a title was given, and otherwise returns `method: 'generic'`
