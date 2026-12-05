/**
 * Hourly overage reporting to Stripe (openspec api-keys-metering-billing, design D5).
 *
 * Stripe only ever receives the requests over a Hobby or Team level's monthly allowance. Each
 * account's cumulative overage for the UTC month is compared with what was already reported, and
 * the difference is sent with an identifier fixed by the cumulative figure
 * (`${uid}-${month}-${overage}`), so a retried or overlapping run sends the same identifier and
 * Stripe rejects the repeat. `pendingOverage[month]` is written before the Stripe call, so a run
 * that dies after it re-sends that exact event next time.
 *
 * Writing it is also a claim: it's made in a transaction with `pendingClaimedAt[month]`, and
 * another run (a manual trigger during the hourly one) skips that account-month while the claim
 * is fresh, rather than sending a second event for a different cumulative figure. A claim older
 * than CLAIM_TTL_MS is a run that died, and is re-sent. `reportedOverage` only ever goes up.
 *
 * Each month is billed against its own allowance, `monthlyAllowance[month]`: what was paid for
 * that month (openspec api-billing-calendar-month). The webhook records it for a mid-month start
 * or level change; for a month with no entry yet (a renewal on the 1st) the hourly run records
 * the level's full allowance, and never overwrites an entry. A tail event is timestamped inside
 * its month, so it lands in that month's billing. Bonus calls an admin added for the month
 * (`bonusCalls[month]`, openspec admin-api-accounts) are free: overage starts beyond allowance +
 * bonus, and, like an upgrade, a bonus added after a report never credits it back.
 *
 * A subscription that ends is reported once more: the webhook calls `reportEndedMonth` as it
 * downgrades the account (the final invoice is still a draft for about an hour), and the 48-hour
 * tail reports accounts whose `endedMonth` just closed against their `endedPlan`, which is the
 * retry. Once the tail is over the run clears those two fields.
 */
import { FieldValue } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import type { Redis } from '@upstash/redis';
import type Stripe from 'stripe';
import { redactCredentials } from '~~/shared/utils/sanitize';
import { METER_EVENT_NAME } from './billing';
import { fallbackDocId, USAGE_FALLBACK_COLLECTION, usageKey } from './metering';
import { usageMonth } from '~~/shared/utils/apiBilling';
import {
  API_ACCOUNTS_COLLECTION,
  bonusFor,
  isPaidLevel,
  isPlanLevel,
  PLAN_LEVELS,
  PLANS
} from './plans';
import type { PlanLevel } from './plans';

/** How long after a month ends its last usage is still reported. */
export const REPORT_TAIL_MS = 48 * 60 * 60 * 1000;

const FIRESTORE_BATCH_LIMIT = 500;

/** How long a run's claim on an account-month holds before another run treats it as dead. */
export const CLAIM_TTL_MS = 10 * 60 * 1000;

const PAID_LEVELS = PLAN_LEVELS.filter(isPaidLevel);

const monthStart = (now: number): number => {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
};

/** The months to report at `now`: the current one, plus the previous one for its 48-hour tail. */
export const monthsToReport = (now: number): string[] => {
  const start = monthStart(now);
  const current = usageMonth(now);
  return now < start + REPORT_TAIL_MS ? [usageMonth(start - 1), current] : [current];
};

/** The month whose tail has closed (so its fallback docs can go), or null during a tail. */
export const closedMonth = (now: number): string | null => {
  const start = monthStart(now);
  return now >= start + REPORT_TAIL_MS ? usageMonth(start - 1) : null;
};

/** Stripe's answer to a meter event whose identifier it already has (task 1.3). */
export const isDuplicateMeterEvent = (error: unknown): boolean => {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return (
    code === 'resource_already_exists' ||
    (typeof message === 'string' && /already exists with identifier/i.test(message))
  );
};

export type UsageReportFailure = { uid: string; month: string | null; error: string };

export type UsageReportSummary = {
  months: string[];
  accounts: number;
  /** Meter events Stripe accepted or already had. */
  sent: number;
  failures: UsageReportFailure[];
  fallbackDocsDeleted: number;
};

