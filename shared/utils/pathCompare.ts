// Define Your Path's comparison of two paths (openspec paths-compare, Phase 6e). The free
// comparison is worked out in the browser from what the paths page already holds: each path's
// skills to build, split three ways, and the "In short" sentences, as i18n keys, never English.
// The paid detailed comparison summary is written by the AI: the JSON schema it answers in, a
// strict check of the answer, what `POST /api/account/paths/compare` is asked for, and the ids
// that make a pair the same comparison whichever side each path is on. Kept out of `skills.ts`,
// which offline import scripts load under plain tsx, and out of `pathDive.ts`, the plan's own.

import { PATH_DIVE_MAX_STEPS, parsePathDiveRequest } from './pathDive';
import type { PathDiveStage } from './pathDive';
import { pathSkillGaps, routeKey } from './skills';
import type {
  CareerPathStepView,
  CareerPathView,
  EssentialSkillsSlice,
  SocEssentialSkill
} from './skills';

type Schema = Record<string, unknown>;

/** The two sides of a comparison, A and B, as the page labels them (6e decisions). */
export type CompareSide = 'a' | 'b';

/** Within this of each other, two end jobs pay about the same (`SAME_PAY` in pathsView.ts). */
export const COMPARE_SAME_PAY = 500;

// --- the free comparison ----------------------------------------------------------------------

/** One side's route: the path as the page shows it and the route it's asked for by. */
export type ComparePath = {
  socs: string[];
  /** The tree route, then each Keep going hop. */
  segmentLengths: number[];
  view: CareerPathView;
};

/** A path's skills to build: each once, in the order the moves first need them. */
export type PathSkillsToBuild = {
  skills: SocEssentialSkill[];
  /** A move's job has no skills listed, so the count may be short. */
  hasUnlisted: boolean;
  mode: 'cv' | 'job';
};

/**
 * Every skill a path needs that they don't show yet (`pathSkillGaps`, each move against their CV,
 * or the job before without one), each once: a skill two moves need counts once.
 */
export const pathSkillsToBuild = (
  start: { soc: string | null; title: string },
  steps: readonly Pick<CareerPathStepView, 'soc' | 'title'>[],
  skills: Readonly<EssentialSkillsSlice>,
  cvMatchedSkillIds: readonly string[] | null
): PathSkillsToBuild => {
  const walk = pathSkillGaps(start, steps, skills, cvMatchedSkillIds);
  const seen = new Set<string>();
  const unique: SocEssentialSkill[] = [];
  for (const step of walk) {
    for (const skill of step.gaps) {
      if (!seen.has(skill.id)) {
        seen.add(skill.id);
        unique.push(skill);
      }
    }
  }
  return {
    skills: unique,
    hasUnlisted: walk.some((step) => step.noListedSkills),
    mode: cvMatchedSkillIds?.length ? 'cv' : 'job'
  };
};

export type ComparisonSkillSplit = {
  countA: number;
  countB: number;
  onlyA: SocEssentialSkill[];
  shared: SocEssentialSkill[];
  onlyB: SocEssentialSkill[];
};

/** The two paths' skills to build, split three ways (6e decisions: only A, both, only B). */
export const splitComparisonSkills = (
  a: readonly SocEssentialSkill[],
  b: readonly SocEssentialSkill[]
): ComparisonSkillSplit => {
  const inA = new Set(a.map((skill) => skill.id));
  const inB = new Set(b.map((skill) => skill.id));
  return {
    countA: a.length,
    countB: b.length,
    onlyA: a.filter((skill) => !inB.has(skill.id)),
    shared: a.filter((skill) => inB.has(skill.id)),
    onlyB: b.filter((skill) => !inA.has(skill.id))
  };
};

/** What "In short" reads about one side. */
export type ComparisonSideFacts = {
  endPay: number | null;
  skillCount: number;
  /** A move's job has no skills listed, so its count can't be compared. */
  hasUnlisted: boolean;
  /** A move needs a licence or a required qualification. */
  needsLicence: boolean;
  moves: number;
};

/**
 * One "In short" sentence: its key under `account.paths.compare.short`, the sides it names (the
 * page turns each into its end job's title) and its numbers (an amount of money to format, or a
 * count for the plural).
 */
