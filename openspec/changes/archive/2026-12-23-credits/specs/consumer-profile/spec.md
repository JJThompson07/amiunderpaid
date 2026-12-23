<!-- cspell:ignore mockups testid testids unscored hmac -->

## MODIFIED Requirements

### Requirement: UK-scoped consumer header links inside ClientOnly

When `consumerAccountsEnabled` is `true`, the global header (`default.vue`, `AmI/NavBar.vue`, and `Account/HeaderLinks.vue`) MUST render consumer auth links inside `<ClientOnly>` using `useCurrentUser()`: **Log in** (`/account/login`) and **Sign up** (`/account/signup`) when signed out, and the **credits balance pill** (`/account/credits`), **My account** (`/account`), and **Sign out** when signed in (for non-admin sessions). Header links and the credits pill MUST be hidden when the resolved locale is `en-US` (keeping cached routes host-blind while hiding UK-only account links on US pages) and MUST NOT render anywhere when `consumerAccountsEnabled` is `false`.

#### Scenario: Signed-out UK visitor sees Log in and Sign up in header

- **WHEN** `consumerAccountsEnabled` is `true`, the page locale is `en-GB`, and the visitor is signed out
- **THEN** after hydration the header displays Log in (`/account/login`) and Sign up (`/account/signup`) with no credits pill

#### Scenario: Signed-in consumer sees My account and Sign out in header

- **WHEN** `consumerAccountsEnabled` is `true`, the page locale is `en-GB`, and a non-admin consumer is signed in
- **THEN** after hydration the header displays the credits pill linking to `/account/credits`, My account (`/account`), and Sign out

#### Scenario: US pages and disabled switch hide consumer header links

- **WHEN** `locale` is `en-US` (including `/salary/*/usa` and `www.amiunderpaid.com`) OR `consumerAccountsEnabled` is `false`
- **THEN** no consumer Log in, Sign up, credits pill, or My account header links render

### Requirement: UK GDPR account deletion with conditional Auth retention

A signed-in consumer SHALL be able to permanently delete their consumer account from `/account/settings` after password re-authentication (`auth_time` within 300s; warning naming profile data, salary history, saved CVs, and confirmed career profile versions, plus an explicit remaining-credits warning `"You have {count} credits. Deleting your account removes them, and they can't be refunded."` whenever `creditsBalance > 0`). `DELETE /api/account` MUST check developer/admin status first, recursively delete `consumer_accounts/{uid}` (including `saved_cvs`, `cv_versions`, `salary_history`, and `credit_ledger`), preserve `consumer_email_claims/{emailHmac}` so one-time per-email offers do not repeat, delete the Firebase Auth user only when no `api_accounts/{uid}` or admin role exists, and sign the user out (clearing all client `useState` stores including salary history and credits).

#### Scenario: Consumer with remaining credits sees the non-refundable credits warning on delete

- **WHEN** a verified consumer with `64` credits opens the delete modal in `/account/settings`
- **THEN** the modal displays `"You have 64 credits. Deleting your account removes them, and they can't be refunded."` before they confirm deletion
- **AND WHEN** a consumer has `0` credits
- **THEN** the remaining-credits warning line is omitted

#### Scenario: Consumer-only user deletes account

- **WHEN** a verified consumer with saved CVs, credits, and no `api_accounts/{uid}` document or admin role opens the delete modal, re-authenticates with their password, and confirms account deletion
- **THEN** `DELETE /api/account` recursively deletes `consumer_accounts/{uid}` and its sub-collections (`saved_cvs`, `cv_versions`, `salary_history`, `credit_ledger`), retains `consumer_email_claims/{emailHmac}`, deletes the Firebase Auth user, and signs the user out

#### Scenario: User with a BenchmarkMyRole developer account deletes consumer account

- **WHEN** a user who also has an `api_accounts/{uid}` document deletes their consumer account
- **THEN** `DELETE /api/account` removes `consumer_accounts/{uid}` and all sub-collections (including `saved_cvs`, `cv_versions`, `salary_history`, and `credit_ledger`), retains `consumer_email_claims/{emailHmac}`, and signs them out of Am I Underpaid, while preserving their Firebase Auth login and `api_accounts/{uid}` intact

#### Scenario: Admin user deletes consumer account

- **WHEN** a user with an admin custom claim (`admin: true`) or `users/{uid}` `role: 'admin'` deletes their consumer account
- **THEN** `DELETE /api/account` removes `consumer_accounts/{uid}` and all sub-collections (including `saved_cvs`, `cv_versions`, `salary_history`, and `credit_ledger`) and signs them out, while preserving their Firebase Auth login and admin role intact

#### Scenario: Stale authentication is rejected