type Deps = {
  db: Firestore;
  redis: Redis | null;
  stripe: Stripe;
  now: number;
};

type OverageMap = Record<string, number>;

const asNumber = (value: unknown): number => {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
};

const asMap = (value: unknown): OverageMap =>
  value && typeof value === 'object' ? (value as OverageMap) : {};

// The last second of a "YYYY-MM" month, in ms
const monthEnd = (month: string): number => {
  const [year, monthNumber] = month.split('-').map(Number) as [number, number];
  return Date.UTC(year, monthNumber, 1) - 1000;
};

const sendMeterEvent = async (
  stripe: Stripe,
  customer: string,
  identifier: string,
  value: number,
  timestamp: number
): Promise<void> => {
  try {
    await stripe.billing.meterEvents.create({
      event_name: METER_EVENT_NAME,
      payload: { stripe_customer_id: customer, value: String(value) },
      identifier,
      timestamp: Math.floor(timestamp / 1000)
    });
  } catch (error) {
    // Already delivered by an earlier or overlapping run
    if (!isDuplicateMeterEvent(error)) {
      throw error;
    }
  }
};

type MonthReport = {
  uid: string;
  customer: string;
  plan: PlanLevel;
  month: string;
  used: number;
  /** The month is the current one, not a previous month's tail. */
  current: boolean;
  /** Bill against this instead of the month's recorded allowance (an ended plan's own). */
  allowance?: number;
};

type Claimed = { value: number; reported: number };

// In one transaction: decide the cumulative figure to send and claim it, or return null when
// there's nothing to send or another run holds the claim
const claim = (
  { db, now }: Deps,
  { uid, plan, month, used, current, allowance: override }: MonthReport
): Promise<Claimed | null> => {
  const ref = db.collection(API_ACCOUNTS_COLLECTION).doc(uid);
  return db.runTransaction(async (tx) => {
    const data = (await tx.get(ref)).data() ?? {};
    const reported = asNumber(asMap(data.reportedOverage)[month]);
    const pendingRaw = asMap(data.pendingOverage)[month];
    if (
      pendingRaw !== undefined &&
      now - asNumber(asMap(data.pendingClaimedAt)[month]) < CLAIM_TTL_MS
    ) {
      return null;
    }

    const levelAllowance = PLANS[plan].monthlyIncluded;
    const raw = asMap(data.monthlyAllowance)[month];
    // only a number counts, as in billing.ts and plans.ts: anything else is nothing recorded
    const stored = typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
    // what was paid for this month; a month with nothing recorded is a full month on the level
    // (out-of-order level changes can leave it below zero for a moment)
    const allowance =
      override !== undefined
        ? Math.max(0, override)
        : stored === undefined
          ? (levelAllowance ?? Infinity)
          : Math.max(0, stored);
    // bonus calls an admin added are free on top of it (openspec admin-api-accounts)
    const overage = Math.max(0, used - allowance - bonusFor(asMap(data.bonusCalls), month));
    const pending = pendingRaw === undefined ? null : asNumber(pendingRaw);
    // a dead run's pending figure is re-sent exactly; otherwise the overage now
    const value = pending !== null && pending > reported ? pending : overage;

    const patch: Record<string, unknown> = {};
    if (current && levelAllowance !== null && stored === undefined) {
      patch[`monthlyAllowance.${month}`] = levelAllowance;
    }
    // A value at or below what's reported (an upgrade raised the allowance) isn't credited back
    const claimed = value > reported;
    if (claimed) {
      patch[`pendingOverage.${month}`] = value;
      patch[`pendingClaimedAt.${month}`] = now;
    } else if (pendingRaw !== undefined) {
      patch[`pendingOverage.${month}`] = FieldValue.delete();
      patch[`pendingClaimedAt.${month}`] = FieldValue.delete();
    }
    if (Object.keys(patch).length > 0) {
      tx.update(ref, patch);
    }
    return claimed ? { value, reported } : null;
  });
};

