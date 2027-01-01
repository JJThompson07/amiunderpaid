import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import { fixtureDetail, fixtureScore } from '../../../../shared/utils/tests/fixtures/cvScoreReport';
import {
  drawerFor,
  planLines,
  renderReportPdf,
  REPORT_PDF_RENDERERS,
  toPdfWinAnsiText
} from '../pdf';
import type { ReportDetailResponse } from '../../../../shared/utils/reports';
import type { CareerPathView } from '../../../../shared/utils/skills';
import type { ReportPdfOptions } from '../../../../shared/utils/reportPdfLayout';
import {
  fixturePath,
  fixturePathDetail,
  fixtureReportPlan
} from '../../../../shared/utils/tests/fixtures/pathReport';
import { pathReportPdfLayout } from '../../../../shared/utils/reportPdfLayout';
import { serverTranslate, serverTranslateFor } from '../translate';

vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

const OPTIONS: ReportPdfOptions & { formatPay: (amount: number) => string } = {
  style: 'bold',
  includePast: false,
  name: 'Sam Taylor',
  date: '23 Dec 2026',
  formatDate: (iso) => iso.slice(0, 10),
  formatPay: (amount) => `£${String(amount)}`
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
      report: { toolId: 'climb_job_title' }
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
    expect(
      REPORT_PDF_RENDERERS.define_your_path?.(mismatched, OPTIONS, serverTranslate)
    ).toBeNull();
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

describe('the Define Your Path PDF (openspec paths-gaps-and-report)', () => {
  it.each(['bold', 'light'] as const)('makes two A4 pages in the %s style', async (style) => {
    const bytes = await renderReportPdf(
      fixturePathDetail(),
      { ...OPTIONS, style },
      serverTranslate
    );
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(2);
    expect(doc.getTitle()).toBe(serverTranslate('account.reports.path.headline'));
  });

  it('fits no chosen path, no kept paths, no top paths and no name', async () => {
    const bytes = await renderReportPdf(
      fixturePathDetail({ chosenPath: null, keptPaths: [], topPaths: [], workAreaName: null }),
      { ...OPTIONS, name: null },
      serverTranslate
    );
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
  });

  it('fits a long chosen path on page 1, and runs five long kept paths on past page 2, not over its footer', async () => {
    const long = (socs: string[]): CareerPathView => ({
      ...fixturePath(socs),
      steps: fixturePath(socs).steps.map((step) => ({
        ...step,
        title: `${step.title} ${'and associated professionals '.repeat(4)}`
      }))
    });
    const many = Object.fromEntries(
      Array.from({ length: 12 }, (_, index) => [
        `k${String(index)}`,
        `Skill number ${String(index)}`
      ])
    );
    const detail = fixturePathDetail({
      chosenPath: long(['2133', '2136', '2135']),
      keptPaths: [
        long(['2135', '2133', '2136']),
        long(['2136', '2133']),
        long(['2137', '2133', '2135']),
        long(['2133']),
        long(['2135', '2136'])
      ],
      essentialSkills: {
        labels: many,
        jobs: { '2133': Object.keys(many), '2135': Object.keys(many), '2136': Object.keys(many) }
      }
    });
    const bytes = await renderReportPdf(detail, OPTIONS, serverTranslate);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(3);
  });

  it('carries kept paths that cannot fit at the smallest size onto another page, and wraps a long name', async () => {
    const huge = (socs: string[]): CareerPathView => ({
      ...fixturePath(socs),
      steps: fixturePath(socs).steps.map((step) => ({
        ...step,
        title: `${step.title} ${'and associated professionals '.repeat(10)}`,
        groupTitle: `${step.groupTitle} ${'and related occupations '.repeat(8)}`
      }))
    });
    const many = Object.fromEntries(
      Array.from({ length: 12 }, (_, index) => [
        `k${String(index)}`,
        `A rather long essential skill number ${String(index)}`
      ])
    );
    const jobs = {
      '2133': Object.keys(many),
      '2135': Object.keys(many),
      '2136': Object.keys(many)
    };
    const detail = fixturePathDetail({
      chosenPath: null,
      keptPaths: [
        huge(['2135', '2133', '2136']),
        huge(['2136', '2133', '2135']),
        huge(['2133', '2135', '2136']),
        huge(['2135', '2136', '2133']),
        huge(['2136', '2135', '2133'])
      ],
      essentialSkills: { labels: many, jobs }
    });
    const bytes = await renderReportPdf(
      detail,
      { ...OPTIONS, name: `${'Alexandra '.repeat(4)}${'X'.repeat(40)}` },
      serverTranslate
    );
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(2);
  });

  it('builds a US report in dollars with en-US words', async () => {
    const bytes = await renderReportPdf(
      fixturePathDetail({ country: 'usa', currency: 'USD', socCode: '15-1252' }),
      { ...OPTIONS, formatPay: (amount) => `$${String(amount)}` },
      serverTranslateFor('usa')
    );
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
  });
});

describe('the chosen path’s plan in the Define Your Path PDF (openspec paths-dive)', () => {
  const SOCS = ['2133', '2136'];

  it.each(['bold', 'light'] as const)(
    'adds the plan’s pages after page 1 in the %s style',
    async (style) => {
      const detail = fixturePathDetail({ chosenPlan: fixtureReportPlan(SOCS) });
      const bytes = await renderReportPdf(detail, { ...OPTIONS, style }, serverTranslate);
      expect((await PDFDocument.load(bytes)).getPageCount()).toBe(3);
    }
  );

  it('never draws the other kept paths’ plans', async () => {
    const plain = await renderReportPdf(
      fixturePathDetail({ chosenPlan: fixtureReportPlan(SOCS) }),
      OPTIONS,
      serverTranslate
    );
    const withKept = await renderReportPdf(
      fixturePathDetail({
        chosenPlan: fixtureReportPlan(SOCS),
        keptPlans: { '2135': fixtureReportPlan(['2135'], 5, 'A long detail. '.repeat(40)) }
      }),
      OPTIONS,
      serverTranslate
    );
    expect((await PDFDocument.load(withKept)).getPageCount()).toBe(
      (await PDFDocument.load(plain)).getPageCount()
    );
  });

  it('runs the longest plan over as many pages as the layout planned', async () => {
    const socs = Array.from({ length: 15 }, (_, index) => String(2100 + index));
    const detail = fixturePathDetail({
      chosenPath: fixturePath(socs),
      chosenPlan: fixtureReportPlan(
        socs,
        5,
        'Take a short course and practise it at work. '.repeat(6)
      )
    });
    const layout = pathReportPdfLayout(detail, OPTIONS, serverTranslate);
    const bytes = await renderReportPdf(detail, OPTIONS, serverTranslate);
    expect(layout.pages.length).toBeGreaterThan(8);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(layout.pages.length);
  });

  it('draws a part plan with its later moves noted as not planned yet (paths-dive-length)', async () => {
    const socs = ['2133', '2136', '2137'];
    const detail = fixturePathDetail({
      chosenPath: fixturePath(socs),
      chosenPlan: { ...fixtureReportPlan(socs.slice(0, 1)), plannedMoves: 1, totalMoves: 3 }
    });
    const layout = pathReportPdfLayout(detail, OPTIONS, serverTranslate);
    const items = layout.pages.flatMap((page) => (page.kind === 'path-plan' ? page.items : []));
    expect(items.at(-1)).toMatchObject({ kind: 'unplanned' });
    const bytes = await renderReportPdf(detail, OPTIONS, serverTranslate);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(layout.pages.length);
  });

  it('wraps the not-planned-yet note to the card', async () => {
    const doc = await PDFDocument.create();
    const draw = drawerFor(doc.addPage(), {
      regular: await doc.embedFont(StandardFonts.Helvetica),
      bold: await doc.embedFont(StandardFonts.HelveticaBold)
    });
    const lines = planLines(
      draw,
      {
        kind: 'unplanned',
        title: 'Moves 2 to 3 are not planned yet',
        detail: 'Still to plan. '.repeat(30)
      },
      ''
    );
    expect(lines).toMatchObject({ kind: 'unplanned', title: ['Moves 2 to 3 are not planned yet'] });
    expect(lines.kind === 'unplanned' && lines.detail.length).toBeGreaterThan(1);
  });

  it('starts a further page, its move’s heading repeated, when wide text beats the estimate', async () => {
    // Helvetica's W is about twice an average letter, so these lines wrap far sooner than planned
    const wide = 'WWWWWW WWWWWWW WWWWW '.repeat(30);
    const detail = fixturePathDetail({ chosenPlan: fixtureReportPlan(SOCS, 5, wide) });
    const layout = pathReportPdfLayout(detail, OPTIONS, serverTranslate);
    const bytes = await renderReportPdf(detail, OPTIONS, serverTranslate);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(layout.pages.length);
  });

  it('wraps an action’s summary short of its pills, both of them on the first action', async () => {
    const doc = await PDFDocument.create();
    const fonts = {
      regular: await doc.embedFont(StandardFonts.Helvetica),
      bold: await doc.embedFont(StandardFonts.HelveticaBold)
    };
    const draw = drawerFor(doc.addPage(), fonts);
    const action = {
      kind: 'action' as const,
      type: 'practise' as const,
      typeLabel: 'Practise',
      start: null as string | null,
      summary: 'ab '.repeat(80).trim(),
      detail: 'Detail.',
      meta: '4 to 8 weeks · Medium effort',
      gaps: null
    };
    const summaryOf = (item: typeof action): string[] => {
      const lines = planLines(draw, item, '');
      return lines.kind === 'action' ? lines.summary : [];
    };
    const plain = summaryOf(action);
    const first = summaryOf({ ...action, start: 'Start here' });
    // Start here takes room from the summary's first line, so the same words need more lines
    // or a shorter first one, never one running under the pills
    const widthOf = (line: string): number =>
      fonts.bold.widthOfTextAtSize(toPdfWinAnsiText(line, fonts.bold), 9.5);
    expect(widthOf(first[0]!)).toBeLessThan(widthOf(plain[0]!));
  });

  it('wraps a long move heading short of its rough time, and makes room for it', async () => {
    const doc = await PDFDocument.create();
    const draw = drawerFor(doc.addPage(), {
      regular: await doc.embedFont(StandardFonts.Helvetica),
      bold: await doc.embedFont(StandardFonts.HelveticaBold)
    });
    const move = {
      kind: 'move' as const,
      title: 'Move 12 of 15: Production managers and directors in manufacturing and engineering',
      roughTime: 'About 2 to 3 years',
      continued: true
    };
    const long = planLines(draw, move, '(continued)');
    const short = planLines(draw, { ...move, title: 'Move 1 of 2: Analyst', continued: false }, '');
    expect(long.kind === 'move' && long.title.length).toBeGreaterThan(1);
    expect(short.kind === 'move' && short.title).toEqual(['Move 1 of 2: Analyst']);
  });

  it('draws a US plan with en-US words', async () => {
    const bytes = await renderReportPdf(
      fixturePathDetail({
        country: 'usa',
        currency: 'USD',
        socCode: '15-1252',
        chosenPlan: fixtureReportPlan(SOCS)
      }),
      { ...OPTIONS, formatPay: (amount) => `$${String(amount)}` },
      serverTranslateFor('usa')
    );
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(3);
  });
});

describe('a US CV score PDF', () => {
  it('builds in en-US words, with the .com footer', async () => {
    const t = serverTranslateFor('usa');
    expect(t('account.reports.pdf.footer-summary')).toContain('amiunderpaid.com');
    const bytes = await renderReportPdf(fixtureDetail(), { ...OPTIONS, date: 'Dec 23, 2026' }, t);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
  });
});
