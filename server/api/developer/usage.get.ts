// GET /api/developer/usage: the caller's plan and this month's usage against it.
import { readUsage } from '../../utils/api/metering';
import { bonusFor, getAccount, isOverdue, PLANS, usedSince } from '../../utils/api/plans';
import { defineDeveloperHandler, limitByIp, requireDeveloper } from '../../utils/api/developer';

export default defineDeveloperHandler(async (event) => {
  await limitByIp(event, 'read');
  const { uid } = await requireDeveloper(event);
  const account = await getAccount(uid, { fresh: true });
  if (!account) {
    throw createError({ statusCode: 404, statusMessage: 'No developer account found.' });
  }
  const plan = PLANS[account.plan];
  const usage = await readUsage(uid);
  // a paid month's included requests are what was paid for (openspec api-billing-calendar-month):
  // a first part-month or a mid-month level change records less or more than the level's own
  const paidFor = plan.family === 'free' ? undefined : account.monthlyAllowance[usage.month];
  // bonus calls an admin added for the month come on top (openspec admin-api-accounts)
  const bonus = plan.monthlyIncluded === null ? 0 : bonusFor(account.bonusCalls, usage.month);
  setResponseHeader(event, 'Cache-Control', 'no-store');
  return {
    plan: account.plan,
    family: plan.family,
    priceGbp: plan.priceGbp,
    included:
      plan.monthlyIncluded === null ? null : Math.max(0, paidFor ?? plan.monthlyIncluded) + bonus,
    bonus,
    rps: plan.rps,
    maxKeys: plan.maxKeys,
    activeKeyCount: account.activeKeyCount,
    status: account.status,
    // capped at `included` with no overage until the payment goes through
    overdue: isOverdue(account),
    month: usage.month,
    // a paid subscription that began mid-month counts only what came after its baseline
    used:
      plan.family === 'free'
        ? usage.used
        : usedSince(usage.used, account.usageBaseline[usage.month]),
    // false when part of the count couldn't be read; the dashboard says the figure may be low
    complete: usage.complete
  };
});
