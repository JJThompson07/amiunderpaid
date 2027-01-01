# Codebase Standards & Guidelines

You are an AI assistant helping to build a server-side rendered (SSR) platform served from one Nuxt app on three domains: amiunderpaid (`.co.uk` for UK content, `.com` for USA content) is the consumer UI, and benchmarkmyrole.com is the developer/API site. Which host serves which path is decided at the edge by `shared/utils/hostRouting.ts`. Please strictly adhere to the following architecture, tech stack, and conventions.

## 1. Core Tech Stack

- **Framework:** Nuxt 4 (Nitro server engine)
- **UI Component Library:** Vue 3 (Composition API)
- **Styling:** Tailwind CSS v4
- **Database & Auth:** Firebase (Firestore, Auth)
- **Firebase Libraries:** `vuefire` (Client), `firebase-admin` (Server)
- **Language:** TypeScript (Strict mode)
- **Icons:** `lucide-vue-next`
- **Internationalization:** `@nuxtjs/i18n` (vue-i18n)
- **Payments:** Stripe

## 2. Vue & Nuxt Architecture

- **Script Setup:** Always use `<script setup lang="ts">`. Never use the Options API.
- **Auto-Imports:** Rely on Nuxt's auto-import functionality. Do not manually import Vue composables (`ref`, `computed`, `watch`) or Nuxt composables (`useRouter`, `MapsTo`) unless explicitly required. Do not manually import components from the `~/components` directory.
- **Composables:** Encapsulate reusable business logic inside the `~/composables/` directory (e.g., `useDeveloperAccount()`, `useSystemToast()`).
- **State Management:** Use Nuxt `useState()` for global reactive state. Do not use Pinia or Vuex.
- **Browser storage doesn't go in a `useState` init.** A value a server render makes comes to the browser in the page's payload, and `useState` then skips its init there, so an init that reads `localStorage` only ever runs on the server, where it finds nothing, whenever any server-rendered component (e.g. the layout's header links) calls the composable. Start from the default and read the stored value once in the browser, behind a `useState` flag that only the browser sets (see `useCareerPaths`; caught in `paths-web`, where a remembered List choice was lost on arriving from another page). Test it by arriving from a server-rendered page with `navigateClientSide` (`e2e/support/navigate.ts`): a `page.reload()` on an `ssr: false` page doesn't catch it.
- **Cached routes are host-blind:** On routes cached via `swr`/`isr` route rules (e.g. `/salary/**`), never derive output from the request host (`useRequestURL()`, `$siteBrand`, host-based locale). Vercel ISR renders don't see the real host, so whatever the first render produced is served on every domain (the 2026-11-11 bug: UK result pages carried a `.com` canonical and `lang="en-US"`). Derive it from route params instead, or decide it at the edge in `shared/utils/hostRouting.ts`. A cached page that serves one fixed country but has no `country` param (e.g. the UK-only `/explorer`) declares it with `definePageMeta({ country: 'uk' })`. The locale middleware (`app/middleware/domain-routing.global.ts`) and the canonical in `app/layouts/default.vue` read it the same way they read the param. Host-dependent rendering is allowed only on uncached routes, with a comment saying why (e.g. `app/pages/index.vue`'s developer landing). Don't use Vercel Build Output `dest` rewrites to reach a Nitro-rendered page either: the function receives the original URL and 404s.
- **Cached routes are query-blind too:** an ISR render ignores the query string, so the cached HTML for `/salary/…?compare=41000` is the same page every visitor gets (checked in production 2026-11-12 and 2026-12-01). Anything derived from a query param, above all the visitor's own salary (`?compare`), must render only after hydration: compute it on the client and wrap it in `<ClientOnly>`, and keep server-rendered figures a function of the path alone. See `app/components/Section/LivingCosts/` (role-median figures in SSR, the visitor's own figures in `<ClientOnly>`) and the MCA score.

## 3. The Golden Rule of Firebase & Vuefire

