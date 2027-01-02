<!-- cspell:ignore testid -->

# cv-score Delta Specification (`cv-score-confirm`)

## RENAMED Requirements

- FROM: `### Requirement: Feature switch, UK-only gating, and route access for `/account/score``
- TO: `### Requirement: Feature switch, account-country gating, and route access for `/account/score``

## MODIFIED Requirements

### Requirement: Feature switch, account-country gating, and route access for `/account/score`

`/account/score` (`middleware: ['consumer-enabled', 'consumer']`, no `country` page meta, inside `AccountPageShell`) and the scoring endpoints (`POST /api/account/cv/versions/[version]/score`, `PATCH /api/account/cv/versions/[version]/score`) MUST stay behind `consumerAccountsEnabled` (`404` when off via `requireConsumerAccountsEnabled()`), MUST use `defineConsumerHandler`, `requireConsumer(event)`, and IP/user rate limits, and MUST serve the signed-in account's own country (`profile.country`): UK accounts always, and US accounts (`country: 'usa'`) only when `usAccountsEnabled` is `true`. The page and its scoring MUST take the country from the account, never from the request host or page region, which decide the country only for signed-out visitors.

#### Scenario: Score route and endpoints return 404 when the feature switch is off

- **WHEN** `consumerAccountsEnabled` is `false` and a client requests `/account/score`, `POST /api/account/cv/versions/1/score`, or `PATCH /api/account/cv/versions/1/score`
- **THEN** the server responds with HTTP 404 and an opaque error message without touching Firestore, Redis, or Anthropic

#### Scenario: Unauthenticated caller is rejected from scoring endpoints

- **WHEN** `consumerAccountsEnabled` is `true` and a caller invokes `POST /api/account/cv/versions/1/score` or `PATCH /api/account/cv/versions/1/score` without a valid Firebase Bearer ID token
- **THEN** the server responds with HTTP 401 and an opaque error message

## ADDED Requirements

### Requirement: Score-page start states when no career profile version exists

When `/account/score` loads for a signed-in consumer (`country: 'uk'`, or `'usa'` when `usAccountsEnabled` is `true`) and there is no confirmed career profile version yet (`!view.latest`), `/account/score` SHALL wait for `useSavedCvs().loadCvs()` to settle before choosing which start card to show and `loadProfile()` (degrading safely to `AccountCvStartChoice` if either fails):

