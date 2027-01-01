<!-- cspell:ignore testid testids -->

## MODIFIED Requirements

### Requirement: `/account/living` page layout, inline editing, and follow-on links

`/account/living` (`middleware: ['consumer-enabled', 'consumer']`, `AccountPageShell`) MUST render in the account's single style (no Bold/Light switch) with static `noindex, nofollow` metadata (never embedding salary, region/state, or take-home in `document.title` or analytics events): breadcrumbs (`Account › Your money › Living costs` via `AccountPageShell`), heading `"How far your pay goes"`, places/salary subtitle (formatted in home currency) with `"Change"` (`/account/settings#profile`), summary banner, a 2×2 grid (`min-[900px]:grid-cols-2`, stacking on `< 900px` with `min-w-0` grid items) of cards (`Take-home` with inline `"Edit"` for UK student loan & pension or US filing status & 401(k) `%`, `Rent where you live` with `30% guide` bar, `House prices where you live` [UK with `4.5×` guide] or `Home values where you live` [US with owner-estimated note and no lender line], and `Your pay vs prices` naming the Census division and its states for US users), the bottom follow-on card containing `"Jobs for you"` (for UK workers, and for US workers when `usAccountsEnabled` is `true`, linking to `/jobs/<slug>/<country>/<work-place-slug>`) and `"Where your job goes furthest"` linking to `/account/regions`, and the sources footer alongside the explicit best-estimate line (`"These are best estimates worked out from these sources' statistics. Your own results may differ."`) on **both UK and US** pages.

#### Scenario: Inline take-home edit updates figures immediately on `/account/living`

- **WHEN** a signed-in UK consumer clicks `"Edit"` on the Take-home card on `/account/living`, selects `Plan 2`, `5%`, `Salary sacrifice`, and saves
- **THEN** `PATCH /api/account` persists the settings and `/account/living` refreshes Take-home, Rent share, and the summary line without touching `localStorage`

#### Scenario: `/account/living` links to "Jobs for you" and "Where your job goes furthest"

- **WHEN** a UK consumer with `jobTitle: 'Senior Platform Engineer'`, `matchedRole: 'Programmers and software development professionals'`, and `location: 'East of England'` opens `/account/living`
- **THEN** `/account/living` renders `"Jobs for you"` linking to `/jobs/senior-platform-engineer/uk/east-of-england`
- **AND** renders `"Where your job goes furthest"` linking to `/account/regions`

#### Scenario: `/account/living` still links to "Where your job goes furthest" when no job title is set

- **WHEN** a UK consumer with `salary: 58000`, `location: 'London'`, `jobTitle: null`, and `matchedRole: null` opens `/account/living`
- **THEN** `/account/living` omits `"Jobs for you"` and still renders `"Where your job goes furthest"` linking to `/account/regions`

#### Scenario: US resident sees California cards, division states, inline 401(k) edit, and best-estimate line

- **WHEN** Maya (California, `$142,000`, `single`, `5%` 401(k), `Software developer`) opens `/account/living` with `usAccountsEnabled: true`
- **THEN** `/account/living` displays `$7,731` monthly take-home, `28%` rent share (`$2,150` Census Bureau), `5.6×` home value (`$790,000` with owner-reported note and no lender line), Pacific division CPI naming California, Oregon, Washington, Alaska, Hawaii, inline edit for filing status & 401(k), renders `"Jobs for you"` linking to `/jobs/software-developer/usa/california`, links `"Where your job goes furthest"` to `/account/regions`, and shows the best-estimate line beside the sources footer

#### Scenario: UK /account/living also displays the best-estimate line beside its sources

- **WHEN** a signed-in UK consumer opens `/account/living`
- **THEN** `/account/living` displays `"These are best estimates worked out from these sources' statistics. Your own results may differ."` beside the sources footer
