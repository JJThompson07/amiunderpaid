## ADDED Requirements

### Requirement: Consumer account routes are UK-only at launch

`/account` and all sub-paths (`/account/**`) SHALL be served on `www.amiunderpaid.co.uk`. On `www.amiunderpaid.com`, `/account` and `/account/**` MUST redirect to the same path on `https://www.amiunderpaid.co.uk`, preserving the query string and using the host-routing table's shared redirect status. Paths that merely begin with `account` as a prefix (such as `/accountant`) MUST NOT match this rule. On `www.benchmarkmyrole.com`, `/account` and `/account/**` continue to redirect to `https://www.amiunderpaid.co.uk` via the non-allowlisted catch-all rule.

#### Scenario: US host requests consumer login

- **WHEN** a client requests `https://www.amiunderpaid.com/account/login?redirect=/account`
- **THEN** the response is a redirect to `https://www.amiunderpaid.co.uk/account/login?redirect=/account`

#### Scenario: US host requests consumer account root

- **WHEN** a client requests `https://www.amiunderpaid.com/account`
- **THEN** the response is a redirect to `https://www.amiunderpaid.co.uk/account`

#### Scenario: Unrelated prefix stays on US host

- **WHEN** a client requests `https://www.amiunderpaid.com/accountant`
- **THEN** the request passes without redirecting

#### Scenario: UK host serves consumer account and session cookie endpoint

- **WHEN** a client requests `https://www.amiunderpaid.co.uk/account/login` or sends `POST https://www.amiunderpaid.co.uk/api/__session`
- **THEN** the request is served on `www.amiunderpaid.co.uk`, not redirected
