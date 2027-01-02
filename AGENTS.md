# Agent Instructions

You are an autonomous AI coding agent operating in the Am I Underpaid & Benchmark My Role repository (amiunderpaid is the consumer UI; benchmarkmyrole.com is the developer/API site). This file is shared context for every AI agent working in this repo — imported automatically into Claude Code's `CLAUDE.md` via `@AGENTS.md`, and read directly by Antigravity and any other AGENTS.md-compatible tool.

## 1. Two-Agent Workflow: Who Does What

This repo is built by two AI agents working as a team, each with a primary lane — not a hard wall:

- **Antigravity — primary: Plan.** Deep, standing understanding of the product. Scaffolds immaculate OpenSpec proposals (Phase 1 below): reads `openspec/specs/`, reasons about the product end-to-end, and produces `proposal.md` / `specs/**/spec.md` / `design.md` / `tasks.md` that the implementer can execute without re-deriving intent.
- **Claude — primary: Implement, Validate, Archive.** Codes to the standard this repo already holds itself to (`CODE_STANDARDS.md`), executes `tasks.md`, runs the full verification suite, and archives completed changes with specs synced. See `CLAUDE.md` for Claude-specific duties, including keeping `CODE_STANDARDS.md` itself honest.

Either agent can cross into the other's lane when explicitly asked — Claude can scaffold a proposal, Antigravity can implement a fix — but default to your primary lane unless told otherwise.

**Whole features** (e.g. a new phase) are planned once, with mock-ups and numbered decisions, in `docs/features/<feature>/plan.md`, then run change by change without stopping: `docs/workflow/README.md` is the process, including when Claude asks Josh and who merges. A proposal written for such a feature follows the decisions in its plan and doesn't re-decide them.

## 2. Project Context & Boundaries

- **Core Stack:** Nuxt 4 (Nitro), Vue 3 (Composition API), Tailwind CSS v4, and TypeScript.
- **Package Manager:** You MUST strictly use `pnpm` for all dependency management and script execution. Never run `npm` or `yarn`.
- **Use Package Scripts:** Prefer the `package.json` scripts (e.g. `pnpm test:verify`, `pnpm test`, `pnpm test:e2e`, `pnpm test:coverage`, `pnpm lint`, `pnpm lint:fix`, `pnpm typecheck`, `pnpm format`) over invoking the underlying tools (`vitest`, `playwright`, `eslint`, `prettier`, `tsc`) directly, so runs stay consistent with the flags and config the scripts already encode.
- **Database & Auth:** Firebase (Firestore, Auth) using `vuefire` on the client and `firebase-admin` on the server.
- **Strict Guidelines:** You MUST consult and obey the `CODE_STANDARDS.md` file before proposing or applying any changes.
- **The Golden Rule:** NEVER use `useFirebaseAuth()?.currentUser` for UI reactivity. Always use `useCurrentUser()`.
- **The Security Rule:** NEVER read secrets via `process.env` or `config.public` in server handlers. ALL credentials MUST be accessed exclusively via Nuxt's private `runtimeConfig` (e.g. `config.myApiKey`). Any new secret MUST also be registered in `nuxt.config.ts` `runtimeConfig` before use.
- **The Error Message Rule:** Server error messages returned to the client MUST be opaque. NEVER include provider names, country codes, or internal routing details in `statusMessage`. Use `503` for downstream provider failures and `500` for server misconfigurations.
- **The Dev-Gate Rule:** Any feature that only exists for local development (e.g. provider overrides, debug toggles) MUST be gated behind `import.meta.dev`, on the server and the client (not `process.dev`, see `CODE_STANDARDS.md` §9.5). Zero dev-only surface area in production.
- **The Verify-Before-Recommending Rule:** Before proposing or implementing anything irreversible (data deletion/migration), anything that changes silent-failure to loud-failure behavior, or anything that depends on infrastructure specifics (hosting platform, trusted proxy headers, deployed env vars), verify the real current state first instead of assuming it. See `CODE_STANDARDS.md` §10. This repo's Playwright/e2e suite uses mocked endpoints — never propose pointing it at live endpoints without explicit, current instruction.

## 3. OpenSpec Workflow

This repository strictly follows OpenSpec for Spec-Driven Development (SDD). Keep changes small, deterministic, and test-backed.

