<!-- cspell:ignore testid testids -->

# Design

## Context

See [proposal.md](proposal.md) for motivation and scope. Verified current state in the codebase:

- **Account pages:** `app/pages/account/index.vue`, `app/pages/account/settings.vue`, and `app/pages/account/cv.vue` each wrap their content in `<section class="max-w-2xl px-4 py-16 mx-auto space-y-6">`. All three are UK-only behind `definePageMeta({ country: 'uk', middleware: ['consumer-enabled', 'consumer'] })` and render inside `app/layouts/default.vue`.
- **Default layout & header:** `app/layouts/default.vue` renders `<div class="flex flex-col min-h-screen font-sans text-slate-900 bg-slate-50">`, a fixed header (`fixed top-0 left-0 right-0 z-50`, `min-h-16` = 64px), `<div class="flex-1"><slot /></div>`, and the footer. Content pages (`about.vue`, `explorer.vue`, `data-sources.vue`, `privacy-policy.vue`) use `pt-24 pb-12` to clear the fixed header.
- **Theme scales (`app/assets/css/main.css`):** Exposes `primary-*` (teal), `secondary-*` (steel blue, `secondary-100: #e6eff8`), `positive-*` (green), and `warning-*` (amber) via `@theme`.
- **Salary result route & query contract:** `app/pages/salary/[title]/[country]/[[location]].vue` + `app/composables/useLocationEngine.ts` match `/salary/<titleSlug>/<countrySlug>/<locationSlug>` (built with `slugify` from `app/helpers/utility.ts`, as in `app/components/BaseSearchForm.vue`). `useLocationEngine` reads `route.query.q`, `route.query.gov_id` (setting `searchConfirmed = !!govId.value` so no ambiguity modal fires), and `route.query.compare` (`userSalary` for MCA score and personal comparisons); the page's `onMounted` strips `q` and `gov_id` while preserving `compare`. `app/composables/useAnalyticsConsent.ts` sends `to.path` only so `?compare=` never reaches Google Analytics (`CODE_STANDARDS.md` §9.8).
- **Partial settings updates:** `PATCH /api/account` (`server/utils/consumer/account.ts:253`) already validates and updates any subset of `['displayName', 'salary', 'socCode', 'location', 'payDataConsent']`, so `{ payDataConsent }` can be saved independently from `#profile`.
- **Existing E2E selectors (`grep` across `e2e/` and `app/`):**
  - `account/index.vue`: `account-home`, `sign-out`, `profile-onboarding`, `profile-summary`, `profile-summary-salary`, `cv-card`, `cv-card-link` (`e2e/consumer-auth.spec.ts`, `e2e/consumer-profile.spec.ts`, `e2e/cv-upload.spec.ts`).
  - `account/settings.vue`: `settings-email`, `settings-display-name`, `settings-profile`, `settings-reset`, `sign-out`, `delete-account-open` (`e2e/consumer-auth.spec.ts`, `e2e/consumer-profile.spec.ts`). Also `e2e/consumer-auth.spec.ts:234` clicks `getByRole('button', { name: 'Save', exact: true })` for the display name button, and `e2e/consumer-profile.spec.ts:349-359` currently checks `profile-consent-input` inside `settings-profile`.
  - `account/cv.vue`: `cv-page`.

## Goals / Non-Goals

**Goals:**

- Match the approved layout, card hierarchy, icon tiles, gradients, and mobile-to-desktop stacking in `docs/user-login-feature/private/mockups/account-home.html`, `settings.html`, and the outer frame of `cv-confirm.html`.
- Keep all styling in Tailwind CSS v4 utilities (zero `<style scoped>` blocks) and all icons from `lucide-vue-next` (`CODE_STANDARDS.md` §5).
- Build the "Check your pay" link on `/account` via a unit-tested helper reusing `slugify`.
- Keep the tinted backdrop strictly scoped to the three account pages without leaking onto any other page in `app/layouts/default.vue`.
- Keep every existing `data-testid` working (with one explicit e2e update for moving `profile-consent-input` into `settings-privacy`).

**Non-Goals:**

- Saving CVs, CV list, "In use" markers, or the confirm/save flow (`saved-cvs`).
- Free-text job title vs. separate "Matched role" display (`profile-matched-role`).
- Phase 3 "coming soon" cards under "What next" (explicitly dropped by Josh on 2026-12-19).
- Changing `AuthForm.vue`, `/account/login`, `/account/signup`, server APIs, Firestore documents, or `consumerAccountsEnabled` gating.

