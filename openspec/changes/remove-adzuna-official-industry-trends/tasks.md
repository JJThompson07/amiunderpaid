## 1. Pre-flight verification (CODE_STANDARDS.md §10)

- [x] 1.1 **US provider (revised 2026-11-29):** Careerjet dropped. Its API terms require registered fixed outbound IPs and don't support serverless hosts. US = Jooble only: the local key answered HTTP 200 for one test search, and the key limit is 100 requests/day (user). Recorded in `design.md` (pre-flight record, D1).
- [x] 1.2 **ONS workbooks (re-check the 2026-11-27 result):** download the current EARN03 and EARN02 `.xls` files from their dataset pages. Confirm sheet `1. NSA ind monthly figs` (EARN03) and `4. NSA sect monthly figs` (EARN02) still exist, each has a row starting `CDID`, all 57 CDIDs in `design.md` D2 are present, and month labels match `"YYYY Mon"` with an optional `" (p)"`. If anything differs, update D2/D3 before coding 4.1.
- [x] 1.3 **BLS CES series:** confirm `BLS_API_KEY` exists (or register a free v2 key). POST the 16 series in `design.md` D2 with a 2-year window and confirm `status === 'REQUEST_SUCCEEDED'` and that **all 16** come back with monthly `M01`–`M12` values (BLS omits unknown IDs while still reporting success). Add `BLS_API_KEY` to `.env` and to Vercel Production and Preview. _(2026-11-29: all 16 series verified via the keyless v1 API; key registration pending with the user, code and tests use mocks until then. 2026-11-29 later: `BLS_API_KEY` registered and in `.env`; a v2 request with it returned `REQUEST_SUCCEEDED` and all 16 series with M01–M12 values, latest 2026-M09/M10. Added to Vercel Production and Preview (confirmed with `vercel env ls`).)_
- [x] 1.4 _(User decision 2026-11-29: use the D2 redirect targets without the Search Console check; targets are one-line changes later.)_ **Search Console:** for `www.amiunderpaid.co.uk` and `www.amiunderpaid.com`, last 90 days, record impressions and clicks for every dropped slug in `design.md` D2 plus `property-jobs`, `public-sector-jobs` and `agriculture-jobs` on `.com`. Put the table in the PR description and confirm the 301 targets before coding 2.4.
- [x] 1.5 **SOC → industry sources and Firestore audit (read-only):**
  - Find the UK and US occupation × industry tables per `design.md` D4. Record each table's name, URL, geography, release, SOC level, and file format in D4. If none is usable for a country, say so in D4 and stop for a user decision before 2.2.
  - Count the codes in production `uk_job_groups` and `usa_job_groups` by level (2/3/4-digit UK; major/minor/broad/detailed US) and record the counts in D4.
  - Count docs in `territory_category_owners` and recruiter `users` with a non-empty `coveredCategories` (both stored Adzuna labels; 0 owners on 2026-11-10 per `recruiter-deprecation-and-regional-explorer`). If either is non-zero, stop and ask the user before 2.5, because the new labels would no longer match.
  - Count docs in `adzuna_categories`, `adzuna_industry_trends`, `adzuna_jobs_cache`, `adzuna_distribution_cache`; list distinct `categoryTag` values in the first two and confirm each is in D2's surviving or dropped tables; count `adzuna_jobs_cache` docs with `is_admin_verified === true`.
- [x] 1.6 **Provider terms:** read Careerjet's and Jooble's publisher terms and record in `design.md` D7 whether each allows (a) caching responses for 7 days, (b) deriving and displaying salary statistics from listings, (c) use on a revenue-generating site. Any "no" or "unclear": stop and ask the user. _(All unclear; the user chose to continue with Jooble, 2026-11-29.)_
- [x] 1.7 Confirm `server-side-mca-engine` and `uk-geo-economics-ingestion` are merged: `server/utils/engine/resolveRole.ts`, `server/utils/engine/computeBenchmark.ts`, and `server/utils/cronAuth.ts` (`verifyCronSecret`) exist.

## 2. Industry taxonomy & SOC → industry mapping

