<!-- cspell:ignore dived diveable unbuilt unscored amiunderpaid scannable cutoff Nonstreaming -->

# Design: Define Your Path — AI Path Dive ("How do I get here?", Phase 6d-3)

## 1. Pre-Flight: Background Job Execution on Vercel (`CODE_STANDARDS.md` §10)

### Current Verified State (31 Dec 2026)

- `@vercel/functions` is **not** in `package.json`.
- Inspecting `node_modules/nitropack/dist/presets/vercel/runtime/vercel.mjs`: Nitro wraps `toNodeListener(nitroApp.h3App)` in a standard `(req, res) => handler(req, res)` listener and does **not** wire Vercel's `waitUntil` onto `event.waitUntil`. As noted in `server/utils/aiUsage.ts`, promises left running after a response finishes can be frozen immediately when the serverless invocation returns.
- `vercel.json` currently declares `crons` only (no function `maxDuration` overrides).

### Pre-Flight Verification Plan (Task 1 — Must Run Before Building on `waitUntil`)

1. Install `@vercel/functions` (or verify in an isolated preview test branch) and check `NITRO_PRESET=vercel pnpm build` traces `@vercel/functions` cleanly under `.vercel/output/functions/__fallback.func/node_modules/`.
2. Test `import { waitUntil } from '@vercel/functions'` inside a Nitro API handler on a **Vercel preview deployment**:
   - Have the handler return HTTP `202` immediately while `waitUntil(...)` waits `15 s` and writes a completion marker to Firestore (e.g. a dev/test probe doc or log), and abort/close the client connection immediately upon receiving `202`.
   - Confirm from Vercel function logs and the Firestore doc that `waitUntil` finishes after client disconnect and inspect the configured `maxDuration` (`300 s`).
3. **Record the measured result in this section** before implementing Task 3+.

### Pre-Flight Result (31 Dec 2026): `waitUntil` works, no fallback needed

- `@vercel/functions` `^4.0.10`. Its `waitUntil` doesn't depend on Nitro: it reads the request context Vercel's Node runtime sets on `globalThis[Symbol.for('@vercel/request-context')]`, so it works although Nitro never wires `event.waitUntil`. Outside Vercel (dev, e2e, Vitest) the context is missing and `waitUntil` does nothing, so the promise just runs on in the long-lived Node process.
- `NITRO_PRESET=vercel pnpm build` traced it to `.vercel/output/functions/__fallback.func/node_modules/@vercel/functions/` (`nodejs22.x`, no per-function `maxDuration`). The project runs Fluid Compute with `functionDefaultTimeout: 300` (read from the Vercel project settings), so `PATH_DIVE_TIMEOUT_MS = 300_000` matches the real limit.
- Probe on a preview (`preflight/wait-until`, deployment `dpl_8JyNyRPzoppF44dt5wxR69BVS54V`, `iad1`): a route that answered `202` straight away and logged from inside `waitUntil` every 30 s, called with `curl`, which closed each connection on the `202` (answered in 0.26–0.36 s, `hasContext: true` every time). In the Vercel runtime logs, the 15 s, 120 s and 280 s runs each logged every step and `done` at 15 s, 120 s and 280 s, long after their requests had closed. The probe touched no Firestore and no secrets. Its branch was deleted after the test.
- So `POST /api/account/paths/dive` returns `202` and runs `runPathDiveJob` under `waitUntil`. The fallback below stays documented but isn't built.

### Fallback Architecture if `waitUntil` Fails or Has Insufficient Duration

- If `waitUntil` does not keep the Nitro Vercel function alive after HTTP `202` returns, `POST /api/account/paths/dive` **keeps the HTTP request open** (`await runPathDiveJob(...)` before returning HTTP `200`), while **still writing every real stage** (`reading_cv` → `checking_skills` → `writing_actions` → `checking_over` → `ready`/`failed`) to `consumer_accounts/{uid}/path_dive_jobs/current` in Firestore.
- `usePathDive()` fires the `fetch` from root-layout composable state (`useState`), so client-side Nuxt navigation across pages keeps the request open, and reloads/other tabs/devices still follow the Firestore status doc via `GET /api/account/paths/dive/status`.
- Both modes share the exact same Firestore status doc, stage updates, timeout detection, and toast polling; only whether `POST /api/account/paths/dive` wraps `runPathDiveJob` in `waitUntil` (returning `202`) vs `await` (returning `200`) differs.

## 2. Pricing, Concurrency, Status Doc & Timeout Recovery

### Single Tool Entry (`shared/utils/credits.ts`)

