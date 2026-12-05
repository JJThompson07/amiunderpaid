// GET /api/developer/usage: the caller's plan and this month's usage against it.
import { readUsage } from '../../utils/api/metering';
import { bonusFor, getAccount, isOverdue, PLANS } from '../../utils/api/plans';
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
  // The month's count includes a plan that ended in it. Overage billed for it before this plan
  // started moves where this plan's overage starts by as much (reportUsage.ts only bills beyond
  // what's reported), so it counts as included here: the bar fills to where new overage begins,
  // and to where an overdue account is capped (checkQuota)
  const billedBefore =
    plan.family === 'free' ? 0 : Math.max(0, account.carriedOverage[usage.month] ?? 0);
  setResponseHeader(event, 'Cache-Control', 'no-store');
  return {
    plan: account.plan,
    family: plan.family,
    priceGbp: plan.priceGbp,
    included:
      plan.monthlyIncluded === null
        ? null
        : Math.max(0, paidFor ?? plan.monthlyIncluded) + bonus + billedBefore,
    bonus,
    rps: plan.rps,
    maxKeys: plan.maxKeys,
    activeKeyCount: account.activeKeyCount,
    status: account.status,
    // capped at `included` with no overage until the payment goes through
    overdue: isOverdue(account),
    month: usage.month,
    used: usage.used,
    // false when part of the count couldn't be read; the dashboard says the figure may be low
    complete: usage.complete
  };
});
