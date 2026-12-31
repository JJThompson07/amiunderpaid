// GET /api/account/paths/keep-going?soc=2133 (openspec paths-gaps-and-report): Keep going from a
// path's end job, its own stored top paths priced where the caller works, for a caller whose job
// group is unlocked. The query picks a job, never an area, and the figures are official ones
// with no job board behind them, so like `GET /api/account/paths` it needs no `requireSiteRequest`.
import {
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { getConsumerPathKeepGoing } from '../../../utils/consumer/paths';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'pathsRead');
  const { uid } = await requireConsumer(event);
  const soc = getQuery(event).soc;
  if (typeof soc !== 'string' || !soc) {
    throw createError({ statusCode: 400, statusMessage: 'Choose a job from your paths.' });
  }
  const account = await getConsumerAccount(uid);
  if (!account) {
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return getConsumerPathKeepGoing(account, soc);
});
