## ADDED Requirements

### Requirement: Deep-link to an open in-place question on `/account/score`

`/account/score` SHALL accept an optional `?question=<reasonId>` query parameter. When the latest version is scored (`answerable === true`), the skills checklist is not blocking results, and `<reasonId>` matches an open reason in `score.areas`, `/account/score` MUST expand the containing area accordion after hydration and version load, remove `inert` from that area's reason list, and scroll the matching question into view cleanly below the fixed header (`scroll-mt-24`). Unknown, already-answered, or non-answerable `?question=` values MUST be ignored safely without throwing or breaking the page.

#### Scenario: "Answer now" from the dashboard opens `/account/score` directly on the first open question

- **WHEN** a user clicks `"Answer now"` on `/account` for an open question (`completeness:education`) in a collapsed area on `/account/score`
- **THEN** `/account/score?question=completeness:education` loads, automatically expands the `completeness` area (`aria-expanded="true"`, `[inert]` count `0`), and scrolls the `completeness:education` question into the viewport

#### Scenario: Already-answered or unknown question parameter is ignored cleanly

- **WHEN** a user opens `/account/score?question=unknown:id` or reloads after answering the question
- **THEN** `/account/score` renders normally with all areas collapsed by default and no error
