# living-costs-context Specification

## Purpose

The Living costs section on UK location result pages, which sets a role's pay against local rent, house prices and inflation. Cached pages carry only role-level figures, the visitor's own figures render after hydration, and estimated inputs are labelled as estimates.

## Requirements

### Requirement: Living costs section on UK location result pages

UK salary result pages with a location (`/salary/[title]/uk/[location]`) and US state salary result pages (`/salary/[title]/usa/[state]`, not gated behind consumer account switches) SHALL show a Living costs section with take-home pay, rent burden, house-price / home-value-to-earnings, and inflation-versus-pay-growth cards, each citing its dataset and period, alongside the explicit best-estimate line (`"These are best estimates worked out from these sources' statistics. Your own results may differ."`) beside the sources line on **both UK and US** pages. For US state pages, take-home at typical role pay MUST use `calculateUsTakeHome` (`single`, `0%` 401(k), state income tax + state payroll taxes, noting that signed-out figures assume single with no 401(k) and noting excluded local taxes when applicable), home value MUST include the owner-estimated note with **no lender multiple**, and prices MUST show the state's Census division 12-month CPI-U change alongside the role's BLS year-over-year pay change. The section MUST NOT render on pages without a recognised location (`country === 'USA'` with no state or unrecognised area, or `country === 'UK'` without a location). On a US state page the section MUST NOT render while no US figures are stored for that state (no rent, no home value and no division CPI, as before the first US sync runs): `computeUsEconomics` returns `null` then, so cached pages never hold a section of empty cards.

#### Scenario: UK page with location

- **WHEN** a visitor opens `/salary/software-engineer/uk/manchester`
- **THEN** the Living costs section shows all four cards with figures for Manchester (or its nearest area with data), a source line on each, and the best-estimate notice beside the sources line

#### Scenario: US state page renders Living costs section

- **WHEN** a visitor opens `/salary/software-developer/usa/california` (even signed out or with account switches off)
- **THEN** the Living costs section renders Take-home (`single`, `0%` 401(k) at California typical pay), Rent share (Census Bureau ACS), Home value vs pay (Census Bureau ACS, with no lender line), and Prices (Pacific division BLS CPI-U + BLS pay change), each linked to `/data-sources#<anchor>`, plus the best-estimate notice

#### Scenario: US state page before any US figures are stored

