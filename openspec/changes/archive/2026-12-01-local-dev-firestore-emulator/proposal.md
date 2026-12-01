## Why

`pnpm dev` reads and writes the live production Firestore (`amiunderpaid-5a509`). That makes the BenchmarkMyRole pivot untestable locally before it merges to `main`. The collections the pivot reads are empty in production until deploy-day seeding and syncs (`uk_regional_occupation_benchmarks`, `uk_economic_indicators`, `uk_rents`, `uk_house_prices` and `industry_trends` all hold 0 docs; checked read-only on 2026-12-01). Filling them from a laptop means writing to production. Every local search also lands in production `search_history`, `user_sessions` and the live search cache, and spends from production's Reed call budget counter (`provider_usage`).

## What Changes

- **BREAKING (local workflow only):** `pnpm dev` runs against the Firebase Firestore and Auth emulators under a `demo-` project id, so it cannot reach production. The current behaviour moves to an explicit `pnpm dev:live`.
- In emulator mode, dev also can't write to the other shared production services: the Algolia admin key, Upstash Redis and Resend email are switched off. Algolia search, Stripe test mode, Reed, Jooble, ONS and BLS stay live.
- If emulator mode was asked for but the emulators aren't running, the dev server refuses to start instead of falling back to production.
- A seed script:
  - `pull`: copies the reference data the app reads (official pay benchmarks, SOC job groups, coding-index titles) from production in one read-only pass into a gitignored local snapshot.
  - `load`: writes that snapshot into the emulator, refusing any target that isn't an emulator.
  - creates local test accounts: a user, an admin with the `admin` claim, and an API developer.
- Emulator data persists between runs (import on start, export on exit), so syncs and the ASHE Table 15 upload only have to be done once locally.
- Docs on how to fill the pivot's new collections locally: the existing economics and trends syncs, and the Admin → Seed upload.

## Scope

- Local development only: `pnpm dev`, the seed script, `firebase.json` emulator settings, and the dev-only branches in Firebase initialisation.
- Firestore and Auth emulators. They're already configured in `firebase.json` and used by `pnpm test:rules`.

## Non-goals

- Production, preview or CI behaviour. nuxt-vuefire already ignores emulators in production builds, and every new branch sits behind `import.meta.dev`.
- E2E: Playwright keeps its mocked endpoints and its own server.
- Emulating Algolia, Stripe, Reed, Jooble, ONS or BLS. They stay live, and `devProviderOverride` still pins Reed and Jooble to fixtures when a run shouldn't spend calls.
- Copying personal or account data (`users`, `search_history`, `user_sessions`, `api_*`, `stripe_events`) out of production.
- Filling the production collections. That stays on the deploy checklist.

## Capabilities

### New Capabilities

- `local-dev-environment`: how local development is isolated from production data. Covers the default emulator mode, the explicit live mode, fail-loud startup, the emulator-only seed target and the read-only production pull.

### Modified Capabilities

(none)

## Impact

- **Code:** `server/utils/firebase.ts` (`useAdminApp`), `server/plugins/1.firebaseInit.ts`, `nuxt.config.ts` (dev-only emulator settings and switched-off secrets), `package.json` scripts, `firebase.json`, `.gitignore`.
- **New:** `scripts/emulator-seed.ts` with its tests, plus a local-development section in the README.
- **Dependencies:** none new. It uses `firebase-tools` through `npx -y`, as `test:rules` already does, and the existing `firebase-admin`.
- **Cost:** one `pull` reads about 107k production docs: `regional_salary_benchmarks` 74,004, `salary_benchmarks` 3,222, `uk_job_groups` 499, plus `usa_job_groups` and the ~29k `job_titles`. That's a few cents of Firestore reads, run by hand.
