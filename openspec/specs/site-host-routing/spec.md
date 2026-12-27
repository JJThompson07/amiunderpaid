# site-host-routing Specification

## Purpose

Defines which public host serves which paths. amiunderpaid (`.co.uk` for UK content, `.com` for USA content) is the only consumer UI site, and benchmarkmyrole.com is reserved for the developer/API product. Every host decision is made before any response cache, so cached pages can never be served on the wrong domain.

## Requirements

### Requirement: Host routing is decided before the response cache

Every host-dependent redirect in this capability MUST take effect before any cached (ISR/swr) response is served, and any host-dependent rendering MUST happen only on routes that are not cached, so the outcome for a given host + path is the same on a cache hit, a cache miss, and a revalidation.

#### Scenario: Cached result page requested on a host that must redirect

- **WHEN** `/salary/software-engineer/uk` has a warm cache entry and is requested on `www.benchmarkmyrole.com`
- **THEN** the response is a 301 to `https://www.amiunderpaid.co.uk/salary/software-engineer/uk`, not the cached page

### Requirement: benchmarkmyrole serves only its allowlisted paths

`www.benchmarkmyrole.com` SHALL serve only the following, and MUST 301-redirect every other path to amiunderpaid, preserving the query string:

- `/` (the developer landing page) and the developer portal paths (see "Developer portal paths")
- `/api/developer/**`, and nuxt-vuefire's session-cookie endpoint `/api/__session` (the portal's Firebase sign-in posts to it)
- `/v1/**` and `/openapi.json`, which answer with a JSON 404 on this host rather than redirecting (see "API host routing")
- Framework assets
- `/favicon.ico`, `/robots.txt`, `/sitemap.xml`
- benchmarkmyrole's own static brand files

It MUST NOT serve `/recruiter/**` (see "Retired recruiter URLs redirect") or any other `/api/**` route. `/api/stripe/webhook` and `/auth/**` are not served there, because the live Stripe webhook and Firebase's email action URL both point at amiunderpaid (verified 2026-11-30; the Action URL is `https://amiunderpaid.com/auth/action`, which 307s to `https://www.amiunderpaid.com/auth/action`, rechecked 2026-12-13).

#### Scenario: UK result URL on benchmarkmyrole

- **WHEN** a client requests `https://www.benchmarkmyrole.com/benchmark/actuary/uk/warwickshire?compare=50000`
- **THEN** the response is a 301 to `https://www.amiunderpaid.co.uk/salary/actuary/uk/warwickshire?compare=50000`

#### Scenario: USA result URL on benchmarkmyrole

- **WHEN** a client requests `https://www.benchmarkmyrole.com/salary/nurse/usa/texas`
- **THEN** the response is a 301 to `https://www.amiunderpaid.com/salary/nurse/usa/texas`

#### Scenario: Content page on benchmarkmyrole

- **WHEN** a client requests `https://www.benchmarkmyrole.com/how-it-works`
- **THEN** the response is a 301 to `https://www.amiunderpaid.co.uk/how-it-works`

#### Scenario: Consumer API on benchmarkmyrole

- **WHEN** a client requests `https://www.benchmarkmyrole.com/api/market-data/jobs?title=x`
- **THEN** the response is a redirect to amiunderpaid, not market data

#### Scenario: Stripe webhook on benchmarkmyrole

- **WHEN** a client sends `POST https://www.benchmarkmyrole.com/api/stripe/webhook`
- **THEN** the response is a redirect to `https://www.amiunderpaid.co.uk/api/stripe/webhook`, not the handler

#### Scenario: Portal sign-in on benchmarkmyrole

- **WHEN** the developer portal posts to `https://www.benchmarkmyrole.com/api/__session` after a Firebase sign-in
- **THEN** the request is served on benchmarkmyrole, not redirected

### Requirement: benchmarkmyrole root serves the developer landing page

`www.benchmarkmyrole.com/` SHALL render the developer landing page, which presents the BenchmarkMyRole API and links to sign-up (`/signup`) and the documentation (`/docs`). All its user-visible text MUST come from i18n. The landing page's own path MUST NOT be reachable as a second URL on any host: on benchmarkmyrole it 301s to `/`, and on amiunderpaid hosts it 301s to `https://www.benchmarkmyrole.com/`.

#### Scenario: Developer landing on benchmarkmyrole

- **WHEN** a client requests `https://www.benchmarkmyrole.com/`
- **THEN** a 200 page with benchmarkmyrole branding, the API's description and links to `/signup` and `/docs` is returned

#### Scenario: Developer landing requested on amiunderpaid

- **WHEN** a client requests `https://www.amiunderpaid.co.uk/developers`
- **THEN** the response is a 301 to `https://www.benchmarkmyrole.com/`

### Requirement: The benchmark results page family is retired

The `/benchmark/<title>/<country>[/<location>]` page family SHALL NOT exist. On amiunderpaid hosts, any `/benchmark/**` path MUST 301 to the same path under `/salary/**` on the domain that owns its country, preserving the query string.

#### Scenario: Legacy benchmark URL on amiunderpaid UK

- **WHEN** a client requests `https://www.amiunderpaid.co.uk/benchmark/actuary/uk`
- **THEN** the response is a 301 to `https://www.amiunderpaid.co.uk/salary/actuary/uk`

#### Scenario: Legacy USA benchmark URL on the UK domain

