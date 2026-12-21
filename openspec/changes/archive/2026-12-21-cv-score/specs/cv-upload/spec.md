<!-- cspell:ignore priyashah tomfletcher arjunpatel behance elliemorgan Mensah PGCE MCIOB SMSTS CSCS -->

# cv-upload Specification (Delta)

## MODIFIED Requirements

### Requirement: Feature switch and UK-only route gating for CV upload

All CV pages (`/account/cv`, `/account/cvs`, `/account/profile`, `/account/score`) and API endpoints (`/api/account/cv`, `/api/account/cv/**`) MUST stay behind `consumerAccountsEnabled`, serve only `www.amiunderpaid.co.uk` (`.com/account/*` redirecting to `.co.uk`), and require a signed-in consumer (`requireConsumer`, `limitConsumerByIp`, `defineConsumerHandler`).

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
- **THEN** `/account/cv` displays a clear `"Enter manually instead"` link to `/account/profile?mode=manual` right beside the upload flow, requiring no CV file

### Requirement: Deterministic personal-details stripping, top-of-CV name proposal and common-word guard

Personal-details stripping SHALL deterministically remove:

- email addresses;
- UK and international phone numbers;
- full UK postcodes (e.g. **CV 1** `LS6 2AB`, **CV 2** `M14 5RT`, **CV 4** `B23 6QP`) and contact-line outward postcodes (e.g. **CV 3** `BS5`, **CV 5** `BN1`, **CV 8** `SE15`) without stripping technical standards such as `BS 7671` (**CV 3**);
- street addresses (e.g. **CV 4** `12 Fernhill Road`);
- whole URLs and links, including links with no `https://` protocol and bare personal domains on contact/header lines (e.g. **CV 2** `linkedin.com/in/priyashah-fake`, **CV 5** `github.com/tomfletcher-fake`, **CV 15** `arjunpatel-fake.dev`, **CV 18** `behance.net/elliemorgan-fake`), replacing every removed link with `[Link]` (never keeping the URL) without stripping technology names such as `Node.js` (**CV 5**), `ASP.NET` or `Socket.io`.

`proposeCvTitle` MUST ignore lines containing `[Link]` just like `[Candidate]` when suggesting a saved CV name, and name proposal/replacement with `[Candidate]` and the common-word guard MUST remain unchanged.

#### Scenario: Post-nominals, spaced separators and sidebar headings are trimmed before name proposal

- **WHEN** **CV 5**, **CV 7**, **CV 8**, **CV 10**, **CV 11**, **CV 16**, or **CV 18** is uploaded
- **THEN** the proposed name is `"Tom Fletcher"`, `"Daniel Hughes"`, `"Grace Mensah"`, `"RICHARD ALLEN"`, `"MEI LIN"`, `"Elizabeth Ward"`, and `"Ellie Morgan"` respectively, and qualifications (`BSc`, `PGCE`, `QTS`, `RN`, `MCIOB`, `ACA`) and job titles remain intact in the CV text

#### Scenario: Hyphenated first name stays whole

- **WHEN** a CV header reads `Anne-Marie Clarke - Senior Analyst`
- **THEN** the proposed name is `"Anne-Marie Clarke"`

#### Scenario: Common-word guard protects ordinary CV words

- **WHEN** **CV 16** (`Elizabeth Ward ACA`) has a synthetic line `"Audited the surgical ward budget"` added, or a synthetic CV for `Liam Black` contains **CV 10**'s line `"SMSTS, CSCS Black Card, First Aid at Work"`
- **THEN** `"Elizabeth Ward"` and `"Elizabeth"` (and `"Liam Black"` and `"Liam"`) are replaced with `[Candidate]`, while `"surgical ward"` and `"CSCS Black Card"` remain untouched

#### Scenario: Links without protocol are stripped while Node.js is preserved

- **WHEN** **CV 2**, **CV 5**, **CV 15**, or **CV 18** is stripped, or a project line contains `https://github.com/jane/app`
- **THEN** `linkedin.com/in/priyashah-fake`, `github.com/tomfletcher-fake`, `arjunpatel-fake.dev`, `behance.net/elliemorgan-fake`, and `https://github.com/jane/app` are replaced by `[Link]` (with the URL removed), while `Node.js` in **CV 5** remains intact

#### Scenario: Technology names in body text are not treated as domains

- **WHEN** a CV's skills section lists `ASP.NET`, `Socket.io` and `Node.js`
- **THEN** all three remain intact after stripping

#### Scenario: A CV that starts with a section heading gets no proposed name

- **WHEN** a CV with no name starts with `Professional Profile` followed by a paragraph (like the harness's CV 22)
- **THEN** no name is proposed, `Professional Profile` stays in the anonymised text unchanged, and the review step shows the no-name message
