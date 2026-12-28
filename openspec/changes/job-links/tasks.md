<!-- cspell:ignore esco isco oews -->

## 1. Pre-flight Checks (CODE_STANDARDS §10 — Verify Input Data)

- [ ] 1.1 Confirm local snapshot and data sources exist before implementation:
  - `.emulator-seed/salary_benchmarks.ndjson` (UK and USA national benchmarks; run `pnpm seed:pull` if absent).
  - `.emulator-seed/usa_job_groups.ndjson` (`1,111` US job groups) and `~/amiunderpaid-data/` ESCO + O\*NET sources required by `scripts/import-esco-skills.ts`.
  - Confirm zero new files are created outside `openspec/changes/job-links/`, because every 6a capability extends `shared/utils/skills.ts`, `scripts/import-esco-skills.ts`, and `server/utils/skills.ts`.

## 2. Generalize Shared Overlap Pass & Link Types (`shared/utils/skills.ts`)

- [x] 2.1 Update `shared/utils/skills.ts` using relative imports only (`CODE_STANDARDS.md` §8) and `T[]` array types (`CODE_STANDARDS.md` §11):
  - Add constants `LINK_MIN_OVERLAP = 0.1`, `JOB_LINKS_MAX = 10`, `LINK_OVERLAP_DECIMALS = 1e6`, and `PAY_CHANGE_DECIMALS = 1e4`.
  - Add types `SocJobLink` (`soc`, `title`, `overlap`, `nationalPay`, `payChange`, `payChangePct`, `skillLevel`), `NationalPayInfo` (`{ nationalPay: number; payYear: number }`), and `SocConnections` (`{ neighbours: Map<string, SocNeighbourSkill[]>; links: Map<string, SocJobLink[]> }`).
  - Add optional `nationalPay?: number | null`, `payYear?: number | null`, `isUmbrella?: boolean`, and `links?: SocJobLink[]` fields on `SocSkillsDoc`.
  - Add pure helper `isUsUmbrellaSoc(soc: string, allSocs: ReadonlySet<string>): boolean` identifying US umbrella codes directly from the `usa_soc_skills` SOC set (`00-0000`, `XX-0000`, `XX-X000`, `XX-XX00`, and `XX-XXX0` codes with at least one child code in `allSocs`, preserving OEWS-consolidated leaf codes without children such as `13-1020` and `31-1120`).
  - Generalize `neighbourSkillsFor` into `socConnectionsFor(units, options?)` (computing both `neighbourSkills` at `>= CLOSE_OVERLAP` and one-way top-`10` `links` at `>= LINK_MIN_OVERLAP` in a single unordered-pair `i < j` `overlap` pass over one country's jobs, sorting links by `overlap` descending then `soc` ascending, excluding targets where `excludedTargets?.has(soc)` — US umbrella groups — while still giving umbrella sources outgoing links, leaving an `XX-XXX0` umbrella's own sub-jobs out of its links (wider umbrellas keep theirs), and computing `payChange` / `payChangePct` from `nationalPayBySoc`, leaving them `null` when either job lacks pay). Keep `neighbourSkillsFor(units)` as a thin wrapper delegating to `socConnectionsFor(units).neighbours`.
- [x] 2.2 Update `shared/utils/tests/skills.spec.ts` to verify `isUsUmbrellaSoc` (major/minor/broad with children vs `15-1200`/`31-1100` vs OEWS leaf `13-1020`/`31-1120` vs `15-1252`), `socConnectionsFor` (cap of `10`, floor of `0.1`, deterministic tie-breaking by ascending `soc`, one-way non-symmetry, empty-skills / zero-link jobs returning `[]`, US umbrella excluded as target while receiving outgoing links, `15-1250` not linking to `15-1252` while `15-1200` may, `nationalPay`/`payChange`/`payChangePct` including `null` pay on source or target), and unchanged `neighbourSkillsFor` behaviour at ≥80% per-file coverage across all four metrics.

## 3. Extend Offline Import for Links & Official National Pay (`scripts/import-esco-skills.ts`)

