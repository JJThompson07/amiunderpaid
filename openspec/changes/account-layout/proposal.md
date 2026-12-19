<!-- cspell:ignore testid testids -->

# Proposal

## Why

The three logged-in consumer account pages (`app/pages/account/index.vue`, `app/pages/account/settings.vue`, and `app/pages/account/cv.vue`) currently wrap everything in `<section class="max-w-2xl px-4 py-16 mx-auto space-y-6">` — a single ~670px centred column on a near-white `bg-slate-50` background. On desktop that wastes screen width, forces long vertical scrolling on settings, and leaves white cards blending into the page background.

## What Changes

Rebuild the layout of the three consumer account pages to match the approved mock-ups (`docs/user-login-feature/private/mockups/account-home.html`, `settings.html`, and the two-column frame of `cv-confirm.html`) without altering any backend API, Firestore schema, or out-of-scope Phase 2/3 feature:

- **Shared wide container & tinted page background:**
  - Extract a lightweight shared wrapper (`app/components/Account/PageShell.vue`) used by `account/index.vue`, `account/settings.vue`, and `account/cv.vue`, using a `max-w-6xl` container and a soft tinted background (`bg-secondary-100/60`) so white `rounded-3xl` cards stand out cleanly, with top padding (`pt-24 pb-12`) clearing `app/layouts/default.vue`'s fixed `min-h-16` header.
  - Update `app/layouts/default.vue`'s main slot container from `flex-1` to `flex-1 flex flex-col` so `PageShell` (`flex-1`) stretches to the footer without adding vertical overflow and without leaking the tinted background onto any other page (`/`, `/salary/**`, `/explorer`, `/about`, `/account/login`, `/account/signup`, etc.).
- **Account home (`app/pages/account/index.vue`):**
  - Replace the plain welcome card with a full-width gradient banner (`bg-linear-to-br from-primary-600 via-primary-700 to-secondary-700`, white text, subtle decorative circles, `Account settings` and `Sign out` buttons with `lucide-vue-next` icons, plus a profile-status subtitle using `[JOSH_WORDING: ...]` copy).
  - Below the banner, render a 5-column responsive grid from `900px` (`min-[900px]:grid-cols-5`): the profile card (`min-[900px]:col-span-3`) beside the CV card (`min-[900px]:col-span-2`), both with coloured `lucide-vue-next` icon tiles on their headings. Below `900px`, everything stacks in mobile order (welcome, profile, CV, what next).
  - Keep today's profile summary data (existing `profile.jobTitle` and `SOC {{ profile.socCode }}` — no matched-role data/UI change) inside a styled role highlight card, followed by side-by-side Area and Salary cards (`sm:grid-cols-2`) and the consent status line. Keep today's `Your CV` card copy and `/account/cv` action button (no saved-CV list or counts).
  - Add a **"What next"** section (`v-if="isConsumerProfileComplete(profile)"`) below the grid holding **one card** — **"Check your pay"** — linking to the UK salary result page for the profile's saved role, SOC code, area, and salary (`/salary/<slugify(jobTitle)>/uk/<slugify(location)>?q=<jobTitle>&gov_id=<socCode>&compare=<salary>`, via a unit-tested helper in `app/helpers/utility.ts`). Per Josh's decision (2026-12-19), omit all Phase 3 "coming soon" cards.
- **Account settings (`app/pages/account/settings.vue` & `app/components/Account/ProfileForm.vue`):**
  - Replace the single stacked white card with a 4-column responsive grid from `900px` (`min-[900px]:grid-cols-4`): a sticky side navigation menu (`Account`, `Profile`, `Privacy and data`, `Delete account`) on the left and stacked section cards (`min-[900px]:col-span-3`) on the right. Below `900px`, the navigation renders as a horizontally scrollable row of chips (`flex gap-2 overflow-x-auto`).
  - Place **Account** (email + verification status, display name inline save, shared password notice + reset button, and sign out) in the first card, **Profile** (`AccountProfileForm` in `settings` mode, with Area and Annual salary laid out side by side on desktop via `md:grid-cols-2`) in the second card, **Privacy and data** (moving the optional `payDataConsent` toggle card out of `ProfileForm` in `settings` mode into its own card that saves `PATCH /api/account` `{ payDataConsent }` directly, plus a link to `/privacy-policy`) in the third card, and **Delete account** (red-tinted gradient `from-red-50 to-white` with `border-red-200`, red icon tile, and solid `bg-red-600` trigger button) in the fourth card.