// Record `value` as reported and release this run's claim
const settle = ({ db }: Deps, uid: string, month: string, value: number): Promise<void> => {
  const ref = db.collection(API_ACCOUNTS_COLLECTION).doc(uid);
  return db.runTransaction(async (tx) => {
    const data = (await tx.get(ref)).data() ?? {};
    const patch: Record<string, unknown> = {};
    if (value > asNumber(asMap(data.reportedOverage)[month])) {
      patch[`reportedOverage.${month}`] = value;
    }
    // a run that settled first may already have cleared the claim
    const pending = asMap(data.pendingOverage)[month];
    if (pending !== undefined && asNumber(pending) <= value) {
      patch[`pendingOverage.${month}`] = FieldValue.delete();
      patch[`pendingClaimedAt.${month}`] = FieldValue.delete();
    }
    if (Object.keys(patch).length > 0) {
      tx.update(ref, patch);
    }
  });
};

// A send that failed releases its claim but keeps the pending figure, so the next run re-sends the
// same identifier at once instead of waiting out the claim: the webhook's final report has only
// the hour before the final invoice finalises, and the :05 run inside it is its retry
const releaseClaim = (
  { db }: Deps,
  uid: string,
  month: string,
  claimedAt: number
): Promise<void> => {
  const ref = db.collection(API_ACCOUNTS_COLLECTION).doc(uid);
  return db.runTransaction(async (tx) => {
    const data = (await tx.get(ref)).data() ?? {};
    // only this run's claim: a newer run may have taken over
    if (asMap(data.pendingClaimedAt)[month] === claimedAt) {
      tx.update(ref, { [`pendingClaimedAt.${month}`]: FieldValue.delete() });
    }
  });
};

// One account and month: finish any interrupted send, then send the new overage, if any
const reportMonth = async (deps: Deps, report: MonthReport): Promise<number> => {
  const timestamp = Math.min(deps.now, monthEnd(report.month));
  let sent = 0;
  // at most twice: a dead run's pending figure, then anything newer
  for (let round = 0; round < 2; round++) {
    const claimed = await claim(deps, report);
    if (!claimed) {
      break;
    }
    const { value, reported } = claimed;
    try {
      await sendMeterEvent(
        deps.stripe,
        report.customer,
        `${report.uid}-${report.month}-${value}`,
        value - reported,
        timestamp
      );
    } catch (error) {
      await releaseClaim(deps, report.uid, report.month, deps.now).catch(() => undefined);
      throw error;
    }
    await settle(deps, report.uid, report.month, value);
    sent++;
  }
  return sent;
};

// Counts for every account and month: one MGET plus one getAll of the fallback docs
const readCounts = async (
  { db, redis }: Deps,
  uids: string[],
  months: string[]
): Promise<Map<string, number>> => {
  const pairs = uids.flatMap((uid) => months.map((month) => ({ uid, month })));
  const counts = new Map<string, number>();
  if (pairs.length === 0) {
    return counts;
  }
  const redisValues = redis
    ? await redis.mget<unknown[]>(...pairs.map(({ uid, month }) => usageKey(uid, month)))
    : [];
  const fallbackDocs = await db.getAll(
    ...pairs.map(({ uid, month }) =>
      db.collection(USAGE_FALLBACK_COLLECTION).doc(fallbackDocId(uid, month))
    )
  );
  pairs.forEach(({ uid, month }, i) => {
    const fallback = fallbackDocs[i]?.exists ? asNumber(fallbackDocs[i]!.data()?.count) : 0;
    counts.set(`${uid}|${month}`, asNumber(redisValues[i]) + fallback);
  });
  return counts;
};

// That month and any older one a stopped cron left behind
const deleteClosedFallbackDocs = async ({ db }: Deps, month: string): Promise<number> => {
  const snapshot = await db.collection(USAGE_FALLBACK_COLLECTION).where('month', '<=', month).get();
  if (snapshot.empty) {
    return 0;
  }
  // a Firestore batch takes at most 500 writes
  for (let start = 0; start < snapshot.docs.length; start += FIRESTORE_BATCH_LIMIT) {
    const batch = db.batch();
    snapshot.docs
      .slice(start, start + FIRESTORE_BATCH_LIMIT)
      .forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
  }
  return snapshot.size;
};

