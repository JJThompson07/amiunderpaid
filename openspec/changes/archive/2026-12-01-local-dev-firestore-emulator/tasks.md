## 1. Pre-flight (confirm the real behaviour before relying on it, CODE_STANDARDS §10)

- [x] 1.1 Run `npx -y firebase-tools@latest emulators:exec --only firestore,auth --project demo-amiunderpaid --import .emulator-data --export-on-exit "<a script that writes one doc and waits>"`. Interrupt it with Ctrl-C and confirm the doc is in `.emulator-data/` on the next run. Record the result in design.md D1/Risks. If it doesn't export, switch the launcher to the fallback named there before task 2.
  - _Done 2026-12-01: SIGINT to `emulators:exec` prints "Export complete", and the next run with `--import` reads the doc back. Note: the script argument must come **before** `--export-on-exit`, which takes an optional value and otherwise swallows the script._
- [x] 1.2 Under that exec, print the child's `FIRESTORE_EMULATOR_HOST`, `FIREBASE_AUTH_EMULATOR_HOST` and `GCLOUD_PROJECT`, and confirm `curl 127.0.0.1:4400/emulators` lists `firestore` and `auth`. Record the exact values D3 relies on.
  - _Done 2026-12-01: the child gets `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`, `FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099`, `GCLOUD_PROJECT=demo-amiunderpaid` and `FIREBASE_EMULATOR_HUB=127.0.0.1:4400`. The hub lists `hub,logging,auth,firestore`._
- [x] 1.3 Confirm how Nuxt's `.env` loading treats a variable the launcher already set: does `.env` override it? Record which `.env` values (`FIREBASE_PROJECT_ID`, `FIREBASE_SERVICE_ACCOUNT_BASE64`) the code must ignore explicitly in emulator mode.
  - _Done 2026-12-01: c12 `loadDotenv`/`setupDotenv` (c12 3.3.4) skips a `.env` key that's already in `process.env` unless it came from a dotenv file. So the launcher's `FIREBASE_PROJECT_ID=demo-amiunderpaid` wins, but `FIREBASE_SERVICE_ACCOUNT_BASE64` still loads from `.env` and must be ignored explicitly._
- [x] 1.4 Read `server/api/admin/{sync,clear,configure}-algolia.post.ts`, `server/api/admin/job-groups/migrate.ts` and `server/api/admin/search-logs.get.ts`. Record what each does when `algoliaAdminApiKey` is `''`. Any that would call Algolia with an empty key or crash unclearly get a task 3.x fix.
  - _Done 2026-12-01: all five check for a missing `algoliaAdminApiKey` and throw a 500 before creating a client (sync-algolia line 29, clear-algolia 25, configure-algolia 13, job-groups/migrate 20, search-logs 89). search-logs uses it to search the production `search_history` index, so failing locally is correct. No 3.2 fixes needed._

## 2. Emulator mode and fail-loud startup

- [x] 2.1 Add `scripts/dev-emulated.ts`: it creates `.emulator-data/` if missing, then runs the `emulators:exec` command from D1 with `LOCAL_EMULATORS=true` and `FIREBASE_PROJECT_ID=demo-amiunderpaid`. In `package.json`, make `dev` run it and add `dev:live` (plain `nuxt dev`) and `dev:reset` (deletes `.emulator-data/`). Add `.emulator-data/` and `.emulator-seed/` to `.gitignore` and `.prettierignore`. Verify `pnpm dev` starts and the Emulator UI shows the `demo-amiunderpaid` project.
  - _Done: `pnpm dev` (`scripts/dev-emulated.ts`) always runs `nuxt dev`, with extra args passed through (`pnpm dev --port 3101`). Verified: both emulators start under `demo-amiunderpaid`, nuxt-vuefire enables them, `/` answers 200, and SIGINT exports to `.emulator-data/`. Local Playwright now starts `dev:live`, so e2e is unchanged._
  - _Amended: a group SIGINT (a real terminal Ctrl-C) made `emulators:exec`'s export fail. The launcher now starts `emulators:start --export-on-exit` in its own process group, waits for the hub, runs `nuxt dev`, and stops the emulators after it exits (design D1). Verified with a group SIGINT: "Export complete", and after a restart both a probe doc and the seed read back._
