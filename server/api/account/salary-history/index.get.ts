// GET /api/account/salary-history (openspec dashboard-history): the caller's dated salary entries,
// newest first, and their nudge dismissal. Adds the first entry for an account that saved a
// salary before 4b.
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { getSalaryHistory } from '../../../utils/consumer/salaryHistory';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'salaryHistoryRead');
  const { uid } = await requireConsumer(event);
  // one person's salaries: never kept by a CDN or shared cache
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return getSalaryHistory(uid);
});
