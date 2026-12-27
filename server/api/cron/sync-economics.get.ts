// Monthly CPIH + private rents + house prices refresh (openspec uk-geo-economics-ingestion,
// design D4; amiunderpaid-seo-funnel, design D1), plus US rent, home values and division CPI
// (openspec us-take-home-living). Triggered
// by Vercel Cron (vercel.json, the 20th, after ONS's mid-month releases) with CRON_SECRET, so it
// lives outside /api/admin/. The admin page runs the same sync through
// /api/admin/sync-economics.
import { runEconomicsSync } from '../../utils/economicsSync';
import { supportAlert } from '../../utils/supportAlert';
import { verifyCronSecret } from '../../utils/cronAuth';
import type { EconomicsSource, EconomicsSyncSummary } from '../../utils/economicsSync';

const LABELS: Record<EconomicsSource, string> = {
  cpih: 'CPIH',
  rents: 'Private rents',
  'house-prices': 'House prices',
  'us-housing': 'US rent and home values (Census ACS)',
  'us-cpi': 'US inflation (BLS CPI divisions)'
};

const UNITS: Record<EconomicsSource, string> = {
  cpih: 'months',
  rents: 'areas',
  'house-prices': 'areas',
  'us-housing': 'states',
  'us-cpi': 'divisions'
};

// Emails every run, success or failure: this is the only unattended run, so a missing email is
// itself the signal that the cron didn't run. supportAlert checks Resend's `{ error }` and logs
// (redacted) instead when there's no key or sending fails.
const sendSummaryEmail = async (
  resendApiKey: string | undefined,
  summary: EconomicsSyncSummary
): Promise<void> => {
  const lines = summary.results.map((result) =>
    result.status === 'ok'
      ? `- ${LABELS[result.source]}: updated to ${result.month} (${result.count} ${UNITS[result.source]})`
      : `- ${LABELS[result.source]}: FAILED, last good data kept. ${result.error}`
  );
  const subject =
    summary.failed > 0
      ? `⚠️ Economics sync: ${summary.failed} of ${summary.results.length} sources failed`
      : 'Economics sync: all sources updated';
  await supportAlert(resendApiKey)(
    subject,
    ['Monthly economics sync completed.', '', ...lines].join('\n')
  );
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
