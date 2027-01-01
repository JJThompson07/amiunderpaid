// The Define Your Path report's shared pieces: its id, sharing, public view and PDF layout
// (openspec paths-gaps-and-report).
import { describe, expect, it } from 'vitest';
import { fixturePath, fixturePathDetail, fixtureReportPlan } from './fixtures/pathReport';
import type { Translate } from '../cvScoreMessages';
import {
  keptPathsBesidesChosen,
  paginatePlanItems,
  PATH_PDF_GAPS_MAX,
  PATH_PDF_KEPT_GAPS_MAX,
  PATH_PLAN_PDF,
  pathPlanTotalTime,
  pathReportPdfLayout,
  planItemHeight
} from '../reportPdfLayout';
import type {
  PathReportPdfLayout,
  PathReportPdfOptions,
  PdfPathKeptPage,
  PdfPathPlanPage,
  PdfPlanItem
} from '../reportPdfLayout';
import {
  LIVE_REPORT_TOOLS,
  parseReportSharingPatch,
  pathsReportId,
  pathsReportSocCode,
  REPORT_ID_PATTERN,
  sharingShowsPay,
  toPublicPathView
} from '../reports';

/** The kept paths' page: always the last, after any plan pages. */
const keptOf = (pages: PathReportPdfLayout['pages']): PdfPathKeptPage =>
  pages.at(-1) as PdfPathKeptPage;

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
    const [summary] = layout.pages;
    const kept = keptOf(layout.pages);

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
    const { pages } = pathReportPdfLayout(detail, OPTIONS, t);
    const [summary] = pages;
    const kept = keptOf(pages);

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
    const { pages } = pathReportPdfLayout(
      { ...detail, name: null } as never,
      { ...OPTIONS, name: null },
      t
    );
    const [summary] = pages;
    const kept = keptOf(pages);

    expect(summary.chosen).toBeNull();
    expect(summary.preparedFor).toBe('account.reports.pdf.prepared-on{"date":"31 Dec 2026"}');
    expect(summary.subtitle).toBe('account.reports.path.subtitle-no-area{"job":"Programmers"}');
    expect(kept.kept).toEqual([]);
    expect(kept.empty).toBe('account.reports.path.kept-empty{}');
    // the only kept path is the chosen one: page 2 says so, not "none kept"
    const keptIsChosen = keptOf(
      pathReportPdfLayout(
        fixturePathDetail({ keptPaths: [fixturePath(['2133', '2136'])] }),
        OPTIONS,
        t
      ).pages
    );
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

describe('pathPlanTotalTime (openspec paths-dive-length)', () => {
  it("is the whole path's time on a full plan", () => {
    expect(pathPlanTotalTime(t, fixtureReportPlan(['2133', '2136']))).toBe(
      'account.reports.path.plan.total-time{"time":"2 to 4 years"}'
    );
  });

  it("is the time for the moves planned, and how many of the route's those are, on a part plan", () => {
    const plan = { ...fixtureReportPlan(['2133', '2136']), totalMoves: 7 };
    expect(pathPlanTotalTime(t, plan)).toBe(
      'account.paths.dive.plan.total-part{"time":"2 to 4 years"} · account.paths.dive.plan.covers{"planned":2,"total":7}'
    );
  });
});

