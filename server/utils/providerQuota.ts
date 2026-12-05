// Reed call budget (openspec reed-percentiles-and-geo-cascade, design D3). Every Reed search is
// reserved here first, in one Firestore transaction on provider_usage/reed-YYYY-MM =
// { month, days: { DD } }, counted in UTC. A reservation that would leave less than the reserve
// under the daily or monthly cap is refused, and so is any reservation the store can't confirm:
// counting protects the quota, so it fails closed. Reed publishes no Jobseeker quota (task 1.3),
// so the caps are our own budget, set in runtimeConfig.
import type { Firestore } from 'firebase-admin/firestore';
import { checkRateLimit } from './api/rateLimit';
import { useAdminFirestore } from './firebase';
import { redactCredentials } from '~~/shared/utils/sanitize';

export const PROVIDER_USAGE_COLLECTION = 'provider_usage';

type UsageDoc = { month?: number; days?: Record<string, number> };

export type ReedBudget = { dailyCap: number; monthlyCap: number; reserve: number };

export type ReedUsage = ReedBudget & { docId: string; day: string; today: number; month: number };

type BudgetConfig = {
  reedDailyCallCap?: number | string;
  reedMonthlyCallCap?: number | string;
  reedCallReserve?: number | string;
};

const count = (value: number | string | undefined, fallback: number, min: number): number => {
  // Number('') is 0: a blank env var must mean "unset", not a zero reserve
  if (typeof value === 'string' && !value.trim()) {
    return fallback;
  }
  const n = Number(value);
  return Number.isFinite(n) && n >= min ? n : fallback;
};

export const reedBudget = (config: BudgetConfig): ReedBudget => ({
  dailyCap: count(config.reedDailyCallCap, 1000, 1),
  monthlyCap: count(config.reedMonthlyCallCap, 30000, 1),
  reserve: count(config.reedCallReserve, 50, 0)
});

/**
 * The nightly pre-warm's Reed call budget. Nitro applies a blank NUXT_REED_PREWARM_CALL_BUDGET at
 * runtime as "", over nuxt.config's default, so it's read the same way as the caps above.
 */
export const prewarmCallBudget = (config: { reedPrewarmCallBudget?: number | string }): number =>
  count(config.reedPrewarmCallBudget, 300, 0);

/**
 * How many fresh UK searches one visitor (IP) may start in a UTC day. Without it, one visitor
 * could spend the whole daily Reed cap on made-up searches, leaving every other visitor with stale
 * or official-only data until midnight. Read like the caps above, so a blank env var means unset.
 */
export const reedVisitorDailySearches = (config: {
  reedVisitorDailySearches?: number | string;
}): number => count(config.reedVisitorDailySearches, 25, 1);

const DAY_SECONDS = 24 * 60 * 60;

const utcParts = (now: Date): { docId: string; day: string } => {
  const iso = now.toISOString();
  return { docId: `reed-${iso.slice(0, 7)}`, day: iso.slice(8, 10) };
};

// Dev and e2e mock Reed (no key, or the e2e fixture), so there is nothing to count
const isUncounted = (): boolean => import.meta.dev || process.env.E2E === 'true';

/** Reserves `n` Reed calls; false means don't call Reed now. */
export const reserveReedCalls = async (
  n: number,
  now: Date = new Date(),
  db: Firestore = useAdminFirestore()
): Promise<boolean> => {
  if (isUncounted()) {
    return true;
  }
  const { dailyCap, monthlyCap, reserve } = reedBudget(useRuntimeConfig());
  const { docId, day } = utcParts(now);
  const ref = db.collection(PROVIDER_USAGE_COLLECTION).doc(docId);

  try {
    return await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const usage = (snap.exists ? snap.data() : {}) as UsageDoc;
      const month = usage.month ?? 0;
      const today = usage.days?.[day] ?? 0;
      if (month + n > monthlyCap - reserve || today + n > dailyCap - reserve) {
        return false;
      }
      tx.set(ref, { month: month + n, days: { [day]: today + n } }, { merge: true });
      return true;
    });
  } catch (error) {
    // eslint-disable-next-line no-console -- a refused search is silent to the user; the log says why
    console.error(
      'Provider quota check failed; refusing the live call:',
      redactCredentials(error instanceof Error ? error.message : String(error))
    );
    return false;
  }
};

/**
 * Counts one fresh UK search against `visitor`'s daily allowance; false means they've used it
 * today. Checked before reserveReedCalls, so a refused visitor never spends the shared budget.
 * Counted in Redis in a fixed UTC-day window (the key expires with it). While Redis is
 * unavailable every visitor is let through and the shared daily cap above is what holds: a
 * per-instance count would fill the in-memory map the API's short rate limits share.
 */
export const reserveVisitorSearch = async (
  visitor: string,
  now: Date = new Date()
): Promise<boolean> => {
  if (isUncounted()) {
    return true;
  }
  const limit = reedVisitorDailySearches(useRuntimeConfig());
  const { allowed } = await checkRateLimit(`reed:visitor:${visitor}`, limit, DAY_SECONDS, {
    now: now.getTime(),
    memoryFallback: false
  });
  return allowed;
};

/** This UTC day's and month's counted Reed calls, for the pre-warm summary. */
export const getReedUsage = async (
  now: Date = new Date(),
  db: Firestore = useAdminFirestore()
): Promise<ReedUsage> => {
  const { docId, day } = utcParts(now);
  const snap = await db.collection(PROVIDER_USAGE_COLLECTION).doc(docId).get();
  const usage = (snap.exists ? snap.data() : {}) as UsageDoc;
  return {
    ...reedBudget(useRuntimeConfig()),
    docId,
    day,
    today: usage.days?.[day] ?? 0,
    month: usage.month ?? 0
  };
};