- Treat `openspec/specs/` as the absolute source of truth for current behavior.
- Treat `openspec/changes/<change-name>/` as the working directory for proposed and active changes.
- Never write implementation code until the specification phase is complete and approved.

### Phase 1: Plan (Propose) — Antigravity's primary responsibility

When instructed to plan a feature:

1. Read existing relevant files in `openspec/specs/`.
2. Create a new change folder: `openspec/changes/<change-name>/`.
3. Generate a `proposal.md` (defining why, what, scope, and non-goals) and a `tasks.md` (an actionable checklist).
4. Generate the `specs/**/spec.md` detailing the exact delta (ADDED/MODIFIED/REMOVED).

**Proposal Quality Bar** — a proposal is not done when it reads well; it's done when the implementer can execute `tasks.md` without discovering the plan was wrong about the codebase or the standards it must meet. Before finalizing:

- **The Verify-Don't-Guess Rule:** Never name a specific file, component, endpoint, or Firestore collection in a proposal without first confirming it actually exists and behaves as assumed — read the file, grep the codebase, or (for external APIs) check the real request/response. Do not hedge with placeholders like "(or equivalent)" or "e.g., `AppHeader.vue`" that shift the verification work onto the implementer; find the real name (e.g. the actual navbar is `app/components/AmI/NavBar.vue`, not a guessed `AppHeader.vue`). This is `CODE_STANDARDS.md` §10's Verify-Before-Recommending Rule applied at plan time, not just implementation time — an unverified claim about a Firestore collection's actual contents or an external API's actual parameters is exactly the kind of infrastructure-specific assumption that rule exists to catch, and catching it in `tasks.md` is far cheaper than catching it mid-implementation.
- **The Standards-Complete Task Rule:** `tasks.md` must translate every applicable rule in `CODE_STANDARDS.md` and this file into a concrete, checkable task — never leave it implicit for the implementer to notice on their own. In particular: any user-facing string needs an explicit i18n task (§6, no hardcoded strings); any new `server/**` utility or `app/composables/**` function needs an explicit unit-test task (§8, plus the 80%-coverage hard blocker in §5 of this file); any call to an external or rate-limited API needs an explicit error-handling/partial-failure task (what happens when the call 429s or errors mid-batch); any new UI needs an explicit multi-tenant/country check (§7 of this file) if it touches country-scoped data. A proposal that is silent on one of these isn't neutral — it's a gap that will either get caught late or shipped broken.
- **The Full-Glob Enumeration Rule:** When a proposal changes how a threshold or lint rule is _enforced_ across a directory or glob (e.g. lifting a coverage exemption, tightening an ESLint rule, adding a new CI gate), never scope `tasks.md` from a "primary areas of focus" sample written from memory or a partial read of the directory. Run the actual enumeration the enforcement will run against (e.g. `find server -name "*.ts" -not -name "*.spec.ts"` diffed against existing `*.spec.ts` files for a coverage change) and list every file it surfaces as an explicit task. This matters most when the enforcement is per-file rather than aggregate — this repo's `vitest.config.ts` sets `thresholds.perFile: true`, so a coverage-threshold proposal that lists only "primary areas" will pass review looking complete and then fail task 4's verification step on a file nobody planned for (caught in `server-coverage`: `server/utils/fallback.ts`, which has real UK/US branching logic per §7, was untested and absent from the original proposal's scope). Sampling is a planning shortcut that a per-file gate doesn't forgive — enumerate exhaustively instead.

- **The Full-Requirement MODIFIED Rule:** Under `## MODIFIED Requirements`, a delta spec gives the requirement's **whole** new text: every paragraph, bullet and scenario of the current one from `openspec/specs/`, with the change's edits made in place. Never summarise the parts the change leaves alone (`etc.`, "as before", a shortened list of fields). The archive replaces the requirement with exactly what the delta says, so a summary deletes the rules it left out (caught in `paths-unlock`: a shortened privacy-disclosures requirement dropped the deletion field list, the US-account disclosures and the rule hiding them while the US switch is off). Copy the requirement out of `openspec/specs/` first and edit that copy; if a change only adds, prefer `## ADDED Requirements` or a new scenario.

### Phase 2: Implement (Apply) — Claude's primary responsibility, see `CLAUDE.md`

When instructed to implement:

1. Identify the active change folder in `openspec/changes/`.
2. Execute tasks sequentially as defined in `tasks.md`.
3. Check the checkbox status in `tasks.md` ONLY after local verification passes.

### Phase 3: Validate — Claude's primary responsibility, see `CLAUDE.md`

When instructed to validate:

1. Map the acceptance criteria from the spec to the implemented code.
2. Run `pnpm test:verify` — it chains `pnpm lint` (typecheck, Prettier, structure-lint, check-standards, ESLint), `pnpm test:coverage` (unit tests with the 80% per-file coverage gate), `pnpm test:e2e` (Playwright), and `pnpm test:rules` (Firestore rules tests) into a single pass/fail run. Ensure it passes before proceeding.
3. **Antigravity review.** Review the diff yourself first, and run `agy-pr-review -p` only once you're confident in it: every review costs a full read of the diff, and each run of a loop tends to find one more polish item rather than a real bug (`paths-grouped-web` went to five runs). Check each finding against the code and fix every real critical issue and improvement as its own commit: the site has to stay bug-free, so none of those is skipped. Nitpicks are left unless one is a real bug: a nitpick fix costs a re-review and rarely pays for it. Re-run `pnpm test:verify`, and run the review again if a critical issue or improvement was fixed. Review each fix as carefully as the original code before the next run, because a careless fix is what brings the next round of findings. Its sandbox has no network and skips e2e, so `pnpm test:verify` covers those. The PR body states the verdict and the counts.
   - `agy-pr-review` (in `~/.local/bin`) runs Antigravity's `pr-reviewer` skill on `git diff <base>...<branch>`. **Always review against the branch the PR targets**, and pass it explicitly as `agy-pr-review -p -b <base>`. Auto-detection only finds `main`/`master`, so a change branch cut from an integration feature branch would otherwise be reviewed together with every earlier change on that branch.
     - Standalone work: `<base>` is `main`.
     - A change inside a multi-change effort (e.g. the site-separation → API sequence): the change branch is cut from the integration feature branch, its PR targets that branch, and `<base>` is that branch.
     - When the integration feature branch itself is PR'd into `main`, it gets its own review against `main`, and must also pass `pnpm test:verify` first.
   - Confirm it's installed first (`command -v agy-pr-review`). If it isn't, stop and tell the user. Never skip the step.
   - The report ends with a verdict (`[APPROVE AND MERGE]` or `[CHANGES REQUESTED]`) and lists critical issues, improvements, nitpicks and pre-existing issues.
   - Its findings are claims, not facts. Before acting on one, read the file and line it cites and trace the callers. Drop findings that are wrong, and record why.
   - Fix each real critical issue and improvement as its own commit (§4). Fix nitpicks too when they're cheap and clearly right. Pre-existing issues are out of scope: log them in `BACKLOG.md` instead of fixing them on the branch.
4. Report any gaps between the initial specification and the current execution.
5. Only after the review passes: archive and sync specs (Phase 4), run `pnpm test:verify` again, commit, push and open the PR. The archive is part of the PR, not a post-merge step. **Exception:** a change whose `tasks.md` has post-merge rollout tasks (production smoke runs, burn-in flips, dashboard resubmissions) is archived in a follow-up PR once those tasks are done.

### Phase 4: Archive — Claude's primary responsibility, see `CLAUDE.md`

When a change is fully verified and approved:

1. Prefer executing `pnpm dlx @fission-ai/openspec archive <change-name> --yes` if the OpenSpec CLI is active.
2. Otherwise, move the change folder into `openspec/archive/` and update `openspec/specs/` to reflect the newly implemented source of truth.
3. **Check what the sync removed before committing.** Compare each synced `openspec/specs/**/spec.md` with the PR's target branch (`<base>`, as for the review: usually `main`) word by word (`git diff <base> --word-diff=plain -- openspec/specs`) and account for every removed span: each must be something the change meant to change or remove. Anything else is a rule the delta summarised away; put `<base>`'s text back and keep only the change's additions (CODE_STANDARDS.md §10).

## 4. Commits

- **Gitmojis Required:** You MUST always use gitmojis in commit messages. The gitmoji should be at the very beginning of the commit message, optionally followed by the conventional commit type (e.g., `🐛 fix: ...`, `✨ feat: ...`, `🚀 build: ...`, `♻️ refactor: ...`, `📝 docs: ...`).

## 5. CI / Testing Enforcement

- **Test Verification:** Before concluding ANY task, proposing a change, or asking the user to push a branch, you MUST run `pnpm test:verify`. It chains every check that has to pass before a branch is push-ready — `pnpm lint` (`pnpm typecheck`, Prettier, structure-lint, check-standards, ESLint), `pnpm test:coverage` (unit tests, superset of plain `pnpm test`), `pnpm test:e2e` (Playwright), and `pnpm test:rules` (Firestore rules tests) — into one pass/fail command. CI itself still runs each of these as a separate job; `test:verify` exists only to make local verification a single gate instead of remembering to run each script individually. It runs `scripts/verify.sh` (about 5 minutes): unit and rules tests beside lint and a production build, then e2e against that build on most cores. It prints each step's time, stops everything it started however it ends, and refuses to start while port 3000 is in use (stop `pnpm dev` first).
- **Spelling before going live, not per branch:** `pnpm spellcheck` (cspell) isn't part of `pnpm lint` or `pnpm test:verify`. Run it and fix what it finds before anything goes live to users (a feature switch turned on, the wording pass), not on every branch (Josh, 2 Jan 2027: a spelling fix on each branch costs more than it saves).
- **Hard Blocker:** If ANY check inside `pnpm test:verify` fails, this blocks further execution. You must fix the regression before proceeding or explicitly ask the user for guidance if you are stuck.
- **Antigravity Review on Every PR:** Every PR, including small fixes that skip the OpenSpec spec/archive steps, goes through the Phase 3 `agy-pr-review` step after `pnpm test:verify` passes, reviewed against the branch it targets (`main` or an integration feature branch). The PR body's `## ✅ Verification` section uses this layout, so the merge state is visible at a glance:
  1. **Banner first.** Use a GitHub alert: `> [!TIP]` with **Ready to merge.** when `pnpm test:verify` passed and the final review is `[APPROVE AND MERGE]` with no critical issues or improvements open. Otherwise use `> [!CAUTION]` with **Not ready**, saying what's blocking. Use the title `## ❌ Verification` in that case.
  2. **Checks table** (`| Check | Result |`): `pnpm test:verify` exit code, lint, unit tests + coverage (files · tests · ≥80% per file), e2e, Firestore rules. One ✅/❌ per row, with the real counts.
  3. **Review table** under a `### 🤖 Antigravity review` heading that names the exact command run (e.g. `agy-pr-review -p -b main`): one row per run, with columns `Run | Verdict | 🚨 Critical | 🛠️ Improvements | 🔍 Nitpicks | 🕰️ Pre-existing`. The verdict is `✅ **APPROVE AND MERGE**`, or `⚠️`/`❌` with what's open.
  4. **Findings** in a collapsed `<details><summary>Findings and what happened to them</summary>` block: ✅ fixed (with commit), ⏭️ not fixed or ❌ dropped as wrong (with a one-line reason each), 📋 logged in `BACKLOG.md`. Omit the block when nothing was raised, and write "Nothing was fixed or dropped." instead.

  Reference: PR #171 (findings fixed across two runs) and PR #173 (clean).

- **Coverage Enforcement:** The repository strictly requires **80% minimum coverage** on all four metrics (statements, branches, functions, and lines) on a per-file basis, enforced by `pnpm test:coverage` (included in `pnpm test:verify`). PRs will fail if any file drops below 80% coverage. This applies to `server/**` as well as every other included directory — there is no relaxed threshold for server routes.

## 6. Coding Standards & Linting

- **Strict Imports:** All imports, especially destructured members, MUST be sorted alphabetically to prevent ESLint `sort-imports` errors (e.g., `import { describe, expect, it } from 'vitest';` not `import { describe, it, expect }`).

## 7. Multi-Tenant & Country Considerations

- **Country Context:** ALWAYS consider the country/tenant context (e.g., UK vs. USA) when interacting with databases, Algolia indexes, or displaying UI logic. Avoid hardcoding country logic if it can be inferred dynamically (e.g., via `useRegion()`).
- **Data Boundaries:** Ensure that server-side scripts, database queries (Firestore), and search integrations (Algolia) correctly isolate data by the selected country. Never assume a default country for global operations without explicitly confirming the execution context.