## Architecture Layer by Layer & Decisions

### 1. Tinted Backdrop & Shared Shell (`app/components/Account/PageShell.vue` + `app/layouts/default.vue`)

- **Decision:** Create a thin presentational wrapper `app/components/Account/PageShell.vue` with `<div class="flex-1 bg-secondary-100/60"><section class="max-w-6xl px-4 pt-24 pb-12 mx-auto md:px-8"><slot /></section></div>`, and change `app/layouts/default.vue`'s `<div class="flex-1">` wrapper around `<slot />` to `<div class="flex-1 flex flex-col">`.
- **Rationale:**
  - `secondary-100/60` (`#e6eff8` at 60% over `bg-slate-50`) closely approximates the mockups' `#eaf1f6` surface using a theme token from `app/assets/css/main.css` rather than an arbitrary hex colour, making `bg-white` `rounded-3xl` cards stand out cleanly.
  - Putting the wrapper on the three account pages guarantees zero leakage onto `/`, `/salary/**`, `/about`, `/explorer`, `/account/login`, or `/account/signup`.
  - Adding `flex flex-col` on `default.vue`'s `flex-1` slot container allows `AccountPageShell`'s `flex-1` to stretch seamlessly down to the footer even on short views (such as loading states or the upload step on `/account/cv`), whereas `min-h-screen` on a child of `default.vue` would push the footer below 100vh. Block-level children on all other pages remain unaffected (default `align-self: stretch`).
  - `pt-24` (`96px`) clears `default.vue`'s fixed `min-h-16` (`64px`) navbar (the mockups used `py-8` only because their mock header was `sticky`).
- **Alternatives rejected:**
  - A dedicated `account.vue` layout: duplicates `default.vue`'s SEO canonicals/hreflang logic, header, footer, cookie banner, and toast host.
  - Setting `bg-secondary-100/60` on `default.vue` conditionally via `route.meta`: couples global layout to page-specific styling when a shared `AccountPageShell` component avoids duplication across the three pages cleanly.
- **Testing note (`CODE_STANDARDS.md` §8):** `AccountPageShell.vue` is a thin presentational `<slot />` wrapper with no logic, so it does not require a component unit test.

### 2. Responsive Breakpoint (`min-[900px]:` vs. `lg:`)

- **Decision:** Use Tailwind v4's `min-[900px]:` breakpoint for the two-column dashboard grid, settings sidebar grid, and sticky desktop nav, alongside `sm:` (640px) and `md:` (768px) for inner spacing/sub-grids.
- **Rationale:** Matches the approved mockups' `@4xl:` (`56rem = 896px`, documented in `account-home.html` Design notes as `"from about 900px"`) directly in viewport coordinates without wrapping the whole page in `@container` or delaying desktop columns until `1024px`. Below `900px` (e.g. `768px` tablet and `390px` mobile), all columns collapse in mobile reading order.

### 3. Account Home (`app/pages/account/index.vue`) & Salary Route Helper (`app/helpers/utility.ts`)

- **Welcome banner (`data-testid="account-home"`):**
  - Full-width `bg-linear-to-br from-primary-600 via-primary-700 to-secondary-700 rounded-3xl p-6 md:p-8 text-white shadow-xl relative overflow-hidden` with two `aria-hidden="true"` translucent circles.
  - Left: `<h1>` greeting (`account.consumer.home.greeting`) and status subtitle (`account.consumer.home.subtitle-complete` vs. `subtitle-incomplete`, marked `[JOSH_WORDING: ...]`).
  - Right: `NuxtLink` to `/account/settings` (`Settings` icon + `account.consumer.home.settings`) and `<button data-testid="sign-out">` (`LogOut` icon + `account.consumer.home.sign-out`).
