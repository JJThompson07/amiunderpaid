// POST /api/account/salary-nudge/dismiss (openspec dashboard-history): hide the salary nudge that's
// due now, on every device, until the next trigger. The trigger is worked out on the server.
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { dismissSalaryNudge } from '../../../utils/consumer/salaryHistory';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'salaryNudgeDismiss');
  const { uid } = await requireConsumer(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return dismissSalaryNudge(uid);
});
