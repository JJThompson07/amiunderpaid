# How we build a feature

Agreed 2 Jan 2027, after `cv-score-confirm` (PR #270). This is the way a whole feature (e.g. Phase 7, Phase 8) goes from an idea to merged PRs. It sits on top of the OpenSpec workflow in `AGENTS.md` §3, which still decides how each change is proposed, built, checked and archived.

## Why

The work was already logged (OpenSpec changes, specs, PRs), and it was good, but it was messy to run. Each change was planned on its own, so decisions got made halfway through building, and proposals came back with things that had to be sent back or fixed. On `cv-score-confirm` every problem found in the proposal came from checking it against the code, and the biggest one (a consent checkbox the server doesn't need) came from the prompt sent to Antigravity, not from Antigravity.

## The aim

- **Decide everything once, up front.** The whole feature is planned with Josh, with mock-ups, before the first proposal. Decisions are written down as rules, so nothing is re-decided later.
- **Then run without stopping.** Each change goes from proposal to PR without pinging Josh, unless something on the list under "When Claude pings Josh" comes up.
- **Nothing waits on Josh's laptop.** Josh often works from his phone. Everything he has to do (answer a question, approve a plan, say yes to a merge) can be done from a message or GitHub, and Claude only waits on him for the things listed under "When Claude pings Josh".
- **Leave a record of why.** The feature plan stays in the repo, so later we can see what the aim was and why each decision was made. OpenSpec keeps the record of what was built.

## The flow

```mermaid
flowchart TD
  A[Josh has an idea for a feature] --> B[Plan it together<br/>questions, mock-ups, decisions]
  B --> C[Claude checks every fact in the plan<br/>against the code]
  C --> D[Josh approves the plan]
  D --> E{Next change<br/>in the plan}
  E --> F[agy-propose sends the prompt<br/>Antigravity writes the proposal]
  F --> G[Claude checks the proposal<br/>Ready-to-build checklist]
  G -->|small error| G2[Claude fixes it] --> H
  G -->|decision missing| P[Ping Josh]
  G -->|ready| H[Claude builds it<br/>tasks.md in order]
  H --> I[pnpm test:verify<br/>Antigravity review, fixes]
  I --> J[Archive, sync specs, PR]
  J --> K[Merge<br/>see Merging]
  K --> E
  E -->|all changes merged| L[Josh tests the whole feature<br/>in the emulator]
  L --> M[Wording pass, spellcheck,<br/>switch on]
```

Who does what:

| Stage                                  | Who                                | Josh's part                                                                   |
| -------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------- |
| 1. Plan the feature                    | Josh and Claude                    | Answers questions, approves mock-ups and the plan                             |
| 2. Check the plan's facts              | Claude                             | None                                                                          |
| 3. Proposal for each change            | Antigravity, through `agy-propose` | None                                                                          |
| 4. Check the proposal                  | Claude                             | Only if a decision is missing                                                 |
| 5. Build, verify, review, archive, PR  | Claude                             | None                                                                          |
| 6. Merge                               | Claude, or Josh                    | Small and archive PRs: none. Others: says "check first" or "merge when green" |
| 7. Test the whole feature              | Josh                               | Emulator walkthrough once, at the end                                         |
| 8. Wording pass, spellcheck, switch on | Josh, with Claude                  | Wording and the go-live call                                                  |

## 1. Plan the feature

Start by offering the planning depth (a detailed plan with questions, a doc, mock-ups and prompts, or a short prompting session). For a whole feature it's the detailed plan.

The plan lives at `docs/features/<feature>/plan.md`, from `docs/workflow/feature-plan-template.md`. It holds:

- **Goal:** what it's for and who it's for, in a few lines.
- **Mock-ups:** in `docs/features/<feature>/mockups/`, one per screen and state (empty, loading, error, phone). Josh approves these. They are the contract for the UI.
- **Decisions:** every choice Josh makes, written as a rule with its reason, numbered (D1, D2, …) so prompts and proposals can point at them. A decision that depends on how an earlier change turns out is written as "decide after change N", not guessed.
- **Out of scope.**
- **Changes:** the feature broken into small PRs to `main` behind the feature's switch, in order, with what each one depends on. One line each for now.
- **Facts checked:** see stage 2.
- **Status board:** one row per change. On `main` a row reads planned or merged: each change sets its own row to merged in its PR (see Merging), and the stages in between are reported, not committed. The feature as a whole, and its mock-ups, also sit on the project board, `docs/project-manager.md`.

Questions go to Josh one at a time, in plain words: the effect on users, not the code.

## 2. Check the plan's facts

Before any prompt is written, Claude checks every fact the plan relies on against the code, the data and the server's real rules: file and component names, what an endpoint already does, what the server checks, which collection holds what. Each one goes in the plan's "Facts checked" list with where it was confirmed. A fact that turns out wrong changes the plan now, with Josh if it changes a decision.

This is the step that would have caught the `cv-score-confirm` consent box: the prompt assumed a consent rule the server doesn't have.

**Then the plan lands on `main`.** Once Josh approves the plan and every fact is checked, the plan, its mock-ups and its line on `docs/project-manager.md` go in a small `docs/<feature>-plan` PR, merged like any small PR, before change 1's proposal. Every change branch is cut from `main`, so this is how each one has the plan its prompt points to.

## 3. The proposal for each change

Claude writes each change's prompt from the plan (`docs/workflow/change-prompt-template.md`) and saves it at `docs/features/<feature>/prompts/<change>.md`. The prompt says which decisions (D1, D2, …) and mock-ups apply, and lists the checked facts it relies on. It never asks Antigravity to work something out that the plan already decided.

`agy-propose <change> <prompt file>` (in `~/.local/bin`, next to `agy-pr-review`; it works in any git repo, not only this one) then:

1. checks the working tree is clean and branches `feat/<change>` from the default branch;
2. runs Antigravity headless with the prompt and, in an OpenSpec repo like this one, the `openspec-propose` skill, writing only in `openspec/changes/<change>/`, with no commit or push;
3. fails if anything outside that folder changed, then runs `openspec validate <change> --strict` and lists what it wrote.

In a repo without OpenSpec, `--dir`, `--skill` and `--validate` say where the proposal goes and how to check it (`agy-propose --help`).

The prompt file is saved but not committed before the run: `agy-propose` lets that one file be uncommitted and carries it onto `feat/<change>`. It's committed there with the proposal, so the PR carries the prompt, the proposal, the code and the archive together, and nothing is committed to `main`.

## 4. Check the proposal: Ready to build

Claude reads the proposal against the plan and the code and ticks every item:

- [ ] Every file, component, endpoint and collection it names exists and does what it says.
- [ ] It follows every decision the plan lists for this change, and the mock-ups.
- [ ] Nothing in it contradicts a checked fact.
- [ ] Each `MODIFIED` requirement is the whole current requirement with the edits made in place (AGENTS.md, Full-Requirement MODIFIED Rule).
- [ ] `tasks.md` has a task for every rule that applies (AGENTS.md, Standards-Complete Task Rule): i18n, unit tests and coverage, e2e, error handling for external calls, UK and US.
- [ ] Nothing in it is out of the plan's scope.

Small errors (a wrong name, a missing task, a stale line) Claude fixes in the proposal and commits, saying what changed. A gap that needs a product decision is a ping.

## 5. Build, verify, review, archive, PR

As in `AGENTS.md` §3 Phases 2 to 4 and `CLAUDE.md`, unchanged: tasks in order, `pnpm test:verify`, Claude reviews its own diff first, then `agy-pr-review -p -b main`, fixes for real critical issues and improvements, archive and spec sync with the word-by-word check, verify again, push, PR. How much Josh hears while this runs depends on the run mode (below).

## Merging

Josh's rule (2 Jan 2027):

- **A small PR or an archive PR:** Claude merges it as soon as its GitHub checks are green. Small means a fix or a narrow change with few files and no new feature surface; a whole feature change isn't small.
- **Any other PR:** Claude asks Josh whether he wants to check it himself or is happy for Claude to merge once the checks are green, and does what he says. In a full efficient run he answers once, at the start, for the whole run.
- Never before the checks are green, and never with a critical issue or improvement from the review still open. Claude says when it has merged, with the PR number.

While a PR waits to be merged, Claude carries on with the next change in a **separate git worktree** (a contractor gets its own worktree), so the waiting branch and any fixes to it are never disturbed: proposal and check always, and the build too when the change doesn't depend on the waiting one. A change that does depend on it waits for the merge. Without a separate worktree, wait for the merge before branching the next. Only one worktree runs `pnpm test:verify` at a time: it needs port 3000. `agy-propose` works from a second worktree: it branches from `main` without checking it out.

**Board and plan updates never go straight onto `main`.** A change's own row in the plan's status board is set to merged in the last commit on its PR, so it lands with the change and is true once it does (the PR number is in the merge commit, so the row doesn't need it). When that change moves the whole feature along on `docs/project-manager.md` (its first change, or its last), that line goes in the same commit. Anything else (the board between features, closing a finished feature) goes in a small `docs/<topic>` PR, merged like any small PR. Two changes built side by side both set neighbouring status rows, so the second is rebased onto `main` once the first merges, and `pnpm test:verify` runs again before it merges. (`agy-propose` branches from the latest `origin/main`, so a stale local `main` doesn't matter there.)

## Two ways to run a planned feature

Josh picks one when the plan is approved, and can switch at any time by saying so.

|                                    | 🤝 Working together                                                                         | 🏃 Full efficient run                                                                                                                            |
| ---------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **What runs**                      | One change at a time                                                                        | Every change in the plan, back to back                                                                                                           |
| **After each change**              | A short report: what was built, the verify step times and counts, the review result, the PR | One line: "`<change>` merged (#PR), moving on to `<next change>`"                                                                                |
| **Merging non-small PRs**          | Claude asks each time: check it, or merge when green?                                       | Josh answers once at the start for the whole run, e.g. "merge when green" or "I'll check each"                                                   |
| **Otherwise Claude messages only** | For the reasons below                                                                       | For an error Claude can't fix, a decision that's needed, or a merge Josh said he'd check                                                         |
| **At the end**                     | The usual report                                                                            | One summary of the whole run: every change and PR, anything logged in the backlog, and what's left for Josh (the walkthrough, wording, switches) |
| **Good for**                       | A new or risky feature, or when Josh wants to follow along                                  | A feature whose plan and mock-ups are settled                                                                                                    |

In a full efficient run the verify tables and review counts still go in each PR body, where they can be looked at later; they just aren't sent as messages.

### How a full efficient run works: one contractor per change

Agreed 2 Jan 2027. In a full efficient run, Claude in the conversation is the **coordinator** and each change is done by a **contractor**: a fresh Claude sub-agent hired for that one change. This keeps every change's context clean: no long history re-read at each step and nothing summarised away partway through a feature.

```mermaid
flowchart LR
  C[Coordinator<br/>plan, board, merges] -->|brief| K1[Contractor<br/>change 1]
  K1 -->|report: PR, verify, review| C
  C -->|merged: contract closed| C
  C -->|brief| K2[Contractor<br/>change 2]
  K2 -->|report| C
```

- **The brief:** the contractor gets only what its change needs: its section of the plan (decisions, checked facts, mock-ups, what's out of scope), this workflow, the branch and base to work on, the run mode, and its own git worktree. The plan and the board are the whole handover, so they must be exact.
- **The contract:** stages 3 to 5 for that one change: write the prompt from the plan, `agy-propose`, the Ready-to-build check, build, `pnpm test:verify`, the Antigravity review and its fixes, archive and spec sync and its status board row (see Merging), the final `pnpm test:verify`, push and open the PR.
- **The report back:** the PR number, the verify step times and counts, each review run's verdict and counts with what was fixed or dropped, anything logged in the backlog, and anything that needs Josh. Short: the coordinator keeps only this.
- **While the contract is open:** if the contractor hits something on the "When Claude pings Josh" list, it stops and reports. The coordinator asks Josh and passes the answer back to the same contractor. If the PR's checks fail after it's opened, the same contractor fixes them.
- **Closing the contract:** once the PR is merged, the contract is done and that contractor is never used again. The board row went in with the change (see Merging); the coordinator says "`<change>` merged (#PR), moving on to `<next change>`", and hires a new contractor for the next change. A later fix to a merged change gets a new contractor too.
- **The coordinator** keeps the plan, the board, the merges (under Merging) and the messages to Josh. It doesn't build changes itself in this mode.

In 🤝 working together, Claude does each change itself in the conversation, so Josh can follow along and step in.

## When Claude pings Josh

Only for these. Everything else Claude does and reports at the end of the change.

- A product decision the plan doesn't cover, or a "decide after change N" that's now due.
- Anything that would go against a mock-up or a decision in the plan.
- A fact check that breaks the plan.
- Anything that touches production data, or is irreversible (`CODE_STANDARDS.md` §10).
- A billed AI run, or live Stripe.
- A review finding that would change the scope.
- A verify failure Claude can't fix, or an e2e flake the branch didn't cause (logged in `BACKLOG.md` either way).
- A PR that isn't small or an archive PR, to ask "check first, or merge when green?" (see Merging), and the end-of-feature walkthrough.

## Finishing a feature

Once every change is merged, Josh tests the whole feature in the emulator, then comes the wording pass for the `[JOSH_WORDING]` placeholders and `pnpm spellcheck`, then the switch goes on. The plan's status board is closed with the date, the plan stays in the repo as the record, and `docs/project-manager.md` moves the feature to Done.

## Files

| File                                               | What it is                                                                                                          |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `BACKLOG.md`, `docs/user-login-feature/BACKLOG.md` | The wishlist and known issues: ideas stay here (as **Idea:** entries) until they're planned, then move to the board |
| `docs/project-manager.md`                          | The project board: only work that's planned (in detail or short), in order, with links to its mock-ups              |
| `docs/workflow/README.md`                          | This process                                                                                                        |
| `docs/workflow/feature-plan-template.md`           | The template for a feature plan                                                                                     |
| `docs/workflow/change-prompt-template.md`          | The template for one change's prompt to Antigravity                                                                 |
| `docs/features/<feature>/plan.md`                  | One feature's plan, decisions and status board                                                                      |
| `docs/features/<feature>/mockups/`                 | Its approved mock-ups                                                                                               |
| `docs/features/<feature>/prompts/<change>.md`      | The prompt each change's proposal was written from                                                                  |
| `openspec/changes/<change>/`                       | Each change's proposal, then `openspec/changes/archive/` once built                                                 |
| `FEATURE_STEPS.md`                                 | Local only: steps that can only happen after a deploy                                                               |