- **States before the dashboard (unchanged order):** `<AccountVerifyEmail>` (unverified) and `<AccountDisplayNamePrompt>` (`profile.displayName === null`) stay above everything, as today. The welcome banner renders only when `profile.displayName !== null` (the greeting needs the name), replacing today's `v-else` header card in the same position. The subtitle MUST NOT claim a saved CV: nothing from a CV is saved until `saved-cvs`.
- **Two-column main grid (`min-[900px]:grid-cols-5 gap-6 mt-6`, shown when `profile.displayName !== null`):**
  - **Left (`min-[900px]:col-span-3`):**
    - Incomplete profile (`!isConsumerProfileComplete(profile)`): `data-testid="profile-onboarding"` white card with `User` icon tile (`bg-primary-100 text-primary-700`), title, intro, and `<AccountProfileForm mode="onboarding" />`.
    - Complete profile: `data-testid="profile-summary"` white card with `User` icon tile, `"Your profile"` heading, `"Edit in settings"` link with `Pencil` icon, a `from-primary-50 to-white border-primary-100` role highlight box (`Briefcase` icon tile, `profile.jobTitle`, `SOC {{ profile.socCode }}` — keeping today's summary content), `sm:grid-cols-2` cards for Area (`MapPin`) and Salary (`Banknote`, `data-testid="profile-summary-salary"`), and the consent indicator line (`ShieldCheck`).
  - **Right (`min-[900px]:col-span-2`):**
    - `data-testid="cv-card"` white card (`flex flex-col`) with `FileText` icon tile (`bg-secondary-100 text-secondary-700`), heading, today's `account.consumer.home.cv-body` text, and `pt-5 mt-auto` `<NuxtLink to="/account/cv" data-testid="cv-card-link">` with `Upload` icon.
- **"What next" row (`v-if="isConsumerProfileComplete(profile)"`, `data-testid="what-next"`):**
  - Renders **only** when the profile is complete so the link always has a valid role, SOC code, area, and salary.
  - Uppercase `h2` (`account.consumer.home.what-next.title`, `[JOSH_WORDING: What next]`), `grid gap-4 md:grid-cols-3`, and a single `<NuxtLink :to="checkPayRoute" data-testid="what-next-check-pay">` card (`p-5 border shadow-sm rounded-2xl border-primary-200 bg-primary-50 hover:bg-primary-100`) with a `Banknote` icon tile (`bg-primary-600 text-white`), title (`[JOSH_WORDING: Check your pay]`), and subtitle (`[JOSH_WORDING: See how {amount} compares for {role} in {location}.]`).
- **Salary route helper (`buildConsumerSalaryRoute` in `app/helpers/utility.ts`):**
  - Pure function taking `{ jobTitle, socCode, location, salary, country }` (returning `RouteLocationRaw` `{ path, query }` or `null` when `jobTitle` is empty).
  - Reuses `slugify` in `app/helpers/utility.ts`:
    - `path`: `location ? `/salary/${slugify(jobTitle)}/${country}/${slugify(location)}` : `/salary/${slugify(jobTitle)}/${country}``
    - `query`: `{ q: jobTitle, ...(socCode ? { gov_id: socCode } : {}), ...(salary && salary > 0 ? { compare: String(salary) } : {}) }`
  - Passing `compare` matches `BaseSearchForm.vue`'s contract so the landed result page immediately displays the user's MCA score and salary comparison, while `useAnalyticsConsent.ts` strips query strings from GA (`CODE_STANDARDS.md` §9.8) and `NowWhatCta.vue` continues using in-memory `profilePrefill` for `/salary -> /account/signup`.

### 4. Account Settings (`app/pages/account/settings.vue` & `app/components/Account/ProfileForm.vue`)

- **Header:** Back link to `/account` (`ArrowLeft` icon) and `<h1>` (`account.consumer.settings.title`), followed by `<AccountVerifyEmail>` when unverified.
- **Grid (`grid items-start gap-6 mt-6 min-[900px]:grid-cols-4`):**
  - **Side / Mobile Chip Nav (`<nav aria-label="...">`):**
    - `flex gap-2 pb-1 overflow-x-auto min-[900px]:flex-col min-[900px]:sticky min-[900px]:top-24 text-sm font-bold`
    - Four anchor links (`#account`, `#profile`, `#privacy`, `#danger`) with `shrink-0` and `lucide-vue-next` icons (`User`, `Briefcase`, `Shield`, `Trash2`).
    - Reactive `activeSection` highlights the selected chip (`bg-primary-600 text-white shadow-md`, or `bg-red-600 text-white shadow-md` for `#danger`) on click and syncs with `route.hash` on mount. The `#profile` and `#privacy` links render only when `profile` is loaded (`v-if="profile"`), the same condition as their cards, so the menu never points at a missing section.
  - **Right Column (`min-[900px]:col-span-3 space-y-6`):**
    - `#account` card (`scroll-mt-24`): `User` icon tile (`bg-primary-100 text-primary-700`), `grid gap-6 mt-5 md:grid-cols-2` for Email (`data-testid="settings-email"`, `Check` icon when verified) and inline Display name form (`data-testid="settings-display-name"`, Save button keeping exact `'Save'` text), plus `md:col-span-2` Password (`data-testid="settings-reset"`) and Sign out (`data-testid="sign-out"`).
    - `#profile` card (`v-if="profile"`, `data-testid="settings-profile"`, `scroll-mt-24`): `Briefcase` icon tile (`bg-secondary-100 text-secondary-700`), `<AccountProfileForm mode="settings" />`.
    - **`ProfileForm.vue` mode differences:**
      - In `mode === 'settings'`: wrap Location (`AmIInputAutocomplete`) and Salary (`AmIInputGeneric` + Salary converter trigger) in `grid gap-5 md:grid-cols-2`, omit the `payDataConsent` card from the template, and omit `payDataConsent` from `updateProfile(...)` payload (`{ salary, socCode, location }`).
      - In `mode === 'onboarding'`: keep existing stacked layout and `payDataConsent` card inside `ProfileForm.vue` so `/account` onboarding is unchanged.
    - `#privacy` card (`v-if="profile"`, `data-testid="settings-privacy"`, `scroll-mt-24`): `Shield` icon tile (`bg-positive-100 text-positive-700`), `grid gap-4 mt-5 md:grid-cols-2` holding:
      1. The optional pay-data consent card (`data-testid="profile-consent"`, `data-testid="profile-consent-input"`) using the exact `account.profile.pay-data-consent.*` strings, toggling immediately via `updateProfile({ payDataConsent: next })` with a `consentBusy` lock, translated success/error toast, and state rollback if the API call fails.
      2. A secondary info card linking to `/privacy-policy` (`[JOSH_WORDING: ...]`), giving visual balance in `md:grid-cols-2` until `saved-cvs` introduces the Saved CVs tile there.
    - `#danger` card (`scroll-mt-24`): `border-red-200 bg-linear-to-br from-red-50 to-white`, red `Trash2` icon tile (`bg-red-100 text-red-600`), and solid red `bg-red-600 hover:bg-red-700 text-white` button (`data-testid="delete-account-open"`).

### 5. CV Page (`app/pages/account/cv.vue`)

- Wraps content in `<AccountPageShell>`.
- Moves the `<NuxtLink to="/account">` back link (`ArrowLeft` icon), `<h1>` (`account.cv.title`), and `<p>` (`account.cv.intro`) above the white `rounded-3xl` card containing `<AccountCvUpload ... />`, keeping `data-testid="cv-page"` on the outer authenticated block (`v-if="!loading && !error && profile"`). Leaves `AccountCvUpload.vue` untouched.

## Risks / Trade-offs

- **`default.vue` slot wrapper becomes `flex flex-col`:** it touches every default-layout page (margins no longer collapse through the wrapper; children stretch). Check `/`, a `/salary/**` result and `/explorer` visually before pushing (task 3.3).

- **Moving `profile-consent-input` out of `settings-profile` into `settings-privacy`:** `e2e/consumer-profile.spec.ts:349-359` currently scopes `getByTestId('profile-consent-input')` inside `settings-profile` and asserts a single `PATCH /api/account` payload containing both salary and `payDataConsent`. Updating that test to verify `settings-profile` and `settings-privacy` separately aligns with the approved mock-up (`settings.html`) and existing `PATCH /api/account` partial-update semantics.
- **Immediate toggle save on `#privacy`:** An immediate `PATCH` on checkbox change avoids adding an extra "Save privacy" button that isn't in `settings.html`, at the minor cost of needing a `consentBusy` guard + error rollback so rapid clicks or 429/503 errors never leave the checkbox out of sync with `profile.payDataConsent`.
- **`min-[900px]:` arbitrary breakpoint:** Tailwind v4 generates it cleanly with zero custom CSS; the alternative (`lg:` = 1024px) would keep 900px–1023px screens single-column contrary to the 900px design note.
