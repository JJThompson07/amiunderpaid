// POST /api/account/paths/dive/dismiss (openspec paths-dive): a finished dive's toast was opened or
// closed, so it doesn't come back on the next page. A job still writing is left alone.
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../../utils/consumer/account';
import { dismissPathDiveJob } from '../../../../utils/consumer/pathDive';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'pathsDiveStatus');
  const { uid } = await requireConsumer(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return dismissPathDiveJob(uid);
});
