# developer-portal Specification

## Purpose

The BenchmarkMyRole developer portal on the developer host: self-serve sign-up, a dashboard for keys and usage, and a playground that calls the API on the server, so no key ever reaches the browser.

## Requirements

### Requirement: Portal pages on the developer host

`www.benchmarkmyrole.com` SHALL serve the developer portal at clean paths: `/` (landing), `/pricing`, `/docs`, `/playground`, `/dashboard`, `/login` and `/signup`. All visible text MUST come from i18n files.

#### Scenario: Old internal path

- **WHEN** a client requests `https://www.benchmarkmyrole.com/developers/docs`
- **THEN** the response redirects (the site's current redirect status) to `https://www.benchmarkmyrole.com/docs`

### Requirement: Self-serve sign-up and dashboard

A visitor SHALL be able to create an account with email and password, verify their email, and from the dashboard create, name and revoke keys, view current-month usage against their plan, upgrade through Stripe Checkout and manage billing through the Stripe Billing Portal. The usage shown SHALL be against the month's allowance including any bonus calls an admin granted for that month, and the dashboard SHALL say how many of those calls are a bonus.

#### Scenario: New account

- **WHEN** a visitor signs up and verifies their email
- **THEN** they are on the free plan and can create their first key

#### Scenario: Signed-out dashboard visit

- **WHEN** a signed-out visitor opens `/dashboard`
- **THEN** they are sent to `/login` with a redirect back to `/dashboard`, without the dashboard rendering first

#### Scenario: Bonus calls shown

- **WHEN** a Free account has been granted 500 bonus calls this month
- **THEN** its dashboard shows usage against 1,000 requests and says 500 of them are a bonus

### Requirement: Playground without keys in the browser

The playground SHALL let a signed-in, verified user run v1 requests from a form, executed server-side on their account, and MUST NOT require or expose an API key in the browser. Playground requests SHALL be counted like any other request.

#### Scenario: Playground request

- **WHEN** a verified user runs a benchmark from the playground
- **THEN** the JSON response is displayed, their usage increases by one, and no API key is sent from the browser