export type ComparisonSentence = {
  key:
    | 'pay-more'
    | 'pay-same'
    | 'pay-one-known'
    | 'fewer-skills'
    | 'fewer-skills-no-licence'
    | 'fewer-skills-other-licence'
    | 'same-skills'
    | 'same-skills-no-licence'
    | 'one-no-licence'
    | 'fewer-moves'
    | 'unlisted-skills';
  job?: CompareSide;
  other?: CompareSide;
  amount?: number;
  count?: number;
};

const otherSide = (side: CompareSide): CompareSide => (side === 'a' ? 'b' : 'a');

const paySentence = (a: ComparisonSideFacts, b: ComparisonSideFacts): ComparisonSentence | null => {
  if (a.endPay !== null && b.endPay !== null) {
    const diff = a.endPay - b.endPay;
    if (Math.abs(diff) < COMPARE_SAME_PAY) {
      return { key: 'pay-same' };
    }
    return { key: 'pay-more', job: diff > 0 ? 'a' : 'b', amount: Math.abs(diff) };
  }
  if (a.endPay !== null || b.endPay !== null) {
    const known: CompareSide = a.endPay !== null ? 'a' : 'b';
    return { key: 'pay-one-known', job: known, other: otherSide(known) };
  }
  return null;
};

const skillsSentence = (a: ComparisonSideFacts, b: ComparisonSideFacts): ComparisonSentence => {
  const noLicence: CompareSide | null =
    a.needsLicence === b.needsLicence ? null : a.needsLicence ? 'b' : 'a';
  if (a.hasUnlisted || b.hasUnlisted) {
    if (noLicence) {
      return { key: 'one-no-licence', job: noLicence };
    }
    if (a.moves !== b.moves) {
      const fewer: CompareSide = a.moves < b.moves ? 'a' : 'b';
      return { key: 'fewer-moves', job: fewer, count: Math.abs(a.moves - b.moves) };
    }
    return { key: 'unlisted-skills' };
  }
  if (a.skillCount === b.skillCount) {
    return noLicence
      ? { key: 'same-skills-no-licence', job: noLicence, count: a.skillCount }
      : { key: 'same-skills', count: a.skillCount };
  }
  const fewer: CompareSide = a.skillCount < b.skillCount ? 'a' : 'b';
  const count = Math.abs(a.skillCount - b.skillCount);
  if (!noLicence) {
    return { key: 'fewer-skills', job: fewer, count };
  }
  return noLicence === fewer
    ? { key: 'fewer-skills-no-licence', job: fewer, count }
    : { key: 'fewer-skills-other-licence', job: fewer, other: noLicence, count };
};

/**
 * "In short" (6e decisions): one or two sentences worked out from the figures, with no AI. The pay
 * at the end first, when either is known, then the skills to build and the licences.
 */
export const buildPathComparisonSummary = (
  a: ComparisonSideFacts,
  b: ComparisonSideFacts
): ComparisonSentence[] => {
  const pay = paySentence(a, b);
  return [...(pay ? [pay] : []), skillsSentence(a, b)];
};

/** Whether any move on a path needs a licence or a required qualification. */
export const pathNeedsLicence = (path: Pick<CareerPathView, 'steps'>): boolean =>
  path.steps.some((step) => (step.hardRequirements?.length ?? 0) > 0);

// --- the ids ----------------------------------------------------------------------------------

/**
 * The two route keys in one order, whichever side each is on: the default code-unit sort, never
 * `localeCompare`, whose order depends on the ICU build, so the browser and the server agree.
 */
const ordered = (first: string, second: string): [string, string] =>
  first < second ? [first, second] : [second, first];

/** A pair's key, the same for (A, B) and (B, A): what the paths page finds a comparison by. */
export const comparePairKey = (routeAKey: string, routeBKey: string): string =>
  ordered(routeAKey, routeBKey).join('||');

/**
 * A comparison's id: its tree's job and both routes' jobs, in the order `comparePairKey` uses, so
 * it reads back without a lookup and is the same whichever side each path is on. SOC codes hold
 * only digits and hyphens, so `_` separates the jobs and `__` the parts, as a plan's id does.
 */
export const pathCompareId = (
  socCode: string,
  socsA: readonly string[],
  socsB: readonly string[]
): string => {
  const [first, second] = ordered(routeKey(socsA), routeKey(socsB));
  return `${socCode}__${first.split('>').join('_')}__${second.split('>').join('_')}`;
};

