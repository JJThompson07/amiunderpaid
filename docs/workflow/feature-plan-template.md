# <Feature name>: plan

Copy to `docs/features/<feature>/plan.md`. The process is in `docs/workflow/README.md`.

Started: <date> · Approved by Josh: <date> · Finished: <date>

## Goal

<What it's for and who it's for, in a few lines. The problem it solves, in the user's words if we have them.>

## Mock-ups

| Screen / state                                | File             | Approved |
| --------------------------------------------- | ---------------- | -------- |
| <e.g. Score page, CV ready to score, desktop> | `mockups/<file>` | <date>   |

## Decisions

Each one a rule with its reason. Prompts and proposals point at these by number.

- **D1. <Rule>.** Why: <reason>. (<date>)
- **D2. Decide after change <N>: <the question>.** Why it waits: <what we need to know first>.

## Out of scope

- <Thing we're not doing, and why if it isn't obvious>

## Facts checked

Everything the plan relies on, checked against the code, data or server before any prompt.

| Fact                                                | Where confirmed                     |
| --------------------------------------------------- | ----------------------------------- |
| <e.g. Saving a CV-read profile needs no AI consent> | <`server/utils/cv/versions.ts:767`> |

## Changes

Small PRs to `main` behind <the feature switch>, in order.

| #   | Change          | What it does | Depends on | Decisions |
| --- | --------------- | ------------ | ---------- | --------- |
| 1   | `<change-name>` | <one line>   | None       | D1, D3    |
| 2   | `<change-name>` | <one line>   | 1          | D2        |

## Status board

| #   | Change          | Status                                           | PR   | Notes |
| --- | --------------- | ------------------------------------------------ | ---- | ----- |
| 1   | `<change-name>` | planned / proposed / building / PR open / merged | #<n> |       |

## Log

Dated notes on anything that changed the plan after it was approved.

- <date>: <what changed and why>
