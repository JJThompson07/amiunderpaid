<!-- cspell:ignore mockups testid testids unscored amiunderpaid -->

# Proposal

## Why

Phase 9a (`money-and-place`) builds the foundation of Phase 9 ("Your money and place") ahead of Phases 6–8, per the **Phase 9 decisions (Josh, 24 Dec 2026)** in `docs/user-login-feature/user-login-feature.md`:

- Currently, consumer profiles store a town or postcode-derived district (`location` / `locationGss`), have no separate place for living costs ("Where you live"), and keep no saved student loan or pension settings (`useLivingCosts.ts` holds them in browser `localStorage` only).
- Signed-in UK consumers see how their pay compares with their job ("Your pay"), but not what that pay leaves after tax, student loan, pension, and rent where they live, how local house prices compare with their salary, or whether their last pay rise beat inflation (CPIH).
- Turning "where you work" into one of the 12 UK regions and nations before Phases 6–8 build on location establishes clean, regional geography across the consumer account, while reusing the official ONS/Land Registry/GOV.UK data already in Firestore and `shared/utils/takeHomePay.ts`.

## What Changes

- **Two places, both UK regions (`shared/utils/gbRegions.ts`, `shared/utils/consumerAccount.ts`, `server/utils/consumer/account.ts`, `app/components/Account/ProfileForm.vue`):**
  - Replace town/postcode selection with **"Where you work"** (used for the pay check, stored in `location` / `locationGss`) and an optional **"Where you live"** (used for living costs, stored in `homeLocation` / `homeLocationGss`) plus **"I live where I work"** (`liveWhereYouWork: boolean`), both picked from the 12 UK regions and nations (`UK_REGIONS`).
  - With no home region (or with `"I live where I work"` ticked), living costs use the work region and say so explicitly.
  - Existing accounts with a saved town (`Reading`, `Warwick`, postcode-derived districts, Northern Ireland towns) resolve automatically to their UK region on read (`toProfile`) and persist as region on next save, so the pay check returns the exact same figures with zero production migration script needed (`consumer_accounts` currently has `0` documents in production).
  - Add `regionGss` and `regionName` to `EngineEconomics` (`server/utils/engine/economics.ts`, path-only for ISR safety) so `"Now what?"` (`AccountNowWhatCta.vue`) pre-fills `"Where you work"` with the search's UK region.
- **Saved take-home settings (`shared/utils/consumerAccount.ts`, `server/utils/consumer/account.ts`, `app/pages/account/settings.vue`, `app/pages/account/living.vue`):**
  - Add optional `studentLoan` (`'plan1' | 'plan2' | 'plan4' | 'plan5' | 'postgraduate' | null`), `pensionPct` (`0`–`100` or `null`), and `pensionMethod` (`'salary_sacrifice' | 'net_pay' | 'relief_at_source' | null`) to `consumer_accounts/{uid}` and `PATCH /api/account`.
  - Add a **"Take-home pay"** card (`#take-home`) in `/account/settings` and an inline **"Edit"** form on the new page (`/account/living`). Left empty, take-home assumes no student loan and no pension and says so.
  - In 9a, saved take-home settings apply to the new dashboard card and `/account/living` only (separate from `useLivingCosts.ts` browser storage; 9b brings them to job adverts and `/salary/**`).
- **Full CPIH series retention (`server/utils/economicsSync.ts`) & previous salary recording (`shared/utils/salaryHistory.ts`, `server/api/account/salary-history/index.post.ts`):**
  - Remove the `CPIH_SERIES_MONTHS = 25` slice in `syncCpih()` so `uk_economic_indicators/cpih.series` keeps the full ONS L522 series back to 1988 (~467 months, ~15 KB in one Firestore doc, zero extra HTTP calls or cron time), allowing Pay vs prices to compare older salary history entries.
  - Support `{ action: 'previous', salary, month }` (`source: 'previous'`) on `POST /api/account/salary-history` so users with only one salary in `Your progress → History` can add their previous salary directly from the `"Your pay vs prices"` card without altering their current `consumer_accounts/{uid}.salary`.
- **New server calculation & endpoint (`shared/utils/moneyAndPlace.ts`, `server/utils/consumer/moneyAndPlace.ts`, `server/api/account/money-and-place.get.ts`):**
  - Pure `shared/utils/moneyAndPlace.ts` module computing take-home (using `calculateTakeHome` with Scottish tax bands when the effective living region is Scotland), rent share + left after rent, house price vs pay + 4.5× lender guide, Pay vs prices (compound real rise over CPIH + salary in previous-period money), typical-pay comparisons, and a deterministic rule-based summary line (no overall score or label).
  - Authenticated, per-IP rate-limited, switch-gated `GET /api/account/money-and-place` endpoint (`includeLive: false`, zero Reed data, `Cache-Control: private, no-store`).
