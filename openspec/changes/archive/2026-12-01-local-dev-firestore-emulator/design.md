## Context

See proposal.md (Why). The current state, checked on 2026-12-01:

- **Firebase on the server:** `useAdminApp()` (`server/utils/firebase.ts`) initialises `firebase-admin` from `FIREBASE_SERVICE_ACCOUNT_BASE64`, the production service account. `server/plugins/1.firebaseInit.ts` copies the same credentials into `GOOGLE_APPLICATION_CREDENTIALS` for vuefire's own admin app, which mints the `__session` cookie.
- **Firebase on the client:** the vuefire `config.projectId` comes from `FIREBASE_PROJECT_ID` in `.env`.
- **What already exists:**
  - `firebase.json` configures the Firestore (8080) and Auth (9099) emulators and the UI. Only `pnpm test:rules` uses them, through `npx -y firebase-tools@latest emulators:exec`.
  - nuxt-vuefire 1.x already detects emulators outside production. At `nuxt dev` start it asks the Emulator Hub (`127.0.0.1:4400`). If emulators answer, it sets `FIRESTORE_EMULATOR_HOST`, `FIREBASE_AUTH_EMULATOR_HOST` and the client emulator plugins (`node_modules/nuxt-vuefire/dist/module.mjs`, `autodetectEmulators`). `firebase-admin` honours those variables too.
  - What's missing is a guarantee. If the hub isn't running, everything silently uses production. And the project id stays the production one.
- **Shared production services reached from dev:**
  - Algolia admin writes: `server/api/admin/{sync,clear,configure}-algolia.post.ts` and `job-groups/migrate.ts`. Admin → Seed calls `clear-algolia` for the national and regional scopes.
  - Upstash Redis, through `runtimeConfig.redisRestUrl` and `redisRestToken`.
  - Resend alert email, through `runtimeConfig.resendApiKey`.
  - Server-side Algolia search uses only `algoliaSearchApiKey`.

## Goals / Non-Goals

**Goals:**

- `pnpm dev` can't touch production data, by construction rather than by convention.
- Local data reflects production's reference data, and the pivot's new collections can be filled locally with the real sync and upload code.

**Non-Goals:**

- Emulating third-party APIs.
- Changing any production code path. Every branch is dev-only.
- Any change to e2e. Its server is started by Playwright with `E2E=true`, and its endpoints stay mocked.

## Decisions

### D1. `pnpm dev` starts the emulators, then runs `nuxt dev` against them

`pnpm dev` runs a small Node launcher (`scripts/dev-emulated.ts`). The launcher creates `.emulator-data/` on the first run, because `--import` needs it to exist. Then it starts:

```
firebase-tools emulators:start --only firestore,auth --project demo-amiunderpaid --import .emulator-data --export-on-exit .emulator-data
```

It waits until the hub (`127.0.0.1:4400/emulators`) lists both emulators, then runs `nuxt dev`. The environment it passes sets `LOCAL_EMULATORS=true`, `FIRESTORE_EMULATOR_HOST`, `FIREBASE_AUTH_EMULATOR_HOST` and `GCLOUD_PROJECT`. When `nuxt dev` exits, the launcher sends the emulators SIGINT, and they export before stopping. The old command becomes `pnpm dev:live` (plain `nuxt dev`). The hub is up before `nuxt dev` starts, so vuefire's autodetection finds it.

The emulators run in their own process group, so a terminal Ctrl-C reaches `nuxt dev` but not them. _Amended during implementation:_ the first version wrapped `nuxt dev` in `emulators:exec`. Pre-flight 1.1 signalled only the firebase process and saw the export succeed. A real Ctrl-C signals the whole foreground group, though. With the emulators in that group, they began shutting down while `emulators:exec` was exporting, and the export failed ("Export request failed"), so every stop lost the session's data.

_Alternatives considered:_

- **Rely on vuefire autodetection with emulators started in another terminal.** Rejected: forgetting the terminal silently means production.
- **A `concurrently` setup.** Rejected: it adds a dependency, and exec already ties the lifetimes together.

### D2. A `demo-amiunderpaid` project id, and no credentials in emulator mode

`demo-` project ids are Firebase's reserved emulator-only ids: any call that escapes the emulators fails instead of reaching a real project. In emulator mode:

- `useAdminApp()` initialises with `{ projectId }` and no credential.
- `1.firebaseInit.ts` doesn't set `GOOGLE_APPLICATION_CREDENTIALS`.
- `nuxt.config.ts` overrides the client `projectId` with the same id.

The `.env` service account is still loaded by Nuxt, so the code has to ignore it rather than rely on it being blank. Both server branches sit behind `import.meta.dev`, so production bundles drop them (CODE_STANDARDS §9.5).

_Alternative considered:_ run the emulators under the production project id. Rejected: a mistake would then reach real data instead of failing.

