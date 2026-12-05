## 1. Pre-flight (verify real state and sources)

- [x] 1.1 Confirm `server-side-mca-engine` is merged: `server/utils/engine/baselines.ts` exists on the base branch. This change edits it.
- [x] 1.2 Re-download ASHE Table 15 (newest release) and re-confirm what design D1 assumes: the `Full-Time` sheet; header columns `Description`, `Code`, `Median`, `Mean`, `10`, `25`, `75`, `90`; the `"<Region>, <Occupation>"` description; exactly the 11 GB region names. Record any difference in design.md before coding.
- [x] 1.3 Confirm in Firestore (not just Algolia) that `salary_benchmarks` holds national UK 3-digit rows (e.g. `id_code == '243'`) for the newest year. Step 3 of the cascade depends on them; they're confirmed in Algolia for 2025/2026.
- [x] 1.4 Choose the postcode lookup source for `scripts/build-uk-geo.ts`: the smallest OGL ONS Geoportal file mapping postcodes (or outcodes) to LAD. Confirm its licence terms allow redistributing derived outcode→LAD data in a public repo, and note the source URL and licence in the script header. If the licence doesn't allow it, stop and ask the user before continuing.
- [x] 1.5 Fetch the CPIH JSON (`/economy/inflationandpriceindices/timeseries/l522/mm23/data`) and the current Price Index of Private Rents xlsx. Record the exact JSON path of the monthly series and the rents workbook's sheet name, header row and columns (GSS code, area, average rent, month). Then write the D4 parsers against those.
- [x] 1.6 Confirm `CRON_SECRET` and `RESEND_API_KEY` exist in Vercel Production, by name only.

_Pre-flight results (2026-11-29, read-only):_

