/**
 * API plans and accounts (openspec api-keys-metering-billing, design D4).
 *
 * The levels, prices and limits were decided by the user on 2026-11-30. Stripe prices are found
 * by lookup key (`bmr_api_<level>` for each paid level's base price, `bmr_api_overage` for the
 * one metered overage price every Hobby and Team subscription carries), so no price id lives in
 * code.
 */
import type { Firestore } from 'firebase-admin/firestore';
import { useAdminFirestore } from '../firebase';

export const PLAN_LEVELS = [
  'free',
  'hobby_5k',
  'hobby_15k',
  'hobby_30k',
  'team_50k',
  'team_100k',
  'team_250k',
  'enterprise'
] as const;

export type PlanLevel = (typeof PLAN_LEVELS)[number];
export type PlanFamily = 'free' | 'hobby' | 'team' | 'enterprise';

export type Plan = {
  family: PlanFamily;
  /** Requests included per UTC calendar month; null is unlimited (Enterprise). */
  monthlyIncluded: number | null;
  /** Requests per second per account, shared by all its keys. */
  rps: number;
  maxKeys: number;
  /** Monthly price in GBP excluding VAT; null is agreed per customer. */
  priceGbp: number | null;
  /** The base price's Stripe lookup key; null for plans with no self-serve subscription. */
  stripeBasePriceLookupKey: string | null;
};

const hobby = (monthlyIncluded: number, priceGbp: number, level: PlanLevel): Plan => ({
  family: 'hobby',
  monthlyIncluded,
  rps: 5,
  maxKeys: 1,
  priceGbp,
  stripeBasePriceLookupKey: `bmr_api_${level}`
});

const team = (monthlyIncluded: number, priceGbp: number, level: PlanLevel): Plan => ({
  family: 'team',
  monthlyIncluded,
  rps: 20,
  maxKeys: 5,
  priceGbp,
  stripeBasePriceLookupKey: `bmr_api_${level}`
});

export const PLANS: Readonly<Record<PlanLevel, Plan>> = {
  free: {
    family: 'free',
    monthlyIncluded: 500,
    rps: 2,
    maxKeys: 1,
    priceGbp: 0,
    stripeBasePriceLookupKey: null
  },
  hobby_5k: hobby(5000, 5, 'hobby_5k'),
  hobby_15k: hobby(15000, 10, 'hobby_15k'),
  hobby_30k: hobby(30000, 15, 'hobby_30k'),
  team_50k: team(50000, 20, 'team_50k'),
  team_100k: team(100000, 30, 'team_100k'),
  team_250k: team(250000, 50, 'team_250k'),
  enterprise: {
    family: 'enterprise',
    monthlyIncluded: null,
    rps: 50,
    maxKeys: 20,
    priceGbp: null,
    stripeBasePriceLookupKey: null
  }
};

/** £1 per 1,000 requests over a Hobby or Team level's allowance. */
export const OVERAGE_PRICE_LOOKUP_KEY = 'bmr_api_overage';
export const OVERAGE_GBP_PER_1000 = 1;

/**
 * The £1 minimum charge (openspec api-billing-calendar-month, design D1/D4): a one-off price that
 * goes on the next invoice (the 1st's) when a first part-month or an upgrade would cost less.
 */
export const MINIMUM_PRICE_LOOKUP_KEY = 'bmr_api_minimum';

/** Hobby and Team usage over the allowance is served and billed, up to this many times it. */
export const SAFETY_CEILING_MULTIPLE = 20;

export const isPlanLevel = (value: unknown): value is PlanLevel =>
  typeof value === 'string' && (PLAN_LEVELS as readonly string[]).includes(value);

/** A Hobby or Team level, the only ones with a self-serve subscription and overage. */
export const isPaidLevel = (level: PlanLevel): boolean =>
  PLANS[level].family === 'hobby' || PLANS[level].family === 'team';

export type ApiAccount = {
  uid: string;
  plan: PlanLevel;
  activeKeyCount: number;
  stripeCustomerId: string | null;
  subscriptionId: string | null;
  status: string | null;
  /** Requests paid for per UTC month (`YYYY-MM`), when it differs from or predates the level's. */
  monthlyAllowance: Record<string, number>;
  /** Free calls an admin added per UTC month (openspec admin-api-accounts), on top of the above. */
  bonusCalls: Record<string, number>;
  /**
   * Per UTC month, the usage counted before the account moved onto its current subscription
   * mid-month (an earlier plan's, or Free's): the new plan is billed and capped only on what came
   * after it. See `baselineFor`.
   */
  usageBaseline: Record<string, number>;
};

/** Usage before a mid-month subscription began, and the overage already reported by then. */
export type UsageBaseline = { used: number; reported: number };

/** The month's baseline from an account's `usageBaseline` field, or null when it has none. */
export const baselineFor = (raw: unknown, month: string): UsageBaseline | null => {
  const entry =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>)[month] : undefined;
  if (!entry || typeof entry !== 'object') {
    return null;
  }
  const { used, reported } = entry as Record<string, unknown>;
  return typeof used === 'number' && Number.isFinite(used) && used > 0
    ? {
        used,
        reported:
          typeof reported === 'number' && Number.isFinite(reported) ? Math.max(0, reported) : 0
      }
    : null;
};

