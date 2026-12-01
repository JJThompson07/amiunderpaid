## 1. Pre-flight (confirm the real behaviour before relying on it, CODE_STANDARDS §10)

- [ ] 1.1 Run `npx -y firebase-tools@latest emulators:exec --only firestore,auth --project demo-amiunderpaid --import .emulator-data --export-on-exit "<a script that writes one doc and waits>"`. Interrupt it with Ctrl-C and confirm the doc is in `.emulator-data/` on the next run. Record the result in design.md D1/Risks. If it doesn't export, switch the launcher to the fallback named there before task 2.
- [ ] 1.2 Under that exec, print the child's `FIRESTORE_EMULATOR_HOST`, `FIREBASE_AUTH_EMULATOR_HOST` and `GCLOUD_PROJECT`, and confirm `curl 127.0.0.1:4400/emulators` lists `firestore` and `auth`. Record the exact values D3 relies on.
- [ ] 1.3 Confirm how Nuxt's `.env` loading treats a variable the launcher already set: does `.env` override it? Record which `.env` values (`FIREBASE_PROJECT_ID`, `FIREBASE_SERVICE_ACCOUNT_BASE64`) the code must ignore explicitly in emulator mode.
- [ ] 1.4 Read `server/api/admin/{sync,clear,configure}-algolia.post.ts`, `server/api/admin/job-groups/migrate.ts` and `server/api/admin/search-logs.get.ts`. Record what each does when `algoliaAdminApiKey` is `''`. Any that would call Algolia with an empty key or crash unclearly get a task 3.x fix.

## 2. Emulator mode and fail-loud startup

- [ ] 2.1 Add `scripts/dev-emulated.ts`: it creates `.emulator-data/` if missing, then runs the `emulators:exec` command from D1 with `LOCAL_EMULATORS=true` and `FIREBASE_PROJECT_ID=demo-amiunderpaid`. In `package.json`, make `dev` run it and add `dev:live` (plain `nuxt dev`) and `dev:reset` (deletes `.emulator-data/`). Add `.emulator-data/` and `.emulator-seed/` to `.gitignore` and `.prettierignore`. Verify `pnpm dev` starts and the Emulator UI shows the `demo-amiunderpaid` project.
- [ ] 2.2 In `server/utils/firebase.ts`, behind `import.meta.dev`: when `FIRESTORE_EMULATOR_HOST` is set, `useAdminApp()` initialises with `{ projectId: GCLOUD_PROJECT }` and no credential, ignoring `FIREBASE_SERVICE_ACCOUNT_BASE64`. Extend `server/utils/tests/firebase.spec.ts` to cover both branches, keeping file coverage ≥80%.
- [ ] 2.3 In `server/plugins/1.firebaseInit.ts`, behind `import.meta.dev`:
  - when `LOCAL_EMULATORS === 'true'`, throw at startup unless `FIRESTORE_EMULATOR_HOST` and `FIREBASE_AUTH_EMULATOR_HOST` are set and the project id starts with `demo-`, naming what's missing
  - in emulator mode, don't set `GOOGLE_APPLICATION_CREDENTIALS`

  Extend `server/plugins/tests/1.firebaseInit.spec.ts` for the missing-Firestore, missing-Auth, non-`demo-` and happy paths. Verify by hand: `LOCAL_EMULATORS=true nuxt dev` without emulators refuses to start.

- [ ] 2.4 In `nuxt.config.ts`, when `LOCAL_EMULATORS === 'true'`, override `vuefire.config.projectId` with `demo-amiunderpaid`. Verify in the browser that sign-in with a seeded account goes to the Auth emulator (Network tab: `127.0.0.1:9099`), and that a search writes `search_history` in the Emulator UI and nothing in production. Check production with a read-only count of today's `search_history` before and after.

## 3. Switch off shared production services in emulator mode

