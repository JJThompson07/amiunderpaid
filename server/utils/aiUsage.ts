/**
 * Every AI call and every charged action is recorded here (openspec ai-usage-tracking, design §3,
 * §4): one anonymous record per use in `ai_usage_records`, and running totals per tool, depth and
 * month (and all time) in `ai_usage_summaries`, so the admin page never reads the records. This is
 * the only file in `server/` that calls the model (`server/utils/tests/aiUsageEnforcement.spec.ts`).
 *
 * A record never holds CV text, a name, an email, a user id, what it was used on, or any time finer
 * than the month. Writing it never fails the user's request: it's awaited with a cap, and a failed
 * write is logged and dropped. It's never left to `event.waitUntil`, which Nitro's Vercel entry
 * doesn't wire up (31 Dec 2026 pre-flight), so work after the response could be cut off.
 */
import type Anthropic from '@anthropic-ai/sdk';
import { APIConnectionTimeoutError, RequestTimeoutError } from '@anthropic-ai/sdk';
import { FieldValue } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import {
  AI_MODEL_PRICING_CHECKED_AT,
  computeAiCostUsd,
  extractAiTokenUsage
} from '../../shared/utils/aiPricing';
import { costBucketIndex, monthUtc, summaryDocId } from '../../shared/utils/aiUsage';
import type { AiUsageLengthBand, AiUsageOutcome, AiUsageRecord } from '../../shared/utils/aiUsage';
import type { ConsumerCountry } from '../../shared/utils/consumerAccount';
import type { CreditSpendIncome, CreditToolId } from '../../shared/utils/credits';
import type { AiDepth } from '../../shared/utils/cvRead';
import { redactCredentials } from '../../shared/utils/sanitize';
import { useAdminFirestore } from './firebase';

export const AI_USAGE_RECORDS_COLLECTION = 'ai_usage_records';
export const AI_USAGE_SUMMARIES_COLLECTION = 'ai_usage_summaries';
/** How long a request waits for its usage write before going on without it. */
export const USAGE_WRITE_CAP_MS = 1500;

/** What a use charged: how many credits, and from where. */
export type UsageCharge = CreditSpendIncome & { creditsCharged: number };

export const NO_CHARGE: UsageCharge = {
  creditsCharged: 0,
  creditsFromFree: 0,
  creditsBought: 0,
  incomeMinor: { GBP: 0, USD: 0 }
};

type UsageDeps = { db?: Firestore; now?: Date };

const logWriteFailure = (error: unknown): void => {
  const message = error instanceof Error ? redactCredentials(error.message) : String(error);
  // eslint-disable-next-line no-console -- a lost usage record must show in the function logs
  console.error('AI usage record failed:', message);
};

/** The increments one record adds to a summary. */
const summaryIncrements = (record: AiUsageRecord, period: string): Record<string, unknown> => ({
  toolId: record.toolId,
  depth: record.depth,
  ...(record.lengthBand && { lengthBand: record.lengthBand }),
  period,
  count: FieldValue.increment(1),
  workedCount: FieldValue.increment(record.outcome === 'worked' ? 1 : 0),
  failedCount: FieldValue.increment(record.outcome === 'failed' ? 1 : 0),
  timedOutCount: FieldValue.increment(record.outcome === 'timed_out' ? 1 : 0),
  creditsSum: FieldValue.increment(record.creditsCharged),
  creditsFromFreeSum: FieldValue.increment(record.creditsFromFree),
  creditsBoughtSum: FieldValue.increment(record.creditsBought),
  incomeMinorSum: {
    GBP: FieldValue.increment(record.incomeMinor.GBP),
    USD: FieldValue.increment(record.incomeMinor.USD)
  },
  durationSumMs: FieldValue.increment(record.durationMs),
  ...(record.costUsd !== null && {
    costCount: FieldValue.increment(1),
    costSumUsd: FieldValue.increment(record.costUsd),
    costBuckets: { [String(costBucketIndex(record.costUsd))]: FieldValue.increment(1) }
  })
});

/**
 * Records one use: the record and its two summaries (this month, all time) in one batch. Skipped
 * under e2e, whose server holds the production credentials (CODE_STANDARDS §10). Never throws.
 */
