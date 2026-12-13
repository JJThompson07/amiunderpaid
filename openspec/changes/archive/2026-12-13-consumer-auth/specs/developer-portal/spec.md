## ADDED Requirements

### Requirement: Developer verification emails are sent via Resend with BenchmarkMyRole branding and return link

When a developer triggers email verification (at sign-up or by clicking resend), the portal SHALL call `POST /api/developer/verify-email` with their Firebase ID token rather than Firebase's built-in client sender. The server SHALL generate the verification link via `firebase-admin`, set a server-derived `continueUrl` targeting `/dashboard` on the developer origin (`https://www.benchmarkmyrole.com/dashboard` in production), render a BenchmarkMyRole-branded HTML and plain-text email (approved English copy in `server/utils/authEmails.ts`), and deliver it via Resend. Completing verification through `/auth/action` SHALL offer a direct return link back to `https://www.benchmarkmyrole.com/dashboard`. This route MUST remain active regardless of the consumer-accounts feature switch.

#### Scenario: Developer signs up and verifies email

- **WHEN** a developer creates an account on `https://www.benchmarkmyrole.com/signup`
- **THEN** the portal calls `POST /api/developer/verify-email`, the server sends a BenchmarkMyRole-branded verification email via Resend whose link carries `continueUrl=https://www.benchmarkmyrole.com/dashboard`, and completing `/auth/action` offers a direct link back to `https://www.benchmarkmyrole.com/dashboard`