/** A comparison id read back, or null when it isn't one. */
export const parsePathCompareId = (
  id: unknown,
  isSoc: (value: unknown) => value is string
): { socCode: string; first: string[]; second: string[] } | null => {
  if (typeof id !== 'string') {
    return null;
  }
  const [socCode, first, second, ...rest] = id.split('__');
  if (rest.length || !socCode || !first || !second || !isSoc(socCode) || first === second) {
    return null;
  }
  const a = first.split('_');
  const b = second.split('_');
  // the order pathCompareId made it in: by route key, whatever the codes' lengths (agy run 1); no
  // longer than a route can be, so a made-up id is refused before any read (agy run 4)
  return a.length <= PATH_DIVE_MAX_STEPS &&
    b.length <= PATH_DIVE_MAX_STEPS &&
    [...a, ...b].every(isSoc) &&
    routeKey(a) < routeKey(b)
    ? { socCode, first: a, second: b }
    : null;
};

// --- the detailed comparison summary (AI) -----------------------------------------------------

export const PATH_COMPARE_FITS = ['a', 'b', 'either'] as const;
export type PathCompareFit = (typeof PATH_COMPARE_FITS)[number];

export type PathCompareSideSummary = {
  /** What they give up on this path. */
  tradeOffs: string[];
  /** The risks on this path and what to check before choosing it. */
  risksAndChecks: string[];
};

/** The AI's summary, with `pathA` and `pathB` in the order the summary was asked for. */
export type PathCompareResult = {
  betterFit: PathCompareFit;
  verdictHeadline: string;
  verdictDetail: string;
  pathA: PathCompareSideSummary;
  pathB: PathCompareSideSummary;
};

/** One AI attempt with no retry: a Sonnet summary takes seconds, this leaves a wide margin. */
export const PATH_COMPARE_AI_TIMEOUT_MS = 60_000;
/** Room for the summary and the model's thinking. */
export const PATH_COMPARE_MAX_TOKENS = 8_000;
const POINTS = { min: 2, max: 4 } as const;
const TEXT_MAX = { headline: 200, detail: 1500, point: 400 } as const;

/**
 * Rough seconds left at the start of each stage, for the toast. A Sonnet read of this size takes
 * about 4–10 s (cv-ai-reading design §1: 3–4 s for a CV read), so about 10 s in all.
 */
export const pathCompareSecondsLeft = (stage: PathDiveStage): number =>
  ({ reading_cv: 12, checking_skills: 10, writing_actions: 8, checking_over: 2 })[stage];

const string = { type: 'string' } as const;
const strings = { type: 'array', items: string } as const;
const object = (properties: Record<string, unknown>): Schema => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false
});
const side = object({ tradeOffs: strings, risksAndChecks: strings });

/** What the AI answers in. Counts and lengths are checked by `parsePathCompareResult`. */
export const PATH_COMPARE_SCHEMA: Schema = object({
  betterFit: { type: 'string', enum: [...PATH_COMPARE_FITS] },
  verdictHeadline: string,
  verdictDetail: string,
  pathA: side,
  pathB: side
});

class Invalid extends Error {}
const fail = (): never => {
  throw new Invalid();
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const exact = (value: unknown, keys: readonly string[]): Record<string, unknown> => {
  if (!isRecord(value)) {
    return fail();
  }
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key))
    ? value
    : fail();
};

const text = (value: unknown, max: number): string => {
  if (typeof value !== 'string') {
    return fail();
  }
  const trimmed = value.trim();
  return trimmed && [...trimmed].length <= max ? trimmed : fail();
};

const points = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length < POINTS.min || value.length > POINTS.max) {
    return fail();
  }
  return value.map((point) => text(point, TEXT_MAX.point));
};

const checkSide = (value: unknown): PathCompareSideSummary => {
  const item = exact(value, ['tradeOffs', 'risksAndChecks']);
  return { tradeOffs: points(item.tradeOffs), risksAndChecks: points(item.risksAndChecks) };
};

/**
 * The AI's answer checked against `PATH_COMPARE_SCHEMA`: every key and no other, a known verdict,
 * no empty text, and 2 to 4 trade-offs and risks on each side. Null when anything fails, so a
 * summary that doesn't fit is never saved or charged.
 */
