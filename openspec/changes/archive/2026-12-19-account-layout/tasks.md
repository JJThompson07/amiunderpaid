<!-- cspell:ignore testid testids -->

# Tasks

## 1. Salary Route Helper & Unit Tests

- [x] 1.1 Add `buildConsumerSalaryRoute` to `app/helpers/utility.ts` reusing `slugify`: given `{ jobTitle, socCode, location, salary, country }`, return `null` when `jobTitle` is null/blank, otherwise `{ path: '/salary/<slugify(jobTitle)>/<country>[/<slugify(location)>]', query: { q: jobTitle, ...(socCode ? { gov_id: socCode } : {}), ...(salary && salary > 0 ? { compare: String(salary) } : {}) } }`. Verify with `pnpm typecheck`.
- [x] 1.2 Add unit tests for `buildConsumerSalaryRoute` in `app/helpers/tests/utility.spec.ts` covering complete profile (role + SOC + location + salary), missing location, missing SOC/salary, and null/blank `jobTitle` returning `null`, confirming ≥80% coverage across all four metrics with `pnpm test:coverage`.

## 2. Internationalisation (`CODE_STANDARDS.md` §6)

- [x] 2.1 Update `i18n/locales/en-GB/account.json` and `i18n/locales/en-US/account.json` in lockstep with all new visible copy (marking unapproved wording with `[JOSH_WORDING: ...]`, and keeping existing keys such as `account.consumer.settings.save: "Save"` unchanged):
  - `account.consumer.home.subtitle-complete` and `account.consumer.home.subtitle-incomplete` (`[JOSH_WORDING: ...]`)
  - `account.consumer.home.what-next.title` (`[JOSH_WORDING: What next]`), `account.consumer.home.what-next.check-pay.title` (`[JOSH_WORDING: Check your pay]`), and `account.consumer.home.what-next.check-pay.body` (`[JOSH_WORDING: See how {amount} compares for {role} in {location}.]`)
  - `account.consumer.settings.nav.{account,profile,privacy,delete}` (`[JOSH_WORDING: ...]`), `account.consumer.settings.nav-label` (accessible `<nav>` aria-label), `account.consumer.settings.privacy.{title,saved,policy-title,policy-body,policy-link}` (`[JOSH_WORDING: ...]`)
- [x] 2.2 Run `pnpm lint:i18n` and confirm zero missing or mismatched keys between `en-GB` and `en-US`.

## 3. Shared Shell, Layout & Background Isolation

