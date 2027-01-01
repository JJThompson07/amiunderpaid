// Define Your Path's AI path dive, "How do I get here?" (openspec paths-dive): the plan the AI is
// asked for, the JSON schema it answers in, a strict check of the answer, the route a dive is
// asked for (the tree route plus any Keep going hops), and the shapes the pages read. Kept out of
// `skills.ts`, which offline import scripts load under plain tsx.

import { isOfferedDiveLength } from './credits';
import { KEEP_GOING_MAX_DEPTH, PATH_MAX_MOVES, pathLabelOf, treeRoutePath } from './skills';
import type {
  StoredCareerPath,
  StoredCareerPathStep,
  StoredTreeRoute,
  TreeJobMeta,
  TreeRequirementReason
} from './skills';

type Schema = Record<string, unknown>;

export const PATH_ACTION_TYPES = ['learn', 'practise', 'lead', 'get_seen'] as const;
export type PathActionType = (typeof PATH_ACTION_TYPES)[number];

export const PATH_ACTION_EFFORTS = ['low', 'medium', 'high'] as const;
export type PathActionEffort = (typeof PATH_ACTION_EFFORTS)[number];

/** The real stages the server writes on the job doc while a dive runs, in order. */
export const PATH_DIVE_STAGES = [
  'reading_cv',
  'checking_skills',
  'writing_actions',
  'checking_over'
] as const;
export type PathDiveStage = (typeof PATH_DIVE_STAGES)[number];

/** How far along the toast's bar is at each stage. */
export const PATH_DIVE_STAGE_PROGRESS: Readonly<Record<PathDiveStage, number>> = {
  reading_cv: 0.25,
  checking_skills: 0.5,
  writing_actions: 0.75,
  checking_over: 0.9
};

/**
 * Rough seconds left at the start of each stage, for the toast, for a route of `moves` moves. From
 * the live run (tasks.md 3.8, 31 Dec 2026, Opus 5.5 with the job's own settings): the AI's
 * writing is almost all the wait and grows with the route, about 30 s for 3 moves and 78 s for
 * 15, so about 20 s plus 4 s a move. Reading the profile and the skills takes a second or two.
 */
export const pathDiveSecondsLeft = (stage: PathDiveStage, moves: number): number => {
  const writing = 20 + 4 * Math.max(1, moves);
  return {
    reading_cv: writing + 5,
    checking_skills: writing + 3,
    writing_actions: writing,
    checking_over: 3
  }[stage];
};

export type PathDiveJobStatus = 'writing' | 'ready' | 'failed';

/** A dive still writing after this long has failed: Vercel's function limit (design §2). */
export const PATH_DIVE_TIMEOUT_MS = 300_000;
/** One AI attempt, with no retry, leaving a minute of the limit for the stages and the commit. */
export const PATH_DIVE_AI_TIMEOUT_MS = 240_000;
/** Room for a 15-move plan and the model's thinking (design §2). */
export const PATH_DIVE_MAX_TOKENS = 32_000;
/** The tree route and up to `KEEP_GOING_MAX_DEPTH` hops, each of up to `PATH_MAX_MOVES` moves. */
export const PATH_DIVE_MAX_SEGMENTS = 1 + KEEP_GOING_MAX_DEPTH;
export const PATH_DIVE_MAX_STEPS = PATH_MAX_MOVES * PATH_DIVE_MAX_SEGMENTS;
export const PATH_DIVE_MIN_ACTIONS = 3;
export const PATH_DIVE_MAX_ACTIONS = 5;

/** Generous caps on the AI's text: past these the answer has gone wrong, not just run long. */
const TEXT_MAX = { short: 200, detail: 1500, gaps: 12 } as const;

export type PathDiveAction = {
  type: PathActionType;
  summary: string;
  detail: string;
  time: string;
  effort: PathActionEffort;
  skillGapsClosed: string[];
};

export type PathDiveWatchOut = { title: string; detail: string };

/** One move's plan. Its job's title comes from the dive's stored steps, never from the AI. */
export type PathDiveMove = {
  soc: string;
  roughTime: string;
  actions: PathDiveAction[];
  watchOuts: PathDiveWatchOut[];
};

export type PathDivePlan = {
  totalTime: string;
  totalTimeNote: string;
  moves: PathDiveMove[];
};

const string = { type: 'string' } as const;

/** Structured outputs need every property required and `additionalProperties: false`. */
const object = (properties: Record<string, unknown>): Schema => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false
});

const array = (items: Schema): Schema => ({ type: 'array', items });

