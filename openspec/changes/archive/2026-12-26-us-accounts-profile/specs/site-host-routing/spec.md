<!-- cspell:ignore amiunderpaid -->

# site-host-routing Specification (Delta)

## MODIFIED Requirements

### Requirement: Consumer account routes are UK-only at launch

`/account` and all sub-paths (`/account/**`) SHALL always be served on `www.amiunderpaid.co.uk`. On `www.amiunderpaid.com`, `/account` and `/account/**` MUST redirect to the same path on `https://www.amiunderpaid.co.uk` (preserving the query string and using the host-routing table's shared redirect status) while `usAccountsEnabled` (and `consumerAccountsEnabled`) is `false`. When `consumerAccountsEnabled && usAccountsEnabled` is `true`, `www.amiunderpaid.com` MUST serve `/account` and `/account/**` itself without redirecting to `.co.uk`, enforced consistently across build-time Vercel routes (`toVercelRoutes`), Nitro runtime middleware (`server/middleware/consumer-account-gate.ts`), and local dev middleware (`server/middleware/dev-host-routing.ts`). Paths that merely begin with `account` as a prefix (such as `/accountant`) MUST NOT match this rule. On `www.benchmarkmyrole.com`, `/account` and `/account/**` continue to redirect to `https://www.amiunderpaid.co.uk` via the non-allowlisted catch-all rule. Verification and password-reset continue URLs (`shared/utils/authContinueUrl.ts`, `server/utils/authEmails.ts`) MUST accept `www.amiunderpaid.com` (and `ami-us.localhost:3000` in dev) when `usAccountsEnabled` is `true` and return `.com`-originated auth flows to `www.amiunderpaid.com`.

#### Scenario: US host requests consumer login

- **WHEN** `usAccountsEnabled` is `false` and a client requests `https://www.amiunderpaid.com/account/login?redirect=/account`
- **THEN** the response is a redirect to `https://www.amiunderpaid.co.uk/account/login?redirect=/account`

#### Scenario: US host requests consumer account root

- **WHEN** `usAccountsEnabled` is `false` and a client requests `https://www.amiunderpaid.com/account`
- **THEN** the response is a redirect to `https://www.amiunderpaid.co.uk/account`

#### Scenario: Unrelated prefix stays on US host

- **WHEN** a client requests `https://www.amiunderpaid.com/accountant`
- **THEN** the request passes without redirecting

#### Scenario: UK host serves consumer account and session cookie endpoint

- **WHEN** a client requests `https://www.amiunderpaid.co.uk/account/login` or sends `POST https://www.amiunderpaid.co.uk/api/__session`
- **THEN** the request is served on `www.amiunderpaid.co.uk`, not redirected

#### Scenario: US host serves /account when usAccountsEnabled is true

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are both `true` and a client requests `https://www.amiunderpaid.com/account/login` or `https://www.amiunderpaid.com/account`
- **THEN** `resolveHostRoute` passes and `www.amiunderpaid.com` serves the page itself without redirecting to `.co.uk`

#### Scenario: Verification and reset emails from US host return to US host when enabled

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and a user on `https://www.amiunderpaid.com` requests `POST /api/account/verify-email` or `POST /api/account/reset-password`
- **THEN** the generated `/auth/action` link and `continueUrl` use `https://www.amiunderpaid.com`

### Requirement: Public report links are UK-only at launch

`/r` and `/r/**` SHALL always be served on `www.amiunderpaid.co.uk`. On `www.amiunderpaid.com`, `/r` and `/r/**` MUST redirect to the same path on `https://www.amiunderpaid.co.uk` (preserving the query string and using the host-routing table's shared redirect status) while `usAccountsEnabled` is `false`. When `consumerAccountsEnabled && usAccountsEnabled` is `true`, `www.amiunderpaid.com` MUST serve `/r` and `/r/**` itself. Paths that merely start with `r` (such as `/recruiter` or `/robots.txt`) MUST NOT match this rule. On `www.benchmarkmyrole.com`, `/r` and `/r/**` continue to redirect to `https://www.amiunderpaid.co.uk` via the non-allowlisted catch-all rule.

#### Scenario: US host redirects public report link to UK host

- **WHEN** `usAccountsEnabled` is `false` and a client requests `https://www.amiunderpaid.com/r/k7Qx2mVb9TzL4pWn`
- **THEN** the response redirects to `https://www.amiunderpaid.co.uk/r/k7Qx2mVb9TzL4pWn`

#### Scenario: UK host serves public report link and non-matching prefixes are unaffected

- **WHEN** a client requests `https://www.amiunderpaid.co.uk/r/k7Qx2mVb9TzL4pWn` or `https://www.amiunderpaid.com/robots.txt`
- **THEN** the request passes without redirecting

#### Scenario: BenchmarkMyRole host redirects public report link to UK host

- **WHEN** a client requests `https://www.benchmarkmyrole.com/r/k7Qx2mVb9TzL4pWn`
- **THEN** the response redirects to `https://www.amiunderpaid.co.uk/r/k7Qx2mVb9TzL4pWn`

#### Scenario: US host serves public report link when usAccountsEnabled is true

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and a client requests `https://www.amiunderpaid.com/r/k7Qx2mVb9TzL4pWn`
- **THEN** the request passes on `www.amiunderpaid.com` without redirecting
