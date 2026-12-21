// GET /api/account/pay (openspec dashboard, design §1): the dashboard's "Your pay" card. Official
// figures only, from the salary, job group and area saved on the caller's account; it reads no
// query string, so a salary never travels in a URL. Not behind `requireSiteRequest` (§9.9) by an
// accepted exception: it needs a login, is rate-limited and never serves Reed data.
import {
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../utils/consumer/account';
import { getConsumerPaySummary } from '../../utils/consumer/pay';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'payRead');
  const { uid } = await requireConsumer(event);
  const account = await getConsumerAccount(uid);
  if (!account) {
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  // one person's salary: never kept by a CDN or shared cache
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return getConsumerPaySummary(event, account);
});
