# user-login-feature

Dec 2, 2026 · @Josh

Users log in to Am I Underpaid, upload their CV and get a free CV score. From their dashboard they spend credits on three tools in **My Next Move**: Define Your Path, Make Your Case and Climb the Ladder. The tools read their pay figures from the Benchmark My Role data (official ONS data); users' own submissions don't flow back into it yet (see Data and privacy). This doc is the build spec: build the phases in order, and each one ships on its own.

## Platform decisions (11 Dec 2026)

These settle how the feature fits the live site. They override anything below that reads differently.

1. **User pay data: collect now, API later.** Users' submitted salaries, titles and career paths are collected (with consent) and stored anonymised, but they are not shown on the website or served by the Benchmark My Role API yet. The live API promises official government data only, and that stays true. Blending user data with ONS figures gets its own OpenSpec change later, which also updates the API wording, the OpenAPI document and the privacy policy.
2. **Stripe: amiunderpaid gets its own account.** The existing Stripe account belongs to Benchmark My Role. Credits are sold through a new Am I Underpaid Stripe account with its own webhook endpoint and signing secret (a new route, not the existing `/api/stripe/webhook`) and its own keys, all in private `runtimeConfig`. Josh opens the account before 5a starts.
3. **One login, separate data.** One Firebase Auth user per email across both sites; each site keeps its own session. Am I Underpaid account data lives in its own new Firestore collection(s), never in `users` (admin roles and retired recruiter fields) or `api_accounts` (Benchmark My Role developers). Deleting an Am I Underpaid account removes all its consumer data, and removes the Firebase login itself only when no developer account or admin role is attached to it. The consumer pages live under `/account/*` (`/account/login`, `/account/signup`, `/account` for the dashboard, `/account/settings`): `/login`, `/signup` and `/dashboard` are the developer portal's (`PORTAL_PATHS` in `shared/utils/hostRouting.ts`), and amiunderpaid redirects them to benchmarkmyrole at the edge.
4. **The result page is cached.** `/salary/**` pages are ISR-cached and blind to the host, the query string and who is signed in (CODE_STANDARDS §2). The "Now what?" call to action renders the same for everyone in the server HTML; anything that depends on being signed in renders only after hydration, inside `<ClientOnly>`.
5. **This spec supersedes the earlier negotiation doc.** Phase 7 below is the source of truth for Make Your Case. The earlier doc's pricing (pay-as-you-go or subscription) and API data flow are replaced by the credits system and decision 1.
6. **AI depth.** Every AI step offers a choice of depth (a cheaper or a stronger model). See AI depth under Core engine.
7. _Superseded 25 Dec 2026 (Josh): accounts are for UK and US users; see Phase 10. Phases 1 to 9 are built UK first, as written below._ **UK only at launch.** Everything here is UK: ONS benchmarks, UK SOC codes, ESCO skills, prices in £. amiunderpaid.com redirects `/account/*` to the .co.uk site at the edge (1a adds the rule to `shared/utils/hostRouting.ts`, which today redirects only `/explorer` on that host), and US result pages (`/salary/<title>/usa`) don't show the "Now what?" sign-up call to action yet: decide it from the route's `country` param, never the host (the page is cached, decision 4). The consumer profile stores a `country` field (`uk`) from day one, so US support (BLS data, US SOC mapping, $ prices) can come as a later OpenSpec change without migrating profiles.

## Build order

Each sub-phase below is **one OpenSpec change**. Build them in order; each depends on the ones before it unless noted. ✅ marks a sub-phase that is merged to `main`.

- ✅ **Phase 1: Login and accounts**
  1.  ✅ 1a: Auth: sign up with email and a display name (no real name asked), log in, log out, password reset, email verification. One Firebase login shared with Benchmark My Role, consumer data in its own collection (Platform decision 3). Signing in on Am I Underpaid with an existing login (a Benchmark My Role developer signs up there with email and password only, so has no display name) creates the consumer profile on first sign-in and asks for the display name when it's missing _Done: PR #206, 13 Dec 2026._
  2.  ✅ 1b: Privacy policy updated for consumer accounts; profile (country, fixed to UK at launch per Platform decision 7; salary, title normalised to SOC, location, and the optional pay-data consent tickbox), "Now what?" entry from the result page (rendered after hydration on the cached page, Platform decision 4), account deletion _Done: PR #209, 15 Dec 2026._
- ✅ **Phase 2: CV upload and reading**
  1.  ✅ 2a: Upload (Word, PDF), text extraction, personal details stripping, the user's employer-name choice (keep, remove myself, remove for me), user notice _Done: PR #210, 16 Dec 2026 (fixes in #213)._
  2.  ✅ 2b: Privacy policy names the AI provider as a processor; AI extraction into the CV schema, restore employer names, delete file. Depth choice on the read (the free first read runs at any depth; charging comes with 5b, and until then only the first read is available: re-reads switch on with credits). _Blocked by: model test_ _Done: PR #214, 17 Dec 2026._
  3.  ✅ 2c: Skills data import: ESCO skills mapped to SOC, joined by job title matched by meaning with the ISCO-08 join as the fallback, essential vs desirable (see Before 2c). _No longer blocked: the career map test is done and the licence check closed on 18 Dec 2026._ _Done: PR #217, 18 Dec 2026._