- **UI Reactivity:** NEVER use `useFirebaseAuth()?.currentUser` to check reactive user state in the UI. **Always use Vuefire's `useCurrentUser()`** when you need a reactive reference to the user (e.g., checking `emailVerified`, grabbing `uid`, or calling `getIdToken()`).
- **Firebase Actions:** Only use `useFirebaseAuth()` when passing the auth instance to raw Firebase SDK functions (e.g., `signInWithEmailAndPassword(auth, ...)`, `sendEmailVerification(auth.currentUser)`, or `signOut(auth)`).
- **Auth Hydration:** You may use `useFirebaseAuth()` to call `await auth.authStateReady()` before accessing tokens to ensure Vuefire has fully hydrated the client state.
- **Client Firestore:** Use Vuefire's `useFirestore()`, `useCollection()`, and `useDocument()` for reactive real-time database queries on the frontend.
- **Server Firestore:** Use `firebase-admin/firestore` in Nitro API routes.

## 4. Component Conventions

- **Global / Generic Components:** All reusable base UI components are prefixed with `AmI` (e.g., `AmIButton`, `AmITable`, `AmIInputGeneric`).
- **Modals & Toasts:** Modals are prefixed with `Modal` (e.g., `ModalForgotPassword.vue`). Toasts are prefixed with `Toast` (e.g., `ToastGeneric.vue`, `ToastNotification.vue`).
- **Props & Emits:** Use explicit `defineProps` and `defineEmits`. Type complex props using `PropType` from `vue`.
- **Multi-Tenancy:** Consumer pages and components never branch on the brand: there is only one consumer site. `$siteBrand` (from `useNuxtApp()`) survives only as a tag: the `<html>` theme class and the brand field on analytics and user-logging events. The benchmarkmyrole developer site has its own layout (`app/layouts/developer.vue`).

## 5. Styling (Tailwind CSS)

- Always use utility-first Tailwind classes.
- Avoid custom CSS blocks in `<style scoped>` unless handling highly specific external library overrides (like ECharts or custom scrollbars).
- Use `animate-in`, `fade-in`, `slide-in-from-*` for simple micro-interactions and enter transitions.
- **Expand/collapse animations:** Never animate `max-height` with an arbitrary fixed value (e.g. `max-h-96`) — content taller than the cap gets clipped, and content shorter than it animates at the wrong speed, both reading as a "jump." Use the CSS Grid technique instead: wrap the collapsible content in a `grid` container toggled between `grid-rows-[0fr]` and `grid-rows-[1fr]` (with `transition-all duration-300 ease-in-out`), and give the direct child `overflow-hidden`. This animates to the exact content height with no JS measurement. See `app/components/Section/Score/Mca.vue` or `app/components/Brand/AmI/Faq.vue` for the reference implementation.
- **Dynamic/runtime colors without a predefined theme scale:** If a component needs a Tailwind-style 50-900 tonal scale (light-tint background + matching dark text, e.g. a badge) for a color that has no static entry in `app/assets/css/main.css` — most commonly a runtime-generated categorical palette, like one series per item in a data visualization — do **not** hand-author a new static scale in `main.css`. Call `generateColorScale(hex)` from `shared/utils/color.ts`, which derives a full `{50, 100, ..., 900}` scale from a single seed hex (hue + saturation preserved, lightness re-derived per stop from a fixed ramp) and apply the resulting shades via inline `:style` bindings. See `app/components/Section/Shared/IndustryTrendsChart.vue` for the reference implementation (chart line uses the `500` stop, its legend pill uses `100`/`800` for background/text — the same light-bg/dark-text pattern used by every other badge in this app, just computed instead of static). Also note: colors intended only for JS/`getComputedStyle()` consumption (never used as a literal Tailwind utility class like `bg-foo-500`) must be declared as plain `:root` custom properties, **not** inside the `@theme` block — Tailwind v4 tree-shakes `@theme` tokens that no scanned template references as an actual utility class, so an unreferenced `@theme` color silently never reaches the compiled CSS.

## 6. Internationalization (i18n)