- [x] 2.1 `shared/utils/industries.ts`:
  - `IndustryDefinition` = `{ tag, label, uk: { sicSection, aweCdid, bonusCdid, arrearsCdid, workbook: 'earn03' | 'earn02' } | null, us: { naicsLabel, cesSeriesId, privateSectorNote?: true, broaderSeriesLabel?: string } | null }`.
  - Export `INDUSTRIES` (the 19 rows in `design.md` D2), `DROPPED_INDUSTRY_REDIRECTS` (the 18 rows), `getIndustriesForCountry(country: 'gb' | 'us' | 'UK' | 'USA')`, `getIndustryByTag(tag)`, `resolveDroppedIndustryRedirect(tag): string | null`, and `resolveIndustryCountryGap(tag, country): string | null` (hub path when the industry has no data for that country).
  - Tests `shared/utils/tests/industries.spec.ts`: UK returns 19 and US 16; `property-jobs`, `public-sector-jobs`, `agriculture-jobs` are UK-only; `privateSectorNote` on US teaching and healthcare; `broaderSeriesLabel` on US finance and teaching; every dropped slug's target; no surviving tag in `DROPPED_INDUSTRY_REDIRECTS`; country-code normalization; unknown tag → `null`.
- [x] 2.2 SOC → industry map per `design.md` D4:
  - `scripts/build-soc-industry-map.ts` (`pnpm tsx scripts/build-soc-industry-map.ts <ons-3335.xlsx> <natsector.xlsx>`; both downloaded by hand) reads the tables recorded in 1.5 and writes `shared/utils/socIndustryMap.data.ts` (UK and US maps at each level). Commit the generated file and add it to `vitest.config.ts` `coverage.exclude` (§8 static lookup table).
  - `shared/utils/socIndustryMap.ts`: `resolveIndustryFromSoc(country, soc)` → exact → minor → major → `null`, returning `{ tag, label } | null`. The file header names the source tables and their releases.
  - Tests `shared/utils/tests/socIndustryMap.spec.ts`: an exact UK and US code, minor- and major-group fallbacks, an unmatched code → `null`, invalid/null/empty input, country normalization, and a fixture of every code counted in 1.5 resolving without throwing.
- [x] 2.3 `server/api/market-data/categories.ts` (+ `tests/categories.spec.ts`): return `{ results: getIndustriesForCountry(country).map(({ tag, label }) => ({ tag, label })) }` with no external call.
- [x] 2.4 Industry trends pages:
  - `app/pages/insights/industry-trends/[industry].vue`: before the `!matchedIndustry` 404, 301 via `navigateTo(target, { redirectCode: 301 })` when `resolveDroppedIndustryRedirect` or `resolveIndustryCountryGap` returns a target.
  - `app/pages/insights/industry-trends/index.vue`: list only `getIndustriesForCountry` for the host's country.
  - `app/components/Section/Shared/IndustryTrendsChart.vue` (+ `Section/Shared/tests/IndustryTrendsChart.spec.ts`): in the USA region, render `insights.chart.usPrivateEmployersNote` when a shown industry has `privateSectorNote`, and `insights.chart.usBroaderSeriesNote` (with the series label) when one has `broaderSeriesLabel`; render the UK "not seasonally adjusted" basis line in the UK region. Tests cover each note's presence and absence.
- [x] 2.5 Industry on searches:
  - `server/utils/engine/types.ts` + `server/utils/engine/resolveRole.ts` (+ `tests/resolveRole.spec.ts`): add `industry: resolveIndustryFromSoc(country, soc)` to `RoleResolution`.
  - `app/composables/useLocationEngine.ts` (+ `tests/useLocationEngine.spec.ts`): `adzunaCategory` = `resolveIndustryFromSoc(country, matchedIdCode)?.label ?? null`. Tests: SOC resolves, SOC unmatched → `null`, never the first listing's label. _(Returns `undefined` rather than `null`: the computed keeps its existing `string | undefined` type for `useRecruiterCards`.)_
  - `app/composables/useJobSearchEngine.ts` (+ `tests/useJobSearchEngine.spec.ts`): `adzunaCategory` = `getIndustryByTag(category.value)?.label ?? null`. Tests: with `?category=it-jobs`, without a category, and listings labelled `'Unknown'` not leaking through.
  - `app/composables/useCategories.ts` (+ `tests/useCategories.spec.ts`): build the list from `INDUSTRIES` instead of Firestore `adzuna_categories`, keeping the old document shape. Emit one entry per industry per country it has data for: `{ id, tag, label, country }` with `id` = `uk-<tag>` or `usa-<tag>` and `country` = `'UK'` or `'USA'` (the old doc ID format), so `recruiter/territories/index.vue` (`cat.country === selectedCountry`), `territories/edit.vue` and `Territory/DashboardMatrix.vue` (`c.id === val || c.label === val`) and `recruiter/profile.vue` (dedupe by label) keep working. Keep `loadingCategories` (always `false`). Tests: 19 `UK` and 16 `USA` entries, `property-jobs` UK-only, the ID format, and each entry having all four fields.
  - `app/pages/recruiter/territories/index.vue`: drop the `adzuna_categories` comment only; the `CategoryEntry` `id`/`country` fields stay (they are now always set).

