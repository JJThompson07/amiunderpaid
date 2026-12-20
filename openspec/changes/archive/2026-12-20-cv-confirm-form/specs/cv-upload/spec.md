## MODIFIED Requirements

### Requirement: Feature switch and UK-only route gating for CV upload

All CV pages (`/account/cv`, `/account/cvs`, `/account/profile`) and API endpoints (`/api/account/cv`, `/api/account/cv/**`) MUST remain behind `consumerAccountsEnabled` (`server/middleware/consumer-account-gate.ts`, `app/middleware/consumer-enabled.ts`, `requireConsumerAccountsEnabled()`), MUST serve only `www.amiunderpaid.co.uk` (with `.com/account/*` redirecting to `.co.uk`), and MUST require a signed-in consumer (`app/middleware/consumer.ts`; `requireConsumer`, `limitConsumerByIp`, `defineConsumerHandler`).

#### Scenario: CV routes return 404 when the feature switch is off

- **WHEN** `consumerAccountsEnabled` is `false` and a client requests `/account/cv`, `/account/cvs`, `GET /api/account/cv`, `POST /api/account/cv`, `PATCH /api/account/cv/:id`, `DELETE /api/account/cv/:id`, `POST /api/account/cv/upload`, or `POST /api/account/cv/confirm`
- **THEN** the server responds with HTTP 404 and an opaque error message without reading multipart data, invoking parsers, or accessing Firestore

#### Scenario: Signed-out user is redirected from /account/cv

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-out visitor opens `/account/cv`
- **THEN** they are redirected to `/account/login?redirect=/account/cv` without rendering the upload page

#### Scenario: Signed-out user is redirected from /account/cvs

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-out visitor opens `/account/cvs`
- **THEN** they are redirected to `/account/login?redirect=/account/cvs` without rendering the saved CVs page

#### Scenario: Unauthenticated API request is rejected

- **WHEN** `consumerAccountsEnabled` is `true` and a client calls any `/api/account/cv` or `/api/account/cv/**` endpoint without a valid Firebase Bearer ID token
- **THEN** the server responds with HTTP 401 and an opaque error message

#### Scenario: Upload page offers manual entry right beside the upload and never hides it

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK consumer opens `/account/cv` (both when under the 10-CV limit and when at the 10-CV limit)
- **THEN** `/account/cv` displays a clear `"Enter manually instead"` link to `/account/profile?mode=manual` right beside the upload flow, requiring no CV file and no AI consent
