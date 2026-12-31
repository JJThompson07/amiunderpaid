// The Define Your Path report's shared pieces: its id, sharing, public view and PDF layout
// (openspec paths-gaps-and-report).
import { describe, expect, it } from 'vitest';
import { fixturePath, fixturePathDetail } from './fixtures/pathReport';
import type { Translate } from '../cvScoreMessages';
import {
  keptPathsBesidesChosen,
  PATH_PDF_GAPS_MAX,
  PATH_PDF_KEPT_GAPS_MAX,
  pathReportPdfLayout
} from '../reportPdfLayout';
import type { PathReportPdfOptions } from '../reportPdfLayout';
import {
  LIVE_REPORT_TOOLS,
  parseReportSharingPatch,
  pathsReportId,
  pathsReportSocCode,
  REPORT_ID_PATTERN,
  sharingShowsPay,
  toPublicPathView
} from '../reports';

const t: Translate = (key, named = {}, plural) =>
  `${key}${JSON.stringify(named)}${plural === undefined ? '' : `#${plural}`}`;

const OPTIONS: PathReportPdfOptions = {
  style: 'bold',
  name: 'Sam Taylor',
  date: '31 Dec 2026',
  formatPay: (amount) => `£${String(amount)}`
};

describe('Define Your Path report ids', () => {
  it('makes one id per tree that a report URL accepts, and reads the job code back', () => {
    expect(pathsReportId('2134')).toBe('path_2134');
    expect(pathsReportId('15-1252')).toBe('path_15-1252');
    expect(REPORT_ID_PATTERN.test(pathsReportId('15-1252'))).toBe(true);
    expect(pathsReportSocCode('path_15-1252')).toBe('15-1252');
    expect(pathsReportSocCode('path_')).toBeNull();
    expect(pathsReportSocCode('cv_score')).toBeNull();
  });

  it('is a live tool', () => {
    expect(LIVE_REPORT_TOOLS).toEqual(['cv_score', 'define_your_path']);
  });
});

describe('Show typical end pay', () => {
  it('is on unless turned off', () => {
    expect(sharingShowsPay({})).toBe(true);
    expect(sharingShowsPay({ showPay: true })).toBe(true);
    expect(sharingShowsPay({ showPay: false })).toBe(false);
  });

  it('is a patch the share panel can send, as a true or false only', () => {
    expect(parseReportSharingPatch({ showPay: false })).toEqual({ showPay: false });
    expect(parseReportSharingPatch({ showPay: 'no' })).toBeNull();
  });
});

describe('toPublicPathView', () => {
  const input = {
    scoredAt: '2026-12-31T10:00:00.000Z',
    showName: false,
    displayName: 'Sam',
    showPay: true,
    country: 'uk' as const,
    currency: 'GBP' as const,
    start: { title: 'Programmers', groupTitle: 'Programmers', jobTitle: 'Senior dev' },
    path: {
      steps: [{ title: 'Job 2133', groupTitle: 'Group 2133', salary: 41000 }],
      label: 'strong' as const
    },
    endNationalPay: 52000
  };

  it('keeps only the route names, rating and national end pay, field by field', () => {
    expect(toPublicPathView(input)).toEqual({
      toolId: 'define_your_path',
      scoredAt: '2026-12-31T10:00:00.000Z',
      who: { showName: false, displayName: null },
      country: 'uk',
      currency: 'GBP',
      start: { title: 'Programmers', groupTitle: 'Programmers' },
      path: { steps: [{ title: 'Job 2133', groupTitle: 'Group 2133' }], label: 'strong' },
      endPay: 52000
    });
  });

  it('drops the pay when turned off or with no chosen path, and names them only when asked', () => {
    expect(toPublicPathView({ ...input, showPay: false }).endPay).toBeNull();
    expect(toPublicPathView({ ...input, path: null })).toMatchObject({ path: null, endPay: null });
    expect(toPublicPathView({ ...input, showName: true }).who).toEqual({
      showName: true,
      displayName: 'Sam'
    });
  });
});

describe('keptPathsBesidesChosen', () => {
  it('leaves out the kept path that is also the chosen one', () => {
    const chosen = fixturePath(['2133', '2136']);
    const other = fixturePath(['2135']);

    expect(keptPathsBesidesChosen([other, fixturePath(['2133', '2136'])], chosen)).toEqual([other]);
    expect(keptPathsBesidesChosen([other], null)).toEqual([other]);
  });
});

