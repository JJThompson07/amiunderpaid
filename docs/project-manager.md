# 🗂️ Project board

What's planned, in order, with its mock-ups. Updated 2 Jan 2027.
How each piece of work is run: [`docs/workflow/README.md`](workflow/README.md). The detail and every decision: [`docs/user-login-feature/user-login-feature.md`](user-login-feature/user-login-feature.md).

|     | Meaning       |
| :-: | ------------- |
| 🟢  | Now           |
| 🔵  | Next, planned |
| ⛔  | Blocked       |
| ✅  | Done          |

Mock-up links open in Claude, for Josh only.

---

## 🧭 The road ahead

```mermaid
flowchart LR
  A["🟢 Run-through<br/>after cv-score-confirm"] --> B["🟢 Wording pass<br/>all JOSH_WORDING"]
  B --> C["🔵 Phase 7<br/>Make Your Case"]
  C --> D["🔵 Phase 8<br/>Climb the Ladder"]
  D --> E["🔵 Go live<br/>switches on"]
  F["⛔ 6f Affiliate courses"] -.-> E
```

## 📋 Now, next, later

| Status | Work                           | What it is                                                                                                     | Mock-ups                  | Josh's part                                      |
| :----: | ------------------------------ | -------------------------------------------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------ |
|   🟢   | **Run-through**                | Josh clicks through the account section again on the emulators, now that `cv-score-confirm` (#270) is in       | None needed               | Do it, note anything odd                         |
|   🟢   | **Wording pass**               | One pass over every `[JOSH_WORDING: …]` string, then `pnpm spellcheck`                                         | None needed               | Approve the words                                |
|   🔵   | **Phase 7: Make Your Case**    | Preparation for a big conversation (pay rise, promotion, offer): target, range, walk-away, tactics and scripts | 🎨 To make when planned   | Plan it, approve mock-ups and the tactic scripts |
|   🔵   | **Phase 8: Climb the Ladder**  | Pick a target role, get a strengths and gaps report with CV evidence, then hand over to Make Your Case         | 🎨 To make when planned   | Plan it, approve mock-ups                        |
|   ⛔   | **6f: Affiliate course slots** | Course offers inside Define Your Path                                                                          | 🎨 To make when unblocked | Find the first affiliate partners                |
|   🔵   | **Go live**                    | The switches go on, in the order below                                                                         | None                      | The go-live calls                                |

---

## 🔵 Phase 7: Make Your Case

> A report that tells someone what to ask for, how, and when, backed by the data. Rules do the thinking; the AI only rewrites the chosen blocks in their own words.

**Done when:** two users in different situations get clearly different, data-backed reports.

| Change                    | What it does                                                                                                                          | Mock-up                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| **7a** Questionnaire      | Time in the role, achievements, last rise, extra responsibilities, review date, employer size, type of ask                            | 🎨 To make                                  |
| **7b** Figures engine     | Target figure, realistic range, walk-away point, where to open for each tone                                                          | 🎨 To make                                  |
| **7c** Tactics library    | The hand-written blocks (where they stand, leverage, timing, what to ask for, the conversation, replies to pushback), picked by rules | 🎨 To make · ⛔ drafts need Josh's approval |
| **7d** AI personalisation | Rewrites the chosen blocks with the user's own achievements, checks every figure, regenerate Softer or Bolder                         | 🎨 To make                                  |

Already decided (see the feature doc, Phase 7): script variants by type of ask (pay rise, extra responsibilities, promotion salary) and seniority band; employer size changes the approach; 2 free regenerations; the range and walk-away never change with tone.

To decide when planning: 🗳️ credit cost · 🗳️ what the report page and PDF look like · 🗳️ where it's reached from (dashboard, My Next Move, the score page)

## 🔵 Phase 8: Climb the Ladder

> For a promotion where they are, or a move somewhere new: how well they match a target role, what's missing, and the CV evidence for each requirement.

**Done when:** a user picks a target role and gets a clear strengths and gaps report.

| Change                     | What it does                                                                                            | Mock-up                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------- |
| **8a** Target role         | Search a job title, or paste an advert                                                                  | 🎨 To make                      |
| **8b** Advert reading      | Required and desirable lines, certifications and licences flagged, the job's level (user can change it) | 🎨 To make                      |
| **8c** Match rater         | Skills match, requirements match, blend, verdict, certification cap, seniority check                    | 🎨 To make                      |
| **8d** Evidence screen     | Confirm, reject or swap each line of evidence, with corrections logged                                  | 🎨 To make                      |
| **8e** Promotion questions | Company size, the roles above, responsibilities to take on, then the link to Make Your Case             | 🎨 To make                      |
| **8f?** Interview practice | Idea (22 Dec 2026): practice questions for the role, 3 / 4 / 5 credits by depth                         | 🎨 To make · 🗳️ scope to decide |

To decide when planning: 🗳️ where employer and interview information may come from (advert, the user's notes and typical interviews are safe; review sites have the same terms problem as Reed) · 🗳️ privacy for interview notes · 🗳️ whether answer feedback is included · 🗳️ the Junior first-job-hunt offer (from 5a)

## 🚀 Go live

In this order. Each line is a separate go-ahead from Josh. ⛔ Nothing is switched on until the wording and every setup step are done. The full checklist is the FINAL STEP in the local `FEATURE_STEPS.md`.

- [ ] Run-through and wording pass done (above), `pnpm spellcheck` clean
- [ ] `ANTHROPIC_API_KEY` in Vercel Production, a key that doesn't expire (missing on 2 Jan 2027)
- [ ] Live Stripe set up for credits: the live `CONSUMER_STRIPE_SECRET_KEY` checked, `CONSUMER_EMAIL_HASH_SECRET` set, products and prices script (`--execute --live`; `--live` alone is a dry run), live webhook, its signing secret `CONSUMER_STRIPE_WEBHOOK_SECRET` in Vercel (missing on 2 Jan 2027), Stripe's own receipts off (feature doc, "Live Stripe setup")
- [ ] Production redeployed after the variables, and the backlog's "before switching on" items decided
- [ ] `consumerAccountsEnabled` on: UK accounts live
- [ ] Josh runs through the US experience himself
- [ ] `usAccountsEnabled` on: US accounts live

---

## 🖼️ Mock-up library

Approved mock-ups for work that's built, kept for reference.

| Phase                             | Mock-up                                                                           |
| --------------------------------- | --------------------------------------------------------------------------------- |
| 4 Dashboard                       | [Career profile](https://claude.ai/artifact/CNBqvug8CmWUBosEf5WDVq)               |
| 9c Where your job goes furthest   | [9c mock-up](https://claude.ai/artifact/B2wxZnL6z8eTiZxPGzMSJk)                   |
| 10a US accounts                   | [10a mock-up](https://claude.ai/artifact/TLhB7CgBC1TEApe22rAn4J)                  |
| 10b US take-home and living costs | [10b mock-up](https://claude.ai/artifact/2YHLmLc8rNnb5hHfeHjeH2)                  |
| 6a+ Other roles for you           | [6a+ mock-up](https://claude.ai/artifact/35QDhcQWVnvqideKuJHcsx)                  |
| 6b Define Your Path               | [6b mock-up](https://claude.ai/artifact/Rsd7KMFPZuRWWPWXPnyyzo)                   |
| 6c The web                        | [6c mock-up](https://claude.ai/artifact/6wzwWMm8syFDT6gJq4Tc6x)                   |
| 6d Unlock and dive                | [6d mock-up](https://claude.ai/artifact/ViYsqjydRJgT9Hu4hJARZ1)                   |
| 6e Compare two paths              | [6e mock-up](https://claude.ai/artifact/3tgL74ve3JoJCmkpr6tNoZ)                   |
| Account navigation and clean-up   | [Mock-up](https://claude.ai/artifact/Srvk5BctMzZjq945wdGAPc)                      |
| Grouped paths web                 | [Mock-up](https://claude.ai/artifact/N68gPSniSrP3NmyeiuuVrD)                      |
| Month picker (Your pay v prices)  | [Mock-up](https://claude.ai/artifact/CchpeJVSiRuJJKU4JpTLpu), approved 2 Jan 2027 |

## ✅ Done

Phases 1 to 5, 9 and 10, and Phase 6 up to 6e, with the account navigation, grouped web and `cv-score-confirm` (#270, 2 Jan 2027). Each one's PRs are in the feature doc's Build order.

## 💭 Not planned yet

Only planned work goes on this board. Ideas and wishes live in the backlog until they're planned: [`docs/user-login-feature/BACKLOG.md`](user-login-feature/BACKLOG.md) (entries starting **Idea:**), and the repo-wide [`BACKLOG.md`](../BACKLOG.md). When one is picked up and planned, it moves here.
