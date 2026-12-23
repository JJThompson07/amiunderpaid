// GET /api/account/reports (openspec report-framework): the caller's reports, newest first. Makes
// the CV score report once for an account scored before 5c.
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { listConsumerReports } from '../../../utils/reports/store';
import type { ReportListItem } from '../../../../shared/utils/reports';

export default defineConsumerHandler(async (event): Promise<{ reports: ReportListItem[] }> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'reportList');
  const { uid } = await requireConsumer(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return { reports: await listConsumerReports(uid) };
});