const ENDED_FIELDS = ['endedPlan', 'endedMonth', 'endedAllowance'] as const;
// a lapse's month is written off rather than reported, but a new subscription in it reads it
// (resubscribeAllowance in billing.ts), so it's kept until the month's tail is over too
const LAPSED_FIELDS = ['lapsedPlan', 'lapsedMonth'] as const;

// The paid level and month a subscription that ended was last billed for, if it still needs reporting
const endedOf = (data: Record<string, unknown>): { plan: PlanLevel; month: string } | null =>
  isPlanLevel(data.endedPlan) &&
  isPaidLevel(data.endedPlan) &&
  typeof data.endedMonth === 'string' &&
  typeof data.stripeCustomerId === 'string'
    ? { plan: data.endedPlan, month: data.endedMonth }
    : null;

// Whether the ended plan's final report has been made: it records the overage billed by then
const endedReported = (data: Record<string, unknown>, month: string): boolean =>
  asMap(data.endedOverage)[month] !== undefined;

/**
 * The final report of the plan that ended in `ended.month`, against that plan's own allowance:
 * `endedAllowance` when a new subscription has since added to the month (billing.ts
 * resubscribeAllowance), else the month's. Then it records, once, the overage billed by then as
 * `endedOverage[month]`, which marks it done and which the new plan's safety ceiling adds
 * (metering.ts checkQuota). Done once: the usage counter keeps counting a new plan's requests.
 */
const reportEnded = async (
  deps: Deps,
  uid: string,
  data: Record<string, unknown>,
  used: number
): Promise<number> => {
  const ended = endedOf(data);
  if (!ended || endedReported(data, ended.month)) {
    return 0;
  }
  const own = data.endedAllowance;
  const sent = await reportMonth(deps, {
    uid,
    customer: data.stripeCustomerId as string,
    plan: ended.plan,
    month: ended.month,
    used,
    current: false,
    ...(typeof own === 'number' && Number.isFinite(own) ? { allowance: own } : {})
  });
  const ref = deps.db.collection(API_ACCOUNTS_COLLECTION).doc(uid);
  await deps.db.runTransaction(async (tx) => {
    const latest = (await tx.get(ref)).data() ?? {};
    if (!endedReported(latest, ended.month)) {
      tx.update(ref, {
        [`endedOverage.${ended.month}`]: asNumber(asMap(latest.reportedOverage)[ended.month])
      });
    }
  });
  return sent;
};

/**
 * Report the overage of the month an account's subscription ended in, against the plan it ended
 * on (openspec api-billing-calendar-month, design D5). The webhook calls it as the account
 * downgrades; it sends nothing for an account with nothing ended, or whose final report is done.
 * A failure leaves it undone, and the hourly run retries. Returns the meter events sent.
 */
export const reportEndedMonth = async (deps: Deps, uid: string): Promise<number> => {
  const snapshot = await deps.db.collection(API_ACCOUNTS_COLLECTION).doc(uid).get();
  const data = snapshot.data() ?? {};
  const ended = endedOf(data);
  if (!ended || endedReported(data, ended.month)) {
    return 0;
  }
  const counts = await readCounts(deps, [uid], [ended.month]);
  return reportEnded(deps, uid, data, counts.get(`${uid}|${ended.month}`) ?? 0);
};

// After a month's tail, nothing more will be billed for it: forget which accounts ended (or
// lapsed) in it
const clearEnded = async (
  { db }: Deps,
  month: string,
  monthField: string,
  fields: readonly string[]
): Promise<void> => {
  const snapshot = await db
    .collection(API_ACCOUNTS_COLLECTION)
    .where(monthField, '<=', month)
    .get();
  const patch = Object.fromEntries(fields.map((field) => [field, FieldValue.delete()]));
  // a Firestore batch takes at most 500 writes
  for (let start = 0; start < snapshot.docs.length; start += FIRESTORE_BATCH_LIMIT) {
    const batch = db.batch();
    snapshot.docs
      .slice(start, start + FIRESTORE_BATCH_LIMIT)
      .forEach((doc) => batch.update(doc.ref, patch));
    await batch.commit();
  }
};