- **WHEN** a client requests `https://www.amiunderpaid.co.uk/benchmark/actuary/usa`
- **THEN** the response is a 301 to `https://www.amiunderpaid.com/salary/actuary/usa`, in a single hop

### Requirement: amiunderpaid country content is served only on its owning domain

Country-scoped pages (`/salary/<title>/<country>/**` and `/jobs/<title>/<country>/**`) with country `uk` MUST be served only on `www.amiunderpaid.co.uk`, and those with country `usa` only on `www.amiunderpaid.com`. A request on the other domain MUST 301 to the owning domain with the same path and query string. The country segment MUST match case-insensitively.

#### Scenario: USA salary page requested on the UK domain

- **WHEN** a client requests `https://www.amiunderpaid.co.uk/salary/software-engineer/usa`
- **THEN** the response is a 301 to `https://www.amiunderpaid.com/salary/software-engineer/usa`

#### Scenario: UK jobs page requested on the US domain

- **WHEN** a client requests `https://www.amiunderpaid.com/jobs/actuary/UK/london`
- **THEN** the response is a 301 to `https://www.amiunderpaid.co.uk/jobs/actuary/UK/london`

#### Scenario: Owning domain serves its own country

- **WHEN** a client requests `https://www.amiunderpaid.co.uk/salary/software-engineer/uk`
- **THEN** the page is served with a 200 and no redirect

### Requirement: Each site's sitemap lists only that site's pages

`/sitemap.xml` on `www.benchmarkmyrole.com` SHALL list only the developer site's public pages: `/`, `/docs` and `/pricing`. It MUST NOT list any `/salary`, `/benchmark`, `/jobs`, `/insights` or other consumer URL. amiunderpaid sitemaps MUST NOT list any `/benchmark` URL.

#### Scenario: benchmarkmyrole sitemap

- **WHEN** `https://www.benchmarkmyrole.com/sitemap.xml` is requested
- **THEN** the XML contains exactly three `<loc>` entries: `https://www.benchmarkmyrole.com/`, `https://www.benchmarkmyrole.com/docs` and `https://www.benchmarkmyrole.com/pricing`

### Requirement: Local development mirrors production host routing

Local development hosts (`ami-uk.localhost`, `ami-us.localhost`, `bmr.localhost`, `api.localhost`) SHALL be subject to the same host-routing rules as their production counterparts, derived from the same rule definitions. Production builds MUST contain no dev-only routing surface.

#### Scenario: Benchmarkmyrole redirect in local dev

- **WHEN** a developer requests `http://bmr.localhost:3000/about` while running the dev server
- **THEN** the response is a 301 to the local amiunderpaid UK host's `/about`

### Requirement: API host routing

`api.benchmarkmyrole.com` SHALL serve only `/v1/**` and `/openapi.json`, and SHALL redirect every other path to the developer documentation at `https://www.benchmarkmyrole.com/docs`. `/v1/**` and `/openapi.json` MUST return a JSON 404 on the amiunderpaid hosts and on `www.benchmarkmyrole.com`. The redirect MUST be part of the single host-routing rule table and decided before any response cache. No rule SHALL rely on a Vercel rewrite into a Nitro route.

#### Scenario: API root

- **WHEN** a client requests `https://api.benchmarkmyrole.com/`
- **THEN** the response redirects to `https://www.benchmarkmyrole.com/docs`

#### Scenario: API on the consumer site

- **WHEN** a client requests `https://www.amiunderpaid.co.uk/v1/benchmark?role=actuary&location=leeds`
- **THEN** the response is a JSON 404 and no engine work is done

### Requirement: Developer portal paths

`/docs`, `/pricing`, `/playground`, `/dashboard`, `/login` and `/signup` SHALL be served by the developer portal on `www.benchmarkmyrole.com` and MUST be matched before the benchmarkmyrole catch-all redirect to amiunderpaid. On the amiunderpaid hosts those paths SHALL redirect to the same path on `www.benchmarkmyrole.com`.

#### Scenario: Dashboard

- **WHEN** a signed-in user requests `https://www.benchmarkmyrole.com/dashboard`
- **THEN** the developer dashboard is served, not a redirect to amiunderpaid

#### Scenario: Portal path on the consumer site

- **WHEN** a client requests `https://www.amiunderpaid.co.uk/pricing`
- **THEN** the response redirects to `https://www.benchmarkmyrole.com/pricing`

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

### Requirement: Explorer is UK-only

`/explorer` SHALL be served on `www.amiunderpaid.co.uk`; on `www.amiunderpaid.com` it SHALL redirect to the `.co.uk` URL, preserving the query string.

#### Scenario: US host

- **WHEN** a client requests `https://www.amiunderpaid.com/explorer?soc=2134`
- **THEN** the response is a redirect to `https://www.amiunderpaid.co.uk/explorer?soc=2134`

### Requirement: benchmarkmyrole serves the privacy policy

benchmarkmyrole.com MUST serve `/privacy-policy` itself, without redirecting to amiunderpaid, and its layout MUST link to it.

#### Scenario: Privacy policy on the developer site

- **WHEN** a visitor requests `https://www.benchmarkmyrole.com/privacy-policy`
- **THEN** the policy is served on benchmarkmyrole with a 200, not redirected

#### Scenario: Footer link

- **WHEN** any benchmarkmyrole page renders
- **THEN** its layout links to `/privacy-policy`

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
