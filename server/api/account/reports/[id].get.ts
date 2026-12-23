// GET /api/account/reports/[id] (openspec report-framework): one of the caller's reports in full.
// The CV score report resolves the latest score from the career profile versions.
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { getConsumerReport } from '../../../utils/reports/store';
import type { ReportDetailResponse } from '../../../../shared/utils/reports';

export default defineConsumerHandler(async (event): Promise<ReportDetailResponse> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'reportList');
  const { uid } = await requireConsumer(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return getConsumerReport(uid, getRouterParam(event, 'id') ?? '');
});
