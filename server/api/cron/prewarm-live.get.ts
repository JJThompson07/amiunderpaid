// Nightly pre-warm of UK live searches (openspec reed-percentiles-and-geo-cascade, design D5).
// Triggered by Vercel Cron (vercel.json, 02:00 UTC) with CRON_SECRET, so it lives outside
// /api/admin/. Spends at most reedPrewarmCallBudget Reed calls and emails a summary every night,
// with the day's and month's Reed usage, so the budget can be tuned from real numbers.
import { Resend } from 'resend';
import { verifyCronSecret } from '../../utils/cronAuth';
import { prewarm } from '../../utils/prewarm';
import type { PrewarmStop, PrewarmSummary } from '../../utils/prewarm';
import { getReedUsage, prewarmCallBudget } from '../../utils/providerQuota';
import { redactCredentials } from '~~/shared/utils/sanitize';
import type { ReedUsage } from '../../utils/providerQuota';

const ALERT_EMAIL_TO = 'support@amiunderpaid.com';
const ALERT_EMAIL_FROM = 'alerts@amiunderpaid.com';

const STOP_REASONS: Record<PrewarmStop, string> = {
  done: 'every ranked search was checked',
  budget: 'the pre-warm call budget was spent',
  quota: 'the Reed daily or monthly budget refused',
  time: 'the 240s time limit was reached'
};

const summaryLines = (
  summary: PrewarmSummary,
  budget: number,
  usage: ReedUsage | null
): string[] => [
  `Ranked searches (UK, last 30 days): ${summary.ranked}`,
  `Refreshed: ${summary.refreshed}`,
  `Skipped as fresh for 24h+: ${summary.skippedFresh}`,
  `Failed: ${summary.failed}`,
  `Reed calls spent: ${summary.callsSpent} of ${budget}`,
  `Stopped because ${STOP_REASONS[summary.stopped]}.`,
  usage
    ? `Reed usage (${usage.docId}): today ${usage.today} of ${usage.dailyCap}, this month ${usage.month} of ${usage.monthlyCap} (reserve ${usage.reserve})`
    : 'Reed usage: could not be read.',
  ...(summary.failures.length ? ['', 'Failures:', ...summary.failures.map((f) => `- ${f}`)] : [])
];

export default defineEventHandler(async (event): Promise<PrewarmSummary> => {
  verifyCronSecret(event);
  const config = useRuntimeConfig();
  const budget = prewarmCallBudget(config);

  let summary: PrewarmSummary;
  try {
    summary = await prewarm(budget);
  } catch (error) {
    // a crash sends no summary, so say so rather than leave a quiet night
    const message = redactCredentials(error instanceof Error ? error.message : String(error));
    // eslint-disable-next-line no-console -- Vercel Cron only sees the status
    console.error('🚨 Live pre-warm crashed before completing:', message);
    if (config.resendApiKey) {
      await new Resend(config.resendApiKey).emails
        .send({
          from: ALERT_EMAIL_FROM,
          to: ALERT_EMAIL_TO,
          subject: '🚨 Live pre-warm crashed',
          text: `The nightly live pre-warm did not complete.\n\nError: ${message}`
        })
        .catch(() => undefined);
    }
    throw createError({ statusCode: 500, statusMessage: 'Pre-warm failed.' });
  }
  const usage = await getReedUsage().catch(() => null);
  const lines = summaryLines(summary, budget, usage);
  // eslint-disable-next-line no-console -- Vercel Cron only sees the status, so the outcome goes to the logs
  console.log(`Live pre-warm\n${lines.join('\n')}`);

  if (!config.resendApiKey) {
    // eslint-disable-next-line no-console
    console.error('🚨 No RESEND_API_KEY configured; live pre-warm summary was not emailed.');
    return summary;
  }
  try {
    await new Resend(config.resendApiKey).emails.send({
      from: ALERT_EMAIL_FROM,
      to: ALERT_EMAIL_TO,
      subject:
        summary.failed > 0
          ? `⚠️ Live pre-warm: ${summary.refreshed} refreshed, ${summary.failed} failed`
          : `Live pre-warm: ${summary.refreshed} refreshed, ${summary.callsSpent} Reed calls`,
      text: lines.join('\n')
    });
  } catch (emailError) {
    // eslint-disable-next-line no-console -- the pre-warm itself already ran
    console.error(
      'Failed to send live pre-warm summary email',
      redactCredentials(emailError instanceof Error ? emailError.message : String(emailError))
    );
  }
  return summary;
});
