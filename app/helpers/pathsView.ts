// Display helpers for Define Your Path (openspec define-your-path, Phase 6b): the pay shading of
// each step, the rating pill, the reason line and a long route's short form. The server returns
// exact figures; money is rounded here for display only. 6c (openspec paths-web) adds the web: its
// layout, the routes through a tapped job, and choosing your own path move by move, all worked out
// from the free five the page already has.
import type { Component } from 'vue';
import { Eye, GraduationCap, Users, Wrench } from 'lucide-vue-next';
import { diveLengthOptions, extendDiveCostFor } from '~~/shared/utils/credits';
import type { ToolCreditCostMap } from '~~/shared/utils/credits';
import type { PathActionType, PathDiveJobView, PathDiveSummary } from '~~/shared/utils/pathDive';
import { generateColorScale } from '~~/shared/utils/color';
import type { ConsumerCountry } from '~~/shared/utils/consumerAccount';
import { familyColourSeedOf, PATH_WEB_FALLBACK_ROUTES } from '~~/shared/utils/pathGroups';
import {
  type CareerPathStepView,
  type CareerPathView,
  careerPathView,
  CLOSE_OVERLAP,
  maxFreePathPay,
  type PathFilterKey,
  type PathHiddenReason,
  type PathPays,
  type PathRatingLabel,
  type PathStepGaps,
  type PathTreeFilters,
  payShadeLevel,
  routeKey,
  type StoredTreeRoute,
  type TreeRequirementReason,
  treeRoutePath,
  type UnlockedCareerPathTree
} from '~~/shared/utils/skills';
import { formatMoney } from './moneyAndPlaceView';

type Translate = (key: string, params?: Record<string, unknown>) => string;
type Currency = 'GBP' | 'USD';

/** Within this of the pay before, a step reads as the same pay. */
export const SAME_PAY = 500;

/**
 * Each pay shade (`payShadeLevel`) as static classes, so Tailwind sees them: the step's box, its
 * muted text, and its marker on the closed row. Plain for the same pay or less, darkest primary at
 * the best-paid step among the free paths (the approved mock-up).
 */
export const PATH_SHADES: readonly { box: string; muted: string; mark: string }[] = [
  {
    box: 'border-slate-200 bg-white text-slate-900',
    muted: 'text-slate-500',
    mark: 'bg-slate-200'
  },
  {
    box: 'border-primary-100 bg-primary-50 text-slate-900',
    muted: 'text-primary-700',
    mark: 'bg-primary-100'
  },
  {
    box: 'border-primary-200 bg-primary-100 text-slate-900',
    muted: 'text-primary-800',
    mark: 'bg-primary-300'
  },
  // primary-700, not 600: white and primary-100 text on 600 fall below WCAG AA (4.35:1)
  {
    box: 'border-primary-700 bg-primary-700 text-white',
    muted: 'text-primary-100',
    mark: 'bg-primary-600'
  },
  {
    box: 'border-primary-800 bg-primary-800 text-white',
    muted: 'text-primary-200',
    mark: 'bg-primary-800'
  }
];

export const RATING_CLASSES: Record<PathRatingLabel, string> = {
  strong: 'bg-positive-100 text-positive-700',
  good: 'bg-secondary-100 text-secondary-700',
  possible: 'bg-warning-100 text-warning-800'
};

/** How well the weakest move's skills carry over, as the reason line's first half. */
export const carryOverKey = (weakestOverlap: number): 'well' | 'carry' | 'some' =>
  weakestOverlap >= CLOSE_OVERLAP ? 'well' : weakestOverlap >= 0.2 ? 'carry' : 'some';

/** "Skills carry over well · pay up 64%": the skills, then the end pay against theirs. */
export const pathReasonText = (
  path: Pick<CareerPathView, 'weakestOverlap' | 'gainOverUserPct'>,
  t: Translate
): string => {
  const skills = t(`account.paths.reason.${carryOverKey(path.weakestOverlap)}`);
  const gain = path.gainOverUserPct;
  if (gain === null) {
    return skills;
  }
  const pct = Math.round(Math.abs(gain) * 100);
  const pay =
    pct === 0
      ? t('account.paths.reason.pay-same')
      : t(`account.paths.reason.${gain > 0 ? 'pay-up' : 'pay-down'}`, { pct });
  return `${skills} · ${pay}`;
};

/** A change in pay: "+£4,500", "−£1,200", or "same" within `SAME_PAY`; empty with no figure. */
export const formatPayChange = (
  change: number | null,
  currency: Currency,
  t: Translate
): string => {
  if (change === null) {
    return '';
  }
  if (Math.abs(change) < SAME_PAY) {
    return t('account.paths.step.same');
  }
  return `${change > 0 ? '+' : '−'}${formatMoney(Math.abs(change), 100, currency)}`;
};

/** End pay against their own pay, for the closed row: "+£12,000" or "about the same". */
export const formatGain = (
  endPay: number | null,
  userPay: number | null,
  currency: Currency,
  t: Translate
): string => {
  if (endPay === null || userPay === null) {
    return '';
  }
  const gain = endPay - userPay;
  return Math.abs(gain) < SAME_PAY
    ? t('account.paths.row.about-same')
    : `${gain > 0 ? '+' : '−'}${formatMoney(Math.abs(gain), 100, currency)}`;
};

