// POST /api/account/salary-history (openspec dashboard-history): the dashboard nudge's "Save"
// (`{ action: 'save', salary }`) and "It hasn't changed" (`{ action: 'unchanged' }`). Each adds a
// dated entry and ends any dismissal. The profile it answers carries the chosen path, as
// `GET /api/account` does, since the dashboard replaces its profile with it (openspec paths-unlock).
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { parseSalaryHistoryWriteRequest } from '../../../../shared/utils/salaryHistory';
import { getDashboardChosenPath } from '../../../utils/consumer/paths';
import { recordSalaryFromNudge } from '../../../utils/consumer/salaryHistory';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'salaryHistoryWrite');
  const { uid } = await requireConsumer(event);
  const request = parseSalaryHistoryWriteRequest(await readBody(event).catch(() => null));
  if (!request) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Enter a valid annual salary.',
      data: { reason: 'invalid-salary' }
    });
  }
  const result = await recordSalaryFromNudge(uid, request);
  setResponseStatus(event, 201);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return {
    ...result,
    profile: { ...result.profile, chosenPath: await getDashboardChosenPath(result.profile) }
  };
});