const messageOf = (error: unknown): string =>
  redactCredentials(error instanceof Error ? error.message : String(error));

/** Report every Hobby and Team account's new overage. One account's failure doesn't stop the rest. */
export const reportUsage = async (deps: Deps): Promise<UsageReportSummary> => {
  const months = monthsToReport(deps.now);
  const summary: UsageReportSummary = {
    months,
    accounts: 0,
    sent: 0,
    failures: [],
    fallbackDocsDeleted: 0
  };

  const snapshot = await deps.db
    .collection(API_ACCOUNTS_COLLECTION)
    .where('plan', 'in', PAID_LEVELS)
    .get();
  const accounts = snapshot.docs.filter(
    (doc) => typeof doc.data().stripeCustomerId === 'string' && isPlanLevel(doc.data().plan)
  );
  // During a tail, subscriptions that ended with the previous month still get it reported
  const tailMonth = months.length > 1 ? months[0]! : null;
  const paidUids = new Set(accounts.map((doc) => doc.id));
  const endedAccounts = tailMonth
    ? (
        await deps.db.collection(API_ACCOUNTS_COLLECTION).where('endedMonth', '==', tailMonth).get()
      ).docs.filter((doc) => !paidUids.has(doc.id) && endedOf(doc.data()) !== null)
    : [];
  summary.accounts = accounts.length + endedAccounts.length;

  let counts: Map<string, number>;
  try {
    counts = await readCounts(
      deps,
      [...accounts, ...endedAccounts].map((doc) => doc.id),
      months
    );
  } catch (error) {
    // Without counts nothing can be reported safely; the next run catches up
    summary.failures.push({ uid: '*', month: null, error: messageOf(error) });
    return summary;
  }

  for (const account of accounts) {
    const plan = account.data().plan as PlanLevel;
    // a new subscription taking over in the month a plan ended: that plan's final report first,
    // against its own allowance, if the webhook's didn't happen (its event came late, or failed)
    const ended = endedOf(account.data());
    if (ended && months.includes(ended.month)) {
      try {
        summary.sent += await reportEnded(
          deps,
          account.id,
          account.data(),
          counts.get(`${account.id}|${ended.month}`) ?? 0
        );
      } catch (error) {
        summary.failures.push({ uid: account.id, month: ended.month, error: messageOf(error) });
        // its month would otherwise be billed against the carried-over allowance
        continue;
      }
    }
    for (const month of months) {
      try {
        summary.sent += await reportMonth(deps, {
          uid: account.id,
          customer: account.data().stripeCustomerId as string,
          plan,
          month,
          used: counts.get(`${account.id}|${month}`) ?? 0,
          current: month === months[months.length - 1]
        });
      } catch (error) {
        summary.failures.push({ uid: account.id, month, error: messageOf(error) });
      }
    }
  }

  for (const account of endedAccounts) {
    const ended = endedOf(account.data())!;
    try {
      summary.sent += await reportEnded(
        deps,
        account.id,
        account.data(),
        counts.get(`${account.id}|${ended.month}`) ?? 0
      );
    } catch (error) {
      summary.failures.push({ uid: account.id, month: ended.month, error: messageOf(error) });
    }
  }

  const closed = closedMonth(deps.now);
  if (closed) {
    try {
      summary.fallbackDocsDeleted = await deleteClosedFallbackDocs(deps, closed);
    } catch (error) {
      summary.failures.push({ uid: '*', month: closed, error: messageOf(error) });
    }
    // each on its own, so one failing doesn't hold the other back
    for (const [monthField, fields] of [
      ['endedMonth', ENDED_FIELDS],
      ['lapsedMonth', LAPSED_FIELDS]
    ] as const) {
      try {
        await clearEnded(deps, closed, monthField, fields);
      } catch (error) {
        summary.failures.push({ uid: '*', month: closed, error: messageOf(error) });
      }
    }
  }
  return summary;
};