## 3. Remove Adzuna & make Jooble the US provider

- [x] 3.1 `nuxt.config.ts` `runtimeConfig` (§9.1–9.2):
  - Remove `adzunaAppId` and `adzunaAppKey`. _(Done in 4.1: the Adzuna industry-trends sync still reads them until its rewrite.)_
  - Add secret `blsApiKey: process.env.BLS_API_KEY`.
  - Add `liveCachePrimaryTtlDays: Number(process.env.NUXT_LIVE_CACHE_PRIMARY_TTL_DAYS) || 7` and `liveCacheFallbackTtlHours: Number(process.env.NUXT_LIVE_CACHE_FALLBACK_TTL_HOURS) || 24`.
  - `.env.example`: remove `ADZUNA_APP_ID`/`ADZUNA_APP_KEY`; add `BLS_API_KEY` and the two optional TTL overrides with their defaults in comments.
- [x] 3.2 Shared types and sanitization:
  - `shared/utils/market-data.ts`: `MarketDataProvider` = `'reed' | 'jooble'`; add `mean?: number` and `count?: number` to `SalaryDistributionResponse`; remove Adzuna comments.
  - `shared/utils/sanitize.ts` (+ `tests/sanitize.spec.ts`): rename `sanitizeAdzunaData` → `sanitizeMarketData`; add `redactCredentials(message)` stripping `app_id`, `app_key`, `api_key`, `registrationkey`, and `token` query params, plus a Jooble key in the `/api/<key>` path (§9.6), with a test per param.
  - Remove Adzuna comments from `shared/utils/math.ts`, `shared/utils/uk.ts`, `shared/utils/usa.ts`.
- [x] 3.3 Move `generateCacheKey` into `server/utils/marketCacheKey.ts` (+ `server/utils/tests/marketCacheKey.spec.ts`); update `server/api/admin/backfill-searches.post.ts` (+ `server/api/admin/tests/backfill-searches.spec.ts`) to import it and read `market_jobs_cache` / `market_distribution_cache`.
- [x] 3.4 ~~`server/utils/careerjet.ts`~~ Dropped with Careerjet (1.1).
- [x] 3.5 `server/utils/reed.ts` (+ `tests/reed.spec.ts`) and `server/utils/jooble.ts` (+ `tests/jooble.spec.ts`):
  - Both tag listings with `getIndustryByTag(category) ?? { label: 'Unknown', tag: 'unknown' }` instead of the hardcoded `'Unknown'`.
  - ~~Change the dev/E2E gate from `import.meta.dev` to `process.dev` (§9.5).~~ Kept `import.meta.dev`: Nitro statically replaces both, and every other server handler uses `import.meta.dev`. CODE_STANDARDS §9.5 correction proposed in 6.3.
  - `jooble.ts` delegates filtering, IQR trimming, and histogram to `buildTieredJobResponse`.
  - Remove Adzuna comments.
