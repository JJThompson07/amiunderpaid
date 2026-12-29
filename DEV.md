# 💻 Local Development Setup

Welcome to the **Am I Underpaid?** and **Benchmark My Role** developer documentation.

### Prerequisites

- **Node.js**: v24.0.0 or higher
- **pnpm**: v9 or higher
- **Java**: 25 or higher, for the Firebase emulators (`java -version`): `test:rules` runs the latest firebase-tools, which needs Java 25 from 16.0.0

## 1. Getting Started

1.  **Clone the repository:**

    ```bash
    git clone <repository-url>
    cd amiunderpaid
    ```

2.  **Install dependencies:**
    This project uses `pnpm` for efficient package management.

    ```bash
    pnpm install
    ```

3.  **Configure Environment Variables:**
    Copy the `.env.example` file to `.env` and configure the required keys.

    ```bash
    cp .env.example .env
    ```

    _Important: For the `FIREBASE_SERVICE_ACCOUNT_BASE64` variable, you must base64 encode your service account JSON file so it can be safely passed as a single-line string without escaping issues._

    ```bash
    cat service-account.json | base64
    ```

4.  **Seed the local database once** (see [Local data](#local-data-firebase-emulators) below):

    ```bash
    pnpm seed:pull       # read-only copy of production reference data
    pnpm seed:emulator   # load it into the emulators
    ```

5.  **Run the development server:**
    ```bash
    pnpm dev
    ```

## Local data (Firebase emulators)

`pnpm dev` runs the app against the Firestore and Auth emulators, under the emulator-only `demo-amiunderpaid` project, so nothing you do locally reaches production. If the emulators can't start, `pnpm dev` refuses to start rather than quietly using production. The Emulator UI is at http://127.0.0.1:4000.

- **Data persists** in `.emulator-data/` (gitignored): it's imported when `pnpm dev` starts and exported when you stop it, Ctrl-C included. `pnpm dev:reset` deletes it, then run `pnpm seed:emulator` again.
- **The seed** is a read-only pull of the reference collections the app reads (`salary_benchmarks`, `regional_salary_benchmarks`, `uk_job_groups`, `usa_job_groups`, `job_titles`, and the ESCO skills in `esco_skills` and `uk_soc_skills`, about 122k docs, a few cents of reads) into `.emulator-seed/` (gitignored). No user, search, API-account or billing data is copied. Pull again when production's reference data changes (a new ASHE year, a new ESCO import). `pnpm seed:emulator` refuses any target that isn't an emulator.
- **After a new ASHE or BLS year** is uploaded to production's `salary_benchmarks`, re-run the skills import for that country (`pnpm import:esco:production`, or `pnpm import:esco:usa:production`, as a dry run first, then with `--execute`). Each job's links (openspec job-links) carry a copy of the national pay, taken at import, and keep the old figures until then; the dry run prints the pay years it found. Then `pnpm seed:pull` to bring the new docs down.
- **Test accounts**: `user@local.test`, `admin@local.test` (admin) and `developer@local.test`, all with the password `local-password`. They exist only in the Auth emulator.
- **Filling the newer collections**: sign in as the admin and use Admin → Admin Actions → **Run economics sync now**, then, a few minutes later, **Run Trends Sync** (run back to back, ONS can answer the second with 429). Upload ASHE Table 15 through Admin → Seed (Region × Occ.). These call ONS and BLS for real but write only to the emulator.
- **Still live in emulator mode**: Algolia search, Stripe (test mode), Reed, Jooble, ONS and BLS. Reed and Jooble calls are real, and Jooble allows 100 a day: use the dev provider toggle's fixtures when you don't need live listings. **Off**: Algolia indexing (Admin → Seed's search step fails), Redis counters and alert email.
- **Stuck ports**: if `pnpm dev` says the emulators are already running (a closed terminal or a force-quit can leave them up), run `pnpm kill-ports`. It stops the emulators the way Ctrl-C does, so they still save their data, then frees port 3000. It force-kills only what doesn't stop within a minute.
- **Leftover `firebase-export-*` folders**: the emulators write their export to a temporary `firebase-export-<timestamp>` folder in the repo root before moving it into `.emulator-data/`, and an interrupted export can leave one behind, usually empty. They're untracked and nothing reads them: once you've finished with the emulators, check what's left with `ls -d firebase-export-*` and remove them (`rmdir firebase-export-*` removes only the empty ones; look inside any that aren't before deleting).
- **`pnpm test:rules`** starts its own emulators on the same ports, so stop `pnpm dev` before running it, or `pnpm test:verify`, which includes it.
- **`pnpm dev:live`** runs against the production project as `pnpm dev` used to. Use it only when you mean to read or write production data. A plain `pnpm test:e2e` uses it with its mocked endpoints (reusing one already on port 3000). `pnpm test:verify` and CI instead run e2e against a production build (`E2E_BUILT=true`, after `E2E=true pnpm build`): Playwright starts the built server itself, never reuses one, and stops it at the end.
- **Stripe webhooks locally**: forward test-mode events with the Stripe CLI, using the test key from `.env` (`stripe login` may hold other sandboxes):

  ```bash
  stripe listen --api-key "$STRIPE_SECRET_KEY" --forward-to localhost:3000/api/stripe/webhook \
    --events checkout.session.completed,customer.subscription.updated,customer.subscription.deleted,invoice.paid,invoice.payment_failed
  ```

  It prints a `whsec_…` signing secret: start `pnpm dev` with `STRIPE_WEBHOOK_SECRET` set to it (a set variable beats `.env`). Those five events are everything the webhook handles; a dashboard endpoint, test or live, needs the same five. A test clock (`stripe.testHelpers.testClocks`) runs a subscription through renewals and failed payments in minutes. Delete the clock afterwards, which deletes its customers too.

## 2. Multi-Tenant Domain Setup

To test the routing across the different tenant domains locally, map the following in your `/etc/hosts` file:

```
127.0.0.1 ami-uk.localhost
127.0.0.1 ami-us.localhost
127.0.0.1 bmr.localhost
127.0.0.1 api.localhost
```

These match `DEV_HOSTS` in `shared/utils/hostRouting.ts`. Most browsers resolve `*.localhost` on their own; the entries cover any tool that doesn't. You can then access the different apps at e.g., `http://ami-us.localhost:3000`. Under `pnpm dev`, amiunderpaid's BenchmarkMyRole links go to `bmr.localhost:3000` and the docs' OpenAPI link to `api.localhost:3000`, so they stay in the local app.

## 🧪 Testing & Code Quality

This project maintains strict test coverage requirements (80% minimum) using **Vitest** for unit testing and **Playwright** for End-to-End (E2E) testing. All code changes must pass validation before merging.

_Note: Server API routes (`server/**`) currently have a relaxed starting threshold of 0%. When modifying or adding new server endpoints, developers MUST write corresponding unit tests to establish coverage._

```bash
# Run unit tests
pnpm test

# Check test coverage
pnpm test:coverage

# Run End-to-End tests
pnpm test:e2e
```