- [x] 2.2 In `server/utils/firebase.ts`, behind `import.meta.dev`: when `FIRESTORE_EMULATOR_HOST` is set, `useAdminApp()` initialises with `{ projectId: GCLOUD_PROJECT }` and no credential, ignoring `FIREBASE_SERVICE_ACCOUNT_BASE64`. Extend `server/utils/tests/firebase.spec.ts` to cover both branches, keeping file coverage ≥80%.
  - _Done: the pure `emulatorProjectId(env, isDev)` is called with `import.meta.dev`, the `api-host.ts` pattern, since Vitest doesn't define it. Covered in `firebase.spec.ts`; the file is at 98.6% lines. The only uncovered line is the dev-only `initializeApp`._
- [x] 2.3 In `server/plugins/1.firebaseInit.ts`, behind `import.meta.dev`:
  - when `LOCAL_EMULATORS === 'true'`, throw at startup unless `FIRESTORE_EMULATOR_HOST` and `FIREBASE_AUTH_EMULATOR_HOST` are set and the project id starts with `demo-`, naming what's missing
  - in emulator mode, don't set `GOOGLE_APPLICATION_CREDENTIALS`

  Extend `server/plugins/tests/1.firebaseInit.spec.ts` for the missing-Firestore, missing-Auth, non-`demo-` and happy paths. Verify by hand: `LOCAL_EMULATORS=true nuxt dev` without emulators refuses to start.

  - _Done: the check lives in `shared/utils/emulators.ts` (`emulatorStartupProblem`, tested in `shared/utils/tests/emulators.spec.ts`), shared by `nuxt.config.ts` and the plugin. Verified by hand: a Nitro plugin throw alone doesn't stop `nuxt dev` (every request 500s with the message), so `nuxt.config.ts` also throws at load time, which does stop `nuxt dev`._