- Flip `define_your_path_dive` in `TOOL_CREDIT_COSTS` from `comingSoon: true` to `comingSoon: false`:
  ```ts
  {
    id: 'define_your_path_dive',
    usesAi: true,
    label: 'Define Your Path: path plan',
    costs: 1,
    comingSoon: false
  }
  ```
- Flat-priced (`costs: 1`, editable via `/admin/ai-requests` -> `consumer_tool_settings/credit_prices`, starting at next UK midnight).
- Reuses `summaryDocId('define_your_path_dive', 'deeper', period)` in `shared/utils/aiUsage.ts`, which automatically files flat-priced tools under `define_your_path_dive__flat__<period>` while keeping `depth: 'deeper'` and `model: 'claude-opus-5-5'` on `ai_usage_records`.

### Firestore Collections (Server-Only in `firestore.rules`)

All new docs sit under `consumer_accounts/{uid}`, inheriting `allow read, write: if false;` from `match /consumer_accounts/{uid} { match /{document=**} { allow read, write: if false; } }`, and are deleted automatically by `deleteConsumerAccount`'s `db.recursiveDelete(ref)`. Explicitly tested in `tests/firestore.spec.ts`.

1. **Job status doc:** `consumer_accounts/{uid}/path_dive_jobs/current`
   ```ts
   export type PathDiveStage =
     'reading_cv' | 'checking_skills' | 'writing_actions' | 'checking_over';

   export type PathDiveJobStatus = 'writing' | 'ready' | 'failed';

   export type PathDiveJobDoc = {
     jobId: string;
     socCode: string;
     socs: string[];
     routeKey: string;
     diveId: string;
     endJobTitle: string;
     isRewrite: boolean;
     /** Moves per segment: the tree route, then each Keep going hop. */
     segmentLengths: number[];
     /** Whether a confirmed CV profile was found, written with the `reading_cv` stage. */
     usesCvProfile: boolean | null;
     status: PathDiveJobStatus;
     stage: PathDiveStage | null;
     /** Price resolved at start (`0` for rewrites), charged ONLY when status turns `'ready'`. */
     lockedPrice: number;
     errorReason: string | null;
     startedAt: string;
     updatedAt: string;
     /** Set when opened or closed so the toast does not reappear on reload. */
     dismissedAt: string | null;
   };
   ```
2. **Dive & versions:**
   - Deterministic ID: `diveId = ${socCode}__${sha256(routeKey(socs)).slice(0, 16)}` (URL-safe, O(1) lookup).
   - `consumer_accounts/{uid}/path_unlocks/{socCode}/dives/{diveId}`:
     ```ts
     export type StoredPathDiveDoc = {
       id: string;
       socCode: string;
       country: ConsumerCountry;
       socs: string[];
       segmentLengths: number[];
       steps: StoredCareerPathStep[];
       startTitle: string;
       isPaid: true;
       paidCredits: number;
       maxRegenerations: typeof PAID_REPORT_MAX_REGENERATIONS; // 2
       versionCount: number; // 1..3
       favouriteVersion: number; // 1..3
       createdAt: string;
       updatedAt: string;
     };
     ```
   - `consumer_accounts/{uid}/path_unlocks/{socCode}/dives/{diveId}/versions/{1|2|3}`:
     ```ts
     export type StoredPathDiveVersion = {
       version: number;
       model: string;
       creditsSpent: number;
       /** Whether the AI read confirmed CV profile skills or jobs' own skills. */
       usedCvProfile: boolean;
       plan: PathDivePlan;
       createdAt: string;
     };
     ```
3. **Extended `StoredKeptPath` on `path_unlocks/{socCode}.keptPaths` (`server/utils/consumer/paths.ts`):**
   - Add `dived?: boolean` and `diveId?: string | null` to `StoredKeptPath` (no second list).
   - Free-kept count = `keptPaths.filter((p) => !p.dived).length`.
   - `MAX_KEPT_PATHS = 5` applies **only** to free-kept paths:
     - `updateConsumerKeptPaths` checks `freeKeptCount >= MAX_KEPT_PATHS` (`409` `'kept-paths-limit'`) and refuses removing a `dived: true` entry via the free-kept `"Remove"` action (`409` `'cannot-remove-dived-path'`).
     - Completing a paid dive upgrades an existing free-kept entry with the same `routeKey` in place (`dived: true`, `diveId`, freeing its slot in the 5-cap!) or appends `{ ...pathFields, keptAt: at, dived: true, diveId }` regardless of how many free-kept paths exist.