describe("pathReportPdfLayout: the chosen path's plan (openspec paths-dive)", () => {
  const planPagesOf = (pages: readonly { kind: string }[]): PdfPathPlanPage[] =>
    pages.filter((page): page is PdfPathPlanPage => page.kind === 'path-plan');

  it('puts the plan after page 1 and before the kept paths, numbering every page', () => {
    const detail = fixturePathDetail({ chosenPlan: fixtureReportPlan(['2133', '2136']) });
    const { pages } = pathReportPdfLayout(detail, OPTIONS, t);

    expect(pages.map((page) => page.kind)).toEqual(['path-summary', 'path-plan', 'path-kept']);
    expect(pages.map((page) => page.pageLabel)).toEqual(
      [1, 2, 3].map((page) => `account.reports.path.pdf.page-label{"page":${page},"total":3}`)
    );
    const [plan] = planPagesOf(pages);
    expect(plan!.intro).toEqual({
      title: 'account.reports.path.plan.title{}',
      totalTime: 'account.reports.path.plan.total-time{"time":"2 to 4 years"}',
      note: 'Times vary with your experience.'
    });
    const moves = plan!.items.filter((item) => item.kind === 'move');
    expect(moves.map((item) => item.title)).toEqual([
      'account.reports.path.plan.move{"n":1,"total":2,"job":"Job 2133"}',
      'account.reports.path.plan.move{"n":2,"total":2,"job":"Job 2136"}'
    ]);
    const actions = plan!.items.filter(
      (item): item is Extract<PdfPlanItem, { kind: 'action' }> => item.kind === 'action'
    );
    expect(actions).toHaveLength(6);
    expect(actions.map((item) => item.start !== null)).toEqual([
      true,
      false,
      false,
      false,
      false,
      false
    ]);
    expect(actions[0]).toMatchObject({
      type: 'learn',
      typeLabel: 'account.paths.dive.type.learn{}',
      meta: 'account.reports.path.plan.meta{"time":"4 to 8 weeks","effort":"account.paths.dive.effort.medium{}"}',
      gaps: 'account.reports.path.plan.closes{"gaps":"Design"}'
    });
    expect(actions[1]!.gaps).toBeNull();
    expect(plan!.items.filter((item) => item.kind === 'watch-out')).toHaveLength(2);
  });

  it('counts a part-planned plan against the whole route and ends with the moves still to plan (paths-dive-length)', () => {
    const route = ['2133', '2136', '2137', '2138'];
    const detail = fixturePathDetail({
      chosenPath: fixturePath(route),
      chosenPlan: { ...fixtureReportPlan(['2133', '2136']), totalMoves: 4 }
    });
    const items = planPagesOf(pathReportPdfLayout(detail, OPTIONS, t).pages).flatMap(
      (page) => page.items
    );
    const moves = items.filter((item) => item.kind === 'move' && !item.continued);
    expect(moves.map((item) => (item as { title: string }).title)).toEqual([
      'account.reports.path.plan.move{"n":1,"total":4,"job":"Job 2133"}',
      'account.reports.path.plan.move{"n":2,"total":4,"job":"Job 2136"}'
    ]);
    expect(items.at(-1)).toEqual({
      kind: 'unplanned',
      title: 'account.reports.path.plan.unplanned-title{"from":3,"total":4}#2',
      detail: 'account.reports.path.plan.unplanned-detail{"jobs":"Job 2137 → Job 2138"}'
    });
    expect(planItemHeight(items.at(-1)!)).toBeGreaterThan(0);
  });

  it('never puts the plans on other kept paths in the PDF', () => {
    const detail = fixturePathDetail({
      keptPlans: { '2135': fixtureReportPlan(['2135']) }
    });
    const layout = pathReportPdfLayout(detail, OPTIONS, t);

    expect(layout.pages.map((page) => page.kind)).toEqual(['path-summary', 'path-kept']);
    expect(JSON.stringify(layout)).not.toContain('Action 1 for 2135');
    expect(JSON.stringify(layout)).not.toContain('Watch 2135');
  });

  it('never puts a path comparison in the PDF (openspec paths-compare)', () => {
    const plain = pathReportPdfLayout(fixturePathDetail(), OPTIONS, t);
    const detail = fixturePathDetail({
      paidKeptKeys: ['2135'],
      comparisons: [
        {
          compareId: '2134__2133_2136__2135',
          routeAKey: '2133>2136',
          routeBKey: '2135',
          endTitleA: 'Job 2136',
          endTitleB: 'Job 2135',
          favouriteVersion: 1,
          versionCount: 1,
          result: {
            betterFit: 'a',
            verdictHeadline: 'Secret verdict',
            verdictDetail: 'Secret detail',
            pathA: { tradeOffs: ['Secret trade'], risksAndChecks: ['Secret risk'] },
            pathB: { tradeOffs: ['Secret trade'], risksAndChecks: ['Secret risk'] }
          }
        }
      ]
    });
    const layout = pathReportPdfLayout(detail, OPTIONS, t);
    expect(layout).toEqual(plain);
    expect(JSON.stringify(layout)).not.toContain('Secret');
  });

  it('leaves the plan out when no path is chosen', () => {
    const detail = fixturePathDetail({
      chosenPath: null,
      chosenPlan: fixtureReportPlan(['2133', '2136'])
    });

    expect(pathReportPdfLayout(detail, OPTIONS, t).pages).toHaveLength(2);
  });

  it("spreads a long plan over pages, repeating a split move's heading", () => {
    const socs = Array.from({ length: 15 }, (_, index) => `${2140 + index}`);
    const chosenPath = fixturePath(socs);
    const detail = fixturePathDetail({
      chosenPath,
      chosenPlan: fixtureReportPlan(socs, 5, 'x'.repeat(400))
    });
    const { pages } = pathReportPdfLayout(detail, OPTIONS, t);
    const plans = planPagesOf(pages);

    expect(plans.length).toBeGreaterThan(3);
    expect(pages.at(-1)!.kind).toBe('path-kept');
    expect(plans.slice(1).every((page) => page.intro === null)).toBe(true);
    // every move and action is drawn once, in order
    const items = plans.flatMap((page) => page.items);
    expect(items.filter((item) => item.kind === 'move' && !item.continued)).toHaveLength(15);
    expect(items.filter((item) => item.kind === 'action')).toHaveLength(75);
    for (const [index, page] of plans.entries()) {
      const room = PATH_PLAN_PDF.pageHeight - (index === 0 ? PATH_PLAN_PDF.introHeight : 0);
      expect(page.items.reduce((sum, item) => sum + planItemHeight(item), 0)).toBeLessThanOrEqual(
        room
      );
      expect(page.items.at(-1)!.kind).not.toBe('move');
      if (index > 0) {
        expect(page.items[0]!.kind).toBe('move');
      }
    }
    expect(items.some((item) => item.kind === 'move' && item.continued)).toBe(true);
  });
});

