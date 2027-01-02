@AGENTS.md
@CODE_STANDARDS.md

## Claude Code: Implementation, Validation & Archival

Your primary lane in this repo's two-agent workflow (AGENTS.md §1) is Phases 2–4 of the OpenSpec workflow (AGENTS.md §3): **Implement**, **Validate**, **Archive**. Antigravity's primary lane is Phase 1 (Plan) — by the time a change reaches you, `openspec/changes/<name>/` should already hold a considered `proposal.md`, `specs/**/spec.md`, `design.md`, and `tasks.md`. Read them fully before touching code, then execute `tasks.md` sequentially using the `openspec-apply-change` skill, checking off each task only after its local verification passes.

You can cross into Phase 1 and scaffold a proposal yourself when explicitly asked (`openspec-propose` skill) — it's not off-limits, just not your default. The reverse also holds: if Antigravity has implemented something, you can still be asked to validate or archive it.

### Keep CODE_STANDARDS.md honest

CODE_STANDARDS.md (imported above) is the bar every line of code you write is held to — read it before writing code, not after. It is not assumed complete. When implementation work surfaces a real convention CODE_STANDARDS.md doesn't cover — a security rule, a testing pattern, an architectural boundary you had to infer from context instead of finding written down — propose an addition to CODE_STANDARDS.md in the same change, and say so explicitly rather than silently expanding scope. Don't invent standards preemptively; propose additions only for gaps you actually hit while implementing.

`openspec/config.yaml` carries its own maintainer note requiring its `context:` block to mirror AGENTS.md and CODE_STANDARDS.md. If a standards addition changes a fact restated there, update `config.yaml` in the same change.

### Working conventions

- Whole features: follow `docs/workflow/README.md`. Plan with Josh first and check every fact in the plan against the code before writing any prompt; write each change's prompt from the plan (`docs/workflow/change-prompt-template.md`) and run it with `agy-propose <change> <prompt>`; check the proposal with the Ready-to-build checklist before building. Ping Josh only for the reasons listed there. Run in the mode Josh chose for the feature (working together: the regular update after each change; or a full efficient run: one line per merged change, otherwise messages only for an unfixable error, a needed decision or a merge he said he'd check, and one summary at the end). In a full efficient run, each change is done by a fresh sub-agent (a contractor) briefed with only its section of the plan; once its PR is merged, that contractor is closed and never reused, and a new one takes the next change. Josh asked for this (2 Jan 2027), so spawning these sub-agents is allowed.
- Keep `docs/project-manager.md` (the project board) up to date: move a feature along as its changes merge, and add each new mock-up's link there when Josh approves it. Only planned work goes on it; an idea stays in the backlog as an **Idea:** entry until it's planned.
- Merging: merge a small PR or an archive PR yourself once its GitHub checks are green. For any other PR, ask Josh whether he wants to check it or is happy for you to merge once the checks are green (in a full efficient run, follow the choice he made for the whole run). Never merge before the checks are green or with a review critical issue or improvement open.

- OpenSpec phase transitions: use the `openspec-apply-change`, `openspec-archive-change`, and `openspec-sync-specs` skills rather than hand-rolling file moves — they keep `tasks.md` checkboxes, spec syncing, and archive naming consistent.
- Commits: gitmoji-first (AGENTS.md §4), always a new commit, never `--amend`, unless explicitly asked otherwise.
- Antigravity review (AGENTS.md §3 Phase 3, step 3) mechanics: `command -v agy-pr-review` first (missing → stop and tell the user). Run `agy-pr-review -p -b <base> > <scratchpad>/agy-review.log 2>&1` in the background, where `<base>` is the PR's target branch (confirm with `agy-pr-review --dry-run -p -b <base>` that the 🎯 Target line names the right base), because it takes several minutes, and wait for the completion notification instead of polling. After a fix, capture the real exit code, not a pipe's: `pnpm test:verify > <scratchpad>/verify.log 2>&1; echo "verify-exit=$?" >> <scratchpad>/verify.log`. Keep a per-run tally (critical/improvement/nitpick, fixed vs dropped-with-reason) as you go: the PR body's Verification section needs it.
- Verification before anything irreversible is not decorative (CODE_STANDARDS.md §10) — this repo has a concrete example of it working: the `fix-subscription-conflict-refund` pre-flight task found that the source proposal's Stripe API call (`invoice.payment_intent`) didn't exist on this account's pinned API version, before any refund code was written. A naive implementation would have shipped a "fix" that silently never refunded anyone.
