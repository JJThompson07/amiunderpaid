// PATCH /api/account/reports/[id] (openspec report-framework): the public link on or off, "Show my
// name", the favourite version, and which version a paid report's link shows.
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { updateConsumerReportSharing } from '../../../utils/reports/store';
import { parseReportSharingPatch } from '../../../../shared/utils/reports';
import type { ReportSharing } from '../../../../shared/utils/reports';

export default defineConsumerHandler(
  async (event): Promise<ReportSharing & { favouriteVersion: number }> => {
    requireConsumerAccountsEnabled();
    await limitConsumerByIp(event, 'reportUpdate');
    const { uid } = await requireConsumer(event);
    const patch = parseReportSharingPatch(await readBody(event).catch(() => null));
    if (!patch) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid report change.' });
    }
    setResponseHeader(event, 'Cache-Control', 'private, no-store');
    return updateConsumerReportSharing(uid, getRouterParam(event, 'id') ?? '', patch);
  }
);
