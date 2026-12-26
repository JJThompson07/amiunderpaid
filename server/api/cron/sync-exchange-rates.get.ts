// Weekday exchange-rate refresh (openspec us-accounts-profile, exchange-rates spec): the ECB's euro
// reference rates for USD and GBP over the last 30 days, stored per day. Triggered by Vercel Cron
// (vercel.json, 16:00 UTC on weekdays, after the ECB's ~16:00 CET publication) with CRON_SECRET,
// so it lives outside /api/admin/. Lookups also fetch on demand, so a missed run only means the
// first conversion of the day does the fetch. A failure keeps the stored rates and emails support.
import { verifyCronSecret } from '../../utils/cronAuth';
import { redactCredentials } from '~~/shared/utils/sanitize';
import { supportAlert } from '../../utils/supportAlert';
import { syncExchangeRates } from '../../utils/exchangeRates';

export default defineEventHandler(async (event) => {
  verifyCronSecret(event);
  try {
    return { status: 'ok' as const, ...(await syncExchangeRates()) };
  } catch (error) {
    const message = redactCredentials(error instanceof Error ? error.message : String(error));
    // Vercel Cron only sees the (200) status, so the failure has to be visible in the logs too
    // eslint-disable-next-line no-console
    console.error('🚨 Exchange rate sync failed', message);
    await supportAlert(useRuntimeConfig().resendApiKey as string | undefined)(
      '⚠️ Exchange rate sync failed',
      [
        'The daily ECB exchange rate sync failed; the stored rates are kept.',
        'Conversions fall back to a stored rate up to 7 days old, then fail with a 503.',
        '',
        message
      ].join('\n')
    );
    return { status: 'error' as const, error: message };
  }
});
