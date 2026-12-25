<!-- cspell:ignore mockups testid testids amiunderpaid -->

## MODIFIED Requirements

### Requirement: `/account/living` page layout, inline editing, and 9a scope exclusions

`/account/living` (`country: 'uk'`, `middleware: ['consumer-enabled', 'consumer']`, `AccountPageShell`) MUST render in the account's single style (no Bold/Light switch) with static `noindex, nofollow` metadata (never embedding salary, region, or take-home in `document.title` or analytics events): back link to `/account`, heading `"How far your pay goes"`, places/salary subtitle with `"Change"` (`/account/settings#profile`), summary banner, a 2×2 grid (`min-[900px]:grid-cols-2`, stacking on `< 900px` with `min-w-0` grid items) of cards (`Take-home` with inline `"Edit"` for student loan and pension, `Rent where you live` with `30% guide` bar, `House prices where you live` with `4.5×` guide, and `Your pay vs prices`), the `"Jobs for you"` action link to `/jobs/<slug of saved job title or matched role>/uk/<work region slug>` inside the bottom follow-on card (supporting all 12 UK regions including `east-of-england`), and sources footer. `/account/living` MUST NOT render Phase 9c links (`"Where your job goes furthest"`).

#### Scenario: Inline take-home edit updates figures immediately on `/account/living`

- **WHEN** a signed-in consumer clicks `"Edit"` on the Take-home card on `/account/living`, selects `Plan 2`, `5%`, `Salary sacrifice`, and saves
- **THEN** `PATCH /api/account` persists the settings and `/account/living` refreshes Take-home, Rent share, and the summary line without touching `localStorage`

#### Scenario: `/account/living` links to "Jobs for you" without 9c links

- **WHEN** a consumer with `jobTitle: 'Senior Platform Engineer'`, `matchedRole: 'Programmers and software development professionals'`, and `location: 'East of England'` opens `/account/living`
- **THEN** `/account/living` renders `"Jobs for you"` linking to `/jobs/senior-platform-engineer/uk/east-of-england`
- **AND** renders no `"Where your job goes furthest"` link.
