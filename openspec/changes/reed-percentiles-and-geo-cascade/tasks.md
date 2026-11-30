## 1. Pre-flight (verify real state before touching provider behaviour)

- [x] 1.1 Confirm `server-side-mca-engine`, `uk-geo-economics-ingestion`, and `remove-adzuna-official-industry-trends` are merged: `server/utils/engine/computeBenchmark.ts`, `shared/utils/ukGeo.ts`, and `market_jobs_cache` / `market_distribution_cache` exist.
- [x] 1.2 Measure today's Reed calls per cold UK results page.
  - Add a temporary local-only counter around the Reed `$fetch` in `server/utils/reed.ts`, gated by `process.dev`, with a real key locally.
  - Load one never-searched title + location once. Record the call count (expected 4), then remove the counter.
  - Spend no more than 2 searches (≤ 8 calls) on this.
  - 2026-11-30: a cold SSR load of `/salary/arborist/uk/truro` made **2** Reed calls (tier 1 + tier 2), not 4. The listings request for the same search afterwards made 0 (it reused `market_jobs_cache`). Today's page load doesn't race; single-flight (2.1–2.2) is kept as a cheap guard for genuinely concurrent requests (API traffic, the pre-warm overlapping a user search). Counter left in place, uncommitted, for 7.1.
- [x] 1.3 Ask the user to confirm the Reed quota figures in the Reed developer account: 1,000/day and 30,000/month, as given on 2026-11-10. Also check whether Reed's day boundary is UTC. If it isn't, set the day-key timezone in D3 to match before implementing.
  - 2026-11-30: the user has no Reed account login, only an email with the API key, and it states no limits. The D3 caps (1,000/day, 30,000/month, UTC day) therefore stand as our own self-imposed budget rather than Reed's published quota; they're runtime config, so they can be changed without a deploy of new code if Reed states real figures or starts returning 429s.
- [x] 1.4 Count UK `search_history` docs in the last 30 days and the number of distinct (title, location, schedule, contract) keys. That tells you how much of the demand the 150-search nightly budget covers; record it in design.md D5.
  - 2026-11-30: UK 99 searches, 88 distinct keys, 8 repeated; recorded in D5.

## 2. Single-flight and percentiles

- [x] 2.1 `server/utils/singleFlight.ts` (+ `server/utils/tests/singleFlight.spec.ts`): shared promise, cleanup on resolve and on reject, separate keys independent.
- [x] 2.2 Wrap the provider fetch in `server/api/market-data/jobs.ts` and `server/api/market-data/salary.ts` with `singleFlight(<harmonised cache key>, …)`. Add a test to each handler's spec where concurrent jobs + salary calls produce one `fetchReedData` invocation.
  - 2026-11-30: the provider fetch and both cache writes moved into `server/utils/liveSearch.ts` (`fetchLiveSearch`, `refreshLiveEntry`), which both endpoints call. A live fetch from either endpoint now writes both caches, so the other endpoint always reuses it. The per-route Nitro `defineCachedFunction` wrappers were removed: Firestore is the cache and single-flight covers concurrency. `salary.ts` no longer returns `gov_id_code` (its only caller, the engine, never read it).
- [x] 2.3 `server/utils/jobTiering.ts`: add `percentiles` (null below 5) and `sampleSize` per design D2. Extend the types in `shared/utils/market-data.ts`. Tests in `server/utils/tests/jobTiering.spec.ts`: interpolation, below-5 and an empty sample.
  - Percentile maths is `salaryPercentiles` / `sortedQuantile` in `shared/utils/math.ts` (the IQR trim now shares the quantile helper).
- [x] 2.4 Persist `percentiles` and `sampleSize` in the `market_jobs_cache` and `market_distribution_cache` writes, and read them back, with legacy docs giving null. Update both handler specs.

## 3. Quota guard

- [x] 3.1 Add non-secret server config to `nuxt.config.ts` `runtimeConfig`: `reedDailyCallCap`, `reedMonthlyCallCap`, `reedCallReserve` and `reedPrewarmCallBudget`, with design D3 defaults overridable by `NUXT_*` env.
- [x] 3.2 `server/utils/providerQuota.ts`: `reserveReedCalls(n)` and `getReedUsage()` per design D3, skipped under `process.dev` / E2E.
  - Tests: `server/utils/tests/providerQuota.spec.ts`, covering under cap, daily refusal, monthly refusal, a day rollover (new `days.DD` field), a month rollover (new doc), a transaction error (fail-closed: refuse and log) and the dev bypass.
  - The bypass uses `import.meta.dev || process.env.E2E === 'true'` (CODE_STANDARDS §9.5), not `process.dev`.
- [x] 3.3 Call the guard before Reed in `jobs.ts` and `salary.ts`. On refusal, serve the newest cached doc with `stale: true` without touching `expiresAt`; else return no live data (empty listings in `jobs.ts`; 503 in `salary.ts` so the engine falls back to ONS baselines). Add tests to both handler specs for refusal-with-cache and refusal-without-cache.
  - The guard sits inside `fetchLiveSearch`, inside the single-flight, so concurrent callers reserve once. US (Jooble) searches are never counted.
- [x] 3.4 `firestore.rules`: `provider_usage` server-only (`allow read, write: if false`), plus a rules test.

## 4. Live geo cascade

