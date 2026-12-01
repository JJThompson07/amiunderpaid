// GET /api/developer/usage: the caller's plan and this month's usage against it.
import { readUsage } from '../../utils/api/metering';
import { getAccount, PLANS } from '../../utils/api/plans';
import { defineDeveloperHandler, requireDeveloper } from '../../utils/api/developer';

export default defineDeveloperHandler(async (event) => {
  const { uid } = await requireDeveloper(event);
  const account = await getAccount(uid, { fresh: true });
  if (!account) {
    throw createError({ statusCode: 404, statusMessage: 'No developer account found.' });
  }
  const plan = PLANS[account.plan];
  const usage = await readUsage(uid);
  setResponseHeader(event, 'Cache-Control', 'no-store');
  return {
    plan: account.plan,
    family: plan.family,
    priceGbp: plan.priceGbp,
    included: plan.monthlyIncluded,
    rps: plan.rps,
    maxKeys: plan.maxKeys,
    activeKeyCount: account.activeKeyCount,
    status: account.status,
    month: usage.month,
    used: usage.used,
    // false when part of the count couldn't be read; the dashboard says the figure may be low
    complete: usage.complete
  };
});