/** What the AI answers in. Counts and the moves' order are checked by `parsePathDivePlan`. */
export const PATH_DIVE_SCHEMA: Schema = object({
  totalTime: string,
  totalTimeNote: string,
  moves: array(
    object({
      soc: string,
      roughTime: string,
      actions: array(
        object({
          type: { type: 'string', enum: [...PATH_ACTION_TYPES] },
          summary: string,
          detail: string,
          time: string,
          effort: { type: 'string', enum: [...PATH_ACTION_EFFORTS] },
          skillGapsClosed: array(string)
        })
      ),
      watchOuts: array(object({ title: string, detail: string }))
    })
  )
});

class Invalid extends Error {}
const fail = (): never => {
  throw new Invalid();
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Exactly these keys: the schema allows no others. */
const exact = (value: unknown, keys: readonly string[]): Record<string, unknown> => {
  if (!isRecord(value)) {
    return fail();
  }
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key))
    ? value
    : fail();
};

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : fail());

/** A trimmed, non-empty string no longer than `max`. */
const text = (value: unknown, max: number): string => {
  if (typeof value !== 'string') {
    return fail();
  }
  const trimmed = value.trim();
  return trimmed && [...trimmed].length <= max ? trimmed : fail();
};

const oneOf = <T extends string>(value: unknown, values: readonly T[]): T =>
  typeof value === 'string' && (values as readonly string[]).includes(value)
    ? (value as T)
    : fail();

const checkAction = (value: unknown): PathDiveAction => {
  const item = exact(value, ['type', 'summary', 'detail', 'time', 'effort', 'skillGapsClosed']);
  const gaps = list(item.skillGapsClosed);
  if (gaps.length > TEXT_MAX.gaps) {
    return fail();
  }
  return {
    type: oneOf(item.type, PATH_ACTION_TYPES),
    summary: text(item.summary, TEXT_MAX.short),
    detail: text(item.detail, TEXT_MAX.detail),
    time: text(item.time, TEXT_MAX.short),
    effort: oneOf(item.effort, PATH_ACTION_EFFORTS),
    skillGapsClosed: [...new Set(gaps.map((gap) => text(gap, TEXT_MAX.short)))]
  };
};

const checkWatchOut = (value: unknown): PathDiveWatchOut => {
  const item = exact(value, ['title', 'detail']);
  return { title: text(item.title, TEXT_MAX.short), detail: text(item.detail, TEXT_MAX.detail) };
};

const checkMove = (value: unknown, soc: string): PathDiveMove => {
  const item = exact(value, ['soc', 'roughTime', 'actions', 'watchOuts']);
  const actions = list(item.actions);
  if (
    item.soc !== soc ||
    actions.length < PATH_DIVE_MIN_ACTIONS ||
    actions.length > PATH_DIVE_MAX_ACTIONS
  ) {
    return fail();
  }
  return {
    soc,
    roughTime: text(item.roughTime, TEXT_MAX.short),
    actions: actions.map(checkAction),
    watchOuts: list(item.watchOuts).map(checkWatchOut)
  };
};

/**
 * The AI's answer checked against `PATH_DIVE_SCHEMA` and the route it was sent: one move per job
 * in the same order, 3 to 5 actions each, every enum known, no empty text, and at least one honest
 * watch-out on the path. Null when anything fails, so no partial plan is ever saved or charged.
 */
export const parsePathDivePlan = (
  value: unknown,
  expectedSocs: readonly string[]
): PathDivePlan | null => {
  try {
    const data = exact(value, ['totalTime', 'totalTimeNote', 'moves']);
    const moves = list(data.moves);
    if (!expectedSocs.length || moves.length !== expectedSocs.length) {
      return null;
    }
    const plan: PathDivePlan = {
      totalTime: text(data.totalTime, TEXT_MAX.short),
      totalTimeNote: text(data.totalTimeNote, TEXT_MAX.detail),
      moves: moves.map((move, index) => checkMove(move, expectedSocs[index]!))
    };
    return plan.moves.some((move) => move.watchOuts.length) ? plan : null;
  } catch (error) {
    if (error instanceof Invalid) {
      return null;
    }
    throw error;
  }
};

/** What `POST /api/account/paths/dive` is asked for, once its body is checked. */
export type PathDiveRequest = {
  socCode: string | null;
  socs: string[];
  /** Moves per segment: the tree route, then each Keep going hop. */
  segmentLengths: number[];
  /**
   * How many moves from the start the plan covers (openspec paths-dive-length): one of the lengths
   * the buttons offer (`isOfferedDiveLength`). For an extension, the length it grows to; a rewrite
   * keeps the plan's own length whatever this says.
   */
  plannedMoves: number;
  expectedCost: unknown;
  rewrite: boolean;
  /** Lengthen a part-planned plan to `plannedMoves`, paying the gap between the two prices. */
  extend: boolean;
};

