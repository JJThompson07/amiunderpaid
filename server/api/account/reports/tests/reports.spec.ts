import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

// --- h3 globals over a fake event ---------------------------------------------------------------
type FakeEvent = {
  headers: Record<string, string>;
  query: Record<string, unknown>;
  params: Record<string, string>;
  body: unknown;
};
const fakeEvent = (
  params: Record<string, string> = {},
  { body = {}, query = {} }: { body?: unknown; query?: Record<string, unknown> } = {}
): FakeEvent => ({ headers: {}, query, params, body });
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

let enabled: unknown = true;
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
vi.stubGlobal('setResponseHeader', (e: FakeEvent, name: string, value: string) => {
  e.headers[name] = value;
});
vi.stubGlobal('getQuery', (e: FakeEvent) => e.query);
vi.stubGlobal('getRouterParam', (e: FakeEvent, name: string) => e.params[name]);
vi.stubGlobal('readBody', async (e: FakeEvent) => {
  if (e.body instanceof Error) {
    throw e.body;
  }
  return e.body;
});
vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

// --- collaborators: the real switch check and parsing, the store faked --------------------------
const requireConsumer = vi.fn();
const limitConsumerByIp = vi.fn();
const limitConsumerByUser = vi.fn();
const getConsumerAccount = vi.fn();
vi.mock('../../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  defineConsumerHandler: <T>(fn: T): T => fn,
  getConsumerAccount,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer
}));
const listConsumerReports = vi.fn();
const getConsumerReport = vi.fn();
const updateConsumerReportSharing = vi.fn();
const deleteConsumerReport = vi.fn();
vi.mock('../../../../utils/reports/store', () => ({
  deleteConsumerReport,
  getConsumerReport,
  listConsumerReports,
  updateConsumerReportSharing
}));
const renderReportPdf = vi.fn();
vi.mock('../../../../utils/reports/pdf', () => ({ renderReportPdf }));
vi.mock('../../../../utils/firebase', () => ({ useAdminFirestore: vi.fn() }));

type Handler = { default: (e: H3Event) => Promise<unknown> };
const list = ((await import('../index.get')) as Handler).default;
const read = ((await import('../[id].get')) as Handler).default;
const patch = ((await import('../[id].patch')) as Handler).default;
const remove = ((await import('../[id].delete')) as Handler).default;
const pdf = ((await import('../[id]/pdf.get')) as Handler).default;

const PDF = new Uint8Array([37, 80, 68, 70]);
const DETAIL = { kind: 'cv_score', report: { id: 'cv_score', toolId: 'cv_score' } };

beforeEach(() => {
  vi.clearAllMocks();
  enabled = true;
  requireConsumer.mockResolvedValue({ uid: 'u1' });
  getConsumerAccount.mockResolvedValue({
    uid: 'u1',
    displayName: 'Sam',
    pdfName: null,
    reportStyle: 'light'
  });
  listConsumerReports.mockResolvedValue([{ id: 'cv_score' }]);
  getConsumerReport.mockResolvedValue(DETAIL);
  updateConsumerReportSharing.mockResolvedValue({ enabled: true, favouriteVersion: 1 });
  deleteConsumerReport.mockResolvedValue(undefined);
  renderReportPdf.mockResolvedValue(PDF);
});

describe.each<[string, () => Promise<unknown>]>([
  ['list', (): Promise<unknown> => list(asEvent(fakeEvent()))],
  ['read', (): Promise<unknown> => read(asEvent(fakeEvent({ id: 'cv_score' })))],
  [
    'patch',
    (): Promise<unknown> =>
      patch(asEvent(fakeEvent({ id: 'cv_score' }, { body: { showName: true } })))
  ],
  ['delete', (): Promise<unknown> => remove(asEvent(fakeEvent({ id: 'cv_score' })))],
  ['pdf', (): Promise<unknown> => pdf(asEvent(fakeEvent({ id: 'cv_score' })))]
])('%s', (_name, call) => {
  it('answers 404 with the switch off, before any limit or auth', async () => {
    enabled = false;
    await expect(call()).rejects.toMatchObject({ statusCode: 404 });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
    expect(requireConsumer).not.toHaveBeenCalled();
  });

  it('refuses a caller who is not signed in', async () => {
    requireConsumer.mockRejectedValue(Object.assign(new Error('x'), { statusCode: 401 }));
    await expect(call()).rejects.toMatchObject({ statusCode: 401 });
  });
});

describe('GET /api/account/reports', () => {
  it("lists the caller's reports, never cached", async () => {
    const event = fakeEvent();
    await expect(list(asEvent(event))).resolves.toEqual({ reports: [{ id: 'cv_score' }] });
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'reportList');
    expect(listConsumerReports).toHaveBeenCalledWith('u1');
    expect(event.headers['Cache-Control']).toBe('private, no-store');
  });
});

describe('GET /api/account/reports/[id]', () => {
  it('reads one report by id, never cached', async () => {
    const event = fakeEvent({ id: 'cv_score' });
    await expect(read(asEvent(event))).resolves.toEqual(DETAIL);
    expect(getConsumerReport).toHaveBeenCalledWith('u1', 'cv_score');
    expect(event.headers['Cache-Control']).toBe('private, no-store');
  });

  it('passes an empty id to the store when the route has none', async () => {
    await read(asEvent(fakeEvent()));
    expect(getConsumerReport).toHaveBeenCalledWith('u1', '');
  });
});

