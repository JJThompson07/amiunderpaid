// GET /api/account/paths/dive/[id] (openspec paths-dive): one of their plans, with every version
// (at most three) and the rewrites left. Only their own: the id is read under their account.
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../../utils/consumer/account';
import { getPathDive } from '../../../../utils/consumer/pathDive';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'pathsDiveRead');
  const { uid } = await requireConsumer(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return getPathDive(uid, getRouterParam(event, 'id'));
});
