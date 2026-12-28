<!-- cspell:ignore esco isco oews -->

# Design: Job-to-Job Skill Links (Phase 6a)

## Context

`uk_soc_skills` (`413` docs: `412` SOC 2020 unit groups + `uk-summary-esco-v1.2.1`) and `usa_soc_skills` (`1,112` docs: `1,111` SOC 2018 job groups + `usa-summary-esco-v1.2.1`) already store each job's ESCO v1.2.1 weighted skill profile (`weight`, `essentialShare`, `importance`) and precomputed `neighbourSkills` (`overlap >= CLOSE_OVERLAP = 0.3`). Phase **6a** (`job-links`) computes each job's closest job-to-job transition links during the existing import pass and exposes one cached read helper for **6a+** ("Other roles for you") and **6b** ("Define Your Path" career tree).

Verified baseline facts (checked 28 Dec 2026 against `.emulator-seed/` production snapshots):

- **Skills collections:** `uk_soc_skills` totals `11.60 MB` (`max 170.3 KB`, `uk-1258-esco-v1.2.1`); `usa_soc_skills` totals `18.96 MB` (`max 87.2 KB`, `usa-15-1299-esco-v1.2.1`).
- **National pay (`salary_benchmarks`):**
  - **UK:** `391` of `412` unit groups have `salary > 0` (`year` `2026` or `2025` via `pinToSingleYear`); `21` unit groups have no published national median (`1112`, `1161`, `1233`, `2253`, `2435`, `2462`, `3311`, `3413`, `3414`, `3431`, `5243`, `6137`, `6250`, `7121`, `7124`, `7214`, `8133`, `8215`, `9112`, `9233`, `9249`).
  - **US:** all `1,111` of `1,111` job groups have `salary > 0` (`year` `2026` or `2025`).