- [x] 4.1 `server/utils/liveCascade.ts` per design D4 (cache reads only, `MIN_LIVE_SAMPLE = 10`). Export the harmonised key builder from one place so jobs, salary and the cascade can't diverge.
  - Tests: `server/utils/tests/liveCascade.spec.ts`. Cover exact sufficient, regional cache, national scaled (check p-values, mean and histogram scaling), nothing wider and Northern Ireland (region lookup still works). Assert no provider fetch is ever called.
  - 2026-11-30, deviations from D4, each covered by a test:
    - A national entry must also have ≥ `MIN_LIVE_SAMPLE` salaries before it's scaled; scaling a thinner national sample than the town's would make the tier worse.
    - The cascade also runs when the exact search returned nothing (provider down, or over budget with no cache), since it's cache-only.
    - The all-roles ratio is the region's ASHE 7.7a "All" median over the national "All Employees" median (`getMacroBaselines`). East of England is stored as "East", so region GSS codes map to ASHE names through `GB_REGIONS`. Every region, Northern Ireland included, has a record (checked read-only 2026-11-30).
    - Only places in `shared/utils/ukGeo.ts` widen: it covers districts, counties and regions, not towns, so the spec's Leamington Spa example doesn't widen (Warwick, its district, does). Towns that aren't districts keep their exact sample.
- [x] 4.2 Use the cascade in `server/utils/engine/computeBenchmark.ts` for UK + location. Add `basis`, `sampleSize`, `percentiles` and `stale` to the engine `live` output and `/api/engine/benchmark`, and update their specs.
  - A pinned dev/e2e provider is never widened, so e2e stays deterministic.

## 5. Pre-warm

- [x] 5.1 Extract the provider-fetch + cache-write path of `salary.ts` into `refreshLiveEntry(args)` (in `server/utils/prewarm.ts` or a sibling util) and make `salary.ts` use it, with behaviour unchanged and existing tests green.
  - Done in section 2: `refreshLiveEntry` in `server/utils/liveSearch.ts` fetches once and writes both caches; `salary.ts`, `jobs.ts` and the pre-warm all use it.
- [x] 5.2 `server/utils/prewarm.ts`: `rankDemand` and `prewarm(budget)` per design D5, including the 240s self-stop.
  - Tests: `server/utils/tests/prewarm.spec.ts`. Cover the `search_history` query projecting `title`/`location`/`schedule`/`contract`/`country`/`timestamp`, ranking, normalisation defaults, skipping fresh entries, stopping on budget, stopping on quota refusal and a provider error on one key not aborting the run.
  - Deviation: the ranking keeps `category` in the key (and the projection), because a search with a category is a different Reed search with its own cache key; dropping it would warm entries no page reads. Refreshes run 4 at a time so the 240s limit can use the budget (Reed takes 1–6s a search); budget accounting stays exact because each search's calls are counted before it starts.
- [x] 5.3 `server/api/cron/prewarm-live.get.ts`: `verifyCronSecret` (from `uk-geo-economics-ingestion`), run `prewarm(config.reedPrewarmCallBudget)`, Resend summary.
  - Tests: `server/api/cron/tests/prewarm-live.spec.ts`, covering 401, success summary and an email failure not failing the run.
  - The email goes out every night (not only on failure), with the day's and month's `provider_usage` totals, so task 7.2 can read them.
- [x] 5.4 `vercel.json`: add `{ "path": "/api/cron/prewarm-live", "schedule": "0 2 * * *" }`.
- [x] 5.5 Pre-flight (§10): re-read the Vercel project's `defaultResourceConfig` and confirm `fluid: true` and `functionDefaultTimeout` ≥ 300. If either changed, add `maxDuration: 300` for `/api/cron/**` before deploying.
  - 2026-11-30: `defaultResourceConfig` has `fluid: true` and `functionDefaultTimeout: 300`. No `maxDuration` needed.

## 6. Consumer UI

- [x] 6.1 `useLocationEngine`: expose `livePercentiles`, `liveSampleSize`, `liveBasis` and `liveStale` (update the spec).
- [x] 6.2 Results page live section (`app/components/Section/Market/Comparison.vue`, renamed from `Section/Adzuna/Comparison.vue` in `remove-adzuna-official-industry-trends`, which renders the live tier for both countries; `Section/Reed/` holds only listings):
  - Show the sample size, plus "Based on wider-area listings" when `liveBasis !== 'exact'`.
  - Show the p25–p75 range when percentiles exist.
  - i18n keys in both locales (§6). USA shows the sample size and range only; there's no cascade.
  - 2026-11-30: `Comparison.vue` takes `percentiles`, `sampleSize` and `liveBasis` props from the salary page, with a unit test (`app/components/Section/Market/tests/Comparison.spec.ts`; not under coverage, per CODE_STANDARDS §8). Older cached data without a sample size shows nothing new. The stale flag isn't shown: the spec only asks for it on the engine output.
  - Couldn't check the copy on the local dev server: on this machine it renders every i18n key raw (existing keys too, server and client), so the check relied on `pnpm lint:i18n` and the unit test. The e2e suite, which runs a production build, renders copy normally.

## 7. Verification

- [x] 7.1 Repeat the task 1.2 measurement on one new never-searched title: expect 2 Reed calls. Then remove the counter.
  - 2026-11-30: two new never-searched UK pages (`/salary/farrier/uk/exeter`, `/salary/accounts-assistant/uk/york`) cost **2** Reed calls each, the listings request then 0. Counter removed. The live engine response for York carried `sampleSize: 9`, p10–p90 and `basis: 'exact'` (9 < 10, and nothing wider was cached).
- [ ] 7.2 After deploy, read `provider_usage/reed-YYYY-MM` (`days` for the first two days) and confirm the pre-warm summary emails arrived with sensible numbers. Report both to the user.
- [x] 7.3 Gate: `pnpm test:verify` passes, with 80% per-file coverage on every new `server/utils/*.ts` and the cron handler.
  - 2026-11-30: exit 0. Lint clean; unit 155 files / 1,714 tests with the 80% per-file gate; e2e 50/50; rules 29/29.