- **WHEN** a caller invokes `DELETE /api/account` with an ID token whose `auth_time` is older than 300 seconds
- **THEN** the server responds with HTTP 403 and deletes no data or user record

#### Scenario: A failed keep-the-login check deletes nothing

- **WHEN** reading `api_accounts/{uid}`, `users/{uid}` or the Auth user's custom claims fails during `DELETE /api/account`
- **THEN** the server responds with an opaque HTTP 503, `consumer_accounts/{uid}` and its sub-collections (`saved_cvs`, `cv_versions`, `salary_history`, `credit_ledger`) are untouched, and the request can be retried

#### Scenario: Deleting account removes cv_versions alongside saved_cvs and profile

- **WHEN** a consumer with `saved_cvs` and `cv_versions` confirms account deletion
- **THEN** `DELETE /api/account` recursively deletes `consumer_accounts/{uid}`, `saved_cvs`, and `cv_versions`

#### Scenario: Deleting account removes salary_history alongside cv_versions, saved_cvs, and profile

- **WHEN** a consumer with `saved_cvs`, `cv_versions`, and `salary_history` confirms account deletion
- **THEN** `DELETE /api/account` recursively deletes `consumer_accounts/{uid}`, `saved_cvs`, `cv_versions`, and `salary_history`

#### Scenario: Deleting account removes credit_ledger while retaining once-per-email claims

- **WHEN** a consumer with `saved_cvs`, `cv_versions`, `salary_history`, `credit_ledger`, and a `consumer_email_claims/{emailHmac}` record confirms account deletion
- **THEN** `DELETE /api/account` recursively deletes `consumer_accounts/{uid}`, `saved_cvs`, `cv_versions`, `salary_history`, and `credit_ledger`, while keeping `consumer_email_claims/{emailHmac}`

### Requirement: Responsive multi-section account layout with isolated tinted backdrop

Consumer account pages (`/account`, `/account/progress`, `/account/credits`, `/account/settings`, `/account/cv`, `/account/cvs`, `/account/profile`, `/account/score`) SHALL render inside `AccountPageShell` (`max-w-6xl`, isolated tinted backdrop). From `900px` wide, `/account` shows Banner, optional salary nudge strip, Score | Pay (`grid-cols-2`), Quick questions (full width when present), Profile | CVs (`3/5 + 2/5`), Your next move (`grid-cols-3`), and Your progress (charts `grid-cols-2`); `/account/progress` shows CV score | Salary (`grid-cols-2`) and Your career | History (`grid-cols-2`); `/account/credits` shows Balance gauge | Buy credits (`1/3 + 2/3` via `grid-cols-3`), What credits are for, and History; `/account/settings` shows sticky side nav + cards; `/account/cv` shows `2/3 + 1/3`; `/account/cvs` shows `2/5 + 3/5`; and `/account/profile` shows `2/3` sections + `1/3` sticky Experience band and Save panels; below `900px` columns stack.

#### Scenario: Desktop width shows two-column account home and settings sidebar

- **WHEN** a signed-in consumer views `/account`, `/account/progress`, `/account/credits`, or `/account/settings` at `1280px` wide
- **THEN** `/account` renders CV score beside Your pay and Your profile beside Your CVs (`x` coordinates distinct on the same row), `/account/progress` renders CV score chart beside Salary chart and Your career beside History, `/account/credits` renders Balance gauge beside Buy credits (`1/3 + 2/3`), and `/account/settings` renders the sticky side menu beside the section cards with Area and Annual salary side by side

#### Scenario: Mobile width stacks cards and shows scrollable settings chips

- **WHEN** a signed-in consumer views `/account`, `/account/progress`, `/account/credits`, or `/account/settings` at `390px` wide
- **THEN** `/account` stacks welcome banner, salary nudge (when due), CV score, Your pay, Quick questions (when present), Your profile, Your CVs, Your next move, and Your progress vertically in order, `/account/progress` stacks CV score chart, Salary chart, Your career, and History vertically in order, `/account/credits` stacks Balance gauge, Buy credits, What credits are for, and History vertically in order, and `/account/settings` renders the section navigation as a horizontal row of chips above the stacked cards

#### Scenario: Tinted account background does not leak onto other default-layout pages

- **WHEN** a visitor opens `/`, `/about`, or `/account/login` using the default layout
- **THEN** the page keeps the existing default background without inheriting the consumer account pages' tinted wrapper

#### Scenario: Career profile page uses two-column desktop layout and stacks on mobile

- **WHEN** a signed-in consumer views `/account/profile` at `1280px` wide and then at `390px` wide
- **THEN** desktop places the career sections beside the sticky Experience band and Save profile sidebar, and mobile stacks them vertically inside `AccountPageShell`
