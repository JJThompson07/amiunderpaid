# User-login feature backlog

Issues found while building the logged-in consumer section (`user-login-feature.md`), kept here so they're picked up by a later sub-phase instead of getting lost in the repo-wide `BACKLOG.md`. Each entry says where it was found and how it was verified. When an entry is fixed, move it to **Resolved** in the PR that fixes it, with the date and how the fix was confirmed.

## Open

- **A failed login delete leaves no way to retry it** (`deleteConsumerAccount`, `server/utils/consumer/account.ts`). The order is: decide whether to keep the login, delete the profile (`recursiveDelete`), then `auth.deleteUser`. If that last call fails, the profile is gone, so a retry answers 404 and the Firebase login stays, with no profile behind it. The person can still sign in, which recreates an empty profile. Rare (it needs Firebase Auth to fail between two calls), and nothing personal is left beyond the email on the login. A fix: delete the login first when it isn't being kept, or let a retry with no profile still delete a login that has no `api_accounts` doc and no admin role. _Found while building 1b (`consumer-profile`), 2026-12-14; reported and left by decision._
- **The autocomplete's clear ✕ isn't accessible** (`app/components/AmI/Input/Autocomplete.vue`). It's a clickable `<div>` with no `aria-label`, can't be reached or pressed from the keyboard, and stays clickable while hidden (`opacity-0`) when the input is empty. Fix: a `<button type="button">` with a translated `aria-label`, rendered only when there's text. Affects every autocomplete (profile form, homepage search, `/explorer`). _Pre-existing; Antigravity review of 1b, run 3, 2026-12-14; confirmed in the template._
- **The admin Sign out button's `title` is hardcoded English** (`app/layouts/default.vue`, `title="Sign out"`). The key `navbar.sign-out` exists since 1b. Admin-only, so it's outside the i18n rule's strict scope, but the layout is shared. _Pre-existing; Antigravity review of 1b, run 3, 2026-12-14._

## Resolved

_None yet._