- **1.1:** `server/utils/engine/baselines.ts` is on `feature/benchmarkmyrole-api` (PR #175 merged).
- **1.2:** ASHE Table 15 2026 provisional zip holds `Table 15 (4)` and `Table 15 (3)` folders; `…(4) Table 15.7a   Annual pay - Gross 2026.xlsx` and its `(3)` twin both have a `Full-Time` sheet with the header on row 5: `Description, Code, (thousand), Median, change, Mean, change, 10, 20, 25, 30, 40, 60, 70, 75, 80, 90`. Descriptions are `"<Region>, <Occupation>"` **with leading indentation** (6 spaces at SOC4, 4 at SOC3), codes `'1111`/`'111`. Exactly the 11 regions, 412 SOC4 × 11 = 4,532 rows (1,409 medians, 3,247 means) and 104 SOC3 × 11 = 1,144 rows (820 medians). Three footer rows (`KEY - …`, `The quality of an estimate…`, `Source: …`) contain a comma but no code, so the parser must skip code-less rows before checking the region. Recorded in design D1.
- **1.3:** Confirmed by the owner in the Firebase console (2026-11-29): `salary_benchmarks` with `country == 'UK'` and `id_code == '213'` (the parent of 2134) holds two docs, for 2025 and 2026. So cascade step 3 has its national SOC3 denominator for the newest year.
- **1.4:** OS **Code-Point Open** (GB, CSV, 14 MB, version 2026-11, `https://api.os.uk/downloads/v1/products/CodePointOpen/downloads?area=GB&format=CSV&redirect`). Licence: OS OpenData = Open Government Licence v3, which permits redistributing derived data with the attribution lines (OS, Royal Mail, National Statistics) now in the script header. All 351 of its `Admin_district_code`s are 2025 LAD codes. It's GB-only; Northern Ireland postcode data is licensed separately by LPS (not OGL), so `BT` outcodes are mapped to `N92000002` by rule instead of from NI data. LAD→region and LAD→CTYUA come from the ONS Geoportal `LAD25_RGN25_EN_LU_v2` and `LAD25_CTYUA25_UK_LU_v2` feature services (OGL). `ONS_LOCATIONS`' `gov_name`s are ASHE Table 7.7a's descriptions, whose `Code` column gives every location's GSS code directly; the only codes the lookups don't contain are the 6 metropolitan counties and Inner/Outer London (fixed override table) and the country-level codes.
- **1.5:** CPIH: `months[]` of `{ year: '2026', month: 'October', value: '144.6', … }` (strings); 466 months, newest Oct 2026 = 144.6, released 18 Nov. PIPR (18 Nov 2026 release, 18.9 MB, link `…/18november2026/priceindexofprivaterentsukmonthlypricestatistics10.xlsx`: the filename suffix varies per release, so the link is scraped): sheet `Table 1`, header on row 3: `Time period` (Excel date serial), `Area code`, `Area name`, `Region or country name`, `Index`, `Monthly change`, `Annual change`, `Rental price`, then per-bed/per-type columns. Newest month Oct 2026: 357 rows, 348 with a GSS code and a numeric rent (E06/E07/E08/E09 LAs, E12 regions, W06, S33 Scottish rental areas, countries). Northern Ireland is `[x]` for the newest two months and its BRMAs have code `[z]`. Scottish council areas (S12) aren't published, so Scottish rents fall back to Scotland; English counties (E10) aren't published, so county rents fall back to the region. Recorded in design D3/D4.
- **1.6:** `CRON_SECRET` (Production) and `RESEND_API_KEY` (Production, Preview) exist in Vercel.

## 2. Location lookup

- [x] 2.1 `scripts/build-uk-geo.ts`: download the lookups, build `regions`, `places` (every `ONS_LOCATIONS` entry, plus a manual override table for names that don't match) and `outcodes` (majority LAD). Write `shared/data/uk-geo.json` and fail if any `ONS_LOCATIONS` entry is unmatched. Run it with `pnpm dlx tsx scripts/build-uk-geo.ts`; no new dependency.
- [x] 2.2 Commit the generated `shared/data/uk-geo.json`, and add it to `coverage.exclude` if Vitest tries to instrument it (it's static data, §8).
- [x] 2.3 `shared/utils/ukGeo.ts`: the `GB_REGIONS` 11-entry name→GSS table, `resolveUkLocation(input)` per design D3, and a server-only header comment.
  - Tests: `shared/utils/tests/ukGeo.spec.ts`, covering a place name, a "UA" suffix, an outcode, a full postcode, lowercase/spacing variants, Northern Ireland, unknown input and every `GB_REGIONS` entry.

## 3. Table 15 seeding

- [x] 3.1 `shared/utils/govSpreadsheet.ts`: add `scope: 'regional-occupation'` per design D1. Split region/occupation, set `soc_level`, add `geo_code` from `GB_REGIONS`, keep rows with a median or a mean, and throw on an unknown region.
  - Tests in `shared/utils/tests/govSpreadsheet.spec.ts` with a small fixture workbook built in the test: a mean-only row, a suppressed row, a 3-digit row, an unknown region and the apostrophe code.
- [x] 3.2 `app/pages/admin/seed.vue`:
  - Add the scope option with expected-file text naming "ASHE Table 15.7a (4-digit and 3-digit SOC), Full-Time" (admin page, so a hardcoded string is fine).
  - Append the code to doc ids for this scope.
  - Skip the Algolia sync step for this scope.
  - Make delete-by-year for this scope filter `soc_level in [3, 4]`.
- [ ] 3.3 Seed 2026 Table 15 (4-digit and 3-digit) to **production** through the admin seeder. Afterwards verify the counts in Firestore: about 4,532 + 1,144 docs minus rows with neither a median nor a mean. Confirm the Table 7.7a records are unchanged (still 782 UK `title: 'All'` across years).

## 4. Engine cascade

- [x] 4.1 `server/utils/engine/baselines.ts`: implement the UK regional micro cascade per design D2.
  - Resolve the request location with `resolveUkLocation`.
  - Query regional docs by `id_code` + `geo_code` and national 3/4-digit docs, all pinned to one year. Return `basis`.
  - Tests in `server/utils/engine/tests/baselines.spec.ts`: each of the 4 steps, a year mismatch between steps (falls through rather than mixing years), Northern Ireland and an unresolvable location.
- [x] 4.2 Add `basis` to `EngineOutput` (`server/utils/engine/types.ts`) and to `/api/engine/benchmark`'s response. Update the endpoint test.

## 5. UI honesty for estimated figures (UK results page)

- [x] 5.1 Pass `basis` through `useLocationEngine` (new return field `regionalBasis`) and update its spec.
- [x] 5.2 Where the results page shows the regional figure (`app/components/Section/UKComparison.vue`, the regional block of the government comparison card), show an "Estimated from published regional data" note when `regionalBasis` is `regional-estimated` or `regional-parent`. Add i18n keys in both `i18n/locales/en-GB/*.json` and `en-US` (§6). USA pages are unaffected; the field is absent for USA.
  - _Implementation:_ `UKComparison.vue` turned out to be rendered nowhere, and the government comparison card shows only the national figure. The regional figure reaches users through the MCA score's "Role Benchmark" (micro) row in `app/components/Section/Score/Mca.vue`, so the note is appended to that row's description (`mca.breakdowns.micro.estimated`, both locales) via a new `regionalBasis` prop from the results page.

## 6. Economics ingestion

- [x] 6.1 `server/utils/economicsSync.ts`: `syncCpih()` and `syncRents()` per design D4, each validating shape before any write and recording redacted `lastError` on failure (§9.6).
  - Tests: `server/utils/tests/economicsSync.spec.ts`, with fixture JSON and a fixture workbook. Cover the happy path, a fetch 5xx, a 429 (treated as failure, nothing written), too few rows and a missing rents link on the dataset page.
- [x] 6.1a Extract the duplicated timing-safe `CRON_SECRET` check from `clean-cache.get.ts` and `sync-trends.get.ts` into `server/utils/cronAuth.ts` `verifyCronSecret(event)` (throws 401; 500 if the secret is unset), switch both existing crons to it with their specs still green, and add `server/utils/tests/cronAuth.spec.ts` (missing header, wrong secret, length mismatch, correct secret, unset secret). Every later cron (`prewarm-live`, `report-usage`) uses it.
- [x] 6.2 `server/api/cron/sync-economics.get.ts`: `verifyCronSecret(event)`, `Promise.allSettled` over both sources, and a Resend summary email.
  - Tests: `server/api/cron/tests/sync-economics.spec.ts`, covering 401, both succeed, one fails and the email-send failure not failing the run.
- [x] 6.3 Add `{ "path": "/api/cron/sync-economics", "schedule": "0 5 20 * *" }` to `vercel.json`.
- [x] 6.4 `firestore.rules`: add `uk_regional_occupation_benchmarks` (Table 15's own collection, design D1), `uk_economic_indicators` and `uk_rents` as `allow read, write: if false` (server-only). Add a rules test case in the existing rules test suite.
- [x] 6.5 `server/utils/economics.ts`: `getGeoEconomics(location)` per design D5, with the 6h bounded cache.
  - Tests: `server/utils/tests/economics.spec.ts`, covering LAD, CTYUA and region rent fallback, missing CPIH, an unresolvable location and cache behaviour.
- [x] 6.6 `app/pages/admin/admin-actions.vue`: show each source's `updatedAt` / `lastError`, and add a "Run economics sync now" button through a new admin endpoint `server/api/admin/sync-economics.post.ts` (`verifyAdmin`, + test). _The status is read through a second endpoint, `server/api/admin/economics-status.get.ts` (`verifyAdmin`, + test), since both metadata docs are server-only in the rules._
- [ ] 6.7 After deploy, trigger one sync from the admin page and verify `uk_economic_indicators/cpih.latest` matches the ONS figure. On 2026-11-10 the latest CPIH index was Sep 2026 = 144.0. Also verify the `uk_rents` doc count.

## 7. Verification

- [ ] 7.1 Locally against production data (read-only), check that a UK search for "software developer" in Manchester and in London now shows a regional figure with the right `basis`, and that a Belfast search shows national.
- [x] 7.2 Gate: `pnpm test:verify` passes, including the 80% per-file coverage for `ukGeo.ts`, `economicsSync.ts`, `economics.ts`, `baselines.ts` and the cron and admin handlers.
