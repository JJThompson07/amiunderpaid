import { describe, expect, it } from 'vitest';
import type {
  CareerPathStepView,
  CareerPathView,
  PathTreeFilters,
  UnlockedCareerPathTree
} from '~~/shared/utils/skills';
import { DEFAULT_PATH_FILTERS } from '~~/shared/utils/skills';
import {
  allowedNextNodeIds,
  areaLabelsByPath,
  boxInView,
  buildChosenPathView,
  buildGroupedWebLayout,
  buildLockedWebPlaceholders,
  buildPathWebLayout,
  canDiveRoute,
  canStopChosenPath,
  carryOverKey,
  changedFilter,
  chosenGraph,
  diveButtonState,
  diveRouteOf,
  extendDiveOptions,
  familyAreaPalette,
  filterLabel,
  formatGain,
  formatHardRequirementReason,
  formatPayChange,
  GROUP_AREA_PALETTES,
  GROUPED_WEB_SPACING,
  groupedHighlight,
  type GroupedWebAreaInput,
  hiddenReasonLines,
  highlightedGraphForNode,
  isCloseMove,
  jobTitleOf,
  keepGoingFrom,
  PATH_ACTION_STYLES,
  PATH_SHADES,
  pathKeyOf,
  pathReasonText,
  RATING_CLASSES,
  routesContainingJob,
  routesThroughNode,
  routeSummary,
  selectWebRoutes,
  sharedPrefixForNode,
  socsWithoutPay,
  STEP_GAPS_SHOWN,
  stepGapsLine,
  treePathViews,
  WEB_GEOMETRY,
  type WebEdge,
  webEdgeId,
  webNodeId,
  YOU_NOW_ID
} from '../pathsView';
import { DEFAULT_TOOL_COSTS } from '~~/shared/utils/credits';

const t = (key: string, params?: Record<string, unknown>): string =>
  params ? `${key}(${JSON.stringify(params)})` : key;

describe('pathsView', () => {
  it('has a shade for every level and a class for every rating', () => {
    expect(PATH_SHADES).toHaveLength(5);
    expect(PATH_SHADES[4]!.box).toContain('bg-primary-800');
    expect(Object.keys(RATING_CLASSES)).toEqual(['strong', 'good', 'possible']);
  });

  it('says how well skills carry over by the weakest move', () => {
    expect(carryOverKey(0.3)).toBe('well');
    expect(carryOverKey(0.2)).toBe('carry');
    expect(carryOverKey(0.19)).toBe('some');
  });

  it('builds the reason line from the skills and the pay against theirs', () => {
    expect(pathReasonText({ weakestOverlap: 0.32, gainOverUserPct: 0.64 }, t)).toBe(
      'account.paths.reason.well · account.paths.reason.pay-up({"pct":64})'
    );
    expect(pathReasonText({ weakestOverlap: 0.25, gainOverUserPct: -0.1 }, t)).toBe(
      'account.paths.reason.carry · account.paths.reason.pay-down({"pct":10})'
    );
    expect(pathReasonText({ weakestOverlap: 0.1, gainOverUserPct: 0.001 }, t)).toBe(
      'account.paths.reason.some · account.paths.reason.pay-same'
    );
    expect(pathReasonText({ weakestOverlap: 0.1, gainOverUserPct: null }, t)).toBe(
      'account.paths.reason.some'
    );
  });

  it('formats a step change and the end gain, rounded, with the same pay as same', () => {
    expect(formatPayChange(4520, 'GBP', t)).toBe('+£4,500');
    expect(formatPayChange(-1230, 'USD', t)).toBe('−$1,200');
    expect(formatPayChange(300, 'GBP', t)).toBe('account.paths.step.same');
    expect(formatPayChange(null, 'GBP', t)).toBe('');
    expect(formatGain(58000, 46000, 'GBP', t)).toBe('+£12,000');
    expect(formatGain(40000, 46000, 'GBP', t)).toBe('−£6,000');
    expect(formatGain(46200, 46000, 'GBP', t)).toBe('account.paths.row.about-same');
    expect(formatGain(null, 46000, 'GBP', t)).toBe('');
    expect(formatGain(50000, null, 'GBP', t)).toBe('');
  });

  it('shortens a route of more than three moves to the first, a count and the end', () => {
    const steps = ['A', 'B', 'C', 'D', 'E'].map((title) => ({ title }));
    expect(routeSummary(steps)).toEqual([
      { kind: 'step', title: 'A', end: false },
      { kind: 'more', count: 3 },
      { kind: 'step', title: 'E', end: true }
    ]);
    expect(routeSummary(steps.slice(0, 2))).toEqual([
      { kind: 'step', title: 'A', end: false },
      { kind: 'step', title: 'B', end: true }
    ]);
  });
});

