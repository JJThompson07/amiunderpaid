<!-- cspell:ignore mockups testid testids unscored amiunderpaid tickbox -->

# site-host-routing Specification Delta

## ADDED Requirements

### Requirement: Public report links are UK-only at launch

`/r` and `/r/**` SHALL be served on `www.amiunderpaid.co.uk`. On `www.amiunderpaid.com`, `/r` and `/r/**` MUST redirect to the same path on `https://www.amiunderpaid.co.uk`, preserving the query string and using the host-routing table's shared redirect status. Paths that merely start with `r` (such as `/recruiter` or `/robots.txt`) MUST NOT match this rule. On `www.benchmarkmyrole.com`, `/r` and `/r/**` continue to redirect to `https://www.amiunderpaid.co.uk` via the non-allowlisted catch-all rule.

#### Scenario: US host redirects public report link to UK host

- **WHEN** a client requests `https://www.amiunderpaid.com/r/k7Qx2mVb9TzL4pWn`
- **THEN** the response redirects to `https://www.amiunderpaid.co.uk/r/k7Qx2mVb9TzL4pWn`

#### Scenario: UK host serves public report link and non-matching prefixes are unaffected

- **WHEN** a client requests `https://www.amiunderpaid.co.uk/r/k7Qx2mVb9TzL4pWn` or `https://www.amiunderpaid.com/robots.txt`
- **THEN** the request passes without redirecting

#### Scenario: BenchmarkMyRole host redirects public report link to UK host

- **WHEN** a client requests `https://www.benchmarkmyrole.com/r/k7Qx2mVb9TzL4pWn`
- **THEN** the response redirects to `https://www.amiunderpaid.co.uk/r/k7Qx2mVb9TzL4pWn`
