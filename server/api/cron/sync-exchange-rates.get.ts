// Weekday exchange-rate refresh (openspec us-accounts-profile, exchange-rates spec): the ECB's euro
// reference rates for USD and GBP over the last 30 days, stored per day. Triggered by Vercel Cron
// (vercel.json, 16:00 UTC on weekdays, after the ECB's ~16:00 CET publication) with CRON_SECRET,
// so it lives outside /api/admin/. Lookups also fetch on demand, so a missed run only means the
// first conversion of the day does the fetch. A failure keeps the stored rates and emails support.
import { Resend } from 'resend';
import { verifyCronSecret } from '../../utils/cronAuth';
import { syncExchangeRates } from '../../utils/exchangeRates';
import { redactCredentials } from '~~/shared/utils/sanitize';

const ALERT_EMAIL_TO = 'support@amiunderpaid.com';
const ALERT_EMAIL_FROM = 'alerts@amiunderpaid.com';

const alertFailure = async (resendApiKey: string | undefined, message: string): Promise<void> => {
  if (!resendApiKey) {
    // eslint-disable-next-line no-console
    console.error('🚨 No RESEND_API_KEY configured; exchange rate sync failure was not emailed.');
    return;
  }
  try {
    await new Resend(resendApiKey).emails.send({
      from: ALERT_EMAIL_FROM,
      to: ALERT_EMAIL_TO,
      subject: '⚠️ Exchange rate sync failed',
      text: [
        'The daily ECB exchange rate sync failed; the stored rates are kept.',
        'Conversions fall back to a stored rate up to 7 days old, then fail with a 503.',
        '',
        message
      ].join('\n')
    });
  } catch (emailError) {
    // eslint-disable-next-line no-console
    console.error(
      'Failed to send exchange rate sync alert',
      redactCredentials(emailError instanceof Error ? emailError.message : String(emailError))
    );
  }
};

export default defineEventHandler(async (event) => {
  verifyCronSecret(event);
  try {
    return { status: 'ok' as const, ...(await syncExchangeRates()) };
  } catch (error) {
    const message = redactCredentials(error instanceof Error ? error.message : String(error));
    // Vercel Cron only sees the (200) status, so the failure has to be visible in the logs too
    // eslint-disable-next-line no-console
    console.error('🚨 Exchange rate sync failed', message);
    await alertFailure(useRuntimeConfig().resendApiKey as string | undefined, message);
    return { status: 'error' as const, error: message };
  }
});