export const parsePathCompareResult = (value: unknown): PathCompareResult | null => {
  try {
    const data = exact(value, ['betterFit', 'verdictHeadline', 'verdictDetail', 'pathA', 'pathB']);
    if (
      typeof data.betterFit !== 'string' ||
      !(PATH_COMPARE_FITS as readonly string[]).includes(data.betterFit)
    ) {
      return null;
    }
    return {
      betterFit: data.betterFit as PathCompareFit,
      verdictHeadline: text(data.verdictHeadline, TEXT_MAX.headline),
      verdictDetail: text(data.verdictDetail, TEXT_MAX.detail),
      pathA: checkSide(data.pathA),
      pathB: checkSide(data.pathB)
    };
  } catch (error) {
    if (error instanceof Invalid) {
      return null;
    }
    throw error;
  }
};

/**
 * A saved summary turned to the viewer's sides: unchanged when their A is the summary's A,
 * otherwise the verdict and the two sides swap, so it reads right whichever side each path is on.
 * The AI names each path by its jobs, never as "A" or "B", so its text needs no change.
 */
export const orientComparisonResult = (
  result: PathCompareResult,
  storedAKey: string,
  viewAKey: string
): PathCompareResult => {
  if (storedAKey === viewAKey) {
    return result;
  }
  const betterFit: PathCompareFit =
    result.betterFit === 'a' ? 'b' : result.betterFit === 'b' ? 'a' : 'either';
  return { ...result, betterFit, pathA: result.pathB, pathB: result.pathA };
};

/** One side of `POST /api/account/paths/compare`: a route, as a plan is asked for. */
export type PathCompareRoute = { socs: string[]; segmentLengths: number[] };

export type PathCompareRequest = {
  socCode: string | null;
  a: PathCompareRoute;
  b: PathCompareRoute;
  expectedCost: unknown;
  /** A new version of the summary they have, at today's full price. */
  rewrite: boolean;
};

/**
 * The body checked for shape only, each side as a plan's route is (`parsePathDiveRequest`: 1 to 4
 * segments that add up), and never a path compared with itself. The server then checks each side
 * against the stored paths. Null when anything is off.
 */
export const parsePathCompareRequest = (
  body: unknown,
  isSoc: (value: unknown) => value is string
): PathCompareRequest | null => {
  if (!isRecord(body)) {
    return null;
  }
  const { socCode, a, b, expectedCost, rewrite } = body;
  if (
    !isRecord(a) ||
    !isRecord(b) ||
    (rewrite !== undefined && typeof rewrite !== 'boolean') ||
    (socCode !== undefined && socCode !== null && !isSoc(socCode))
  ) {
    return null;
  }
  const route = (value: Record<string, unknown>): PathCompareRoute | null => {
    const parsed = parsePathDiveRequest(
      { socs: value.socs, segmentLengths: value.segmentLengths },
      isSoc
    );
    return parsed ? { socs: parsed.socs, segmentLengths: parsed.segmentLengths } : null;
  };
  const routeA = route(a);
  const routeB = route(b);
  if (!routeA || !routeB || routeKey(routeA.socs) === routeKey(routeB.socs)) {
    return null;
  }
  return {
    socCode: typeof socCode === 'string' ? socCode : null,
    a: routeA,
    b: routeB,
    expectedCost,
    rewrite: rewrite === true
  };
};

/**
 * A saved comparison on the paths page, by `comparePairKey` (openspec paths-compare): enough to
 * say it's bought and open it, with no read of the summary itself.
 */
export type PathCompareSummary = {
  compareId: string;
  routeAKey: string;
  routeBKey: string;
  endTitleA: string;
  endTitleB: string;
};

/** One version of a detailed comparison summary, as the panel reads it. */
export type PathCompareVersionView = {
  version: number;
  usedCvProfile: boolean;
  /** In the order the comparison was first asked for: `orientComparisonResult` turns it. */
  result: PathCompareResult;
  createdAt: string;
};

export type PathCompareDetailResponse = {
  id: string;
  socCode: string;
  /** The sides as the comparison was first asked for, which its summaries follow. */
  routeAKey: string;
  routeBKey: string;
  endTitleA: string;
  endTitleB: string;
  versionCount: number;
  favouriteVersion: number;
  versions: PathCompareVersionView[];
  createdAt: string;
  updatedAt: string;
};
