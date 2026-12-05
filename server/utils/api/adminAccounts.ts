/**
 * The admin report of API accounts (openspec admin-api-accounts, design D4) and admin
 * adjustments of an account's bonus calls (design D2).
 *
 * The report is read-only and never calls Stripe. It reads every account and active key in one
 * query each, emails from Firebase Auth in batches of 100, and the month's usage with one Redis
 * MGET plus one getAll of the Firestore fallback docs, the same two halves `readUsage` sums.
 */
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import type { Redis } from '@upstash/redis';
import { usageMonth } from '../../../shared/utils/apiBilling';
import { API_KEYS_COLLECTION } from './keys';
import { fallbackDocId, USAGE_FALLBACK_COLLECTION, usageKey } from './metering';
import {
  API_ACCOUNTS_COLLECTION,
  baselineFor,
  bonusFor,
  forgetAccount,
  isPaidLevel,
  isPlanLevel,
  PLAN_LEVELS,
  PLANS,
  usedSince
} from './plans';
import type { PlanFamily, PlanLevel } from './plans';

export type ReportMonth = 'current' | 'previous';

export type AdminAccountRow = {
  uid: string;
  email: string | null;
  createdAt: string | null;
  plan: PlanLevel;
  family: PlanFamily;
  status: string | null;
  used: number;
  /** Requests paid for (or the plan's own allowance); null is unlimited. */
  paidFor: number | null;
  bonus: number;
  /** `paidFor` + `bonus`; null is unlimited. */
  allowance: number | null;
  /** Requests over `allowance`, Hobby and Team only. */
  overage: number | null;
  /** Overage already sent to Stripe for the month, Hobby and Team only. */
  reportedOverage: number | null;
  activeKeys: number;
  lastUsedAt: string | null;
};

export type PlanTotals = { plan: PlanLevel; accounts: number; used: number; overage: number };

export type AdminAccountsReport = {
  month: string;
  /** False when the usage store couldn't be read, so request figures may be low. */
  complete: boolean;
  totals: PlanTotals[];
  accounts: AdminAccountRow[];
};

const AUTH_BATCH = 100;

/** Bonus calls added or removed in one adjustment, at most. */
export const MAX_BONUS_CHANGE = 100_000;

const asNumber = (value: unknown): number => {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
};

const asMap = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {};

/** The `YYYY-MM` that `which` names at `now`. */
export const reportMonth = (which: ReportMonth, now: number): string => {
  if (which === 'current') {
    return usageMonth(now);
  }
  const date = new Date(now);
  return usageMonth(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) - 1);
};

const readEmails = async (auth: Auth, uids: string[]): Promise<Map<string, string | null>> => {
  const emails = new Map<string, string | null>();
  for (let start = 0; start < uids.length; start += AUTH_BATCH) {
    const { users } = await auth.getUsers(
      uids.slice(start, start + AUTH_BATCH).map((uid) => ({ uid }))
    );
    for (const user of users) {
      emails.set(user.uid, user.email ?? null);
    }
  }
  return emails;
};

const readUsageCounts = async (
  db: Firestore,
  redis: Redis | null,
  uids: string[],
  month: string
): Promise<{ counts: number[]; complete: boolean }> => {
  if (uids.length === 0) {
    return { counts: [], complete: true };
  }
  const fallbackDocs = await db.getAll(
    ...uids.map((uid) => db.collection(USAGE_FALLBACK_COLLECTION).doc(fallbackDocId(uid, month)))
  );
  const fallback = uids.map((_uid, i) =>
    fallbackDocs[i]?.exists ? asNumber(fallbackDocs[i]!.data()?.count) : 0
  );
  try {
    if (!redis) {
      throw new Error('not configured');
    }
    const values = await redis.mget<unknown[]>(...uids.map((uid) => usageKey(uid, month)));
    return { counts: fallback.map((count, i) => count + asNumber(values[i])), complete: true };
  } catch {
    // the durable half still counts; the page says the figures may be low
    return { counts: fallback, complete: false };
  }
};

