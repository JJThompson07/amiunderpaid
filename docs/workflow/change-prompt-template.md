Plan an OpenSpec change named `<change-name>` in the amiunderpaid repo, for the feature planned in `docs/features/<feature>/plan.md` (change <N> of <total>). Follow AGENTS.md Phase 1 and its Proposal Quality Bar: read `openspec/specs/` first, verify every file, function and collection you name, give the whole text of any MODIFIED requirement, and make tasks.md standards-complete (i18n, unit tests, coverage, e2e, UK and US).

## What this change does

<Two to five lines, from the plan's Changes table.>

## Decisions that apply (from the plan; don't re-decide them)

- **D<n>.** <The rule, copied from the plan.>

## Mock-ups

- `docs/features/<feature>/mockups/<file>`: <what it shows>. Build to it; a deliberate difference goes in design.md under Risks / Trade-offs with the reason.

## Facts already checked (rely on these)

- <Fact> (`<file:line>`).

## Not in this change

- <What later changes do, so this one doesn't reach into them.>

## Constraints

- Reuse, don't duplicate: generalise existing code rather than copying it.
- No AI and no live endpoints in e2e; everything is mocked.
- All new user-facing text in `i18n/locales/en-GB` and `en-US`, marked `[JOSH_WORDING: …]`.
- One focused PR to `main`, behind <the feature switch>.

Write proposal.md, design.md, specs/**/spec.md and tasks.md under `openspec/changes/<change-name>/` only. Don't commit, push or change any other file: Claude checks the proposal before it's committed.
