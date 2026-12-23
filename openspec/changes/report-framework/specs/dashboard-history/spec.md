<!-- cspell:ignore mockups testid testids unscored amiunderpaid tickbox -->

# dashboard-history Specification Delta

## MODIFIED Requirements

### Requirement: Your career timeline and unified History list on `/account/progress`

On `/account/progress`, the page MUST render `"Your career"` and `"History"` using the consumer's saved career profile, salary history, saved CVs, and saved reports:

- **Your career:** MUST display roles and career breaks from `latestVersion.profile` on a vertical timeline ordered newest first (`en-GB` month/year dates, `"now"` for `'present'`, employer shown only when kept, career breaks rendered in place). When `latestVersion.scoreStatus === 'scored'` and `fullCvScore(latestVersion.score)` contains reasons with `params.roleIndex` matching a role, it MUST display the short role-level tip beside that role. It MUST include `"Open career profile"` (`/account/profile`), or `"Upload a CV"` / `"Fill it in myself"` prompts when no career profile exists.
- **History:** MUST display a single newest-first list merging career profile versions (showing CV score or unscored reason, linking to `/account/score`), salary history entries (showing `"Salary updated to {amount}"`, `"Salary confirmed: {amount}"`, or `"Salary recorded: {amount}"`, linking to `/account/settings#profile`), saved CVs (`"Saved CV \"{name}\""`, linking to `/account/cvs?cv={id}`), and saved reports (`kind: 'report'`, showing tool + title/score and linking to `/account/reports/${reportId}`), all with `en-GB` formatted dates (`formatShortDate(..., 'en-GB')`). It MUST show `5` items initially with a `"Show older"` button when more exist, plus a note that future paths and matches will appear here. A failed load of `/api/account/reports` MUST show the isolated error/retry state on History without breaking the other cards or hiding loaded versions/salaries/CVs.

#### Scenario: Timeline displays breaks and score tips and History paginates past 5 items

- **WHEN** a consumer with 3 roles, 1 career break, an unquantified/missing-dates score reason on a role, and 7 total history items opens `/account/progress`
- **THEN** Your career displays the roles and career break newest first with the role tip inline and `"Open career profile"` linking to `/account/profile`, History renders the newest 5 items with their destination links, and clicking `"Show older"` reveals the remaining 2 items and hides `"Show older"`

#### Scenario: Mobile viewport stacks /account/progress in exact order

- **WHEN** a signed-in consumer views `/account/progress` at `390px` wide
- **THEN** the page stacks vertically in order: Back link → Heading → CV score chart → Salary chart → Your career → History

#### Scenario: Saved reports appear in Progress History newest first and link to the report page

- **WHEN** a consumer with a `cv_score` report, career profile versions, salary entries, and saved CVs opens `/account/progress`
- **THEN** History includes the report entry sorted newest first alongside the other items and clicking it navigates to `/account/reports/cv_score`
