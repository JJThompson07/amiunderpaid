// Monthly CPIH + private rents + house prices refresh (openspec uk-geo-economics-ingestion,
// design D4; amiunderpaid-seo-funnel, design D1). Triggered
// by Vercel Cron (vercel.json, the 20th, after ONS's mid-month releases) with CRON_SECRET, so it
// lives outside /api/admin/. The admin page runs the same sync through
// /api/admin/sync-economics.
import { Resend } from 'resend';
import { verifyCronSecret } from '../../utils/cronAuth';
import { runEconomicsSync } from '../../utils/economicsSync';
import { redactCredentials } from '~~/shared/utils/sanitize';
import type { EconomicsSyncSummary } from '../../utils/economicsSync';

const ALERT_EMAIL_TO = 'support@amiunderpaid.com';
const ALERT_EMAIL_FROM = 'alerts@amiunderpaid.com';

const LABELS = { cpih: 'CPIH', rents: 'Private rents', 'house-prices': 'House prices' } as const;

// Emails every run, success or failure: this is the only unattended run, so a missing email is
// itself the signal that the cron didn't run
const sendSummaryEmail = async (
  resendApiKey: string | undefined,
  summary: EconomicsSyncSummary
): Promise<void> => {
  if (!resendApiKey) {
    // eslint-disable-next-line no-console
    console.error('🚨 No RESEND_API_KEY configured; economics sync summary was not emailed.');
    return;
  }

  const lines = summary.results.map((result) =>
    result.status === 'ok'
      ? `- ${LABELS[result.source]}: updated to ${result.month} (${result.count} ${result.source === 'cpih' ? 'months' : 'areas'})`
      : `- ${LABELS[result.source]}: FAILED, last good data kept. ${result.error}`
  );
  const subject =
    summary.failed > 0
      ? `⚠️ Economics sync: ${summary.failed} of ${summary.results.length} sources failed`
      : 'Economics sync: all sources updated';

  try {
    await new Resend(resendApiKey).emails.send({
      from: ALERT_EMAIL_FROM,
      to: ALERT_EMAIL_TO,
      subject,
      text: ['Monthly economics sync completed.', '', ...lines].join('\n')
    });
  } catch (emailError) {
    // eslint-disable-next-line no-console
    console.error(
      'Failed to send economics sync summary email',
      redactCredentials(emailError instanceof Error ? emailError.message : String(emailError))
    );
  }
};

export default defineEventHandler(async (event) => {
  verifyCronSecret(event);
  const config = useRuntimeConfig();

  const summary = await runEconomicsSync();
  if (summary.failed > 0) {
    // Vercel Cron only sees the (200) status, so the failure has to be visible in the logs too
    // eslint-disable-next-line no-console
    console.error(
      `🚨 Economics sync had ${summary.failed} failure(s)`,
      summary.results.filter((result) => result.status === 'error')
    );
  }
  await sendSummaryEmail(config.resendApiKey, summary);
  return summary;
});