- **CV page (`app/pages/account/cv.vue`):**
  - Adopt the `max-w-6xl` `AccountPageShell` container and place the back link, `<h1>`, and intro above the white `AccountCvUpload` card (matching `settings.vue` and `cv-confirm.html`), without changing `AccountCvUpload.vue`'s internal upload/review/preview/read steps.
- **i18n & tests:**
  - Add all new visible labels/subtitles/buttons to `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json` in lockstep, using `[JOSH_WORDING: ...]` for unapproved copy.
  - Preserve existing `data-testid` hooks where elements remain in the same role, update `e2e/consumer-profile.spec.ts` for moving `profile-consent-input` into `settings-privacy`, and add desktop vs. mobile e2e layout checks (mocked endpoints only, `CODE_STANDARDS.md` §10).

## Scope

- Layout, responsive grid, tinted background wrapper, section navigation, `lucide-vue-next` iconography, and pure Tailwind CSS v4 styling for `app/pages/account/index.vue`, `app/pages/account/settings.vue`, and `app/pages/account/cv.vue` (plus `app/components/Account/ProfileForm.vue`'s `settings` layout and `app/layouts/default.vue`'s flex container).
- The "What next" section on `/account` with the single "Check your pay" card linking to `/salary/...`.
- Client-side route builder helper in `app/helpers/utility.ts` (with unit tests in `app/helpers/tests/utility.spec.ts`).
- Synchronised `en-GB` / `en-US` translations (`[JOSH_WORDING: ...]` for new copy) and mocked Playwright e2e coverage for desktop two-column vs. mobile stacked layouts.

## Non-goals

- **Saved CVs (`saved-cvs` change):** No saved-CV list, "3 of 10" counter, "In use" badge, confirm-and-save step, or `cv_versions` persistence.
- **Matched role data & UI (`profile-matched-role` change):** No free-text job title vs. separate "Matched role" badge or inline "Change" list. Keep today's `profile.jobTitle` + `SOC {{ profile.socCode }}` display and existing `ProfileForm` title/SOC lookup.
- **Phase 3 "coming soon" cards:** Explicitly excluded by Josh's 2026-12-19 decision.
- **Auth pages (`login.vue`, `signup.vue`, `AuthForm.vue`) & global access gates:** Keep `AuthForm.vue` as a centred narrow card and keep `/account/*` UK-only behind `consumerAccountsEnabled` (`definePageMeta({ country: 'uk', middleware: ['consumer-enabled', 'consumer'] })`).

## Capabilities

### New Capabilities

<!-- None: layout and navigation updates extend the existing consumer-profile specification. -->

### Modified Capabilities

- `consumer-profile`: Update the `/account` summary layout requirement to cover the wide dashboard structure (welcome banner, side-by-side profile and CV cards on desktop, and the "What next" "Check your pay" card linking to the profile's UK salary result), and update `/account/settings` requirements to cover the responsive section navigation (sticky sidebar on desktop, scrollable chips on mobile), side-by-side Area/Salary fields, and the dedicated "Privacy and data" card holding the optional pay-data consent toggle.

## Impact

- **New runtime dependencies:** None. Uses existing `lucide-vue-next`, `@nuxtjs/i18n`, Tailwind CSS v4 utilities, and theme scales from `app/assets/css/main.css`.
- **New files:**
  - `app/components/Account/PageShell.vue` (thin presentational wrapper for the three account pages; no non-trivial logic)
- **Modified files:**
  - `app/layouts/default.vue` (`flex-1 flex flex-col` on the `<slot />` wrapper only)
  - `app/pages/account/index.vue`
  - `app/pages/account/settings.vue`
  - `app/pages/account/cv.vue`
  - `app/components/Account/ProfileForm.vue` (desktop side-by-side Area/Salary in `settings` mode; omit `payDataConsent` card in `settings` mode so `#privacy` owns it)
  - `app/helpers/utility.ts` and `app/helpers/tests/utility.spec.ts` (salary result route builder for the profile's role, SOC, area, and salary)
  - `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json`
  - `e2e/consumer-profile.spec.ts` (updated `settings-privacy` consent test + new desktop/mobile layout & "Check your pay" link checks)
- **APIs / Firestore / Rules:** No server endpoints, Firestore collections, or security rules change.