- **No Hardcoded Strings:** Any text that is visual on the site should be done through the language files, unless it is within the Admin section (`~/pages/admin/`) where hardcoded strings are acceptable.
- Always use the translation function `$t('key')` in templates, and `const { t } = useI18n()` inside `<script setup>`.
- Keep translation keys organized hierarchically in JSON files located in `i18n/locales/`.
- **Write a literal `@` as `{'@'}`** (e.g. `support{'@'}amiunderpaid.com`, as `i18n/locales/*/login.json` does). vue-i18n reads `@` as the start of a linked message, and a message that doesn't compile can take its whole file's strings with it: the page then shows raw keys (caught in `us-accounts-profile`, where one email address in a privacy paragraph blanked the whole consumer section). `pnpm lint:i18n` checks keys, not that messages compile.

## 7. Server API Routes (Nitro)

- API routes live in `~/server/api/`.
- **Security:** All authenticated endpoints must verify the user's Firebase token.
  ```typescript
  const authHeader = getRequestHeader(event, 'authorization');
  if (!authHeader?.startsWith('Bearer ')) return createError({ statusCode: 401 });
  const token = authHeader.split('Bearer ')[1];
  const decodedToken = await getAuth().verifyIdToken(token);
  const userId = decodedToken.uid;
  ```
