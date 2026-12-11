## ADDED Requirements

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
