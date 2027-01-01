// GET /api/account/paths/compare/[id] (openspec paths-compare): one of their detailed comparison
// summaries, with every version, free to open again. Only their own: the id is read under their
// account.
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../../utils/consumer/account';
import { getPathCompare } from '../../../../utils/consumer/pathCompare';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'pathsCompareRead');
  const { uid } = await requireConsumer(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return getPathCompare(uid, getRouterParam(event, 'id'));
});
