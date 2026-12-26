// GET /api/account/regions-ranking (openspec regions-ranking, Phase 9c): "Where your job goes
// furthest". Official figures only, from the salary, job group, places and take-home settings
// saved on the caller's account; it reads no query string, so a salary never travels in a URL.
// Not behind `requireSiteRequest` (§9.9) on the same accepted exception as /api/account/pay and
// /api/account/money-and-place: it needs a login, is rate-limited and never serves Reed data.
import {
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../utils/consumer/account';
import { getConsumerRegionsRanking } from '../../utils/consumer/regionsRanking';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'regionsRankingRead');
  const { uid } = await requireConsumer(event);
  const account = await getConsumerAccount(uid);
  if (!account) {
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  // one person's salary and places: never kept by a CDN or shared cache
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return getConsumerRegionsRanking(account);
});
