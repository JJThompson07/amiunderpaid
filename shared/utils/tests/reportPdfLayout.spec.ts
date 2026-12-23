import { describe, expect, it } from 'vitest';
import { fixtureDetail, fixtureScore } from './fixtures/cvScoreReport';
import type { ReportPdfOptions } from '../reportPdfLayout';
import { REPORT_PDF_PAST_MAX, reportPdfLayout } from '../reportPdfLayout';
import type { Translate } from '../cvScoreMessages';

// A `t` that shows the key and its values, so tests read what each line is made of.
const t: Translate = (key, named = {}, plural) =>
  `${key}${JSON.stringify(named)}${plural === undefined ? '' : `#${plural}`}`;

const OPTIONS: ReportPdfOptions = {
  style: 'bold',
  includePast: false,
  name: 'Sam Taylor',
  date: '23 Dec 2026',
  formatDate: (iso) => iso.slice(0, 10)
};

describe('reportPdfLayout (openspec report-framework)', () => {
  it('lays out the two pages the preview shows: the summary, then the area cards', () => {
    const layout = reportPdfLayout(fixtureDetail(), OPTIONS, t);
    expect(layout.style).toBe('bold');
    expect(layout.pages.map((page) => page.kind)).toEqual(['summary', 'cards']);
    const [summary, cards] = layout.pages;
    expect(summary.pageLabel).toBe('account.reports.pdf.page-label{"page":1}');
    expect(cards.pageLabel).toBe('account.reports.pdf.page-label{"page":2}');
    expect(summary.areaTiles.map((tile) => tile.id)).toEqual([
      'achievements',
      'completeness',
      'skills',
      'timeline',
      'readability'
    ]);
    expect(cards.cards.map((card) => card.id)).toEqual(summary.areaTiles.map((tile) => tile.id));
    expect(cards.footer).toContain('footer-cards-bold');
    expect(
      reportPdfLayout(fixtureDetail(), { ...OPTIONS, style: 'light' }, t).pages[1].footer
    ).toContain('footer-cards-light');
  });

  it('prints the PDF name, or just the date with no name', () => {
    expect(reportPdfLayout(fixtureDetail(), OPTIONS, t).pages[0].preparedFor).toBe(
      'account.reports.pdf.prepared-for{"name":"Sam Taylor","date":"23 Dec 2026"}'
    );
    expect(
      reportPdfLayout(fixtureDetail(), { ...OPTIONS, name: null }, t).pages[0].preparedFor
    ).toBe('account.reports.pdf.prepared-on{"date":"23 Dec 2026"}');
  });

  it('builds the gauge, verdict, change and at-a-glance tiles from the score', () => {
    const detail = fixtureDetail();
    const [summary] = reportPdfLayout(detail, OPTIONS, t).pages;
    expect(summary.gauge.total).toBe(detail.score.total);
    expect(summary.gauge.verdict).toMatch(/^account\.reports\.verdict\./);
    expect(summary.gauge.change).toBe(
      `account.reports.change.up{"points":6,"previous":${detail.score.total - 6},"date":"2026-06-12"}`
    );
    expect(summary.glance.map((tile) => tile.tone)).toEqual(['positive', 'warning', 'primary']);
    expect(summary.glance[2]!.value).toContain('fixes-value');
    expect(summary.headline).toBe(`account.reports.cv.headline{"total":${detail.score.total}}`);
    expect(summary.subtitle).toContain('"job":"Data analyst"');
  });

  it('says how a score went down or stayed the same', () => {
    const detail = fixtureDetail();
    const down = {
      ...detail,
      pastScores: [{ ...detail.pastScores[0]!, total: 99 }, detail.pastScores[2]!]
    };
    expect(reportPdfLayout(down, OPTIONS, t).pages[0].gauge.change).toContain('change.down');
    const same = {
      ...detail,
      pastScores: [{ ...detail.pastScores[0]!, total: detail.score.total }, detail.pastScores[2]!]
    };
    expect(reportPdfLayout(same, OPTIONS, t).pages[0].gauge.change).toContain('change.same');
    expect(
      reportPdfLayout({ ...detail, pastScores: [detail.pastScores[2]!] }, OPTIONS, t).pages[0].gauge
        .change
    ).toBeNull();
  });

  it('uses the band alone when there is no matched job', () => {
    const [summary] = reportPdfLayout({ ...fixtureDetail(), jobTitle: null }, OPTIONS, t).pages;
    expect(summary.subtitle).toContain('cv.subtitle-band');
  });

  it('lists the three best fixes as their reasons, with the points each is worth', () => {
    const detail = fixtureDetail();
    const [summary] = reportPdfLayout(detail, OPTIONS, t).pages;
    expect(summary.fixes).toHaveLength(Math.min(3, detail.score.topFixes.length));
    for (const fix of summary.fixes) {
      expect(fix).toMatch(
        /^account\.reports\.pdf\.fix-line\{"text":"account\.cv-score\.reasons\..+\.text/
      );
    }
  });

  it('adds past scores only when asked and there is more than one', () => {
    const detail = fixtureDetail();
    expect(reportPdfLayout(detail, OPTIONS, t).pages[0].past).toBeNull();
    const past = reportPdfLayout(detail, { ...OPTIONS, includePast: true }, t).pages[0].past;
    expect(past?.points).toEqual(
      detail.pastScores.map((entry) => ({ label: entry.scoredAt.slice(0, 10), total: entry.total }))
    );
    expect(
      reportPdfLayout(
        { ...detail, pastScores: [detail.pastScores[0]!] },
        { ...OPTIONS, includePast: true },
        t
      ).pages[0].past
    ).toBeNull();
  });

  it('keeps only the newest eight past scores, the most the page has room for', () => {
    const detail = fixtureDetail();
    const pastScores = Array.from({ length: 10 }, (_, index) => ({
      version: index + 1,
      total: 40 + index,
      scoredAt: `2026-0${(index % 9) + 1}-01T10:00:00.000Z`
    }));
    const past = reportPdfLayout({ ...detail, pastScores }, { ...OPTIONS, includePast: true }, t)
      .pages[0].past;
    expect(past?.points).toHaveLength(REPORT_PDF_PAST_MAX);
    expect(past?.points.map((point) => point.total)).toEqual([42, 43, 44, 45, 46, 47, 48, 49]);
  });

  it('gives each card its highlights and only the reasons that lost points, biggest first', () => {
    const detail = fixtureDetail();
    const cards = reportPdfLayout(detail, OPTIONS, t).pages[1].cards;
    for (const card of cards) {
      const area = detail.score.areas.find((entry) => entry.id === card.id)!;
      const lost = area.reasons.filter((reason) => reason.pointsLost > 0);
      expect(card.reasons.map((reason) => reason.points)).toEqual(
        lost.map((reason) => reason.pointsLost).sort((a, b) => b - a)
      );
      expect(card.highlights).toHaveLength(area.highlights?.length ?? 0);
      expect(card.segments.reduce((sum, segment) => sum + segment.points, 0)).toBe(area.maxScore);
      expect(card.strengthLabel).toBe(`account.reports.strength.${card.strength}{}`);
      expect(card.solid).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('copes with a score that has no area to praise or to fix', () => {
    const score = fixtureScore();
    const empty = {
      ...score,
      total: 0,
      topFixes: [],
      areas: score.areas.map((area) => ({ ...area, score: 0, reasons: [], highlights: [] }))
    };
    const [summary] = reportPdfLayout(fixtureDetail(empty), OPTIONS, t).pages;
    expect(summary.fixes).toEqual([]);
    expect(summary.glance.at(-1)?.value).toContain('fixes-none');
  });
});
