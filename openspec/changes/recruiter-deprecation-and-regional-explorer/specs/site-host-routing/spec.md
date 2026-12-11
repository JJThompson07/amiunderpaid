## ADDED Requirements

### Requirement: Retired recruiter URLs redirect

On every production host, `/recruiter/territories` and its sub-paths SHALL redirect to `https://www.amiunderpaid.co.uk/explorer`, and every other `/recruiter` path SHALL redirect to `https://www.benchmarkmyrole.com/dashboard`. These rules MUST take precedence over all other host rules. They use the table's shared redirect status (302 until the site-separation burn-in flips every rule to 301). The query string is carried over, because Vercel appends it to every edge redirect. On amiunderpaid hosts, the retired `/admin/recruiters` and `/admin/banding` pages SHALL redirect to `/admin/admin-actions`.

#### Scenario: Old territories bookmark

- **WHEN** a client requests `https://www.benchmarkmyrole.com/recruiter/territories/edit`
- **THEN** the response is a redirect to `https://www.amiunderpaid.co.uk/explorer`

#### Scenario: Old leads page

- **WHEN** a client requests `https://www.amiunderpaid.co.uk/recruiter/leads`
- **THEN** the response is a redirect to `https://www.benchmarkmyrole.com/dashboard`

#### Scenario: Retired admin page

- **WHEN** a client requests `https://www.amiunderpaid.co.uk/admin/banding`
- **THEN** the response is a redirect to `https://www.amiunderpaid.co.uk/admin/admin-actions`

### Requirement: Narrowed benchmarkmyrole allowlist

After the recruiter portal is removed, `www.benchmarkmyrole.com` MUST NOT serve `/recruiter/**` or consumer `/api/**` routes; of the API surface it SHALL serve only `/api/developer/**` and nuxt-vuefire's session-cookie endpoint `/api/__session` (the portal's Firebase sign-in posts to it). `/api/stripe/webhook` and `/auth/**` are not served there, because the live Stripe webhook and Firebase's email action URL both point at amiunderpaid (verified 2026-11-30). Root-level static files that only the recruiter portal loaded are no longer allowlisted.

#### Scenario: Consumer API on benchmarkmyrole

- **WHEN** a client requests `https://www.benchmarkmyrole.com/api/market-data/jobs?title=x`
- **THEN** the response is a redirect to amiunderpaid, not market data

#### Scenario: Portal sign-in on benchmarkmyrole

- **WHEN** the developer portal posts to `https://www.benchmarkmyrole.com/api/__session` after a Firebase sign-in
- **THEN** the request is served on benchmarkmyrole, not redirected

### Requirement: Explorer is UK-only

`/explorer` SHALL be served on `www.amiunderpaid.co.uk`; on `www.amiunderpaid.com` it SHALL redirect to the `.co.uk` URL, preserving the query string.

#### Scenario: US host

- **WHEN** a client requests `https://www.amiunderpaid.com/explorer?soc=2134`
- **THEN** the response is a redirect to `https://www.amiunderpaid.co.uk/explorer?soc=2134`
