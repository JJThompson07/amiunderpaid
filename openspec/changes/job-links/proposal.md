<!-- cspell:ignore esco isco oews -->

# Proposal: Job-to-Job Skill Links (Phase 6a)

## Why

Sub-phases **6a+** ("Other roles for you") and **6b** ("Define Your Path" career tree, with its 5 strongest paths free and the rest blurred behind 1 credit) need every UK SOC 2020 unit group and US SOC 2018 job group to carry precomputed skill links to its closest jobs alongside official pay changes, so the server can build and rank a user's 3-move tree in milliseconds without reading a whole Firestore collection or leaking locked paths to the browser (`CODE_STANDARDS.md` §7; `docs/user-login-feature/user-login-feature.md`, "Phase 6 decisions" and "6a decisions (Josh, 28 Dec 2026)"). Phase **6a** (`job-links`) computes and stores those links during the existing ESCO skills import and exposes one cached server read helper (`getSocLinks`), with nothing on screen yet.

## What Changes

- **Store `links`, `nationalPay`, `payYear`, and `isUmbrella` on each job's existing skills doc (`shared/utils/skills.ts`):**
  - Keep all job-link data on `uk_soc_skills` (`uk-<soc>-esco-v1.2.1`) and `usa_soc_skills` (`usa-<soc>-esco-v1.2.1`) beside `neighbourSkills` instead of creating a new collection: links are derived from the same ESCO skills dataset plus `salary_benchmarks` national pay (not a separate source table under `CODE_STANDARDS.md` §7), add at most `~1.5 KB` per doc (`max ~172 KB` UK, `~89 KB` US, well under `MAX_DOC_BYTES = 900 KiB`), and let `getSocSkills` / `getSocLinks` reuse the single-doc `2000`-entry TTL cache so 6b builds a 3-move tree from a small bounded set of reads (`20` UK / `22` US median depth-`0..2` docs, `46` UK / `67` US worst case; `0` reads when warm).
  - Add `SocJobLink` (`soc`, `title`, `overlap`, `nationalPay`, `payChange`, `payChangePct`, `skillLevel`) and optional `nationalPay`, `payYear`, `isUmbrella`, `links` fields on `SocSkillsDoc`.
  - Keep UK `skillLevel` (`1`–`4`) on each link (and `0` for US docs, where O\*NET Job Zones are absent so 6b uses `payChange` alone to measure moving "up").