- **Dashboard card & new account page (`app/components/Account/Dashboard/MoneyCard.vue`, `app/pages/account/index.vue`, `app/pages/account/living.vue`):**
  - Add **"How far your pay goes"** on `/account` immediately after `"Your pay"`, showing the card subtitle, summary line, four figures with yardsticks (`Take-home`, `Rent share`, `House price vs pay`, `Pay vs prices`), and all four card states (`both places set`, `"I live where I work"`, `no place yet`, `no salary yet`), plus loading and isolated `503`/retry.
  - Add **`/account/living`** (`country: 'uk'`, `middleware: ['consumer-enabled', 'consumer']`, `AccountPageShell`) showing the full four-card breakdown against typical pay and yardsticks, inline take-home editing, inline previous-salary entry when `< 2` entries exist, and sources footer — in the account's one style (no Bold / Light toggle) and without 9b/9c links (`"Jobs for you"`, `"Where your job goes furthest"`).
- **Privacy policy (`app/pages/privacy-policy.vue`, `i18n/locales/*/privacy-policy.json`):**
  - Disclose the work region, optional home region (`"I live where I work"`), optional student loan and pension settings, and previous salary entries, noting permanent deletion with the account (`[JOSH_WORDING: ...]`).

## Capabilities

### New Capabilities

- `money-and-place`: Server-computed money-and-place figures (`GET /api/account/money-and-place`), pure calculations and rule-based summary line (`shared/utils/moneyAndPlace.ts`), Scottish tax-region rule, `/account/living` page with inline take-home and previous-salary editing, and UK-only `consumerAccountsEnabled` gating.

### Modified Capabilities

- `consumer-profile`: Replace town/postcode selection with the 12 UK regions (`location`/`locationGss`), add optional home region (`homeLocation`/`homeLocationGss`), `liveWhereYouWork`, and take-home settings (`studentLoan`, `pensionPct`, `pensionMethod`) on `consumer_accounts/{uid}` and `/account/settings`, with on-read + save normalisation of legacy towns.
- `dashboard`: Add the `"How far your pay goes"` card after `"Your pay"` on `/account` (all 4 states + loading/error/retry) and gate `/account/living` and `GET /api/account/money-and-place` behind `consumerAccountsEnabled`.
- `dashboard-history`: Support `action: 'previous'` (`source: 'previous'`) on `POST /api/account/salary-history` so users with one salary entry can add an earlier salary for Pay vs prices and the Salary chart.
- `uk-geo-economics`: Retain the full ONS L522 CPIH monthly series (back to 1988) in `uk_economic_indicators/cpih` and expose `regionGss` / `regionName` on `EngineEconomics`.
- `privacy-disclosures`: Disclose the home region, `"I live where I work"`, student loan, pension settings, and previous salary entries under Section 7 (`consumerAccountsEnabled`-gated, `[JOSH_WORDING: ...]`).

## Impact

- **New runtime dependencies:** None.
- **Branch & PR delivery:** One PR on `feat/money-and-place` (cut from `docs/9-decisions`, shipping its four Phase 9 doc commits) into `main`, UK-only (`country: 'uk'`), gated behind `consumerAccountsEnabled`.
- **Production data & cron:** Zero production data writes in this PR. `syncCpih()` stores the full L522 series on the next scheduled 20th cron run (or manual `/api/admin/sync-economics` trigger) with zero extra requests or cron time.
- **Pre-flight verified state:** Production Firestore currently has `0` `consumer_accounts` docs, and all `12` UK regions have both `uk_rents` (`2026-11` for GB, `2026-09` for NI) and `uk_house_prices` (`2026-10` for all 12).
- **Existing tests updated for intentional town-to-region & dashboard changes:** `server/utils/consumer/tests/account.spec.ts`, `server/api/account/tests/account.spec.ts`, `shared/utils/tests/consumerAccount.spec.ts`, `server/utils/tests/economicsSync.spec.ts`, `app/composables/tests/useConsumerAccount.spec.ts`, `e2e/consumer-profile.spec.ts`, `e2e/dashboard.spec.ts`, `e2e/support/consumerCv.ts` (plus new unit tests, i18n keys, and `e2e/money-and-place.spec.ts`).
