## ADDED Requirements

### Requirement: benchmarkmyrole serves the privacy policy

benchmarkmyrole.com MUST serve `/privacy-policy` itself, without redirecting to amiunderpaid, and its layout MUST link to it.

#### Scenario: Privacy policy on the developer site

- **WHEN** a visitor requests `https://www.benchmarkmyrole.com/privacy-policy`
- **THEN** the policy is served on benchmarkmyrole with a 200, not redirected

#### Scenario: Footer link

- **WHEN** any benchmarkmyrole page renders
- **THEN** its layout links to `/privacy-policy`