const step = (soc: string, overlap: number, typicalPay: number | null): CareerPathStepView => ({
  soc,
  title: `Job ${soc}`,
  groupTitle: `Group ${soc}`,
  overlap,
  typicalPay,
  typicalPayNational: false,
  payChange: null,
  payChangePct: null
});

const route = (
  steps: CareerPathStepView[],
  label: CareerPathView['label'] = 'good'
): CareerPathView => ({
  steps,
  label,
  weakestOverlap: Math.min(...steps.map((s) => s.overlap)),
  endPay: steps.at(-1)!.typicalPay,
  gainOverUserPct: null
});

// A shares move 1 with B and its first two moves with C; D goes its own way from move 1
const A = step('A', 0.3, 50_000);
const B = step('B', 0.29, 60_000);
const C = step('C', 0.4, 70_000);
const D = step('D', 0.1, 40_000);
const E = step('E', 0.35, null);
const paths: CareerPathView[] = [
  route([A, B], 'strong'),
  route([A, B, C], 'good'),
  route([D, E, C], 'possible'),
  route([A, E], 'good')
];

describe('pathsView web', () => {
  it('counts a box as in view only when it clears the edges and the zoom buttons', () => {
    const size = { width: 800, height: 500 };
    const at = { x: 0, y: 0, zoom: 1 };
    const box = (
      x: number,
      y: number
    ): { x: number; y: number; width: number; height: number } => ({
      x,
      y,
      width: 200,
      height: 100
    });
    expect(boxInView(box(100, 100), at, size)).toBe(true);
    // its middle is on screen, but it is cut off by an edge or sits under the zoom buttons
    expect(boxInView(box(-50, 100), at, size)).toBe(false);
    expect(boxInView(box(100, -40), at, size)).toBe(false);
    expect(boxInView(box(560, 100), at, size)).toBe(false);
    expect(boxInView(box(100, 420), at, size)).toBe(false);
    // pan and zoom move and scale it
    expect(boxInView(box(560, 100), { x: -100, y: 0, zoom: 1 }, size)).toBe(true);
    expect(boxInView(box(300, 100), { x: 0, y: 0, zoom: 2 }, size)).toBe(false);
  });

  it('reads a close move at 0.30 or more', () => {
    expect(isCloseMove(0.3)).toBe(true);
    expect(isCloseMove(0.299)).toBe(false);
  });

  it('draws a job reached at the same move once, with every route through it and its end', () => {
    const layout = buildPathWebLayout(paths, 45_000, 'across');
    expect(layout.jobs.map((node) => node.id)).toEqual(['1:A', '2:B', '3:C', '1:D', '2:E']);
    const a = layout.jobs.find((node) => node.id === '1:A')!;
    expect(a.pathIndices).toEqual([0, 1, 3]);
    expect(a.isEnd).toBe(false);
    const b = layout.jobs.find((node) => node.id === '2:B')!;
    expect(b.isEnd).toBe(true);
    expect(layout.jobs.find((node) => node.id === '2:E')!.pathIndices).toEqual([2, 3]);
    expect(layout.columnSizes).toEqual([2, 2, 1]);
  });

  it('shades boxes by pay, from their own pay up to the best paid', () => {
    const layout = buildPathWebLayout(paths, 45_000, 'across');
    const shade = (id: string): number => layout.jobs.find((node) => node.id === id)!.shade;
    expect(shade('3:C')).toBe(4);
    expect(shade('1:D')).toBe(0);
    expect(shade('2:E')).toBe(0);
  });

  it('draws one line per pair of boxes, solid for a close move and dashed for a bigger one', () => {
    const layout = buildPathWebLayout(paths, 45_000, 'across');
    const edge = (id: string): WebEdge => layout.edges.find((e) => e.id === id)!;
    expect(layout.edges).toHaveLength(7);
    expect(edge(webEdgeId(YOU_NOW_ID, '1:A'))).toMatchObject({
      kind: 'solid',
      pathIndices: [0, 1, 3]
    });
    expect(edge('1:A->2:B').kind).toBe('dashed');
    expect(edge('you-now->1:D').kind).toBe('dashed');
  });

  it('lays the columns out left to right across and the rows top to bottom down', () => {
    const across = buildPathWebLayout(paths, 45_000, 'across');
    const g = WEB_GEOMETRY.across;
    const a = across.jobs.find((node) => node.id === '1:A')!;
    const d = across.jobs.find((node) => node.id === '1:D')!;
    const b = across.jobs.find((node) => node.id === '2:B')!;
    expect(d.x).toBe(a.x);
    expect(d.y - a.y).toBe(g.job.h + g.gap);
    expect(b.x - a.x).toBe(g.pitch);
    expect(a).toMatchObject({ width: g.job.w, height: g.job.h });
    // "You now" sits level with the middle of move 1's two boxes
    expect(across.you.y + across.you.height / 2).toBe(g.label + (2 * g.job.h + g.gap) / 2);
    expect(across.labels.map((label) => label.move)).toEqual([0, 1, 2, 3]);
    // no heading for a move no path reaches
    const short = buildPathWebLayout([paths[0]!, paths[3]!], 45_000, 'across');
    expect(short.labels.map((label) => label.move)).toEqual([0, 1, 2]);
    expect(buildLockedWebPlaceholders(short, 0).labels).toEqual([]);
    expect(buildLockedWebPlaceholders(short, 10).labels.map((label) => label.move)).toEqual([3]);
    expect(buildLockedWebPlaceholders(across, 10).labels).toEqual([]);

    const down = buildPathWebLayout(paths, 45_000, 'down');
    const gd = WEB_GEOMETRY.down;
    const da = down.jobs.find((node) => node.id === '1:A')!;
    const dd = down.jobs.find((node) => node.id === '1:D')!;
    const db = down.jobs.find((node) => node.id === '2:B')!;
    expect(dd.y).toBe(da.y);
    expect(dd.x - da.x).toBe(gd.job.w + gd.gap);
    expect(db.y - da.y).toBe(gd.pitch);
    expect(down.you.x + down.you.width / 2).toBe((2 * gd.job.w + gd.gap) / 2);
    expect(down.labels).toEqual([]);
  });

  it('copes with no paths', () => {
    const layout = buildPathWebLayout([], null, 'down');
    expect(layout.jobs).toEqual([]);
    expect(layout.columnSizes).toEqual([]);
    expect(layout.you.x).toBe((WEB_GEOMETRY.down.job.w - WEB_GEOMETRY.down.you.w) / 2);
  });

  it('adds blurred ghosts after the real boxes only when routes are locked', () => {
    const layout = buildPathWebLayout(paths, 45_000, 'across');
    expect(buildLockedWebPlaceholders(layout, 0)).toEqual({ nodes: [], edges: [], labels: [] });
    const ghosts = buildLockedWebPlaceholders(layout, 780);
    expect(ghosts.nodes.map((node) => node.id)).toEqual([
      'ghost-1-0',
      'ghost-2-0',
      'ghost-3-0',
      'ghost-3-1'
    ]);
    const g = WEB_GEOMETRY.across;
    // after move 1's two real boxes, and move 3's one
    expect(ghosts.nodes[0]!.y).toBe(g.label + 2 * (g.job.h + g.gap));
    expect(ghosts.nodes[2]!.y).toBe(g.label + 1 * (g.job.h + g.gap));
    expect(ghosts.edges.map((edge) => edge.id)).toEqual([
      'you-now->ghost-1-0',
      'ghost-1-0->ghost-2-0',
      'ghost-2-0->ghost-3-0',
      'ghost-2-0->ghost-3-1'
    ]);
    expect(ghosts.edges.every((edge) => edge.kind === 'ghost')).toBe(true);
    // nothing from a route: only shapes
    expect(JSON.stringify(ghosts)).not.toContain('Job');
  });

  it('finds the routes through a tapped box, and none for You now or nothing', () => {
    expect(routesThroughNode(paths, '1:A').matchingIndices).toEqual([0, 1, 3]);
    expect(routesThroughNode(paths, '3:C').routes).toEqual([paths[1], paths[2]]);
    expect(routesThroughNode(paths, null).matchingIndices).toEqual([]);
    expect(routesThroughNode(paths, YOU_NOW_ID).matchingIndices).toEqual([]);
    expect(routesThroughNode(paths, 'bad').matchingIndices).toEqual([]);
  });

  it('lights up every box and line of the routes through a tapped box', () => {
    const lit = highlightedGraphForNode(paths, '2:E');
    expect([...lit.nodeIds].sort()).toEqual(['1:A', '1:D', '2:E', '3:C', 'you-now']);
    expect(lit.edgeIds).toContain('2:E->3:C');
    expect(lit.edgeIds).not.toContain('1:A->2:B');
    expect(highlightedGraphForNode(paths, YOU_NOW_ID).nodeIds.size).toBe(0);
  });

  it('fills in the moves every route through a box shares', () => {
    // one route: its whole way there
    expect(sharedPrefixForNode(paths, '2:B')).toEqual(['1:A', '2:B']);
    // routes part at move 1
    expect(sharedPrefixForNode(paths, '2:E')).toEqual([]);
    expect(sharedPrefixForNode(paths, '3:C')).toEqual([]);
    expect(sharedPrefixForNode(paths, '1:A')).toEqual(['1:A']);
    expect(sharedPrefixForNode(paths, null)).toEqual([]);
    expect(sharedPrefixForNode(paths, '9:Z')).toEqual([]);
  });

  it('allows only the next boxes along the free routes, and stops only where one ends', () => {
    expect(allowedNextNodeIds(paths, []).sort()).toEqual(['1:A', '1:D']);
    expect(allowedNextNodeIds(paths, ['1:A']).sort()).toEqual(['2:B', '2:E']);
    expect(allowedNextNodeIds(paths, ['1:A', '2:B'])).toEqual(['3:C']);
    expect(allowedNextNodeIds(paths, ['1:A', '2:B', '3:C'])).toEqual([]);
    expect(allowedNextNodeIds(paths, ['1:D', '2:B'])).toEqual([]);
    expect(canStopChosenPath(paths, [])).toBe(false);
    expect(canStopChosenPath(paths, ['1:A'])).toBe(false);
    expect(canStopChosenPath(paths, ['1:A', '2:B'])).toBe(true);
    expect(canStopChosenPath(paths, ['1:D', '2:E'])).toBe(false);
  });

  it('lights up only the chosen part of the route', () => {
    const lit = chosenGraph(paths, ['1:A', '2:B']);
    expect([...lit.nodeIds].sort()).toEqual(['1:A', '2:B', 'you-now']);
    expect([...lit.edgeIds]).toEqual(['you-now->1:A', '1:A->2:B']);
    expect(chosenGraph(paths, ['1:D', '2:B']).nodeIds.size).toBe(0);
  });

  it('builds the chosen path as a list row, with whether it can stop or go on', () => {
    expect(buildChosenPathView(paths, [], 45_000)).toBeNull();
    expect(buildChosenPathView(paths, ['1:D', '2:B'], 45_000)).toBeNull();
    const partway = buildChosenPathView(paths, ['1:A'], 45_000)!;
    expect(partway.canStop).toBe(false);
    expect(partway.hasNext).toBe(true);
    expect(partway.path.steps).toEqual([A]);
    const stop = buildChosenPathView(paths, ['1:A', '2:B'], 50_000)!;
    expect(stop).toMatchObject({ canStop: true, hasNext: true });
    expect(stop.path).toMatchObject({ label: 'strong', weakestOverlap: 0.29, endPay: 60_000 });
    expect(stop.path.gainOverUserPct).toBeCloseTo(0.2);
    const end = buildChosenPathView(paths, ['1:A', '2:E'], null)!;
    expect(end).toMatchObject({ canStop: true, hasNext: false });
    expect(end.path.gainOverUserPct).toBeNull();
    expect(end.path.endPay).toBeNull();
  });

  it('names boxes by move and job', () => {
    expect(webNodeId(2, '2136')).toBe('2:2136');
  });
});