4. **Keep going routes as kept paths (verified 31 Dec 2026):**
   - Today every kept path is one of the unlocked tree's own routes: `updateConsumerKeptPaths` (`server/utils/consumer/paths.ts:716-724`) finds `socs` in `tree.r` and stores `{ ...treeRoutePath(route, tree.j), score: route.sc }`. A dived Keep going route (the tree route plus one or more hops) is not in `tree.r`, so that code can't build its entry.
   - A dived route's entry is built on the server from the validated segments (never from the request body's titles or scores) by a new pure helper `joinedRoutePath(segments)` in `shared/utils/pathDive.ts`: segment 0's `treeRoutePath(route, tree.j)` steps, then each hop's stored `StoredCareerPath.steps` from `getSocSkills(hopStart).paths.free` (`soc`, `title`, `groupTitle`, `overlap`, as stored). `score` is the lowest segment score (`route.sc` and each hop's `score`), `label = pathLabelOf(score)` (`shared/utils/skills.ts`), and `weakestOverlap` the lowest `overlap` of all steps. A tree route (one segment) keeps the existing `treeRoutePath` build exactly.
   - `StoredKeptPath` also gains `segmentLengths?: number[]` (only on joined routes) and `requirements?: Record<string, TreeRequirementReason[]>`, a snapshot of each hop job's hard requirements from its hop's tree (`getSocSkills(hopStart).paths.tree.j[soc].q`), because `requirementsIn(tree)` in `paths.ts` only knows the own tree's jobs. `getConsumerPathsReport`'s `view` and the PDF layout read `path.requirements?.[soc]` before `requirementsIn(tree)(soc)`. Pay needs no change: `paysFor` already takes any SOC, and the report already collects every kept step's SOC.
   - Joined routes are only ever kept by a dive. `POST /api/account/paths/kept` still accepts tree routes only: "Keep it" is offered only on `ChosenPathPanel.vue` (the previous chosen path, always a tree route), never on Keep going rows, and a `dived: true` entry can't be removed, so the kept endpoint never meets a joined route.
   - `keptPathKeys` and `dives` are keyed by `routeKey(socs)` of the whole route, so a Keep going row in `PathList.vue` finds its own state with `routeKey([...prefixSocs, ...socs])`.

### Start, Price Lock, Charge-on-Ready, Timeout & E2E Skip

- **Timeout constant:** `PATH_DIVE_TIMEOUT_MS = 300_000` (`300 s`, matching Vercel's default function max duration): the stuck-doc cutoff.
- **The dive's own AI timeout and token cap (verified 31 Dec 2026):** the CV reads' client uses `AI_TIMEOUT_MS = 50_000` with `AI_MAX_RETRIES = 1` (`server/utils/cv/readWithAi.ts:39-40`) and `AI_MAX_TOKENS = 16_000` (`server/utils/cv/prompt.ts:17`). That is too short for a dive: the longest route is `PATH_DIVE_MAX_STEPS = 15` moves at 3–5 actions each (roughly 10–13k output tokens before thinking), which takes well over 50 s on Opus. So the dive makes its own client, passed to `callTrackedAi` as `client` (`TrackedAiCall` already takes one): `new Anthropic({ apiKey, timeout: PATH_DIVE_AI_TIMEOUT_MS, maxRetries: 0 })`, with `PATH_DIVE_AI_TIMEOUT_MS = 240_000` and `max_tokens: PATH_DIVE_MAX_TOKENS` (proposed `32_000`, checked against Opus 5.5's output limit in the Claude API docs before use).
  - **No retry:** one `240 s` attempt plus a retry would run past `300 s`. A timeout fails the job with zero charge and the toast's `"Try again"`. The `60 s` left covers the stages before the call and the commit after it.
  - **The timeout must be set explicitly:** the SDK refuses a non-streaming request whose `max_tokens` implies more than 10 minutes (`60 min × max_tokens / 128_000`, `calculateNonstreamingTimeout` in `node_modules/@anthropic-ai/sdk/client.js`) unless the client or the request sets a timeout. At `32_000` tokens that works out to 15 minutes, so leaving the timeout unset would make every dive throw.
  - **Sized from the live run:** task 3.8's live run includes a longest-path dive (`15` moves) and records its output tokens and duration here. If it takes more than `200 s` or uses more than `75%` of `PATH_DIVE_MAX_TOKENS`, stop and bring it to Josh before building on it (options: shorter `detail` on later moves, or streaming). The same run sets `PATH_DIVE_STAGE_ETA_SECONDS`.
- **Stuck-doc detection (`expireStaleDiveJob`):** Called on `GET /api/account/paths/dive/status`, `GET /api/account/paths`, and inside `startPathDiveJob`'s Firestore transaction. If `job.status === 'writing'` and `now - Date.parse(job.startedAt) >= PATH_DIVE_TIMEOUT_MS`, atomically transitions `path_dive_jobs/current` to `{ status: 'failed', errorReason: 'timed-out', updatedAt: at }` with **zero** credit charge.
- **Start (`POST /api/account/paths/dive`):**
  1. `requireConsumerAccountsEnabled()`, `limitConsumerByIp(event, 'pathsDive')`, `requireConsumer(event)`, `emailVerified === true` (`403` `'email-verification-required'`), `limitConsumerByUser(event, uid, 'pathsDive')`.
  2. Validate `{ socCode?, socs, expectedCost, rewrite? }`:
     - The body carries `socs` (the whole route, flat) and `segmentLengths` (how many moves each segment has: segment 0 is the tree route, each later one a Keep going hop). A flat list alone can't be split safely, because a shorter tree route can be a prefix of a longer one. Firestore can't store nested arrays, so lengths rather than `string[][]`, and the job and dive docs store `segmentLengths` too (the toast's `"Try again"` resends them).
     - Validate: every SOC valid for `account.country`; `1 <= segmentLengths.length <= 1 + KEEP_GOING_MAX_DEPTH`; each length `1..PATH_MAX_MOVES`; the lengths sum to `socs.length` (so `socs.length <= PATH_DIVE_MAX_STEPS = PATH_MAX_MOVES * (1 + KEEP_GOING_MAX_DEPTH) = 15`). Segment 0 must be a route in `own.paths.tree.r`; each later segment must be one of `getSocSkills(previousSegmentEnd).paths.free` (one cached doc read per hop, at most 4). Reject invalid routes (`400`) or locked trees (`403` `'paths-locked'`).
     - `KEEP_GOING_MAX_DEPTH` today is a constant local to `app/components/Account/Paths/KeepGoing.vue:77` (`4`). It moves to `shared/utils/skills.ts` beside `PATH_MAX_MOVES` (exported, same value) and `KeepGoing.vue` imports it, so the page and the server check use one number.
     - If `!rewrite`: resolve `cost = await getToolCreditCost('define_your_path_dive')` once; check `isPriceAboveExpected(cost, expectedCost)` -> `409` `'price-changed'` (`{ cost }`); check `getCurrentCreditsBalance(uid, ...) >= cost` -> `402` `'insufficient-credits'`; check dive doesn't already exist (`409` `'dive-already-exists'`).
     - If `rewrite`: verify dive exists and `versionCount < 1 + PAID_REPORT_MAX_REGENERATIONS` (`409` `'no-regenerations-left'`); set `cost = 0` (`expectedCost` check skipped or `0`).
  3. Transaction on `path_dive_jobs/current` (+ `path_unlocks/{socCode}` for `free_from_tree` materialisation if needed):
     - Expire stale `'writing'` doc if past `PATH_DIVE_TIMEOUT_MS`.
     - If still `'writing'`, throw `409` `'dive-in-progress'`.
     - Write `path_dive_jobs/current` with `status: 'writing'`, `stage: 'reading_cv'`, `lockedPrice: cost`, `startedAt: at`, `dismissedAt: null`.
- **Execution (`runPathDiveJob`):**
  1. `reading_cv`: Read the latest confirmed career profile with a new read-only `readLatestConfirmedProfile(uid)` in `server/utils/cv/versions.ts`. No such reader exists today (verified 31 Dec 2026: `listCvVersions` lists versions and may recount scores, which writes, and `readLatestCvMatchedSkills` returns only matched skills). The new reader sits beside `readLatestCvMatchedSkills` and reuses its `latestOf(entriesOf(...))` read and the file's private `profileOrNull` check, returning `ConfirmedCvProfile | null` with no write and no AI call. The profile is read and sent **only when the account's `aiProfileConsentAt` is set**: that is the user's agreement to "an AI reading my career profile, without my name or employers" (openspec cv-confirm-form), the same gate the CV score's read obeys. Without it the dive plans from the jobs' own skills (found while implementing; not in the first draft). Strip personal details (`anonymiseScoringText` + `stripContactDetails`). Write `usesCvProfile: profile !== null` on the job doc with the stage, so the toast words this stage for a user with no confirmed CV too (§4). Update `stage: 'checking_skills'`.
  2. `checking_skills`: Load `getSocSkills` for start + step SOCs, `getCountryEssentialSkills(country)`, `typicalPaysFor` for work area, compute `stepSkillGaps` and `hardRequirements` per move. Update `stage: 'writing_actions'`.
  3. `writing_actions`: Call `callTrackedAi` (`toolId: 'define_your_path_dive'`, `model: AI_DEPTH_MODELS.deeper`, `depth: 'deeper'`, `country: account.country`, `max_tokens: PATH_DIVE_MAX_TOKENS`, the dive's own client (`PATH_DIVE_AI_TIMEOUT_MS`, `maxRetries: 0`), `output_config: { effort: AI_EFFORT, format: { type: 'json_schema', schema: PATH_DIVE_SCHEMA } }`).
  4. Inside `callTrackedAi`'s `finish(message)`:
     - Update `stage: 'checking_over'`.
     - Validate `stop_reason === 'end_turn'`, JSON parse, and `parsePathDivePlan(parsed, socs)` (exact move count & `soc` order, `3..5` actions per move, valid enum types/efforts, non-empty fields). Invalid -> throw `ai-output-invalid` (`callTrackedAi` records `'failed'` with `usage` tokens & `creditsCharged: 0`).
     - Run final Firestore transaction (`all reads before writes`):
       - Re-read `path_dive_jobs/current`: verify `job.jobId === thisJobId && job.status === 'writing'` (abort without charge if timed out or superseded).
       - If `!isRewrite` (`lockedPrice > 0`): read `account` + `credit_ledger`, call `writeCreditSpend(..., { toolId: 'define_your_path_dive', depth: null, cost: lockedPrice, targetId: routeKey(socs), targetName: endJobTitle, at })`. If `null` (balance dropped during AI run), throw `insufficient-credits` (so `callTrackedAi` records `'failed'`, `creditsCharged: 0`, and job becomes `'failed'`).
       - Write `dives/{diveId}` (or increment `versionCount`), `versions/{v}`, upgrade/append `keptPaths` (`dived: true`, `diveId`), touch `reports/path_{socCode}.updatedAt` if present (or make the report when this dive makes the tree's unlock, as every unlock does), and set `path_dive_jobs/current` to `{ status: 'ready', stage: null, updatedAt: at }`.
       - Return `{ value: plan, charge }`.
  5. On any error caught outside `callTrackedAi`: mark `path_dive_jobs/current` as `{ status: 'failed', stage: null, errorReason: reason, updatedAt: now }` (only if `job.jobId === thisJobId`) with **zero** credit charge.
- **E2E skip (`CODE_STANDARDS.md` §10):** Every Firestore write helper in `server/utils/consumer/pathDive.ts` checks `if (process.env.E2E === 'true')` and skips writing to Firestore (and `callTrackedAi` already skips `ai_usage_records` / `ai_usage_summaries` under `E2E === 'true'`).

### Live Run (tasks.md 3.8, 31 Dec 2026)

Three live calls to `claude-opus-5-5` with the job's own settings (`max_tokens` 32,000, cached system prompt, `json_schema` output, `effort: medium`, 240 s timeout, no retries), approved by Josh. Every plan ended `end_turn` and passed `parsePathDivePlan`:

| Route                   | Moves | Time | Output tokens (of 32,000) | Cost   |
| ----------------------- | ----- | ---- | ------------------------- | ------ |
| UK, with career profile | 3     | 29 s | 2,665 (8%)                | $0.064 |
| US, no profile          | 3     | 31 s | 3,104 (10%)               | $0.072 |
| UK, longest route       | 15    | 78 s | 8,457 (26%)               | $0.183 |

Both stop rules hold with room to spare (under 200 s, under 75% of `PATH_DIVE_MAX_TOKENS`). Writing grows with the route, so the toast's time left is `pathDiveSecondsLeft(stage, moves)` (about 20 s plus 4 s a move) rather than one fixed table. The system prompt (1,589 tokens) was written to the cache on each call; a second dive within five minutes reads it instead.

## 3. AI Prompt & Fixed Output Schema

### Personal Details Stripping

Before building the user message for Anthropic:

- Employer names are replaced with `Employer 1`, `Employer 2`, ... via `anonymiseScoringText(profile, displayName)` (`server/utils/cv/scoreReadWithAi.ts`), and `employer` fields are omitted.
- Candidate name (`displayName` and its parts) is replaced with `[Candidate]` via `replaceCandidateName` (`server/utils/cv/stripPersonalDetails.ts`).
- Every text field (`summary`, role `title`, `responsibilities`, `achievements`, project `title`, `description`, `education`, `certifications`) passes through `stripContactDetails` (`server/utils/cv/stripPersonalDetails.ts`) so emails, phones, postcodes, street addresses, and URLs (`[Link]`) never leave our server.
- Personal salary (`account.salary`), work area name/location, `displayName`, `pdfName`, `email`, and `uid` are **never** sent to Anthropic. Only `country` (`'uk' | 'usa'`), official job-group titles, official pay-change percentages (`payChangePct` from tree/typical pay), 6d-2b skill gaps, hard-requirement metadata, and anonymised profile sections are sent.

### System Prompt (`buildPathDivePrompt` in `server/utils/cv/prompt.ts`)

```ts
export const buildPathDivePrompt = (
  today: string = formatPromptToday()
): string => `You write practical, honest career transition plans for a careers site. Return only valid JSON matching the given schema.

General
- Write in plain, direct English matching the user's country ("uk" uses British English such as "practise" and "licence"; "usa" uses US English such as "practice" and "license").
- Never address the user by name or invent personal details. "[Candidate]" and "Employer 1", "Employer 2" stand for anonymised names if referenced; refer to them as "you" / "your".
- Today is ${today}.
- Cover every single move in "moves" in the exact order and SOC codes given. Never merge moves or stop after three moves.

Per-move actions (3 to 5 per move)
- Each move must have between 3 and 5 concrete, realistic actions using the four types:
  - "learn": courses, qualifications, certifications, or structured study.
  - "practise": hands-on projects, stretch tasks at work, or building experience.
  - "lead": owning work, mentoring, managing people, or leading initiatives.
  - "get_seen": updating CV/portfolio, networking, internal visibility, or demonstrating outcomes.
- summary: one crisp, scannable headline (under 90 characters).
- detail: two or three clear sentences explaining exactly what to do and why it helps for this move. Ground it in their confirmed profile skills/experience when provided, otherwise in the jobs' skills.
- time: a realistic rough duration for this action (e.g. "4 to 8 weeks", "3 to 6 months").
- effort: "low", "medium", or "high".
- skillGapsClosed: exact skill labels from the move's "skillGaps" (or job skills) that this action closes, or [] if the action is purely visibility/networking.

Timing & Watch-outs
- totalTime: a rough overall range for the whole path (e.g. "2 to 4 years").
- totalTimeNote: one honest sentence noting that times vary with starting experience, hours available, and local openings.
- roughTime (per move): a rough duration range for that move alone.
- watchOuts (per move): honest, specific watch-outs for that move — e.g. a pay dip along the way (from payChangePct), a required licence or regulated qualification (from hardRequirements), a bigger skill jump (low overlap), or competition/experience hurdles. Include at least one honest watch-out on the path. Do not invent salary figures.`;
```

### Fixed Output Schema (`PATH_DIVE_SCHEMA` in `shared/utils/pathDive.ts`)

```ts
export const PATH_ACTION_TYPES = ['learn', 'practise', 'lead', 'get_seen'] as const;
export type PathActionType = (typeof PATH_ACTION_TYPES)[number];

export const PATH_ACTION_EFFORTS = ['low', 'medium', 'high'] as const;
export type PathActionEffort = (typeof PATH_ACTION_EFFORTS)[number];

export type PathDiveAction = {
  type: PathActionType;
  summary: string;
  detail: string;
  time: string;
  effort: PathActionEffort;
  skillGapsClosed: string[];
};

export type PathDiveWatchOut = {
  title: string;
  detail: string;
};

export type PathDiveMove = {
  soc: string;
  title: string;
  roughTime: string;
  actions: PathDiveAction[]; // 3..5 items
  watchOuts: PathDiveWatchOut[];
};

export type PathDivePlan = {
  totalTime: string;
  totalTimeNote: string;
  moves: PathDiveMove[]; // length === expectedSocs.length, matching order
};
```

JSON Schema passed to `output_config.format.schema`: strict `type: 'object'` with `additionalProperties: false` on every object, `required` covering every key, `type` enum `['learn', 'practise', 'lead', 'get_seen']`, `effort` enum `['low', 'medium', 'high']`, and `parsePathDivePlan(raw, expectedSocs)` verifying:

- `totalTime` and `totalTimeNote` are non-empty trimmed strings;
- `moves.length === expectedSocs.length` and `moves[i].soc === expectedSocs[i]` for every `i`;
- each move has non-empty `title`, `roughTime`, `3 <= actions.length <= 5`, valid enums, non-empty `summary`/`detail`/`time`, `skillGapsClosed: string[]`, and `watchOuts` array of non-empty `{ title, detail }` with at least 1 watch-out across the plan.

## 4. Toast, Theme Scales, Plan Page (Version C) & Report/PDF

### Real-Stage Progress Toast (`app/components/Toast/PathDive.vue`, `app/composables/usePathDive.ts`, `app/layouts/default.vue`)

- Mounted inside `<ClientOnly>` in `app/layouts/default.vue` when `consumerAccountsEnabled === true` and `user` is a signed-in non-admin user (`!isAdmin`).
- Reads `GET /api/account/paths/dive/status` on mount (1 read; polls every `2500 ms` only while `status === 'writing'`).
- **Four real stages** (mapped directly from `job.stage` written by the server, never fake timers):
  1. `reading_cv` (`25%`): worded `"Reading your career profile"` when `usesCvProfile` is `true`, and `"Reading the jobs on your path"` when it's `false` or not yet known, so a user with no confirmed CV is never told their CV is being read
  2. `checking_skills` (`50%`)
  3. `writing_actions` (`75%`)
  4. `checking_over` (`90%`)
  - Rough time left comes from `PATH_DIVE_STAGE_ETA_SECONDS`, set from task 3.8's measured times rather than guessed (`writing_actions` is most of the wait, likely minutes on a long path).
- **Responsive positioning:**
  - Desktop (`sm:`): `bottom-6 right-6 max-w-sm`.
  - Phone (`< 640px`): `left-4 right-4` at bottom, `z-[110]` (above `CookieBanner.vue`'s `z-100`), lifting `bottom-28 sm:bottom-6` whenever `useAnalytics().analyticsConsent.value === null` so it never obscures the cookie banner's buttons.
- **States:**
  - `writing`: progress bar + stage label + rough time left + Hide (`×`) button (hides locally in `useState` for this `jobId` without stopping the server job; re-appears automatically when `ready` or `failed`).
  - `ready`: `"Your plan is ready"` + `"See your plan"` (`/account/paths/plan/${job.diveId}`, calling `dismissDiveToast`) + Close (`×`) calling `POST /api/account/paths/dive/dismiss`.
  - `failed`: `"You haven't been charged"` + `"Try again"` (re-submits `POST /api/account/paths/dive` with `{ socCode: job.socCode, socs: job.socs, segmentLengths: job.segmentLengths, expectedCost, rewrite: job.isRewrite }`, checking `useConsumerCredits().costFor('define_your_path_dive')`) + Close (`×`).
- **Dashboard & Paths waiting state:** On `/account` (`NextMove.vue` / banner) and `/account/paths`, if `status === 'ready'` and `!dismissedAt` (or dive exists), `"See your plan"` is visible even if they left the site while it ran and returned later.

### Theme Scales (`app/assets/css/main.css`)

Add full `50–950` `violet` and `plum` scales inside `@theme` (alongside `positive`, `negative`, `warning`, `neutral`):

- `violet` is also a Tailwind v4 default colour, and `main.css` doesn't reset the default palette, so declaring it in `@theme` replaces Tailwind's `violet` values. Nothing in `app/` or `shared/` uses `violet-*` today (checked 31 Dec 2026), so nothing else changes colour. `plum` is new.

- `violet`: `#f7f5fc`, `#eeecf9`, `#dbd5f2`, `#bdb2e6`, `#9680d2`, `#836cc1`, `#6b55a2`, `#564483`, `#493b6d`, `#3e345b`, `#28213c` (contrast: white on `600` = `6.09:1`, `700` on `50` = `7.62:1`).
- `plum`: `#fbf4f8`, `#f7e9f2`, `#ecd1e2`, `#dca9ca`, `#c071a7`, `#ae5c95`, `#91467a`, `#753863`, `#623253`, `#532d47`, `#361c2e` (contrast: white on `600` = `6.25:1`, `700` on `50` = `7.75:1`).
- Action type mapping:
  - `learn` → `violet` (`bg-violet-600` icon tile, `bg-violet-50 text-violet-700` badge/corner tint)
  - `practise` → `secondary` (`bg-secondary-600` icon tile, `bg-secondary-50 text-secondary-700`)
  - `lead` → `plum` (`bg-plum-600` icon tile, `bg-plum-50 text-plum-700`)
  - `get_seen` → `slate` (`bg-slate-600` icon tile, `bg-slate-100 text-slate-700`)

### Plan Page (`/account/paths/plan/[id]`, Version C)

- Move `app/pages/account/paths.vue` → `app/pages/account/paths/index.vue` and add `app/pages/account/paths/plan/[id].vue`.
- `focusIndex`: computed from `profile.socCode` against `dive.steps`: if `profile.socCode === dive.steps[k].soc` (`k < steps.length - 1`), `focusIndex = k + 1` so updating their job to the next step's job automatically promotes the later move into the focus panel! (If `k === steps.length - 1`, shows reached/end state; otherwise `focusIndex = 0`).
- **Focus panel:** `Banner.vue` gradient header (`bg-linear-to-br from-primary-600 via-primary-700 to-secondary-700` + white circle accents), breadcrumb (`You now → Move 1 → …`), focus move title/group/rough time, and whole-path `totalTime` + `totalTimeNote`. White `rounded-3xl shadow-sm` action cards (Version C: small solid/gradient icon tile + faint corner tint, `"Start here"` pill on action `0`, summary line, 2–3 sentence `detail`, time, effort badge, `skillGapsClosed` tags), and warning-styled watch-out cards (`border-warning-200 bg-warning-50 text-warning-900`).
- **Later moves:** separated by a divider inside a `bg-slate-100 rounded-3xl` panel, showing summary lines + type badges with `"Show the full detail"` CSS-grid expanders (`grid-rows-[0fr]` / `grid-rows-[1fr]`).
- **End-job Climb the Ladder card:** static coming-soon link/card for `steps.at(-1).title` (`Coming soon`).
- **Bottom rewrite controls:** `"Write it again"` (`2` free rewrites left -> `0`, triggering `POST /api/account/paths/dive` with `rewrite: true`, disabled while any dive is writing or when `0` remain) + version selector / side-by-side comparison + `"Make favourite"` (`PATCH /api/account/paths/dive/[id]` with `{ favouriteVersion }`, updating the default plan shown on the plan page, report page, and PDF).

### Report, PDF & Share/Public Privacy Boundaries

- `getConsumerPathsReport` attaches `chosenPlan` (favourite version of the chosen path's dive, if any) and `keptPlans` (`Record<routeKey, { diveId, favouriteVersion, versionCount, plan }>`, for other dived kept paths).
- `PathReport.vue`: renders `chosenPlan` inline below the chosen path's skill gaps (and a `"See full plan & rewrites"` link to `/account/paths/plan/${diveId}`), and renders an expandable/readable plan summary + link on other dived kept paths (without a free `"Remove"` button on paid dived paths).
- `pathReportPdfLayout` & `drawPathReportPdf`: renders `detail.chosenPlan` (its favourite version: per-move actions and watch-outs, plus total time) **after** the chosen path's skill gaps on the PDF, overflowing across pages cleanly (`Page {page} of {total}` computed from final page count), and **never** renders `detail.keptPlans` in the PDF. `PdfModal.vue` / `PathPdfPages.vue` renders tabs for all pages (`layout.pages.length`) so preview and downloaded PDF always match.
- `toPublicPathView`, `buildPathShareImageModel`, `ShareModal.vue`, and `app/pages/r/[id].vue` never read or output `chosenPlan`, `keptPlans`, actions, or watch-outs.

## 5. Implementation Notes (31 Dec 2026)

Where the build differs from, or settles, what the sections above say:

- **Dive id:** readable, `pathDiveId(socCode, socs)` = `<socCode>__<soc>_<soc>…`, so it reads back without a lookup (`parsePathDiveId`) and two routes never share one.
- **`keptCount`:** keeps its name and now counts only paths kept for free (the ones `MAX_KEPT_PATHS` caps); there is no separate `freeKeptCount`. `keptPathKeys` still lists every kept path, dived ones included, and `dives` maps each dived route to its plan.
- **Module split:** what `paths.ts` and `pathDive.ts` both need (collection names, doc types, refs, `expireStaleDiveJob`, `readFavouritePlan`) lives in `server/utils/consumer/pathDiveStore.ts`, so neither imports the other.
- **Job runner name:** `runPathDiveJob` (started by `startPathDive`, run with `waitUntil` by `dive.post.ts`).
- **Plan page versions:** "comparing versions" is a version switcher (each version's plan in the same layout, the favourite starred), not a side-by-side view. A rewrite, once written, is shown selected; the favourite changes only on "Make this your favourite".
- **Report:** the chosen path's plan and each dived kept path's plan show as a summary (each move's rough time and action lines) linked to the plan page; a dived path has no Remove. The PDF draws only the chosen path's plan.
- **e2e:** the dive server mock is its own file, `e2e/support/pathDiveMock.ts`, wired into `mockAll` beside the reports mock.
