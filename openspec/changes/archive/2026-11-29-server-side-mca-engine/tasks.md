## 1. Pre-flight (verify real state before changing behaviour)

- [x] 1.1 Re-confirm the regional-modifier bug against live data. Count UK `regional_salary_benchmarks` with `searchTitle:"all employees"` (expect 0) and `searchTitle:"all"` (expect ~782), in both Algolia and Firestore. Record London's and four other UK locations' newest all-roles medians.
- [x] 1.2 Sample 3 Firestore `salary_benchmarks` docs (UK national, USA national, UK regional) and confirm the field names the engine will query: `country`, `id_code`, `searchTitle`, `searchLocation`, `year`, `salary`, `avg_salary`, `salary_{10,25,75,90}_pt`. If a field differs, update design D3 before writing code.
- [x] 1.3 Confirm `ALGOLIA_SEARCH_API_KEY` is set in Vercel Production and Preview env, by name only (`vercel env ls`). Never print values.
- [x] 1.4 Build a "before" table: run 5 UK location searches (London, Manchester, Edinburgh, Cardiff, Cornwall) × 2 roles locally against current `main`, and record the MCA score, modifier and percentiles. Use cached results only; don't re-trigger live provider calls to collect this.

_Pre-flight results (2026-11-29, read-only against production):_

- **1.1:** UK `regional_salary_benchmarks` with `searchTitle:"all employees"`: Algolia 0, Firestore 0. With `searchTitle:"all"`: Algolia 782, Firestore 782. The bug is confirmed. UK national all-employees (`searchLocation:"united kingdom"`): 2025 £39,039, 2026 £40,911. Newest (2026) all-roles medians: London £53,132, Manchester £42,553, Edinburgh £44,574, Cardiff £39,806, Cornwall £35,891.
- **1.2:** Field names match design D3. One nuance: an old 2021 UK national all-employees doc uses `searchLocation:"uk"`. The current years use `"united kingdom"`, which the engine queries, so the 2021 doc is never read. UK regional all-roles docs carry an ONS geography code in `id_code` (e.g. `S12000033`), not a SOC. `uk_job_groups/2134` and `usa_job_groups/00-0000` exist with `group_name` and `titles`.
- **1.3:** `ALGOLIA_SEARCH_API_KEY` is set in Vercel Preview and Production (names only).
- **1.4:** The "before" table holds the live tier empty, so no provider calls (Adzuna quota) and the comparison isolates the baseline change. Baselines use today's composable Algolia filters. SOC 2134 at £45,000 scores 35 in all five locations; SOC 7111 at £24,000 scores 27 in all five. The modifier is 1.0 everywhere. The table is kept for the 6.1 comparison.

## 2. Engine utilities (code + tests together)

- [x] 2.1 `server/utils/engine/types.ts`: `RoleResolution`, `ResolutionMethod`, confidence constants, `Baselines`, `EngineInput`, `EngineOutput`.
- [x] 2.2 `server/utils/engine/resolveRole.ts`. Extract `findSynonymMatches(country, title)` from `server/api/engine/match-title.get.ts`, then add `resolveRole` per design D2: code check by doc id, exact synonym, fuzzy port of `useMarketData.resolveUk/UsaIdentity` with "(Group)" parsing, generic fallback, and up to 5 distinct-group alternatives.
  - Build the server Algolia client from `config.algoliaApplicationId` + `config.algoliaSearchApiKey`.
  - Algolia/Firestore failures fall through to the next tier and are logged without credentials (§9.6).
  - Tests: `server/utils/engine/tests/resolveRole.spec.ts`, covering every cascade branch, an unknown supplied code, ambiguity and Algolia errors. Port the existing `useMarketData.spec.ts` resolution cases as regression cases.
- [x] 2.3 Register `algoliaSearchApiKey: process.env.ALGOLIA_SEARCH_API_KEY` in private `runtimeConfig` in `nuxt.config.ts` (§9.2).
- [x] 2.4 Refactor `server/api/engine/match-title.get.ts` to call `findSynonymMatches`. Keep its response shape; update `server/api/engine/tests/`.
- [x] 2.5 `server/utils/engine/baselines.ts`: `getMacroBaselines`, `getMicroBaselines` per design D3. Use equality-only Firestore queries and `pinToSingleYear`; UK regional macro reads `searchTitle == 'all'`. Add the bounded TTL cache (6h, 2,000 entries; on write sweep expired, then FIFO-evict the oldest if still at cap).
  - Tests: `server/utils/engine/tests/baselines.spec.ts`. Cover UK/USA national, the UK regional modifier records, two-year pinning, a missing region, cache hit/expiry/eviction, and a Firestore error (the macro falls back to null, not to the old hard-coded 35,000).
- [x] 2.6 `server/utils/engine/computeBenchmark.ts`. Resolve, then baselines ∥ live via `event.$fetch('/api/market-data/salary')`, then build `EngineContext` and score with `calculate{UK,USA}BenchmarkScore`.
  - A live failure gives `live: null` and scoring continues.
  - Tests: `server/utils/engine/tests/computeBenchmark.spec.ts`. Cover the full path, the live 503, no salary (score null), no micro and no live (score null), and USA vs UK scorer selection.

## 3. Internal endpoint