/**
 * The body's route, checked for shape only (the server then checks each segment against the
 * stored paths): `segmentLengths` splits `socs` into 1 to `PATH_DIVE_MAX_SEGMENTS` segments of 1
 * to `PATH_MAX_MOVES` moves each. A flat list alone can't be split safely, because a shorter tree
 * route can be the start of a longer one. `plannedMoves` is a length the buttons offer, the whole
 * route when it's left out; an extension must say it, and can't also be a rewrite. Null when
 * anything is off.
 */
export const parsePathDiveRequest = (
  body: unknown,
  isSoc: (value: unknown) => value is string
): PathDiveRequest | null => {
  if (!isRecord(body)) {
    return null;
  }
  const { socCode, socs, segmentLengths, plannedMoves, expectedCost, rewrite, extend } = body;
  if (
    !Array.isArray(socs) ||
    !socs.length ||
    socs.length > PATH_DIVE_MAX_STEPS ||
    !socs.every(isSoc) ||
    new Set(socs).size !== socs.length ||
    !Array.isArray(segmentLengths) ||
    !segmentLengths.length ||
    segmentLengths.length > PATH_DIVE_MAX_SEGMENTS ||
    !segmentLengths.every(
      (length) => Number.isInteger(length) && length >= 1 && length <= PATH_MAX_MOVES
    ) ||
    (segmentLengths as number[]).reduce((sum, length) => sum + length, 0) !== socs.length ||
    (socCode !== undefined && socCode !== null && !isSoc(socCode)) ||
    (rewrite !== undefined && typeof rewrite !== 'boolean') ||
    (extend !== undefined && typeof extend !== 'boolean') ||
    (rewrite === true && extend === true) ||
    (extend === true && plannedMoves === undefined)
  ) {
    return null;
  }
  const moves = plannedMoves === undefined ? socs.length : plannedMoves;
  if (
    typeof moves !== 'number' ||
    !Number.isInteger(moves) ||
    moves < 1 ||
    moves > socs.length ||
    !isOfferedDiveLength(socs.length, moves)
  ) {
    return null;
  }
  return {
    socCode: typeof socCode === 'string' ? socCode : null,
    socs: [...socs],
    segmentLengths: [...(segmentLengths as number[])],
    plannedMoves: moves,
    expectedCost,
    rewrite: rewrite === true,
    extend: extend === true
  };
};

/** `socs` split into its segments by `segmentLengths` (already checked to add up). */
export const pathDiveSegments = (
  socs: readonly string[],
  segmentLengths: readonly number[]
): string[][] => {
  let start = 0;
  return segmentLengths.map((length) => {
    const segment = socs.slice(start, start + length);
    start += length;
    return segment;
  });
};

/**
 * A dive's id: its tree's job and the route's jobs, so it reads back without a lookup and two
 * routes can never share one. SOC codes hold only digits and hyphens, so `_` separates them.
 */
export const pathDiveId = (socCode: string, socs: readonly string[]): string =>
  `${socCode}__${socs.join('_')}`;

/** A dive id read back, or null when it isn't one. */
export const parsePathDiveId = (
  id: unknown,
  isSoc: (value: unknown) => value is string
): { socCode: string; socs: string[] } | null => {
  if (typeof id !== 'string') {
    return null;
  }
  const [socCode, route, ...rest] = id.split('__');
  if (rest.length || !socCode || !route || !isSoc(socCode)) {
    return null;
  }
  const socs = route.split('_');
  return socs.length <= PATH_DIVE_MAX_STEPS && socs.every(isSoc) ? { socCode, socs } : null;
};

/** One Keep going hop as the server found it: a free path of the previous end job. */
export type PathDiveHop = {
  path: Pick<StoredCareerPath, 'steps' | 'score'>;
  /** The hop start's tree jobs, for its jobs' hard requirements. */
  jobs?: Readonly<Record<string, TreeJobMeta>>;
};

export type JoinedRoutePath = Pick<
  StoredCareerPath,
  'steps' | 'score' | 'label' | 'weakestOverlap'
> & {
  /** Only on a route with Keep going hops. */
  segmentLengths?: number[];
  /** The hop jobs' hard requirements, which the own tree doesn't know; only on joined routes. */
  requirements?: Record<string, TreeRequirementReason[]>;
};

/**
 * A dived route as a kept path (design §2.4): a tree route alone is stored exactly as a kept tree
 * route is; with hops, the hops' stored steps follow it, the score is the lowest segment's, the
 * weakest move is the weakest of all, and the hop jobs' hard requirements are kept alongside.
 */
