# Backlog

Pre-existing issues found while working on something else, including the "pre-existing issues" section of an `agy-pr-review` report (AGENTS.md §3, Phase 3). They're logged here instead of being fixed on an unrelated branch. Each entry says where it was found and how it was verified. When an entry is fixed, move it to **Resolved** in the PR that fixes it, with the date and how the fix was confirmed.

## Open

- **Local dev SSR renders raw i18n keys.** Under `pnpm dev`, server-rendered pages show keys like `meta.index.title`, and the log reports `Not found '<key>' key in 'en' locale messages`: SSR resolves the locale `en`, which has no messages. The client hydrates with the right strings, and production and e2e (`E2E=true`, no `differentDomains`) are unaffected. _Found 2026-11-28 during `site-separation`; reproduced on `main` @ `5702a9a`._
- **`app/components/Section/Negotiation.vue` breaks three CODE_STANDARDS rules.** These lines predate #171:
  - Explicit `import { computed, ref } from 'vue'`, against §2's auto-import rule.
  - Hardcoded email subject `` `Salary Review Discussion - ${props.title} Role` `` in `emailSubject`, against §6's no-hardcoded-strings rule.
  - `$t()` calls inside `<script setup>` (`emailBody`, `cards`) instead of `const { t } = useI18n()` (§6).
    _Raised by `agy-pr-review` on PR #171, 2026-11-29; confirmed by reading the file._
- **Hardcoded consumer strings**, against CODE_STANDARDS §6's no-hardcoded-strings rule: "Salary Converter" in `app/components/BaseSearchForm.vue` (~line 131) and "Data as of" in `app/pages/salary/[title]/[country]/[[location]].vue` (~line 219). _Raised by `agy-pr-review` on PR #172, 2026-11-29; confirmed by reading the file._
- **Live result pages ship `http://localhost` in `og:image` and JSON-LD breadcrumbs.** `/salary/**` is ISR-cached and host-blind, so `useRequestURL().origin` resolves to the function's own origin. Production `www.amiunderpaid.co.uk/salary/software-engineer/uk` has `og:image` = `http://localhost/amiunderpaid-og.png`. **Already fixed on `feature/benchmarkmyrole-api`** (PR #172, `countryOrigin()`), and it ships to production when that branch merges to `main`. Move to Resolved then. _Raised by `agy-pr-review` on PR #172, 2026-11-29; confirmed with `curl` against production._
- **hreflang alternates for `/` omit the trailing slash the canonical has.** In `app/layouts/default.vue`, the canonical is built as `${baseUrl}${cleanPath || '/'}` (`https://www.amiunderpaid.co.uk/`), but the hreflang links use `${cleanPath}` (`https://www.amiunderpaid.co.uk`). Search engines treat these as the same URL, so the effect is cosmetic, but they should match. _Raised by `agy-pr-review` on PR #172, 2026-11-29; confirmed by reading the file._
- **Content pages pass eager `t(...)` values to `useSeoMeta`** instead of getters (`() => t(...)`), so their titles and descriptions don't follow a client-side locale change. Affects `about.vue`, `data-sources.vue`, `how-it-works.vue`, `insights/industry-trends/index.vue`, `mca-score.vue` and `privacy-policy.vue`. `Brand/AmI/Home.vue` and `layouts/developer.vue` already use getters. _Raised by `agy-pr-review` on PR #172, 2026-11-29; confirmed by reading the files._
- **`AmI/Card/Role.vue` shows a `£0 - £X` range when only a max salary is set.** `hasRange` uses `[salaryMin, salaryMax].filter(Boolean) && …`, but `.filter()` returns an array, which is always truthy. So `salaryMin: 0, salaryMax: 50000` renders `£0 - £50,000` instead of `£50,000`. Fix: `Boolean(salaryMin) && Boolean(salaryMax) && salaryMax !== salaryMin`, with a component test. _Raised by `agy-pr-review` on PR #172, 2026-11-29; confirmed by reading the file._

## Resolved

- **Live Stripe webhook was registered on the apex domain, which redirects** (`https://amiunderpaid.com/api/stripe/webhook` → `307` to `www`). The owner repointed it to `https://www.amiunderpaid.com/api/stripe/webhook` on 2026-11-29. `curl -X POST` confirms the new URL reaches the handler with no redirect (`400` = no signature). _Found during `site-separation` task 1.3._
