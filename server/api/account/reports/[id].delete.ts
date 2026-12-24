// DELETE /api/account/reports/[id] (openspec report-framework): the report, every version and its
// public link. The career profile and its scores stay; credits spent don't come back.
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { deleteConsumerReport } from '../../../utils/reports/store';

export default defineConsumerHandler(async (event): Promise<{ deleted: true }> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'reportDelete');
  const { uid } = await requireConsumer(event);
  await deleteConsumerReport(uid, getRouterParam(event, 'id') ?? '');
  return { deleted: true };
});
