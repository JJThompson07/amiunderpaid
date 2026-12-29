// GET /api/account/paths (openspec define-your-path, Phase 6b): the Define Your Path page. The
// saved job's five strongest routes, stored at import, with official pay only, all from the
// caller's account; it reads no query string and calls no live job board, so, like
// `GET /api/account/other-roles`, it isn't behind `requireSiteRequest` (CODE_STANDARDS §9.9): it
// needs a login, is rate-limited and serves no Reed data. Locked routes never leave the server.
import {
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../utils/consumer/account';
import { getConsumerPaths } from '../../utils/consumer/paths';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'pathsRead');
  const { uid } = await requireConsumer(event);
  const account = await getConsumerAccount(uid);
  if (!account) {
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  // compared with one person's salary: never kept by a CDN or shared cache
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return getConsumerPaths(account);
});
