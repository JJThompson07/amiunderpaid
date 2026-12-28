// GET /api/account/other-roles (openspec other-roles, Phase 6a+): the dashboard's "Other roles for
// you" card. Job titles from the groups the saved job links to, with official pay only, all from
// the caller's account; it reads no query string and calls no live job board, so, like
// `GET /api/account/pay`, it isn't behind `requireSiteRequest` (CODE_STANDARDS §9.9): it needs a
// login, is rate-limited and serves no Reed data.
import {
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../utils/consumer/account';
import { getConsumerOtherRoles } from '../../utils/consumer/otherRoles';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'otherRolesRead');
  const { uid } = await requireConsumer(event);
  const account = await getConsumerAccount(uid);
  if (!account) {
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  // compared with one person's salary: never kept by a CDN or shared cache
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return getConsumerOtherRoles(uid, account);
});
