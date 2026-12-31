<!-- cspell:ignore tickbox -->

## MODIFIED Requirements

### Requirement: Depth choice, one-time free first read enforcement and concurrent-read lock

After saving a CV on `/account/cv` (or when viewing a saved CV on `/account/cvs`), a verified consumer SHALL be able to choose one of three AI depths (`base` → `claude-sonnet-5-5`, `deeper` → `claude-opus-5-5`, `deepest` → `claude-fable-5-2`) in `CvReadPanel.vue` (or skip with `"Not now"` on `/account/cv` post-save). User-facing depth labels and descriptions MUST come from shared i18n keys (`account.depths.*` in `en-GB` and `en-US`).

- **Free first read:** While both `consumer_accounts/{uid}.freeCvReadUsedAt` and the email's `consumer_email_claims` record say the free read is unused, the read is free at any depth: `CvReadPanel.vue` shows no credit prices, buttons read `"Read my CV"`, and `POST /api/account/cv/read` executes `claimFreeCvReadAndSaveResult` without spending credits.
- **Paid reads (after the free first read):** Every subsequent CV AI read — both a never-read CV and reading an already-read CV again — costs credits by depth from the server-side settings doc (`getToolCreditCost('cv_reread', depth)`, defaulting to `1 / 2 / 3` for `base / deeper / deepest`), shown via live `toolCosts` in `CvReadPanel.vue`. `CvReadPanel.vue` shows each depth's credit price, displays `"You have {balance} credits"` beside `"Read with AI · {cost} credits"` (one press spends), allows selecting an unaffordable depth to view its price while disabling the submit button with `"You need {cost} credits, you have {balance}."` and a `"Top up"` link carrying `returnTo` to `/account/credits` (returning back to the CV after checkout with `"100 credits added. You can read your CV now."`). `POST /api/account/cv/read` resolves `cost` once before checking the balance, calling Anthropic, and passing that same `cost` into the saving transaction, refusing short balances with HTTP `402` (`reason: 'insufficient-credits'`) without saving or charging.
- **Default AI depth:** When `profile.defaultAiDepth` is `null`, no depth is pre-selected; when set, that depth is pre-selected with a `"Your default"` tag. Whenever the chosen depth differs from `defaultAiDepth`, `"Make this my default"` tickbox appears above the submit button; ticking it persists `defaultAiDepth` when the read succeeds.
- **Concurrent-read lock:** Concurrent submissions for the same user MUST remain guarded by the Upstash Redis lock (`SET cv-read-lock:<uid> <token> NX EX 120`, falling back to per-instance memory only when Redis is not configured or unavailable) released in `finally` across both success and failure paths, refusing an overlapping request with HTTP `409` (`reason: 'read-in-progress'`) so two simultaneous reads can never spend the same credits or run Anthropic twice.

#### Scenario: Free first read succeeds at any chosen depth

- **WHEN** a verified consumer whose email has not used its free CV read chooses `base`, `deeper`, or `deepest` and submits `{ cvId, depth }` for one of their saved CVs
- **THEN** `CvReadPanel.vue` shows no credit prices, `POST /api/account/cv/read` acquires the per-user lock, calls Anthropic, atomically records `freeCvReadUsedAt`, `freeCvReadDepth`, `consumer_email_claims.freeCvReadUsed`, and `{ data, depth, readAt }` on `saved_cvs/{cvId}` without deducting credits, releases the lock, and returns HTTP `200` with `{ cvId, cv, depth, readAt }`

#### Scenario: User skips the optional AI read after saving

- **WHEN** a user saves a CV on `/account/cv` and clicks `"Not now"` on the AI read panel
- **THEN** no AI read request is sent, `freeCvReadUsedAt` remains `null`, and the saved CV shows `"Not read"` on `/account/cvs`

#### Scenario: A read after the free one is a paid read, refused without calling the AI when credits are short

- **WHEN** a consumer whose `freeCvReadUsedAt` is non-null (or whose email used the free read on a deleted account) views `CvReadPanel.vue` or calls `POST /api/account/cv/read` with insufficient credits
- **THEN** the read is treated as a paid read (using the live `cv_reread` prices by depth — never `"coming soon"` or `free-read-already-used`), `POST /api/account/cv/read` responds with HTTP `402` (`reason: 'insufficient-credits'`) when credits are short without calling Anthropic, and when credits are sufficient it charges the depth cost on AI success

#### Scenario: Paid CV read succeeds on an already-read CV and spends free credits first

- **WHEN** a verified consumer with `freeCvReadUsedAt` set and `12` credits (`10` welcome + `2` bought) reads an already-read CV again at `deeper` (`2` credits)
- **THEN** `POST /api/account/cv/read` calls Anthropic, atomically writes the `'spend'` ledger entry (`-2`, `toolId: 'cv_reread'`, `depth: 'deeper'`, `targetId`, `targetName`, free-first allocation), updates `creditsBalance` to `10` and `saved_cvs/{cvId}.read`, and returns the updated read and balance

#### Scenario: Insufficient credits disables read button and Top up returns to the CV after checkout

- **WHEN** a verified consumer with `1` credit selects `deepest` (`3` credits) on a paid CV read
- **THEN** `CvReadPanel.vue` displays `"You need 3 credits, you have 1."`, disables the submit button, and provides `"Top up"` linking to `/account/credits?returnTo=/account/cvs?cv={id}#buy`, which returns to `/account/cvs?cv={id}&depth=deepest&toppedUp=100` after checkout showing `"100 credits added. You can read your CV now."` with `deepest` still picked, and then removes `toppedUp` and `depth` from the address so a refresh doesn't show the banner again

#### Scenario: Default depth pre-selects choice and Make this my default updates it on read

- **WHEN** a consumer with `defaultAiDepth: null` selects `deeper`, ticks `"Make this my default"`, and completes a CV read
- **THEN** `defaultAiDepth` is persisted as `'deeper'`, subsequent `CvReadPanel.vue` panels pre-select `deeper` with `"Your default"`, and `"Make this my default"` is hidden until they select a different depth

#### Scenario: Concurrent duplicate read is refused without calling Anthropic

- **WHEN** a second `POST /api/account/cv/read` request for the same `uid` arrives while `cv-read-lock:<uid>` is held
- **THEN** the server responds with HTTP `409` (`reason: 'read-in-progress'`) without calling Anthropic, altering `freeCvReadUsedAt`, or spending credits, and the first request releases the lock when it finishes or fails

## ADDED Requirements

### Requirement: AI usage recording for CV reads

`readCvWithAi` SHALL call Anthropic exclusively through `callTrackedAi` (`server/utils/aiUsage.ts`) with `toolId: 'cv_reread'`, `depth`, and `country`, recording token usage, computed USD cost, duration, outcome (`'worked'`, `'failed'`, or `'timed_out'`), and `creditsCharged` (`0` for the free first read or any failed/timed-out read, else the charged credit cost).

#### Scenario: Free, paid, and failed CV reads record usage accurately

- **WHEN** `POST /api/account/cv/read` runs a free read, a paid read, or a read that fails after Anthropic returns `usage`
- **THEN** `ai_usage_records` and `ai_usage_summaries` record `'cv_reread'` at that `depth` and `country` with `creditsCharged: 0` (free/failed) or the charged cost (paid) and never block or fail the response if the write fails