describe('pathsView unlocked tree (paths-unlock)', () => {
  const TREE: Pick<UnlockedCareerPathTree, 'j'> = {
    j: {
      A: { t: 'Analyst', g: 'Analysts', p: 50000, m: false, h: false },
      B: {
        t: 'Teacher',
        g: 'Teachers',
        p: 40000,
        m: false,
        h: true,
        q: [{ k: 'rpr_licence', n: 'School Teacher', u: 'https://example.test/rpr' }]
      },
      C: { t: 'Director', g: 'Directors', p: 90000, m: true, h: false }
    }
  };
  const ROUTES = Array.from({ length: 30 }, (_, index) => ({
    s: index === 29 ? ['A', 'C'] : ['A'],
    o: index === 29 ? [0.4, 0.2] : [0.4],
    sc: 0.9
  }));
  const views = treePathViews(TREE, ROUTES, { A: { typicalPay: 52000, national: false } }, 46000);

  it('turns tree routes into rows with the pay fetched so far and each step’s reasons', () => {
    expect(views[0]).toMatchObject({
      label: 'strong',
      endPay: 52000,
      steps: [{ soc: 'A', title: 'Analyst', typicalPay: 52000, payChange: 6000 }]
    });
    const [withB] = treePathViews(TREE, [{ s: ['B'], o: [0.3], sc: 0.4 }], {}, null);
    expect(withB!.steps[0]!.hardRequirements).toEqual(TREE.j.B!.q);
    expect(withB!.endPay).toBeNull();
    expect(pathKeyOf(views[29]!)).toBe('A>C');
  });

  it('draws the strongest 25, all on Show all, and the chosen path always', () => {
    const first = selectWebRoutes(views, null, false);
    expect(first).toMatchObject({ total: 30, capped: true });
    expect(first.paths).toHaveLength(25);
    const chosen = views[29]!;
    expect(selectWebRoutes(views, chosen, false).paths.at(-1)).toBe(chosen);
    expect(selectWebRoutes(views, chosen, true).paths).toHaveLength(30);
    expect(selectWebRoutes(views.slice(0, 3), views[0]!, false)).toMatchObject({
      total: 3,
      capped: false
    });
    expect(selectWebRoutes(views.slice(0, 3), views[0]!, false).paths).toHaveLength(3);
  });

  it('lists the jobs still without pay, once each', () => {
    expect(socsWithoutPay(views, { A: { typicalPay: 1, national: false } })).toEqual(['C']);
    expect(socsWithoutPay(views, {})).toEqual(['A', 'C']);
  });

  it('words each kind of requirement, linking only its official source', () => {
    expect(
      formatHardRequirementReason({ k: 'rpr_licence', n: 'School Teacher', u: 'https://x.test' }, t)
    ).toEqual({
      text: 'account.paths.requirements.rpr_licence({"name":"School Teacher","count":0})',
      source: 'account.paths.requirements.source.rpr',
      url: 'https://x.test'
    });
    expect(
      formatHardRequirementReason({ k: 'state', n: 'Physician', c: 51, u: 'https://w.test' }, t)
    ).toMatchObject({ source: 'account.paths.requirements.source.us-licences' });
    expect(formatHardRequirementReason({ k: 'professional_body', n: 'RICS' }, t)).toMatchObject({
      source: null,
      url: null
    });
    // a link that isn't http(s) is never drawn
    expect(
      formatHardRequirementReason({ k: 'govuk_licence', n: 'HGV', u: 'javascript:alert(1)' }, t)
    ).toMatchObject({ source: null, url: null });
  });

  it('names filters and the one that changed', () => {
    const cut: PathTreeFilters = { ...DEFAULT_PATH_FILTERS, maxPayCut: 0.2 };
    expect(filterLabel('maxPayCut', cut, t)).toBe(
      'account.paths.filters.max-pay-cut-chip({"pct":20})'
    );
    expect(filterLabel('maxPayCut', DEFAULT_PATH_FILTERS, t)).toBe(
      'account.paths.filters.max-pay-cut'
    );
    expect(filterLabel('noManagement', cut, t)).toBe('account.paths.filters.no-management');
    expect(changedFilter(DEFAULT_PATH_FILTERS, cut)).toBe('maxPayCut');
    expect(changedFilter(cut, cut)).toBeNull();
  });

  it('says why the filters hide a chosen path, by the steps that trip them', () => {
    expect(
      hiddenReasonLines(
        [
          { filter: 'noManagement', socs: ['C'] },
          { filter: 'fewerBigChanges', socs: ['Z'] }
        ],
        views[29]!,
        t
      )
    ).toEqual([
      { filter: 'noManagement', text: 'account.paths.hidden.no-management({"job":"Director"})' },
      { filter: 'fewerBigChanges', text: 'account.paths.hidden.fewer-big-changes({"job":""})' }
    ]);
  });

  it('says a last job with no published pay has no figure, not that it pays less', () => {
    const path = (typicalPay: number | null): Pick<CareerPathView, 'steps'> => ({
      steps: [{ ...views[0]!.steps[0]!, soc: 'T', title: 'Tax adviser', typicalPay }]
    });
    const reasons = [{ filter: 'samePayOrMore' as const, socs: ['T'] }];
    expect(hiddenReasonLines(reasons, path(null), t)[0]!.text).toBe(
      'account.paths.hidden.same-pay-or-more-no-pay({"job":"Tax adviser"})'
    );
    expect(hiddenReasonLines(reasons, path(40000), t)[0]!.text).toBe(
      'account.paths.hidden.same-pay-or-more({"job":"Tax adviser"})'
    );
    // their own job has no figure either
    const national = (
      hasStartPay: boolean,
      endPay: number | null
    ): { hasStartPay: boolean; hasPay: (soc: string) => boolean } => ({
      hasStartPay,
      hasPay: (soc) => soc === 'T' && endPay !== null
    });
    expect(hiddenReasonLines(reasons, path(40000), t, national(false, 40000))[0]!.text).toBe(
      'account.paths.hidden.same-pay-or-more-no-pay({"job":"Tax adviser"})'
    );
    // no work area: no local pay on the step, but the national figures compare, so it pays less
    expect(hiddenReasonLines(reasons, path(null), t, national(true, 40000))[0]!.text).toBe(
      'account.paths.hidden.same-pay-or-more({"job":"Tax adviser"})'
    );
  });
});