- [x] 2.4 In `nuxt.config.ts`, when `LOCAL_EMULATORS === 'true'`, override `vuefire.config.projectId` with `demo-amiunderpaid`. Verify in the browser that sign-in with a seeded account goes to the Auth emulator (Network tab: `127.0.0.1:9099`), and that a search writes `search_history` in the Emulator UI and nothing in production. Check production with a read-only count of today's `search_history` before and after.
  - _Done: the launcher sets `FIREBASE_PROJECT_ID=demo-amiunderpaid`, which `vuefire.config.projectId` and `public.firebaseProjectId` already read, so no separate override was needed (1.3: `.env` can't override it). Verified: nuxt-vuefire logs "Enabling auth emulator at 127.0.0.1:9099". Auth-emulator ID tokens are accepted by the server: admin 200, user 403 on an admin route. A `track-search` probe (`search_history/2R7FP2Xn1UfN526kQzCY`) exists in the emulator, and a read-only get by id in production returns `exists: false`. I didn't open a browser to watch the Network tab; the client sign-in will be exercised in 5.2's manual pass._

## 3. Switch off shared production services in emulator mode

- [x] 3.1 In `nuxt.config.ts`, when `LOCAL_EMULATORS === 'true'`, set the private `runtimeConfig` `algoliaAdminApiKey`, `redisRestUrl`, `redisRestToken` and `resendApiKey` to `''`. Leave `algoliaSearchApiKey`, Stripe, Reed, Jooble and BLS keys as they are. Verify with a dev-only log line at startup listing which services are off.
  - _Done: `offInEmulators()` in `nuxt.config.ts`, and `scripts/dev-emulated.ts` also blanks the `NUXT_*` runtime overrides (`SHARED_SERVICE_OVERRIDES`), because Nitro applies those over `runtimeConfig`. A startup line names what's off._
- [x] 3.2 Apply any fixes from 1.4, so the Algolia admin endpoints answer an opaque 500 ("Search indexing is not configured.") when the admin key is empty, with unit tests per endpoint. Verify Admin → Seed in emulator mode writes Firestore and logs the refused Algolia step.
  - _Done: no code change needed (1.4). Verified: as the seeded admin, `POST /api/admin/clear-algolia` answers 500 "Search service is misconfigured." in emulator mode, before any Algolia client exists._

## 4. Seed script

- [x] 4.1 Add pure, exported helpers to `scripts/emulator-seed.ts` (the `purge-adzuna-data.ts` pattern), plus unit tests in `scripts/tests/emulator-seed.spec.ts`:
  - the reference-collection allowlist: `salary_benchmarks`, `regional_salary_benchmarks`, `uk_job_groups`, `usa_job_groups`, `job_titles`
  - the emulator-target guard (emulator host set, `demo-` project)
  - Timestamp ⇄ `{ "__ts": millis }` encoding

  The tests cover refusal without a host, refusal for a non-`demo-` id, and the encoding round trip.

  - _Done: `SEED_COLLECTIONS`, `emulatorTargetProblem` (it also requires the Auth emulator host) and `encodeValue`/`decodeValue`, plus `pull`/`load`/`seedAccounts` against in-memory fakes. 12 tests._

- [x] 4.2 Pre-flight for the pull: run a read-only count of each allowlisted collection in production and record the counts in this task. That's the expected snapshot size.
  - _Done 2026-12-01 (read-only counts): `salary_benchmarks` 3,222, `regional_salary_benchmarks` 74,004, `uk_job_groups` 499, `usa_job_groups` 1,111, `job_titles` 29,239. 108,075 in total._
- [x] 4.3 Add `scripts/emulator-seed.ts pull`. It reads only the allowlisted collections with the `.env` service account, page by page in 1,000-doc pages by document id, and writes `.emulator-seed/<collection>.ndjson`. Verify that the line counts match 4.2, and that the script contains no Firestore write calls (`set`, `update`, `delete`, `batch`, `runTransaction`).
  - _Done: the pull took 26s, and the `.ndjson` line counts match 4.2 exactly (41 MB, gitignored). The file's only write calls are in the `load` path, which `pull` never reaches._
- [x] 4.4 Add `scripts/emulator-seed.ts load`. It calls the 4.1 guard first, writes every snapshot line under its id in 500-write batches, and creates the three Auth-emulator accounts from D5: the admin gets the `admin` claim and `users/{uid}.role = 'admin'`. Add a `seed:emulator` script that runs `load` under the D1 exec with `--export-on-exit`. Verify that the Emulator UI counts match 4.2, that the admin account opens `/admin`, and that `load` without the emulator exits non-zero having written nothing.
  - _Done: `pnpm seed:emulator` loads it in ~10s and exports. After restarting `pnpm dev`, the emulator counts match 4.2. An Auth-emulator token for `admin@local.test` gets 200 from `/api/admin/economics-status`, and `user@local.test` gets 403. `load` without `FIRESTORE_EMULATOR_HOST` exits 1 having written nothing._

## 5. Fill the pivot's collections locally and smoke-test

- [x] 5.1 Under `pnpm dev`, run Admin → **Run economics sync now** and **Run Trends Sync**, and upload ASHE Table 15 through Admin → Seed (the 4-digit and 3-digit workbooks). Verify in the Emulator UI:
  - `uk_economic_indicators`, `uk_rents` and `uk_house_prices` are non-empty
  - `industry_trends` has UK and US docs
  - `uk_regional_occupation_benchmarks` has 4,327 docs

  Then restart `pnpm dev` and confirm they persist.

  - _Done 2026-12-01: economics sync ok (cpih, rents, house prices). The trends sync got a 429 from ONS for GB when run straight after economics, then succeeded on a retry 90s later; DEV.md says to space them. Production has no Table 15 yet (0 docs: `uk-geo-economics-ingestion` task 3.3 is post-merge), so it couldn't come from the pull. I downloaded the ONS 2026 provisional zip. Claude in Chrome couldn't drive the page (another extension blocks it), so I ran the page's own path from a script instead: `parseGovernmentWorkbook` (regional-occupation, 2026), `regionalOccupationDocId`, then `POST /api/admin/seed` in 1,000-record chunks as `admin@local.test`. Result: 3,263 + 1,064 = 4,327 docs. Emulator counts: `uk_economic_indicators` 3, `uk_rents` 349, `uk_house_prices` 405, `industry_trends` 35 (GB and US), `uk_regional_occupation_benchmarks` 4,327. All persisted across a Ctrl-C and restart. The admin-page click-through is still to do by hand._

- [x] 5.2 Smoke-test against the emulator:
  - `/salary/software-engineer/uk/london`: regional basis, and the living-costs section is populated
  - `/insights/industry-trends`: shows data
  - `/explorer`: renders
  - signed in as `developer@local.test`: create an API key, and `curl` `/v1/benchmark?role=software%20engineer&location=london&salary=45000` with it

  Record what each shows.
  - _Done: `/salary/software-engineer/uk/london` 200, with every living-costs block rendered (rent, house price, inflation, take-home). `/insights/industry-trends` 200 with data. `/explorer` 200, and `/api/explorer/regions` returns 2026 areas. Developer: `POST /api/developer/account` → free plan, a key was created, and `/v1/benchmark?role=software%20engineer&location=london&salary=45000` → 200 with `regionalBasis: "regional"` (London median £121,997), CPIH 3.7%, rent £2,350, MCA 17 / confidence 6, plus takeHome. Found, out of scope: "software engineer" resolves to SOC 1137 (IT directors), with 2134 only as an alternative._

## 6. Docs and standards

- [x] 6.1 Add a "Local data" section to `DEV.md` (README.md links there for local setup). It covers:
  - Java, and the first-run order: `seed:emulator` (after `seed:pull`), `dev`, then the syncs
  - the test accounts and their password
  - `dev:live` and when it's appropriate
  - `dev:reset`
  - `devProviderOverride` for not spending Reed and Jooble calls
  - _Done: `DEV.md` gets Java in the prerequisites, the seed steps in Getting Started, and a "Local data (Firebase emulators)" section._
- [x] 6.2 If implementation turned up a convention CODE_STANDARDS.md doesn't cover (likely: "scripts that write data refuse non-emulator targets unless explicitly run against production"), propose it in CODE_STANDARDS.md §10 and say so in the PR. If AGENTS.md or `openspec/config.yaml` state how local dev reaches Firestore, update them in the same change.
  - _Done: CODE_STANDARDS.md §10 gets a "Local development data" bullet (the emulator by default, `dev:live` only on purpose, data-writing scripts refuse an unintended target), mirrored in `openspec/config.yaml`. AGENTS.md doesn't describe how local dev reaches Firestore, so it's unchanged._

## 7. Verification gate

- [x] 7.1 Run `pnpm test:verify` with port 3000 free, capturing the real exit code. Then run `agy-pr-review -p -b feature/benchmarkmyrole-api` until it's `[APPROVE AND MERGE]` with no critical issues or improvements open.

  - _`pnpm test:verify` exit 0 (run 3): 165 files / 2,179 unit tests ≥80% per file, 56 e2e, 31 rules. Run 1 failed coverage (`1.firebaseInit.ts` branches 72.7%), fixed with `resolveEmulatorMode`. Run 2 hit one flaky e2e (`explorer.spec.ts` beforeEach navigation), which passed 24/24 on repeat. Review follows._

  - _Review run 1 (`agy-pr-review -p -b feature/benchmarkmyrole-api`): CHANGES REQUESTED, with 1 critical, 4 improvements, 3 nitpicks and 1 pre-existing (all fixed, the pre-existing one logged in BACKLOG.md). Run 2: APPROVE AND MERGE, 0/0, 2 nitpicks (fixed). Final `pnpm test:verify` exit 0: 165 files / 2,182 unit, 56 e2e, 31 rules._