- [x] 3.6 `server/utils/fallback.ts` (+ `tests/fallback.spec.ts`): `executeMarketFallback` runs only for `us` (Jooble); for `gb` it throws **503** (§9.4). _(Implemented as `fetchRegionalMarketData`: the one regional provider, Reed for `gb` and Jooble for `us`; a provider error propagates and the endpoints turn it into the 503.)_ `getMockFallbackJobs` / `getMockFallbackHistogram` include `mean` and `count` and accept `'reed' | 'jooble'`.
- [x] 3.7 `server/api/market-data/jobs.ts` (+ `tests/jobs.spec.ts`) and `server/api/market-data/salary.ts` (+ `tests/salary.spec.ts`):
  - Read/write `market_jobs_cache` and `market_distribution_cache`; treat `provider === 'adzuna'`, a missing `expiresAt`, a UK doc with `provider !== 'reed'`, or (in `salary.ts`) a doc where `typeof data.mean !== 'number' || typeof data.count !== 'number'` as a miss. The last guard catches any `{ histogram, provider }`-only doc, which would otherwise make `computeBenchmark` return no live percentile.
  - UK: Reed only. `count === 0` → empty Reed response cached for `liveCacheFallbackTtlHours`; Reed throws → 503 `'Market data temporarily unavailable.'`.
  - US: Jooble only (100 requests/day). `count === 0` → 200 with the empty Jooble response cached for `liveCacheFallbackTtlHours`, so the jobs page renders `NoData` with `noindex` instead of an error page; Jooble throws (incl. an exhausted daily limit) → 503, nothing cached.
  - Primary hits with listings cache for `liveCachePrimaryTtlDays` (default 7); remove the `adzuna_categories` lookup and the `cacheDays = 30` default.
  - `salary.ts` returns `{ histogram, mean, count, provider }`; `tryReuseJobsCacheHistogram` reuses fresh `market_jobs_cache` entries for both providers.
  - Tests: each TTL branch, each stale-provider miss, a distribution doc missing `mean`/`count` → miss, UK zero vs error, US Jooble listings → 7-day TTL, US zero → 200 empty, US throws → 503, salary reuse per provider (no second Jooble call), no provider name in any `statusMessage` (§9.3).
- [x] 3.8 Delete Adzuna server code:
  - Delete `server/utils/adzuna.ts`, `server/utils/adzunaHistory.ts` _(deferred to 4.1: `industryTrendsSync.ts` and `industry-trends.ts` import it until their rewrite)_, `server/utils/cacheReExpiry.ts`, `server/api/admin/adzuna-locations.get.ts`, `server/api/admin/re-expire-category-cache.post.ts`, and their tests in `server/utils/tests/` and `server/api/admin/tests/`.
  - Remove `ADZUNA_LOCATION_MAP` from `server/constants/locations.ts` (+ `server/constants/tests/locations.spec.ts`).
  - `server/utils/cachePurge.ts` (+ test), `server/api/admin/seed.post.ts` (+ test), `server/api/admin/delete.post.ts` (+ test): `adzuna_*` collections → `market_jobs_cache` / `market_distribution_cache`; drop `adzuna_categories`.
  - `server/utils/tests/jobTiering.spec.ts`: replace the `'adzuna'` provider arguments with `'jooble'`.
  - Comment-only cleanups: `server/api/market-data/update-match.post.ts` (stale `server/api/adzuna/` path header), `server/utils/searchRelevance.ts`.
  - `server/api/admin/tests/search-logs.spec.ts`, `server/api/user/tests/update-search.spec.ts`: replace Adzuna fixtures.

## 4. Official monthly industry earnings (ONS + BLS)

- [x] 4.1 Rewrite `server/utils/industryTrendsSync.ts` (+ `server/utils/tests/industryTrendsSync.spec.ts`) per `design.md` D3:
  - `syncUkIndustryTrends(options)`: discover and download EARN03 + EARN02, locate columns by CDID, regular pay = AWE − Bonuses − Arrears, × 52, newest 36 months; all 19 industries present with ≥12 months in range or throw; delta check; batch write; meta doc with `seasonallyAdjusted: false`.
  - `syncUsIndustryTrends(options)`: one BLS POST for the 16 series; all 16 present with ≥12 months in range or throw; delta check; batch write; meta with `seasonallyAdjusted: true`.
  - `runIndustryTrendsSync(options)`: `Promise.allSettled`, lookup counts from `market_jobs_cache`, `invalidateIndustryTrendsCache()` on any write, `redactCredentials` on stored errors.
  - Errors: a 429/5xx from ONS or BLS, an ONS page with no `.xls`/`.xlsx` link, a workbook missing a CDID, and a BLS response missing one series each fail only that country, leave its docs untouched, and record `lastError`.
  - Tests (small fixture workbooks built with `xlsx` in the test, and a fixture BLS JSON): UK and US first-run backfill; dataset pages linking `.xls` and `.xlsx`; `(p)` month labels; manufacturing read from the EARN02 fixture; regular-pay subtraction; quiet day (`skipped: true`, no doc writes); new month → write + invalidation; `force: true`; each failure above; one country failing while the other writes; BLS `REQUEST_SUCCEEDED` with 15 of 16 series → failure; credential redaction.
  - Carried over from 3.1/3.8: delete `server/utils/adzunaHistory.ts` (+ test) and remove `adzunaAppId`/`adzunaAppKey` from `runtimeConfig` once nothing imports or reads them.
  - Done 2026-11-30. Notes: `runIndustryTrendsSync` uses `Promise.all`, since each country catches and records its own failure (same isolation as `allSettled`, with no unreachable rejected branch). US history is also capped at the newest 36 months, and US docs carry `naicsLabel` (UK docs carry `sicSection`). A failed `market_jobs_cache` read for lookup counts fails that country, so it doesn't overwrite `lookupCount` with zeros. `countCategoryLookups` moved here from `adzunaHistory.ts`. `TRENDS_COLLECTION`/`TRENDS_META_COLLECTION` live in `industryTrendsCache.ts`, so the public endpoint doesn't import `xlsx`. Checked against the real `earn03nov2026.xls`/`earn02nov2026.xls`: all 19 UK industries, 36 months 2023-10 to 2026-09, values £15,644–£69,523.