export const joinedRoutePath = (
  first: { route: StoredTreeRoute; jobs: Readonly<Record<string, TreeJobMeta>> },
  hops: readonly PathDiveHop[] = []
): JoinedRoutePath => {
  const own = { ...treeRoutePath(first.route, first.jobs), score: first.route.sc };
  if (!hops.length) {
    return own;
  }
  const steps: StoredCareerPathStep[] = [
    ...own.steps,
    ...hops.flatMap((hop) => hop.path.steps.map((step) => ({ ...step })))
  ];
  const score = Math.min(first.route.sc, ...hops.map((hop) => hop.path.score));
  const requirements: Record<string, TreeRequirementReason[]> = {};
  for (const hop of hops) {
    for (const step of hop.path.steps) {
      const reasons = hop.jobs?.[step.soc]?.q;
      if (reasons?.length) {
        requirements[step.soc] = reasons;
      }
    }
  }
  return {
    steps,
    score,
    label: pathLabelOf(score),
    weakestOverlap: Math.min(...steps.map((step) => step.overlap)),
    segmentLengths: [first.route.s.length, ...hops.map((hop) => hop.path.steps.length)],
    ...(Object.keys(requirements).length ? { requirements } : {})
  };
};

/**
 * Which move the plan page puts first: the one after the job they're in now, once they've moved
 * along the path, so updating their job promotes the next move. `reached` once they're in the end
 * job; the first move when their job isn't on the path. On a part-planned path (`plannedMoves`
 * short of the route, openspec paths-dive-length), `needsExtension` once that next move is past
 * the plan: they've done the planned moves, and the plan page offers to extend it.
 */
export const focusMoveIndexFor = (
  socs: readonly string[],
  currentSocCode: string | null | undefined,
  plannedMoves: number = socs.length
): { index: number; reached: boolean; needsExtension: boolean } => {
  const at = currentSocCode ? socs.lastIndexOf(currentSocCode) : -1;
  if (at === -1) {
    return { index: 0, reached: false, needsExtension: false };
  }
  return at === socs.length - 1
    ? { index: socs.length - 1, reached: true, needsExtension: false }
    : { index: at + 1, reached: false, needsExtension: at + 1 >= plannedMoves };
};

/**
 * What an AI job on the paths page writes (openspec paths-compare): a path plan, or a detailed
 * comparison summary of two paths. They share the account's one job slot (Josh, 1 Jan 2027).
 */
export type PathAiJobKind = 'dive' | 'compare';

/** A comparison job's two routes, for the toast and Try again. */
export type PathCompareJobRoutes = {
  socsA: string[];
  segmentLengthsA: number[];
  socsB: string[];
  segmentLengthsB: number[];
  endTitleA: string;
  endTitleB: string;
};

/**
 * The job doc as the toast reads it: never the price or the user's details. A comparison job's
 * `diveId` is its comparison's id, `socs` its A route and `compare` both routes.
 */
export type PathDiveJobView = {
  jobId: string;
  kind: PathAiJobKind;
  compare: PathCompareJobRoutes | null;
  socCode: string;
  socs: string[];
  segmentLengths: number[];
  diveId: string;
  endJobTitle: string;
  isRewrite: boolean;
  /** An extension, lengthening a part-planned plan (openspec paths-dive-length). */
  isExtend: boolean;
  /** The plan's moves once this job is done. */
  plannedMoves: number;
  /** The plan's moves before an extension; null for any other job. */
  previousPlannedMoves: number | null;
  /** The moves the AI writes in this job, for the toast's time left. */
  movesToWrite: number;
  status: PathDiveJobStatus;
  stage: PathDiveStage | null;
  usesCvProfile: boolean | null;
  errorReason: string | null;
  startedAt: string;
  dismissed: boolean;
  /** A finished plan's rough time when it became the favourite; null otherwise. */
  totalTime: string | null;
};

export type PathDiveStatusResponse = { job: PathDiveJobView | null };

/** One version of a dive's plan, as the plan page reads it. */
export type PathDiveVersionView = {
  version: number;
  /** How many moves this version covers. */
  plannedMoves: number;
  /** The moves the plan had before the extension that made this version; null otherwise. */
  extendedFrom: number | null;
  usedCvProfile: boolean;
  plan: PathDivePlan;
  createdAt: string;
};

export type PathDiveDetailResponse = {
  id: string;
  socCode: string;
  socs: string[];
  segmentLengths: number[];
  steps: StoredCareerPathStep[];
  startTitle: string;
  versionCount: number;
  favouriteVersion: number;
  /** How many moves from the start the plan covers now; `steps.length` when it's whole. */
  plannedMoves: number;
  versions: PathDiveVersionView[];
  createdAt: string;
  updatedAt: string;
};

/**
 * A dive's state on the paths page, keyed by `routeKey` of its whole route: how many of its moves
 * the plan covers (openspec paths-dive-length).
 */
export type PathDiveSummary = {
  diveId: string;
  endJobTitle: string;
  plannedMoves: number;
  totalMoves: number;
  /** The favourite version's rough total time, for the comparison (openspec paths-compare). */
  totalTime: string | null;
};
