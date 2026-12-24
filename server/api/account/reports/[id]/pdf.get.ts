// GET /api/account/reports/[id]/pdf?style=bold|light&includePast=1 (openspec report-framework, design 3):
// the report as a two-page A4 PDF, made on request and never stored. The style defaults to the
// one saved on the account; the name is the PDF name, else the display name.
import {
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../../utils/consumer/account';
import { getConsumerReport } from '../../../../utils/reports/store';
import { isReportStyle } from '../../../../../shared/utils/reports';
import { renderReportPdf } from '../../../../utils/reports/pdf';
import { serverTranslate } from '../../../../utils/reports/translate';

const DATE = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Europe/London'
});

// a damaged doc's date comes back as '', and Intl throws on an invalid date
const formatDate = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : DATE.format(date);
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
  const bytes = await renderReportPdf(
    detail,
    {
      style: isReportStyle(query.style) ? query.style : (account?.reportStyle ?? 'bold'),
      includePast: query.includePast === '1' || query.includePast === 'true',
      name: account?.pdfName ?? account?.displayName ?? null,
      date: formatDate(now.toISOString()),
      formatDate
    },
    serverTranslate
  );
  const filename = `${serverTranslate('account.reports.pdf.filename')}-${now.toISOString().slice(0, 10)}.pdf`;
  setResponseHeader(event, 'Content-Type', 'application/pdf');
  setResponseHeader(event, 'Content-Disposition', `attachment; filename="${filename}"`);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  setResponseHeader(event, 'X-Content-Type-Options', 'nosniff');
  return bytes;
});
