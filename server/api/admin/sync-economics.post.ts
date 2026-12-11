// Runs the monthly CPIH + private rents + house prices sync on demand from the admin actions page, the same as
// the cron (openspec uk-geo-economics-ingestion, task 6.6). Each source reports its own outcome.
import { runEconomicsSync } from '../../utils/economicsSync';

export default defineEventHandler(async (event) => {
  await verifyAdmin(event);
  return await runEconomicsSync();
});