/** The month's usage counted against the current subscription: what came after its baseline. */
export const usedSince = (used: number, baseline: number | undefined): number =>
  Math.max(0, used - (baseline ?? 0));

/**
 * A Hobby or Team subscription whose renewal was declined while Stripe retries it (`past_due`). It keeps its
 * level, but is capped at its allowance with no overage (metering.ts checkQuota), since a failed
 * plan's overage is written off (failedPayment.ts).
 */
export const isOverdue = (account: Pick<ApiAccount, 'plan' | 'status'>): boolean =>
  isPaidLevel(account.plan) && account.status === 'past_due';

export const API_ACCOUNTS_COLLECTION = 'api_accounts';

const ACCOUNT_TTL_MS = 60_000;
const ACCOUNT_CACHE_MAX = 5_000;
const accountCache = new Map<string, { account: ApiAccount | null; expires: number }>();

/** Drop the in-memory account cache (tests, and after this instance changes an account). */
export const forgetAccount = (uid?: string): void => {
  if (uid === undefined) {
    accountCache.clear();
  } else {
    accountCache.delete(uid);
  }
};

// The numeric months of a `{ YYYY-MM: number }` map; anything else is nothing recorded
const monthMap = (value: unknown): Record<string, number> =>
  Object.fromEntries(
    Object.entries(
      value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
    ).filter((entry): entry is [string, number] => Number.isFinite(entry[1]))
  );

const toAccount = (uid: string, data: Record<string, unknown>): ApiAccount => ({
  uid,
  // an unknown or missing plan is treated as free, never as a paid level
  plan: isPlanLevel(data.plan) ? data.plan : 'free',
  activeKeyCount: typeof data.activeKeyCount === 'number' ? data.activeKeyCount : 0,
  stripeCustomerId: typeof data.stripeCustomerId === 'string' ? data.stripeCustomerId : null,
  subscriptionId: typeof data.subscriptionId === 'string' ? data.subscriptionId : null,
  status: typeof data.status === 'string' ? data.status : null,
  monthlyAllowance: monthMap(data.monthlyAllowance),
  bonusCalls: monthMap(data.bonusCalls),
  usageBaseline: Object.fromEntries(
    Object.keys(
      data.usageBaseline && typeof data.usageBaseline === 'object' ? data.usageBaseline : {}
    ).flatMap((month) => {
      const baseline = baselineFor(data.usageBaseline, month);
      return baseline ? [[month, baseline.used]] : [];
    })
  )
});

/** The bonus calls `bonusCalls` holds for `month`: 0 when there are none, never below 0. */
export const bonusFor = (
  bonusCalls: Record<string, unknown> | undefined,
  month: string
): number => {
  const value = bonusCalls?.[month];
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
};

/**
 * The account behind `uid`, cached for 60s per instance; null when there is none. `fresh` reads
 * Firestore regardless (and refreshes the cache): the developer portal's billing and usage
 * endpoints need it, because the webhook that changes a plan clears only its own instance's cache.
 * The hot `/v1/*` path keeps the cache.
 */
export const getAccount = async (
  uid: string,
  {
    db = useAdminFirestore(),
    now = Date.now(),
    fresh = false
  }: { db?: Firestore; now?: number; fresh?: boolean } = {}
): Promise<ApiAccount | null> => {
  const cached = fresh ? undefined : accountCache.get(uid);
  if (cached && cached.expires > now) {
    return cached.account;
  }
  const snapshot = await db.collection(API_ACCOUNTS_COLLECTION).doc(uid).get();
  const account = snapshot.exists ? toAccount(uid, snapshot.data() ?? {}) : null;
  if (accountCache.size >= ACCOUNT_CACHE_MAX) {
    const oldest = accountCache.keys().next().value;
    if (oldest !== undefined) {
      accountCache.delete(oldest);
    }
  }
  accountCache.set(uid, { account, expires: now + ACCOUNT_TTL_MS });
  return account;
};

// gRPC ALREADY_EXISTS, which firebase-admin reports for create() on an existing doc
const ALREADY_EXISTS = 6;

/**
 * Create `uid`'s developer account on the free plan if it has none (design D6). Idempotent: an
 * existing account is returned unchanged, so a retried sign-up can't reset a paid plan.
 */
export const createAccount = async (
  uid: string,
  { db = useAdminFirestore(), now = Date.now() }: { db?: Firestore; now?: number } = {}
): Promise<{ account: ApiAccount; created: boolean }> => {
  const fresh = {
    plan: 'free' as const,
    createdAt: new Date(now).toISOString(),
    activeKeyCount: 0,
    stripeCustomerId: null,
    subscriptionId: null,
    status: null
  };
  try {
    await db.collection(API_ACCOUNTS_COLLECTION).doc(uid).create(fresh);
    forgetAccount(uid);
    return { account: toAccount(uid, fresh), created: true };
  } catch (error) {
    if ((error as { code?: unknown }).code !== ALREADY_EXISTS) {
      throw error;
    }
    forgetAccount(uid);
    const existing = await getAccount(uid, { db, now });
    // it existed a moment ago; only a concurrent deletion could empty it
    return { account: existing ?? toAccount(uid, fresh), created: false };
  }
};