export type RoutePart =
  { kind: 'step'; title: string; end: boolean } | { kind: 'more'; count: number };

/** A closed row's route: every step, or for more than three moves the first, "+N more" and the end. */
export const routeSummary = (steps: readonly Pick<CareerPathStepView, 'title'>[]): RoutePart[] => {
  const last = steps.length - 1;
  if (steps.length > 3) {
    return [
      { kind: 'step', title: steps[0]!.title, end: false },
      { kind: 'more', count: steps.length - 2 },
      { kind: 'step', title: steps[last]!.title, end: true }
    ];
  }
  return steps.map((step, index) => ({ kind: 'step', title: step.title, end: index === last }));
};

// ---------------------------------------------------------------------------------------------
// The web (openspec paths-web, Phase 6c)

/** A close move (the line is solid, the step reads "Close move"); otherwise a bigger change. */
export const isCloseMove = (overlap: number): boolean => overlap >= CLOSE_OVERLAP;

export type WebDirection = 'down' | 'across';

export const YOU_NOW_ID = 'you-now';

/** Room kept clear around a Tabbed box: the zoom buttons take the web's top-right column. */
export const WEB_FOCUS_MARGIN = { side: 16, controls: 72 } as const;

/**
 * Whether a box (in web coordinates) sits wholly inside the visible web at the current pan and
 * zoom, clear of the edges and of the zoom buttons down the right.
 */
export const boxInView = (
  box: { x: number; y: number; width: number; height: number },
  viewport: { x: number; y: number; zoom: number },
  size: { width: number; height: number }
): boolean => {
  const left = box.x * viewport.zoom + viewport.x;
  const top = box.y * viewport.zoom + viewport.y;
  const right = left + box.width * viewport.zoom;
  const bottom = top + box.height * viewport.zoom;
  const { side, controls } = WEB_FOCUS_MARGIN;
  return (
    left >= side && top >= side && right <= size.width - controls && bottom <= size.height - side
  );
};

/** A job's box id: the same job reached at the same move by two routes is one box. */
export const webNodeId = (move: number, soc: string): string => `${move}:${soc}`;

/** A line's id, from one box to the next. */
export const webEdgeId = (from: string, to: string): string => `${from}->${to}`;

/**
 * Box sizes and spacing, in px at zoom 1: sized so two lines of title, two of group and the pay
 * always fit (the longest real titles, 72 characters UK and 112 US, clamp at two lines). On a
 * phone (down) pay and gain sit on their own lines, so its boxes are taller.
 */
export const WEB_GEOMETRY = {
  across: { you: { w: 176, h: 112 }, job: { w: 220, h: 148 }, pitch: 290, gap: 20, label: 32 },
  down: { you: { w: 184, h: 104 }, job: { w: 184, h: 156 }, pitch: 224, gap: 18, label: 0 }
} as const;

export type WebJobNode = {
  id: string;
  kind: 'job';
  move: number;
  x: number;
  y: number;
  width: number;
  height: number;
  step: CareerPathStepView;
  shade: 0 | 1 | 2 | 3 | 4;
  /** The free routes that pass through this box. */
  pathIndices: number[];
  /** One of the free routes ends here, so a chosen path may stop here. */
  isEnd: boolean;
};

