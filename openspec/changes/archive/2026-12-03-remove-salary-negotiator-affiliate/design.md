## Context

`shared/utils/affiliates.ts` is the single registry every affiliate surface reads:

- `getOrderedAffiliateOffers(country, verdict)` feeds the negotiation grid (`app/components/Section/Negotiation.vue`).
- `getLeadAffiliateOffer` feeds the offer toast (`app/composables/useAffiliateOfferToast.ts`).

Ordering is `leadVerdicts` first, then `priority`. Today Salary Negotiator is priority 1 and leads `underpaid`/`unknown`; PurpleCV (priority 2) leads `fair`/`overpaid`; CV-Library (priority 3) leads nothing. Salary Negotiator is the only offer with `countries` including `USA`.

## Goals / Non-Goals

**Goals:** no Salary Negotiator link, name, copy, style or colour left in the app; UK ordering per the user's choice; the US grid and toast degrade cleanly to "no partner offers".

**Non-Goals:** a US replacement or a new ordering strategy (the user's next feature); rewriting GA history.

## Decisions

### D1. CV-Library takes over `underpaid` and `unknown`

CV-Library gets `leadVerdicts: ['underpaid', 'unknown']` and `priority: 1`; PurpleCV keeps `['fair', 'overpaid']` at `priority: 2`. UK order: underpaid/unknown → CV-Library, PurpleCV; fair/overpaid → PurpleCV, CV-Library. The user chose this as a stopgap ("do cv-library for now but this will change soon with the next feature"), so no wider rework of the ranking.

CV-Library has no toast copy today (it never led), so it gains `toast.affiliate.cv-library.{underpaid,unknown}.{title,message}` and `.cta` in both locales. Only those two verdicts, mirroring PurpleCV, which has copy only for the verdicts it leads. en-US gets the same keys for locale parity (`pnpm lint:i18n`), worded for US readers, though CV-Library is UK-only.

### D2. The US has no offers, and the existing guards already handle it

- **Toast:** `useAffiliateOfferToast` schedules only when `leadOffer.value !== null` (lines 87 and 146) and `show()` returns early without a lead. Nothing to change; add a USA test that no toast is scheduled.
- **Grid:** the email script card always renders, so the US grid becomes that one card. The grid's column classes are set by country today (`USA` → `md:grid-cols-2`, else `md:grid-cols-2 lg:grid-cols-4`), sized for the old card counts: a lone US card would take half the width, and the UK's three cards would leave an empty quarter at `lg`. Derive the columns from the card count instead (1 → one column, 2 → `md:grid-cols-2`, 3 → `md:grid-cols-2 lg:grid-cols-3`, 4+ → `md:grid-cols-2 lg:grid-cols-4`). This also removes a country branch from the component (CODE_STANDARDS §7 of AGENTS.md: infer rather than hardcode).

### D3. Delete, don't hide

The slug leaves the `AffiliatePartnerSlug` union, so TypeScript flags every remaining reference (the `CARD_THEMES` and toast theme records are keyed `Record<AffiliatePartnerSlug, …>`). Remove the copy keys from both locales, and the `--color-salary-negotiator-*` scale from `main.css`. No feature flag: the programme has ended, so there is nothing to switch back to.

### D4. Tests keep their shape, with a live partner as the example

Tests that use `salary-negotiator` as their example partner (impression, toast composable, toast component, e2e) switch to `cv-library` (underpaid/unknown lead) or `purple-cv`, keeping what each asserts. `e2e/affiliate-toast.spec.ts`'s "styled `<strong>` slot" test checks `strong.text-salary-negotiator-500`; it moves to CV-Library's grid card, whose en-GB body has a `{name}` slot.

## Risks / Trade-offs

- **US users lose every partner offer.** Accepted: there is no US partner left, and a replacement is out of scope.
- **Cached pages:** `/salary/**` is ISR-cached and the grid is server-rendered, so cached HTML still holds the old grid until it's re-rendered. Vercel's ISR cache is per deployment, so the production deploy that ships this change starts from an empty cache. The PR notes a live check after the deploy.