describe('skill gaps and Keep going (openspec paths-gaps-and-report)', () => {
  const tt = (key: string, params: Record<string, unknown> = {}): string =>
    `${key}${JSON.stringify(params)}`;
  type Gaps = Parameters<typeof stepGapsLine>[0];
  const gaps = (labels: string[], extra: Partial<Gaps> = {}): Gaps => ({
    mode: 'job' as const,
    gaps: labels.map((l, index) => ({ id: String(index), l })),
    noListedSkills: false,
    fromTitle: 'Programmers',
    ...extra
  });

  it('lists the first few skills to build, then how many more', () => {
    const labels = Array.from({ length: STEP_GAPS_SHOWN + 2 }, (_, index) => `S${String(index)}`);
    expect(stepGapsLine(gaps(labels), tt)).toEqual({
      items: labels.slice(0, STEP_GAPS_SHOWN),
      more: 'account.reports.path.gaps.more{"count":2}',
      empty: null
    });
    expect(stepGapsLine(gaps(labels), tt, true)).toEqual({
      items: labels,
      more: null,
      empty: null
    });
  });

  it('says when a job lists no skills, or there is nothing new against the CV or the job before', () => {
    expect(stepGapsLine(gaps([], { noListedSkills: true }), tt).empty).toBe(
      'account.reports.path.gaps.none-listed{}'
    );
    expect(stepGapsLine(gaps([]), tt).empty).toBe(
      'account.reports.path.gaps.none-job{"job":"Programmers"}'
    );
    expect(stepGapsLine(gaps([], { mode: 'cv' }), tt).empty).toBe(
      'account.reports.path.gaps.none-cv{"job":"Programmers"}'
    );
  });

  it('keeps going from a path’s end job', () => {
    expect(
      keepGoingFrom({
        steps: [
          { soc: '2133', title: 'Analysts' },
          { soc: '2136', title: 'Engineers' }
        ] as CareerPathStepView[]
      })
    ).toEqual({ soc: '2136', title: 'Engineers' });
    expect(keepGoingFrom({ steps: [] })).toBeNull();
  });
});

