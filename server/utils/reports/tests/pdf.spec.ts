import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import { fixtureDetail, fixtureScore } from '../../../../shared/utils/tests/fixtures/cvScoreReport';
import { renderReportPdf, REPORT_PDF_RENDERERS, toPdfWinAnsiText } from '../pdf';
import type { ReportDetailResponse } from '../../../../shared/utils/reports';
import type { ReportPdfOptions } from '../../../../shared/utils/reportPdfLayout';
import { serverTranslate } from '../translate';

vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

const OPTIONS: ReportPdfOptions = {
  style: 'bold',
  includePast: false,
  name: 'Sam Taylor',
  date: '23 Dec 2026',
  formatDate: (iso) => iso.slice(0, 10)
};

const text = (bytes: Uint8Array): string => Buffer.from(bytes).toString('latin1');

describe('renderReportPdf (openspec report-framework)', () => {
  it.each(['bold', 'light'] as const)('makes a two-page A4 PDF in the %s style', async (style) => {
    const bytes = await renderReportPdf(fixtureDetail(), { ...OPTIONS, style }, serverTranslate);
    expect(text(bytes.slice(0, 5))).toBe('%PDF-');
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(2);
    const { width, height } = doc.getPage(0).getSize();
    expect([Math.round(width), Math.round(height)]).toEqual([595, 842]);
    expect(doc.getTitle()).toBe(`CV scored ${fixtureDetail().score.total} out of 100`);
  });

  it('draws a different page for each style', async () => {
    const bold = await renderReportPdf(fixtureDetail(), OPTIONS, serverTranslate);
    const light = await renderReportPdf(
      fixtureDetail(),
      { ...OPTIONS, style: 'light' },
      serverTranslate
    );
    expect(Buffer.from(bold).equals(Buffer.from(light))).toBe(false);
  });

  it('is bigger with past scores, and copes with a name the font cannot draw', async () => {
    const without = await renderReportPdf(fixtureDetail(), OPTIONS, serverTranslate);
    const withPast = await renderReportPdf(
      fixtureDetail(),
      { ...OPTIONS, includePast: true, name: 'Zoë 🎉 O’Neill 李' },
      serverTranslate
    );
    expect(withPast.length).toBeGreaterThan(without.length);
    expect((await PDFDocument.load(withPast)).getPageCount()).toBe(2);
  });

  it('wraps a long job title in the subtitle onto a second line', async () => {
    const short = await renderReportPdf(fixtureDetail(), OPTIONS, serverTranslate);
    const long = await renderReportPdf(
      { ...fixtureDetail(), jobTitle: 'Senior '.repeat(14) + 'Analyst' } as ReportDetailResponse,
      { ...OPTIONS, includePast: true },
      serverTranslate
    );
    expect(long.length).toBeGreaterThan(short.length);
    expect((await PDFDocument.load(long)).getPageCount()).toBe(2);
  });

  it('fits a score with no change, no name and nothing scored', async () => {
    const score = fixtureScore();
    const empty = {
      ...score,
      total: 0,
      topFixes: [],
      areas: score.areas.map((area) => ({ ...area, score: 0, reasons: [], highlights: undefined }))
    };
    const detail = { ...fixtureDetail(empty), pastScores: [] };
    const bytes = await renderReportPdf(detail, { ...OPTIONS, name: null }, serverTranslate);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
  });

  it('shrinks page 2 text to keep long reasons on the page', async () => {
    const score = fixtureScore();
    const long = 'A very long reason that keeps going and going so it wraps over several lines. ';
    const crowded = {
      ...score,
      areas: score.areas.map((area) => ({
        ...area,
        reasons: Array.from({ length: 6 }, (_, index) => ({
          id: `${area.id}-${index}`,
          code: 'achievements_no_roles' as const,
          pointsLost: 1,
          params: {}
        })),
        highlights: Array.from({ length: 4 }, (_, index) => ({
          id: `${area.id}-h${index}`,
          code: 'timeline_all_dated' as const,
          params: {}
        }))
      }))
    };
    const t = (key: string, named?: Record<string, string | number>, plural?: number): string =>
      key.startsWith('account.cv-score.') ? long.repeat(3) : serverTranslate(key, named, plural);
    const bytes = await renderReportPdf(fixtureDetail(crowded), OPTIONS, t);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
  });

  it('refuses a report whose tool has no PDF yet', async () => {
    const paid = {
      kind: 'paid',
      report: { toolId: 'define_your_path' }
    } as unknown as ReportDetailResponse;
    await expect(renderReportPdf(paid, OPTIONS, serverTranslate)).rejects.toMatchObject({
      statusCode: 409,
      data: { reason: 'pdf-not-available' }
    });
    const mismatched = {
      kind: 'paid',
      report: { toolId: 'cv_score' }
    } as unknown as ReportDetailResponse;
    expect(REPORT_PDF_RENDERERS.cv_score?.(mismatched, OPTIONS, serverTranslate)).toBeNull();
  });
});

describe('toPdfWinAnsiText', () => {
  it('draws a strength label or name the font cannot draw, and a very wide name', async () => {
    const translate: typeof serverTranslate = (key, values) =>
      key.includes('.strength.')
        ? `${serverTranslate(key, values)} 🎉`
        : serverTranslate(key, values);
    const bytes = await renderReportPdf(
      fixtureDetail(),
      { ...OPTIONS, name: 'W'.repeat(80) },
      translate
    );
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
  });

  it('straightens typography and drops what Helvetica cannot draw', async () => {
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    expect(toPdfWinAnsiText('Sam O’Neill – “lead” … −5 ✓', font)).toBe(
      `Sam O'Neill - "lead" ... -5`
    );
    expect(toPdfWinAnsiText('Zoë 🎉  李 Café', font)).toBe('Zoë Café');
    expect(toPdfWinAnsiText('\u00a0spaced\u00a0', font)).toBe('spaced');
  });
});