- [x] 3.1 Extend `scripts/import-esco-skills.ts` using relative imports only (`CODE_STANDARDS.md` §8):
  - Import `isValidSocCode` from `../shared/utils/consumerAccount` and `pinToSingleYear` from `../shared/utils/benchmarkYear`.
  - Add pure helpers `parseSalaryBenchmarksNdjson(text, country)` and `nationalPayFromDocs(docs, country)` selecting the newest `year` per valid SOC (`pinToSingleYear`, `salary > 0`) for `'UK'` or `'USA'`, plus `loadNationalPay(flags, country)` reading `.emulator-seed/salary_benchmarks.ndjson` (throwing a `pnpm seed:pull` error if missing) for dry run / `--emulator` and querying `salary_benchmarks` read-only (`where('country', '==', ...).select('id_code', 'year', 'salary')`) for `--production` (both dry run and `--execute`).
  - Generalize `withScoringView(docs, country, importedAt, nationalPayBySoc?)` to identify US umbrella codes via `isUsUmbrellaSoc`, call `socConnectionsFor` once (reusing the single pairwise overlap pass), attach `nationalPay`, `payYear`, `...(isUmbrella ? { isUmbrella: true } : {})`, `neighbourSkills`, and `links` to every `SocSkillsDoc`, and enforce `MAX_DOC_BYTES` (`900 KiB`).
  - Update `buildImportPayload`, `buildUsImportPayload`, `ukPayload`, and `usPayload` to pass `nationalPayBySoc` into `withScoringView`, keeping dry runs completely free of Firestore writes (`--production` dry run reads only).
  - Update `renderSummary` and `renderUsSummary` to print the pay year used, national pay counts, zero-link counts, median link count, total/max doc byte sizes, and sample doc links.
- [x] 3.2 Update `scripts/tests/import-esco-skills.spec.ts` to verify `parseSalaryBenchmarksNdjson` and `nationalPayFromDocs` (latest year per SOC, ignoring other countries, invalid SOCs, and `salary <= 0`), `buildImportPayload` and `buildUsImportPayload` populating `nationalPay`, `payYear`, `isUmbrella`, `links`, missing-pay jobs (`nationalPay: null`, `payChange: null`, `payChangePct: null`), zero-link jobs (`links: []`), umbrella source/target rules, `MAX_DOC_BYTES` enforcement, `renderSummary` / `renderUsSummary` output, and that the `"runs under plain tsx"` import-graph test passes with zero `~~`, `~`, or `#` aliases across `benchmarkYear.ts` and `consumerAccount.ts` (≥80% per-file coverage).

- [x] 3.3 Add a line to `DEV.md` (the data section): after uploading a new ASHE or BLS year to `salary_benchmarks`, re-run the skills import for that country (`pnpm import:esco:production` / `pnpm import:esco:usa:production`, dry run then `--execute`) so job links carry the new pay.

## 4. Extend Cached Server Skills Read Helper (`server/utils/skills.ts`)

- [x] 4.1 Extend `server/utils/skills.ts` (reusing `getSocSkills`, `SKILLS_CACHE_MAX_ENTRIES = 2000`, `SKILLS_CACHE_TTL_MS = 6h`, `singleFlight`, and `usAccountsActive` gating with zero duplicated cache or Firestore logic):
  - Export `SocLinksResult` (`{ soc, country, title, nationalPay, payYear, skillLevel, isUmbrella, links }`) and `getSocLinks(soc, options?: SkillsOptions): Promise<SocLinksResult | null>`.
  - Delegate directly to `getSocSkills(soc, options)`: return `null` on invalid SOCs, missing docs, or US codes while `usAccountsActive` is `false`; default missing `links` to `[]`, missing `nationalPay`/`payYear` to `null`, and `isUmbrella` to `false` (`doc.isUmbrella === true`); propagate Firestore read errors uncached.
- [x] 4.2 Update `server/utils/tests/skills.spec.ts` to test `getSocLinks` for UK and US jobs (including `nationalPay`, `payYear`, `skillLevel`, `isUmbrella`, and `links`), pre-6a docs lacking `links`/`nationalPay`, zero-link jobs (`links: []`), invalid/missing SOCs returning `null` without querying Firestore, US codes returning `null` when `usAccountsEnabled` is `false` without querying Firestore, cache sharing with `getSocSkills`, and uncached Firestore error propagation (≥80% per-file coverage).