- **Generalise the single pairwise overlap pass in `shared/utils/skills.ts` (no twin of `neighbourSkillsFor`):**
  - Add `LINK_MIN_OVERLAP = 0.1`, `JOB_LINKS_MAX = 10`, `isUsUmbrellaSoc(soc, allSocs)`, and `socConnectionsFor(units, options?)`, computing both `neighbourSkills` (`overlap >= CLOSE_OVERLAP = 0.3`) and `links` (`overlap >= LINK_MIN_OVERLAP = 0.1`) in one unordered-pair (`i < j`) `overlap` loop (cutting pairwise work in half). Keep `neighbourSkillsFor` as a thin backwards-compatible wrapper around `socConnectionsFor`.
  - **One-way top 10:** each job keeps up to `10` closest jobs within its own country (`uk` to `uk`, `usa` to `usa`), sorted by `overlap` descending then `soc` ascending. Forced symmetry is rejected because it blows past the ~10 cap (`max 23` UK, `53`–`56` US) and inflates generic hubs.
  - **US umbrella groups (`302` of `1,111` codes in `usa_soc_skills`):** detected directly from the `usa_soc_skills` SOC set (`00-0000`, `XX-0000`, `XX-X000`, `XX-XX00`, and `XX-XXX0` codes that have child codes in `usa_soc_skills`, preserving the `7` OEWS-consolidated leaf codes ending in `0` such as `13-1020` and `31-1120` as real jobs). Umbrella groups are **excluded as link targets** (preventing self-referential loops like `15-1252` → `15-1250`), while **still receiving outgoing `links`** to non-umbrella leaf jobs so users whose saved job group is an umbrella code still get concrete destinations.
  - **A broad occupation leaves out its own sub-jobs** (Claude review, 28 Dec 2026): an umbrella code at the narrowest level (`XX-XXX0` with children, e.g. `15-1250` Software and Web Developers, Programmers, and Testers) gets no outgoing link to its own sub-jobs (`15-1251`–`15-1259`), because those are the same job under a narrower name, not a move (checked on the seed data: `15-1250`'s links become Network and Computer Systems Administrators, Computer Systems Analysts and similar instead of Software Developers at `0.61`). Wider groups (`XX-XX00`, `XX-X000`, `XX-0000`, `00-0000`) keep their sub-jobs, because there the sub-jobs are the real spread of jobs (excluding them sent `15-1200` Computer Occupations to ATM repairers and drafters).
  - **Jobs with no links (`24` UK docs, `33` US leaf docs / `49` US total planned, `59` found by the dry run after the broad-occupation rule):** store `links: []` honestly rather than fabricating sub-threshold or SOC minor-group fallbacks (many minor siblings like Florists → Glass makers are unrelated); 6b handles empty-link jobs with a clear empty state or by starting from the user's CV skills.
- **Official national pay at import and regional scaling in 6b (`scripts/import-esco-skills.ts`, `shared/utils/skills.ts`):**
  - Read official national median pay (`salary_benchmarks`, `country === 'UK' | 'USA'`, newest `year` per SOC via `pinToSingleYear` from `shared/utils/benchmarkYear.ts`, taking `salary > 0` — ASHE for UK, BLS OEWS for US, never Reed or Jooble per `CODE_STANDARDS.md` §9.9). On dry run and `--emulator`, read `.emulator-seed/salary_benchmarks.ndjson` (zero Firestore reads); on `--production` (dry run and `--execute`), read `salary_benchmarks` read-only from Firestore.
  - Store `nationalPay` on both `SocSkillsDoc` and each `SocJobLink`, alongside precomputed `payChange` and `payChangePct`, so 6b can show pay across the whole tree without a read per linked job. How 6b turns national pay into the user's area pay (for example one cached `getMacroBaselines` call and `calculateRegionalModifier` from `shared/utils/math.ts`) is a suggestion only, settled when 6b is planned.
  - **Pay on links is a copy, so it is refreshed with the pay data** (Claude review): `salary_benchmarks` gets a new year by an admin upload (`server/api/admin/seed.post.ts`), and the copy on the links only changes when the skills import runs again. Each doc keeps `payYear`, the import summary prints it, and `DEV.md` gains a line: after uploading a new ASHE or BLS year, re-run the skills import for that country.
  - Jobs with no published national median (`21` UK SOCs, `0` US SOCs) stay in `links` with `nationalPay: null`, `payChange: null`, and `payChangePct: null`.
- **Extend `scripts/import-esco-skills.ts` and `server/utils/skills.ts` with unit tests:**
  - Extend `withScoringView`, `buildImportPayload`, `buildUsImportPayload`, `renderSummary`, and `renderUsSummary` in `scripts/import-esco-skills.ts` (dry run + `--execute`, both countries, `batchDocs` 500-doc / `8 MiB` byte limit).
  - Add `getSocLinks(soc, options?)` to `server/utils/skills.ts`, delegating to `getSocSkills` (reusing the `2000`-entry 6h TTL cache, `singleFlight`, `usAccountsActive` check, and uncached error propagation) so 6a+ and 6b share one cached read path. No API endpoint is added in 6a.

## Scope

Phase **6a** (`job-links`) from `docs/user-login-feature/user-login-feature.md`: `shared/utils/skills.ts` + `shared/utils/tests/skills.spec.ts`, `scripts/import-esco-skills.ts` + `scripts/tests/import-esco-skills.spec.ts`, `server/utils/skills.ts` + `server/utils/tests/skills.spec.ts`, and post-merge production re-import of `uk_soc_skills` and `usa_soc_skills` (plus `pnpm seed:pull` verification) before archiving.

## Non-goals

- Career tree traversal, path rating, filters, UI, PDF/share reports, AI wording, or credits (Phases **6b**–**6e**).
- "Other roles for you" feature logic, profile toggles, or Reed search integration (**6a+**).
- New API endpoints (none needed until **6a+** / **6b**), new Firestore collections, `firestore.rules` changes, or UI / Playwright e2e tests (nothing on screen).
- O\*NET Job Zones import for US skill levels.

## Capabilities

### New Capabilities

- _(None — extends `skills-data-import`.)_

### Modified Capabilities

- `skills-data-import`: Extends the UK and US offline ESCO imports and `shared/utils/skills.ts` to compute per-job `links` (top 10 within-country, weighted `overlap >= 0.1`, US umbrella targets excluded while receiving outgoing links, official `salary_benchmarks` national pay and pay deltas, UK `skillLevel`), generalizes `neighbourSkillsFor` into `socConnectionsFor`, and adds the cached `getSocLinks` helper to `server/utils/skills.ts`.

## Impact

- **Dependencies (`package.json`):** None.
- **New files:** _(None — all production and test changes extend existing modules; only this OpenSpec change `openspec/changes/job-links/` is added.)_
- **Modified files:**
  - `shared/utils/skills.ts`, `shared/utils/tests/skills.spec.ts`
  - `scripts/import-esco-skills.ts`, `scripts/tests/import-esco-skills.spec.ts`
  - `server/utils/skills.ts`, `server/utils/tests/skills.spec.ts`
- **Untouched:** `firestore.rules`, `app/**`, `server/api/**`, `i18n/**`, `e2e/**`, `nuxt.config.ts`, `vitest.config.ts`.
