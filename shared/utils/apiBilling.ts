/**
 * Pro-rata arithmetic for API subscriptions billed on the 1st (openspec api-billing-calendar-month,
 * design D3).
 *
 * Every Hobby and Team subscription renews at 00:00 UTC on the 1st, so a paid period is the same
 * calendar month the usage counter uses. A start or level change mid-month is charged for the
 * share of the month's seconds still to come, rounded to the penny as Stripe rounds each
 * proration line, with a £1 minimum on anything charged. The month's included requests move in
 * proportion to what was charged or credited, rounded down.
 */

/** The UTC calendar month `YYYY-MM` that `at` falls in: the month usage is counted and billed in. */
export const usageMonth = (at: number): string => new Date(at).toISOString().slice(0, 7);

/** The smallest amount charged for a start or an upgrade, in pence. */
export const MINIMUM_CHARGE_PENCE = 100;

const monthStart = (at: number): number => {
  const date = new Date(at);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
};

/** 00:00 UTC on the 1st of the month after `at` (ms), where every subscription renews. */
export const nextMonthStart = (at: number): number => {
  const date = new Date(at);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
};

/** The share of `at`'s UTC month still to come, from 1 (its first instant) towards 0. */
export const proRataShare = (at: number): number => {
  const start = monthStart(at);
  const end = nextMonthStart(at);
  return (end - at) / (end - start);
};

/** One proration line: a monthly price for the rest of `at`'s month, rounded to the penny. */
export const proRataPence = (monthlyPence: number, at: number): number =>
  Math.round(monthlyPence * proRataShare(at));

/** What starting a subscription at `at` is charged: the pro-rata price, but at least £1. */
export const startChargePence = (monthlyPence: number, at: number): number =>
  Math.max(MINIMUM_CHARGE_PENCE, proRataPence(monthlyPence, at));

/**
 * What changing level at `at` charges (positive, at least £1) or credits (negative), the way
 * Stripe itemises it: the new level's remaining time less the old level's unused time.
 */
export const levelChangePence = (fromPence: number, toPence: number, at: number): number => {
  const difference = proRataPence(toPence, at) - proRataPence(fromPence, at);
  // an upgrade, even one whose pro-rata difference rounds to nothing, is a charge
  return toPence > fromPence ? Math.max(MINIMUM_CHARGE_PENCE, difference) : difference;
};

/**
 * The requests an amount buys: `included` requests per `monthlyPence`, scaled by `pence` and
 * rounded down (towards zero for a credit). A full month's price buys the full allowance.
 */
export const allowanceFor = (included: number, pence: number, monthlyPence: number): number =>
  Math.trunc((included * pence) / monthlyPence);