- [ ] 3.1 In `nuxt.config.ts`, when `LOCAL_EMULATORS === 'true'`, set the private `runtimeConfig` `algoliaAdminApiKey`, `redisRestUrl`, `redisRestToken` and `resendApiKey` to `''`. Leave `algoliaSearchApiKey`, Stripe, Reed, Jooble and BLS keys as they are. Verify with a dev-only log line at startup listing which services are off.
- [ ] 3.2 Apply any fixes from 1.4, so the Algolia admin endpoints answer an opaque 500 ("Search indexing is not configured.") when the admin key is empty, with unit tests per endpoint. Verify Admin → Seed in emulator mode writes Firestore and logs the refused Algolia step.

## 4. Seed script

- [ ] 4.1 Add `scripts/emulatorSeed/` with pure helpers, plus unit tests in `scripts/tests/emulatorSeed.spec.ts`:
  - the reference-collection allowlist: `salary_benchmarks`, `regional_salary_benchmarks`, `uk_job_groups`, `usa_job_groups`, `job_titles`
  - the emulator-target guard (emulator host set, `demo-` project)
  - Timestamp ⇄ `{ "__ts": millis }` encoding

  The tests cover refusal without a host, refusal for a non-`demo-` id, and the encoding round trip.

- [ ] 4.2 Pre-flight for the pull: run a read-only count of each allowlisted collection in production and record the counts in this task. That's the expected snapshot size.
- [ ] 4.3 Add `scripts/emulator-seed.ts pull`. It reads only the allowlisted collections with the `.env` service account, page by page in 1,000-doc pages by document id, and writes `.emulator-seed/<collection>.ndjson`. Verify that the line counts match 4.2, and that the script contains no Firestore write calls (`set`, `update`, `delete`, `batch`, `runTransaction`).
- [ ] 4.4 Add `scripts/emulator-seed.ts load`. It calls the 4.1 guard first, writes every snapshot line under its id in 500-write batches, and creates the three Auth-emulator accounts from D5: the admin gets the `admin` claim and `users/{uid}.role = 'admin'`. Add a `seed:emulator` script that runs `load` under the D1 exec with `--export-on-exit`. Verify that the Emulator UI counts match 4.2, that the admin account opens `/admin`, and that `load` without the emulator exits non-zero having written nothing.

## 5. Fill the pivot's collections locally and smoke-test

- [ ] 5.1 Under `pnpm dev`, run Admin → **Run economics sync now** and **Run Trends Sync**, and upload ASHE Table 15 through Admin → Seed (the 4-digit and 3-digit workbooks). Verify in the Emulator UI:
  - `uk_economic_indicators`, `uk_rents` and `uk_house_prices` are non-empty
  - `industry_trends` has UK and US docs
  - `uk_regional_occupation_benchmarks` has 4,327 docs

  Then restart `pnpm dev` and confirm they persist.

- [ ] 5.2 Smoke-test against the emulator:
  - `/salary/software-engineer/uk/london`: regional basis, and the living-costs section is populated
  - `/insights/industry-trends`: shows data
  - `/explorer`: renders
  - signed in as `developer@local.test`: create an API key, and `curl` `/v1/benchmark?role=software%20engineer&location=london&salary=45000` with it

  Record what each shows.

## 6. Docs and standards

- [ ] 6.1 Add a "Local development" section to `README.md`. It covers:
  - Java, and the first-run order: `seed:emulator` (after `emulator-seed.ts pull`), `dev`, then the syncs
  - the test accounts and their password
  - `dev:live` and when it's appropriate
  - `dev:reset`
  - `devProviderOverride` for not spending Reed and Jooble calls
- [ ] 6.2 If implementation turned up a convention CODE_STANDARDS.md doesn't cover (likely: "scripts that write data refuse non-emulator targets unless explicitly run against production"), propose it in CODE_STANDARDS.md §10 and say so in the PR. If AGENTS.md or `openspec/config.yaml` state how local dev reaches Firestore, update them in the same change.

## 7. Verification gate

- [ ] 7.1 Run `pnpm test:verify` with port 3000 free, capturing the real exit code. Then run `agy-pr-review -p -b feature/benchmarkmyrole-api` until it's `[APPROVE AND MERGE]` with no critical issues or improvements open.