describe('the path dive (openspec paths-dive)', () => {
  it('offers a plan only on a route that never comes back to a job on it', () => {
    expect(canDiveRoute(['2133', '1137'], '2134')).toBe(true);
    expect(canDiveRoute(['2133', '1137', '2133'], '2134')).toBe(false);
    expect(canDiveRoute(['2133', '2134'], '2134')).toBe(false);
    expect(canDiveRoute(['2133', '2134'], null)).toBe(true);
  });

  const path = (socs: string[]): Pick<CareerPathView, 'steps'> => ({
    steps: socs.map((soc) => ({ soc }) as CareerPathStepView)
  });

  it('gives each action type its own tile, label, badge and icon', () => {
    expect(Object.keys(PATH_ACTION_STYLES)).toEqual(['learn', 'practise', 'lead', 'get_seen']);
    expect(PATH_ACTION_STYLES.learn).toMatchObject({
      tile: 'bg-violet-600',
      badge: 'bg-violet-50 text-violet-700'
    });
    expect(PATH_ACTION_STYLES.lead.tile).toBe('bg-plum-600');
    expect(PATH_ACTION_STYLES.get_seen.badge).toBe('bg-slate-100 text-slate-700');
    for (const style of Object.values(PATH_ACTION_STYLES)) {
      expect(style.icon).toBeTruthy();
    }
  });

  it('asks for a tree path alone, and a Keep going path joined to the moves before it', () => {
    expect(diveRouteOf(null, path(['2133', '1137']))).toEqual({
      socs: ['2133', '1137'],
      segmentLengths: [2]
    });
    expect(diveRouteOf({ socs: ['2133', '1137'], segmentLengths: [2] }, path(['1150']))).toEqual({
      socs: ['2133', '1137', '1150'],
      segmentLengths: [2, 1]
    });
  });

  it('shows the plan, the writing state, the one-at-a-time state or the offer', () => {
    const dives = { '2133>1137': { diveId: '2134__2133_1137' } };
    const writing = { socs: ['2133', '1137'], status: 'writing' as const };
    // one from before length pricing covers its whole route
    expect(diveButtonState(['2133', '1137'], dives, null)).toEqual({
      kind: 'ready',
      diveId: '2134__2133_1137',
      plannedMoves: 2,
      totalMoves: 2
    });
    // a part plan says how much it covers (openspec paths-dive-length)
    const part = { 'A>B>C>D': { diveId: 'x', plannedMoves: 3, totalMoves: 4 } };
    expect(diveButtonState(['A', 'B', 'C', 'D'], part, null)).toEqual({
      kind: 'ready',
      diveId: 'x',
      plannedMoves: 3,
      totalMoves: 4
    });
    // a rewrite running on a path with a plan shows that it is writing
    expect(diveButtonState(['2133', '1137'], dives, writing)).toEqual({ kind: 'writing' });
    expect(diveButtonState(['2133'], dives, writing)).toEqual({ kind: 'busy' });
    expect(diveButtonState(['2133'], dives, { ...writing, status: 'failed' })).toEqual({
      kind: 'start'
    });
    expect(diveButtonState(['2133'], {}, null)).toEqual({ kind: 'start' });
  });
});

