<!-- cspell:ignore mockups testid testids amiunderpaid -->

## REMOVED Requirements

### Requirement: `/account/living` page layout, inline editing, and 9a scope exclusions

**Reason**: Phase 9c (`regions-ranking`) completes Phase 9 by adding `"Where your job goes furthest"` (`/account/regions`) to `/account/living`, superseding the 9a/9b exclusion of Phase 9c links.
**Migration**: Replaced by `` `/account/living` page layout, inline editing, and follow-on links ``.

## ADDED Requirements

### Requirement: `/account/living` page layout, inline editing, and follow-on links

`/account/living` (`country: 'uk'`, `middleware: ['consumer-enabled', 'consumer']`, `AccountPageShell`) MUST render in the account's single style (no Bold/Light switch) with static `noindex, nofollow` metadata (never embedding salary, region, or take-home in `document.title` or analytics events): back link to `/account`, heading `"How far your pay goes"`, places/salary subtitle with `"Change"` (`/account/settings#profile`), summary banner, a 2×2 grid (`min-[900px]:grid-cols-2`, stacking on `< 900px` with `min-w-0` grid items) of cards (`Take-home` with inline `"Edit"` for student loan and pension, `Rent where you live` with `30% guide` bar, `House prices where you live` with `4.5×` guide, and `Your pay vs prices`), the bottom follow-on card containing `"Jobs for you"` linking to `/jobs/<slug of saved job title or matched role>/uk/<work region slug>` (when a job title or matched role is available, supporting all 12 UK regions including `east-of-england`) and `"Where your job goes furthest"` linking to `/account/regions`, and sources footer.

#### Scenario: Inline take-home edit updates figures immediately on `/account/living`

- **WHEN** a signed-in consumer clicks `"Edit"` on the Take-home card on `/account/living`, selects `Plan 2`, `5%`, `Salary sacrifice`, and saves
- **THEN** `PATCH /api/account` persists the settings and `/account/living` refreshes Take-home, Rent share, and the summary line without touching `localStorage`

#### Scenario: `/account/living` links to "Jobs for you" and "Where your job goes furthest"

- **WHEN** a consumer with `jobTitle: 'Senior Platform Engineer'`, `matchedRole: 'Programmers and software development professionals'`, and `location: 'East of England'` opens `/account/living`
- **THEN** `/account/living` renders `"Jobs for you"` linking to `/jobs/senior-platform-engineer/uk/east-of-england`
- **AND** renders `"Where your job goes furthest"` linking to `/account/regions`

#### Scenario: `/account/living` still links to "Where your job goes furthest" when no job title is set

- **WHEN** a consumer with `salary: 58000`, `location: 'London'`, `jobTitle: null`, and `matchedRole: null` opens `/account/living`
- **THEN** `/account/living` omits `"Jobs for you"` and still renders `"Where your job goes furthest"` linking to `/account/regions`