export type WebYouNode = {
  id: typeof YOU_NOW_ID;
  kind: 'you-now';
  move: 0;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type WebGhostNode = {
  id: string;
  kind: 'ghost';
  move: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type WebNode = WebYouNode | WebJobNode | WebGhostNode;

export type WebEdge = {
  id: string;
  source: string;
  target: string;
  kind: 'solid' | 'dashed' | 'ghost';
  pathIndices: number[];
};

export type PathWebLayout = {
  direction: WebDirection;
  you: WebYouNode;
  jobs: WebJobNode[];
  edges: WebEdge[];
  /** Where each column's heading sits (across only: down shows the move inside each box). */
  labels: { move: number; x: number; y: number }[];
  /** How many real boxes each move has, 1 to 3. */
  columnSizes: number[];
};

/** A box's place: its move's column (across) or row (down), and its slot within it. */
const place = (direction: WebDirection, move: number, slot: number): { x: number; y: number } => {
  const g = WEB_GEOMETRY[direction];
  if (direction === 'across') {
    return {
      x: g.you.w + 70 + (move - 1) * g.pitch,
      y: g.label + slot * (g.job.h + g.gap)
    };
  }
  return {
    x: slot * (g.job.w + g.gap),
    y: g.you.h + 68 + (move - 1) * g.pitch
  };
};

/**
 * The free paths as boxes in columns by move ("You now", then moves 1 to 3), left to right across
 * or top to bottom down. Boxes keep the order they first appear in, strongest path first, which
 * keeps lines crossing least. Lines are solid for a close move and dashed for a bigger change.
 */
export const buildPathWebLayout = (
  paths: readonly CareerPathView[],
  userPay: number | null,
  direction: WebDirection,
  // the grouped web shades every area against the same best pay, so one key reads for all of them
  maxPay = maxFreePathPay(paths, userPay)
): PathWebLayout => {
  const g = WEB_GEOMETRY[direction];
  const jobs = new Map<string, WebJobNode>();
  const edges = new Map<string, WebEdge>();
  const columnSizes = [0, 0, 0];

  paths.forEach((path, pathIndex) => {
    let from: string = YOU_NOW_ID;
    path.steps.forEach((step, stepIndex) => {
      const move = stepIndex + 1;
      const id = webNodeId(move, step.soc);
      let node = jobs.get(id);
      if (!node) {
        const slot = columnSizes[stepIndex] ?? 0;
        columnSizes[stepIndex] = slot + 1;
        node = {
          id,
          kind: 'job',
          move,
          ...place(direction, move, slot),
          width: g.job.w,
          height: g.job.h,
          step,
          shade: payShadeLevel(step.typicalPay, userPay, maxPay),
          pathIndices: [],
          isEnd: false
        };
        jobs.set(id, node);
      }
      node.pathIndices.push(pathIndex);
      if (stepIndex === path.steps.length - 1) {
        node.isEnd = true;
      }
      const edgeId = webEdgeId(from, id);
      const edge = edges.get(edgeId);
      if (edge) {
        edge.pathIndices.push(pathIndex);
      } else {
        edges.set(edgeId, {
          id: edgeId,
          source: from,
          target: id,
          kind: isCloseMove(step.overlap) ? 'solid' : 'dashed',
          pathIndices: [pathIndex]
        });
      }
      from = id;
    });
  });

  // "You now" sits level with the middle of move 1's boxes
  const first = Math.max(columnSizes[0] ?? 0, 1);
  const span = first * g.job[direction === 'across' ? 'h' : 'w'] + (first - 1) * g.gap;
  const you: WebYouNode =
    direction === 'across'
      ? {
          id: YOU_NOW_ID,
          kind: 'you-now',
          move: 0,
          x: 0,
          y: g.label + (span - g.you.h) / 2,
          width: g.you.w,
          height: g.you.h
        }
      : {
          id: YOU_NOW_ID,
          kind: 'you-now',
          move: 0,
          x: (span - g.you.w) / 2,
          y: 0,
          width: g.you.w,
          height: g.you.h
        };

  const moves = Math.max(...paths.map((path) => path.steps.length), 0);
  return {
    direction,
    you,
    jobs: [...jobs.values()],
    edges: [...edges.values()],
    // a heading only for the moves that have boxes (the ghosts add theirs)
    labels: columnLabels(direction, 0, moves),
    columnSizes: columnSizes.slice(0, moves)
  };
};

/** Column headings across, from move `from` to `to` ("You now" is move 0); none down. */
const columnLabels = (
  direction: WebDirection,
  from: number,
  to: number
): PathWebLayout['labels'] =>
  direction === 'across'
    ? Array.from({ length: Math.max(to - from + 1, 0) }, (_, index) => {
        const move = from + index;
        return { move, x: move === 0 ? 0 : place('across', move, 0).x, y: 0 };
      })
    : [];

/** Where the locked ghosts go in each move: one in moves 1 and 2, two in move 3. */
const GHOSTS_PER_MOVE = [1, 1, 2] as const;

/**
 * Blurred placeholder boxes after the real ones in each move, with faint lines between them, when
 * more routes are locked. They are shapes only: nothing about a locked route reaches the browser.
 */
export const buildLockedWebPlaceholders = (
  layout: PathWebLayout,
  moreRoutes: number
): { nodes: WebGhostNode[]; edges: WebEdge[]; labels: PathWebLayout['labels'] } => {
  if (moreRoutes <= 0) {
    return { nodes: [], edges: [], labels: [] };
  }
  const g = WEB_GEOMETRY[layout.direction];
  const nodes: WebGhostNode[] = [];
  const edges: WebEdge[] = [];
  let previous: string = YOU_NOW_ID;
  GHOSTS_PER_MOVE.forEach((count, index) => {
    const move = index + 1;
    const start = layout.columnSizes[index] ?? 0;
    for (let n = 0; n < count; n += 1) {
      const id = `ghost-${move}-${n}`;
      nodes.push({
        id,
        kind: 'ghost',
        move,
        ...place(layout.direction, move, start + n),
        width: g.job.w,
        height: g.job.h
      });
      edges.push({
        id: webEdgeId(previous, id),
        source: previous,
        target: id,
        kind: 'ghost',
        pathIndices: []
      });
    }
    previous = `ghost-${move}-0`;
  });
  // headings for the moves only the ghosts reach
  const labels = columnLabels(
    layout.direction,
    layout.columnSizes.length + 1,
    GHOSTS_PER_MOVE.length
  );
  return { nodes, edges, labels };
};

const parseNodeId = (nodeId: string): { move: number; soc: string } | null => {
  const at = nodeId.indexOf(':');
  const move = Number(nodeId.slice(0, at));
  return at > 0 && Number.isInteger(move) && move > 0 ? { move, soc: nodeId.slice(at + 1) } : null;
};

/** The free routes through a box (none for "You now" or nothing tapped), in their ranked order. */
export const routesThroughNode = (
  paths: readonly CareerPathView[],
  nodeId: string | null
): { matchingIndices: number[]; routes: CareerPathView[] } => {
  const parsed = nodeId ? parseNodeId(nodeId) : null;
  if (!parsed) {
    return { matchingIndices: [], routes: [] };
  }
  const matchingIndices = paths.flatMap((path, index) =>
    path.steps[parsed.move - 1]?.soc === parsed.soc ? [index] : []
  );
  return { matchingIndices, routes: matchingIndices.map((index) => paths[index]!) };
};

/**
 * The free routes with a tapped box's job at any move (none for "You now" or nothing tapped): the
 * grouped web's tap (openspec paths-grouped-web), where the same job can sit at move 1 in one area
 * and move 2 in another.
 */
export const routesContainingJob = (
  paths: readonly CareerPathView[],
  nodeId: string | null
): CareerPathView[] => {
  const parsed = nodeId ? parseNodeId(nodeId) : null;
  return parsed ? paths.filter((path) => path.steps.some((step) => step.soc === parsed.soc)) : [];
};

/** A tapped box's job title, from its routes: found by job, as it can be at any move. */
export const jobTitleOf = (routes: readonly CareerPathView[], nodeId: string | null): string => {
  const soc = nodeId ? parseNodeId(nodeId)?.soc : undefined;
  return routes[0]?.steps.find((step) => step.soc === soc)?.title ?? '';
};

/** A route's box ids, move by move. */
const routeNodeIds = (path: CareerPathView): string[] =>
  path.steps.map((step, index) => webNodeId(index + 1, step.soc));

/** The boxes and lines a set of routes runs through, "You now" included. */
const graphOf = (
  routes: readonly CareerPathView[],
  steps?: number
): { nodeIds: Set<string>; edgeIds: Set<string> } => {
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  for (const route of routes) {
    nodeIds.add(YOU_NOW_ID);
    let from: string = YOU_NOW_ID;
    for (const id of routeNodeIds(route).slice(0, steps)) {
      nodeIds.add(id);
      edgeIds.add(webEdgeId(from, id));
      from = id;
    }
  }
  return { nodeIds, edgeIds };
};

/** What a tapped box lights up: every free route through it. Empty for none or "You now". */
export const highlightedGraphForNode = (
  paths: readonly CareerPathView[],
  nodeId: string | null
): { nodeIds: Set<string>; edgeIds: Set<string> } =>
  graphOf(routesThroughNode(paths, nodeId).routes);

/** The free routes that start with the chosen boxes. */
const routesMatching = (
  paths: readonly CareerPathView[],
  chosen: readonly string[]
): CareerPathView[] =>
  paths.filter((path) => {
    const ids = routeNodeIds(path);
    return ids.length >= chosen.length && chosen.every((id, index) => ids[index] === id);
  });

/**
 * The moves every route through a tapped box shares, from move 1, to fill in when they choose
 * from it ("Choose one of these"): up to and including the box itself when they all agree on the
 * way there, fewer where they part, none when they part at move 1.
 */
export const sharedPrefixForNode = (
  paths: readonly CareerPathView[],
  nodeId: string | null
): string[] => {
  const parsed = nodeId ? parseNodeId(nodeId) : null;
  const routes = routesThroughNode(paths, nodeId).routes.map(routeNodeIds);
  if (!parsed || !routes.length) {
    return [];
  }
  const prefix: string[] = [];
  for (let index = 0; index < parsed.move; index += 1) {
    const id = routes[0]![index]!;
    if (!routes.every((ids) => ids[index] === id)) {
      break;
    }
    prefix.push(id);
  }
  return prefix;
};

/** The boxes the lines allow next after the chosen ones (none once every route has ended). */
export const allowedNextNodeIds = (
  paths: readonly CareerPathView[],
  chosen: readonly string[]
): string[] => [
  ...new Set(
    routesMatching(paths, chosen).flatMap((path) => {
      const step = path.steps[chosen.length];
      return step ? [webNodeId(chosen.length + 1, step.soc)] : [];
    })
  )
];

/** A chosen path may stop only where one of the free routes ends. */
export const canStopChosenPath = (
  paths: readonly CareerPathView[],
  chosen: readonly string[]
): boolean =>
  chosen.length > 0 &&
  routesMatching(paths, chosen).some((path) => path.steps.length === chosen.length);

/** What a chosen path's lines and boxes light up. */
export const chosenGraph = (
  paths: readonly CareerPathView[],
  chosen: readonly string[]
): { nodeIds: Set<string>; edgeIds: Set<string> } => {
  const route = routesMatching(paths, chosen)[0];
  return route ? graphOf([route], chosen.length) : { nodeIds: new Set(), edgeIds: new Set() };
};

/**
 * The chosen path as a list row, built from the free route it follows (steps, pay and change are
 * that route's, cut where they stopped), with whether it may stop here and whether it can go on.
 */
export const buildChosenPathView = (
  paths: readonly CareerPathView[],
  chosen: readonly string[],
  userPay: number | null
): { path: CareerPathView; canStop: boolean; hasNext: boolean } | null => {
  const routes = routesMatching(paths, chosen);
  if (!chosen.length || !routes.length) {
    return null;
  }
  const exact = routes.find((path) => path.steps.length === chosen.length);
  const steps = routes[0]!.steps.slice(0, chosen.length);
  const endPay = steps.at(-1)!.typicalPay;
  const label: PathRatingLabel = (exact ?? routes[0]!).label;
  return {
    path: {
      steps,
      label,
      weakestOverlap: Math.min(...steps.map((step) => step.overlap)),
      endPay,
      gainOverUserPct:
        endPay !== null && userPay !== null && userPay > 0 ? (endPay - userPay) / userPay : null
    },
    canStop: Boolean(exact),
    hasNext: allowedNextNodeIds(paths, chosen).length > 0
  };
};

// ---------------------------------------------------------------------------------------------
// The unlocked tree (openspec paths-unlock, Phase 6d-2a)

/** A path's key: its job codes in order, the same as a stored route's. */
export const pathKeyOf = (path: Pick<CareerPathView, 'steps'>): string =>
  routeKey(path.steps.map((step) => step.soc));

/** Tree routes as page rows, with whatever pay has been fetched so far (none yet: no figure). */
export const treePathViews = (
  tree: Pick<UnlockedCareerPathTree, 'j'>,
  routes: readonly StoredTreeRoute[],
  pays: Readonly<PathPays>,
  userPay: number | null
): CareerPathView[] =>
  routes.map((route) =>
    careerPathView(treeRoutePath(route, tree.j), pays, userPay, (soc) => tree.j[soc]?.q)
  );

export type WebRouteSelection = {
  /** What the web draws: the strongest 25 (or all), and the chosen path when it isn't among them. */
  paths: CareerPathView[];
  /** How many routes pass the filters. */
  total: number;
  /** More pass than the web draws first, so Show all has something to add. */
  capped: boolean;
};

/**
 * The routes the web draws (6d-2 decisions): the strongest `PATH_WEB_FALLBACK_ROUTES` that pass the
 * filters, or all of them, and the chosen path always, even when it ranks lower or a filter hides it.
 */
export const selectWebRoutes = (
  paths: readonly CareerPathView[],
  chosen: CareerPathView | null,
  showAll: boolean
): WebRouteSelection => {
  const shown = showAll ? [...paths] : paths.slice(0, PATH_WEB_FALLBACK_ROUTES);
  const chosenKey = chosen ? pathKeyOf(chosen) : null;
  const drawn =
    chosen && !shown.some((path) => pathKeyOf(path) === chosenKey) ? [...shown, chosen] : shown;
  return { paths: drawn, total: paths.length, capped: paths.length > PATH_WEB_FALLBACK_ROUTES };
};

/** The jobs on these paths with no pay fetched yet, once each, for `GET /api/account/paths/pay`. */
export const socsWithoutPay = (
  paths: readonly Pick<CareerPathView, 'steps'>[],
  pays: Readonly<PathPays>
): string[] => [
  ...new Set(
    paths.flatMap((path) => path.steps.map((step) => step.soc)).filter((soc) => !pays[soc])
  )
];

/** Where a hard requirement's official source is, worded for its kind (none for a professional body). */
const REQUIREMENT_SOURCES: Readonly<Record<TreeRequirementReason['k'], string | null>> = {
  state: 'us-licences',
  federal: 'us-licences',
  rpr_licence: 'rpr',
  rpr_title: 'rpr',
  govuk_licence: 'govuk',
  professional_body: null
};

export type HardRequirementLine = {
  /** "Needs a licence: School Teacher". */
  text: string;
  /** "Regulated Professions Register", for the link; null with no source link. */
  source: string | null;
  url: string | null;
};

/**
 * A stored requirement reason as a short line (CODE_STANDARDS §6: the data names the licence, the
 * language files word it). Only an http(s) source is linked.
 */
export const formatHardRequirementReason = (
  reason: TreeRequirementReason,
  t: Translate
): HardRequirementLine => {
  const source = REQUIREMENT_SOURCES[reason.k];
  const url = reason.u && /^https?:\/\//.test(reason.u) ? reason.u : null;
  return {
    text: t(`account.paths.requirements.${reason.k}`, { name: reason.n, count: reason.c ?? 0 }),
    source: source && url ? t(`account.paths.requirements.source.${source}`) : null,
    url: source ? url : null
  };
};

/** A filter's name, for chips, the Undo button and the pinned path's Turn off button. */
export const filterLabel = (key: PathFilterKey, filters: PathTreeFilters, t: Translate): string =>
  key === 'maxPayCut' && filters.maxPayCut !== 'any'
    ? t('account.paths.filters.max-pay-cut-chip', { pct: Math.round(filters.maxPayCut * 100) })
    : t(`account.paths.filters.${FILTER_KEY_NAMES[key]}`);

const FILTER_KEY_NAMES: Readonly<Record<PathFilterKey, string>> = {
  maxPayCut: 'max-pay-cut',
  samePayOrMore: 'same-pay-or-more',
  noManagement: 'no-management',
  fewerBigChanges: 'fewer-big-changes',
  noHardRequirements: 'no-hard-requirements'
};

/** The one filter that differs between two filter states (the last change, for Undo). */
export const changedFilter = (
  before: PathTreeFilters,
  after: PathTreeFilters
): PathFilterKey | null =>
  (Object.keys(FILTER_KEY_NAMES) as PathFilterKey[]).find((key) => before[key] !== after[key]) ??
  null;

/**
 * Why the filters hide the chosen path, as lines for its pinned card: "Technology director manages
 * people". Steps come from the path itself, so the titles are the ones it shows.
 */
export const hiddenReasonLines = (
  reasons: readonly PathHiddenReason[],
  path: Pick<CareerPathView, 'steps'>,
  t: Translate,
  /**
   * The national pay figures "Same pay or more" compares (the tree's, not the local pay a step
   * shows, which is missing for everyone without a work area): their own job's, and a job's.
   */
  pay: { hasStartPay: boolean; hasPay: (soc: string) => boolean } = {
    hasStartPay: true,
    hasPay: (soc) => path.steps.find((step) => step.soc === soc)?.typicalPay != null
  }
): { filter: PathFilterKey; text: string }[] =>
  reasons.map((reason) => {
    const titles = reason.socs
      .map((soc) => path.steps.find((step) => step.soc === soc)?.title)
      .filter((title): title is string => Boolean(title));
    // "Same pay or more" also hides a path when either end has no published pay: say that, not
    // that it pays less
    const noPay =
      reason.filter === 'samePayOrMore' &&
      (!pay.hasStartPay || reason.socs.some((soc) => !pay.hasPay(soc)));
    const key = `${FILTER_KEY_NAMES[reason.filter]}${noPay ? '-no-pay' : ''}`;
    return {
      filter: reason.filter,
      text: t(`account.paths.hidden.${key}`, { job: titles.join(', ') })
    };
  });

// ---- 6d-2b (openspec paths-gaps-and-report): skill gaps and Keep going ----

/** How many of a step's skill gaps the page lists before "and N more". */
export const STEP_GAPS_SHOWN = 5;

export type StepGapsLine = {
  /** The skills to build, at most `STEP_GAPS_SHOWN` unless `all`. */
  items: string[];
  /** "and 4 more", or null when every one is listed. */
  more: string | null;
  /** Said instead of a list: none listed for the job, or nothing new. */
  empty: string | null;
};

/** A step's skill gaps as the page words them, the PDF's words (`account.reports.path.gaps`). */
export const stepGapsLine = (gaps: PathStepGaps, t: Translate, all = false): StepGapsLine => {
  const labels = gaps.gaps.map((gap) => gap.l);
  if (gaps.noListedSkills) {
    return { items: [], more: null, empty: t('account.reports.path.gaps.none-listed') };
  }
  if (!labels.length) {
    return {
      items: [],
      more: null,
      empty: t(
        gaps.mode === 'cv'
          ? 'account.reports.path.gaps.none-cv'
          : 'account.reports.path.gaps.none-job',
        { job: gaps.fromTitle }
      )
    };
  }
  const shown = all ? labels : labels.slice(0, STEP_GAPS_SHOWN);
  return {
    items: shown,
    more:
      shown.length < labels.length
        ? t('account.reports.path.gaps.more', { count: labels.length - shown.length })
        : null,
    empty: null
  };
};

/** Where Keep going starts from a path: its end job, or null for an empty one. */
export const keepGoingFrom = (
  path: Pick<CareerPathView, 'steps'>
): Pick<CareerPathStepView, 'soc' | 'title'> | null => {
  const end = path.steps.at(-1);
  return end ? { soc: end.soc, title: end.title } : null;
};

// ---------------------------------------------------------------------------------------------
// The path dive (openspec paths-dive, Phase 6d-3)

/**
 * Each action type's look, wherever actions appear in the account section (design §4, Version C):
 * a solid icon tile in the 600 shade, the type's name in 700, and a faint corner tint in 50.
 */
export const PATH_ACTION_STYLES: Record<
  PathActionType,
  { icon: Component; tile: string; label: string; badge: string; tint: string }
> = {
  learn: {
    icon: GraduationCap,
    tile: 'bg-violet-600',
    label: 'text-violet-700',
    badge: 'bg-violet-50 text-violet-700',
    tint: 'from-violet-50'
  },
  practise: {
    icon: Wrench,
    tile: 'bg-secondary-600',
    label: 'text-secondary-700',
    badge: 'bg-secondary-50 text-secondary-700',
    tint: 'from-secondary-50'
  },
  lead: {
    icon: Users,
    tile: 'bg-plum-600',
    label: 'text-plum-700',
    badge: 'bg-plum-50 text-plum-700',
    tint: 'from-plum-50'
  },
  get_seen: {
    icon: Eye,
    tile: 'bg-slate-600',
    label: 'text-slate-700',
    badge: 'bg-slate-100 text-slate-700',
    tint: 'from-slate-100'
  }
};

/**
 * The moves before a Keep going list: the path it continues from the starting job, and its parts.
 * With the moves as the page shows them and the weakest rating so far, a Keep going path can be
 * compared whole, from their job (openspec paths-compare).
 */
export type DivePrefix = {
  socs: readonly string[];
  segmentLengths: readonly number[];
  steps?: readonly CareerPathStepView[];
  label?: PathRatingLabel;
};

/**
 * The whole route a dive is asked for: a Keep going path joined to the moves before it, each part
 * a segment, so the server can check every part against the stored paths.
 */
export const diveRouteOf = (
  prefix: DivePrefix | null,
  path: Pick<CareerPathView, 'steps'>
): { socs: string[]; segmentLengths: number[] } => {
  const socs = path.steps.map((step) => step.soc);
  return {
    socs: [...(prefix?.socs ?? []), ...socs],
    segmentLengths: [...(prefix?.segmentLengths ?? []), socs.length]
  };
};

/**
 * Whether a route can have a plan: never one that goes back to a job it has passed, or to the job
 * it starts from (the server refuses both). `startSoc` is their job group, when it's known.
 */
export const canDiveRoute = (socs: readonly string[], startSoc: string | null): boolean =>
  new Set(socs).size === socs.length && (!startSoc || !socs.includes(startSoc));

/**
 * What a path's "How do I get here?" button shows: a plan with how many of the route's moves it
 * covers (openspec paths-dive-length).
 */
export type DiveButtonState =
  | { kind: 'start' }
  | { kind: 'writing' }
  | { kind: 'busy' }
  | { kind: 'ready'; diveId: string; plannedMoves: number; totalMoves: number };

/** A dived path as the page has it: how much it covers may be missing (the whole route). */
export type DiveSummaryView = Pick<PathDiveSummary, 'diveId'> &
  Partial<Pick<PathDiveSummary, 'plannedMoves' | 'totalMoves'>>;

/**
 * The button for one route: its plan when it has one, "Writing your plan…" while its own dive
 * runs, "Another plan is being written" while another does (one at a time), else the offer.
 */
export const diveButtonState = (
  socs: readonly string[],
  dives: Readonly<Record<string, DiveSummaryView>>,
  job: (Pick<PathDiveJobView, 'socs' | 'status'> & Partial<Pick<PathDiveJobView, 'kind'>>) | null
): DiveButtonState => {
  const key = routeKey(socs);
  const writing = job?.status === 'writing';
  // a comparison being written holds the one slot too (openspec paths-compare), for every path
  if (writing && job.kind !== 'compare' && routeKey(job.socs) === key) {
    return { kind: 'writing' };
  }
  const dive = dives[key];
  if (dive) {
    const totalMoves = dive.totalMoves ?? socs.length;
    return {
      kind: 'ready',
      diveId: dive.diveId,
      plannedMoves: dive.plannedMoves ?? totalMoves,
      totalMoves
    };
  }
  return writing ? { kind: 'busy' } : { kind: 'start' };
};

/**
 * How far a part plan can be extended (openspec paths-dive-length): each longer length the plan
 * buttons offer, with what it costs now, the gap between its price and the plan's. None once the
 * plan covers the whole route.
 */
export const extendDiveOptions = (
  totalMoves: number,
  plannedMoves: number,
  costs: ToolCreditCostMap
): { moves: number; credits: number }[] =>
  diveLengthOptions(totalMoves, costs)
    .filter((option) => option.moves > plannedMoves)
    .map((option) => ({
      moves: option.moves,
      credits: extendDiveCostFor(plannedMoves, option.moves, costs)
    }));

// ---------------------------------------------------------------------------------------------
// The grouped web (openspec paths-grouped-web): the unlocked tree's routes in three groups by how
// well they suit (Most suited, Alternative paths, Less likely but possible), each split into job
// family areas with their own "You now" and boxes, drawn on one canvas

/** A group or family area's colours: theme classes for the primary and group colours, inline styles for a family's seed. */
export type AreaPalette = {
  boxClass: string;
  boxStyle: Record<string, string>;
  titleClass: string;
  titleStyle: Record<string, string>;
};

/** Each group's own colour: the primary teal, slate and amber, as on the approved mock-up. */
export const GROUP_AREA_PALETTES: Readonly<Record<PathRatingLabel, AreaPalette>> = {
  strong: {
    boxClass: 'border-primary-500 bg-primary-50/40',
    boxStyle: {},
    titleClass: 'text-primary-800',
    titleStyle: {}
  },
  good: {
    boxClass: 'border-slate-400 bg-slate-100/40',
    boxStyle: {},
    titleClass: 'text-slate-700',
    titleStyle: {}
  },
  possible: {
    boxClass: 'border-warning-400 bg-warning-50/60',
    boxStyle: {},
    titleClass: 'text-warning-800',
    titleStyle: {}
  }
};

/**
 * A family area's colours: every Most suited family in the primary teal; the others in their
 * family's fixed colour (`PATH_FAMILY_COLOURS`), the generated scale's 50 as the tint and 300 as the
 * dashed border, with the seed itself for the title (4.5:1 on the tint, tested in pathGroups.spec).
 */
export const familyAreaPalette = (
  group: PathRatingLabel,
  familyCode: string,
  country: ConsumerCountry
): AreaPalette => {
  if (group === 'strong') {
    return {
      boxClass: 'border-primary-300 bg-primary-50',
      boxStyle: {},
      titleClass: 'text-primary-800',
      titleStyle: {}
    };
  }
  const seed = familyColourSeedOf(familyCode, country);
  const scale = generateColorScale(seed);
  return {
    boxClass: '',
    boxStyle: { backgroundColor: scale[50], borderColor: scale[300] },
    titleClass: '',
    titleStyle: { color: seed }
  };
};

/** Room around and between the areas, in px at zoom 1. */
export const GROUPED_WEB_SPACING = {
  /** A group's padding, and the height of its name at the top. */
  groupPad: 28,
  groupHeader: 60,
  /** A family area's padding, and the height of its name and, under it, Show all (kept clear of the zoom buttons at the top right). */
  areaPad: 20,
  areaHeader: 124,
  /** Between areas in a group, and between groups. */
  areaGap: 40,
  groupGap: 72,
  /** An area is never narrower than this, so its name and button fit. */
  areaMinWidth: 380,
  /** Family areas in one row on a wide screen; a phone has one. */
  perRow: 3
} as const;

export type GroupedWebAreaInput = {
  key: string;
  group: PathRatingLabel;
  familyCode: string;
  /** The routes it draws: its top 5, or all once expanded, and a pinned chosen path. */
  paths: CareerPathView[];
};

export type GroupedWebGroupInput<A extends GroupedWebAreaInput = GroupedWebAreaInput> = {
  group: PathRatingLabel;
  areas: A[];
};

/** A family area as the page hands it to the web and the list. */
export type PathAreaView = GroupedWebAreaInput & {
  /** The family's name, cased for display; empty for jobs with no family. */
  title: string;
  /** Its routes that pass the filters, drawn or not. */
  total: number;
  expanded: boolean;
  palette: AreaPalette;
};

export type PathAreaGroupView = GroupedWebGroupInput<PathAreaView> & { routeCount: number };

export type Rect = { x: number; y: number; width: number; height: number };

export type GroupedWebArea<A extends GroupedWebAreaInput = GroupedWebAreaInput> = Rect & {
  area: A;
  /** The area's own web, moved to its place on the canvas. */
  layout: PathWebLayout;
};

export type GroupedWebGroup<A extends GroupedWebAreaInput = GroupedWebAreaInput> = Rect & {
  group: PathRatingLabel;
  areas: GroupedWebArea<A>[];
};

const moved = (layout: PathWebLayout, dx: number, dy: number): PathWebLayout => ({
  ...layout,
  you: { ...layout.you, x: layout.you.x + dx, y: layout.you.y + dy },
  jobs: layout.jobs.map((job) => ({ ...job, x: job.x + dx, y: job.y + dy })),
  labels: layout.labels.map((label) => ({ ...label, x: label.x + dx, y: label.y + dy }))
});

/** A web's size from 0,0: every box's far edge. */
const extentOf = (layout: PathWebLayout): { width: number; height: number } => {
  const boxes = [layout.you, ...layout.jobs];
  return {
    width: Math.max(...boxes.map((box) => box.x + box.width)),
    height: Math.max(...boxes.map((box) => box.y + box.height))
  };
};

/**
 * The grouped web's places (the approved mock-up's board 2): groups stacked top to bottom, each a
 * dashed area with its name on top; inside, family areas in rows of up to 3 across a wide screen,
 * one column on a phone (down); inside each, its own web from "You now". Every group is as wide as
 * the widest, so their edges line up. Pay shades against the best pay drawn anywhere.
 */
export const buildGroupedWebLayout = <A extends GroupedWebAreaInput>(
  groups: readonly GroupedWebGroupInput<A>[],
  userPay: number | null,
  direction: WebDirection
): GroupedWebGroup<A>[] => {
  const s = GROUPED_WEB_SPACING;
  const maxPay = maxFreePathPay(
    groups.flatMap((group) => group.areas.flatMap((area) => area.paths)),
    userPay
  );
  const perRow = direction === 'across' ? s.perRow : 1;
  let top = 0;
  const placed = groups.map((group) => {
    const y = top;
    let rowTop = y + s.groupHeader;
    let right = 0;
    const areas: GroupedWebArea<A>[] = [];
    for (let start = 0; start < group.areas.length; start += perRow) {
      let left = s.groupPad;
      let rowHeight = 0;
      for (const area of group.areas.slice(start, start + perRow)) {
        const own = buildPathWebLayout(area.paths, userPay, direction, maxPay);
        const extent = extentOf(own);
        const width = Math.max(extent.width + s.areaPad * 2, s.areaMinWidth);
        const height = s.areaHeader + extent.height + s.areaPad;
        areas.push({
          area,
          x: left,
          y: rowTop,
          width,
          height,
          layout: moved(own, left + s.areaPad, rowTop + s.areaHeader)
        });
        left += width + s.areaGap;
        rowHeight = Math.max(rowHeight, height);
      }
      right = Math.max(right, left - s.areaGap + s.groupPad);
      rowTop += rowHeight + s.areaGap;
    }
    const height = rowTop - s.areaGap + s.groupPad - y;
    top = y + height + s.groupGap;
    return { group: group.group, x: 0, y, width: right, height, areas };
  });
  const width = Math.max(0, ...placed.map((group) => group.width));
  return placed.map((group) => ({ ...group, width }));
};

/** A tapped job's routes in each area, lit there alone: the same job at any move. */
export const groupedHighlight = (
  areas: readonly Pick<GroupedWebAreaInput, 'key' | 'paths'>[],
  nodeId: string | null
): Map<string, { nodeIds: Set<string>; edgeIds: Set<string> }> =>
  new Map(areas.map((area) => [area.key, graphOf(routesContainingJob(area.paths, nodeId))]));

/**
 * Each drawn route's area, as a label for the rows beside the web ("MOST SUITED · Finance
 * professionals"): the fit and the family, or the fit alone for a job with no family.
 */
export const areaLabelsByPath = (
  areas: readonly (Pick<GroupedWebAreaInput, 'group' | 'paths'> & { title: string })[],
  fitOf: (group: PathRatingLabel) => string
): Record<string, string> =>
  Object.fromEntries(
    areas.flatMap((area) =>
      area.paths.map((path) => [
        pathKeyOf(path),
        [fitOf(area.group), area.title].filter(Boolean).join(' · ')
      ])
    )
  );
