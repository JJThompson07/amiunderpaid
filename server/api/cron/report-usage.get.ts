// Hourly API overage reporting to Stripe (openspec api-keys-metering-billing, design D5).
// Triggered by Vercel Cron at :05 with CRON_SECRET. Emails only when something failed: it runs
// every hour, and a failed account is retried (exactly once, by identifier) on the next run.
import { getStripe } from '../../utils/api/billing';
import { getRedis } from '../../utils/api/redis';
import { reportUsage } from '../../utils/api/reportUsage';
import type { UsageReportSummary } from '../../utils/api/reportUsage';
import { verifyCronSecret } from '../../utils/cronAuth';
import { useAdminFirestore } from '../../utils/firebase';
import { supportAlert } from '../../utils/supportAlert';

const sendFailureEmail = (
  resendApiKey: string | undefined,
  summary: UsageReportSummary
): Promise<void> =>
  supportAlert(resendApiKey)(
    `⚠️ API usage report: ${summary.failures.length} failure(s)`,
    [
      `Usage report for ${summary.months.join(', ')}: ${summary.sent} sent, ${summary.accounts} accounts.`,
      'Failed accounts are retried on the next hourly run.',
      '',
      ...summary.failures.map(
        (failure) => `- ${failure.uid} ${failure.month ?? ''}: ${failure.error}`
      )
    ].join('\n')
  );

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