## 5. Local Verification Gate (`CODE_STANDARDS.md` §5 & `AGENTS.md` §3)

- [x] 5.1 Run both offline dry runs (`pnpm import:esco` and `pnpm import:esco:usa`), verify zero errors, and confirm:
  - UK: `412` unit groups (`391` with national pay, `21` without; `24` with `0` links; median `7` links), max doc size well under `900 KiB`, total ~`12.1 MB` (fits `BATCH_BYTES = 8 MiB` in `2` batches).
  - US: `1,111` job groups (`1,111` with national pay; `302` marked `isUmbrella: true` and excluded as targets while receiving outgoing links; `33` leaf jobs / `49` total with `0` links; median `10` links), max doc size well under `900 KiB`, total ~`20.4 MB` (fits `BATCH_BYTES = 8 MiB` in `3` batches).
  - _Ran 28 Dec 2026 on the seed data: UK 412 jobs, 391 with pay (years 2025, 2026), 21 without, median 7 links, 24 with none, 12.0 MB, largest doc 172 KB. US 1,111 groups, all with pay, 302 umbrella groups, median 10 links, **59** with none (10 more than the 49 planned: the broad-occupation rule from the review leaves some with nothing outside their own sub-jobs), 20.3 MB, largest doc 89 KB._
- [x] 5.2 Run both emulator imports (`pnpm import:esco:emulator --execute` and `pnpm import:esco:usa:emulator --execute` with `pnpm dev` stopped) and verify `413` `uk_soc_skills` docs and `1,112` `usa_soc_skills` docs populate in the emulator without touching production.
- [ ] 5.3 Run `pnpm test:verify` (`pnpm lint`, `pnpm test:coverage` with ≥80% per-file coverage across all four metrics, `pnpm test:e2e`, `pnpm test:rules`) and fix any failures.
- [ ] 5.4 Run `agy-pr-review -p -b main`, verify each finding against the code, fix real issues in separate commits, re-run `pnpm test:verify`, and confirm `[APPROVE AND MERGE]`.

## 6. Post-Merge Production Rollout & Archive (CODE_STANDARDS §10 & AGENTS.md Phase 3.5)

- [ ] 6.1 Merge the implementation PR to `main` (code only; `uk_soc_skills` and `usa_soc_skills` re-import waits for post-merge rollout with Josh's go-ahead).
- [ ] 6.2 Pre-flight before production writes (`CODE_STANDARDS.md` §10): run read-only `pnpm import:esco:production` and `pnpm import:esco:usa:production` (no `--execute`), confirm live `usa_job_groups` (`1,111`), live `salary_benchmarks` national pay counts, zero-link counts, and max/total doc sizes stay within `MAX_DOC_BYTES` (`900 KiB`) and `BATCH_BYTES` (`8 MiB`), and obtain Josh's go-ahead.
- [ ] 6.3 Execute production re-imports (`pnpm import:esco:production --execute` and `pnpm import:esco:usa:production --execute`), then run a read-only verification against production `uk_soc_skills` (`413` docs including `uk-summary-esco-v1.2.1`) and `usa_soc_skills` (`1,112` docs including `usa-summary-esco-v1.2.1`), spot-checking `uk-2134-esco-v1.2.1`, `uk-2253-esco-v1.2.1` (`nationalPay: null`), `uk-5443-esco-v1.2.1` (`links: []`), `usa-15-1252-esco-v1.2.1` (no umbrella targets), `usa-15-1250-esco-v1.2.1` (`isUmbrella: true`, outgoing links to leaf jobs, none to its own `15-125x` sub-jobs), `usa-13-1020-esco-v1.2.1` (OEWS leaf), and `usa-00-0000-esco-v1.2.1` (`links: []`).
- [ ] 6.4 Run `pnpm seed:pull` to refresh local `.emulator-seed/` snapshots from production and confirm `pnpm dev` loads the updated `uk_soc_skills` and `usa_soc_skills` docs cleanly into emulators.
- [ ] 6.5 Archive `job-links` (`pnpm dlx @fission-ai/openspec archive job-links --yes`) and sync `openspec/specs/skills-data-import/spec.md` in a follow-up PR (`AGENTS.md` Phase 3 step 5).
