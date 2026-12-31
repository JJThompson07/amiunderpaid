// GET /api/account/reports/[id]/pdf?style=bold|light&includePast=1 (openspec report-framework, design 3):
// the report as a two-page A4 PDF, made on request and never stored. The style defaults to the
// one saved on the account; the name is the PDF name, else the display name. Words, dates and pay
// follow the report's country (openspec paths-gaps-and-report): en-GB in London time for the UK,
// en-US in New York time for the US.
import {
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../../utils/consumer/account';
import { getConsumerReport } from '../../../../utils/reports/store';
import {
  type ConsumerCountry,
  defaultCurrencyForCountry
} from '../../../../../shared/utils/consumerAccount';
import { formatCurrency } from '../../../../../shared/utils/exchangeRate';
import { isReportStyle } from '../../../../../shared/utils/reports';
import { renderReportPdf } from '../../../../utils/reports/pdf';
import { serverTranslateFor } from '../../../../utils/reports/translate';

const DATES: Record<ConsumerCountry, Intl.DateTimeFormat> = {
  uk: new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/London'
  }),
  usa: new Intl.DateTimeFormat('en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'America/New_York'
  })
};

// a damaged doc's date comes back as '', and Intl throws on an invalid date
const dateFormatter =
  (country: ConsumerCountry) =>
  (iso: string): string => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? '' : DATES[country].format(date);
  };

export default defineConsumerHandler(async (event): Promise<Uint8Array> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'reportPdf');
  const { uid } = await requireConsumer(event);
  await limitConsumerByUser(event, uid, 'reportPdf');
  const query = getQuery(event);
  if (query.style !== undefined && !isReportStyle(query.style)) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid report style.',
      data: { reason: 'invalid-report-style' }
    });
  }
  const account = await getConsumerAccount(uid);
  const detail = await getConsumerReport(uid, getRouterParam(event, 'id') ?? '');
  const now = new Date();
  // a path report is in its tree's country; anything else in the account's
  const country: ConsumerCountry =
    detail.kind === 'define_your_path' ? detail.country : (account?.country ?? 'uk');
  const currency =
    detail.kind === 'define_your_path' ? detail.currency : defaultCurrencyForCountry(country);
  const t = serverTranslateFor(country);
  const formatDate = dateFormatter(country);
  const bytes = await renderReportPdf(
    detail,
    {
      style: isReportStyle(query.style) ? query.style : (account?.reportStyle ?? 'bold'),
      includePast: query.includePast === '1' || query.includePast === 'true',
      name: account?.pdfName ?? account?.displayName ?? null,
      date: formatDate(now.toISOString()),
      formatDate,
      formatPay: (amount) => formatCurrency(amount, currency)
    },
    t
  );
  const filenameKey =
    detail.kind === 'define_your_path'
      ? 'account.reports.path.pdf.filename'
      : 'account.reports.pdf.filename';
  const filename = `${t(filenameKey)}-${now.toISOString().slice(0, 10)}.pdf`;
  setResponseHeader(event, 'Content-Type', 'application/pdf');
  setResponseHeader(event, 'Content-Disposition', `attachment; filename="${filename}"`);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  setResponseHeader(event, 'X-Content-Type-Options', 'nosniff');
  return bytes;
});