describe('extendDiveOptions (openspec paths-dive-length)', () => {
  it('offers each longer length at the gap between its price and the plan’s', () => {
    // 14 moves: 5 (2 credits), 10 (3), all 14 (4); planned 5 so far
    expect(extendDiveOptions(14, 5, DEFAULT_TOOL_COSTS)).toEqual([
      { moves: 10, credits: 1 },
      { moves: 14, credits: 2 }
    ]);
    expect(extendDiveOptions(14, 10, DEFAULT_TOOL_COSTS)).toEqual([{ moves: 14, credits: 1 }]);
  });

  it('offers nothing once the plan covers the whole route', () => {
    expect(extendDiveOptions(4, 4, DEFAULT_TOOL_COSTS)).toEqual([]);
  });
});

describe('the grouped web (openspec paths-grouped-web)', () => {
  const s = GROUPED_WEB_SPACING;
  const area = (
    key: string,
    group: CareerPathView['label'],
    routes: CareerPathView[]
  ): GroupedWebAreaInput => ({
    key,
    group,
    familyCode: key.split(':')[1]!,
    paths: routes
  });
  const groups = [
    {
      group: 'strong' as const,
      areas: [
        area('strong:242', 'strong', [paths[0]!]),
        area('strong:113', 'strong', [paths[1]!]),
        area('strong:353', 'strong', [paths[3]!]),
        area('strong:412', 'strong', [paths[0]!, paths[3]!])
      ]
    },
    { group: 'possible' as const, areas: [area('possible:911', 'possible', [paths[2]!])] }
  ];

  it('stacks the groups, with up to 3 family areas a row across and one a row down', () => {
    const across = buildGroupedWebLayout(groups, 45_000, 'across');
    expect(across.map((group) => group.group)).toEqual(['strong', 'possible']);
    const [strong, possible] = across;
    // rows of 3: the fourth area starts a second row at the left
    expect(strong!.areas.map((a) => [a.x, a.y])).toEqual([
      [s.groupPad, s.groupHeader],
      [strong!.areas[1]!.x, s.groupHeader],
      [strong!.areas[2]!.x, s.groupHeader],
      [s.groupPad, strong!.areas[3]!.y]
    ]);
    expect(strong!.areas[1]!.x).toBe(s.groupPad + strong!.areas[0]!.width + s.areaGap);
    expect(strong!.areas[3]!.y).toBeGreaterThan(strong!.areas[0]!.y + strong!.areas[0]!.height);
    // each area is at least wide enough for its name, and holds its own web below its name
    for (const placed of strong!.areas) {
      expect(placed.width).toBeGreaterThanOrEqual(s.areaMinWidth);
      expect(placed.layout.you.x).toBe(placed.x + s.areaPad);
      expect(placed.layout.you.y).toBeGreaterThanOrEqual(placed.y + s.areaHeader);
      for (const job of placed.layout.jobs) {
        expect(job.x + job.width).toBeLessThanOrEqual(placed.x + placed.width);
        expect(job.y + job.height).toBeLessThanOrEqual(placed.y + placed.height);
      }
    }
    // the next group starts below, and both are as wide as the widest
    expect(possible!.y).toBe(strong!.y + strong!.height + s.groupGap);
    expect(possible!.width).toBe(strong!.width);

    const down = buildGroupedWebLayout(groups, 45_000, 'down');
    expect(new Set(down[0]!.areas.map((a) => a.x))).toEqual(new Set([s.groupPad]));
  });

  it('shades every area against the best pay drawn anywhere', () => {
    const [strong] = buildGroupedWebLayout(groups, 45_000, 'across');
    // B (60k) is the best paid in the first area alone, but C (70k) is drawn in the second
    const b = strong!.areas[0]!.layout.jobs.find((job) => job.step.soc === 'B')!;
    expect(b.shade).toBeLessThan(4);
    const c = strong!.areas[1]!.layout.jobs.find((job) => job.step.soc === 'C')!;
    expect(c.shade).toBe(4);
    expect(buildGroupedWebLayout([], null, 'across')).toEqual([]);
  });

  it('lights a tapped box in every area whose routes pass through it', () => {
    const lit = groupedHighlight(
      groups.flatMap((group) => group.areas),
      webNodeId(1, 'A')
    );
    expect([...lit.get('strong:242')!.nodeIds]).toEqual([YOU_NOW_ID, '1:A', '2:B']);
    expect([...lit.get('strong:353')!.nodeIds]).toEqual([YOU_NOW_ID, '1:A', '2:E']);
    expect(lit.get('possible:911')!.nodeIds.size).toBe(0);
  });

  it('lights the same job at a later move in another area', () => {
    const later = area('strong:999', 'strong', [route([D, A])]);
    const lit = groupedHighlight([groups[0]!.areas[0]!, later], webNodeId(1, 'A'));
    expect([...lit.get('strong:999')!.nodeIds]).toEqual([YOU_NOW_ID, '1:D', '2:A']);
    expect(routesContainingJob([route([D, A]), route([B])], webNodeId(1, 'A'))).toHaveLength(1);
    expect(routesContainingJob([route([A])], null)).toEqual([]);
    expect(routesContainingJob([route([A])], YOU_NOW_ID)).toEqual([]);
    // its title is found by job, wherever it sits in the first route
    expect(jobTitleOf([route([D, A])], webNodeId(1, 'A'))).toBe(A.title);
    expect(jobTitleOf([], webNodeId(1, 'A'))).toBe('');
    expect(jobTitleOf([route([A])], null)).toBe('');
  });

  it('labels each drawn route with its fit and family', () => {
    const fit = (group: string): string => group.toUpperCase();
    expect(
      areaLabelsByPath(
        [
          { ...groups[0]!.areas[0]!, title: 'Finance professionals' },
          { ...groups[1]!.areas[0]!, title: '' }
        ],
        fit
      )
    ).toEqual({
      [pathKeyOf(paths[0]!)]: 'STRONG · Finance professionals',
      [pathKeyOf(paths[2]!)]: 'POSSIBLE'
    });
  });

  it('colours Most suited in the primary teal and the rest by their family', () => {
    expect(familyAreaPalette('strong', '242', 'uk').boxClass).toContain('primary');
    const good = familyAreaPalette('good', '242', 'uk');
    expect(good.boxClass).toBe('');
    expect(good.titleStyle.color).toBe('#4d7c0f');
    expect(good.boxStyle.backgroundColor).toMatch(/^#[0-9a-f]{6}$/);
    // a family with no colour yet is drawn in stone
    expect(familyAreaPalette('possible', '', 'usa').titleStyle.color).toBe('#57534e');
    expect(Object.keys(GROUP_AREA_PALETTES)).toEqual(['strong', 'good', 'possible']);
  });
});