- **WHEN** a visitor opens `/salary/software-developer/usa/california` and `us_state_housing` and `us_cpi_divisions` hold nothing for California (the first US sync hasn't run)
- **THEN** the engine returns `economics: null` and no Living costs section is rendered, while the rest of the page renders as before

#### Scenario: USA page

- **WHEN** a visitor opens `/salary/software-engineer/usa` without a state
- **THEN** no Living costs section is rendered

### Requirement: Cached pages never contain visitor-specific figures

Living-costs figures in server-rendered HTML MUST depend only on the page path (role and location/state), computed at the role's typical pay for the area. Figures that depend on the visitor's own salary, student loan plan, pension choices, US filing status / 401(k) %, or saved home region/state MUST be computed and rendered only after hydration inside `<ClientOnly>`, and a signed-in user's saved salary MUST NEVER be written into the URL query string (`?compare`).

#### Scenario: Two visitors with different salaries

- **WHEN** the cached HTML for `/salary/actuary/uk/leeds` or `/salary/software-developer/usa/california` is fetched with `?compare=41000` and with `?compare=99000`
- **THEN** both responses contain identical Living costs figures and neither contains the visitor's salary

#### Scenario: Visitor's own take-home

- **WHEN** a visitor's page hydrates with `compare=52000` for an Edinburgh location
- **THEN** the take-home card shows their take-home at £52,000 using Scottish income tax bands
- **AND WHEN** a visitor's page hydrates with `compare=142000` for California
- **THEN** the take-home card shows their take-home at `$142,000` in `$` (`single`, `0%` 401(k))

#### Scenario: Signed-in UK user hydrates from saved salary and home region without changing the URL

- **WHEN** `consumerAccountsEnabled` is `true` and a signed-in UK consumer with saved salary `£58,000`, `studentLoan: 'plan2'`, `pensionPct: 5`, and `homeLocation: 'South East'` opens `/salary/software-engineer/uk/london` without `?compare`
- **THEN** after client hydration, Living costs automatically computes take-home using `£58,000`, `Plan 2`, and `5%`, compares South East rent/house prices alongside London, and leaves `window.location.search` free of `?compare`.

#### Scenario: Signed-in US resident hydrates US state salary page without changing the URL

- **WHEN** `consumerAccountsEnabled` and `usAccountsEnabled` are `true` and Maya (California, `$142,000`, `single`, `5%` 401(k)) opens `/salary/software-developer/usa/new-york` without `?compare`
- **THEN** after client hydration, Living costs computes Maya's New York take-home (`$142,000`, `single`, `5%` 401(k)), New York rent share & home-value ratio, and compares California rent/home-value alongside New York without writing `?compare` to the URL

### Requirement: Estimated inputs are disclosed

When the role's pay figure used by a living-costs ratio has a regional `basis` other than `regional`, the affected cards MUST show the same "estimated" note used on the pay card.

#### Scenario: Estimated regional pay

- **WHEN** the role's regional pay basis is `regional-parent`
- **THEN** the rent burden and house-price cards show the estimated note

### Requirement: Pension on the visitor's take-home

On UK pages, the take-home card SHALL let a visitor enter an employee pension percentage (0–100, decimals allowed) and choose a method (salary sacrifice, net pay or relief at source, salary sacrifice by default). The visitor's own take-home, and the rent share worked out from it, MUST use the choices. When a signed-in UK visitor has saved account take-home settings (`studentLoan`, `pensionPct`, `pensionMethod`) and opens a `/salary/.../uk/...` page with `consumerAccountsEnabled` enabled, those saved account settings MUST initialise the visitor's breakdown instead of overwriting guest browser `localStorage`; for signed-out or unsaved sessions, the browser MUST remember both choices the way it remembers the student loan plan, and the card MUST still work when storage is unavailable. With relief at source and a relief claimable above zero, the card MUST say how much a year the visitor can claim back. On US pages, signed-out take-home MUST default to `single` and `0%` 401(k) without reading or writing UK `localStorage` keys; when a signed-in US resident opens a `/salary/.../usa/...` page with `usAccountsEnabled` enabled, their saved `filingStatus` and `retirement401kPct` MUST drive their `"Yours"` take-home and rent-share figures inside `<ClientOnly>`. The role-median take-home on both UK and US pages MUST stay fixed to path defaults and MUST NOT depend on visitor choices.

#### Scenario: Visitor adds a salary-sacrifice pension

- **WHEN** a visitor's UK page hydrates with `compare=65000`, the student loan set to Plan 1, and 5% entered
- **THEN** the card shows their take-home as £3,603 a month, and the role-median figure is unchanged

#### Scenario: Choice is remembered

- **WHEN** a signed-out visitor enters 5% and chooses net pay, then opens another UK result page
- **THEN** the card starts at 5% with net pay selected

#### Scenario: Relief-at-source note

- **WHEN** the visitor chooses relief at source at £65,000 with 5%
- **THEN** the card says they can claim about £650 a year back

#### Scenario: Invalid stored value

- **WHEN** the stored percentage is not a number between 0 and 100, or the stored method is unknown
- **THEN** the card starts at 0% and salary sacrifice

#### Scenario: Signed-in saved take-home settings take precedence without mutating guest localStorage

- **WHEN** a signed-in UK user has saved `studentLoan: 'plan4'` and `pensionPct: 6` on their account while browser `localStorage` is empty or holds another guest value
- **THEN** the take-home card uses `'plan4'` and `6%` after hydration without writing the user's saved settings into guest `localStorage`.
