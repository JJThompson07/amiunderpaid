## ADDED Requirements

### Requirement: AI usage recording for Base-depth CV scoring reads

`scoreReadWithAi` (`server/utils/cv/scoreReadWithAi.ts`) SHALL invoke Anthropic exclusively through `callTrackedAi` (`server/utils/aiUsage.ts`) with `toolId: 'cv_score'`, `depth: 'base'`, `creditsCharged: 0`, and `country` passed from `scoreProfile` (`server/utils/cv/scoreVersion.ts`), recording token usage, USD cost, duration, and outcome (`'worked'`, `'failed'`, or `'timed_out'`). Unchanged-hash cache hits in `scoreProfile` (`previous.hash === hash`) that skip `scoreReadWithAi` MUST NOT record an AI usage entry.

#### Scenario: Scoring read records free AI usage and skipped unchanged-hash reads do not

- **WHEN** `scoreProfile` invokes `scoreReadWithAi` for a US consumer
- **THEN** `callTrackedAi` records `'cv_score'` at `depth: 'base'`, `country: 'usa'`, `creditsCharged: 0`, and the Anthropic token usage and cost
- **AND WHEN** `scoreProfile` reuses `previous.read` because `previous.hash === hash`
- **THEN** no AI call is made and no usage record is written