### D3. Fail loudly at startup

A dev-only check runs at Nitro startup (in `1.firebaseInit.ts`, behind `import.meta.dev`). When `LOCAL_EMULATORS === 'true'`, it throws unless all three hold:

- `FIRESTORE_EMULATOR_HOST` is set
- `FIREBASE_AUTH_EMULATOR_HOST` is set
- the project id starts with `demo-`

The error names what's missing. This changes a silent fallback into a loud failure, which is allowed because it's local only. The pre-flight task (1.x) confirms what exec actually sets before relying on it.

### D4. Switch off shared production services in `nuxt.config.ts`

When `LOCAL_EMULATORS === 'true'`, the private `runtimeConfig` sets `algoliaAdminApiKey`, `redisRestUrl`, `redisRestToken` and `resendApiKey` to `''`. Each existing consumer already handles a missing value safely:

- Redis falls back to in-memory limits and Firestore usage, as documented in `server/utils/api/rateLimit.ts`.
- The Resend senders log "No RESEND_API_KEY configured".
- The Algolia admin endpoints fail. Their exact behaviour is confirmed in pre-flight; if any would crash unclearly, it gets an explicit 500 "misconfigured" (§9.4).

`LOCAL_EMULATORS` is set only by the dev launcher and never in Vercel. Even if it were set, all it does is remove secrets.

_Alternative considered:_ a guard in every Algolia, Redis and Resend call site. Rejected: more surface area, and easy to miss in new code.

### D5. Seed script with `pull` and `load`

`scripts/emulator-seed.ts`, with its pure logic exported from the same file, tested in `scripts/tests/emulator-seed.spec.ts`:

- **`pull`** reads with the production service account from `.env`, and only these collections: `salary_benchmarks`, `regional_salary_benchmarks`, `uk_job_groups`, `usa_job_groups`, `job_titles`. It writes one NDJSON file per collection to `.emulator-seed/` (gitignored), as `{ id, data }` lines with Firestore Timestamps encoded as `{ "__ts": <millis> }`. It paginates by document id, in 1,000-doc pages, so it never holds a whole collection in memory. It never calls a write API.
- **`load`** refuses unless `FIRESTORE_EMULATOR_HOST` is set and the project id starts with `demo-`. It then writes each snapshot line under its original id in 500-write batches, and creates three Auth-emulator accounts:
  - `user@local.test`, email-verified
  - `admin@local.test`, with the `admin` claim and `users/{uid}.role = 'admin'`, as `scripts/grant-admin.ts` does
  - `developer@local.test`, email-verified

  They share one fixed, documented password that only exists in the emulator.

- **`pnpm seed:emulator`** runs `load` through the same launcher as `pnpm dev`, so the emulators export the seed when it finishes.

The collection allowlist, the guard and the encoding are pure functions, so the risky parts get unit tests.

_Alternative considered:_ `gcloud firestore export` to a bucket, then `emulators:start --import`. Rejected: it needs a GCS bucket and project-level export rights, and copies every collection, including personal data.

### D6. Persistence and reset

`.emulator-data/` is gitignored and holds the emulator export. `pnpm dev:reset` deletes it. After a reset you run `seed:emulator` again.

### D7. Filling the pivot's collections locally

Nothing new is needed. The existing admin actions work unchanged against the emulator:

- **Run economics sync now** fills CPIH, rents and house prices, with live ONS calls.
- **Run Trends Sync** fills industry trends, with live ONS and BLS calls.
- **Admin → Seed** takes the ASHE Table 15 workbooks. Its Algolia step is refused by D4, and the Firestore part completes.

The README documents the order.

## Risks / Trade-offs

- **Ctrl-C doesn't reach the emulators' export.** If the emulators don't export when they're stopped, local work is lost on every stop. → Pre-flight task 1.1 checks this. It missed the process-group case, which a group-SIGINT test caught in implementation; see D1.
- **The Firestore emulator needs Java.** `pnpm test:rules` already runs locally, so Java is present. The README states the requirement.
- **Reed and Jooble stay live.** Local searches still spend real calls, and now the production `provider_usage` counter doesn't see them. Reed's budget is self-imposed, but Jooble's 100 requests a day is real. → The README points to `devProviderOverride` fixtures for routine work.
- **The snapshot ages.** Reference data changes about once a year (ASHE), so re-pulling is a manual step, noted in the README.
- **The pull reads about 107k docs from production.** That's cents, read-only, and run by hand.
- **Firestore security rules now apply to local client reads** (they're bypassed nowhere). That's desirable, and any rule gap it exposes is a real bug.

## Migration Plan

Local only. Developers re-run `pnpm install` (nothing new), then `pnpm seed:emulator` once, then `pnpm dev`. Rollback means reverting the change. `pnpm dev:live` keeps the old behaviour available throughout.
