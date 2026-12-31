// PATCH /api/account/paths/dive/[id] (openspec paths-dive): picks the version ({ favouriteVersion })
// the plan page, the report and its PDF show.
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../../utils/consumer/account';
import { setPathDiveFavourite } from '../../../../utils/consumer/pathDive';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'pathsDiveRead');
  const { uid } = await requireConsumer(event);
  const body: unknown = await readBody(event).catch(() => null);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return setPathDiveFavourite(uid, getRouterParam(event, 'id'), body);
});
