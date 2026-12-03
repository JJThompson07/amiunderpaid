## Why

The Salary Negotiator has ended its affiliate programme (user, 2026-12-03). Its link no longer earns anything, and it is our lead offer for every underpaid and unknown verdict in the UK and our only offer in the US, so it has to come out of the registry, the negotiation grid, the offer toast and the copy.

## What Changes

- Remove `salary-negotiator` from the affiliate registry (`shared/utils/affiliates.ts`): its partner entry, slug type and offer config.
- **UK ordering:** CV-Library leads for `underpaid` and `unknown` verdicts, then PurpleCV; PurpleCV keeps the lead for `fair` and `overpaid`, then CV-Library. This is a stopgap: the user expects the next feature to change it.
- **US:** no partner offers remain (PurpleCV and CV-Library are UK-only). The negotiation grid shows only the negotiation email card, and no offer toast is scheduled.
- New toast copy for CV-Library as lead offer (`underpaid`, `unknown`, and its button), in en-GB and en-US; the en-US copy exists for locale parity, since CV-Library is never offered to US users.
- Remove the Salary Negotiator copy (grid card and toast) from both locales, its card and toast styles in `app/components/Section/Negotiation.vue` and `app/components/Toast/AffiliateOffer.vue`, and its `--color-salary-negotiator-*` scale in `app/assets/css/main.css`.
- Update the unit and e2e tests that use it as their example partner.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `affiliate-offers`: "Data-driven Affiliate Offer Ordering by Verdict and Country" (new UK order, no US offers) and "Comprehensive Verdict-Specific Toast Messaging" (Salary Negotiator copy replaced by CV-Library's).
- `analytics-tracking`: "Centralized Partner Slugs and Verdict Derivation" (the slug list loses `salary-negotiator`).

## Scope

The affiliate registry, the negotiation grid, the offer toast, their copy, styles and tests.

## Non-goals

- A replacement partner for the US, or a new lead offer strategy (the user's next feature).
- Analytics history: GA events already recorded with `partner: 'salary-negotiator'` stay as they are.
- The negotiation email card, which isn't an affiliate.

## Impact

- Code: `shared/utils/affiliates.ts`, `app/components/Section/Negotiation.vue`, `app/components/Toast/AffiliateOffer.vue`, `app/assets/css/main.css`, `i18n/locales/{en-GB,en-US}/{sections,toast}.json`.
- Tests: `shared/utils/tests/affiliates.spec.ts`, `app/composables/tests/useAffiliateOfferToast.spec.ts`, `app/composables/tests/useAffiliateImpression.spec.ts`, `app/components/Toast/tests/AffiliateOffer.spec.ts`, `e2e/affiliate-toast.spec.ts`.
- No data, API or dependency changes.
