## 1. Pre-flight (verify real state before removing anything)

- [x] 1.1 **Stripe live mode** (the user runs this in the Dashboard, or with a read-only live key): count active/trialing/past_due subscriptions on territory prices. If there are any, **stop** and ask the user how to handle them. Record the count (expected 0).
- [x] 1.2 List the live webhook endpoints' URL hosts. That decides whether `/api/stripe/webhook` stays on the benchmarkmyrole allowlist (design D3).
- [x] 1.3 Firebase Console → Authentication → Templates: record the email action URL. That decides whether `/auth/**` stays on the benchmarkmyrole allowlist.
- [x] 1.4 Re-count in production Firestore: `territory_category_owners`, `leads`, `recruiter_contact_settings`, and users with `role == 'recruiter'`. **User decision:** notify the recruiter-role accounts (3 as of 2026-11-10) that the portal is closing, or not.
- [x] 1.5 **User decision:** reword the recruiter clauses in `i18n/locales/*/terms-and-conditions.json` (10 mentions in en-GB), or leave the legal text for now. Don't edit legal copy without an answer.
- [x] 1.6 ONS Geoportal: confirm the current "Regions" and "Counties and Unitary Authorities" BUC GeoJSON dataset names and vintage. Then check that every UK Table 7.7a `id_code` in Firestore (all-roles records) either is a CTYUA code in that vintage or maps to one through `shared/data/uk-geo.json`. Record the unmapped count; if it's above 5%, revisit design D4 before building the explorer.
- [x] 1.7 Confirm `api-keys-metering-billing` is merged (the webhook's API branch and `/dashboard` exist), since the redirects target `/dashboard`.

**Pre-flight results (2026-11-30):**

- 1.1: the user checked the live Stripe Dashboard: **0** active/trialing/past_due territory subscriptions.
- 1.2: the live webhook endpoint is on an amiunderpaid host, so `/api/stripe/webhook` leaves the benchmarkmyrole allowlist.
- 1.3: the Identity Toolkit config gives the email action URL `https://amiunderpaid.com/auth/action`, so `/auth/**` leaves the benchmarkmyrole allowlist.
- 1.4: production has `territory_category_owners` 0, `leads` 0, `recruiter_contact_settings` 2 and `users` with `role == 'recruiter'` 3. **User decision:** don't notify them.
- 1.5: `terms-and-conditions.json` (both locales) was an unpublished recruiter-only draft: no import, page or link, and its only consumer is `openspec/future-proposals/add-terms-and-conditions-acceptance`. **User decision:** delete both. No published legal text changes.
- 1.6: these Geoportal layers exist: `Regions_December_2025_Boundaries_EN_BUC` (England's 9 regions), `Counties_and_Unitary_Authorities_December_2025_Boundaries_UK_BUC` (218 codes, exactly the set of CTYUA codes in `shared/data/uk-geo.json`), and `Countries_December_2025_Boundaries_UK_BUC` (Wales, Scotland and NI as region-level polygons). Table 7.7a all-roles records: 782 docs, 393 distinct codes (2025: 393, 2026: 389). 206 are CTYUA codes, 164 are LAD-only (E07 districts, which map to a CTYUA through `uk-geo.json`), and 12 are regions or countries. The 11 left over are aggregates with no map area: K02/K03/K04, E92 is counted as a country, E11 metropolitan counties and E13 Inner/Outer London. **0% of area codes are unmapped.**
- 1.7: PR #179 was merged into `feature/benchmarkmyrole-api` on 2026-11-30.

## 2. Results pages and navigation (stop rendering recruiter UI)

- [x] 2.1 `app/pages/salary/[title]/[country]/[[location]].vue` and `app/pages/jobs/[title]/[country]/[[location]].vue`: remove the "Take action" recruiter grid, `AmIRecruiterButton`, `AmICardLeadContact`, `AmILeadFloatingButton`, `useRecruiterCards` and `hasRecruiters`.
- [x] 2.2 `app/composables/useAffiliateOfferToast.ts`: drop the `hasRecruiters` option. Update `app/composables/tests/useAffiliateOfferToast.spec.ts` and callers.
- [x] 2.3 `app/composables/useJobSearchEngine.ts`: remove the recruiter-card comment block, which describes integration that no longer exists.
- [x] 2.4 `app/components/AmI/NavBar.vue`: remove `recruiterLinks`, the `isRecruiter` branches and the admin `recruiters`/`banding` links. Remove the matching `navbar.*` i18n keys from both locales.
- [x] 2.5 Rename `app/composables/useRecruiterAuth.ts` → `app/composables/useAuth.ts` (export `useAuth`). Logout navigates to `/`. Update `app/components/Modal/ForgotPassword.vue`, `app/components/Toast/EmailVerification.vue` and the developer portal pages from `api-keys-metering-billing`, and rename the spec to `app/composables/tests/useAuth.spec.ts`.
- [x] 2.6 `app/pages/auth/reset-password.vue`: the success action goes to `/` (amiunderpaid) or `/login` (benchmarkmyrole, by `$siteBrand`; non-ISR route). Replace the `account.reset-password.success.action.recruiter` key in both locales.
- [x] 2.7 `app/composables/useUserRole.ts`: drop `isRecruiter`, and update `app/composables/tests/useUserRole.spec.ts` and `app/layouts/default.vue` usages.

**Section 2 notes (2026-11-30):**

- 2.3: the jobs engine's `adzunaCategory` existed only for `useRecruiterCards` (its own comment said so), so it went too, along with its three tests.
- 2.4: the nav's Partners group (`/recruiter/login`) and the recruiter logout button are gone. The Insights group now links `/explorer` (`navbar.explorer`); `.com` 301s it to `.co.uk`. The "For employers & developers" CTA is `amiunderpaid-seo-funnel` 5.2.
- 2.5: the plan assumed the developer portal and email verification use this composable. They don't: the portal has its own `useDeveloperAccount` with its own verify-email, and `ToastEmailVerification` was mounted only on the recruiter dashboard, so it's deleted. `login`, `logout`, `resendVerificationEmail` and `reloadUser` had only recruiter callers, so `useAuth` keeps just `resetPassword` (the forgot-password modal in `AmIFormLogin`, used by `/admin/login`). The plan's "logout navigates to `/`" has nothing left to apply to.
- 2.6: 1.3 showed `/auth/**` is served only on amiunderpaid, so the `$siteBrand` `/login` branch could never run. Success goes to `/` (`account.reset-password.success.action.home`).

## 3. Routing, then deletion (exhaustive list from `grep -rliE "recruiter|territor|leads?"`, 2026-11-12)

- [x] 3.1 `shared/utils/hostRouting.ts`: add the design D2 recruiter redirects first, narrow the benchmarkmyrole allowlist per design D3 (using 1.2/1.3), add the `/explorer` `.com` → `.co.uk` rule and the `/admin/{recruiters,banding}` → `/admin` courtesy redirects, and remove the `// TEMPORARY` comments. Extend `shared/utils/tests/hostRouting.spec.ts` with every new spec scenario plus the compiled-route equivalence test.
- [x] 3.2 Delete pages and layout:
  - `app/pages/recruiter/{dashboard,leads,login,onboarding,profile}.vue`
  - `app/pages/recruiter/territories/{index,edit}.vue`
  - `app/pages/recruiter/.DS_Store`
  - `app/pages/admin/{recruiters,banding}.vue`
  - `app/layouts/loginLayout.vue`
- [x] 3.3 Delete components:
  - `app/components/Territory/{DashboardMatrix,List,Map,NonContiguousRegions,ScheduleMatrix}.vue`
  - `app/components/Modal/{CancelTerritory,RequestAccess}.vue`
  - `app/components/Toast/NationalConfirmation.vue` (+ `Toast/tests/NationalConfirmation.spec.ts`)
  - `app/components/AmI/RecruiterButton.vue` (+ `AmI/tests/RecruiterButton.spec.ts`)
  - `app/components/AmI/LeadFloatingButton.vue`
  - `app/components/AmI/Card/LeadContact.vue`
- [x] 3.4 Delete composables and their specs:
  - `app/composables/{useRecruiterCards,useTerritories,useTerritoryClaims,useScheduleMath,usePricing,useContactSettings}.ts`
  - `app/composables/tests/{useRecruiterCards,useTerritories,useTerritoryClaims,useScheduleMath,usePricing}.spec.ts` (and the `useContactSettings` spec if present)
- [x] 3.5 Delete middleware: `app/middleware/{recruiters,recruiter-verified}.ts`.
- [x] 3.6 Delete server routes and their specs:
  - `server/api/admin/recruiters/{accept,discount,index.get,reject,set-national}.ts` + `tests/*`
  - `server/api/user/leads/submit.post.ts` + `tests/submit.spec.ts`
  - `server/api/user/recruiter/{contact-settings,request-access}.post.ts` + `tests/*`
  - `server/api/user/search/recruiter-card.get.ts` + `tests/recruiter-card.spec.ts`
  - `server/api/stripe/{create-checkout,cancel-territory}.post.ts` + `tests/{create-checkout,cancel-territory}.spec.ts`
- [x] 3.7 Delete server utilities: `server/utils/{territoryFulfillment,billingAlerts}.ts` + `server/utils/tests/territoryFulfillment.spec.ts` (and the `billingAlerts` spec if present). Grep first that nothing else imports `billingAlerts`.
- [x] 3.8 `server/api/stripe/webhook.post.ts`: remove the territory `checkout.session.completed` and `customer.subscription.deleted` branches. Keep signature verification, `stripe_events` dedup and the API branch. Rewrite `server/api/stripe/tests/webhook.spec.ts` for the remaining behaviour, including the modified dedup scenarios.
- [x] 3.9 Delete `scripts/migrate-territory-claims.ts`, `utils/bands/{uk,usa}.ts` and `utils/tests/bands-{uk,usa}.spec.ts`.
  - Remove the `Territory`/`USATerritory` types and `RECRUITER_TERRITORIES_{UK,USA}` from `utils/locations/{uk,usa}.ts`, keeping `ONS_LOCATIONS` and the US location tables.
  - Update `utils/tests/locations-{uk,usa}.spec.ts`.
  - Remove `TerritoryClaim`/`NationalStatus` from `shared/utils/types.ts` if unused.
- [x] 3.10 `server/middleware/rate-limit.ts`: remove the `/api/user/leads/submit` and `/api/user/recruiter/request-access` entries, and update `server/middleware/tests/rate-limit.spec.ts` to the new spec scenario (`/api/user/suggestion`).
- [x] 3.11 `server/routes/robots.txt.ts`: drop `Disallow: /recruiter/` (it now redirects), and update `server/routes/tests/robots.txt.spec.ts`.
- [x] 3.12 i18n: delete `i18n/locales/{en-GB,en-US}/recruiter.json` and remove its import from both `index.ts`. Remove recruiter keys from `account.json`, `faq.json`, `login.json`, `navbar.json` and `sections.json`, plus `terms-and-conditions.json` per 1.5. Run `scripts/check-i18n.ts` (in `pnpm lint`) to catch orphans.
- [x] 3.13 e2e: delete `e2e/{recruiter-dashboard,recruiter-profile,recruiter-territories,checkout,login}.spec.ts`. Update `e2e/{job-search,affiliate-toast}.spec.ts` to drop recruiter-card mocks and assertions.
- [x] 3.14 Re-run `grep -rliE "recruiter|territor|leadcontact|useScheduleMath|usePricing" app server shared utils e2e scripts`. The only remaining hits should be generic words (`searchRelevance.ts`'s `'recruiter'` job-title token, "territorial", the `affiliates.ts` comment). Explain any other hit or remove it.
- [x] 3.15 `server/utils/emailTemplate.ts` stays (generic and tested). Confirm `pnpm test:coverage` doesn't flag it. If `resolveBrandFromHost` now has no caller, delete just that function and its tests.

**Section 3 notes (2026-11-30):**

- 3.1 allowlist: `/api/__session` stays on benchmarkmyrole as well as `/api/developer/**`. nuxt-vuefire mints the session cookie there after the portal's Firebase sign-in, so redirecting it would break portal login. `/openapi.json` is now listed explicitly; it used to match the root static-file wildcard, which is gone. The `app.vue` session ping (`/api/analytics/session`) on benchmarkmyrole now redirects and fails silently; it is fire-and-forget.
- 3.1 redirects: these use the table's shared `REDIRECT_STATUS` (302 until site-separation 6.5 flips every rule to 301), and they keep the query string, because Vercel appends it to every edge redirect (D2's "drop the query" can't be expressed there). There is no `/admin` index page, so the retired admin pages go to `/admin/admin-actions`. The recruiter rules also run on `api.benchmarkmyrole.com`, ahead of its docs redirect.
- 3.6: deleting `server/api/user/search/recruiter-card.get.ts` emptied `server/api/user/search/`.
- 3.7: `billingAlerts.ts` had no spec, and its only callers were `create-checkout` and the webhook.
- 3.8: the webhook is now signature verification plus the API branch. `stripe_events` dedup lives in `applyApiBillingEvent`; its fake transaction now enforces reads-before-writes and `create()` on an existing doc, with a new concurrent-delivery test for the MODIFIED dedup scenarios.
- 3.9: `USA_LOCATIONS` had no importer anywhere, so `utils/locations/usa.ts` and its spec are deleted rather than kept. `uk.ts` is now plain `ONS_LOCATIONS` data with no `||` fallbacks, so it left `coverage.exclude`, and the `utils/bands`/`usa.ts` entries left `structure-lint`'s exemptions. `UserProfile`, `TerritoryClaim`, `NationalStatus` and `RecruiterCard` left `shared/utils/types.ts`. `useUserProfile` (recruiter pages only) is deleted.
- 3.12: `terms-and-conditions.json` and `openspec/future-proposals/add-terms-and-conditions-acceptance/` are deleted (1.5). Orphaned keys were found by diffing a usage scan against the base branch, so the ~20 orphans that predate this change were left alone. The removed keys are `account.passwordChange.*`, `login.recruiter.*`, `toast.{verify-email,national-confirmation,type}.*`, eleven `common.*` keys, `common.saved.{save,success}` and `auth.errors.wait_before_resend`. `account.email-verification.verified` lost its "claim your territories" wording, and its step 2 now names the developer dashboard's "I've verified my email" button.
- 3.14: remaining hits are generic or deliberate. They are `searchRelevance.ts` tokens, the routing redirects and their tests, the users-rules denylist and its tests (stored fields still exist), the webhook's "retired territory product" comment and test, `useUserRole`'s retired-role note, and a `stripe-setup-api-billing` test asserting that a `territories` product is ignored. These were removed along the way: `useCategories` and `shared/utils/file.ts` (recruiter-only, no callers left), `nuxt.config.ts`'s `/recruiter/**` route rules, and `useLocationEngine`'s `adzunaCategory`, renamed to `industry` as its comment had promised.
- 3.15: `resolveBrandFromHost` and its tests are deleted. The rest of `emailTemplate.ts` has no caller now either (its users were the recruiter routes). It's kept as the task says, as a generic, tested email renderer for future transactional mail.

## 4. Data access and rules

- [x] 4.1 `firestore.rules`: `territory_category_owners`, `leads` and `recruiter_contact_settings` become `allow read, write: if false`. Leave the `users` denylist as it is (stored fields still exist). Update the rules test suite for the new "Retired recruiter collections are server-only" requirement.
- [x] 4.2 Grep `server/` and `app/` for `.collection('territory_category_owners'|'leads'|'recruiter_contact_settings')`: expect zero hits.

## 5. Boundaries

- [x] 5.1 `scripts/build-uk-boundaries.ts` per design D5 (with `pnpm dlx mapshaper`). Generate `public/geo/uk-regions-2025.json` and `public/geo/uk-ctyua-2025.json` with only `{ gss, name }` properties, under 400 KB each. Note the source URLs and OGL attribution in the script header.
- [x] 5.2 Delete `public/uk-regions.json`. Grep that nothing references it.

## 6. Explorer

- [x] 6.1 `server/utils/engine/baselines.ts`: export `getRegionalOccupationPay(soc, regionGss)` (the existing cascade) and `getAllRolesByArea()`. Tests in `server/utils/engine/tests/baselines.spec.ts`.
- [x] 6.2 `server/api/explorer/regions.get.ts` per design D4: `defineCachedEventHandler`, 24h, `soc` validated (`^\d{4}$`) with an opaque 400.
  - Tests: `server/api/explorer/tests/regions.get.spec.ts`, covering with SOC, without, malformed, and NI no-data.
- [x] 6.3 `app/components/Explorer/Map.vue`: ECharts map registration per mode, GSS join, `generateColorScale` legend, estimated hatch, NI no-data styling, and `onBeforeUnmount` dispose.
- [x] 6.4 `app/components/Explorer/ApiSample.vue`: an illustrative JSON built from the endpoint data (no API call) and the "Try it live" link.
- [x] 6.5 `app/pages/explorer.vue`: role picker via `useJobAutocomplete`, `soc` in the query, title/description/canonical (`.co.uk`) through `useSeoMeta`, and no host-derived output (CODE_STANDARDS rule from `site-separation`).
- [x] 6.6 `nuxt.config.ts` route rules: `'/explorer': { swr: 86400, isr: { allowQuery: ['soc'] } }`. Verify in a `NITRO_PRESET=vercel` build that `.vercel/output` emits the ISR function with `allowQuery: ['soc']`.
- [x] 6.7 i18n `explorer.json` (en-GB and en-US), registered in both `index.ts`.
- [x] 6.8 `server/routes/sitemap.xml.ts`: add `/explorer` to the `.co.uk` sitemap only (+ test).
- [x] 6.9 e2e: `e2e/explorer.spec.ts` with a **mocked** `/api/explorer/regions`, cookie banner declined and GA/GTM blocked. Cover: select a role → URL has `soc` → map legend shows "estimated" → the "Try it live" link points to the playground.

### Section 5–6 notes (implementation)

- **5.1:** mapshaper is pinned (`mapshaper@0.7.101`). The 12 region-level areas are England's 9 regions (`Regions_December_2025_Boundaries_EN_BUC`) plus Wales, Scotland and NI from `Countries_December_2025_Boundaries_UK_BUC`. CTYUA comes from `Counties_and_Unitary_Authorities_December_2025_Boundaries_UK_BUC` (218). Sizes: 127 KB and 265 KB. `public/geo/` is in `.prettierignore` (generated output).
- **5.2:** besides `public/uk-regions.json`, the old territory map's other static files had no remaining references and were deleted too: `public/us-regions.json` and the alaska/guam/hawaii/puerto-rico/virgin-islands SVGs.
- **6.1/6.2 (D4 deviation):** no LAD roll-up and no `derived` flag. Every GB CTYUA has its own Table 7.7a row. The only areas without data are NI's 11 districts (ONS publishes no NI 7.7a rows) and the Isles of Scilly, so there was nothing to roll up. The all-roles map shows them as "No regional figure".
- **6.3:** the colour ramp is the theme's own `--primary-*` scale, not `generateColorScale`. CODE_STANDARDS §5 reserves that for colours with no predefined theme scale, and a sequential choropleth wants the brand scale. Estimated regions (basis `regional-estimated`/`regional-parent`) are hatched with an ECharts decal, plus a matching legend swatch. Boundaries are registered before any `setOption` names the map: rendering an unregistered map throws inside ECharts, which the e2e run caught.
- **6.5:** the page is ISR-cached and host-blind. It declares `definePageMeta({ country: 'uk' })`, and `app/middleware/domain-routing.global.ts` (locale) and `app/layouts/default.vue` (canonical `.co.uk`, no alternates) read it the same way they read the `/salary` country param. The middleware test covers it.
- **6.6:** the rule is `{ isr: { expiration: 86400, allowQuery: ['soc'] } }`. On Vercel, Nitro turns `swr` into the same ISR config, so a separate `swr` key would add nothing. Verified with `NITRO_PRESET=vercel pnpm build`: `functions/explorer-isr.prerender-config.json` = `{ expiration: 86400, allowQuery: ["soc", "__isr_route"] }` (the payload function matches), and `config.json` 302s US `/explorer` to `.co.uk`.
- **6.9:** the role picker queries Algolia from the browser, so the spec mocks the Algolia hosts too, and it reaches `/explorer` by client navigation so that no fetch happens during SSR.

## 7. Verification

- [ ] 7.1 Production smoke after deploy (curl): the recruiter URLs on all three hosts redirect per design D2; `.com/explorer?soc=2134` → 301 `.co.uk`; `www.benchmarkmyrole.com/api/market-data/jobs` redirects; `/api/developer/usage` is still served on benchmarkmyrole; the explorer renders.
- [ ] 7.2 Stripe: send a test-mode webhook for an API subscription event and confirm 200 and the expected `api_accounts` change.
- [ ] 7.3 Record the burn-in start date in project memory, and propose the follow-up change `recruiter-data-retirement` (export, then delete the retired collections, the recruiter users' fields and Auth accounts, and the Stripe territory products) for at least 30 days later.
- [x] 7.4 Gate: `pnpm test:verify` passes (lint incl. i18n check, typecheck, 80% per-file coverage, e2e with mocks, rules tests).

### Section 7 notes

- **7.1–7.3 are post-deploy.** The burn-in starts when this reaches production (the integration branch merging to `main`), not when this PR merges. So 7.3's date and the `recruiter-data-retirement` proposal follow the deploy, and the change is archived in a follow-up PR once 7.1–7.3 are done (AGENTS.md §3, Phase 3 step 5 exception).
- **7.1:** redirects are 302 until the host-routing burn-in flips `REDIRECT_STATUS` to 301 (D2 note), so the `.com/explorer` smoke expects 302 for now.
- **7.4:** `pnpm test:verify` exit 0 (156 unit files / 2,015 tests, ≥80% per file; 42 e2e; 30 rules). Antigravity review: run 1 [APPROVE AND MERGE] with 3 improvements and 1 nitpick, all fixed; run 2 [APPROVE AND MERGE] clean apart from 1 nitpick, fixed.
