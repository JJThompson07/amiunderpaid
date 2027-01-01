// PATCH /api/account/paths/compare/[id] (openspec paths-compare): picks the version
// ({ favouriteVersion }) the comparison panel and the report show.
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../../utils/consumer/account';
import { setPathCompareFavourite } from '../../../../utils/consumer/pathCompare';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'pathsCompareRead');
  const { uid } = await requireConsumer(event);
  const body: unknown = await readBody(event).catch(() => null);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return setPathCompareFavourite(uid, getRouterParam(event, 'id'), body);
});