- **In-use CV with a stored AI read (`inUseCv && inUseCv.read !== null`):** `/account/score` MUST render a `"Ready to score"` card naming `inUseCv.name` with two choices:
  1. **Confirm and score:** one click with no consent checkbox (an uploaded CV's AI read already carries the AI consent, as on `/account/profile?cv=<id>`). It converts `inUseCv.read.data` via `profileFromCvRead` (`confirmedProfileFromCvRead` with `profile.displayName` substituted for `[Candidate]`), matches each role's job title to a SOC group via the shared `useCvReadConfirm()` composable (`resolveJobId` using the account's country: `'USA'` when `profile.country === 'usa'`, else `'UK'`, never the host or page region; leaving ambiguous/unmapped titles unmatched rather than failing), and calls `useConfirmedCvProfile().saveVersion` (`source: 'cv_read'`, `sourceCvId: inUseCv.id`, no `aiConsent`). If the read does not make a valid profile (`normalizeConfirmedCvProfile` fails, or the server answers `invalid-cv-profile`), nothing is saved and the card MUST say some details need checking and point to **Check it first**. Because `POST /api/account/cv/versions` scores synchronously on save and updates `useConfirmedCvProfile()` state, `/account/score` MUST transition immediately to the skills checklist, score results, or cap/outage banner without a second AI scoring call or route change.
  2. **Check it first:** links to `/account/profile?cv=<inUseCv.id>` so the user can review or edit their pre-filled details before saving and scoring.
- **In-use CV without an AI read (`inUseCv && inUseCv.read === null`):** `/account/score` MUST render a `"Read your CV first"` card naming `inUseCv.name` and offering the existing AI read flow directly via `AccountCvReadPanel.vue` + `useCvUpload().readCv` (including email-verification notice, free-first-read vs paid credit prices, default AI depth, `Top up` return link to `/account/score`, and failed-read retry), plus secondary links to upload a new CV (`/account/cv`), enter manually (`/account/profile?mode=manual`), or choose another CV (`/account/cvs` when multiple CVs exist). Once the AI read completes, `inUseCv.read` updates reactively and the card transitions to `"Ready to score"`.
- **No CV in use (`!inUseCv`, including zero saved CVs or multiple saved CVs with none marked `inUse`):** `/account/score` MUST keep the existing empty card with `AccountCvStartChoice`.
- **US accounts (`usAccountsEnabled`):** When `consumerAccountsEnabled` and `usAccountsEnabled` are both `true`, the same flow runs on `www.amiunderpaid.com` (`en-US`) for US accounts (`profile.country === 'usa'`), matching role titles against `usa_job_groups` and scoring against `usa_soc_skills`. When `usAccountsEnabled` is `false`, `shared/utils/hostRouting.ts` redirects `.com/account/*` to `.co.uk`.

All new user-facing copy MUST live in `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json` with `[JOSH_WORDING: ...]` placeholders until approved.

#### Scenario: Read CV in use on `/account/score` matches role titles and scores in one click

- **WHEN** a signed-in UK consumer with no confirmed `cv_versions`, `aiConsentGiven: false`, and an in-use CV (`inUse: true`, `read !== null`) opens `/account/score`
- **THEN** `/account/score` shows the `"Ready to score"` card with `"Confirm and score"` and `"Check it first"` (linking to `/account/profile?cv=<id>`), and no consent checkbox
- **AND WHEN** the user clicks `"Confirm and score"`
- **THEN** `/account/score` resolves role job titles via `/api/engine/match-title`, submits `POST /api/account/cv/versions` with `{ source: 'cv_read', sourceCvId: <id>, profile }`, and transitions straight to the skills checklist or score results without leaving `/account/score`

#### Scenario: A read that isn't a valid profile sends the user to check it

- **WHEN** the in-use CV's read has a role with an invalid date (or `POST /api/account/cv/versions` answers `400 invalid-cv-profile`) and the user clicks `"Confirm and score"`
- **THEN** no version is saved, `cv-score-ready-error` says some details need checking, and `"Check it first"` stays on the card

#### Scenario: "Check it first" navigates to `/account/profile?cv=<id>`

- **WHEN** a consumer sees the `"Ready to score"` card on `/account/score` and clicks `"Check it first"`
- **THEN** they navigate to `/account/profile?cv=<id>` pre-filled from that CV's read

#### Scenario: Unread CV in use on `/account/score` offers the AI read and advances to Ready to score

- **WHEN** a verified consumer with no confirmed `cv_versions` and an unread in-use CV (`inUse: true`, `read: null`) opens `/account/score`
- **THEN** `/account/score` renders `AccountCvReadPanel.vue` for that CV instead of `"Ready to score"` or `AccountCvStartChoice`
- **AND WHEN** the user chooses a depth and submits the read
- **THEN** `POST /api/account/cv/read` runs and `/account/score` transitions immediately to `"Ready to score"` with `"Confirm and score"` and `"Check it first"`

#### Scenario: Several saved CVs with none in use keeps today's choice

- **WHEN** a consumer with no confirmed `cv_versions` has multiple saved CVs and none has `inUse: true`
- **THEN** `/account/score` renders the existing `AccountCvStartChoice` (`Score a saved CV` linking to `/account/cvs`, `Upload a new CV`, `Fill it in myself`)

#### Scenario: US consumer with read CV in use matches US job groups and scores on `/account/score`

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and a US consumer (`country: 'usa'`) with a read in-use CV opens `/account/score` and clicks `"Confirm and score"`
- **THEN** title matching queries `country=USA` (`usa_job_groups`), `POST /api/account/cv/versions` scores against `usa_soc_skills`, and `/account/score` renders the US checklist or score results in `en-US`