- [x] 3.1 `server/api/engine/benchmark.get.ts` per design D5. Validate `country ∈ {UK, USA}` and title-or-soc, return 400 with an opaque message, and clamp `salary` to a positive finite number.
  - Tests: `server/api/engine/tests/benchmark.get.spec.ts`, covering validation, a success shape and propagation of a misconfiguration (500).

## 4. Client switch-over

- [x] 4.1 `app/composables/useLocationEngine.ts`: replace `fetchHistogram`, the identity resolvers and the macro/micro fetches with one `$fetch('/api/engine/benchmark')` inside the existing `useAsyncData`. Populate `useJobs().distributionData` (through `sanitizeAdzunaData`, renamed to `sanitizeMarketData` in `remove-adzuna-official-industry-trends`) and the `useMarketData` state refs from the response. Keep `UseLocationEngineReturn` unchanged. `mcaScore` still calls the scorer client-side, from the returned context plus the live `userSalary`.
  - Update `app/composables/tests/useLocationEngine.spec.ts`, mocking `$fetch` for the endpoint. Cover the score path, no-data path, ambiguity alternatives → `ambiguousMatches` and the National redirect watcher.
- [x] 4.2 `app/composables/useMarketData.ts`: delete `resolveUkIdentity` / `resolveUsaIdentity` and the `$algolia` dependency. Keep the state refs and exported types (`SalaryBenchmark`, `ResolvedJobIdentity`), and update `app/composables/tests/useMarketData.spec.ts`.
- [x] 4.3 Delete `app/composables/useMacroData.ts`, `app/composables/useMicroData.ts`, `app/composables/tests/useMacroData.spec.ts` and `app/composables/tests/useMicroData.spec.ts`. Grep that nothing else imports them.
- [x] 4.4 Leave `useLocationEngine`'s `mode` parameter as it is on the branch you start from. `site-separation` owns removing the `'benchmark'` mode, so this change works whichever merges first. _Done by `site-separation`, which merged first: `useLocationEngine()` takes no arguments._

## 5. Suggestion source

- [x] 5.1 Add `source: 'site'` to `server/api/market-data/update-match.post.ts` writes and `source: 'user'` to `server/api/user/suggestion/index.post.ts`, including the duplicate-increment path. Update both handlers' specs. _`update-match` also receives the ambiguity modal's user selection (`is_automatic: false`), so it writes `source: 'user'` for that and `'site'` otherwise, matching the spec's definitions (`site` = automatic results-page match, `user` = user correction)._
- [x] 5.2 Show `source` (default `'site'` for legacy docs) as a column in `app/pages/admin/user-suggestions.vue`. Admin pages may use hardcoded strings (§6).

## 6. Verification

- [x] 6.1 Re-run the task 1.4 searches and produce the "after" table. UK modifier ≠ 1.0 where the regional median differs; USA unchanged; UK `microRegional` still null (expected until `uk-geo-economics-ingestion`).

  _After table (2026-11-29), from the engine's own `getMacroBaselines` / `getMicroBaselines` + `buildEngineContext`, live tier held empty as in 1.4:_

  | SOC @ salary                       | London | Manchester | Edinburgh | Cardiff | Cornwall |
  | ---------------------------------- | ------ | ---------- | --------- | ------- | -------- |
  | Modifier (was 1.0 everywhere)      | 1.2987 | 1.0401     | 1.0895    | 0.9730  | 0.8773   |
  | 2134 @ £45,000 (was 35 everywhere) | 23     | 33         | 30        | 36      | 42       |
  | 7111 @ £24,000 (was 27 everywhere) | 9      | 21         | 17        | 31      | 45       |

  UK `microRegional` is null in all ten, as expected until `uk-geo-economics-ingestion`. USA is unchanged: SOC 15-1252, California, £120,000 scores 33 through both the old Algolia path and the engine, with the same regional micro (174,410) and macro (58,240).

- [x] 6.2 Manual check with `pnpm dev`: a UK search with a location, a USA search, an ambiguous title (modal still opens) and a no-data title (`NoData` still renders). _Run under `E2E=true pnpm dev` with the provider cookie pinned (fixtures, no live provider calls), and with search logging, `update-match` and analytics blocked so nothing reached production Firestore._
  - **UK London:** score 21 rendered, server-side (no client engine call, no browser Algolia queries).
  - **USA:** rendered.
  - **No-data title:** "No Official Government Data".
  - **Ambiguity:** "Not the best match?" opens the selection UI.
  - **Found, not caused here:** `software engineer` resolves to 1137 "Information technology directors n.e.c." (benchmark £116,759). Production shows the same today, because the old fuzzy search ranks 1137 first too. Logged in `BACKLOG.md`.
  - **Behaviour change from the new synonym tier:** with several matches it takes the first by SOC order (design D2). Compared with production: `nurse` 6133 Dental nurses → 2237 Other nursing professionals; `teacher` 3432 Outdoor pursuits instructors → 2311 Higher education teaching; `accountant` 4122 → 2421.
- [x] 6.3 Gate: `pnpm test:verify` passes (lint, typecheck, 80% per-file coverage including every new `server/utils/engine/*.ts`, e2e, rules). _Passed 2026-11-29 (exit 0): 140 files, 1,462 unit tests, 46 e2e, 17 rules._