- [x] 3.1 Update `app/layouts/default.vue` so the `<slot />` wrapper is `<div class="flex-1 flex flex-col">`, keeping `bg-slate-50` on the layout root so no other route inherits the account background. Verify existing non-account pages still build cleanly with `pnpm typecheck`.
- [x] 3.2 Create `app/components/Account/PageShell.vue` using Tailwind utilities only (zero `<style scoped>`): `<div class="flex-1 bg-secondary-100/60"><section class="max-w-6xl px-4 pt-24 pb-12 mx-auto space-y-6 md:px-8"><slot /></section></div>` (clearing `default.vue`'s fixed `min-h-16` header). Verify component naming and template rules pass `pnpm lint`.
- [x] 3.3 Run `pnpm dev` and compare `/`, one `/salary/**` result page and `/explorer` at desktop and mobile widths before and after 3.1 (spacing, footer position). Record the result here.
  - Result (2026-12-19, `pnpm dev`): `/`, `/salary/software-engineer/uk/leeds` and `/explorer` at 1440px, and `/` at 390px, match before and after; only the moving marquee differs.

## 4. Account Home (`/account`) Rebuild

- [x] 4.1 Rebuild `app/pages/account/index.vue` inside `<AccountPageShell>` using `lucide-vue-next` icons (`Banknote`, `Briefcase`, `FileText`, `LogOut`, `MapPin`, `Pencil`, `Settings`, `ShieldCheck`, `Upload`, `User`), alphabetically sorted imports, and pure Tailwind utilities:
  - Keep `definePageMeta({ country: 'uk', middleware: ['consumer-enabled', 'consumer'] })` unchanged (UK-only, switch-gated).
  - Keep `<AccountVerifyEmail>` and `<AccountDisplayNamePrompt>` above the banner exactly as today; render the banner only when `profile.displayName !== null`. The subtitle's `[JOSH_WORDING]` placeholder must not claim a saved CV.
  - Welcome banner (`data-testid="account-home"`): `bg-linear-to-br from-primary-600 via-primary-700 to-secondary-700`, white text, decorative circles (`aria-hidden="true"`), status subtitle, Settings `NuxtLink`, and Sign out button (`data-testid="sign-out"`).
  - Responsive 5-column grid (`grid gap-6 mt-6 min-[900px]:grid-cols-5`): `min-[900px]:col-span-3` holding `data-testid="profile-onboarding"` or `data-testid="profile-summary"` (keeping today's `profile.jobTitle` and `SOC {{ profile.socCode }}` display — no matched-role UI — inside a `from-primary-50 to-white` highlight card, plus `sm:grid-cols-2` Area/Salary cards with `data-testid="profile-summary-salary"` and consent status), and `min-[900px]:col-span-2` holding `data-testid="cv-card"` with `data-testid="cv-card-link"` pushed to bottom (`pt-5 mt-auto`).
  - "What next" section (`v-if="isConsumerProfileComplete(profile)"`, `data-testid="what-next"`): `grid gap-4 md:grid-cols-3` containing **only** the "Check your pay" `<NuxtLink :to="checkPayRoute" data-testid="what-next-check-pay">` built via `buildConsumerSalaryRoute(profile)` (zero Phase 3 cards).
  - Verify `pnpm typecheck` and `pnpm lint` pass.

## 5. Settings (`/account/settings`) & Profile Form Rebuild

- [x] 5.1 Update `app/components/Account/ProfileForm.vue`:
  - In `mode === 'settings'`, lay out Location (`AmIInputAutocomplete`) and Salary (`AmIInputGeneric` + Salary converter button) side by side on desktop (`grid gap-5 md:grid-cols-2`).
  - In `mode === 'settings'`, omit the `payDataConsent` card from the template and omit `payDataConsent` from the `updateProfile` patch (`{ salary, socCode, location }`) so Privacy and data owns consent; keep `mode === 'onboarding'` unchanged (including `payDataConsent`).
  - Verify `pnpm typecheck` and `pnpm lint` pass.
- [x] 5.2 Rebuild `app/pages/account/settings.vue` inside `<AccountPageShell>` using `lucide-vue-next` icons (`ArrowLeft`, `Briefcase`, `Check`, `Shield`, `Trash2`, `User`), keeping `definePageMeta({ country: 'uk', middleware: ['consumer-enabled', 'consumer'] })`:
  - Header with `/account` back link, `<h1>`, and `<AccountVerifyEmail>`.
  - Responsive layout (`grid items-start gap-6 mt-6 min-[900px]:grid-cols-4`): sticky sidebar / horizontal scrollable mobile chips `<nav>` (`#account`, `#profile`, `#privacy`, `#danger`) with active section state (`bg-primary-600 text-white` / `bg-red-600 text-white` for `#danger`) and `scroll-mt-24` on section cards. The `#profile` and `#privacy` links render only when `profile` is loaded (`v-if="profile"`), matching their cards.
  - `#account` card (`User` icon tile, `md:grid-cols-2` Email with `data-testid="settings-email"`, inline Display name form with `data-testid="settings-display-name"` and exact `'Save'` button label, shared password notice + `data-testid="settings-reset"`, and `data-testid="sign-out"`).
  - `#profile` card (`v-if="profile"`, `data-testid="settings-profile"`, `Briefcase` icon tile, `<AccountProfileForm mode="settings" />`).
  - `#privacy` card (`v-if="profile"`, `data-testid="settings-privacy"`, `Shield` icon tile, `md:grid-cols-2` holding `data-testid="profile-consent"` / `data-testid="profile-consent-input"` plus a `/privacy-policy` info card). Implement immediate toggle persistence via `updateProfile({ payDataConsent })` with a `consentBusy` lock, translated toast on success, and error handling (`errorMessage(caught)` toast + checkbox rollback on 429/503/network failure).
  - `#danger` card (`border-red-200 bg-linear-to-br from-red-50 to-white`, red `Trash2` icon tile, solid red `data-testid="delete-account-open"` button).
  - Verify `pnpm typecheck` and `pnpm lint` pass.

## 6. CV Page (`/account/cv`) Frame Rebuild

- [x] 6.1 Update `app/pages/account/cv.vue` to wrap content in `<AccountPageShell>` (`max-w-6xl`, tinted background, keeping `definePageMeta({ country: 'uk', middleware: ['consumer-enabled', 'consumer'] })`), moving the `/account` back link, `<h1>`, and intro above the white `rounded-3xl` card wrapping `<AccountCvUpload ... />` (keeping `data-testid="cv-page"` on the authenticated wrapper and leaving `AccountCvUpload.vue` unchanged). Verify `pnpm typecheck` and `pnpm lint` pass.

## 7. Playwright E2E Tests (Mocked Endpoints Only, `CODE_STANDARDS.md` §10)

- [x] 7.1 Audit and update `e2e/consumer-profile.spec.ts` (keeping all mocked Firebase/API/Algolia routes, cookie-banner **Decline**, and blocked GA/GTM requests):
  - Update `settings edits the profile and the optional consent` (`lines 344–360`) so `settings-profile` saves `{ salary: 52000, socCode: '2134', location: 'Warwick' }` and `settings-privacy`'s `profile-consent-input` saves `{ payDataConsent: true }` via `PATCH /api/account`.
  - Add a test where the consent `PATCH` is mocked to fail (503): the error toast shows and the checkbox returns to its previous state.
  - Add a test that the welcome banner is absent while the display-name prompt shows, and that the verify-email banner still renders above it for an unverified user.
  - Add an e2e check confirming `/account`'s "What next" section renders only the single "Check your pay" card (`data-testid="what-next-check-pay"`) linking to `/salary/<role-slug>/uk/<location-slug>` with `gov_id` and `compare`, and zero Phase 3 cards.
  - Add desktop (`1280x800`) vs. mobile (`390x844`) e2e layout checks verifying: (a) on `/account`, `profile-summary` and `cv-card` sit side by side (`box1.x + box1.width <= box2.x`) at 1280px and stack vertically (`box1.y + box1.height <= box2.y`) at 390px; (b) on `/account/settings`, the section `<nav>` sits beside `settings-profile` on desktop and on mobile renders its chips on one row (all chip boxes share the same `y`) above the first card (`nav.y + nav.height <= card.y`), and Area/Salary inputs sit side by side on desktop; (c) `/` and `/account/login` do not render the account tinted background (`AccountPageShell`).
- [x] 7.2 Run `pnpm test:e2e e2e/consumer-auth.spec.ts e2e/consumer-profile.spec.ts e2e/cv-upload.spec.ts` and confirm every spec passes.

## 8. Final Verification Gate

- [x] 8.1 Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage`, `pnpm test:e2e`, `pnpm test:rules`) and confirm exit code `0` with ≥80% per-file coverage across all included files.
- [x] 8.2 Run `agy-pr-review -p -b main` (after checking `command -v agy-pr-review`), resolve any real findings as separate commits, and re-run `pnpm test:verify`.

## Workflow follow-up

- Archive `account-layout` and sync `openspec/specs/consumer-profile/spec.md` (`pnpm dlx @fission-ai/openspec archive account-layout --yes`), re-run `pnpm test:verify`, commit, push `feat/account-layout`, and open the PR to `main` with the `AGENTS.md` §5 Verification table.
