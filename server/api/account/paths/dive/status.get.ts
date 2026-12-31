// GET /api/account/paths/dive/status (openspec paths-dive): the toast's one read, the account's
// dive job, with one stuck past its limit failed (and never charged) on the way.
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../../utils/consumer/account';
import { getPathDiveStatus } from '../../../../utils/consumer/pathDive';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'pathsDiveStatus');
  const { uid } = await requireConsumer(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return getPathDiveStatus(uid);
});
