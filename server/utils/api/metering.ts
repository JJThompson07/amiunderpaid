/**
 * Billable usage and quotas (openspec api-keys-metering-billing, design D2 steps 6 and 8, and D5).
 *
 * - Every 2xx v1 response counts once against the account's UTC calendar month:
 *   `usage:{uid}:{YYYY-MM}` in Redis, with a 60-day TTL.
 * - If Redis can't take the count, it goes to `api_usage_fallback/{uid}_{YYYY-MM}` in Firestore,
 *   so billable usage is never lost. A month's usage is always Redis plus that doc.
 * - Quota checks read Redis only (no Firestore read per request) and fail open on an outage.
 */
import { FieldValue } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import type { Redis } from '@upstash/redis';
import { redactCredentials } from '~~/shared/utils/sanitize';
import { usageMonth } from '~~/shared/utils/apiBilling';
import { useAdminFirestore } from '../firebase';
import { PLANS, SAFETY_CEILING_MULTIPLE } from './plans';
import type { PlanLevel } from './plans';
import { getRedis } from './redis';

export const USAGE_FALLBACK_COLLECTION = 'api_usage_fallback';
export const USAGE_TTL_SECONDS = 60 * 24 * 60 * 60;

export const usageKey = (uid: string, month: string): string => `usage:${uid}:${month}`;

export const fallbackDocId = (uid: string, month: string): string => `${uid}_${month}`;

type Deps = { redis?: Redis | null; db?: Firestore; now?: number };

const errorText = (error: unknown): string =>
  redactCredentials(error instanceof Error ? error.message : String(error));

export type QuotaDecision =
  | { allowed: true; used: number | null; remaining: number | null }
  | { allowed: false; reason: 'quota' | 'ceiling'; used: number; remaining: 0 };

/**
 * Whether `plan` may make another request this month. `bonus` is the month's bonus calls
 * (openspec admin-api-accounts), which raise both limits.
 * - Free: hard cap at its allowance plus the bonus.
 * - Hobby and Team: overage is served and billed, up to 20 times the allowance plus the bonus
 *   (`ceiling`). The month's usage includes a plan that ended in it, so its share comes on top:
 *   the allowance carried over from it (the month's recorded allowance beyond the level's, which
 *   a mid-month downgrade also leaves) and the overage billed by the time the new plan started
 *   (`carriedOverage`, billing.ts). The new plan itself gets 20 times its level, never 20 times
 *   a carry-over.
 * - While `overdue` (a declined card Stripe is retrying), a hard cap like Free's at `allowance`
 *   (the month's recorded allowance, which overage is billed against) plus the carried overage
 *   and the bonus: if the retries run out, that month's overage is written off
 *   (failedPayment.ts), so none is served.
 * - Enterprise: unlimited, nothing read.
 * `remaining` is reported under a hard cap only, Free or overdue (the `X-Quota-Remaining` header).
 */
export const checkQuota = async (
  uid: string,
  plan: PlanLevel,
  {
    redis = getRedis(),
    now = Date.now(),
    bonus = 0,
    overdue = false,
    allowance,
    carriedOverage = 0
  }: Deps & { bonus?: number; overdue?: boolean; allowance?: number; carriedOverage?: number } = {}
): Promise<QuotaDecision> => {
  const { family, monthlyIncluded } = PLANS[plan];
  if (monthlyIncluded === null) {
    return { allowed: true, used: null, remaining: null };
  }

  let used: number;
  try {
    if (!redis) {
      throw new Error('not configured');
    }
    used = Number((await redis.get<number | string>(usageKey(uid, usageMonth(now)))) ?? 0);
  } catch (error) {
    // eslint-disable-next-line no-console -- an outage of the shared store must show in the function logs
    console.warn('Usage store unavailable; quota not enforced:', errorText(error));
    return { allowed: true, used: null, remaining: null };
  }

  // a bonus that isn't a finite number counts as none
  const extra = Number.isFinite(bonus) ? Math.max(0, bonus) : 0;
  // usage the earlier plan's overage already paid for, which this plan's overage starts after
  const billedBefore = Number.isFinite(carriedOverage) ? Math.max(0, carriedOverage) : 0;
  if (family === 'free' || overdue) {
    const included =
      family !== 'free' && allowance !== undefined && Number.isFinite(allowance)
        ? Math.max(0, allowance)
        : monthlyIncluded;
    const cap = included + (family === 'free' ? 0 : billedBefore) + extra;
    return used >= cap
      ? { allowed: false, reason: 'quota', used, remaining: 0 }
      : { allowed: true, used, remaining: cap - used };
  }
  const carried =
    allowance !== undefined && Number.isFinite(allowance)
      ? Math.max(0, allowance - monthlyIncluded)
      : 0;
  return used >= monthlyIncluded * SAFETY_CEILING_MULTIPLE + carried + billedBefore + extra
    ? { allowed: false, reason: 'ceiling', used, remaining: 0 }
    : { allowed: true, used, remaining: null };
};

/**
 * Count one billable request. Returns where it was counted; 'lost' only when both Redis and the
 * Firestore fallback failed, which is logged as an error.
 */
export const recordBillable = async (
  uid: string,
  { redis = getRedis(), db, now = Date.now() }: Deps = {}
): Promise<'redis' | 'fallback' | 'lost'> => {
  const month = usageMonth(now);
  try {
    if (!redis) {
      throw new Error('not configured');
    }
    const key = usageKey(uid, month);
    await redis.pipeline().incr(key).expire(key, USAGE_TTL_SECONDS, 'NX').exec();
    return 'redis';
  } catch (redisError) {
    try {
      await (db ?? useAdminFirestore())
        .collection(USAGE_FALLBACK_COLLECTION)
        .doc(fallbackDocId(uid, month))
        .set({ uid, month, count: FieldValue.increment(1) }, { merge: true });
      return 'fallback';
    } catch (fallbackError) {
      // eslint-disable-next-line no-console -- a lost billable request must be visible
      console.error(
        'Billable request not recorded:',
        errorText(redisError),
        errorText(fallbackError)
      );
      return 'lost';
    }
  }
};

export type UsageReading = { month: string; used: number; complete: boolean };

/**
 * An account's usage for a month: Redis plus the Firestore fallback. `complete` is false when
 * Redis couldn't be read, so `used` may be low.
 */
export const readUsage = async (
  uid: string,
  {
    redis = getRedis(),
    db,
    now = Date.now(),
    month = usageMonth(now)
  }: Deps & { month?: string } = {}
): Promise<UsageReading> => {
  const fallback = await (db ?? useAdminFirestore())
    .collection(USAGE_FALLBACK_COLLECTION)
    .doc(fallbackDocId(uid, month))
    .get();
  const fromFallback = fallback.exists ? Number(fallback.data()?.count ?? 0) : 0;

  try {
    if (!redis) {
      throw new Error('not configured');
    }
    const fromRedis = Number((await redis.get<number | string>(usageKey(uid, month))) ?? 0);
    return { month, used: fromRedis + fromFallback, complete: true };
  } catch {
    return { month, used: fromFallback, complete: false };
  }
};