/** Every API account's figures for `month`, newest sign-up first, with totals per plan. */
export const buildAdminAccountsReport = async ({
  db,
  redis,
  auth,
  month
}: {
  db: Firestore;
  redis: Redis | null;
  auth: Auth;
  month: string;
}): Promise<AdminAccountsReport> => {
  const [accountsSnap, keysSnap] = await Promise.all([
    db.collection(API_ACCOUNTS_COLLECTION).get(),
    db.collection(API_KEYS_COLLECTION).where('revokedAt', '==', null).get()
  ]);

  const keys = new Map<string, { count: number; lastUsedAt: string | null }>();
  for (const doc of keysSnap.docs) {
    const { uid, lastUsedAt } = doc.data();
    if (typeof uid !== 'string') {
      continue;
    }
    const entry = keys.get(uid) ?? { count: 0, lastUsedAt: null };
    entry.count++;
    if (typeof lastUsedAt === 'string' && (!entry.lastUsedAt || lastUsedAt > entry.lastUsedAt)) {
      entry.lastUsedAt = lastUsedAt;
    }
    keys.set(uid, entry);
  }

  const uids = accountsSnap.docs.map((doc) => doc.id);
  const [emails, usage] = await Promise.all([
    readEmails(auth, uids),
    readUsageCounts(db, redis, uids, month)
  ]);

  const accounts = accountsSnap.docs.map((doc, i): AdminAccountRow => {
    const data = doc.data();
    // an unknown or missing plan is free, as in plans.ts
    const plan: PlanLevel = isPlanLevel(data.plan) ? data.plan : 'free';
    const { family, monthlyIncluded } = PLANS[plan];
    const paid = isPaidLevel(plan);
    // a paid subscription that began mid-month is billed only on what came after its baseline,
    // on top of the overage reported by then, as reportUsage bills it
    const baseline = paid ? baselineFor(data.usageBaseline, month) : null;
    const used = usedSince(usage.counts[i] ?? 0, baseline?.used);
    // The month's paid-for allowance on a paid level, as reportUsage bills it; Free's is fixed.
    // A previous month is read against the account's plan now.
    const recorded = asMap(data.monthlyAllowance)[month];
    const paidFor =
      monthlyIncluded === null
        ? null
        : paid && typeof recorded === 'number' && Number.isFinite(recorded)
          ? Math.max(0, recorded)
          : monthlyIncluded;
    const bonus = monthlyIncluded === null ? 0 : bonusFor(asMap(data.bonusCalls), month);
    const allowance = paidFor === null ? null : paidFor + bonus;
    const key = keys.get(doc.id);
    return {
      uid: doc.id,
      email: emails.get(doc.id) ?? null,
      createdAt: typeof data.createdAt === 'string' ? data.createdAt : null,
      plan,
      family,
      status: typeof data.status === 'string' ? data.status : null,
      used,
      paidFor,
      bonus,
      allowance,
      overage:
        paid && allowance !== null
          ? (baseline?.reported ?? 0) + Math.max(0, used - allowance)
          : null,
      reportedOverage: paid ? asNumber(asMap(data.reportedOverage)[month]) : null,
      activeKeys: key?.count ?? 0,
      lastUsedAt: key?.lastUsedAt ?? null
    };
  });

  accounts.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));

  const totals = PLAN_LEVELS.map((plan) => {
    const rows = accounts.filter((row) => row.plan === plan);
    return {
      plan,
      accounts: rows.length,
      used: rows.reduce((sum, row) => sum + row.used, 0),
      overage: rows.reduce((sum, row) => sum + (row.overage ?? 0), 0)
    };
  }).filter((total) => total.accounts > 0);

  return { month, complete: usage.complete, totals, accounts };
};

export type BonusAdjustment = { month: string; bonus: number };

export const BONUS_ADJUSTMENTS_COLLECTION = 'bonus_adjustments';

/** Whether `change` is a whole, non-zero number of calls no bigger than MAX_BONUS_CHANGE. */
export const isValidBonusChange = (change: unknown): change is number =>
  typeof change === 'number' &&
  Number.isInteger(change) &&
  change !== 0 &&
  Math.abs(change) <= MAX_BONUS_CHANGE;

/**
 * Add (positive `change`) or remove (negative) bonus calls on `uid`'s current UTC month, and
 * record who did it, in one transaction. 404 for no account; 400 for Enterprise or a bonus that
 * would go below zero. Nothing else on the account changes.
 */
export const adjustBonusCalls = async ({
  db,
  uid,
  change,
  adminUid,
  now
}: {
  db: Firestore;
  uid: string;
  change: number;
  adminUid: string;
  now: number;
}): Promise<BonusAdjustment> => {
  const month = usageMonth(now);
  const ref = db.collection(API_ACCOUNTS_COLLECTION).doc(uid);
  const result = await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) {
      throw createError({ statusCode: 404, statusMessage: 'No API account found.' });
    }
    const data = snapshot.data() ?? {};
    const plan: PlanLevel = isPlanLevel(data.plan) ? data.plan : 'free';
    if (PLANS[plan].monthlyIncluded === null) {
      throw createError({
        statusCode: 400,
        statusMessage: 'This plan is unlimited, so it has no bonus calls.'
      });
    }
    const bonus = bonusFor(asMap(data.bonusCalls), month) + change;
    if (bonus < 0) {
      throw createError({
        statusCode: 400,
        statusMessage: 'That would take the bonus calls below zero.'
      });
    }
    tx.update(ref, { [`bonusCalls.${month}`]: bonus });
    tx.create(ref.collection(BONUS_ADJUSTMENTS_COLLECTION).doc(), {
      month,
      change,
      balance: bonus,
      adminUid,
      at: new Date(now).toISOString()
    });
    return { month, bonus };
  });
  forgetAccount(uid);
  return result;
};
