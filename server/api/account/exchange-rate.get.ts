// GET /api/account/exchange-rate (openspec us-accounts-profile, exchange-rates spec): today's
// dollars-per-pound rate, worked out from the ECB's euro reference rates, for the profile form's
// conversion preview. Only for signed-in users with US accounts on. Not behind
// `requireSiteRequest` (§9.9): it needs a login, is rate-limited, and serves one public rate (no
// Reed data, no benchmark).
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled,
  requireUsAccountsEnabled
} from '../../utils/consumer/account';
import { getLatestExchangeRate } from '../../utils/exchangeRates';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  requireUsAccountsEnabled();
  await limitConsumerByIp(event, 'exchangeRateRead');
  await requireConsumer(event);
  const rate = await getLatestExchangeRate();
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return { source: 'ECB' as const, usdPerGbp: rate.usdPerGbp, date: rate.date };
});