- **Admin routes:** every handler under `~/server/api/admin/` calls `await verifyAdmin(event)` itself, first, even though `server/middleware/admin-guard.ts` also gates the prefix. One gap in the middleware must not expose every handler behind it (codebase audit C1, 2026-12-03: `/api/%61dmin/grant-admin` skipped the guard and granted admin with no login). Never hand-roll the check with `verifyIdToken`: that proves a login, not the admin claim. `server/api/admin/tests/handlers-verify-admin.spec.ts` enforces this for every file in the directory.
- **Middleware that gates by path matches the decoded path.** Nitro's router decodes the path before it picks a handler, but `getRequestURL(event).pathname` is still percent-encoded, so `/api/%61dmin/…` reaches `/api/admin/…` while failing a `startsWith('/api/admin/')` check. Match on `routedPathname(event)` (`server/utils/routedPath.ts`), which decodes, collapses repeated slashes, and refuses a malformed escape with a 400, and test the gate with an encoded path. `admin-guard.ts`, `rate-limit.ts` and `api-host.ts` do. Global middleware runs on every request, so it must not 400 a stray `%` outside the paths it gates, or one bad link breaks the whole site: match first on `routedPathname(event, { strict: false })`, which decodes what it can and keeps a malformed escape as it is. A gate that only shapes the response (`rate-limit.ts`, `api-host.ts`) stops there. A gate that guards something (`admin-guard.ts`) decodes strictly once the path could fall under its prefix, and refuses a malformed escape there rather than guess.
- **Cron routes:** scheduled jobs live in `~/server/api/cron/` (outside `/api/admin/`, which `admin-guard.ts` gates on a Firebase admin session that Vercel Cron doesn't have) and call `verifyCronSecret(event)` from `server/utils/cronAuth.ts` first. It does the timing-safe `CRON_SECRET` bearer comparison: 500 when the secret is unset, 401 otherwise. Don't hand-roll the comparison. Register the schedule in `vercel.json` `crons`.
- **Dataset collections:** each imported source table gets its own Firestore collection (e.g. `uk_regional_occupation_benchmarks` for ASHE Table 15). Never mix two source tables in one collection that only a field tells apart, because every delete, count and query then has to work around the other table. Doc ids are deterministic, built from codes rather than display names, and include the data year (e.g. `uk-<region GSS>-<SOC>-<year>-year`). That way a new year's upload adds docs, re-uploading a year (provisional → revised) overwrites them in place, and each year can be deleted on its own. A new collection is `allow read, write: if false` in `firestore.rules` unless a client genuinely reads it, with a rules test.
- **Request paths read only the docs they need.** Data lookups must feel instant (Josh, 28 Dec 2026): only an AI read is allowed to make the user wait. A request never loads a whole Firestore collection to answer for one item. Anything that needs every doc, such as close neighbours, medians or rankings, is worked out when the data is imported or synced, and stored on each doc or in a summary doc (see `neighbourSkills` and `<country>-summary-esco-<version>` in `shared/utils/skills.ts`). Cache what a request reads (`server/utils/skills.ts`). Caught in `us-cv-skills`: the CV score read all 412 docs of `uk_soc_skills` (11 MB) to score one CV.

## 8. Unit Testing

- **Framework:** Vitest
- **Requirement:** Unit tests are strictly required for all new core utilities (`~/shared/utils/`, `~/server/utils/`) and composables (`~/app/composables/`).
- **Execution:** All changes MUST pass the test suite (`pnpm vitest run`) before being committed or archived.
- **Location:** Tests should be located in a `tests/` directory adjacent to the file being tested (e.g., `~/shared/utils/tests/math.spec.ts`).
- **Reusable `AmI/**` components with real logic:** A base component under `app/components/AmI/**` that carries genuine logic (state derivation, clamping, formatting — not a thin presentational wrapper) gets a unit test under an adjacent `tests/` dir too, same convention as composables/server utils (e.g. `app/components/AmI/Input/tests/RangeSlider.spec.ts`). Use `@vue/test-utils` (`mount`), and stub Nuxt's auto-imported composables/Vue Composition API globals the component references (`ref`, `computed`, `useI18n`, etc.) via `vi.stubGlobal`, mirroring the pattern already used to test composables (see `app/composables/tests/useIndustryTrends.spec.ts`) — there is no Nuxt-aware test environment configured in `vitest.config.ts`, so these are not auto-injected under plain Vitest the way they are inside the real app. Note: `vitest.config.ts`'s `coverage.include` glob does not currently cover `app/components/**` at all, so the 80%-per-file threshold below does not mechanically enforce this convention yet — write the test anyway; do not expand `coverage.include` to a blanket `app/components/**` as a side effect of a single new component, since that would retroactively demand coverage from every pre-existing, currently-untested component in the repo (a separate, much larger change).
- **Files a `scripts/` script imports use relative imports.** Scripts run under plain `pnpm tsx`, which doesn't resolve Nuxt's `~~`/`~` aliases, but Vitest does, so an aliased import anywhere in a script's import chain passes every unit test and fails only when the script is run for real (caught in `api-billing-calendar-month`: `server/utils/api/billing.ts` gained a `~~/shared/utils/…` import and broke `scripts/stripe-setup-api-billing.ts`, which the live rollout runs). Import `shared/` from `server/` with a relative path in those files, and keep a test that walks the script's imports for aliases (see the "runs under plain tsx" test in `scripts/tests/stripe-setup-api-billing.spec.ts`).
- **Reading repo files in a unit test:** Vitest runs in `happy-dom`, where `import.meta.url` is an `http:` URL, so `readFileSync(new URL('…', import.meta.url))` throws. Build the path from the repo root instead: `join(process.cwd(), 'docs/…')` (see `server/utils/cv/tests/stripPersonalDetails.spec.ts`, which runs every fake CV in the test pack).
- **Composables with watchers:** when a composable under test creates `watch`/`computed` effects outside a component, run each instance inside an `effectScope()` and `stop()` it in the test's teardown, the way a real unmount would. Otherwise watchers from one test stay live and react to the next test's `beforeEach` resets, leaking state between tests (e.g. writing `sessionStorage`). See `app/composables/tests/useAffiliateOfferToast.spec.ts`.
- **Coverage threshold vs. static lookup-table data:** `vitest.config.ts` enforces 80% coverage on all four metrics per file. For files that are purely static lookup tables (e.g. `utils/locations/uk.ts`/`usa.ts`, each territory entry expressed as its own `MAP[id] || DEFAULT` fallback), the fallback side of every entry's branch is only reachable for an id that doesn't exist in the map — not a meaningful behavior to unit test. Add such files to `coverage.exclude` (see the existing `shared/utils/market-data.ts`/`utils/seedData.ts` entries) rather than writing tests against nonexistent IDs to satisfy the threshold. This does not apply to composables or logic-bearing files with genuinely untested `if`/`else` branches — those must be tested, not excluded.

## 9. Security & Credentials

These rules are **non-negotiable** and must be applied uniformly across all server-side code.

### 9.1 Credential Access — Private `runtimeConfig` Only

All secrets and API credentials (API keys, service account JSON, webhook secrets) **MUST** be read exclusively from Nuxt's private `runtimeConfig`. This is the only mechanism that prevents secrets from leaking into the client bundle.

```typescript
// ✅ CORRECT — private runtimeConfig, server-only
const config = useRuntimeConfig();
const apiKey = config.myServiceApiKey;

// ❌ FORBIDDEN — bypasses Nuxt's validation layer, may leak to client
const apiKey = process.env.MY_SERVICE_API_KEY;

// ❌ FORBIDDEN — config.public is serialised into the client bundle
const apiKey = config.public.myServiceApiKey;

// ❌ FORBIDDEN — chained fallbacks that permit public/env access
const apiKey = config.myKey || config.public?.myKey || process.env.MY_KEY;
```

### 9.2 Register All Secrets in `nuxt.config.ts`

Every secret used by a server route or utility **MUST** be declared in the `runtimeConfig` block in `nuxt.config.ts`. Secrets not registered here will not be validated at startup.

```typescript
runtimeConfig: {
  myServiceApiKey: process.env.MY_SERVICE_API_KEY, // ✅ declared here, accessed via config
  public: {
    // Only non-sensitive values live here — this is sent to the browser
  }
}
```

### 9.3 Opaque Error Messages

Server error messages returned to the client **MUST NOT** reveal:

- Provider or vendor names (e.g. `'Reed'`, `'Jooble'`)
- Country routing logic (e.g. `for ${countryCode}`)
- Internal infrastructure topology

```typescript
// ✅ CORRECT — opaque, user-friendly
throw createError({ statusCode: 503, statusMessage: 'Market data temporarily unavailable.' });

// ❌ FORBIDDEN — leaks internal architecture
throw createError({
  statusCode: 500,
  statusMessage: `Failed to fetch Reed jobs for ${countryCode}`
});
```

Use `503 Service Unavailable` (not `500`) when the failure is caused by a downstream provider being rate-limited or unavailable, as this is semantically correct and helps downstream monitoring tools.

### 9.4 Error Status Codes

| Scenario                                              | Correct Status Code |
| ----------------------------------------------------- | ------------------- |
| Downstream provider rate-limited (429) or unavailable | `503`               |
| Missing or misconfigured server credentials           | `500`               |
| Invalid client input                                  | `400`               |
| Unauthenticated request                               | `401`               |
| Not enough credits for a paid step                    | `402`               |
| Authorised but forbidden resource                     | `403`               |

### 9.5 Dev-Only Features

Features that exist only for local development **MUST** be gated behind `import.meta.dev`, on the server (Nitro handlers and utilities) as well as the client (Vue components and composables). Both builds replace it with a literal `false` in production, so the gated code is dropped. Don't use `process.dev`: it is the deprecated Nuxt 2 spelling, and no code in this repo uses it. A gate that e2e also needs combines the two explicitly, e.g. `import.meta.dev || process.env.E2E === 'true'` in `server/utils/reed.ts`.

This guarantees zero surface area in production builds.

### 9.6 Credentials in Third-Party Error Messages

Some third-party API clients (e.g. `ofetch`/`$fetch`) embed the full request URL — including any credential sent as a query param (BLS's `registrationkey`) or a path segment (Jooble's `https://jooble.org/api/<key>`) — in the message of a thrown error. Never let that raw error message flow unredacted into anywhere it could persist or be forwarded: `console.error`/log output, outbound alert emails, admin-endpoint HTTP responses, or Firestore documents. Pass the message through `redactCredentials` in `shared/utils/sanitize.ts` before storing or surfacing it; it strips credential-shaped query params (`app_id`, `app_key`, `api_key`, `apikey`, `key`, `registrationkey`, `token`), Jooble's key path segment, and a key a provider echoes back in its own error text (BLS answers a bad key with `The key:<key> provided by the User is invalid`). Extend it there when a new provider takes or echoes its key some other way, and keep one copy: don't write a local redaction helper beside it. This is distinct from §9.3's opaque-client-error rule — §9.3 is about not naming providers/countries in a message that was already going to be generic; this is about a literal secret value appearing verbatim in a caught error's `.message`.

### 9.7 Public API Handlers and API Keys

The BenchmarkMyRole API (`api.benchmarkmyrole.com/v1/*`) is the one surface where callers authenticate with an API key rather than a Firebase token.

- **Every handler under `server/routes/v1/` MUST be wrapped in `withApi`** (`server/utils/api/auth.ts`), e.g. `export default withApi(benchmarkHandler)`. `withApi` does key authentication, the per-key rate limit, the free-plan quota, usage metering and the `{ data, meta }` / `{ error }` envelope; a bare `defineEventHandler` there would be an unauthenticated, unmetered endpoint. Put the handler logic in `server/utils/api/handlers/` so the developer playground can run it through `runAsAccount` too. `server/routes/tests/openapi.json.spec.ts` fails when a `v1` route and `public/benchmarkmyrole-openapi.json` disagree, so a new route needs its OpenAPI operation in the same change.
- **API keys and the `Authorization` header MUST never be logged or persisted unhashed.** Store only the HMAC-SHA256 hash keyed with `API_KEY_PEPPER` (`hashKey` in `server/utils/api/keys.ts`), and keep a masked form for display. The full key is returned exactly once, in the create-key response, and the portal drops it from memory when its modal closes. Never put a key or the raw header in `console.*` output, error messages, Firestore, Redis or alert emails.

### 9.8 Analytics and Browser Storage Wait for Consent

The cookie banner's `analytics_consent` cookie is the only switch for tracking (codebase audit C2, 2026-12-03: gtag.js loaded and sent page views on every visit, and the visit counter wrote `localStorage` and posted, whatever the visitor chose).

- **Nothing tracks before `analytics_consent === 'granted'`:** no analytics script, no analytics event, no visit count, and no browser-storage write made for analytics. `nuxt-gtag` runs with `initMode: 'manual'`, and `useAnalyticsConsent()` (`app/composables/useAnalyticsConsent.ts`) is the one place that starts it. New tracking goes through `useAnalytics().trackEvent` or checks `useAnalyticsConsent().granted`; never call `gtag()` or `initialize()` directly.
- **Events carry no salary and no query string.** Send `to.path`, never `to.fullPath` (`?compare=` holds the visitor's salary), and build event params field by field rather than spreading an object. GA reports every hit against `page_location`, which defaults to the full URL, so keep `send_page_view: false` in the `gtag` config and let `useAnalyticsConsent()` set a path-only `page_location` and send the page view.
- Storage a visitor's own action asks for (a remembered choice, a dismissed offer, a sign-in session) needs no consent, but the privacy policy lists it. So does any new processor or anything new kept about a visitor.
- `e2e/consent.spec.ts` fails if any Google tag, Google Analytics or `/api/analytics/session` request happens before the banner is answered or after Decline, on either site.

### 9.9 Reed Data Stays on the Website

Reed's terms of use allow its data only in the amiunderpaid website's own job and search results.

- **The public API never uses Reed.** `/v1/benchmark` (and the developer playground, which runs the same handler) passes `includeLive: false` to the engine, and there is no setting to change that.
- **A website endpoint that serves Reed-derived data, or the benchmark the paid API sells, calls `requireSiteRequest(event)` first** (`server/utils/siteRequest.ts`). Today: `/api/engine/benchmark`, `/api/market-data/jobs` and `/api/market-data/salary`. It lets through the browser's same-origin calls (`Sec-Fetch-Site`, or a same-host `Referer` for browsers without it) and the server render's own calls, which send a per-process token from `useSiteFetchHeaders()`. Everything else gets an opaque 403. A page that calls one of these endpoints passes `headers: useSiteFetchHeaders()` to its `$fetch`, or its server render is refused.
- **A signed-in endpoint that serves official figures for the caller's own saved profile doesn't need it.** `GET /api/account/pay` (the dashboard's "Your pay", openspec dashboard) reads the salary, job group and area from `consumer_accounts/{uid}`, takes no query, calls the engine with `includeLive: false` and returns only percentiles, so it carries no Reed data and no arbitrary search. A user could change their saved job group and area to read other figures; that was accepted (Josh, 2026-12-21) because it needs a login and both calls are rate-limited. An endpoint that takes the role, area or salary from the request is not this case: it calls `requireSiteRequest`.
- This stops casual scripts, not someone who fakes the headers. Visitors aren't rate-limited beyond it, by decision (2026-12-05, `BACKLOG.md`): the shared Reed caps in `server/utils/providerQuota.ts` are the only guard on the budget.

## 10. Verification Before Recommending

Before proposing or implementing a change that is irreversible, environment-dependent, or changes a failure mode, **verify the actual current state rather than assuming it**. Confident, plausible-sounding recommendations that turn out to be wrong about the real environment have previously caused real damage on this project (e.g. wrongly recommending Playwright e2e tests hit live endpoints instead of mocks, which broke CI and burned significant time/tokens before being reverted).

This applies in particular to:

- **Irreversible or destructive actions** — deleting a Firestore collection, dropping a document, force-pushing, discarding data. Prefer a reversible intermediate step (leave old data in place unread for a burn-in period, dry-run against an export/emulator, diff before/after) over doing the irreversible thing in the same change that also does the fix.
- **Behavior that changes silent-failure to loud-failure (or vice versa)** — e.g. turning a fallback default into a thrown error. Before flipping this, verify the production data/config that the new code path will run against is actually in the state you're assuming (query the real document, don't infer from the schema).
- **Infrastructure-specific assumptions** — trusted proxy headers, hosting platform behavior (Vercel vs. Netlify vs. Cloudflare Pages), deployed environment variables. Confirm the actual deployed target and its real behavior before writing code that depends on it; don't infer it from what the README says is "supported."
- **Server dependencies that load files at runtime** — Vercel's file tracing copies only what a static `import` or `require` reaches, so a package that loads one of its own files through a dynamic `import(variable)` works in `pnpm dev` and Vitest and then fails in production because the file was never copied (caught in `cv-upload` pre-flight 1.2: `pdfjs-dist` loads its worker that way, and a `NITRO_PRESET=vercel` build shipped `pdf.mjs` without `pdf.worker.mjs`). When adding such a dependency, run `NITRO_PRESET=vercel pnpm build` and check the file is under `.vercel/output/functions/__fallback.func/node_modules/`. If it's missing, import it statically yourself (see `server/utils/cv/extractText.ts`).
- **Local development data** — `pnpm dev` runs against the Firebase emulators under the `demo-amiunderpaid` project (DEV.md, "Local data"), so manual testing, syncs and seeding happen there, not in production. Use `pnpm dev:live` only when the task is about production data, and say so. A script that writes Firestore refuses any target that isn't the intended one: an emulator loader checks for the emulator host and a `demo-` project before its first write (`scripts/emulator-seed.ts`), and a script that's meant to change production has a read-only dry run and an explicit flag for the write (`scripts/purge-adzuna-data.ts --execute`). The emulator doesn't enforce every production limit, so an emulator run doesn't prove a bulk write will work: Firestore refuses a batched write over about 10 MiB ("Transaction too big") however few docs it holds, and the emulator accepts it. Split batches by size as well as by the 500-doc count (`batchDocs` in `scripts/import-esco-skills.ts`; caught in the first `skills-data-import` production run, where 412 docs of about 11 MB in total failed after the emulator import had passed). Measure a batch in JSON bytes but leave a wide margin: Firestore counts a doc bigger than its JSON (8 bytes a number, plus field names and overheads on every small field), so a batch of 8 MB of JSON failed once the docs were full of small fields (`paths-whole-tree-data`, whose route trees broke the US import; the cap is now 4 MB).
- **Spec syncs** — archiving an OpenSpec change rewrites `openspec/specs/`, the source of truth, and a `MODIFIED` requirement replaces the old one wholesale, so a delta that summarised the parts it didn't change deletes them silently. Before committing an archive, diff the synced specs against the PR's target branch (usually `main`) word by word and account for every removed span (AGENTS.md Phase 4 step 3; caught in `paths-unlock`, where the privacy-disclosures sync dropped the US-account rules and the account-deletion field list).
- **Test strategy changes** — this repository's Playwright/e2e suite uses **mocked** endpoints, not live ones. Do not propose or implement a change that points e2e tests at live/production endpoints without explicit, current instruction to do so. The same applies to analytics: CI runs e2e against a production build (`pnpm preview`), where `import.meta.dev` is false and `nuxt-gtag` points at the live GA property, so an e2e test must never grant analytics consent. Answer the cookie banner with **Decline** (it still resolves the banner) and block `google-analytics.com`/`googletagmanager.com` with `page.route()` — see `e2e/affiliate-toast.spec.ts`. The banner slides in 500 ms after the page mounts, so a check for it straight after a navigation can find nothing and the banner then covers the bottom of the screen (caught in `paths-web`, where it blocked the full-screen web's bottom bar): wait for the Decline button before clicking near the bottom. It mounts again on every page load until it's answered, so a test that reloads meets it again, and a click can be lost to it: the press lands on a button, the banner slides in, and the release lands on the banner, so the button is focused but never clicked (caught in `fix/e2e-flakes`, a take-home Save after a reload). Signed-in tests skip it altogether: `signInTo` (`e2e/support/consumerCv.ts`) sets `analytics_consent=denied` before the first page load, as a returning visitor who declined would have it. Two timing rules keep the suite steady when the machine is loaded (`pnpm test:verify` runs e2e on most cores). On a page that renders only in the browser (`ssr: false`: the account pages, sign-up, login), the first wait after `goto` is an action or `waitFor` (a `fill`, a `click`), which waits up to the test's limit, not an `expect`, which gives up after 5 s (caught in `fix/e2e-firefox-flakes`: the sign-up note check missed on a loaded Firefox run). A test that waits out an app poll more than once (a plan or comparison being written, polled every 2.5 s) calls `test.slow()` with a comment giving its time alone; the 30 s default is too close once parallel runs double it (`paths-compare.spec.ts`, 17 s alone, 27 s with 8 workers).
- **The e2e server writes to production Firestore.** `pnpm test:verify` and CI run e2e against a production build that loads `.env`, production service account included, and `import.meta.dev` is false there. So a check on `import.meta.dev` alone doesn't stop a write: any server write a page triggers during e2e (logging, caches) must also skip under `process.env.E2E === 'true'`, on the server, where no test can get round it (see `server/api/user/track-search.post.ts` and `refreshLiveEntry` in `server/utils/liveSearch.ts`). Caught 31 Dec 2026: after #247 moved local e2e onto the build, 404 test searches reached the live `search_history` in two days and topped the prewarm ranking, and a mocked Reed listing sat in the live jobs cache, served to real visitors.

When a proposal touches any of the above, its `tasks.md` MUST include an explicit verification/pre-flight task (confirm the real state) before the risky task, not just the risky task itself.

## 11. TypeScript Strictness & Build Integrity

- **No `any` Types:** Avoid using `any` type casting or implicit `any` variables whenever possible. Explicitly define interfaces or use generic types (e.g. `{ title: string }[]` or `Record<string, unknown>`). Write array types as `T[]`, not `Array<T>`: ESLint's `@typescript-eslint/array-type` rule rejects the generic form.
- **Strict Null Checks:** Always handle potential `null` or `undefined` values. Use non-null assertions (`!`) only when you are absolutely certain the value exists, otherwise use optional chaining (`?.`) or fallback values (`||`).
- **No Typecheck Errors:** All TypeScript errors MUST be resolved before a PR can be merged. The build pipeline (`pnpm nuxi typecheck`) must exit with 0 errors (ignoring internal framework warnings like `vue-router/volar`).
- **Zero Broken Builds:** You must run `nuxi typecheck` to verify that there are no regressions or type-related compilation breaks after making significant refactors.