export const recordToolUsageQuietly = async (
  record: Omit<AiUsageRecord, 'month'>,
  { db, now = new Date() }: UsageDeps = {}
): Promise<void> => {
  if (process.env.E2E === 'true') {
    return;
  }
  try {
    const store = db ?? useAdminFirestore();
    const full: AiUsageRecord = { ...record, month: monthUtc(now) };
    const batch = store.batch();
    batch.set(store.collection(AI_USAGE_RECORDS_COLLECTION).doc(), full);
    for (const period of [full.month, 'total']) {
      batch.set(
        store
          .collection(AI_USAGE_SUMMARIES_COLLECTION)
          // a path plan files under its length band or `extend` (openspec paths-dive-length)
          .doc(summaryDocId(full.toolId, full.lengthBand ?? full.depth, period)),
        summaryIncrements(full, period),
        { merge: true }
      );
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cap = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, USAGE_WRITE_CAP_MS);
    });
    // a write past the cap carries on by itself; its failure is still logged
    await Promise.race([batch.commit().then(() => undefined, logWriteFailure), cap]);
    clearTimeout(timer);
  } catch (error) {
    logWriteFailure(error);
  }
};

/** A charged action with no AI (the Define Your Path unlock): no model, no tokens, no AI cost. */
export const recordActionUsage = (
  use: { toolId: CreditToolId; country: ConsumerCountry; charge: UsageCharge; durationMs?: number },
  deps: UsageDeps = {}
): Promise<void> =>
  recordToolUsageQuietly(
    {
      toolId: use.toolId,
      usesAi: false,
      model: null,
      depth: null,
      inputTokens: null,
      outputTokens: null,
      cacheWriteTokens: null,
      cacheReadTokens: null,
      costUsd: null,
      pricingCheckedAt: null,
      durationMs: use.durationMs ?? 0,
      outcome: 'worked',
      ...use.charge,
      country: use.country
    },
    deps
  );

export type TrackedAiCall = {
  toolId: CreditToolId;
  depth: AiDepth | null;
  /** A path plan's moves written in this call, and its length band or `extend`. */
  moves?: number | null;
  lengthBand?: AiUsageLengthBand | null;
  country: ConsumerCountry;
  client: Pick<Anthropic, 'messages'>;
  params: Anthropic.MessageCreateParamsNonStreaming;
  /** What the caller turns a provider failure into (its opaque error). */
  mapProviderError: (error: unknown) => Error;
};

const isTimeout = (error: unknown): boolean =>
  error instanceof APIConnectionTimeoutError || error instanceof RequestTimeoutError;

/**
 * Calls the model once and records the use (design §3). `finish` checks the answer and makes any
 * charge, returning what it charged; a failure there is recorded as `failed` with the tokens the
 * API billed and no credits, and rethrown as it is. A provider failure is recorded with an unknown
 * cost (no usage comes back) and thrown as `mapProviderError` makes it. The SDK's own retries are
 * inside `messages.create`: only the final attempt's usage can be seen, and the duration covers all.
 */
export const callTrackedAi = async <T>(
  call: TrackedAiCall,
  finish: (message: Anthropic.Message) => Promise<{ value: T; charge: UsageCharge }>,
  deps: UsageDeps = {}
): Promise<T> => {
  const startedAt = Date.now();
  const base = {
    toolId: call.toolId,
    usesAi: true,
    model: call.params.model,
    depth: call.depth,
    ...(call.lengthBand && { moves: call.moves ?? null, lengthBand: call.lengthBand }),
    country: call.country
  };
  const record = (
    outcome: AiUsageOutcome,
    message: Anthropic.Message | null,
    charge: UsageCharge
  ): Promise<void> => {
    const tokens = message ? extractAiTokenUsage(message.usage) : null;
    const costUsd = tokens ? computeAiCostUsd(call.params.model, tokens) : null;
    return recordToolUsageQuietly(
      {
        ...base,
        inputTokens: tokens?.input ?? null,
        outputTokens: tokens?.output ?? null,
        cacheWriteTokens: tokens ? tokens.cacheWrite5m + tokens.cacheWrite1h : null,
        cacheReadTokens: tokens?.cacheRead ?? null,
        costUsd,
        pricingCheckedAt: costUsd === null ? null : AI_MODEL_PRICING_CHECKED_AT,
        durationMs: Math.max(0, Date.now() - startedAt),
        outcome,
        ...charge
      },
      deps
    );
  };

  let message: Anthropic.Message;
  try {
    message = await call.client.messages.create(call.params);
  } catch (error) {
    await record(isTimeout(error) ? 'timed_out' : 'failed', null, NO_CHARGE);
    throw call.mapProviderError(error);
  }
  let result: { value: T; charge: UsageCharge };
  try {
    result = await finish(message);
  } catch (error) {
    await record('failed', message, NO_CHARGE);
    throw error;
  }
  await record('worked', message, result.charge);
  return result.value;
};
