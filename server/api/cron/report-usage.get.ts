// Hourly API overage reporting to Stripe (openspec api-keys-metering-billing, design D5).
// Triggered by Vercel Cron at :05 with CRON_SECRET. Emails only when something failed: it runs
// every hour, and a failed account is retried (exactly once, by identifier) on the next run.
import { Resend } from 'resend';
import { getStripe } from '../../utils/api/billing';
import { getRedis } from '../../utils/api/redis';
import { reportUsage } from '../../utils/api/reportUsage';
import type { UsageReportSummary } from '../../utils/api/reportUsage';
import { verifyCronSecret } from '../../utils/cronAuth';
import { useAdminFirestore } from '../../utils/firebase';

const ALERT_EMAIL_TO = 'support@amiunderpaid.com';
const ALERT_EMAIL_FROM = 'alerts@amiunderpaid.com';

const sendFailureEmail = async (
  resendApiKey: string | undefined,
  summary: UsageReportSummary
): Promise<void> => {
  if (!resendApiKey) {
    // eslint-disable-next-line no-console -- no email configured, so the log is the alert
    console.error('🚨 No RESEND_API_KEY configured; usage report failures were not emailed.');
    return;
  }
  const lines = summary.failures.map(
    (failure) => `- ${failure.uid} ${failure.month ?? ''}: ${failure.error}`
  );
  try {
    await new Resend(resendApiKey).emails.send({
      from: ALERT_EMAIL_FROM,
      to: ALERT_EMAIL_TO,
      subject: `⚠️ API usage report: ${summary.failures.length} failure(s)`,
      text: [
        `Usage report for ${summary.months.join(', ')}: ${summary.sent} sent, ${summary.accounts} accounts.`,
        'Failed accounts are retried on the next hourly run.',
        '',
        ...lines
      ].join('\n')
    });
  } catch (error) {
    // eslint-disable-next-line no-console -- a failed alert must still be visible
    console.error(
      'Usage report alert email failed:',
      error instanceof Error ? error.name : 'error'
    );
  }
};

export default defineEventHandler(async (event) => {
  verifyCronSecret(event);
  const summary = await reportUsage({
    db: useAdminFirestore(),
    redis: getRedis(),
    stripe: getStripe(),
    now: Date.now()
  });
  if (summary.failures.length > 0) {
    // Vercel Cron only sees the (200) status, so failures have to be visible in the logs too
    // eslint-disable-next-line no-console
    console.error(
      `🚨 API usage report had ${summary.failures.length} failure(s)`,
      summary.failures
    );
    await sendFailureEmail(useRuntimeConfig().resendApiKey as string | undefined, summary);
  }
  return summary;
});