describe('pathReportPdfLayout', () => {
  it('lays out the chosen path and top five, then the kept paths', () => {
    const layout = pathReportPdfLayout(fixturePathDetail(), OPTIONS, t);
    const [summary, kept] = layout.pages;

    expect(layout.pages.map((page) => page.kind)).toEqual(['path-summary', 'path-kept']);
    expect(summary.preparedFor).toBe(
      'account.reports.pdf.prepared-for{"name":"Sam Taylor","date":"31 Dec 2026"}'
    );
    expect(summary.subtitle).toBe(
      'account.reports.path.subtitle{"job":"Programmers","area":"London"}'
    );
    expect(summary.top.map((row) => [row.route, row.endPay])).toEqual([
      ['Programmers → Job 2133', '£52000'],
      ['Programmers → Job 2135', 'account.reports.path.pdf.no-pay{}']
    ]);
    // the chosen path is kept too, so page 2 shows only the other kept path
    expect(kept.kept).toHaveLength(1);
    expect(kept.empty).toBeNull();
  });

  it('works out each step’s gaps against the job before, with the licence line and pay change', () => {
    const chosen = pathReportPdfLayout(fixturePathDetail(), OPTIONS, t).pages[0].chosen!;

    expect(chosen.gapsNote).toBe('account.reports.path.gaps.job-note{}');
    expect(chosen.moves).toBe('account.paths.moves{"count":2}#2');
    const [first, second] = chosen.steps;
    expect(first!.gaps).toEqual(['Design', 'Lead', 'Plan']);
    expect(first!.change).toBe('account.reports.path.pdf.change{"sign":"+","pct":10}');
    expect(first!.requirement).toBeNull();
    expect(second!.gaps).toEqual(['Test']);
    expect(second!.change).toBe('account.reports.path.pdf.change{"sign":"−","pct":5}');
    expect(second!.requirement).toBe('account.reports.path.pdf.requirement{}');
  });

  it('works out gaps against a scored CV, and caps them with a count of the rest', () => {
    const many = Object.fromEntries(
      Array.from({ length: 9 }, (_, n) => [`s${String(n)}`, `Skill ${String(n)}`])
    );
    const detail = fixturePathDetail({
      cvMatchedSkillIds: ['s0'],
      essentialSkills: { labels: many, jobs: { '2133': Object.keys(many), '2136': ['s0'] } },
      keptPaths: [fixturePath(['2133'])]
    });
    const [summary, kept] = pathReportPdfLayout(detail, OPTIONS, t).pages;

    expect(summary.chosen!.gapsNote).toBe('account.reports.path.gaps.cv-note{}');
    expect(summary.chosen!.steps[0]!.gaps).toHaveLength(PATH_PDF_GAPS_MAX);
    expect(summary.chosen!.steps[0]!.gapsMore).toBe('account.reports.path.gaps.more{"count":2}');
    expect(summary.chosen!.steps[1]!.gaps).toEqual([
      'account.reports.path.gaps.none-cv{"job":"Job 2133"}'
    ]);
    expect(kept.kept[0]!.steps[0]!.gaps).toHaveLength(PATH_PDF_KEPT_GAPS_MAX);
  });

  it('says when a job lists no skills, and when nothing is chosen or kept yet', () => {
    const detail = fixturePathDetail({
      chosenPath: null,
      keptPaths: [],
      workAreaName: null
    });
    const [summary, kept] = pathReportPdfLayout(
      { ...detail, name: null } as never,
      { ...OPTIONS, name: null },
      t
    ).pages;

    expect(summary.chosen).toBeNull();
    expect(summary.preparedFor).toBe('account.reports.pdf.prepared-on{"date":"31 Dec 2026"}');
    expect(summary.subtitle).toBe('account.reports.path.subtitle-no-area{"job":"Programmers"}');
    expect(kept.kept).toEqual([]);
    expect(kept.empty).toBe('account.reports.path.kept-empty{}');
    // the only kept path is the chosen one: page 2 says so, not "none kept"
    const keptIsChosen = pathReportPdfLayout(
      fixturePathDetail({ keptPaths: [fixturePath(['2133', '2136'])] }),
      OPTIONS,
      t
    ).pages[1];
    expect(keptIsChosen.kept).toEqual([]);
    expect(keptIsChosen.empty).toBe('account.reports.path.kept-is-chosen{}');
    const noSkills = pathReportPdfLayout(
      fixturePathDetail({ chosenPath: fixturePath(['2135']) }),
      OPTIONS,
      t
    ).pages[0].chosen!;
    expect(noSkills.steps[0]!.gaps).toEqual(['account.reports.path.gaps.none-listed{}']);
    expect(noSkills.steps[0]!.change).toBe('account.reports.path.pdf.change{"sign":"+","pct":10}');
  });

  it('writes a flat change with no sign', () => {
    const path = fixturePath(['2133']);
    path.steps[0]!.payChangePct = 0;
    const step = pathReportPdfLayout(fixturePathDetail({ chosenPath: path }), OPTIONS, t).pages[0]
      .chosen!.steps[0]!;

    expect(step.change).toBe('account.reports.path.pdf.change{"sign":"","pct":0}');
  });

  it('says the job before lists them all when a step has no gaps', () => {
    const detail = fixturePathDetail({
      essentialSkills: {
        labels: { a: 'Code' },
        jobs: { '2134': ['a'], '2133': ['a'], '2136': ['a'] }
      }
    });
    const chosen = pathReportPdfLayout(detail, OPTIONS, t).pages[0].chosen!;

    expect(chosen.steps[1]!.gaps).toEqual(['account.reports.path.gaps.none-job{"job":"Job 2133"}']);
  });
});