describe('paginatePlanItems', () => {
  const action = (summary: string): PdfPlanItem => ({
    kind: 'action',
    type: 'lead',
    typeLabel: 'Lead',
    start: null,
    summary,
    detail: 'x'.repeat(PATH_PLAN_PDF.lineChars * 3),
    meta: '1 month · Low effort',
    gaps: 'Builds: a'
  });

  it('keeps a short plan on one page', () => {
    const items: PdfPlanItem[] = [
      { kind: 'move', title: 'Move 1', roughTime: 'About a year', continued: false },
      action('a')
    ];
    expect(paginatePlanItems(items)).toEqual([items]);
  });

  it('counts the lines a wrapped action takes', () => {
    expect(planItemHeight(action('a'))).toBe(
      PATH_PLAN_PDF.actionBase + (0 + 3 + 1) * PATH_PLAN_PDF.lineHeight + PATH_PLAN_PDF.gap
    );
    expect(planItemHeight({ kind: 'watch-out', label: 'Watch out', title: 't', detail: 'd' })).toBe(
      PATH_PLAN_PDF.watchOutBase + PATH_PLAN_PDF.lineHeight + PATH_PLAN_PDF.gap
    );
  });

  it('returns no pages for no items', () => {
    expect(paginatePlanItems([])).toEqual([]);
  });

  it('starts a page with the moves not planned yet, under no repeated move heading (paths-dive-length)', () => {
    const move: PdfPlanItem = {
      kind: 'move',
      title: 'Move 1',
      roughTime: 'About a year',
      continued: false
    };
    const unplanned: PdfPlanItem = { kind: 'unplanned', title: 'Moves 2 to 3', detail: 'B → C' };
    // as many actions as fill the page, so the notice is the one that moves to the next
    const lastPages = Array.from({ length: 40 }, (_, n) =>
      paginatePlanItems([
        move,
        ...Array.from({ length: n + 1 }, (_, a) => action(`${a}`)),
        unplanned
      ]).at(-1)!
    );
    const alone = lastPages.find((page) => page[0]!.kind !== 'action' && page.length <= 2);
    expect(alone).toEqual([unplanned]);
  });
});