- ✅ **Phase 3: Confirm form and free CV score**
  1.  ✅ 3a: Confirm form (all sections, pill builders, add multiple), manual entry option (the experience band it shows needs 2c's skills data for transfer factors) _Done: PR #223, 20 Dec 2026._
  2.  ✅ 3b: CV score engine and results screen with reasons and tips (needs 2c). Also changes 3a: the scoring read for every profile, the AI consent tickbox on the manual route, the privacy policy's career profile paragraph (manual profiles now go to the AI provider), the project link toggle, the `[Link]` marker in stripping, and the CV read copying lines exactly as written (mistakes included) _Done: PR #224, 21 Dec 2026._
- ✅ **Phase 4: Dashboard**
  1.  ✅ 4a: Layout, CV score card, salary position, credits balance, My Next Move entry, experience band routing, matched jobs placeholder _Done: PR #226, 21 Dec 2026 (the credits balance moves to 5a)._
  2.  ✅ 4b: History, metrics, timeline preview, salary update nudges _Done: PR #227, 22 Dec 2026._
- ✅ **Phase 5: Credits and reports framework**
  1.  ✅ 5a: Stripe Checkout on the Am I Underpaid Stripe account with its own webhook (Platform decision 2), credits ledger, bundles (£5 = 30, £10 = 100), per-tool credit costs, 10 free sign-up credits, the credits balance (from 4a) and the credits page (see 5a decisions). The first-job-hunt offer moves to Phase 8. _Done: PR #228, 23 Dec 2026 (live Stripe setup left for the end, before the switch goes on)._
  2.  ✅ 5b: Spending credits, regeneration allowance per report, AI depth: per-use choice with its credit cost, and a default depth in account settings (depth prices approved 16 Dec 2026, see Phase 5; see 5b decisions) _Done: PR #229, 23 Dec 2026._
  3.  ✅ 5c: Shared report framework: stored reports, PDF export, share image and public link, versions, history entries (used by Phases 6 to 8). The free CV score is its first report (see 5c decisions) _Done: PR #230, 24 Dec 2026._
- **Phase 9: Your money and place** (see Phase 9 decisions)
  _Moved here 24 Dec 2026 (Josh): built after Phase 5 and before Phase 6. Nothing blocks it (the data and calculations already exist; no AI, credits or written content), it turns "where you work" into a region before Phases 6 to 8 build on location, and its figures feed Make Your Case (7b) and job adverts in Climb the Ladder (8a). It keeps the number 9 because code, specs and archived changes already refer to Phases 6 to 8 by number._
  1.  9a: Where you work and live as regions (saved towns moved to their region), saved take-home settings (student loan, pension), and "How far your pay goes": dashboard card and page with take-home, rent share, house price vs pay and pay vs prices, each set against typical pay for your job and a yardstick
  2.  9b: Job adverts compared with your situation when signed in (pay rise, take-home difference, typical pay there, what a move would mean), "Jobs for you", and salary pages using your saved salary
  3.  9c: Where your job goes furthest: regions ranked by what typical pay for your job leaves after rent
- **Phase 10: US accounts** (see Phase 10)
  _Added 25 Dec 2026 (Josh): the whole account side (profile, CV score, dashboard, credits, money and place, and the My Next Move tools) is for UK and US users. Built after Phase 9 and before Phase 6, so Phases 6 to 8 are built for both countries from the start. Split 26 Dec 2026 (see Phase 10 decisions)._
  1.  10a: US sign-up and profile on amiunderpaid.com: a state as where you work and live, pay currency, salary in your home currency, US job groups, the pay check and dashboard against BLS pay, the US accounts switch, routing, privacy policy
  2.  10b: US take-home pay, and How far your pay goes and Where your job goes furthest with US rent, house prices and inflation by state
  3.  10c: CV score and skills for US jobs (O*NET beside ESCO)
  4.  10d: Job adverts from Jooble compared with your situation, and Jobs for you
  5.  10e: Credits in $ with Stripe Tax for US sales tax
- **Phase 6: Define Your Path** (see Phase 6 decisions; split 28 Dec 2026)
  1.  6a: Job-to-job links: UK and US job codes linked by shared skills, with the pay change, worked out at import (needs 2c and 10c)
  1.  6a+: Other roles for you (free): roles whose skills overlap yours, each with ordinary Reed job results (see Idea: other roles for you). _Added 25 Dec 2026 (Josh): built straight after 6a, reusing its skill links._
  1.  6b: The tree: up to 3 moves from the current job (or, with no job yet, from the first jobs the CV fits), each path rated on skills fit and pay; the top 5 free, the rest blurred
  1.  6c: Interactive web (drag, zoom, select), the ranked list view, and the optional filters
  1.  6d: The 1-credit unlock: the whole tree, free filters, skill gaps, Keep going and a chosen path, as a 5c report; then a 1-credit AI "How do I get here?" dive per path (see 6d decisions; three PRs, 6d-1 to 6d-3)
  1.  6e: Compare two paths: free once the tree is unlocked, with a 1-credit AI comparison on top (see 6e decisions)
  1.  6f: Affiliate course slots. _Blocked by: first affiliate partners_
- **Phase 7: Make Your Case**
  1.  7a: Questionnaire
  2.  7b: Figures engine: target, range, walk-away, tone opening point
  3.  7c: Tactics library content and rule selection. _Blocked by: agent drafts the base scripts and variants from this structure, then Josh reviews and approves them_
  4.  7d: AI personalisation, figure check, regenerate with Softer or Bolder tone
- **Phase 8: Climb the Ladder**
  1.  8a: Target role input: search SOC title or paste an advert
  2.  8b: Job advert reading into required and desirable requirement lines, with certifications and licences flagged, and the job's level (user can change it)
  3.  8c: Match rater: skills match, requirements match, blend, verdict, certification cap, seniority check
  4.  8d: Evidence screen with confirm, reject or swap line, and correction logging
  5.  8e: Promotion questions and link to Make Your Case

## For the agent

- This doc is the source of truth. If something here is unclear, ask; don't fill the gap with a guess.
- One OpenSpec proposal per sub-phase, in the order above. Antigravity writes the proposal, Claude reviews and implements, and the PR is reviewed before merge.
- Never invent content that needs Josh: tactics scripts, skills weightings, wording users see about AI and personal data. Leave a clearly marked placeholder and flag it.
- Sub-phases marked _Blocked by_ wait until that item is done.
- Data and privacy rules apply to every sub-phase.

### Hard stop before 2b: choose the AI model

When 2a is merged, **stop**. Do not pick a model, and do not write 2b against any provider. Instead:

1. **Tell Josh** that 2b is next and the model must be chosen first.
2. **Build a small test harness** (a script outside the app) that:
   - loads the CVs and job adverts from the [CV model test pack](cv-model-test-pack.md), plus Josh's own CV if he provides it
   - runs them through the 2a stripping step first, so only anonymised text is sent
   - sends each CV to every candidate model with the same prompt, the same output schema (the Phase 3 CV schema) and zero temperature (the Anthropic models tested don't accept a temperature setting, so the harness leaves it out)
   - runs each CV three times per model to check consistency
   - runs the match pairings from the test pack (requirement verdicts: met, possible, not met)
   - records tokens, cost and response time per call
3. **Ask Josh for the API keys** and the exact candidate model names. Current shortlist: OpenAI GPT 5.6 tiers (Josh has named Luna, Terra and Solar; an earlier draft said Luna, Astra, Terra), Google Gemini (Neon, Hydrogen, Carbon), and Anthropic's cheapest current Claude model plus its stronger tiers. Confirm the exact names and pricing at the time; don't assume any.
4. **Score every model against the answer keys:**
   - field accuracy: roles, dates, years, band, skills, certifications, education
   - requirement agreement with the expected match results
   - consistency: identical output across the three runs
   - cost per CV and per match, and average speed
5. **Report back** with a comparison table and the traps each model failed (e.g. CV 3's in-progress NVQ, CV 6's part-qualified ACCA, CV 11's scrambled layout, CV 15's overlapping roles).
6. **Recommend the three depths** (see AI depth): the provider whose models pass for the least cost supplies all three. **Base** is that provider's cheapest model that passes: 95% field accuracy, 90% requirement agreement, consistent reruns (see Consistency under AI depth). **Deeper** and **Deepest** are its stronger models, and each must pass the same bar to be offered. Propose whole-credit prices for Deeper and Deepest from the measured cost per call, keeping the worst-case margin (Phase 5) at the strongest depth.
7. **Wait for Josh to confirm** the three models and the depth prices in writing. Only then start 2b.

**Result (16 Dec 2026).** Only Anthropic models were tested. Josh confirmed **Base = Claude Sonnet 5.5, Deeper = Claude Opus 5.5, Deepest = Claude Fable 5.2**. Haiku 5.5 failed requirement agreement (86.7%) and the two-column CV. No model gave identical output on every rerun (these models don't accept a temperature setting), so the rerun bar was settled the same day instead (see Consistency under AI depth). The harness is in `scripts/model-harness/`; its results stay local and gitignored.

### Before 2c: career map test

Before the skills data is chosen and imported, test whether it can build the career map that 3b, 6a and 6b rely on. This is a script outside the app, makes no model calls, and its output is a local HTML page for Josh to click through:

1. Starting base: the ONS SOC 2020 coding index (v13) has 32,376 job titles (32,142 with a unit code) in 1,384 sub-unit groups and 412 unit groups (the level ASHE publishes pay for). The 412 unit groups are the map's nodes.
2. Join ESCO's occupations and their essential and optional skills to those groups through ISCO-08. Report how many of the 412 get a usable skills list.
3. For two fields (software, and warehouse and logistics), build:
   - **the ladder:** entry level to senior, ordered by the SOC major group's skill level, then preparation level and ASHE median pay;
   - **the branches:** sideways moves to roles whose skills overlap. The overlap score is also the transfer factor in the experience band calculation (0.1 for unrelated work up to 0.5 for closely related work).
4. Josh reviews the page and decides which skills source 2c imports.

**Result (18 Dec 2026).** The test used ESCO v1.2.1 (English, classification CSVs) and compared three joins:

- **Through ISCO-08:** each unit's skills are the ESCO skills of its ISCO-08 groups, mixed by how many index titles carry each code. 411 of 412 units get some skills, but only 241 get a usable list (5 or more core skills). Units that share an ISCO group come out nearly the same: the four warehouse units (9251, 9252, 9253, 9259) overlap at about 0.96, and programmers get no core skills at all.
- **By job title:** an index title that exactly matches an ESCO occupation label in the same ISCO group takes that occupation's skills. Units with no match fall back to the ISCO join. 368 units join by title, 359 get a usable list, and 406 have a distinct profile. The neighbours are more sensible (fork-lift drivers next to HGV drivers at 0.25, programmers next to IT business analysts at 0.30). Some matches are noise and need cleaning in 2c: delivery operatives match only "mover", 8214 picks up "hearse driver", and 4134 matches "ship planner".

- **By job title, matched by meaning:** each index title and each ESCO label is embedded with a small model run on the laptop (`Xenova/bge-small-en-v1.5`, MIT licence, through `@huggingface/transformers`), and a title takes the ESCO occupation in its own ISCO group whose label is most similar, at a cosine similarity of at least 0.85. Exact matches score 1, so all of them are kept. About 6,150 titles match (2,500 exactly), 397 units join by title, 360 get a usable list, and only 2 share a profile. Delivery operatives now sit next to warehouse operatives (0.30) and transport clerks next to transport managers, but fork-lift drivers lose their link to HGV drivers. Embedding all 52,648 titles and labels takes about a minute, once; matching takes a second, because only the entry's own ISCO group is searched, so no vector index is needed. Samples showed 0.85 and above nearly always right, 0.80–0.85 mostly right, and below 0.80 too noisy.

Josh decided **2c imports ESCO joined by job title, matched by meaning at 0.85**, with the ISCO join as the fallback. The matching runs offline in 2c's import script and its result is imported as data: the site never runs the model or searches vectors. ESCO itself lists some generic labels (e.g. "driver" as an alternative name for hearse driver), so 2c needs a short list of labels to ignore. Overlaps under the title join mostly fall between 0.1 and 0.36, so a move counts as **close at an overlap of 0.3** (the transfer factor reaches 0.5 there), not the 0.5 the test started with. The preparation level in the ladder has no source in 2c (see Skills data licences below). The script is in `scripts/career-map/`; its page stays local and gitignored. ESCO's licence asks for the credit "This service uses the ESCO classification of the European Commission." and for modified versions to be marked as modified.

**Skills data licences (checked 18 Dec 2026).**

- **ESCO:** usable with the credit above, and a note that we've modified it.
- **O\*NET:** the downloadable O\*NET® 31.1 Database is under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) ([licence page](https://www.onetcenter.org/license_db.html)): free for commercial use, nothing to sign or register. No data file is excepted (the exceptions are the Career Exploration Tools and the website's own content). Job Zones, Job Zone Reference and the crosswalks are covered. Conditions: credit the database version and USDOL/ETA, link the licence, say what we changed, don't imply endorsement, and add no restrictions. Because we'd map it onto UK SOC, use O\*NET's "edits or additions" credit: "This page includes information from the O\*NET 31.1 Database by the U.S. Department of Labor, Employment and Training Administration (USDOL/ETA). Used under the CC BY 4.0 license. O\*NET® is a trademark of USDOL/ETA. Am I Underpaid has modified all or some of this information. USDOL/ETA has not approved, endorsed, or tested these modifications." O\*NET recommends a downloadable list of changes or a contact (support@amiunderpaid.com). Trademark: always "O\*NET®", only as an adjective ("information from the O\*NET database"), never plural or possessive. The logo is optional. Only the Web Services API has separate terms; we'd use the download.
- **LMI for All:** closed. The Department for Education discontinued it and the API stopped in October 2025, with no plan to bring it back. Its terms also banned storing API data.
- **What this means:** 2c imports ESCO only and isn't blocked. Preparation level (the ladder's second sort key) can come later from O\*NET Job Zones. LMI for All used to map O\*NET onto UK SOC; instead, O\*NET's own [ESCO crosswalk](https://www.onetcenter.org/crosswalks.html) (CC BY 4.0) could take a unit from UK SOC to its ESCO occupations (2c's join), then O\*NET-SOC, then its Job Zone. Not yet checked: how many of the ESCO occupations 2c picks the crosswalk covers.

**Blocking items for Josh**

- [x] Confirm the three AI depth models and their credit prices (16 Dec 2026: Sonnet 5.5, Opus 5.5, Fable 5.2; prices in Phase 5)
- [ ] Open the Am I Underpaid Stripe account (blocks 5a; Platform decision 2)
- [x] Licence check for O\*NET and LMI for All (18 Dec 2026, see Skills data licences)
- [ ] Review and approve the agent's drafted negotiation scripts and variants (blocks 7c)
- [x] Done: user-facing wording agreed (see Core engine, Step 1)
- [ ] First affiliate partners (blocks 6f)

## User journey

1. Free salary search on Am I Underpaid gives a score.
2. "Now what?" prompts them to create an account.
3. They add salary, job title and location, and upload their CV.
4. They confirm or amend what we extracted, and get a free CV score.
5. The dashboard shows their score, credits and history.
6. They buy credits and use a tool in My Next Move.
7. They're prompted to update their salary every year or when they change jobs.

## Phase 1: Login and accounts ✅

A fresh login page and account system, rebuilt from scratch.

- Sign up, log in, log out, password reset and email verification
- One Firebase login per email, shared with the Benchmark My Role developer portal; each site has its own session. Consumer data goes in its own new collection(s), never `users` or `api_accounts` (Platform decision 3)
- Profile fields: current salary, job title (normalised to a canonical SOC role) and location
- Entry point: a "Now what?" call to action on the Am I Underpaid result page. The page is ISR-cached, so the call to action is the same for every visitor in the server HTML, and anything that depends on being signed in renders after hydration (Platform decision 4)
- Account deletion that removes personal data (UK GDPR): all consumer data, and the Firebase login itself unless a developer account or admin role is attached to it

**Done when:** a user can go from a salary result to a logged-in account with their salary, title and location saved.

## Phase 2: CV upload and parsing ✅

### Two ways to build a profile: upload or enter manually

From the first screen, users choose between uploading a CV and entering their details by hand, like an address field that offers a postcode search or manual entry.

- **Upload CV** (default, shown first): parse it, then show the confirm form pre-filled.
- **Enter manually** (a clear link right beside the upload, never hidden): opens the same confirm form, empty. It has the same sections: experience (add multiple roles with achievements), skills pills, education, certifications, profile summary, projects or volunteering, and languages.
- **Equal treatment.** A manual profile gets the same CV score, experience band, routing and access to all three tools as an uploaded one. No feature requires a CV file.
- **Switch any time.** A manual user can upload a CV later to pre-fill or update their profile, and an upload user can edit everything by hand.
- **Manual entry is read by the AI like a CV (decided 20 Dec 2026, reversing 3a).** The confirm form only guides the format; the profile is still read for the CV score the same way as an uploaded CV (see the scoring read under Phase 3). So the AI consent tickbox appears on both routes, and so does the optional pay-data tickbox. Profiles saved before this change are asked for consent the first time they're scored.

### Free CV overview

Every user gets one free, broad overview after their profile is built, whether by upload or manual entry. There is no separate paid CV review tier. The first AI read of an uploaded CV is a one-time freebie at whatever depth the user picks (see AI depth); every later AI read is charged.

1. **"Here's how we see you."** A short summary, e.g. "Data analyst, Intermediate band, strongest in SQL and reporting." They confirm it or correct it in the form.
2. **CV score** out of 100, with a few top tips.
3. **A nudge to the right tool** (added with the tools, not in 3b) based on their band: Junior users are pointed to Define Your Path ("see where your skills could take you"), Intermediate users to Climb the Ladder, and Senior and Veteran users to Make Your Case.

### CV versions

- Users can keep revising their profile, and each confirmed version is saved so they can compare scores over time.
- Store structured data only, never files: a few KB per version in Firestore, as numbered versions under the user's consumer profile (never the `users` collection, Platform decision 3). Keep the last 10.
- Manual edits are free. Only an AI re-read of a new CV file costs 1 credit (at Base depth).
- Each version keeps the CV score it got, labelled with the version of the scoring rules that made it (see Scores over time under Phase 3).

### Lessons from the first real CV test (CV 20, 3 Dec 2026)

A dry run on Josh's own CV against the six test adverts surfaced these rules. The full answer key is kept locally (see the [CV model test pack](cv-model-test-pack.md), CV 20).

**Reading and stripping**

- **Strip whole links.** Remove every URL, including ones without `https://` (`linkedin.com/in/…`, `github.com/…`, a bare personal domain), not just the name: profile handles often contain the person's name.
- **Use layout-aware PDF extraction.** Two-column CVs mix sidebar text into the experience. Extract with positions (pdf.js text items with x/y) and read each column separately, or detect the sidebar by its x position, before anything goes to the AI.
- **Carry employers across page breaks.** A role with no employer heading inherits the employer above it.
- **Keep empty roles.** A role with only a title and dates still counts towards the timeline, and the confirm form asks the user to add a line about it.

**Matching**

- **Split combined requirements.** "KPI and budget management" becomes two requirements, so half met is never scored as met.
- **Equivalence list for "or similar".** Keep a short list of accepted equivalents (e.g. AWS, Azure, GCP) and mark it possible when the CV shows only a narrow use, so the user confirms.
- **Step-down note.** When the user's band or current title is above the advert's level (a Lead applying for Senior), show a note rather than a lower score.
- **Evidence, not keywords.** Experience in a related role (building e-commerce sites) is possible, not met, for a requirement in a different discipline (running e-commerce marketing).

**CV score tips**

- Older roles without numbers and roles with no description are the most common gaps: tips should point at the specific role.
- Project names without links should prompt "add a link so employers can see it". Links themselves are always stripped; stripping leaves a `[Link]` marker so the read can record that a project had one (see Phase 3).

We strip personal details with rules, then an AI API reads the anonymised CV into structured data. We keep only that data and delete the file.

- Accept Word (.docx) and PDF only
- Extract text: mammoth for Word, pdf.js (`pdfjs-dist`) for PDF, using each text item's x/y position so two-column layouts are read column by column
- Strip personal details before anything leaves our server (see Core engine)
- The AI reads the anonymised text into a fixed format: roles, dates, responsibilities, achievements, skills, education, certifications, projects and languages
- Employer placeholders are swapped back for the real names after the AI returns
- Dates give durations, total years of experience and the experience band
- Delete the uploaded file straight after extraction

**Done when:** a typical CV comes back as structured roles, dates, skills and education, with the file deleted.

## Phase 3: Confirm form and free CV score ✅

We show "Here's what we found. Is this right?" and the user corrects a structured form before scoring. This handles messy two-column layouts and keeps our data clean.

| Section                     | Fields                                                                                                      |
| --------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Profile summary             | Short text                                                                                                  |
| Experience (add multiple)   | Job title, employer, start and end dates, responsibilities, achievements (separate list, encourage numbers) |
| Skills                      | Pill builder                                                                                                |
| Education (add multiple)    | Level, title, grade                                                                                         |
| Certifications and licences | Pill builder (e.g. ACCA, AWS)                                                                               |
| Projects and volunteering   | Title, description, dates                                                                                   |
| Languages                   | Pill builder, optional                                                                                      |

The user can also skip the upload and fill in the form from scratch.

**Free CV score.** A score out of 100, worked out by our rules from the confirmed profile. The AI only reads; it never scores. Decided with Josh on 20 Dec 2026; this replaces the earlier draft of these rules.

**Golden rule:** points come off only for things that would genuinely hurt the user with an employer. A style choice (bullets or prose, layout, wording preferences) earns a tip at most, never a penalty.

**The scoring read.** Every profile, uploaded or typed in, is read once more by the AI before it's scored, the same way for both routes:

- It says which of the job's skills each of the user's skills means (by meaning, not exact words: "Excel" is ESCO's "use spreadsheets software"), whether a skill not on the job's list is still related to the job, which skills are shown in a role or project line rather than only listed, which achievement lines show a clear outcome without a number, and which lines have spelling or grammar mistakes (with the suggested fix).
- It's sent the profile's role and project lines, skills, summary and job titles, never employer names or the user's name, on both routes, whatever was chosen at upload (decided 21 Dec 2026: the score doesn't need them).
- It runs at Base depth, free, when a profile is saved. Answers are cached per skill and job group, so an unchanged skill always maps the same way and doesn't call the AI again.
- **Cap:** 20 scored saves per calendar month per user. Past the cap the profile still saves and keeps its last score, with a note saying when re-scoring comes back. No credits are involved.
- If the AI provider is unavailable, the profile saves straight away and keeps its last score, with a "Try scoring again" button; there's no partial rules-only score (decided 21 Dec 2026).

**Skills checklist (before the score).** When the job has a skills list, the user sees the job's usual skills that aren't on their profile yet and ticks the ones they have. A ticked skill is added to their profile as a listed skill. An unticked one never costs points.

**Areas and weights by experience band** (points out of 100):

| Area         | Junior | Intermediate and Senior | Veteran |
| ------------ | ------ | ----------------------- | ------- |
| Achievements | 20     | 30                      | 35      |
| Completeness | 30     | 20                      | 15      |
| Skills       | 20     | 20                      | 20      |
| Timeline     | 15     | 15                      | 15      |
| Readability  | 15     | 15                      | 15      |

Juniors are judged more on what they've studied and built (education and projects count through Completeness), veterans more on results.

**Achievements.** Roles that show results: numbers, %, £ (found by our rules), or a clear outcome without a number such as "cut waiting times" (flagged by the scoring read). The latest 3 roles carry most of the points; older roles count a little, so an old role without numbers barely matters but still gets a tip. A result with a number scores in full, a clear outcome without one a bit less. A result written among the responsibilities still counts. Tips point at the specific role.

**Skills.** Cohesion with the job, not a checklist, and it only ever adds points:

- Each skill is weighted: core skill for the job (ESCO marks it essential for the role's SOC unit) = 1.0; related skill (the unit's desirable skills, skills from close neighbouring roles at overlap 0.3 or more, or a skill the scoring read judges related though it isn't on the list) = 0.75; unrelated = 0, which adds nothing and takes nothing away.
- Evidence: a skill shown in a role or project counts in full (× 1.0); one only listed, including a ticked checklist skill, counts half (× 0.5), with a tip to show where it was used.
- A weighted total equal to the job's number of core skills = meets expectations (about 65%); about 1.5 times that = full marks. Missing core skills never lose points; they get a tip.
- Example: 6 core skills; user has 4 core shown in roles (4 × 1.0 = 4), plus 6 related others, 4 shown in roles (4 × 0.75 = 3) and 2 only listed (2 × 0.75 × 0.5 = 0.75), = 7.75, about 85%.
- **No usable skills list** (about 50 of the 412 SOC units) or **no matched job group:** the scoring read spots which skills relate to the job (the job title stands in when there's no group), and they're scored against a typical job's number of core skills (the median across units with lists). There's no checklist, and the result says the skills rating is a general one for now. An unmatched job also gets a tip to pick its job group, which brings back the full list and the checklist.
- The essential × 2 / recency formula under the core engine is for job matching only.
- Skill lists that grow from what users claim (a skill joins a job's list once 100 or more people in that job claim it, after review, with privacy wording) are a later change of their own, not 3b.

**Completeness.** The sections an employer expects for the band:

- Everyone: a profile summary, at least one role with a line about it, and skills.
- Junior: also education, and a project or volunteering.
- Intermediate and Senior: also education.
- Veteran: education not expected.
- Certifications and languages are never required.
- A missing section asks "Does this apply to you?"; "No, not relevant" loses nothing and is saved with the profile.

**Timeline.**

- An unexplained gap over 6 months loses points, including a gap running up to today. Adding a career break (dates only, no reason) clears it, and the tip says so.
- A role with no dates loses points as a missing date, with a tip pointing at it; no gaps are guessed around it.
- Roles not listed newest first lose 3 of the 15 points (decided 21 Dec 2026). The tip says out-of-order experience lowers the score and offers "Sort newest first" or "Keep my order".
- Overlapping roles never cost points and never count as out of order (e.g. freelancing alongside a full-time job). Two full-time roles overlapping by more than 3 months get a tip: check the dates, or mark one part-time.

**Readability.** Scored on what we store, the same for both routes (the file is deleted and manual entry never had a layout): words per line and per sentence, summary length, plain wording (a word list of filler and jargon), and consistent person and tense across lines. Bullets and prose score equally if clear. Spelling and grammar mistakes cost 1 point each, up to 4 (decided 21 Dec 2026): the scoring read flags them, each one is pointed out with its suggested fix, UK and US spellings both count as right, and names of tools, products, places and qualifications are never flagged. A flag isn't final: the user can answer "This is correct" on any flagged word or line (industry jargon, an acronym, a name the read didn't know), which gives the point back straight away and is saved with the profile so it isn't flagged again; only genuine mistakes cost points (decided 21 Dec 2026). Answering is our rules recounting, not a new read, so it doesn't use a scored save. For this to work the same on both routes, the CV read (2b) must copy role and project lines exactly as written, mistakes included, rather than tidying them; 3b changes the read prompt to say so. Length is judged by total words, and only clearly excessive length loses points; layout and page count aren't scored.

**Project links.** A project the read saw a link for (the `[Link]` marker), or one the user marks "This has a link on my CV" in the form, gets no link tip. Others get "add a link on your CV so employers can see it". A tip only, never points; the URL is never stored.

**Every point lost** comes with a plain reason and a tip to fix it. The top three tips are the ones worth the most points.

**Results screen (3b).** "Here's how we see you" (e.g. "Data analyst, Intermediate band, strongest in SQL and reporting"), then the score, a bar per area, the reasons and the tips. The band-based nudge to a tool is added with the tools.

**Scores over time.** Only the latest version keeps the full breakdown (areas, reasons, tips and the scoring read). When a newer version is scored, the older one keeps just its score number, labelled with the version of the scoring rules, and the rest is deleted. To see an older version in detail, the user loads it and saves it again, which makes it the latest and uses one of the monthly scored saves. Versions saved before 3b show "Not scored" and are never scored on their own (decided 21 Dec 2026). When the rules change, a note says "We've updated how we score" and the latest version is scored again for free, outside the monthly cap.

**Done when:** a user confirms their CV data and sees a score with clear reasons and tips.

## Core engine: CV interpreter and job match rater

The CV interpreter and job match rater are the heart of the logged-in platform. Climb the Ladder uses them, and so will the recruiter matching later. **AI reads; our rules decide.** The AI turns text into structured data and judges whether each requirement is met. All weights, scores, cut-offs and verdicts are our own deterministic rules.

### Step 1: Strip personal details (before any AI call)

- Regex removes emails, phone numbers, postcodes, addresses and links. A removed link leaves a `[Link]` marker (never the URL), so the read can record that a project had a link; the URL is never stored or sent
- Users choose a display name (username) at sign-up, and the site never asks for their real name. The real name is found in the CV itself: the top-of-CV name line, plus a check on upload ("We found 'Joshua Thompson' at the top of your CV. We'll replace it with your display name") that the user can correct. Before proposing the name, 2a takes off anything after a title separator with spaces around it (`-`, `—`, `|`, so a hyphenated name like Anne-Marie stays whole) and anything after a gap of three or more spaces (raw text from a two-column layout can put a sidebar heading on the name line, e.g. `MEI LIN    CONTACT`), and any post-nominal credentials (e.g. BSc, PGCE, QTS, ACA, MCIOB, RN), so `Daniel Hughes BSc PGCE QTS` proposes "Daniel Hughes" and `Tom Fletcher - Junior Web Developer` proposes "Tom Fletcher": otherwise replacing the name's parts would also wipe those qualifications and job titles from the CV (test pack CVs 5, 7, 8, 10, 11, 16 and 18). That name, and its parts, are then replaced wherever they appear, before the AI step and in everything stored: the AI always sees a fixed token, `[Candidate]`, never the display name (in case a user picked their real name as it), and the results show the display name back. Matching is whole words only, full name first, then its parts, with a guard so a part that's also a common word (Ward, Mark, Black) isn't replaced in "surgical ward" or "CSCS Black Card". Users can add their real name later, only if they want it on PDFs or exports.
- **Employer names: the user chooses.** On upload, alongside the name check, the user picks one of three:
  - **Keep them:** employer names go to the AI as written (the notice says so).
  - **Remove them myself:** they see the text we'll send and delete or edit employer names before anything leaves our server.
  - **Remove them for me:** our rules find employer names and swap them for placeholders ("Employer 1"); rules can miss some (prose-only roles, one-line career summaries), and the option says so.
  - Placeholders are swapped back for the real names after the AI returns.
- Users are told clearly, at upload, what is removed and that the anonymised text is processed by an AI provider

**Agreed user-facing wording (use as written)**

Notice above the upload button:

> **We remove your personal details before an AI reads your CV, and delete the file straight after.** How this works (link to a short explainer with the full detail)

Required consent tickbox:

> I agree to an AI reading my anonymised CV.

Optional tickbox, unticked by default:

> Add my anonymised data to help others check their pay.

Design rules for the optional tickbox: unticked by default, visually separate from the required one, labelled "Optional", and changeable later in account settings. The same optional tickbox also appears wherever pay details are first saved without a CV upload: the profile in 1b and the manual entry form in 3a. Manual entry also shows the required AI tickbox from 3b, worded for a profile (agreed 21 Dec 2026). Nothing a user submits is kept for the shared database unless it's ticked.

Manual entry's required tickbox:

> I agree to an AI reading my career profile, without my name or employers.

The full privacy policy should still be checked by someone qualified.

### Step 2: AI reading

- **CV:** the anonymised text goes into the fixed structured format used by the confirm form (Phase 3)
- **Job:** a pasted or uploaded job ad is split into individual requirement lines, each tagged **required** or **desirable**, and flagged when it asks for a **certification or licence** (e.g. ACCA, a forklift licence), so the verdict's certification cap is applied by rules
- **Match:** for each requirement, the AI returns met, possible or not met, plus the CV line that proves it
- Consistency: a fixed prompt and a fixed output schema. The models can't be forced to repeat themselves exactly, so the pass bar is the rerun bar under AI depth
- Provider must not train on API data; the privacy notice names AI processing

### Step 3: Our scoring rules

**Skills match** (job matching in Climb the Ladder; the free CV score uses its own skills rule, see Phase 3)

- The role's skills come from ESCO for its SOC code (imported in 2c), marked essential or desirable (ESCO's essential and optional skills)
- Essential skills count double; desirable count once
- Evidence weight: only listed as a pill = 0.5; used in a role or project = 1.0; used in one of the last two roles = 1.2
- Skills score = weighted skills held divided by the maximum possible at an evidence weight of 1.0, capped at 100%: the 1.2 recency weight is a bonus that can make up for pill-only skills, never a score above 100%

**Requirements match**

- **Queried points.** When a verdict rests on something the CV claims but that can't be checked or looks inconsistent, the match flags it as queried, with a short reason. For example, CV 22 calls General Mills, a food company, "a fast-growing fintech firm", and every model took that as fintech experience. The result keeps the AI's verdict, but the review highlights the point for the user to confirm, along with the possible lines below (decided 16 Dec 2026).
- **Questions before the score.** Every line the AI marks possible becomes a quick question before any score is shown ("This job asks for month-end close. Have you done it?", Yes / No). The score is built from the answers, so possible never appears in a result.
- Marks per line: met (or answered Yes) = 1; not met (or answered No) = 0. A skipped question counts as 0, and the result says how many are unanswered, e.g. "Answer 2 questions to improve this score."
- Required lines count double. Requirements score = marks on required lines × 2, divided by (number of required lines × 2); each desirable line met adds a bonus of 1 to the top, never counts against the user, and the score is capped at 100%. An advert with no required lines scores on its desirable lines alone.

**Blend**

- With a job ad: 60% requirements, 40% skills
- Job title only, no ad: 100% skills. The result tells the user clearly, e.g. "This score is based on the general skills for this role. Paste a real job advert for a more accurate match against its specific requirements."

**Verdict**

- **Strong match:** 80% or more. **Good match:** 60 to 79%. **Stretch role:** below 60%, shown with what to build.
- **Hard requirements:** a missing required certification or licence (e.g. ACCA) caps the verdict at Good
- **Seniority check:** the user's experience band against the job's level. 8b reads the job's level (Junior, Intermediate, Senior or Veteran) from the advert's title and the years it asks for, and the user sees it and can change it. One set of labels: a **step-down note** when the job is below the user's level, a **step-up note** one level above, and a **big jump warning** two or more levels above (e.g. Junior to Senior). None of them changes the score.

### Step 4: Show the evidence

- Each requirement is shown as met or not met, with the CV line it was matched to (lines settled by a quick question are labelled "You confirmed this" or "Unanswered"), e.g. "Stakeholder management: matched to 'ran weekly updates with directors'"
- The user can confirm, reject or point to a better line
- Corrections are logged to measure accuracy and improve the prompt

### Model choice

Pick the model by testing, not reputation. Run the [CV model test pack](cv-model-test-pack.md) (19 fake CVs plus Josh's real CV, with personal details stripped, and the 6 job adverts) through every candidate tier of each provider, not just the cheapest. Compare extraction accuracy, match accuracy, consistency across reruns, and cost per CV and per match (see Hard stop before 2b).

Candidates (check current names and pricing at test time): OpenAI GPT 5.6 tiers (Josh has named Luna, Terra and Solar), Google Gemini (Neon, Hydrogen, Carbon), and Anthropic's Claude tiers. Decided 16 Dec 2026, after testing Anthropic only: Claude Sonnet 5.5, Opus 5.5 and Fable 5.2 (see Hard stop before 2b). The winning provider supplies all three depths (see AI depth and Hard stop before 2b).

### AI depth

Users choose how strong a model reads or writes for them. Depth changes only how well the AI reads and words things; every score, weight, band, cap, verdict and figure still comes from our rules.

- **Three depths: Base, Deeper and Deepest**, each a model from the provider that wins the model test. Working names only: the labels users see are decided with the wording, and the models are confirmed by Josh after the test.
- **Every AI step offers it:** CV read and re-read, job advert reading and matching (Climb the Ladder), Define Your Path, and Make Your Case personalisation and regeneration.
- **Default in settings, choice each time.** Users set a default depth in account settings and can change it every time they use an AI step. The choice shows each depth's credit cost before they spend anything.
- **Prices.** Base costs what Phase 5 lists. Deeper and Deepest cost more, in whole credits, set from the model test's measured costs and approved by Josh on 16 Dec 2026 (see Phase 5).
- **The free first CV read** is free at any depth, once per user.
- **Consistency holds at every depth:** a fixed prompt and a fixed output schema. The rerun bar for each depth (decided 16 Dec 2026): requirement verdicts the same on at least 95% of reruns, and names, employers and dates never changing between reruns. The models tested can't be forced to repeat themselves exactly (no temperature setting), so 2b's confirm step is where any change is caught. Harness result on 22 CVs: Sonnet and Fable 97.7% of verdicts the same, Opus 95.8%. Counting a role's title, employer and dates (qualification wording and skills may vary), only Fable kept them fixed on all 22 CVs: Sonnet once gave CV 20's Nov 2024 end date as Oct 2024, and Opus worded CV 16's summarised "earlier roles" title two ways. Josh decided on 17 Dec 2026 to keep the bar strict and keep all three models: the report shows the ❌, and 2b's confirm step and queried points are where a slipped date is caught.
- The scoring read (Phase 3) always runs at Base depth, for every profile, and has no depth choice: it only matches skills and spots outcomes, and it's free.

### Needs Josh's input

- [x] Done 16 Dec 2026: the model test was run and Anthropic picked (see Hard stop before 2b)
- [x] Done: wording agreed (see Step 1)

Regex rules strip personal details before any AI call. There is no regex fallback for reading a CV: if the AI provider is unavailable, the read returns an opaque 503 (CODE_STANDARDS §9.4), charges no credits, and offers a retry or manual entry.

## Phase 4: Dashboard ✅

### Design reference: career profile mockup

Use the [career profile mockup](https://claude.ai/artifact/CNBqvug8CmWUBosEf5WDVq) as inspiration for the profile and dashboard screens (the profile view after the confirm form, and the Phase 4 dashboard). It was built from Josh's real CV, so it shows real-looking data. Follow its structure and ideas; match the site's existing styles and components rather than copying its exact colours and fonts.

What to carry over:

- **"Here's how we see you" banner:** one-line summary (title and experience band), "Yes, that's me" and "Edit my profile" buttons, and three headline numbers (CV score, effective years, skills count).
- **Experience timeline:** each role with dates, employer and a short achievement summary. Inline tips sit on the specific role they're about (e.g. "add a figure to show your impact here"), and empty roles are greyed with a prompt.
- **Skills as grouped pills** with a key: filled = shown in a role or project, outlined = listed only.
- **Education, projects, certifications and languages** as small cards, with "add" prompts where something is missing (grade, project links).
- **CV score card:** total out of 100, a bar per area (achievements, skills, completeness, timeline, readability) and the top three tips.
- **Quick questions card:** highlighted, with the open questions from the read (gaps, empty roles) and an "Answer now" button. Josh especially likes this and the tips.
- **Your next move:** the tool recommended for their band is highlighted with its credit cost; the other tools sit below it. Credits balance shown in the header.

If the mockup link can't be opened from the repo, ask Josh to export it (Share, then Export) and add the image to the repo.

The home screen after login: where they stand, what they've done and what to do next.

- **CV score card,** with the top tips to improve it (if a CV is uploaded; otherwise a prompt to upload)
- **Salary position:** their latest Am I Underpaid score against the benchmark
- **Credits balance,** with a buy button
- **History:** every report, path and match they've created, reopenable
- **Metrics:** years of experience, number of skills, score changes over time, salary updates over time
- **Career timeline:** a small preview of their roles
- **My Next Move:** entry to the three tools, with the one that suits their experience promoted first. Routing uses effective years of experience (see Experience band calculation below): Junior (under 3 years) sees Define Your Path first, Intermediate (3 to under 6) sees Climb the Ladder first, and Senior (6 to under 10) and Veteran (10 or more) see Make Your Case first. The seniority band also feeds the negotiation targets and Climb the Ladder matching. All three tools stay available to everyone.
- **Nudges:** "Update your salary" yearly or after a job change
- **Matched jobs placeholder:** space for a future "Show me jobs that match" opt-in (see Related: matched jobs); nothing behind it in this build

### 4a decisions (Josh, 21 Dec 2026)

These replace the list above where they differ. The approved mock-up is `docs/user-login-feature/private/mockups/dashboard.html` (gitignored).

**Order on the page,** top to bottom; on a phone everything stacks in this order:

1. **Greeting and "Here's how we see you":** "Hi, Sam", then the job group and band from the latest career profile (only the band when no role has a job group, as on the score page), and three numbers: CV score, effective years and skills count. Account settings and Sign out stay here. Before a career profile exists, the banner asks them to upload a CV or fill one in instead.
2. **CV score and Your pay,** side by side:
   - **CV score card:** the ring, the change since the previous scored version (e.g. "+6 since Version 2"; left out when there's no earlier score), the single fix worth the most points, and "See your full score". The full breakdown stays on `/account/score`. Before a career profile exists, this card is a prompt to upload a CV or fill one in.
   - **Your pay:** their salary against official figures for their matched job group and area: how far above or below typical pay, and a bar from the lower to the upper quarter with typical pay marked. Official figures only, no live job adverts, worked out on the server from the salary, job group and area already saved on the account (the salary never goes in a URL). A link to the full pay check, which keeps live adverts.
3. **Quick questions,** on its own full-width row: how many are waiting, the first one, and "Answer now", which opens the score page at that question. Answering stays free and uses no scored save. The row is not shown at all when nothing is waiting.
4. **Your profile and Your CVs,** as today but more compact.
5. **Your next move:** only what works today, "Improve your CV score" (or "Get your free CV score" before there's a score) and "Check your pay in full". The tool cards (Define Your Path, Climb the Ladder, Make Your Case) join as each tool ships, ordered by band. One "Jobs that match you" card marked "Coming soon": no tickbox, nothing stored.

**Not in 4a:**

- **Credits:** nothing until 5a (no balance, no buy button).
- **Moved to 4b:** history, metrics over time, the timeline preview and salary nudges.

"No coming soon cards" was a preference, not a rule: one coming-soon card is fine when it saves a layout change later.

### 4b decisions (Josh, 21 Dec 2026)

These replace the 4b items in the list above where they differ. 4a's dashboard stays as it is; 4b adds to it. The mock-ups are `docs/user-login-feature/private/mockups/dashboard-4b.html` (the dashboard) and `progress.html` (the new page), both gitignored.

**Where it goes (revised 22 Dec 2026, to keep the dashboard short):** the dashboard gets only two things. The salary nudge is a slim strip under the banner, shown only when due. After Your next move comes one small **Your progress** card: the two charts in miniature and a "View your progress" button. Everything else lives on a new page, **`/account/progress`**: the two charts, then the career timeline, then the history list. On a phone everything stacks in that order.

1. **Salary history (new data).** Every time the salary is saved (onboarding, settings, or the nudge), the account keeps a dated entry. It's personal data, so the privacy policy gets a line about it, and it's deleted with the account like everything else. People who saved a salary before 4b get one first entry with their current salary, dated when their account was created (the nearest date we hold; there's no "profile completed" date).
2. **Salary nudge.** "Update your salary" shows when either:
   - the salary was last saved 12 or more months ago, or
   - the latest career profile has a different current role than the one they had when they last saved a salary (a new job).

   From the strip they can type a new salary and save, or press "It hasn't changed", which adds a dated entry with the same figure so the yearly clock restarts. A dismiss (×) hides it until the next trigger; the dismissal is kept on the account so it holds on every device. Saving a new salary refreshes Your pay.

3. **Progress page: two small charts.**
   - **CV score over time:** one point per scored version, by version number, using each version's stored score (older versions keep only the number, which is all a chart needs). A rules change is marked where it happened, since scores either side aren't strictly comparable.
   - **Salary over time:** one point per salary entry, by date.

   Each chart needs two points to draw; with one, a short note says it fills in as they update.

4. **Progress page: career timeline.** From the latest career profile: each role (title, employer when kept, dates) on a vertical line, newest first, with career breaks shown in place. A role the latest score flagged (e.g. no results, missing dates) gets a short tip beside it, like the career profile mock-up. "Open career profile" to edit. Before a career profile exists, a prompt to upload a CV or fill it in.
5. **Progress page: history of what they've saved, now.** One list, newest first: each career profile version (with its CV score, or why it has none), each salary update, and each saved CV. Each entry opens where it lives (the score page, settings, the CV). Reports, paths and matches join this same list as each tool ships (5c onwards); 4b doesn't build anything for them yet.

6. **Your progress card on the dashboard (revised 22 Dec 2026).** Small versions of the two charts side by side (stacked on a phone), each with its title ("CV score", "Salary") and the change since the first beside it ("+12 since Version 1", "+£4,000 since Mar 2025"), each point labelled with its figure and with its version or date underneath. No axis scale, rules-change marker or notes: those stay on the progress page. A chart with fewer than two points is left out; with neither, a line says progress builds as they update. The button always opens `/account/progress`.

**Not in 4b:** credits (5a), reports in history (5c onwards), tool cards (6 to 8), the matched-jobs opt-in.

### My Next Move cards

Each option shows its title, a one-line description and its credit cost.

| Card             | Description                                                                                                                      | Credits                                  |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Your CV          | Upload or fill in your CV, see how we read you, and get your free CV score with tips.                                            | Free (1 for an AI re-read at Base depth) |
| Define Your Path | Find the careers your skills and interests point to, and the steps to get there.                                                 | 1                                        |
| Climb the Ladder | See how well you fit a job, internal or elsewhere: your strengths, your gaps and what to brush up on.                            | 1 per job title, 3 per advert            |
| Make Your Case   | Prepare for the big conversation: a pay rise, promotion, interview, review or job offer, with your figures, scripts and replies. | 10                                       |

**Experience band calculation**

- Effective years = years in their current line of work + (years in other work × transfer factor)
- Current line of work = the SOC group or field of their most recent role (or their target role in Climb the Ladder)
- Transfer factor per previous role is set by the skills overlap between that role and the current field, from the skills data: unrelated work = 0.1, up to 0.5 for closely related work
- Part-time roles count at half: each year part-time adds 0.5 years before the transfer factor. Time already covered by another role (e.g. part-time freelancing alongside a full-time job) isn't counted twice. The confirm form shows the result so the user can correct it.
- Bands from effective years: Junior under 3, Intermediate 3 to under 6, Senior 6 to under 10, Veteran 10 or more
- Transferable strengths from other work (e.g. team leadership) still count in the CV score and are shown as strengths
- Example: 1.7 years as a developer plus 8 years in restaurant management at about 0.15 = about 2.9 effective years, so Junior

**Done when:** a logged-in user sees their score, credits, history and metrics, and can reach all three tools.

## Phase 5: Credits and payments ✅

One credit system covers all three tools. No lifetime plan for now. Credits are sold through the Am I Underpaid Stripe account, with its own webhook endpoint and signing secret, separate from Benchmark My Role's (Platform decision 2).

| Bundle      | Price |
| ----------- | ----- |
| 30 credits  | £5    |
| 100 credits | £10   |

Costs below are for the **Base** depth. Deeper and Deepest cost more on every AI step, at prices set after the model test (see AI depth).

| What                                                                              | Credits (Base depth)                                                                                                                |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Free CV overview: first AI read (upload), "we see you as" summary, first CV score | First AI read free, once, at any depth; manual entry and score updates are always free (up to 20 scored saves a month, see Phase 3) |
| AI re-read of an updated CV                                                       | 1                                                                                                                                   |
| Manual edits and saved CV versions                                                | Free                                                                                                                                |
| Define Your Path                                                                  | 1                                                                                                                                   |
| Climb the Ladder: match against a job title                                       | 1                                                                                                                                   |
| Climb the Ladder: match against a pasted job advert (AI read)                     | 3                                                                                                                                   |
| Climb the Ladder: interview prep (one set of practice questions)                  | 3                                                                                                                                   |
| Make Your Case                                                                    | 10                                                                                                                                  |
| First-job-hunt offer (Junior band, once per user)                                 | Free, once, at any depth: their first Climb the Ladder job advert match (normally 3 credits)                                        |

**Deeper and Deepest prices** (decided 16 Dec 2026):

| What                             | Base | Deeper | Deepest |
| -------------------------------- | ---- | ------ | ------- |
| AI re-read of an updated CV      | 1    | 2      | 3       |
| Define Your Path                 | 1    | 2      | 3       |
| Climb the Ladder: job title      | 1    | 2      | 3       |
| Climb the Ladder: job advert     | 3    | 4      | 5       |
| Climb the Ladder: interview prep | 3    | 4      | 5       |
| Make Your Case                   | 10   | 12     | 15      |

Make Your Case isn't measured yet: check its real cost at Deepest once reports exist. Measured costs at Deepest (Fable 5.2, standard prices): about 4p per CV read and 4.5p per job advert match, well inside the 10p a credit earns on the £10 bundle.

Climb the Ladder is priced per item, so users can mix and match: 10 credits gets three adverts and one title, or ten titles. Everything stays in whole credits.

Make Your Case (formerly Negotiation Strategy) covers any big conversation: a pay rise in the same role, pay for extra responsibilities, asking for a promotion, a job interview, an annual review, or negotiating a job offer. It stays at 10 credits as the most AI-heavy report.

**Worst-case margin:** prepaid credits cap the cost. A £10 bundle spent entirely on 10-credit reports costs roughly £1.50 in AI plus about 35p in Stripe fees, leaving about £8 before hosting. Unused credits are pure profit. Confirm with real token costs after the model test, and set the Deeper and Deepest prices so the margin still holds when every credit is spent at Deepest.

**Sign-up promo:** every new user gets 10 free credits when they join, enough for one Make Your Case report, or a mix such as three job advert matches and a Define Your Path. Granted once per verified email, recorded in the credits ledger as a promo grant.

- Prices are set per tool, not per experience band. The only band-based price is the first-job-hunt offer: a one-off pop-up for Junior users (under 3 years), e.g. "First job hunt? Your first job advert match is on us." It nudges them from Define Your Path into Climb the Ladder
- Free: salary search, account, CV upload or manual profile entry, confirm form, CV score, and viewing or comparing saved reports
- Stripe Checkout; credits added by webhook, with a ledger of purchases and spends
- Bundles keep Stripe's fixed fee per transaction (roughly 1.5% + 20p for UK cards, check current rates) to a small share

**Done when:** a user can buy a bundle, see the balance update, and spend credits in any tool.

### 5a decisions (Josh, 22 Dec 2026)

5a is buying credits and seeing them. Spending them is 5b.

- **Stripe:** the Am I Underpaid Stripe account is open (Josh, 22 Dec 2026). 5a uses its own keys, webhook route and signing secret, all in private `runtimeConfig`, never the Benchmark My Role ones.
- **VAT:** not registered. £5 and £10 are the whole price, with no VAT line on receipts. If that changes, VAT gets its own change.
- **Refunds:** at checkout the buyer ticks "I'd like my credits added now, and I understand I can't cancel once I've used any of them." (wording agreed 22 Dec 2026) A bundle with none of its credits spent can be refunded within 14 days of purchase; a refund removes that bundle's credits.
- **Expiry:** credits never expire.
- **Free credits:** 10 credits once, when the email is verified. Accounts that exist before 5a ships get them the first time they open the dashboard after it ships (if verified). Once per email, ever: deleting and re-joining with the same email gets none. To know that after deletion we keep a record per email under a one-way hash (never the address itself), noting that the free credits were given and whether the free CV read was used; the privacy policy says so.
- **The free CV read is once per email too** (Josh, 22 Dec 2026): the same record stops a re-joined account getting a second free AI read. They can still enter their profile by hand and get the free CV score. The first-job-hunt offer will use the same record in Phase 8.
- **Where:** a credits pill in the site header when signed in (as the design reference shows), opening a new `/account/credits` page: the balance as a fuel gauge, the two bundles with Buy buttons, and a list of every purchase, free grant, spend and refund, newest first.
- **Balance gauge** (Josh, 22 Dec 2026): a half-circle gauge. Full is the balance right after the last top-up (or the 10 welcome credits) and it empties as credits are spent. At 10 credits or fewer it turns amber and shows "Running low" with a Top up button.
- **What credits are for** (Josh, 22 Dec 2026): the price list has Base / Deeper / Deepest tabs that switch every price to that depth (the prices above), with one line saying what the depth is. It only changes the list; the depth is still chosen each time a tool is used (5b). The depth names and lines share wording with the CV read's depth choice (2b's placeholders), so they're settled once for both.
- **Bundle saving** (Josh, 22 Dec 2026): the 100-credit bundle shows how much less each credit costs than in the 30-credit bundle (10p against about 16.7p: "40% less per credit"), worked out from the two prices rather than typed in.
- **First-job-hunt offer:** moves to Phase 8, with the Climb the Ladder match it pays for. 5a only keeps the rule in the price list above.
- **Deleting an account with credits left:** the delete screen warns "You have 64 credits. Deleting your account removes them, and they can't be refunded." Then they're gone. Stripe keeps its own payment records.
- **Receipts:** our own branded email through Resend (like the verify and reset emails): what they bought, the price, their new balance and the refund line. Stripe's automatic receipt stays off.
- **Admin:** look up an account by email, see its balance and history, grant goodwill credits with a reason, and refund an unspent bundle. Every change is in the history with who made it.

**Build details (Claude's recommendations, 22 Dec 2026; Josh to confirm):**

- **One ledger, balance from it.** Every purchase, grant, spend and refund is an entry in a ledger under the account; the balance is kept beside it and only ever changed in the same transaction as the entry, so the two can't drift.
- **The webhook adds the credits.** The Checkout success page only shows "Adding your credits…" until the webhook has written them; credits are never added from the browser. Each Stripe event and each Checkout session is recorded once, so a redelivered event can't add credits twice.
- **Refunds from the admin page.** The admin Refund button refunds the payment in Stripe and removes the credits together. A refund made directly in the Stripe dashboard is picked up by the webhook too, so the ledger never misses one.
- **The per-email record uses a keyed hash.** Emails are easy to guess, so a plain hash could be reversed by trying addresses. The record's id is an HMAC of the lower-cased email with a server secret in private `runtimeConfig` (like API keys, CODE_STANDARDS §9.7), and it holds only the two flags and their dates.
- **Live Stripe setup, before the accounts switch goes on** (rollout checklist, not part of the 5a PR): add the live `CONSUMER_STRIPE_SECRET_KEY`, `CONSUMER_STRIPE_WEBHOOK_SECRET` and `CONSUMER_EMAIL_HASH_SECRET` to Vercel production; register the live webhook at `https://www.amiunderpaid.co.uk/api/stripe/consumer-webhook` with API version `2026-03-25.dahlia` (the code's pinned version; the account default differs) (events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded`); confirm Stripe's automatic receipts are off; create the live prices with `scripts/stripe-setup-consumer-credits.ts --execute --live`.
- **A new user isn't "running low"** (Josh, 22 Dec 2026): an untouched 10-of-10 welcome grant shows a full white gauge; amber and Top up appear only once credits have been spent or a top-up has run down to 10 or fewer.
- **No switch of its own** (Josh, 22 Dec 2026): nothing in the accounts feature goes live until every phase is in, so 5a ships complete behind the existing `consumerAccountsEnabled` switch, with no separate buying switch.

### 5b decisions (Josh, 23 Dec 2026)

5b is spending credits. The first paid AI step is the CV read; the tools in Phases 6–8 spend the same way when they're built.

- **What costs:** every AI read of a CV after the free one, at 1 / 2 / 3 credits for Base / Deeper / Deepest. That covers a CV that's never been read and reading an already-read CV again (say, at a stronger depth). The free first read stays free, once per email, at any depth.
- **Free credits go first.** A spend comes out of free credits (welcome and goodwill) before bought ones, so a bundle stays refundable for as long as possible. Once the free ones are used, the oldest bought bundle goes next.
- **Charged only when it works.** The credits come off in the same moment the finished read is saved. A failed read (the AI provider down, a CV that can't be read) takes nothing and offers a retry. Two reads started at once can't spend the same credits.
- **Price on the button.** The Read button shows the cost ("Read with AI · 2 credits") with the balance beside it. One press spends: no extra "are you sure?" step.
- **Not enough credits:** the button is greyed out with "You need 2 credits, you have 1" and a Top up link to the credits page. After buying, checkout brings them back to the CV they were reading, ready to press Read. Depths they can afford stay available.
- **Choosing a depth:** no depth is picked for them until they have a default. When they choose one, a "Make this my default" tickbox sits just before the Read button; ticked, that depth comes pre-picked on every AI step from then on, and they can still change it each time. Settings gets an "AI depth" section showing the default, where they can change it or set it back to "Ask me each time".
- **Spends in History:** each spend is a line in the credits page History with what it was for and the depth (for example "CV read · Deeper · −2").
- **Regenerations (for Phases 6–8):** every paid report includes 2 free regenerations, so 3 versions in total: Define Your Path, each Climb the Ladder match, each interview prep set and Make Your Case. A CV read isn't a report and has none. A regeneration at the same or a weaker depth is free; at a stronger depth it costs only the difference (a Base job advert match regenerated at Deepest costs 5 − 3 = 2 credits).

**Build details (Claude's recommendations, 23 Dec 2026; Josh to confirm):**

- **Spends use the one ledger.** A spend is a ledger entry (`spend`) written in the same transaction as the balance change and the saved read, like every 5a entry, with what it paid for (the saved CV's id and the depth). Free credits are what's left of the balance after every unspent bought bundle's remaining credits; a spend takes from that first, then lowers the oldest bundle's `remainingCredits`, so a bundle with any credits spent stops being refundable (5a's rule).
- **The server works out the price.** The page sends only the depth; the server checks the price from the shared price list and refuses with an opaque error if the balance is short, before any AI call, and again in the saving transaction.
- **Coming back from checkout.** The Top up link carries where to return to (only an `/account/…` path on our own site, checked on the server, never a full URL), and the credits page sends them back there once the credits are in.
- **The default depth** is one field on the account, empty until they choose.

### 5c decisions (Josh, 23 Dec 2026)

5c is the report framework every tool in Phases 6–8 uses: storing a report, its versions, a PDF, a share image, a public link, and where reports are listed. It ships with one real report so it's proven on real data before Phase 6 relies on it: the free **CV score**.

- **The CV score is the first report.** It's free, has no versions and no regenerations (it isn't paid). By default the report shows the score of their current career profile; they can choose to include their past scores (the score over time) as well.
- **Reports look like a dashboard** (Josh, 23 Dec 2026). For the CV score: the score on a gauge with a one-line verdict and the change since their last score; an "at a glance" row (strongest area, the area with most to gain, what the best three fixes are worth); then a card per area, each with its own icon and colour, a Strong / Good / Room to grow label, and a bar split into the points earned and a block per point missed, with what earned points (✓) and what lost them (−n) listed under it. Later reports use the same building blocks (gauge, labelled cards, split bars, icons). The public page and the PDF reuse the gauge, icons and labels; the public page leaves out the reasons, which quote the CV. No comparison with other users' scores: Platform decision 1 keeps user data off the website.
- **Bold or Light, their choice** (Josh, 23 Dec 2026). Bold gives each area card a deep gradient in its own colour with white text, styled like the dashboard header; Light keeps white cards with coloured icons. A Bold / Light switch on the report sets it, remembered on their account so every report opens that way; Bold to start with.
- **Download PDF opens a preview** (Josh, 23 Dec 2026): a panel showing page 1 of the PDF, with the same Bold / Light choice, starting on the style they're viewing; the preview changes as they switch. Light notes it uses less ink if printed.
- **The PDF uses the card style** (Josh, 23 Dec 2026). Two A4 pages: page 1 has the gauge with its verdict and change, the at-a-glance tiles, a row of small area tiles and the three best fixes; page 2, "Where you earned and lost points", has the five area cards with their split bars and ✓ / −n lines, as on screen. Bold uses each area's solid colour (Josh is happy with solid over gradients in the PDF); Light uses white cards with coloured icons. The preview shows both pages and matches the file.
- **The public link shows the latest score** (Josh, 23 Dec 2026): a shared link keeps up as they improve, so an old post at 77 opens a page showing their current score.
- **PDF: a ready file.** "Download PDF" gives a finished, branded PDF file straight away, built on our server, the same on phone and laptop. Each report type has its own designed layout.
- **Real name on PDFs, optional.** Settings gets an optional "Name on your PDFs" field. Filled in, their PDFs carry it (say, to hand a report to a manager); otherwise the display name. It's never on a share image or a public link, and never goes to the AI.
- **Sharing: an image and a public link.** "Share" gives a picture to post or send (using the phone's share sheet where there is one), and they can turn on a public link to a cut-down page anyone with the link can open.
  - **No name by default:** shared images and pages say "A CV scored 78/100" unless they tick "Show my name" when sharing, which shows their display name (never the real name).
  - **What the public page shows:** headline results only, never personal details or pay figures. For the CV score: the total, a bar per area and the date; no tips, no CV details, no job title. Later reports follow the same rule.
  - **It sells the site:** the public page carries a sign-up prompt, along the lines of "Want your CV reviewed? New users get a free CV score" [JOSH_WORDING], linking to sign-up.
  - **It lasts until they turn it off,** delete the report or delete their account.
- **Your reports page.** A new `/account/reports` lists every report, newest first, filterable by tool; each opens its full view with PDF, share and versions. Reports also join Your progress's history list and the dashboard, linking there.
- **Versions: pick a favourite.** A paid report's versions (the first plus up to 2 regenerations) are all kept. They can compare any two side by side and mark one as their favourite, which the list, the PDF and the share link use by default; any other version can still be opened, downloaded or shared.
- **Deleting a report:** allowed, after a warning that the credits it cost don't come back. All its versions, its PDF and its public link go with it. Everything is deleted with the account too.

**Build details (Claude's recommendations, 23 Dec 2026; Josh to confirm):**

- **Stored reports** live in their own collection under the consumer account, each with its tool, versions, the favourite and the sharing settings; the CV score report points at the career profile version it scores rather than copying it.
- **Public links** use a long random id that can't be guessed or counted, and the page is `noindex` and not cached per visitor's sign-in. Turning a link off makes the old address a "this report isn't shared" page; turning it back on makes a new address.
- **PDFs and share images are made when asked for,** from the stored report, not kept as files, so deleting a report leaves nothing behind.
- **Privacy:** the privacy policy covers stored reports, public links (what they show, that anyone with the link can open them) and the optional name on PDFs.

### Idea: referral credits (Josh, 22 Dec 2026), to plan later

A later addition: users earn credits for referring friends, through a personal referral link. Not in 5a. To settle when it's planned:

- **Who gets what** (decided, Josh, 22 Dec 2026): the person who shared the link gets **5 credits** when a friend signs up through it and verifies their email, and **10 more** when that friend makes their first purchase. First purchase only, so at most 15 credits per friend. The friend gets the usual 10 welcome credits, plus a bonus on their own first purchase: **5 extra credits** with the £5 bundle (35 in all) or **10 extra** with the £10 bundle (110 in all).
- **Refunds:** if the friend's first purchase is refunded, decide whether the referrer's 10 credits come back off their balance (they may already be spent). The friend's own bonus goes with the refunded bundle, since a refund needs the bundle unspent.
- **Abuse:** no self-referrals, and once per email using the same keyed-hash record as the welcome credits, so deleting and re-joining can't farm credits. A cap on referrals per user per month.
- **Privacy:** who referred whom is new stored data: a privacy policy line, and it's deleted with either account.
- **The link:** result pages are cached and blind to the query string (Platform decision 4), so the referral code is read after hydration or only on `/account/signup`.

5a's ledger is built so a new kind of credit grant (such as a referral) can be added later without changing the entries already stored.

## Phase 9: Your money and place

The website and the Benchmark My Role API already hold the official data (ONS regional pay by job, private rents, house prices, CPIH inflation, the take-home calculation). Phase 9 puts it to work for a signed-in user: what their pay is worth where they live, what a job advert would really mean for them, and where their job goes furthest. UK only, behind the accounts switch.

Built after Phase 5 and before Phase 6 (Josh, 24 Dec 2026; why: see the note in the phase list above).

### Phase 9 decisions (Josh, 24 Dec 2026)

Mock-up: `docs/user-login-feature/private/mockups/living.html` ("9: Money and place"), 6 screens, checked on desktop and phone. Screens 4 and 5 (9b) updated for the 25 Dec decisions and approved by Josh on 25 Dec 2026.

- **Two places, both regions.** "Where you work" (used for the pay check, as now) and an optional "Where you live" (used for living costs), with an "I live where I work" tick box. Both are picked from the 12 UK regions and nations: no towns. An existing account's saved town becomes its region automatically (the town already resolves to one, e.g. Reading → South East), so the pay check doesn't change. With no home region, living costs use the work region and say so.
- **Take-home settings saved on the account.** Optional student loan plan and pension (% and how it's paid) in settings, editable from the card too. Used everywhere: the dashboard, job adverts, salary pages. Left empty, take-home assumes none and says so.
- **9a: "How far your pay goes".** A dashboard card (after Your pay) with a summary line and four figures, linking to a new page with the full picture:
  - **Take-home** a month.
  - **Rent share:** average rent where you live ÷ your take-home, and what's left after rent.
  - **House price vs pay:** average house price where you live ÷ your salary.
  - **Pay vs prices:** whether your last rise beat inflation (CPIH), from the two latest salaries in Your progress → History. With one salary, it asks for the previous one. If the salary hasn't changed (e.g. "my salary hasn't changed" at the yearly reminder), it says how long since the last rise and how much prices have gone up since, instead of a 0% rise (Josh, 24 Dec 2026).
  - **How each figure is judged:** set against typical pay for your job where you work (ONS), and against a recognised yardstick: the 30% rent guide, lenders' usual 4.5× salary, and inflation. One plain summary line built from rules. No invented overall score or label.
- **9b: job adverts and salary pages.**
  - Signed in with a salary, every advert on the public `/jobs` results shows the same figures in the same order, so cards can be compared at a glance (Josh, 24 Dec 2026: different figures on different cards was confusing):
    - **main figure:** the take-home difference a month, in a green band for more money or red for less, with the salary range beside it;
    - **Pay:** the difference a year, top of the range against your salary (the same sum as the % chip on salary-page job cards);
    - **After rent:** the difference a month left after rent. Under it: "No move: same rent" when the advert is where you live or work, or "If you moved to the North West" when it's neither, counting the rent difference;
    - **Against typical pay:** the top of the range against typical pay in the advert's region for the job that was searched (the same job match the salary page makes, not the user's saved job), with the typical figure under it.
  - **Remote adverts count as no move** (Josh, 25 Dec 2026): After rent shows "No move: same rent", and Against typical pay uses typical pay where you work.
  - A figure we can't work out keeps its row and shows "–" with the reason (e.g. "Can't place this advert in a region" for a place name that doesn't resolve). An advert with no salary gets no comparison and sorts last.
  - No extra charts, tags or badges on the cards.
  - Above the results, a summary: how many adverts pay more than you, the biggest pay rise, and the advert with the most money left after rent. Filters: Pays more, No move (where you live or work, or remote), Worth a move (somewhere else, and leaves more after rent than you have now).
  - **The Exact matches and Similar jobs groups stay** (Josh, 25 Dec 2026). Each group is sorted and filtered the same way, and the summary counts adverts from both.
  - **Sort** (Josh, 25 Dec 2026): Relevance stays first and is the default, followed by most money left after rent, biggest pay rise and newest. Newest needs the advert's date, which the listing data drops today (Reed returns one). Signed out, or with no salary saved, the page looks and sorts as it does today.
  - **"Jobs for you"**, a link in the account, opens a `/jobs` search in the region where you work (Josh, 25 Dec 2026), using the job title you typed (falling back to the matched job's name when none is saved).
  - Public salary pages (`/salary/...`) use your saved salary, take-home settings and home region automatically ("Using your saved salary"), on **every** salary page, not only your own job's (Josh, 25 Dec 2026: "if we are comparing to the user then it needs to be their salary"). The figure fills everything a typed salary fills today (the score, the market comparisons, living costs, the job cards, the negotiation section). A figure typed there is for that visit only. The saved salary is never written into the address bar, so a copied link never carries it.
  - **Job cards on salary pages show the same four figures** as `/jobs` cards when signed in with a salary (Josh, 25 Dec 2026), so an advert looks the same everywhere. The summary, filters and new sorts stay on `/jobs`.
  - **Take-home for an advert** follows the 9a tax rule: Scottish bands when you'd live in Scotland. A no-move advert uses where you live now; a move advert uses the advert's region.
- **9c: "Where your job goes furthest".** A ranked table of regions for your saved job (the job group matched to your profile's title; no "try another job"), reached from the How far your pay goes page. Columns: typical pay, take-home, average rent, left after rent (ranked by this, most first), **Your pay there** (your own take-home minus that region's rent, for someone who could take their job with them; not used for the ranking), and a Jobs link for each region (a `/jobs` search there with the title you typed, as Jobs for you). A summary line above sets it against what you have now ("You have £1,870 a month after rent now. Typical pay for your job leaves more in 6 regions, led by the North East"). Take-home uses your student loan and pension, and Scottish bands for the Scotland row. "You live here" and "You work here" tags mark your regions. No house price column (Josh, 25 Dec 2026: keep it to money left each month). The header row stands out (bold, on the secondary navy `secondary-900`) and stays in view while the table scrolls; on a phone the Region column also stays in view when scrolling sideways (Josh, 25 Dec 2026, mock-up screen 6).
  - **Missing figures (Josh, 25 Dec 2026).** Unlike 9a and 9b, the table never uses the UK-wide figure for a region: a GB region where ONS has no figure for the job, even an estimated one, shows "No figure", unranked at the bottom with its rent. An estimated figure (from the region's average pay, or the wider job group there) is ranked like any other, tagged "Estimated" with the public explorer's reason. **Northern Ireland is left out of the table**: ONS's region-by-job pay (ASHE Table 15) covers Great Britain only, and Northern Ireland's equivalent comes from NISRA, which we don't hold. A user in Northern Ireland still gets their own figures in the summary line.
  - Nothing new is stored, so no privacy policy change; no analytics on the table.
- **Placement:** the card on the dashboard, a new account page for the full picture and the ranking, and Jobs for you linking out to `/jobs`.
- **One style:** the new page and card use the account's one style. Bold or Light stays a choice for reports and PDFs only, not account pages.
- **Releases:** three proposals, 9a, then 9b, then 9c, each a small PR to `main` behind the accounts switch, then Phase 6.

**Checked while planning (24 Dec 2026), for the proposals:**

- The stored CPIH series is only the last 25 months (`CPIH_SERIES_MONTHS` in `server/utils/economicsSync.ts`), so pay vs prices for older salaries needs a longer series. ONS publishes it back to 1988.
- Rents (PIPR) and house prices (UK HPI) already fall back to region level in `server/utils/economics.ts`. A pre-flight should confirm all 12 regions have both.
- Adverts carry only a place name (`locationName`), so the region comes from `resolveUkLocation`, and an advert it can't resolve gets no regional lines.
- Checked for 9b (25 Dec 2026): `/jobs` cards are never given a salary today (`app/pages/jobs/[title]/[country]/[[location]].vue` passes no `user-salary` to `AmICardRole`), so the % chip shows only on salary-page job cards. Region searches already work on `/jobs` (`REED_LOCATION_MAP` maps `south-east` and the other regions). `JobListing` (`shared/utils/market-data.ts`) has no date field; `mapReedJobs` drops the date Reed returns. `/jobs` pages aren't ISR-cached, but salary pages are (`/salary/**` swr), so the saved salary there renders after hydration.
- Salary pages are ISR-cached and blind to the user and the query, so everything personal renders after hydration (CODE_STANDARDS §2).
- Reed adverts stay on the website: their comparisons are worked out there and never reach the API (§9.9).
- The home region, student loan and pension are new personal data: a privacy policy line, cleared on account deletion, and stripped from anything shared.

## Phase 10: US accounts

Decided (Josh, 25 Dec 2026): every part of the account works for UK and US users. This supersedes Platform decision 7. Built after Phase 9 and before Phase 6; to be planned in detail (questions, mock-up, proposals) when it's next.

- **Country comes from location.** The location a user saves decides their country: a UK region means a UK account, a US state means a US account. No separate country choice. The profile's `country` field (stored as `uk` since 1b) follows the location.
- **Each UK source needs its US match** (to verify when planning, per CODE_STANDARDS §10):
  - pay: BLS pay by job and area (already on public US salary pages) for the pay check, typical pay and the CV score's job match, with US job codes beside UK SOC;
  - skills: O*NET (licence CC BY 4.0, checked 18 Dec 2026) beside 2c's ESCO-to-SOC data;
  - take-home: a US calculation (federal income tax, Social Security and Medicare, state income tax);
  - money and place (9a to 9c): US rent, house prices and inflation (CPI), with states as the regions;
  - jobs: US adverts come from Jooble (Reed is UK only); check Jooble's terms for 9b's comparisons and Other roles for you, as was done for Reed.
- **Credits in $, with Stripe Tax switched on** for US sales tax. Which states we must register in is checked with an accountant before it's turned on.
- **Privacy policy:** US state privacy laws (such as California's) as well as UK GDPR.
- **Routing:** amiunderpaid.com stops redirecting `/account/*` to the .co.uk site (`shared/utils/hostRouting.ts`).
- **Until then:** Phase 9 is built UK first, but new code takes the country as an input rather than hard-coding the UK where it can, so US support slots in.

### Phase 10 decisions (Josh, 26 Dec 2026)

- **Five parts, pay first:** 10a to 10e as in the build order. Pay comes first because its data is already held.
- **US places: the 50 states and DC.** Production holds BLS pay for 54 places, by state only (checked 26 Dec 2026: the 50 states, DC, Puerto Rico, Guam and the US Virgin Islands, years 2025 and 2026, in `regional_salary_benchmarks`). The territories are left out: they have their own tax systems, and US rent and house price figures usually don't cover them.
- **Where you work and where you live can be in different countries.** The job group and the pay check come from where you work (a US state means US job codes and BLS figures).
- **Pay currency:** the user saves the currency they're paid in. It defaults to the currency of where they live, and they can change it (someone paid in $ for a job in California while living in the UK). Changed from "where they work" on 26 Dec 2026, during the 10a build: most people are paid in the currency where they live, it's the one money is shown in, and nothing needs converting unless they say so.
- **Who can pay:** sign-up says paid features are only for people who live in the UK or the US (26 Dec 2026). The places stay the UK regions and the US states; there's no "somewhere else" option.
- **Home currency:** money is shown in the currency of where the user lives, because that's what affects them. Pay in another currency is converted at the day's rate worked out from the European Central Bank's euro reference rates, and the user can confirm or correct what their gross comes to.
- **Compare with both places when they're in different countries (Josh, 26 Dec 2026):** someone who lives in the UK and works for a job in California sees how their pay compares with typical pay for the job in California and with typical pay for the same job where they live. They might be well paid for the UK but low for California. Their title is matched to a job group in each country (UK SOC and US SOC), and the profile shows both matches to confirm.
- **Pay check across currencies:** when the pay currency differs from where they work, their pay is converted at today's rate (from European Central Bank figures) and compared with that place's typical pay, saying which rate and date were used.
- **The pay bar shows pay beyond its ends (Josh, 26 Dec 2026):** the end marks sit inside the bar, so pay above the top mark (or below the bottom one) sits past it, with a line saying so. Today's dashboard bar puts the quarters at the very ends, so pay above the upper quarter looks the same as pay at it. Fixed in 10a, as one reusable component built like the site's others (an `AmI` chart component driven by props, with its sums in a tested `shared/utils` function), so it can be changed in one place later.
- **Say where the rate comes from (Josh, 26 Dec 2026):** wherever a converted figure appears, say it's worked out from European Central Bank figures and give its date (the most recent published rate on a weekend or holiday), and list the European Central Bank on the data sources page. The user's own figure always wins: they can correct any converted gross.
- **The user always confirms the salary they receive (Josh, 26 Dec 2026):** a figure from anywhere else, such as a job advert, a conversion or a search, is only a starting value. Someone who gets a job through an advert (including one an employer posts to us) may have negotiated different pay, so nothing saves an advert's pay as their salary without them confirming or correcting it. This applies to every later phase too (Climb the Ladder, adverts posted to us).
- **Salary history:** each entry keeps the currency it was saved in. The chart and growth figures convert older entries into the home currency at the rate on the day each was saved.
- **Take-home uses where you live:** usually where income tax is paid. Double-tax treaties and special cases aren't covered, and take-home says it's an estimate.
- **Own US switch:** a second switch for US accounts. While it's off, amiunderpaid.com keeps sending `/account/*` to the .co.uk site and US places can't be chosen. UK accounts can launch without waiting for Phase 10.
- **Exchange rate source: the European Central Bank, not the Bank of England (Josh, 26 Dec 2026).** The Bank of England's free licence excludes some exchange rate series it takes from third parties (its spot rates may come from LSEG or Bloomberg, and LSEG forbids republishing without consent), so its daily dollar rate isn't clearly ours to show on a commercial site. The ECB lets anyone use its euro reference rates free, citing the ECB and saying when the figures were changed: the pound/dollar rate is worked out from its euro rates, so the site says so. It publishes every working day at about 4pm in Frankfurt, with no key needed (checked 26 Dec 2026).

### 10b decisions (Josh, 27 Dec 2026)

10b brings take-home pay, "How far your pay goes" (9a) and "Where your job goes furthest" (9c) to people who live in the US, and the same figures to public US salary pages. Behind both switches (`consumerAccountsEnabled` and `usAccountsEnabled`) for the account pages; the public salary-page section isn't an account feature.

- **US take-home: federal income tax, Social Security, Medicare and state income tax**, for the 2026 tax year. Federal brackets and the standard deduction come from IRS Rev. Proc. 2025-32 (single $16,100, head of household $24,150); Social Security is 6.2% up to $184,500 (SSA, 2026); Medicare 1.45%, plus 0.9% above $200,000. State income tax for the 50 states and DC is held as one table in `shared/utils`, each state's figures checked against its own revenue department, with the Tax Foundation's 2026 table as a cross-check, and its source page beside it, as the UK rates are.
- **State payroll taxes are included, city and county income taxes aren't.** Disability and family-leave payroll taxes that apply to everyone working in a state (such as California SDI, New Jersey, New York and Washington) are in take-home. City and county income taxes (New York City, Philadelphia, Ohio cities, Maryland counties and others) can't be known from a state, so they're left out, and in states that have them a note says take-home may be lower.
- **Filing status: single unless they choose head of household.** Married filing jointly is left out (it needs a partner's income). Take-home says it's an estimate for that filing status.
- **US take-home settings: a 401(k) % and filing status.** The 401(k) is taken before income tax (federal and state) but not before Social Security and Medicare. Left empty, take-home assumes no 401(k) and single, and says so. Student loans aren't taken from US pay, so there's no US loan setting. Roth 401(k) and health insurance premiums are left out. The settings page shows the settings for where they live (10a hides take-home for US residents; 10b shows the US version).
- **Take-home uses where you live** (Phase 10 decision): their state's income tax, whichever country they work in.
- **US rent and house prices come from the Census Bureau's American Community Survey** (1-year estimates, median gross rent `B25064` and median home value `B25077`), for every state and DC. They're yearly and published about 9 months after the year ends (the 2025 figures were out by 27 Dec 2026), and the page says which year. The home value is what owners think their home is worth, so it's called "typical home value", not a sale price. Querying the Census API needs a free key, registered in `runtimeConfig`. Zillow was considered first (Josh, 27 Dec 2026), but its terms couldn't be confirmed for commercial use: its pages refuse automated reading, and a 2019 version of the research page limited the data to non-commercial use. Written permission from Zillow Research is logged in the backlog.
- **US inflation: the BLS figure for their Census division.** BLS publishes monthly CPI-U for the nine Census divisions (such as Pacific: California, Oregon, Washington, Alaska and Hawaii; series `CUUR0110SA0` for New England through to the Pacific, checked 27 Dec 2026 to run to November 2026). No state has its own figure. The page names the division and its states. Division figures start in December 2017, so a salary saved before then is "too old", like a UK salary older than the CPIH series. The lapse in US funding means October 2025 has no figure for many series; pay vs prices uses the nearest month either side and says so.
- **House price: typical home value ÷ pay, no lender line.** It's shown against their pay and typical pay for their job. US lenders work on monthly payments (about 28% of gross pay), not a salary multiple, so the UK's 4.5× line has no US version.
- **Rent share uses the same 30% guide** as the UK (the usual US "30% of income on rent" rule is the same figure, so the wording can match).
- **"Where your job goes furthest" for US residents ranks the 50 states and DC**, with typical pay from BLS (the US job group matched to their title) and each state's take-home, rent and left after rent. Someone living in the US and working in the UK ranks the US states with their US job group (the home match from 10a), as someone living in the UK and working in the US ranks the UK regions today. A Jobs link goes to the public US jobs search for that state; comparing those adverts with the user's own pay waits for 10d (Jooble).
- **Public US salary pages get the living-costs section**: take-home, rent share, house price and inflation for the state, at typical pay for the role, as UK pages do. Figures come only from the path, never the visitor, so they're safe in the cached page (CODE_STANDARDS §2).
- **A signed-in user's saved salary fills in US salary pages**, as it does UK ones (9b), after hydration only and never in the address bar.
- **Every figure says it's a best estimate (Josh, 27 Dec 2026).** Take-home, rent, house price, inflation and the ranking are best estimates worked out from the named sources' statistics, and the user's own results may differ. The pages say so beside the sources line, in the UK as well as the US: today's UK pages only say "Averages for the whole region, not your street", so 10b adds the same line to them.
- **Money is shown in the home currency** (Phase 10). A US resident paid in pounds sees their figures in dollars, converted as in 10a.
- **Out of scope:** the public API's take-home (`/v1/benchmark`) stays UK only; US job advert comparisons (10d); the CV score (10c); credits in dollars (10e).

### 10c decisions (Josh, 27 Dec 2026)

10c gives US job groups their own skills list, so a US user's CV score, skills checklist and career-profile skill suggestions work the way a UK user's do. Until now a US job group (`usa_job_groups`, 2018 SOC) has no skills, so its CV score uses the general rating. Behind both switches, like the rest of Phase 10.

- **US jobs use the same EU (ESCO v1.2.1) skills as UK jobs, reached through the ESCO–O\*NET link.** O\*NET's own skills list was considered (Josh asked about using it as the base with ESCO for the gaps): it names and rates skills differently, so mixing the two would count the same skill twice under two names, and the saved skill matches, the checklist, the CV score's maths and the later career map would all need a second version. With one list, a cross-border user's skills mean the same thing in both countries, and the overlap between a UK role and a US role (the experience band's transfer factor) works without anything new. O\*NET's named software list (e.g. Salesforce, AWS) could come later as an extra tip, outside the score.
- **The link: the ESCO–O\*NET crosswalk (version 1, Sep 2022, O\*NET-SOC 2019 to ESCO v1.1.0)**, built by the ESCO team with the US Department of Labor: an AI model suggested matches and people checked each one, and the Department of Labor validated the result. Two copies exist (both downloaded 27 Dec 2026 to `~/amiunderpaid-data/onet/`):
  - **ESCO's copy** (`ONET_(Occupations)_0_updated.csv`, 4,253 links): only the checked links, each typed exact, close, narrow, broad or exact-ISCO. **10c uses this one.**
  - **O\*NET's copy** (`ESCO_to_ONET-SOC.xlsx`, 8,627 links): has every link in ESCO's copy plus 3,576 untyped ones (most likely the later, unchecked "related" matches the ESCO team says are lower quality) and 913 links to ISCO groups. It has no match types.
  - The O\*NET-SOC 2019 codes are joined to the 2018 SOC codes used by `usa_job_groups` through O\*NET's own crosswalk (`2019_to_SOC_Crosswalk.xlsx`).
  - 3 of the links point at ESCO occupations that aren't in v1.2.1 and are skipped.
- **Closest matches first.** A US job's skills come from its exact, close and narrow matches. When it has none, its broad matches are used instead. Measured 27 Dec 2026: 711 of the 810 O\*NET-linked job codes get a list from exact, close or narrow matches, and the broad matches fill the other 99. Of the 802 detailed US job groups a user can pick, 763 have a link.
- **No link: borrow from related jobs.** The 39 detailed groups without a link (mostly the "all other" groups such as "Social scientists, all other", and a few the US splits differently), and the wider groups people can also match (e.g. "Software developers and testers"), use the skills shared across the jobs in the same wider US group. If even that gives fewer than 5 core skills, they fall back to today's general rating. This mirrors the UK's fallback to the wider international (ISCO) group.
- **Same rules as the UK.** Each skill is essential or desirable by how many of the job's linked EU occupations list it as essential (the `essentialShare` rule from 2c), and the CV score counts it the same way. Every linked occupation counts equally.
- **Licence (checked 27 Dec 2026).** ESCO's copy falls under the ESCO reuse terms already used for 2c (the Commission's 2011 reuse decision: any purpose, at no cost, with credit and a note of changes), and every link in it is also in O\*NET's copy, which is CC BY 4.0. The data sources page credits ESCO and O\*NET (USDOL/ETA, with O\*NET's "edits or additions" wording) and says we mapped the link onto US job groups.
- **Out of scope:** O\*NET's own skills and software lists; O\*NET Job Zones (the ladder's preparation level, Phase 8); Jooble job adverts (10d); credits in dollars (10e).

### 10d decisions (Josh, 28 Dec 2026)

10d brings 9b to US users: Jooble's US job adverts compared with the user's own situation, "Jobs for you", and US salary pages that use the saved salary. Behind both switches, like the rest of Phase 10.

- **Jooble stays off the pay side, like Reed.** Our figures beside an advert are fine, because they only compare the advert with the user and don't use its data for money (Josh, 28 Dec 2026). Nothing under `/account` calls Reed or Jooble. Typical pay, the pay check and every figure on the account come from official BLS data only (`includeLive: false`). Jooble adverts appear only as adverts, with our figures beside them.
- **Jooble's terms.** Its help pages say API use must follow the "Jooble API Terms of Use", but that document isn't published anywhere we could find (checked 28 Dec 2026: `jooble.org/api/about`, the REST API help articles and `jooble.org/info/terms`). The API page says partners may "post the results on your website in your own design", and Josh decided that is what we go on. Nothing public asks for attribution or limits caching. The free key allows 100 requests a day for one country, and comparisons cost no Jooble calls, because the browser sends the adverts already on the page.
- **What 10d covers, as 9b does for the UK:**
  - the four figures on each advert with a salary (pay rise, take-home each month, left after rent, against typical pay for the searched job in the advert's state);
  - the "Compared with you" summary, filters and sorts on `/jobs/.../usa/...`;
  - the same cards in the job carousel on `/salary/.../usa/...`;
  - "Jobs for you" on the dashboard and How far your pay goes for US users;
  - US salary pages using the saved salary after hydration, never in the URL;
  - a US line in the privacy policy.
- **Placing an advert.** Measured 28 Dec 2026 on 485 cached Jooble adverts: 92% name a "City, ST" place, so the two-letter state gives the state. State names and "Washington DC" are placed too. "United States" can't be placed, the way "United Kingdom" isn't; "Remote" counts as remote. 43% of the adverts have a salary.
- **Typical pay** is BLS for the searched US job group in the advert's state, or the US-wide figure where the state has none (as the UK uses the UK-wide ASHE figure).
- **Adverts in the other country count as a move.** A UK resident looking at US adverts, or a US resident looking at UK ones, gets the comparisons as if they moved there: that country's take-home and that state's or region's rent. Money is shown in the user's home currency, and the advert's pay converts at today's ECB rate, named with its date, as the pay check does.
- **Hourly pay is compared as full-time yearly pay (40 hours a week, 2,080 hours a year), and the card says so**, e.g. "From $25 an hour, full-time". 53 of the 207 cached adverts with a salary are hourly.
- **Fix: weekly pay.** `parseJoobleSalary` (`server/utils/jooble.ts`) turns monthly and hourly pay into yearly pay, but not weekly pay, so "$2,946.43 per week" is read as $2,946 a year (8 of the 207 cached salaried adverts). 10d multiplies weekly pay by 52. The fix also corrects the public US jobs pages.
- **No mock-up:** the US cards are 9b's (`docs/user-login-feature/private/mockups/living.html`, Screen 4) plus the hourly note and the exchange-rate line.
- **Out of scope:** adding an advert by hand on the account (logged in BACKLOG for after Phase 10); Other roles for you (after 6a); credits in dollars (10e); a higher Jooble limit (100 a day today; raise it with Jooble support before US go-live if the US jobs pages run out).

### 10e decisions (Josh, 28 Dec 2026)

10e, the last part of Phase 10: credits sold in dollars to people who live in the US, with sales tax built in but switched off. Behind both switches, like the rest of Phase 10. These replace "Credits in $, with Stripe Tax switched on" in the Phase 10 list where they differ.

- **US prices: $6.99 for 30 credits and $12.99 for 100** (Josh). The usual US price endings, close to the UK's £5 and £10 at today's rate (about $1.27 to the pound). The 100 bundle saves 44% a credit, against 40% in the UK. The UK prices don't change.
- **The currency follows where they live**, as every other figure on the account does: living in the US means dollars, living in the UK means pounds, on either site. Someone living in the UK and working in the US pays in pounds, and the reverse in dollars.
- **Credits are credits.** A balance carries across a move with no conversion; only new purchases change currency. A refund goes back in the currency paid. The 14-day refund of an unused bundle, and the tickbox, are the same for US buyers.
- **Sales tax goes on top of the price, said upfront** (Josh: "I don't like to say an amount but then charge more", but adding it is the US norm, as shops and app stores do). When tax is on, the credits page shows "$6.99 + sales tax where it applies" and Stripe's checkout shows the exact total before paying, so nothing is a surprise. US prices are tax-exclusive; UK prices are unchanged and carry no tax (not VAT-registered, 5a).
- **Sales tax is built but switched off at launch** (Josh: "since we are at $0 I think it makes sense to hold tax for now"). A separate switch turns on Stripe Tax for US checkouts. Off: no billing address is asked for and no tax note is shown. On: checkout asks for what the tax needs (usually country and ZIP code), the page shows the note, receipts show a tax line, and the privacy policy says the billing address is used for sales tax. Turning it on needs no code change: register the state in Stripe, then flip the switch.
- **Before the tax switch goes on, the accountant checks** which states to register in. Facts checked 28 Dec 2026 (to confirm with the accountant, not advice): most states require registration only once sales into them pass a level, commonly $100,000 a year; Stripe Tax tracks those levels; with no registrations Stripe charges $0 tax and no Stripe Tax fee; Stripe Tax costs 0.5% only on sales in states where we're registered (Checkout, no-code pricing); California starts taxing software as a service from 1 January 2027. The tax code is "Software as a service, personal use" (`txcd_10103000`), Stripe's code for AI-powered software for consumers and already the account's default.
- **Stripe fees on US cards (for the record, not a 10e decision):** a UK Stripe account pays about 3.15% + 20p on a US card plus 2% to convert dollars to pounds (Stripe UK pricing, checked 28 Dec 2026), so about 48p on $6.99 and 73p on $12.99, against about 28p on a UK £5 sale.
- **Before the tax switch goes on, test a taxed sale in the sandbox:** add a test state registration in the Stripe sandbox, buy a US bundle, check the tax on checkout, the receipt and the history, then refund it and check Stripe Tax shows the tax reversed. Stripe's docs (checked 28 Dec 2026) confirm automatic tax reversal on refunds for PaymentIntent integrations but don't say so plainly for Checkout, and the sandbox has no registrations, so 10e's own tests can only mock a non-zero tax.
- **Receipts, the credits history and the admin page** show each purchase in the currency it was paid in, with a tax line when tax was charged.
- **Checked 28 Dec 2026:** production holds no credit ledger entries, Stripe events or consumer accounts, so the stored purchase fields can change shape with nothing to migrate. The Stripe sandbox has the two GBP prices only (no USD prices) and Stripe Tax set up with a UK head office and no registrations.
- **No mock-up:** the 5a credits page (`docs/user-login-feature/private/mockups/credits.html`) with dollar prices and the tax note.
- **Out of scope:** registering for sales tax anywhere, or filing returns (Josh, with the accountant); VAT (5a); a US bank account or holding dollars in Stripe; changing the UK prices.

## My Next Move: shared rules

All three tools run the same way: numbers are calculated, advice is picked by rules from a hand-written library, and AI only polishes the wording. Each produces an on-screen report, a PDF and a shareable version.

## Phase 6: Define Your Path

For people starting out, or anyone wanting to change direction: "Let us show you your career path based on your CV."

- Inputs: confirmed CV data plus interests, and what they learned at school, college or university
- An interactive web of SOC job titles linked by skills, showing the path they've taken and the avenues their skills could open
- Skills to learn or improve, and stepping-stone roles
- Save several paths and compare them for free
- Affiliate links to relevant courses

**Done when:** a user spends a credit and gets an interactive path, a PDF and a shareable image.

### Phase 6 decisions (Josh, 28 Dec 2026)

The overview for all of Phase 6. Each sub-phase still gets its own detailed plan (questions, data checks, mock-up, prompt) just before it's built. These replace the list above where they differ.

- **The whole tree, rated.** Define Your Path shows the whole tree of jobs a user's skills could take them to, not a few hand-picked suggestions. Each path is rated for how strong it is for them.
- **The rating is skills fit and pay.** Mostly how well their skills already match each step (fewer gaps rate stronger), plus whether pay rises along the way, from official pay figures (ASHE, BLS) for their country and area. Reed and Jooble data never feed it (CODE_STANDARDS §9.9; adverts are for comparing only).
- **Free: the top 5 paths, the rest blurred** (Josh, 28 Dec 2026, replacing "the overview is free"). The web shows their 5 strongest paths, each up to three moves on from their job, with ratings. Every other path shows blurred. It's built from our own data with no AI, so it's instant. The job-to-job links and everything else the tree needs are worked out when the data is imported, never on a request (CODE_STANDARDS §7: data loads instantly).
- **Blurred paths are never sent to the browser before they pay.** What's blurred is placeholder shapes, not real jobs under a blur, so the locked paths can't be read with the browser's developer tools.
- **1 credit unlocks everything in the tree** (Josh, replacing "1, 2 or 3 credits by AI depth, per path"). One flat credit, with no depth choice, because there's little AI in it. It unlocks:
  - all the blurred paths and the filters;
  - the detail on any path: more moves beyond the first three, their own skill gaps from their CV, and short steps;
  - comparing paths (free and unlimited once unlocked: see 6e decisions, 1 Jan 2027).
  - It's saved as one report in the 5c framework (PDF, share image, public link, versions).
- **What costs another credit:**
  - **Changing the filters:** the first 2 changes are free (5b's two free regenerations, reused), and each new set of filters after that costs 1 credit;
  - ~~**A 6th comparison:** 1 credit buys 5 comparisons, and each further 5 costs 1 credit.~~ Replaced by the 6e decisions (1 Jan 2027): comparing is free once unlocked, and a detailed AI comparison costs 1 credit.
- **Starting point.** Someone in work starts from their current job. Someone with no job yet (a student or school leaver) starts from the first jobs their CV skills, studies and interests fit best, and the tree branches out from those.
- **Narrowing is optional filters by the tree** (part of the paid tree), offered when it's crowded. These are a few quick choices, such as managing people or not, open to retraining, or keeping the same pay or more. Each one hides paths that don't fit, straight away, and can be undone. They filter and don't change the ratings. No AI.
- **The interactive visual:** drag and zoom around the whole web, select a path to go into its detail, and compare it with another path to see the difference (5 comparisons per credit, above).
- **On phones:** the same web on every screen, plus a "show as list" switch giving the paths as a ranked list, strongest first. The list also serves screen readers.
- **Both countries from the start** (Phase 10): UK jobs (SOC 2020, ASHE pay) and US jobs (SOC 2018, BLS pay), from the skills data 2c and 10c already hold.
- **Other roles for you (6a+) stays separate and free:** roles whose skills overlap theirs, each with ordinary Reed search results. Define Your Path never shows or uses adverts.
- **Build order (confirmed by Josh, 28 Dec 2026):**
  - 6a: job-to-job links, precomputed at import;
  - 6a+: Other roles for you;
  - 6b: the tree and its ratings, from a current job or from skills, with the free top 5;
  - 6c: the interactive web, the list view and the filters;
  - 6d: the 1-credit unlock: all paths, path detail, the report;
  - 6e: compare two paths (free once unlocked, a 1-credit AI comparison on top);
  - 6f: affiliate course slots, still blocked on the first partners.
- **Done when (replaces the line above):** a user sees their top 5 paths for free, spends 1 credit to unlock the whole tree and its detail, and gets it as a report with a PDF and a shareable image.

### 6a decisions (Josh, 28 Dec 2026)

6a links every UK and US job to the jobs its skills could take someone to, worked out when the skills data is imported. Nothing on screen yet: 6a+ and 6b are the first to use the links.

- **Each job keeps its closest jobs, with a floor** (Josh). Up to about 10 jobs, each sharing at least a little (overlap 0.1 or more, the same weighted overlap the CV score uses). Weak links stay in and rate as weak paths.
- **Why not one fixed level.** Measured 28 Dec 2026 on production `uk_soc_skills` (411 usable jobs) and `usa_soc_skills` (1,084):
  - at the CV score's "closely related" level (0.3), 240 UK jobs and 198 US jobs have no link at all;
  - at 0.15, 53 UK jobs still have none, and busy US jobs have over 60 links.
- **What the chosen rule gives** (closest 10 at 0.1 or more):
  - 23 UK and 20 US jobs have no link at all (e.g. clergy, medical radiographers, farmers);
  - the median job has 7 links in the UK and 10 in the US;
  - a 3-move tree reaches a median of 36 jobs in the UK (9 to 67 for the middle 80%) and 51 in the US (22 to 93).
- **Links go every way, up, sideways and down in pay** (Josh). Each link carries the pay change, so 6b's rating rewards moves that pay more, and the "same pay or more" filter (6c) can hide the rest. A career change that starts on less pay is still shown.
- **Pay comes from official figures only:** ASHE for the UK, BLS for the US, as typical pay already does. Never Reed or Jooble.
- **Found while checking, for the proposal to settle:**
  - US jobs have no skill level (`skillLevel` is 0 on all 1,111), so "moving up" can't come from skill level there; UK jobs have levels 1 to 4;
  - the US list holds umbrella groups (e.g. "Computer Occupations", "Software and Web Developers, Programmers, and Testers") beside the detailed jobs, and they link strongly to their own sub-jobs;
  - what a user whose job has no links sees is 6b's to decide, but 6a should say whether those jobs get a fallback.
- **No mock-up:** nothing on screen.

### Idea: other roles for you (Josh, 25 Dec 2026), built after 6a

A user who says they're interested in other roles sees roles their skills and experience fit, and live adverts for each. **Free:** Reed listings can't be charged for (Reed's terms allow its data only in the website's own job and search results, CODE_STANDARDS §9.9). Only reading adverts a user posts to us directly (8a/8b) is paid.

- **Roles, not adverts, are matched.** Roles are ranked by how much their skills overlap the user's confirmed CV skills (2c's skills data and 6a's skill links, the same overlap score as the experience band's transfer factor), suited to their experience. Each role then runs an ordinary Reed search for its title, shown as normal search results. No new kind of Reed search.
- **Not in scope without a terms check:** scoring individual Reed adverts against the user's skills. Search results carry only a description snippet, sending Reed adverts to the AI provider costs money on a free feature, and storing anything derived from them may go beyond showing search results.
- **To settle when it's planned:** where the "interested in other roles" choice lives (profile or dashboard), how many roles are shown (each one is a Reed search from the shared budget in `server/utils/providerQuota.ts`, so a small cap such as 3 to 5, reusing cached searches), whether 9b's four figures appear on its cards (they should, as the same card), and how it leads into Define Your Path (the paid full paths, skill gaps and stepping stones) without giving it away.

### 6a+ decisions (Josh, 28 Dec 2026)

Other roles for you: a free dashboard card of roles the user's skills fit, each linking to ordinary job results. It replaces the "To settle when it's planned" list above.

- **Everyone sees it, on the dashboard** (Josh). A card for anyone whose profile has a matched job group, in both countries. Nothing to switch on and nothing new stored about the user.
- **No provider calls from the account.** Each role links to an ordinary `/jobs` search for that role's title in the region where they work, built the same way "Jobs for you" is (`buildConsumerJobsRoute`). The search runs only if they click, on the public jobs page, with its usual cache and the shared Reed caps. So 6a+ costs no Reed or Jooble calls of its own, and keeps to the rule that nothing under `/account` calls them.
- **Roles are real job titles, not groups** (Josh, 28 Dec 2026: "groups are only for categorising the roles and pay for the groups until we get data for individual role pay"). From the groups 6a links to their job, pick the 5 job titles whose own skills best match their CV. Two titles can come from the same group. Each title shows its group's pay, with the group named small as its category.
  - **UK titles:** the ONS coding index (the 29,239 titles in `job_titles`), shown the right way round ("Analyst, business" becomes "Business analyst"), leaving out entries that aren't job titles (e.g. the civil service grades "A1", "A2"). Each title's skills come from the ESCO occupation 2c matched it to by meaning.
  - **US titles:** BLS's official [2018 SOC Direct Match Title File](https://www.bls.gov/soc/2018/) (public domain; each title belongs to one detailed SOC code), a new download into `~/amiunderpaid-data/bls`. Its titles get skills the same way, matched by meaning to ESCO occupations with 2c's matcher. A source table of its own, so its own collection (CODE_STANDARDS §7).
  - **Worked out at import, never on a request** (CODE_STANDARDS §7): each group's titles with their skills, collapsed where titles share an ESCO occupation, stored with the group's skills. A request reads the user's group and its 10 linked groups (cached) and ranks their titles.
  - **With no scored CV,** titles are ranked by how well they match the user's own job group's skills.
- **Which groups:** the 10 groups 6a links to their job (`getSocLinks`, one cached read).
- **Show 5 roles** (the same number as Define Your Path's free top 5).
- **Each role shows** (Josh), each in its own panel (Josh, mock-up review: thin lines didn't separate them enough):
  - its job title, with its group named small underneath as the category;
  - typical pay for that role where they work (official ASHE or BLS, the same figure as typical pay elsewhere in the account);
  - how it compares with their own salary, e.g. "£5,100 more than you";
  - how many of their skills it uses, e.g. "uses 6 of your skills" (only with a scored CV);
  - a link to its jobs.
  - Pay is never taken from adverts.
- **No matched job group:** no card. A job with no links (24 UK, 59 US) shows a short line pointing to Define Your Path once it ships.
- **Leads into Define Your Path:** once 6b ships, the card links to the tree ("See where these roles lead"). Until then, no link.
- **Cached pages are untouched:** the card is on the signed-in dashboard only.
- **Kept as its own card, not folded into the paths** (Josh): a quick "roles you could apply for now" card that people see without opening anything, which points into the paths once 6b ships.
- **Placement:** under "Your next move" on the dashboard. The "Jobs that match you" coming-soon card is the later recruiter feature and stays as it is.
- **Groups as branches, for Define Your Path later** (Josh): because each title knows its group, the paths can offer a choice between a similar move (other titles in their own group or a close one) and a bigger career change (titles in groups further away). Not part of 6a+; to plan with 6b and 6c.
- **Mock-up:** [6a+ Other roles for you](https://claude.ai/artifact/35QDhcQWVnvqideKuJHcsx) (four screens: UK with a CV score, no CV score yet, a job with no close roles, a US user).

### 6b decisions (Josh, 29 Dec 2026)

The tree and its ratings, with the free top 5. These replace the 6b line in the Phase 6 decisions where they differ.

- **A path is a route** (Josh). Different routes to the same job are different paths, because there are fewer jobs at the top and more at entry and intermediate level, so routes funnel up. Measured on the 28 Dec 2026 data:
  - within 3 moves, the median job reaches 37 jobs in the UK and 48 in the US;
  - it gets there by about 440 routes in the UK and 760 in the US.
- **At most 2 of the free 5 end at the same job** (Josh). So the free 5 always show at least 3 different end jobs. The other routes to a job are in the unlocked tree.
- **6b shows the ranked list** (Josh). The 5 strongest paths come first, each with its moves as steps (job → job → job), its pay and its rating, then the blurred rest. The layout is under "The list's layout" below. 6c adds the interactive web and the switch between the two, reusing this list as its "show as list" view.
- **Each step is a real job title with its group small underneath** (Josh), as in Other roles for you. The links and the pay stay the group's.
- **The free tree comes from their saved job, not their CV** (Josh). Paths and ratings are worked out at import, so the page is instant and the same for everyone in that job. Their own skill gaps from their CV come with the paid path detail in 6d.
- **The rating is a word label** (Josh): Strong, Good or Possible, with a short reason line such as "skills carry over well · pay up 64%".
  - It's mostly how well skills carry over at each move, plus how pay changes (Phase 6 decisions).
  - The data checks favour judging a route by its weakest move, so a route of good moves can beat a weak single one, with the fewest moves winning a tie. An earlier draft that multiplied the moves together gave odd routes, like chef → hotel manager → hairdressing → consultancy director.
  - The proposal settles the exact weighting and the label cut-offs, and prints sample paths for review.
- **Pay on screen is where they work; the rating uses national pay.** Each step shows its group's typical pay where they work (ASHE or BLS, as elsewhere in the account). The rating uses the national pay stored at import, so it can be worked out in advance.
- **The blurred rest, before 6d** (Josh): blurred placeholder rows and the count ("34 more paths"), with an "Unlock all paths – coming soon" note and no button. 6d swaps in the 1-credit button. Only the free 5 and the count reach the browser.
- **A job with no links** (24 UK, 59 US; Josh):
  - an honest note that their job's skills are too specialised to map yet, and that skills are added to jobs over time;
  - a link to keep their CV skills up to date, worded so it doesn't promise paths today: it improves their CV score now and helps us map their job later;
  - no tree and no unlock.
- **Someone with no job yet comes later, in its own change** (Josh). Today a profile can't be saved without a job and salary, so 6b covers every account. A later change adds a "not working yet" profile option together with the start-from-skills tree.
- **Where it lives:**
  - a `/account/paths` page;
  - a "Define Your Path" card in "Your next move" on the dashboard;
  - a "See where these roles lead" link on the Other roles card (6a+ decisions).
  - The account section's own switch covers it.
- **Both countries**, from the links 6a stores. US umbrella groups are never a step, as with the links.
- **Found while checking, for the proposal to settle:**
  - **Drop a route that pays less at the end than at a step on the way.** Someone would stop earlier, so the route adds nothing. An example from the data is nurse → nurse anaesthetist ($237k) → physician assistant ($136k).
  - **Never drop a route for a dip on the way (Josh, 29 Dec 2026).** A route through a much lower-paid job (more than 20% below their pay now, e.g. nurse → nursing assistant → …) is ranked lower so it rarely makes the free 5, but it stays in the tree and the locked count. Dropping them would have left US software developers and nurses 13 paths each. 6c adds a filter for the biggest pay cut they'd take on the way (10/20/30/40%), and it could also live on their profile.
  - **Choose each group's display title with care.** Use the title most like the group's own name, not simply the first title stored. The first stored title can be niche, e.g. "Pediatric Physician Assistant" standing for all physician assistants. Their own job's step shows their saved job title.
  - **Show the locked count as routes and end jobs**, e.g. "780 more paths, to 34 different jobs". With routes as paths the count runs into the hundreds, which 6c's filters will need to narrow.
- **Steps are shaded by pay (Josh, 29 Dec 2026).** Each step gets a darker primary the more it pays, from their own pay (plain) up to the best-paid job among their free paths (darkest), so the climb shows however low or high they start. A step at the same pay or less stays plain. Shading goes by pay, not seniority, because US jobs have no skill level. Every step still shows its pay figure, so colour is never the only signal. A small key sits above the list. 6c can shade the web's nodes the same way.
- **The list's layout (Josh, 29 Dec 2026).** Clean and easy to scan, because the list is also 6c's "show as list" view. A carousel was tried and dropped: it hid steps behind a swipe and made paths harder to compare.
  - **One compact row per path:** the rating and number of moves, the route in one line with the end job in bold, the end job's typical pay and the gain on the right, and small markers shaded by pay. All five rows fit on one phone screen.
  - **A route of more than 3 moves is shortened in its row** to the first move, "+N more" and the end job. Free paths stop at 3 moves; longer ones can come with the paid detail (6d).
  - **Tap a row to open it in place** (the CSS grid technique, CODE_STANDARDS §5). One row is open at a time, and the first starts open. The row is a button with `aria-expanded`.
  - **Opened, the route starts from their own job** ("you now", their pay), then each step with its move number, title, group, typical pay and the change on the step before, with arrows between. Steps run left to right on desktop, with a narrow "you now" box, and top to bottom on a phone.
  - Motion is off for people who ask for reduced motion.
- **Mock-up:** [6b Define Your Path](https://claude.ai/artifact/Rsd7KMFPZuRWWPWXPnyyzo). It has six screens:
  - a UK user's paths;
  - a US user's paths;
  - the dropped carousel, kept to compare;
  - a job with no paths yet;
  - where it's reached from the dashboard;
  - a longer five-move path.

### 6c decisions (Josh, 29 Dec 2026)

The interactive web and the switch between the web and the list. These replace the 6c line in the Phase 6 decisions where they differ.

- **Planned in detail** (Josh): questions, data checks, a mock-up, then the prompt.
- **The filters move to 6d** (Josh). They only make sense over the whole tree, and the whole tree stays locked until the 1-credit unlock. So 6c ships the web and the web/list switch over the free 5, with the locked rest shown as blurred placeholders, and 6d adds the unlock, the whole tree and the filters together.
- **The whole tree is small enough to store** (measured on the 29 Dec 2026 data, after #248):
  - UK: 388 jobs with paths, a median of 171 routes (90% under 362, at most 570) to a median of 25 end jobs (at most 67);
  - US: 1,052 jobs, a median of 263 routes (90% under 398, at most 555) to a median of 28 end jobs (at most 77);
  - stored compactly (each route's job codes, score and pay change), a job's whole tree is a median of 6 KB UK and 12 KB US, at most 25 KB, so it fits on the job's own doc (largest docs today: 200 KB UK, 91 KB US; the limit is 900 KiB). That's for 6d: 6c still reads only the free 5.
  - Most routes pay the same or more at the end: a median of 75% of a job's routes in the UK and 87% in the US, so the "same pay or more" filter (6d) will still leave plenty.

- **Columns by move** (Josh). "You now" first, then a column for move 1, move 2 and move 3. Left to right on desktop, top to bottom on a phone, as the list's opened steps run. A job reached by two routes at the same move is drawn once. Each job is a box with its title, its group small underneath and its typical pay where they work, shaded by pay as in the list. The free 5 never need more than 12 boxes (UK and US).
- **Tap a job to see its routes** (Josh). Tapping a box highlights every free route through it and fades the rest. Under the web, those routes show as the list's rows, the first opened. Tapping "You now" or empty space clears it. Comparing two paths is 6e.
- **The locked rest as blurred ghost boxes** (Josh). A few blurred placeholder boxes and faint lines in each move column after the real ones, with the count on top ("780 more paths, to 34 different jobs") and "Unlock all paths – coming soon". As in the list, nothing real is sent: only the free 5 and the counts.
- **Both views on every screen, the web first** (Josh: "the drag ability will be easier [on mobile] than on desktop and the user can pinch and expand to zoom"). A web/list switch on every screen, and their last choice is remembered on this device (a choice they made, so no consent needed, CODE_STANDARDS §9.8; the privacy policy lists it). The list stays the screen-reader view.
- **Moving and zooming** (Josh). Phones: drag to move, pinch to zoom. Desktop: drag with the mouse, zoom in/out and "fit" buttons, and trackpad pinch or Ctrl+scroll; a plain mouse scroll still scrolls the page. It opens fitted to the screen. Motion is off for people who ask for reduced motion.
- **Close moves and bigger changes** (Josh, from his 6a+ idea). Lines are soft curves, leaving and entering each box level (sideways on desktop, downward on a phone), not straight or angled (Josh: "to feel more comfortable"). A solid line for a close move (the move's skills overlap is 0.30 or more, the list's "skills carry over well") and a dashed line for a bigger change, with a small key. Nothing new is worked out: each step already has its overlap. The list's opened steps get the same words. On the free 5, 26% of UK moves and 53% of US moves are close; 85 UK and 77 US jobs have only bigger changes.

- **Built with Vue Flow, suggested** (Josh pointed to [vueflow.dev](https://vueflow.dev/) as inspiration, "you don't have to use it"). `@vue-flow/core` (MIT, 1.48.2, updated December 2026, Vue 3) with `@vue-flow/controls` gives dragging, pinch zoom, the zoom and fit buttons, custom job boxes and dashed lines, so none of that is hand-written. Boxes are placed by our own column layout (no auto-layout), the web moves as a whole (single boxes don't drag), and scroll-wheel zoom stays off so the page scrolls. It renders in the browser only (`<ClientOnly>`), which is fine on the uncached account pages. The proposal confirms it (bundle size, keyboard access, reduced motion) before relying on it.

- **Text fits its box, two lines at most** (Josh: "on mobile though we need to ensure the content fits the boxes", then "make sure the title and the description both have `line-clamp-2`"). The title and the group each wrap onto at most two lines (`line-clamp-2`), so nothing spills out of a box; the full title and group stay in the box's accessible name and in the list rows. Boxes are sized to fit two lines of each plus pay, and the phone puts pay and the gain on their own lines. An e2e check catches overflow on a phone width with the longest real UK and US titles and groups.
- **On a phone, Down or Across is the user's choice** (Josh: "it can still be horizontal, maybe give the user the choice in a button"). A Down/Across control sits inside the web, beside the zoom buttons; Down is the default on a phone, and Across lays the web out as on desktop and is moved by dragging. Desktop is always Across. The choice is remembered on the device with the Web/List choice.
- **Full screen, on desktop and phone** (Josh: "if the user wants more real estate"). A full-screen button joins the zoom buttons; the web then fills the whole screen. Tapping a job there shows a bar with "2 routes through …" and "See the routes", which leaves full screen and shows the rows under the web. Leave with the same button, Esc on desktop or the phone's back gesture; focus stays inside while it is open and returns to the button after. The proposal settles whether it uses the browser's Fullscreen API or a fixed layer that covers the page (the API is missing on iPhone Safari for anything but video, so a covering layer may be the one that works everywhere).
- **Choose your own path, move by move** (Josh: "the user should be able to manually select a 'chosen path' following the path lines available"). Started from "choose your own path" under the web, or "Choose one of these" after tapping a job (moves every route through that job shares come filled in). Chosen jobs get a teal ring, the jobs the lines allow next an amber ring, the rest fade; only lines in the free 5 can be followed, and a path can stop only where one of the free 5 ends. Tap the last chosen job to step back, You now to start again; Back a step, Start again and Done buttons do the same. "Your chosen path" shows under the web as an open list row with a hint for the next move; in full screen the hint sits in the bottom bar.
- **The chosen path is for this visit only in 6c; saving it comes with 6d** (Josh, 29 Dec 2026), when it can be chosen from every path, not just the free 5. So 6c still adds no data or endpoint.
- **Locked boxes look like jobs** (Josh: "look like they have content in them to match the shown ones but greyed out and blurred"). Each ghost box has the shape of a real one (title, group, pay, gain; on the list, a label, route and pay), greyed and blurred. The text in them is fixed filler that never comes from the data, so nothing locked reaches the browser: "Hidden job title", "Hidden job group" and "£••,•••" (Josh: the blur is legible, so the filler must say it is hidden rather than look like a real job).
- **No new data or endpoint.** The web draws the same free 5 and counts `GET /api/account/paths` already returns; nothing changes in the import or Firestore. The whole tree is stored only with 6d.
- **The list's open row resets when its rows change** (6b review run 2, left for 6c): tapping a different job shows its routes with the first one open.
- **Mock-up approved as a start** (Josh, 29 Dec 2026: "I like this as a start, we can always improve later"): [6c Define Your Path: the web](https://claude.ai/artifact/6wzwWMm8syFDT6gJq4Tc6x), a desktop and a phone screen (Play: tap a job, Web/List, zoom). It shows the look only; dragging and pinching come with Vue Flow.

- **Proposal review changes** (Josh, 29 Dec 2026, after Antigravity's `paths-web` proposal): on a phone the web opens at the fitted zoom or 60%, whichever is larger, centred on "You now" (fitting up to 5 boxes side by side into 390 px would shrink text to about 40%; desktop still opens fully fitted, and Fit always shows the whole web); the web sits in a fixed-height box so the page always scrolls past it on a phone; Ctrl+scroll and pinch zoom only the web, not the page; the privacy policy's accounts paragraph replaces the current browser-storage paragraph while the switch is on; the locked count shows once, under the web.

- **Left for 6d** (moved from 6c or raised while planning it): the filters, including the biggest pay cut on the way (10/20/30/40%, maybe also on the profile; the 6b note above that says "6c" now means 6d); the 1-credit unlock and the whole tree; saving a chosen path; and a weighting or filter so UK care workers' free 5 aren't all childcare and teaching (Josh, after the 6b rollout: pay's 40% weight lets those routes outrank Senior care worker).

### 6d decisions (Josh, 29 Dec 2026)

The unlock, the whole tree, the filters, the chosen path, the report and the AI dive. These replace the 6d lines in the Phase 6 and 6c decisions where they differ.

- **Planned in detail** (Josh): questions, data checks, a mock-up, then the prompts.
- **Two kinds of credit** (Josh: "a credit to open the whole tree path for their profile, then a credit for each detailed ai path dive"):
  - **1 credit unlocks the whole tree** for their job group: every path, the filters, skill gaps on every path, Keep going, and choosing and saving a path. All of it is built from our own data, so it's instant.
  - **1 credit per "How do I get here?" dive**, an AI read of one path. One flat price with no depth choice (Josh: depths would need to offer more, and it isn't clear what more they could). The mid model writes it (Opus 5.5, the harness's Deeper model). `TOOL_CREDIT_COSTS`' 1/2/3 by depth for `define_your_path` changes to the two flat prices, and the credits page shows them.
  - As with every AI step, nothing is charged if the dive fails (credits spec).
- **What a dive gives** (Josh): for each move, 3 to 5 practical steps (courses or qualifications, experience to get, how to show the skills they already have); a rough time for each move and the whole path, with a note that it varies; and honest watch-outs (a pay dip on the way, a required licence or degree, a move that's usually hard). The CV and interview angle is Climb the Ladder's (Phase 8), so a dive links there for its end job instead. It reads their CV skills when they have a confirmed profile, otherwise the jobs' own skills.
- **Each dive has 2 free rewrites** (3 versions, a favourite), as every paid report.
- **The unlock follows the job group, not the title** (Josh):
  - a new title in the same group keeps the same tree, so nothing changes;
  - moving to a group that was in their unlocked tree (they followed a path) unlocks the new group's tree free;
  - a group outside it is a new unlock, 1 credit. The old tree stays readable in its report.
- **Filters are free once unlocked** (Josh, replacing "2 free changes, then 1 credit"). They're instant and use no AI, and the dives now carry the extra cost. Five filters (Josh), each hiding paths that don't fit and undone as easily:
  - **Biggest pay cut on the way:** 10%, 20%, 30%, 40% or any;
  - **Same pay or more at the end;**
  - **No managing people:** hides routes through a management job (UK SOC major group 1, US 11-xxxx);
  - **Fewer big changes:** at most one bigger change (a dashed line) on the route. This replaces "open to retraining", because "close moves only" empties most trees (below);
  - **No hard requirements** (Josh, 30 Dec; was "No professional qualification needed"): hides routes through a job that can't be done without a licence or a required qualification, trades included ("if the qualification is a requirement then it should be in that filter": door supervisor, gas engineer, an HGV driver's category C/C+E licence). A degree that's only typical doesn't count ("degrees are different, that's an educational requirement"), so BLS's typical education for entry is dropped. UK from the government's Regulated Professions Register (281 entries on one OGL page, confirmed in the 6d-1 proposal) matched to UK job groups at import, plus required licences the register leaves out (DVLA driving licences such as HGV, bus and coach, taxi), plus the groups where a professional body's qualification is expected even though the law doesn't require it (chartered accountancy isn't regulated by law; its SOC group is "Chartered and certified accountants"), each with its source noted. US from the Department of Labor's licensed-occupations data (CareerOneStop License Finder, by state, coded to O*NET jobs): a job counts when at least half the states (26 or more) license it or a federal licence is needed (pilots, ship's officers), from a hand-checked list so a stray federal row (a typo in the source, a niche certificate) doesn't flag a job. The register's protected titles ("certification") count only when the job group is defined by the title (Josh, 30 Dec): "Chartered Civil Engineer" doesn't flag civil engineers, who can work without it. Josh reviews the matches before they're used.
- **Data checks for the filters** (29 Dec 2026 snapshot, each job's whole tree of up to 3 moves; UK median 171 routes, US 262):

  | Filter                                            | Median routes left (UK / US)              | Jobs left with none (UK / US)      |
  | ------------------------------------------------- | ----------------------------------------- | ---------------------------------- |
  | Biggest pay cut on the way ≤10% / 20% / 30% / 40% | 60 / 61 · 93 / 98 · 130 / 140 · 153 / 193 | 20 / 61 · 10 / 31 · 7 / 11 · 3 / 3 |
  | Same pay or more at the end                       | 94 / 155                                  | 30 / 21                            |
  | No managing people                                | 123 / 244                                 | 10 / 1                             |
  | Ends managing people (not offered)                | 6 / 0                                     | 76 / 407                           |
  | Close moves only (not offered)                    | 0 / 2                                     | 217 / 221                          |
  | Fewer big changes (at most one)                   | 14 / 51                                   | 0 / 0                              |

  A filter set that leaves nothing says so and offers to loosen the last change. The US count here is 776 jobs that aren't umbrella groups; 276 umbrella groups also have stored paths.

- **Skill gaps come free with the unlock** (Josh): on every path, the skills each move needs that they don't have, from their confirmed CV profile. Without one, the job-to-job gaps (skills the next job needs that their current job doesn't usually include), with a prompt to add their CV.
- **Keep going from the end job** (Josh, replacing "more moves beyond the first three"). On any path, "Keep going" shows the end job's own top paths, already stored, so it's instant and adds no data; it can be chained. Storing 4-move routes was measured and dropped: a median job has about 1,350 (UK) and 1,100 (US) of them, 6 to 8 times its tree.
- **One chosen path** (Josh): chosen from the whole tree and saved, shown on the dashboard's Your next move card. Choosing another replaces it. They can explore other paths and compare them with their chosen one, which is 6e.
- **The report** (Josh): one Define Your Path report per unlocked tree, holding the chosen path with its skill gaps, its dive if they bought one, and their top 5 as a short list. The share image shows the chosen path's route and end pay. Dives on other paths are kept and readable on the page.
- **A place in the free 5 for the closest move** (Josh). One of the free 5 is always the single move to their closest job (the highest skills overlap) that pays the same or more, when there is one. Found on UK care workers: senior care worker is home carers' closest job (overlap 0.43, pay up 9%), but the rating stops counting overlap above 0.35 (`PATH_FIT_CAP`), so a route through playworker (0.32) to au pair (an oddly high £38,698) wins and the free 5 are mostly childcare. Close first moves themselves aren't the problem: only 4 UK and 30 US jobs have one left out of their free 5. The rollout prints samples for Josh to check before anything is written.
  - **Near-ties (Josh, 30 Dec):** strictly by overlap, home carers' closest is houseparents (0.4334, pay up 5%), a hair ahead of senior care worker (0.4321, up 9%). Jobs equally close to two decimals go to the better-rated path, so home carers get senior care worker. The proposal's measure: this changes 21 UK and 212 US free 5s (the "4 UK and 30 US" above counted any close first move, not this one), all printed in the dry run.
- **Three PRs** (Josh), each behind the accounts switch:
  - **6d-1 data:** the whole tree stored on each job's doc (median 6 KB UK, 12 KB US, at most 25 KB), the closest-move place in the free 5, and the qualification data for both countries, with a dry run and a production re-import (Josh's go-ahead) after merge;
  - **6d-2 unlock:** the 1-credit unlock, the whole tree on the web and the list, the free filters, skill gaps, Keep going, the chosen path and the report;
  - **6d-3 the dive:** "How do I get here?", 1 credit, 2 free rewrites.
- **Mock-up (for 6d-2 and 6d-3):** [6d Define Your Path: unlock and dive](https://claude.ai/artifact/ViYsqjydRJgT9Hu4hJARZ1), five screens on a UK software developer's real data (315 paths to 24 jobs): the unlocked tree with filters and an opened path (skill gaps, How do I get here?, Keep going); before the unlock; the dive; the phone's filters; the dashboard's chosen path card. Since grown to eight boards (below). **Approved by Josh, 30 Dec 2026.**
  - **The dive's layout (Josh, 29 Dec):** the first draft was too bland to scan. Each action is now a card with a summary line in the primary colour, then two or three sentences on what to do, a time, an effort and the skill gaps it closes. The moves with time and pay show at the top (later folded into the panel header), the first action is marked Start here, and watch-outs are separate cards. So the AI returns a fixed shape, not free text: per move a time and its actions (type, summary, detail, time, effort, gaps closed) plus watch-outs. Version A (plain cards, 3a) is kept. Version B (3b) gives each action type its own colour, gradient and icon: Course, Skill, Experience, Leadership, Your CV, Network. B was too much. Version C (3c) sits between them: white cards with a small gradient icon tile in the type's colour and a faint tint in one corner. The next role on the path is the focus, in a large highlighted panel with the full cards. Later moves come after a clear divider, in a quieter compact preview (summary lines only, with a Show the full detail button), and become the focus once they update their job to the next step's job. **Josh chose C (30 Dec).** Matched to the account section: page bg slate-50, font-sans, cards white rounded-3xl shadow-sm, solid icon tiles (like the dashboard's Your next move cards), the next-step header in the dashboard Banner's gradient (primary-600 → primary-700 → secondary-700, white circles), watch-outs in warning colours, later moves on a slate-100 panel.
  - **Action-type colours (Josh, 30 Dec):** four types, not six: at the site's saturation only two new colours stay clearly different from teal, blue, green, amber and red. **Learn** (courses, qualifications) violet, **Practise** (skills and experience at work) secondary blue, **Lead** (managing people, owning things) plum, **Get seen** (CV, LinkedIn, networking) slate. Violet and plum join the theme in `main.css` as full 50–950 scales beside primary and secondary, with the same lightness per shade as secondary and about the site's saturation (white text passes on 600, 700 passes on 50). The type set is used wherever actions appear across the account section (Climb the Ladder, CV tips, interview practice). Teal stays for buttons and links; green, amber and red keep their meanings. Palette board: artboard 6 of the mock-up.
    - violet: 50 `#f7f5fc` 100 `#eeecf9` 200 `#dbd5f2` 300 `#bdb2e6` 400 `#9680d2` 500 `#836cc1` 600 `#6b55a2` 700 `#564483` 800 `#493b6d` 900 `#3e345b` 950 `#28213c`
    - plum: 50 `#fbf4f8` 100 `#f7e9f2` 200 `#ecd1e2` 300 `#dca9ca` 400 `#c071a7` 500 `#ae5c95` 600 `#91467a` 700 `#753863` 800 `#623253` 900 `#532d47` 950 `#361c2e`
  - **The dive runs in the background (Josh, 30 Dec):** clicking How do I get here? starts the plan and the person can keep using the site. A toast in the site's style (bottom right; bottom of the screen on a phone, above the cookie banner) follows them between pages with a progress bar over real stages (reading your CV, the skills each move needs, writing your actions, checking it over) and a rough time left. When it's done it turns into "Your plan is ready" with a See your plan button that opens the dive page, and it stays until opened or closed. On failure: "You haven't been charged" and Try again. The credit is taken only when the plan is ready. Hiding the toast doesn't stop the plan; if they leave the site it still finishes and waits on the dashboard and the paths page. While one is being written the path's button reads "Writing your plan…", so it can't be bought twice. Mock-up artboard 3d.
    - **Pre-flight for 6d-3 (CODE_STANDARDS §10):** confirm how the job keeps running after the browser request ends on our Vercel setup (e.g. `waitUntil` from `@vercel/functions`, or a status doc the client watches) before building on it. The status lives in Firestore (generating → ready/failed) so a reload or another device sees it, and the toast reads that, not the open request.
  - **Done ticks: not in 6d (Josh, 30 Dec).** Saved ticks, the dashboard's "1 of 4 done" and checking ticked actions against the CV are in `BACKLOG.md`. The AI still tags each action with the skills it builds, so they can be added later without changing the dive.
  - **Dive layout follow-ups (Josh, 30 Dec):** the You now → next step → later strip is folded into the next-step panel's gradient header as a small breadcrumb with the total time, so the page has one focus. The rewrite controls (Write it again, versions) move to the bottom. The later move becomes the focus when they update their job to the next step's job. Climb the Ladder's coming-soon button stays as drawn. The first dive stays 1 credit (not included in the unlock).
  - **No CV:** skill gaps come from comparing each job's essential skills with the job before (2134 → 2133 gives 11, where Sam's CV gives none), labelled "skills this job needs that <previous job> usually don't list", with "You may already have some of these" and Add your CV. The dive uses the same gaps.
  - **A filter hides the chosen path:** it stays pinned with "Your filters hide this path", the reason (e.g. Technology director manages people) and a button to turn that filter off; the count line says the chosen path is hidden.
  - **Mock-up boards:** 1–8 in user order (dashboard, before the unlock, unlocked, phone filters, writing the plan, the plan, the plan on a phone, edge cases), with versions A and B and the theme in a second row.
  - **Found while drawing it:** Keep going from a top job mostly leads down (Technology director's own top paths pay less), so it says so ("this may be the top of this path"); and a saved chosen path isn't hidden by the filters.

### 6d-2 decisions (Josh, 30 Dec 2026)

Planned in detail after 6d-1 shipped (the whole tree, the closest move and the hard requirements are on every job doc in production since 30 Dec). These add to the 6d decisions above.

- **Two PRs, each behind the accounts switch** (Josh):
  - **6d-2a, the unlock:** the 1-credit unlock, the whole tree on the web and the list, the five filters, the hard-requirement line on a move, and saving the chosen path with the dashboard's Your next move card;
  - **6d-2b, the rest:** skill gaps (with their new data and a re-import), Keep going and the report. Its open questions (below) are asked when it's planned.
- **Show why a move needs a licence** (Josh): a short line on any move into a job with a hard requirement, naming it and where it comes from, so people see why "No hard requirements" hides a path and what they'd need. Two things first, in 6d-2a:
  - the stored reasons are English sentences today (`requirementSources`, e.g. "Licensed in 49 of 51 (the 50 states and DC), e.g. Physician"). The page can't show stored English (CODE_STANDARDS §6), so the import stores each reason as data (its kind: state count, federal licence, register licence, protected title, GOV.UK licence or professional body; with the licence's name, the count, the source's link) and the page words it from the language files;
  - the licence named as the example is the most common title mapped to the group, which sometimes reads oddly (physician assistants "e.g. Physician", hairdressers "e.g. Barber", UK pilots "Aerobatic Pilot", security guards "Cash and Valuables in Transit Operative" ahead of Door Supervisor). The import picks a better one: a licence whose name matches the group's title first, then the most common.
  - The tree only carries `h` (has a hard requirement) per job. The reasons for its flagged jobs go on the tree too, so the page needs no extra read; only flagged jobs carry them, so the tree barely grows. That makes 6d-2a a data change with a dry run and a production re-import (Josh's go-ahead), like 6d-1.
- **Three US jobs unflagged** (Josh): loan officers (13-2072, licensed in 26 states), nursing assistants (31-1131, 26) and personal financial advisors (13-2052, 30). In each, only some of the people in the job need the licence (mortgage loan officers, CNAs in nursing homes, advisors managing investments), so they join `US_STATE_LICENCE_EXCLUSIONS` with a reason each, like the engineers and accountants.
- **The web starts with the strongest 25 routes that pass the filters** (Josh), with "Showing the 25 strongest of 315" and a **Show all** option that draws every route that passes the filters (Josh: "they should have the option to view all though if they wish"), with zoom and pan, and a way back to the 25. The list always has every path. Measured on the 30 Dec data: a typical whole tree is about 50 jobs and 150 lines on the web (90% of jobs under about 80 jobs and 220 lines; the largest about 140 jobs and 340 lines), while the strongest 25 are about 18 jobs and 28 lines (at most 31 and 45), close to the free five's web today. The chosen path is always drawn, even when it isn't in the 25 or a filter hides it (the pinned path, board 8).
- **Measured for 6d-2b's skill gaps** (30 Dec data): a job has a median of 15 essential skills (at most about 130), about 1 KB with their ids and labels; a tree reaches a median of 28 (UK) and 32 (US) different jobs, at most 77 and 96. Reading those jobs' own docs on a request would break the instant-data rule (CODE_STANDARDS §7), and copying their skills onto every job's tree was measured and dropped in 6d-1. So 6d-2b stores every job's essential skills once per country at import: about 0.6 MB for the UK (one summary doc) and 1.5 MB for the US (over Firestore's 1 MiB, so split), read once and cached.
- **Found while planning, for the proposal to settle:**
  - `TOOL_CREDIT_COSTS` prices `define_your_path` by AI depth (1/2/3). The unlock and the dive are each one flat credit with no depth, so the price list and the spend need a flat price, not a depth.
  - The unlock follows the job group (6d decisions): moving to a group that was in an unlocked tree unlocks it free. To check that without reading the old tree, the unlock stores the tree's job codes on the account (at most about 140).
  - `consumer_accounts/{uid}` and everything under it is server-only in `firestore.rules`, so an unlock or a chosen path can only be written by the server.
  - Recommendation (Claude) for a move out of the unlocked tree: the chosen path is kept with the tree it came from, the dashboard card shows it only while that tree is the current one, and the old tree becomes readable again with its report in 6d-2b.
- **Mock-up updated for 6d-2 (30 Dec):** board 8 gains case 3 (a move that needs a licence: a UK care worker's real route to primary teacher, School Teacher on the register; 467 paths to 26 jobs, 389 to 22 with No hard requirements) and case 4 (the web's strongest 25 with Show all, and the zoom after it). The filter is renamed No hard requirements on boards 2–4.
- **Proposal prompt:** `~/projects/agy-prompts/agy-prompt-6d-2a.md` (change `paths-unlock`, on `docs/6d-2-decisions`).
- **Open for 6d-2b:** when the report is made (at the unlock, or on Report) and whether it follows the chosen path as it changes or keeps the path it was made with.

### 6d-2b decisions (Josh, 30 Dec 2026)

Planned in a short session after 6d-2a shipped (the unlock, whole tree, filters, licence line and saved chosen path are live behind the accounts switch). These add to the 6d and 6d-2 decisions above and settle 6d-2's open questions.

- **The report is made at the unlock** (Josh): paying the credit puts a Define Your Path report in Reports straight away, as the CV score's report appears when a CV is scored. It holds their top 5 as a short list and, once chosen, the chosen path with its skill gaps (the dive joins it in 6d-3). It's also how an old tree stays readable after they move to another job group. One report per unlocked tree.
- **The report follows the chosen path** (Josh): it always shows the path chosen now, like the CV score report shows the latest score, and a shared link shows the new path too.
  - **Earlier paths aren't kept unless they say so** (Josh: "remember the old path… let them know that we will forget this until they specifically say they want it to be saved"). When they choose a different path, the "Your chosen path" panel says the earlier one won't be kept and offers **Keep it**. Ignored, it's forgotten.
  - **Kept paths** show in the report under "Paths you kept", below the current one, each removable, **at most 5 per tree** (Josh, so the report stays readable and the stored record small).
  - **A path with a paid dive is kept automatically** once 6d-3 exists: they paid for it, so it's never quietly dropped.
  - The privacy policy's unlock line gains "and any paths you chose to keep", deleted with the account as now.
- **Skill gaps from a CV are instant and worded honestly** (Josh). The CV score matches each CV skill only against their current job's skills, so a skill their current job doesn't use has no match and could show as a gap on a later move. Gaps are the next job's essential skills their CV doesn't show, with "You may already have some of these"; no AI read at the unlock. The 6d-3 dive, which reads the CV with AI, gets it right for one path. Without a scored CV, the job-to-job gaps from the 6d decisions (skills the next job needs that the one before usually doesn't list) with Add your CV.
- **Unchanged from 6d and 6d-2:** skill gaps on every path come free with the unlock; Keep going shows the end job's own stored top paths (instant, chainable, "this may be the top of this path" when they lead down); every job's essential skills are stored once per country at import (about 0.6 MB UK, 1.5 MB US, split over Firestore's 1 MiB), read once and cached; the share image shows the chosen path's route and end pay.
- **Proposal prompt:** `~/projects/agy-prompts/agy-prompt-6d-2b.md` (change `paths-gaps-and-report`, on `docs/6d-2b-decisions`).

### 6d-3 decisions (Josh, 31 Dec 2026)

Planned in a short session after 6d-2b shipped. The "6d decisions" above still hold for the dive (1 credit, 2 free rewrites, version C, the four action types and their violet and plum scales, the background job and its toast, no done ticks); these add to them.

- **AI cost tracking comes first, as its own small PR** (Josh: "we need it to be affordable so people make requests, but we also need to make a profit from each request"):
  - One record per AI call, for every AI tool: the CV read (all three depths), the CV score read, and the dive from the day it exists. Each holds the tool, the model and depth, tokens in, out and from cache, the cost worked out from the model's price, how long it took, whether it worked, the credits it charged and the country.
  - No CV text, no names and no user id: the averages don't need to know who. The privacy policy says anonymous usage figures are kept.
  - **The admin page for AI requests** (Josh, 31 Dec), per tool and depth:
    - how many requests there have been this month and in total;
    - the average cost of a request;
    - what a credit sells for in each bundle: 10p in the £10 bundle (100 credits) and 16.7p, about 17p, in the £5 bundle (30 credits); 13¢ and 23¢ in the US;
    - so the margin of each request at those prices;
    - **It grows by itself** (Josh, 31 Dec: "we don't know all the AI requests yet"): the page lists every action that's charged for or calls the AI, taken from one list in the code, so a new AI tool or a new paid action shows up with its counts and an editable price without touching the page. That includes charged actions with no AI, such as the Define Your Path unlock (1 credit, no tokens): their cost is shown as no AI cost, so the margin is the credit's whole price. A test fails if an action that charges or calls the AI isn't in the list or doesn't record its uses.
    - **and the credit cost of each request, which Josh can change there.** Prices move from code into one server-side settings doc, so a change needs no deploy. A change starts the next day, at midnight UK time, so nobody's price moves while they're looking at it (Josh, 31 Dec); until then the page shows it as pending and it can be cancelled. A request already running keeps the price it started with, and a page left open over midnight is never charged more than it showed: the click is refused and the new price shown. The credits page and every tool's button show the current price. Each change is kept with who made it and when.
  - It goes before 6d-3, so the CV reads start building up data now.
- **The dive's price is reviewed from that data.** It starts at 1 credit. A longer path may cost more once the figures show what dives really cost (Josh).
- **A dive covers the whole path** (Josh): every move, Keep going hops included, never cut to the first three. Any path on screen can be dived.
- **Dived paths are always kept and don't count towards the 5** (Josh). The cap of 5 is for paths kept for free with Keep it, so nothing they paid for is dropped and buying is never blocked.
- **One dive is written at a time per account** (Josh). While one is being written, every other path's How do I get here? says another plan is being written. The toast follows one plan.
- **The PDF includes the chosen path's plan** (Josh): after its skill gaps, each move's actions and watch-outs, from the favourite version. Plans on other kept paths stay on the page. The share image and the public link never show a plan.
- **Pre-flight for the background job (31 Dec):** Vercel's `waitUntil` from `@vercel/functions` keeps a Node function running after it has answered, up to the function's limit (300 s), and a browser leaving doesn't stop it, because cancelling on disconnect is opt-in (`supportsCancellation`). The package isn't installed, and Nitro's Vercel entry doesn't pass a `waitUntil` to h3, so `event.waitUntil` alone may not keep the job alive. The proposal checks it on a preview deployment before building on it. The status doc in Firestore (writing, then ready or failed) is what the toast reads. A doc still writing after the limit counts as failed, with no charge.

### 6e decisions (Josh, 1 Jan 2027)

Planned in detail after paths-dive-length shipped. Mock-up: https://claude.ai/artifact/3tgL74ve3JoJCmkpr6tNoZ (1 desktop free comparison, 2 detailed comparison summary, 3 phone, 4 the Compare button, the swap picker and the report's list). Keeping paths already exists (6d-2b: up to 5 kept free per tree, bought plans kept outside the 5), so 6e is comparing. These replace the Phase 6 overview's "5 comparisons per credit".

- **Comparing is free once the tree is unlocked, with no limit** (Josh). It only lines up figures the page already has, with no AI, so it costs us nothing and needs no counter. The 1-credit unlock is worth more for it.
- **Two paths side by side** (Josh): fits a phone as two columns. They're **A (teal) and B (blue)** everywhere, desktop and phone (Josh, on the mock-up): badges, column tints and a divider, with the column headers staying on screen on a phone.
- **Any path, against the chosen path first** (Josh). A Compare button on every unlocked path: the list, the web and Keep going. It opens against their chosen path, and either side can be swapped for any kept path or any path in the tree. With no chosen path yet, they pick the second side.
- **What the free comparison shows** (Josh), for each path:
  - pay: typical pay at the end job and the change from their own salary (e.g. "£9,400 more than you"), and pay at each step;
  - skills to build: how many skills the path needs that their CV doesn't show. Under the figures, the skills split three ways so they can be compared at a glance: only on one path, needed on both, only on the other (Josh, on the mock-up: "the skills is a much better change");
  - the rating, the number of moves, and any licence or required qualification a step needs;
  - the rough total time when the path has a bought plan, or a link to plan it.
- **A short summary at the top, worked out from the figures, no AI** (Josh: "free by default"), e.g. "Data analyst pays £6,200 more at the end. Project manager needs 3 fewer new skills and no licence."
- **A panel on the paths page** (Josh): slides up over the list or the web, full screen on phones, with swap buttons for each side. Closing it leaves them where they were.
- **The free comparison is a live view** (Josh): worked out on screen from the paths they already have, nothing stored, nothing in the report or PDF. Every figure it needs is already on the page (each step's pay and requirements come with the paths, and skill gaps are worked out in the browser), so it's instant and needs no new server call.
- **A detailed comparison summary for 1 credit** (Josh: "they can pay 1 credit for a detailed comparison"), written by AI. Its offer reads "Want a detailed comparison summary?" (Josh, on the mock-up). It gives:
  - which of the two suits them better, and why, reading their confirmed CV skills and experience against both paths;
  - the trade-offs in plain words (e.g. a faster pay rise but a licence to earn, or an easier first move but a lower ceiling);
  - risks on each path and what to find out before choosing.
  - No first steps: that's the "How do I get here?" plan.
- **Sonnet 5.5, 1 credit flat, no depth choice** (Josh). Priced from live runs like the plans: a few billed runs with Josh's OK before the PR, then the cost against what a credit brings in from each bundle. It sends no name, employers or salary, like the plans, and goes through `callTrackedAi` so it shows on the admin page.
- **A detailed comparison is kept** (Josh): saved with the account, it reopens free when the same two paths are compared again, and the Define Your Path report lists the detailed comparisons. Not in the PDF, the share image or the public link.
- **Writing it again costs 1 credit each time, with no limit** (Josh), as the path plans now do. Earlier versions are kept and one can be the favourite. Useful after their CV changes.
- **Paying for a detailed comparison keeps both paths, outside the 5** (Josh), as a bought plan does, so the comparison never loses its paths.
- **Affiliate partners block only 6f**, not 6e (Josh, correcting the blocking list).
- **The admin page for AI requests says what each charge is for and where it's used** (Josh, 1 Jan 2027: 6e's new paid comparison "cements that we needed the admin table for the charges"). Two columns, "What it's for" and "Where on the site", from the same one list of tools in the code, so a new tool (the detailed comparison included) can't be added without them. Done on docs/6e-decisions, before the 6e proposal.

### Account navigation and clean-up decisions (Josh, 1 Jan 2027)

Approved mock-up (Josh, 1 Jan 2027): https://claude.ai/artifact/Srvk5BctMzZjq945wdGAPc (1 dashboard with the side menu and no repeats, 2 upload a CV in titled steps, 3 Define Your Path in titled sections, 4 phone with the menu button, and the shared side menu). From the Phase 6 walkthrough on `pnpm dev` (1 Jan 2027). 6f is still blocked on the first affiliate partners, so this comes first. Josh: "for the most part it looks pretty good", but the UI needs to feel cleaner, and "there is a lot here so navigating and breadcrumbs will be helpful". Today the 14 signed-in pages are reached only through the dashboard: the header has just "My account", and each page has a "Back to your account" link.

- **A side menu, plus breadcrumbs** (Josh). It runs down the left on desktop. On phones it folds into a menu button.
- **Five groups in the menu** (Josh), with Settings at the bottom:
  - Home: the dashboard;
  - You: career profile, my CVs, CV score;
  - Your money: living costs, regions;
  - Your future: Define Your Path, progress;
  - Reports & credits: reports, credits.
  - The group headings are `[JOSH_WORDING]` until the wording pass.
- **Breadcrumbs on every page below the dashboard**, e.g. Account › You › My CVs › Finance CV. They replace the "Back to your account" links.
- **The dashboard stays, minus its repeats** (Josh: "dashboard was good mostly other than repeating sections"):
  - the job group and band show once, not in both the banner and the career profile strip;
  - the CV score shows once, not in the banner, the score card and "What next";
  - pay in both Your pay and "What next" is fine.
- **Define Your Path and the CV upload get the clean, well-defined sections** of the comparison panel and the dashboard (Josh: they "didn't feel like the comparison or dashboard in a clean well defined sections feel"). Those two are the style to match. The other pages are checked against it too.
- **The grouped paths web is its own change, straight after this one** (Josh). It splits the one web of up to 315 paths into separate webs, each in a dotted-border group with a title, with plenty of space between them ("don't be afraid of space"):
  - Most suited;
  - Alternative paths, one group per job family (e.g. programmers, managers, data analysts);
  - Less suited but achievable: jobs outside their current roles' family that they could move into with some work, a career change.
- **The wording pass comes straight after these** (Josh), not at launch: the `[JOSH_WORDING]` markers made the walkthrough confusing.
- Fixed already from the same walkthrough (PR #265): AI waits show a spinner, and a first CV score offers the CV already saved.

### Grouped paths web decisions (Josh, 1 Jan 2027)

Planned in detail straight after the account navigation (PR #266) and its follow-up fix (PR #267). After unlocking, Define Your Path draws every route from the user's job in one web, often 300+ routes, and Josh found it messy: "don't be afraid of space", the user can pan around a lot. The web splits into titled groups instead.

- **Only after unlocking** (Josh). Free users keep today's single web of their 5 strongest paths, unchanged.
- **A route's group comes from its rating and where it ends.** Each route goes in exactly one group:
  - **Most suited:** every route rated Strong (Josh). It's the rating people already see on each path. It too has one area per job family, by the family of the job it ends at, but all its family areas stay in the primary colour (Josh, on the mock-up: "it should be the primary colour like we have but also the family name").
  - **Alternative paths:** every route rated Good, in one area per job family, by the family of the job it ends at (Josh: "by rating").
  - **Less likely but possible:** every route rated Possible (Josh: "by rating"), a career change with some work. It too has one area per job family, by the family of the job it ends at (Josh, on the mock-up: "a separate box for each different family").
- **Job families are the narrower official groups** (Josh): the UK's 3-digit SOC 2020 minor groups (104, e.g. "Functional managers and directors", "Information technology professionals") and the US's SOC 2018 minor groups (94 in OEWS, e.g. "Computer occupations", "Financial specialists"). Someone might see 5–15 family areas. The names come from source files we already import (checked 1 Jan 2027: ASHE Table 14 names every minor group, e.g. 113 "Functional Managers and Directors"; the OEWS national file has 94 rows with `O_GROUP` `minor`, e.g. 15-1200 "Computer Occupations"), stored at import, not read on request (CODE_STANDARDS §7: requests read only the docs they need).
- **One canvas, spaced areas** (Josh). One big web to pan and zoom, with each group in its own titled area and plenty of space between them. Each group is a parent area with a light, almost see-through background, a dashed border and its name at the top (Josh). All three groups hold one smaller dashed area per job family. It opens on "Most suited"; a short list of the group names above the web jumps the view to each area. Each area shows its routes in full, from "You now" to the end job, so a job on the way can appear in more than one area.
- **Each group has its own colour** (Josh: "so they are distinctive"). Most suited is the primary teal, and so is every family area inside it. Alternative paths is slate and Less likely but possible amber, and their job families each have a **fixed colour, mapped now** (Josh: "the colours for the families should be consistent"). The map is `docs/user-login-feature/paths-family-colours.json`: all 104 UK and 94 US minor groups, each given one of 10 colours (Tailwind 700 stops: blue, purple, rose, green, fuchsia, sky, lime, indigo, red, stone; none is teal, slate or amber, which the three groups use). Every one passes 4.5:1 as title text on its 7% tint. Colours were picked so families that often share a web differ: named neighbours (e.g. Finance Professionals and Finance Associate Professionals, Legal and Legal Associate), then families in the same job area (UK 2-digit sub-major group, US broad group). Checked: no two families in one job area and no named neighbours share a colour in either country, and a UK or US finance web's eight or six families all differ. With about 100 families two unrelated ones can share a colour; their titles still tell them apart. A family keeps its colour for good: a new family (e.g. a SOC revision) takes the colour its neighbours use least, and existing ones are never reassigned. The tints and borders come from each colour through `generateColorScale` (CODE_STANDARDS §5), not new static scales in `main.css`.
- **Each family area names its fit as well as its family** (Josh), e.g. "MOST SUITED · Finance professionals", "ALTERNATIVE · Functional managers and directors" or "LESS LIKELY BUT POSSIBLE · Legal professionals".
- **A few routes per area, more on tap** (Josh). Each area opens with its top 5 routes and its own "Show all N" button, so every group shows at once without the canvas getting huge. This replaces today's top-25 cap and its one "Show all" button.
- **Defaults, for Josh to check on the mock-up** (not asked, as each has an obvious answer):
  - Areas go the Most suited family areas (by their best route), then the Alternative family areas ordered by their best route, then the Less likely family areas the same way. A group with no routes doesn't show (some jobs have no Strong routes; the web then opens on the first area there is).
  - The filters ("Narrow your paths") apply across every area; an area they empty hides, and the group list says how many are hidden by filters.
  - Tapping a job highlights its routes wherever they appear, in every area, and the column beside the web lists them all with each one's group.
  - Choosing your own path works across the whole canvas as today; "Your chosen path" and the saved chosen path are unchanged.
  - The List view uses the same groups as headings, in the same order, with the same top 5 and "Show all N" in each; it stays the screen-reader view.
  - On a phone the areas stack one under another in the same canvas (the web already runs down on phones).
  - Group and family titles are `[JOSH_WORDING]` until the wording pass ("Less likely but possible" is Josh's working name); family names are the official ones.
- **Mock-up approved** (Josh, 1 Jan 2027): https://claude.ai/artifact/N68gPSniSrP3NmyeiuuVrD (desktop opened on Most suited with a tapped job's routes beside it, the whole canvas zoomed out, phone, List view).

### Idea: learn each job's skills from users' CVs (Josh, 29 Dec 2026)

Over time, add skills to jobs from what users in those jobs claim on their CVs and profiles, so specialised jobs with no links today can be mapped. It's new use of personal data, so it needs its own plan:

- anonymous totals only;
- a minimum number of users before a skill counts;
- a privacy policy line.

Not part of 6b, which only says skills are added to jobs over time.

## Phase 7: Make Your Case

Make Your Case (formerly Negotiation Strategy): preparation for any big conversation, from a pay rise or promotion to an interview, review or job offer. This section is the source of truth; it supersedes the earlier negotiation doc (Platform decision 5).

- Inputs: CV data, salary score, plus questions like time in the position, notable achievements, last pay rise, extra responsibilities, review date and employer size
- Output: target figure, realistic range, walk-away point, and tactics, timing and scripts chosen by rules

### Negotiation tactics library

A hand-written library of blocks. Each block has a **tactic**, a **rule** for when it applies, a short **script**, and **timing** advice. The questionnaire answers and the salary score decide which blocks each user gets. The AI only smooths the wording.

1. **Where they stand** (from the score): well underpaid, slightly underpaid, around market rate, or above it. Sets the target figure and how hard to push.
2. **Their leverage:** outside offer, overdue a raise, extra responsibilities taken on, strong achievements, skills in demand. Each unlocks its own argument.
3. **Timing:** how close their review is, after a big win, budget season, and when to hold off (e.g. during a restructure).
4. **What to ask for:** base salary first. If pay is capped, fall back to a title change, training, extra holiday, flexible working or a bonus. If well underpaid for their level, point them to Climb the Ladder for a promotion route.
5. **The conversation:** open with the benchmark data, anchor at the target figure, handle a no by asking what it would take and getting a review date in writing.
6. **What they might say back**, with a reply for each:

| They say                                                | Suggested reply                                            |
| ------------------------------------------------------- | ---------------------------------------------------------- |
| "There's no budget right now."                          | Ask for a review date in writing, or non-salary extras now |
| "You're paid in line with the market."                  | Show the benchmark figures                                 |
| "Everyone gets the same rise."                          | Make it about your bigger role, not a general rise         |
| "You need to prove yourself more."                      | Ask exactly what you'd need to show, and by when           |
| "If we do it for you, we'd have to do it for everyone." | Keep it about your own case and results                    |
| "Let me think about it."                                | Agree a date to come back to it                            |
| A lower counter-offer                                   | Meet in the middle, or add extras                          |
| "Yes."                                                  | Get it in writing, with the start date                     |

**Employer size adjusts the approach:** small company = talk directly to the owner, more flexibility on extras; large company = pay bands, HR and a formal process.

### Script variants by type of ask and seniority

Scripts are not one-size-fits-all. Each block has a few short variants, chosen by rules on two things; the AI then fills in the user's role details.

**Type of ask** (from the questionnaire)

- **Pay rise in the same role:** benchmark gap, performance, time since last rise
- **Pay for extra responsibilities:** responsibilities already taken on beyond the job description
- **Promotion salary:** the pay for a new, more senior role. Readiness for the promotion itself is covered by Climb the Ladder (8e), which hands over here once they're ready to ask

**Seniority band** (effective years)

- **Junior:** progress, learning and growing contribution; softer framing
- **Intermediate:** results, reliability and readiness for more
- **Senior:** measurable impact and market value
- **Veteran:** direct, whole-package conversation (salary, bonus, equity, flexibility)

Not every combination needs its own script: each block has variants where the ask or band genuinely changes the approach.

### AI personalisation (hybrid)

- **Rules do the thinking:** they pick the tactic blocks and calculate the target figure, range and walk-away point.
- **AI does the personal part:** it rewrites the chosen blocks and scripts using the user's own achievements from their CV and questionnaire, e.g. "In March I took over the supplier contracts and cut costs by 12%".
- **Guardrails:** the AI cannot change figures or add tactics; it only rewrites the blocks it is given. Every figure in the output is checked against the calculated ones, and the report is regenerated if any don't match.
- **Cost:** one model call per report at the chosen depth; at Base, likely a few pence (check at the model test), against roughly £1.00 to £1.67 per 10-credit report (bigger bundle is about 10p per credit vs 17p).

### Regenerate and compare

- Each report's credit cost covers the report plus up to **2 regenerations**, so 3 versions in total. A regeneration at a stronger depth costs the difference (5b decisions).
- Users can view the versions side by side and keep their favourite.
- Tone choice: the first report uses the recommended tone, chosen by the rules from their situation. When regenerating, users can pick Softer or Bolder. Tone changes the wording, how firmly they push and where they open within the calculated range: Bolder opens near the top, Softer nearer the middle. The range and walk-away point never change.

**Done when:** two users in different situations get clearly different, data-backed reports.

## Phase 8: Climb the Ladder

For promotion where they are, or a move somewhere new.

- Inputs: CV data plus a target job title, either typed in or found through search
- Output: a score and verdict from the job match rater (see Core engine), showing strengths, gaps to brush up on, and the CV evidence for each requirement
- For promotion: extra questions like company size and the roles above them, plus responsibilities to take on
- Links to Make Your Case once they've stepped up

**Done when:** a user picks a target role and gets a clear strengths and gaps report.

### Idea: interview practice (Josh, 22 Dec 2026), to plan with Phase 8

When a user says they're applying for the job, they describe the interview process (stages, format), and can spend extra credits on practice interview questions based on typical interviews for that type of role, plus anything known about the employer and its interview style. Not planned yet; settle these when Phase 8 is planned (probably its own sub-phase after 8e):

- **Where employer and interview-style information comes from:** the job advert, the user's own notes and typical interviews for the role are safe. Review sites (e.g. Glassdoor) raise the same terms-of-use question as Reed. The AI must not invent employer specifics, and the questions say what they're based on.
- **Privacy:** interview notes and practice answers are new personal data, and they go to the AI provider. That needs a privacy policy line, and they're deleted with the account.
- **Credits:** 3 / 4 / 5 credits a set of questions at Base / Deeper / Deepest (Josh, 22 Dec 2026, the same as a job advert match; in the Phase 5 price list). Includes 2 free regenerations like every report (5b decisions, 23 Dec 2026).
- **Scope:** whether practising answers with feedback is included.

## Related: matched jobs

Matched jobs and employer login are a separate feature, built later. See [recruiter-login-feature](https://claude.ai/artifact/1MXexgawzXBywTknNzNn3n) (if the link can't be opened from the repo, ask Josh to export it and add it to `docs/`). Employers will be their own account type with their own data, under the same one-login rule (Platform decision 3). The only part in this build is space on the dashboard for a future "Show me jobs that match" opt-in.

## Data and privacy

What users submit builds our own salary and career database, and it's anonymised before it goes anywhere shared.

- **Collected now, used later (Platform decision 1).** Submitted salaries, titles and career paths are stored anonymised, with consent, but nothing shows them yet: not the website's figures and not the Benchmark My Role API, which stays official government data only.
- **Blending with ONS (a later OpenSpec change, not this build).** The plan: a role uses our own figure once it has 5 to 10 submissions, and below that falls back to the ONS figure for its SOC group, with older salaries uprated by ASHE pay growth for the occupation. That change also decides where the blended figures appear, and updates the API wording, the OpenAPI document and the privacy policy.
- **Privacy notice.** It must say that submitted salaries and career paths are kept to build anonymised, aggregated benchmarks in future (UK GDPR), and say when they start being used.
- **Clear consent** for using a user's career path in the shared career web.
- **Strip personal data.** Names, employers and contact details are removed before anything goes into shared data.
- **Store as little as possible.** Only extracted titles and skills, never CV files. This keeps the database small and the privacy promise easy to keep.

## Open questions

- [x] Decided: experience bands for routing (Junior under 3, Intermediate 3 to under 6, Senior 6 to under 10, Veteran 10 or more), see My Next Move
- [x] Decided 18 Dec 2026: licence checks for skills data (see Skills data licences under Before 2c)
- [ ] First affiliate partners
- [x] Decided: AI depth labels Base / Deeper / Deepest (5a mock-up, 22 Dec 2026); a regeneration can switch depth, free at the same or a weaker depth and the difference at a stronger one (5b decisions, 23 Dec 2026)
- [x] Decided 16 Dec 2026: credit prices for Deeper and Deepest (see Phase 5)
- [x] Decided 16 Dec 2026: the rerun bar (see AI depth)
- [ ] Bands for trainees: whether a trainee or apprentice role caps the band when the years say more (test pack CV 3: an apprentice electrician with Intermediate years)
- [x] Decided 22 Dec 2026 (5a): delete and re-join. A record per email, under a one-way hash, kept after deletion, notes the 10 sign-up credits and the free first CV read, so neither repeats; the Junior first-job-hunt offer uses it in Phase 8 (see 5a decisions)

Decided: no lifetime plan; one credit system across all three tools at £5 for 30 and £10 for 100, with set credit costs per tool (see Phase 5); negotiation and the other tools use credits rather than their own models; CV score is free; CVs accepted as Word or PDF. Decided 11 Dec 2026: the seven Platform decisions at the top (user data collected now and kept out of the API; own Stripe account; one login with separate data; cached result page; this spec supersedes the negotiation doc; AI depth with a default in settings and a choice each time, the first CV read free once at any depth; UK only at launch, with a `country` field on the profile for US later).
