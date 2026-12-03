## 1. Pre-flight

- [ ] 1.1 Re-run `grep -rni "negotiator" app shared server i18n e2e scripts tests public nuxt.config.ts` (excluding the `.emulator-seed` job titles, which are real "Negotiator" job titles) and confirm the reference list matches the proposal's Impact section; add any file it surfaces to these tasks

## 2. Registry

- [ ] 2.1 `shared/utils/affiliates.ts`: remove `salary-negotiator` from `AffiliatePartnerSlug`, `AFFILIATE_PARTNERS` and `AFFILIATE_OFFERS`; give CV-Library `leadVerdicts: ['underpaid', 'unknown']`, `priority: 1`, and PurpleCV `priority: 2` (design D1)
- [ ] 2.2 `shared/utils/tests/affiliates.spec.ts`: UK underpaid/unknown → `['cv-library', 'purple-cv']`; UK fair/overpaid → `['purple-cv', 'cv-library']`; every USA verdict → `[]`; `getLeadAffiliateOffer('USA', …)` → `null`; registry order and URL tests without Salary Negotiator

## 3. Copy (i18n, CODE_STANDARDS §6)

- [ ] 3.1 Remove `sections.negotiation.salary-negotiator` and `toast.affiliate.salary-negotiator` from `i18n/locales/en-GB` and `en-US`
- [ ] 3.2 Add `toast.affiliate.cv-library.{underpaid,unknown}.{title,message}` and `toast.affiliate.cv-library.cta` to en-GB and en-US (en-US worded for US readers, for locale parity)
- [ ] 3.3 `pnpm lint:i18n` passes

## 4. Components and styles

- [ ] 4.1 `app/components/Section/Negotiation.vue`: remove the `salary-negotiator` entry from `CARD_THEMES`; derive the grid columns from the card count instead of the country (design D2)
- [ ] 4.2 `app/components/Toast/AffiliateOffer.vue`: remove the `salary-negotiator` theme
- [ ] 4.3 `app/assets/css/main.css`: remove the `--color-salary-negotiator-*` scale

## 5. Tests

- [ ] 5.1 `app/composables/tests/useAffiliateOfferToast.spec.ts`: switch the example partner to CV-Library (underpaid lead); add a USA test that no toast is scheduled or shown
- [ ] 5.2 `app/composables/tests/useAffiliateImpression.spec.ts`: switch the example partner
- [ ] 5.3 `app/components/Toast/tests/AffiliateOffer.spec.ts`: theme test over `purple-cv` and `cv-library`
- [ ] 5.4 `e2e/affiliate-toast.spec.ts`: grid-impression test uses `cv-library:negotiation-grid`; the `<strong>` slot test checks CV-Library's name; add a US results test that the grid holds only the email card and no toast appears (mocked endpoints, Decline on the cookie banner, GA routes aborted, CODE_STANDARDS §10)
- [ ] 5.5 Re-run the task 1.1 grep: no Salary Negotiator reference left outside `openspec/` history

## 6. Verify

- [ ] 6.1 `pnpm test:verify` passes
- [ ] 6.2 Check the UK (underpaid and fair) and US results pages in the local app: grid order, column layout, toast partner

After the production deploy, a live UK and US `/salary/...` page should show no Salary Negotiator card. This is a smoke check noted in the PR, not a rollout task, so the change archives in its own PR.