describe('PATCH /api/account/reports/[id]', () => {
  it('applies a valid sharing change', async () => {
    const event = fakeEvent({ id: 'cv_score' }, { body: { publicEnabled: true } });
    await expect(patch(asEvent(event))).resolves.toEqual({ enabled: true, favouriteVersion: 1 });
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'reportUpdate');
    expect(updateConsumerReportSharing).toHaveBeenCalledWith('u1', 'cv_score', {
      publicEnabled: true
    });
  });

  it('passes an empty id to the store when the route has none', async () => {
    await patch(asEvent(fakeEvent({}, { body: { showName: false } })));
    expect(updateConsumerReportSharing).toHaveBeenCalledWith('u1', '', { showName: false });
  });

  it.each([[{ publicEnabled: 'yes' }], [{}], [null], [new Error('bad json')]])(
    'refuses %j with an opaque 400',
    async (body) => {
      await expect(patch(asEvent(fakeEvent({ id: 'cv_score' }, { body })))).rejects.toMatchObject({
        statusCode: 400,
        statusMessage: 'Invalid report change.'
      });
      expect(updateConsumerReportSharing).not.toHaveBeenCalled();
    }
  );
});

describe('DELETE /api/account/reports/[id]', () => {
  it('deletes the report', async () => {
    await expect(remove(asEvent(fakeEvent({ id: 'r1' })))).resolves.toEqual({ deleted: true });
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'reportDelete');
    expect(deleteConsumerReport).toHaveBeenCalledWith('u1', 'r1');
  });
  it('passes an empty id to the store when the route has none', async () => {
    await remove(asEvent(fakeEvent()));
    expect(deleteConsumerReport).toHaveBeenCalledWith('u1', '');
  });
});

describe('GET /api/account/reports/[id]/pdf', () => {
  it('sends the PDF as a private download in the saved style, with the display name', async () => {
    const event = fakeEvent({ id: 'cv_score' });
    await expect(pdf(asEvent(event))).resolves.toBe(PDF);
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'reportPdf');
    expect(limitConsumerByUser).toHaveBeenCalledWith(expect.anything(), 'u1', 'reportPdf');
    expect(renderReportPdf).toHaveBeenCalledWith(
      DETAIL,
      expect.objectContaining({ style: 'light', includePast: false, name: 'Sam' }),
      expect.any(Function)
    );
    expect(event.headers).toMatchObject({
      'Content-Type': 'application/pdf',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    expect(event.headers['Content-Disposition']).toMatch(
      /^attachment; filename="cv-score-report-\d{4}-\d{2}-\d{2}\.pdf"$/
    );
  });

  it('uses the style asked for, the past scores and the PDF name over the display name', async () => {
    getConsumerAccount.mockResolvedValue({ displayName: 'Sam', pdfName: 'Sam Taylor' });
    await pdf(
      asEvent(fakeEvent({ id: 'cv_score' }, { query: { style: 'bold', includePast: '1' } }))
    );
    const options = renderReportPdf.mock.calls[0]![1];
    expect(options).toMatchObject({ style: 'bold', includePast: true, name: 'Sam Taylor' });
    expect(options.formatDate('2026-06-12T10:00:00.000Z')).toBe('12 Jun 2026');
    expect(options.formatDate('')).toBe('');
  });

  it('falls back to Bold and no name when there is no account', async () => {
    getConsumerAccount.mockResolvedValue(null);
    await pdf(asEvent(fakeEvent({ id: 'cv_score' }, { query: { includePast: 'true' } })));
    expect(renderReportPdf.mock.calls[0]![1]).toMatchObject({
      style: 'bold',
      includePast: true,
      name: null
    });
  });

  it('refuses an unknown style before reading the report', async () => {
    await expect(
      pdf(asEvent(fakeEvent({ id: 'cv_score' }, { query: { style: 'neon' } })))
    ).rejects.toMatchObject({ statusCode: 400, data: { reason: 'invalid-report-style' } });
    expect(getConsumerReport).not.toHaveBeenCalled();
  });

  it('writes a US account’s CV score PDF in en-US words, New York dates and dollars', async () => {
    getConsumerAccount.mockResolvedValue({ displayName: 'Sam', country: 'usa' });
    await pdf(asEvent(fakeEvent({ id: 'cv_score' })));
    const [, options, t] = renderReportPdf.mock.calls[0]!;
    expect(options.formatDate('2026-06-12T02:00:00.000Z')).toBe('Jun 11, 2026');
    expect(options.formatPay(142000)).toBe('$142,000');
    expect(t('account.reports.pdf.footer-summary')).toContain('amiunderpaid.com');
  });

  it('writes a path report in its tree’s country and currency, with its own file name', async () => {
    getConsumerReport.mockResolvedValue({
      kind: 'define_your_path',
      report: { id: 'path_2134', toolId: 'define_your_path' },
      country: 'uk',
      currency: 'GBP'
    });
    getConsumerAccount.mockResolvedValue({ displayName: 'Sam', country: 'usa' });
    const event = fakeEvent({ id: 'path_2134' });
    await pdf(asEvent(event));
    const [, options, t] = renderReportPdf.mock.calls[0]!;
    expect(options.formatPay(41000)).toBe('£41,000');
    expect(options.formatDate('2026-06-12T23:30:00.000Z')).toBe('13 Jun 2026');
    expect(t('account.reports.path.pdf.requirement')).toContain('licence');
    expect(event.headers['Content-Disposition']).toMatch(
      /^attachment; filename="define-your-path-report-\d{4}-\d{2}-\d{2}\.pdf"$/
    );
  });

  it('stops at the per-user limit before any work', async () => {
    limitConsumerByUser.mockRejectedValue(Object.assign(new Error('x'), { statusCode: 429 }));
    await expect(pdf(asEvent(fakeEvent({ id: 'cv_score' })))).rejects.toMatchObject({
      statusCode: 429
    });
    expect(getConsumerReport).not.toHaveBeenCalled();
  });
});