- **US umbrella groups (`usa_soc_skills`):** `302` of `1,111` codes are umbrella groups (`1` `00-0000`, `22` `XX-0000`, `83` `XX-X000`, `2` `XX-XX00` [`15-1200`, `31-1100`], `194` `XX-XXX0` with child codes), all with `method: 'group-fallback'`. The remaining `809` codes are leaf occupations (`802` non-`0` + `7` OEWS-consolidated `XX-XXX0` codes with no child codes: `13-1020`, `13-2020`, `29-2010`, `31-1120`, `39-7010`, `47-4090`, `51-2090`).
- **Skill levels:** UK jobs carry `skillLevel` `1`–`4`; all `1,111` US docs carry `skillLevel: 0`.
- **Link graph under `JOB_LINKS_MAX = 10` and `LINK_MIN_OVERLAP = 0.1`:**
  - **UK:** `24` of `412` jobs have `0` links (`5443` Florists with `0` skills + `23` jobs with skills scoring `< 0.1`), `p10 / p50 / p90` links = `1 / 7 / 10`, 3-move reach = `7 / 36 / 67`, depth-`0..2` unique reads = `min 1 / p50 20 / p90 31 / max 46` (total depth-`0..3` nodes = `p50 37 / p90 68 / max 119`).
  - **US (excluding umbrella targets, keeping umbrella sources):** `33` of `809` leaf jobs (`49` of `1,111` total (planned before the review's broad-occupation rule; the dry run on 28 Dec 2026 found **59** of 1,111, see tasks 5.1)) have `0` links, `p10 / p50 / p90` links = `2 / 10 / 10`, 3-move reach = `13 / 46 / 88`, depth-`0..2` unique reads = `min 1 / p50 22 / p90 39 / max 67` (total depth-`0..3` nodes = `p50 47 / p90 89 / max 168`).

## Goals / Non-Goals

**Goals:**

- Store job links and national pay directly on `uk_soc_skills` / `usa_soc_skills` beside `neighbourSkills` so 6a+ and 6b read bounded single docs from the existing `2000`-entry TTL cache (`CODE_STANDARDS.md` §7).
- Generalize `neighbourSkillsFor` into one unordered-pair `overlap` pass (`socConnectionsFor`) in `shared/utils/skills.ts` instead of duplicating the all-pairs loop.
- Exclude US umbrella groups as link targets while still giving umbrella groups outgoing links to concrete leaf jobs.
- Use official `salary_benchmarks` national pay (`ASHE` / `BLS OEWS`) at import so 6b can apply the user's area modifier (`getMacroBaselines` + `calculateRegionalModifier`) in 1 cached call instead of reading regional occupation pay for every linked job.

**Non-Goals:**

- Building the 6b career tree, rating formula, filters, UI, or credits, or building 6a+ "Other roles for you" endpoints or Reed searches.
- Adding new Firestore collections, `firestore.rules` entries, or API routes.
- Importing O\*NET Job Zones for US skill levels.

## Decisions & Architecture Layer by Layer

### 1. Storage Choice & Document Shape (`shared/utils/skills.ts`)

- **Why existing `uk_soc_skills` / `usa_soc_skills` docs instead of a new collection (`CODE_STANDARDS.md` §7):**
  - `CODE_STANDARDS.md` §7 assigns one collection per external source table; `links` are derived from the same ESCO skills table already in `uk_soc_skills` / `usa_soc_skills` (plus `salary_benchmarks` national pay), exactly like `neighbourSkills`.
  - Storing `links` on `SocSkillsDoc` means 6a+ and 6b fetch a job's skills, national pay, and links in **one** cached read (`getSocSkills` / `getSocLinks`), with zero new security rules, zero extra seed files, and zero cache duplication.
- **Doc-size impact & 6b read bound:**
  - Each `SocJobLink` adds ~~`145` bytes of JSON (~~`1.5 KB` max for `10` links). Total sizes become ~`12.1 MB` UK (`max ~172 KB`) and ~`20.4 MB` US (`max ~89 KB`), well within `MAX_DOC_BYTES = 900 KiB` and `BATCH_BYTES = 8 MiB` (`2` UK batches, `3` US batches).
  - Because each link already embeds `title`, `overlap`, `nationalPay`, `payChange`, `payChangePct`, and `skillLevel`, 6b builds a 3-move tree by reading **depth `0..2` only** (median `20` UK / `22` US docs, max `46` UK / `67` US docs — never a whole collection, and `0` Firestore reads once warmed in the `2000`-entry 6-hour cache).
- **Exact types in `shared/utils/skills.ts` (relative imports only, `CODE_STANDARDS.md` §8):**
  - Constants: `LINK_MIN_OVERLAP = 0.1`, `JOB_LINKS_MAX = 10`, `LINK_OVERLAP_DECIMALS = 1e6`, `PAY_CHANGE_DECIMALS = 1e4`.
  - `SocJobLink`: `{ soc: string; title: string; overlap: number; nationalPay: number | null; payChange: number | null; payChangePct: number | null; skillLevel: number }`.
  - Optional fields added to `SocSkillsDoc` (backward-compatible with pre-6a fixtures/docs): `nationalPay?: number | null`, `payYear?: number | null`, `isUmbrella?: boolean` (set `true` on the `302` US umbrella groups), and `links?: SocJobLink[]`.

### 2. Pure Link Rule, Ties, Direction & Umbrella Groups (`shared/utils/skills.ts`)

- **Single pairwise pass (`socConnectionsFor`):**
  - Replaces the inner loop of `neighbourSkillsFor` with one unordered-pair (`i < j`) `overlap(weights[i], weights[j])` pass over one country's units, updating both `(i, j)` and `(j, i)` whenever `score >= LINK_MIN_OVERLAP` (`0.1`) or `score >= CLOSE_OVERLAP` (`0.3`).
  - `neighbourSkillsFor(units)` stays exported as a one-line wrapper returning `socConnectionsFor(units).neighbours`, preserving its signature with zero duplicated logic.
- **One-way top 10 (`JOB_LINKS_MAX = 10`):**
  - Candidates per source job (`score >= LINK_MIN_OVERLAP`, excluding self and any excluded target) sort by `b.overlap - a.overlap || a.soc.localeCompare(b.soc)`, capped at `10`.
  - **Why one-way rather than symmetric:** forcing symmetry increases max degree from `10` to `23` (UK) and `53`–`56` (US), bloating generic hubs and distorting 6b's branching factor.
- **US umbrella detection (`isUsUmbrellaSoc(soc, allSocs)`):**
  - Pure function using only the `usa_soc_skills` SOC set: returns `false` unless `soc.endsWith('0')`; returns `true` for `'00-0000'` or any `XX-0000` (`XX-`), `XX-X000` (`XX-X`), `XX-XX00` (`XX-XX`), or `XX-XXX0` (`XX-XXX`) code that has at least one other code in `allSocs` matching its prefix.
  - Verified on all `1,111` `usa_soc_skills` docs: identifies all `302` umbrella codes (`isUmbrella: true`, excluded as link targets) and keeps all `809` leaf jobs (including the `7` OEWS-consolidated `XX-XXX0` leaf jobs) eligible as targets. Umbrella sources still receive outgoing `links` to non-umbrella leaf jobs so users holding an umbrella code see concrete next jobs.
  - **Broad occupations leave out their own sub-jobs** (Claude review): an `XX-XXX0` umbrella with children gets no link to any code starting with its first six characters (its own sub-jobs), so `15-1250` doesn't "move" to `15-1252` Software Developers, the same job under a narrower name. Wider umbrellas (`XX-XX00`, `XX-X000`, `XX-0000`, `00-0000`) keep their sub-jobs as targets: there the sub-jobs are the real spread of jobs, and leaving them out sent `15-1200` Computer Occupations to ATM repairers and drafters (checked on `.emulator-seed/usa_soc_skills.ndjson`). `socConnectionsFor` takes this as an option (`excludedTargetsFor(soc)` or similar), not a US special case inside the loop.
- **No-link jobs (`24` UK, `33` US leaf / `49` US total planned, `59` found by the dry run):**
  - Store `links: []` rather than inventing minor-group fallbacks (many minor siblings like `5443` Florists → `5441` Glass makers or `2463` Clergy → `2461` Social workers are unrelated and violate the `0.1` floor). 6b renders a clear empty state or falls back to the user's CV skills (its existing no-job path).

### 3. National Pay, Regional Scaling in 6b, and Skill Levels (`scripts/import-esco-skills.ts`, `shared/utils/skills.ts`)

- **Import pay source (`salary_benchmarks`):**
  - Helper `nationalPayFromDocs(docs, country)` (reusing `isValidSocCode` from `../shared/utils/consumerAccount` and `pinToSingleYear` from `../shared/utils/benchmarkYear`, both alias-free relative imports) picks the newest `year` per SOC (`country === 'UK' | 'USA'`) and accepts `salary > 0`.
  - `loadNationalPay(flags, country)` reads `.emulator-seed/salary_benchmarks.ndjson` in dry run and `--emulator` (failing with a `pnpm seed:pull` message if missing), and queries `salary_benchmarks` read-only in `--production` (dry run and `--execute`).
  - For each link: `payChange = targetPay - sourcePay` and `payChangePct = round4((targetPay - sourcePay) / sourcePay)` when both have `nationalPay > 0` (and `sourcePay > 0`); otherwise `nationalPay: null` (when missing), `payChange: null`, `payChangePct: null`.
- **How 6b gets the user's area pay without per-job regional reads:**
  - _A suggestion for 6b, not decided here:_ 6b makes **1 cached call to `getMacroBaselines(country, region)` (`server/utils/engine/baselines.ts`) and scales each link's `nationalPay` and `payChange` by `calculateRegionalModifier(macroRegional?.p50, macroNational?.p50)` (`shared/utils/math.ts`), preserving `payChangePct` across all edges without querying `uk_regional_occupation_benchmarks` or `regional_salary_benchmarks` for every node in the tree.
- **Direction without US skill levels:**
  - `SocJobLink.skillLevel` stores the target job's `skillLevel` (`1`–`4` in UK, `0` in US). In the UK, 6b can inspect both `payChange` and `skillLevel`; in the US, where `skillLevel === 0` everywhere, `payChange > 0` (`payChangePct > 0`) is the sole signal of moving "up".

### 4. Cached Server Read Helper (`server/utils/skills.ts`)

- Add `SocLinksResult` and `getSocLinks(soc, options?)` in `server/utils/skills.ts`, delegating directly to `getSocSkills(soc, options)` and mapping `{ soc, country, title, nationalPay: doc.nationalPay ?? null, payYear: doc.payYear ?? null, skillLevel: doc.skillLevel, isUmbrella: doc.isUmbrella === true, links: doc.links ?? [] }`.
- Reuses `SKILLS_CACHE_MAX_ENTRIES = 2000` (fits all `412 + 1,111 = 1,523` jobs), `SKILLS_CACHE_TTL_MS = 6h`, `singleFlight`, `usAccountsActive` gating, and uncached Firestore error propagation. No Nitro API route is added in 6a.

## Risks / Trade-offs

- **Pre-import gap between deploy and Task 8 production import:** between merging code and running `pnpm import:esco:production --execute` / `pnpm import:esco:usa:production --execute`, existing Firestore docs lack `links` and `nationalPay`. `getSocLinks` safely defaults missing fields (`links: []`, `nationalPay: null`) and 6a+ / 6b are not yet deployed, so zero user-facing impact occurs.
- **Pay on links goes stale until the import runs again:** a new ASHE or BLS year arrives by admin upload, and the links keep the old figures until `import:esco` runs for that country. `payYear` is stored and printed by the import summary, and `DEV.md` says to re-run the import after a pay upload. The import reads ESCO files from `~/amiunderpaid-data`, so it can't run from the admin upload itself.
- **Static regional modifier in 6b vs per-occupation regional ASHE/BLS (6b's call):** using `calculateRegionalModifier` across the 3-move tree trades exact per-job regional occupation pay for bounded latency (1 cached macro read instead of 40–100 regional lookups). Individual paths or top 6a+ cards can still call `typicalPayFor` / `typicalPayForUs` on demand for the few roles shown in detail.
- **Plain `tsx` script compatibility (`CODE_STANDARDS.md` §8):** importing `pinToSingleYear` and `isValidSocCode` into `scripts/import-esco-skills.ts` must use relative paths and zero Nuxt `~~`/`~` aliases anywhere down the import tree; the existing `"runs under plain tsx"` test in `scripts/tests/import-esco-skills.spec.ts` enforces this automatically.