- [x] 4.2 `server/api/cron/sync-trends.get.ts` (+ `server/api/cron/tests/sync-trends.spec.ts`): `verifyCronSecret(event)`, `runIndustryTrendsSync({ force: false })`, Resend summary only when a source wrote or failed (a failing email send doesn't fail the run). `vercel.json`: schedule `"0 3 2 * *"` → `"0 6 * * *"`.
  - Note: the old crash email is gone because `runIndustryTrendsSync` no longer throws (each country records its own failure). Every run logs one line per country; a quiet day sends no email.
- [x] 4.3 `server/api/admin/sync-trends.post.ts` (+ `server/api/admin/tests/sync-trends.spec.ts`): accept `{ force?: boolean }` (default `true` from the admin button) and return the per-source summary. Add `server/api/admin/sync-trends-status.get.ts` (+ `server/api/admin/tests/sync-trends-status.spec.ts`) returning `industry_trends_meta/{gb,us}`; admin auth as in the existing admin routes (§7), with a 401/403 test.
- [x] 4.4 Read `industry_trends` instead of `adzuna_industry_trends` in `server/api/market-data/industry-trends.ts`, `server/utils/industryTrendsCache.ts`, and `server/routes/sitemap.xml.ts` (each + test). The sitemap lists only `getIndustriesForCountry` for the host's country.
  - Note: the sitemap still reads `industry_trends` (only industries with synced data get a URL) and keeps a doc only when its tag is in `getIndustriesForCountry(doc.country)`. `industry-trends.ts` normalises the country with `normalizeIndustryCountry` (anything not US → `gb`, as before).

## 5. UI, admin pages, attribution, and i18n

- [x] 5.1 ~~`Section/Careerjet/JobListing.vue`~~ Dropped with Careerjet (1.1).
- [x] 5.2 `app/composables/useJobs.ts` (+ `tests/useJobs.spec.ts`): use `sanitizeMarketData`; default `provider` to `'reed'` (UK) / `'jooble'` (US); include `mean` and `count` on `distributionData`.
  - Already true before this section: `sanitizeMarketData` and the per-country provider default landed with 3.x (38e05e2), and `useLocationEngine` already copies `mean`/`count` onto `distributionData` (tested). No change needed.
- [x] 5.3 Provider attribution and listings on `app/pages/salary/[title]/[country]/[[location]].vue`, `app/pages/benchmark/[title]/[country]/[[location]].vue` (if it still exists after `site-separation`), and `app/pages/jobs/[title]/[country]/[[location]].vue`: `reed` → `https://www.reed.co.uk` (`sections.jobs.by-reed`), `jooble` → `https://jooble.org` (`sections.jobs.by-jooble`); no Adzuna branch remains.
  - Done with a shared `PROVIDER_ATTRIBUTION` map in `shared/utils/market-data.ts` (`href` + `labelKey`), used by both pages. The salary page's generic-card `v-else` (the Adzuna branch) is gone; the jobs page already used one generic card for every provider. `app/pages/benchmark/**` no longer exists after `site-separation`.
- [x] 5.4 Provider copy:
  - `app/components/AmIDevProviderToggle.vue`: UK `Auto`, `Reed`; USA `Auto`, `Jooble`.
  - `app/components/Section/Shared/TrustBadges.vue`: UK ONS + Reed; USA BLS + Jooble.
  - `app/pages/data-sources.vue`: live-provider tile for Reed (UK) and Jooble (USA); ONS AWE-by-industry and BLS CES as the industry-trends sources.
  - `app/pages/privacy-policy.vue` (`design.md` D7): replace the Adzuna section with Reed and Jooble.
  - `data-sources.vue` also gains an "Industry Earnings Trends" tile naming ONS AWE by industry and BLS CES. Privacy copy says only the searched title and location are sent, never the visitor's IP or personal data (D7).
- [x] 5.5 Admin pages and navigation:
  - Delete `app/pages/admin/adzuna.vue` and its link in `app/components/AmI/NavBar.vue`.
  - `app/pages/admin/admin-actions.vue`: the "Sync Industry Trends" card describes ONS AWE by industry (UK) and BLS CES (US), shows each source's `lastSyncedAt`, `latestMonth`, `lastError` from `GET /api/admin/sync-trends-status`, and sends `{ force: true }`. Remove the re-expire-category-cache action if present.
  - `app/pages/admin/search-logs.vue`: replace the `'Adzuna'` fallback with `'-'`.
- [x] 5.6 Remaining Adzuna UI references:
  - `app/components/BaseSearchForm.vue`: update the comment describing categories as a live Adzuna pass-through.
  - `app/components/Section/GovernmentUserSelection.vue`: keep the `adzunaCategory` prop name (renamed with `useRecruiterCards` in `recruiter-deprecation-and-regional-explorer`) and hide the industry line when it is `null`.
  - `app/composables/useRecruiterCards.ts` (+ `tests/useRecruiterCards.spec.ts`): no behaviour change; update the Adzuna fixtures and comments.
  - `GovernmentUserSelection` falls back to a new `sections.gov-user-selection.content-no-category` string when the industry is null.
- [x] 5.7 i18n (§6) in `i18n/locales/en-GB/` and `i18n/locales/en-US/`: remove every Adzuna reference and add ONS / BLS copy in `about.json`, `card.json`, `common.json`, `data-sources.json`, `faq.json`, `how-it-works.json`, `insights.json` (`insights.chart.usPrivateEmployersNote`, `insights.chart.usBroaderSeriesNote`, the UK basis line), `landing.json`, `meta.json`, `navbar.json`, `privacy-policy.json`, `sections.json` in both locales. `cspell.config.json`: remove `adzuna`, add any CDID-style words flagged. `pnpm lint` passes (`check-i18n` + cspell).
  - Deviation: `adzuna` stays in `cspell.config.json`. Removing it flags 59 uses that 7.1 allows: the change name `remove-adzuna-official-industry-trends` in comments, the `adzunaCategory` name, the `provider === 'adzuna'` guard, and (6.x) the purge script. The `insights.chart.*` notes were already added in 2a0fb43; this task updated the hub intro and spoke description to name ONS (en-GB) / BLS (en-US) instead of "live market data".
- [x] 5.8 Rename `app/components/Section/Adzuna/{Comparison,Histogram}.vue` → `app/components/Section/Market/{Comparison,Histogram}.vue` and update `LazySectionAdzunaComparison` → `LazySectionMarketComparison` (and the Histogram usage) in the salary and benchmark pages. `reed-percentiles-and-geo-cascade` task 6.2 edits the renamed file.
- [x] 5.9 E2E (§10: mocked endpoints only; cookie banner declined; GA/GTM blocked):
  - `e2e/job-search.spec.ts`: UK landing copy and meta description mention Reed and not Adzuna/Jooble; US mention Jooble and not Adzuna/Reed.
  - `e2e/api-fallback.spec.ts`: `devProviderOverride = 'jooble'` renders `[data-provider="jooble"]` (no Adzuna override remains).
  - A US jobs search with no `category` shows no industry; one with `category=it-jobs` does.
  - The US industry check asserts the recruiter-cards request (the jobs page's only use of the industry): none without `category`, and `category=IT & Communications` with `category=it-jobs`. `api-fallback.spec.ts` test names no longer claim a 429 fallback that nothing mocks.

## 6. Firestore rules, docs, and the Adzuna data purge

- [x] 6.1 `firestore.rules`: remove `match /adzuna_categories/{id}`; mark `industry_trends`, `industry_trends_meta`, `market_jobs_cache`, `market_distribution_cache`, and the retired `adzuna_*` collections `allow read, write: if false;`. Add matching cases to `tests/firestore.spec.ts` (`pnpm test:rules`).
  - Done: the rules list every new and retired collection explicitly; `tests/firestore.spec.ts` checks all eight for denied reads and writes, admins included (28 rules tests pass). No client reads any of them (the old Adzuna admin page was the only reader of `adzuna_categories`).
- [x] 6.2 `scripts/purge-adzuna-data.ts` per `design.md` D5: `--dry-run` (default), `--copy` (jobs cache only; never `adzuna_distribution_cache`), `--execute`. `--execute` refuses unless `industry_trends` has all 19 UK and 16 US docs, re-runs the copy, then deletes in 500-doc batches. A failed batch stops the run and prints what remains, so a re-run resumes. Log counts only, never document contents.
  - Done, with `scripts/tests/purge-adzuna-data.spec.ts` (11 tests against an in-memory Firestore: copy filtering, the 7-day expiry clamp, stubs, 500-doc batches, the refusal, a failed batch then a resumed re-run). `--copy` skips any id `market_jobs_cache` already holds so a newer document is never overwritten, and reuses `isServableMarketCacheDoc` to decide what's worth copying. The cache key format is unchanged from `adzuna_jobs_cache` (`generateCacheKey` differs only in a comment), so copied docs are hit. Dry run against production on 2026-11-30 (read-only): `adzuna_categories` 60, `adzuna_industry_trends` 56, `adzuna_jobs_cache` 173 (adzuna 79, reed 91, jooble 3), `adzuna_distribution_cache` 155 (adzuna 50, reed 91, jooble 14), no admin-verified matches, `industry_trends` empty in both countries.
- [x] 6.3 Docs:
  - `CODE_STANDARDS.md` §9.6: replace the `redactAdzunaCredentials` reference with `redactCredentials` in `shared/utils/sanitize.ts`, and Adzuna examples in §9.3 with a generic provider. If `openspec/config.yaml`'s `context:` restates either, update it in the same commit.
  - `COUNTRY_GUIDELINES.md`: replace the Adzuna-first provider table with UK Reed → ONS and US Jooble → BLS.
  - `README.md`: the stack line lists Reed and Jooble.
  - `comingUp.md`: remove or mark done any Adzuna items.
  - Done. `openspec/config.yaml` restates none of §9.3/§9.5/§9.6, so it's unchanged. **Proposed CODE_STANDARDS addition (§9.5 correction):** dev-only code is gated on `import.meta.dev` on the server too, not `process.dev`; no code in the repo uses `process.dev`, Nitro replaces `import.meta.dev` statically, and the e2e gate combines it with `process.env.E2E` explicitly. AGENTS.md's Dev-Gate Rule now says the same. `COUNTRY_GUIDELINES.md` also drops the old `executeMarketFallback` orchestrator, which no longer exists. Logged in `BACKLOG.md`: `economicsSync.ts` still has its own copy of `redactCredentials`.

## 7. Verification and rollout

- [ ] 7.1 `grep -rni "adzuna" app server shared utils i18n e2e tests firestore.rules nuxt.config.ts .env.example cspell.config.json CODE_STANDARDS.md COUNTRY_GUIDELINES.md README.md` returns only the stale-provider cache guard (`provider === 'adzuna'`), the `adzunaCategory` prop/variable name kept for `recruiter-deprecation-and-regional-explorer`, and `scripts/purge-adzuna-data.ts`.
- [ ] 7.2 Gate: `pnpm test:verify` passes (lint incl. i18n and cspell, typecheck, 80% per-file coverage across every new and modified utility, route and composable, e2e with mocks, rules).
- [ ] 7.3 Rollout per `design.md` Migration Plan: `purge-adzuna-data.ts --dry-run` → `--copy` → deploy → forced trends sync from `/admin/admin-actions` (both meta docs `lastError: null`, ≥12 months on `/insights/industry-trends` for each country) → `--execute` (all four `adzuna_*` collections at 0) → remove `ADZUNA_APP_ID`/`ADZUNA_APP_KEY` from Vercel.
- [ ] 7.4 After deploy, request three dropped slugs and `property-jobs` on `.com` and confirm 301s to the documented targets.
