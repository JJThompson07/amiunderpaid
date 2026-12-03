// Daily ONS + BLS industry earnings check (openspec remove-adzuna-official-industry-trends, design
// D3). Triggered by Vercel Cron (vercel.json, 06:00 UTC) with CRON_SECRET, so it lives outside
// /api/admin/. Most days neither source has a new month and the run only touches the meta docs;
// the admin page runs the same sync through /api/admin/sync-trends.
import { Resend } from 'resend';
import { verifyCronSecret } from '../../utils/cronAuth';
import { runIndustryTrendsSync } from '../../utils/industryTrendsSync';
import { redactCredentials } from '~~/shared/utils/sanitize';
import type { IndustryTrendsSyncSummary, SourceResult } from '../../utils/industryTrendsSync';

const ALERT_EMAIL_TO = 'support@amiunderpaid.com';
const ALERT_EMAIL_FROM = 'alerts@amiunderpaid.com';

const LABELS = { gb: 'UK (ONS AWE)', us: 'US (BLS CES)' } as const;

const describeResult = (result: SourceResult): string => {
  if (result.status === 'error') {
    return `- ${LABELS[result.country]}: FAILED, last good data kept. ${result.error}`;
  }
  return result.skipped
    ? `- ${LABELS[result.country]}: no new month (latest ${result.latestMonth})`
    : `- ${LABELS[result.country]}: updated to ${result.latestMonth} (${result.industryCount} industries)`;
};

// Only when something changed: a source wrote a new month or failed. A quiet day sends nothing,
// so the daily schedule doesn't become daily noise.
const sendSummaryEmail = async (
  resendApiKey: string | undefined,
  summary: IndustryTrendsSyncSummary
): Promise<void> => {
  if (!resendApiKey) {
    // eslint-disable-next-line no-console
    console.error('🚨 No RESEND_API_KEY configured; industry-trends sync summary was not emailed.');
    return;
  }
  const subject =
    summary.failed > 0
      ? `⚠️ Industry trends sync: ${summary.failed} of ${summary.results.length} sources failed`
      : 'Industry trends sync: new data';

  try {
    await new Resend(resendApiKey).emails.send({
      from: ALERT_EMAIL_FROM,
      to: ALERT_EMAIL_TO,
      subject,
      text: [
        'Daily industry-trends sync completed.',
        '',
        ...summary.results.map(describeResult)
      ].join('\n')
    });
  } catch (emailError) {
    // eslint-disable-next-line no-console -- the sync itself succeeded or failed on its own
    console.error(
      'Failed to send industry-trends sync summary email',
      redactCredentials(emailError instanceof Error ? emailError.message : String(emailError))
    );
  }
};

export default defineEventHandler(async (event): Promise<IndustryTrendsSyncSummary> => {
  verifyCronSecret(event);
  const config = useRuntimeConfig();

  const summary = await runIndustryTrendsSync({ force: false });
  const outcome = summary.results.map(describeResult).join('\n');
  if (summary.failed > 0) {
    // Vercel Cron only sees the (200) status, so the failure has to be visible in the logs too
    // eslint-disable-next-line no-console
    console.error(`🚨 Industry trends sync had ${summary.failed} failure(s)\n${outcome}`);
  } else {
    // eslint-disable-next-line no-console
    console.log(`Industry trends sync\n${outcome}`);
  }

  if (summary.wrote || summary.failed > 0) {
    await sendSummaryEmail(config.resendApiKey, summary);
  }
  return summary;
});
