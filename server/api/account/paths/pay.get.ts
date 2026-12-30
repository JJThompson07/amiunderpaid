// GET /api/account/paths/pay?socs=2133,2135 (openspec paths-unlock): official typical pay where
// the caller works for jobs on their unlocked tree that came into view, so the page never prices
// the whole tree at once (CODE_STANDARDS §7). Only jobs on the caller's own tree: the query picks
// which of them, not the area, so like `GET /api/account/paths` it needs no `requireSiteRequest`.
import {
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { getConsumerPathPays } from '../../../utils/consumer/paths';

/** More than any tree holds (about 140 jobs). */
const MAX_SOCS = 200;

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'pathsRead');
  const { uid } = await requireConsumer(event);
  const raw = getQuery(event).socs;
  const socs = typeof raw === 'string' ? raw.split(',').filter(Boolean) : [];
  if (socs.length === 0 || socs.length > MAX_SOCS) {
    throw createError({ statusCode: 400, statusMessage: 'Choose jobs from your paths.' });
  }
  const account = await getConsumerAccount(uid);
  if (!account) {
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return getConsumerPathPays(account, socs);
});
