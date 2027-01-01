// The comparison panel's view helpers (openspec paths-compare, Phase 6e): each side as a
// `ComparePath` (a tree route, a Keep going route joined to the moves before it, the chosen path
// or a kept one), the jobs still missing pay, the picker's search over the tree, and what "In
// short" reads about each side. Pure, so the panel and the picker stay thin and these are tested
// on their own. Apart from `pathsView.ts`, which is already about 900 lines.

import type { DivePrefix } from './pathsView';
import { canDiveRoute, pathKeyOf, socsWithoutPay } from './pathsView';
import type {
  ComparePath,
  ComparisonSideFacts,
  PathSkillsToBuild
} from '~~/shared/utils/pathCompare';
import { pathNeedsLicence } from '~~/shared/utils/pathCompare';
import {
  type CareerPathsResponse,
  careerPathView,
  type CareerPathView,
  type PathPays,
  type PathRatingLabel,
  routeKey,
  type StoredTreeRoute,
  treeRoutePath,
  type UnlockedCareerPathTree
} from '~~/shared/utils/skills';

const RATING_ORDER: Readonly<Record<PathRatingLabel, number>> = {
  strong: 0,
  good: 1,
  possible: 2
};

/** The weaker of two ratings: a joined route is only as strong as its weakest part. */
export const weakerLabel = (a: PathRatingLabel, b: PathRatingLabel): PathRatingLabel =>
  RATING_ORDER[a] >= RATING_ORDER[b] ? a : b;

/** End pay against their own pay, as a fraction; null without both. */
const gainOver = (endPay: number | null, userPay: number | null): number | null =>
  endPay !== null && userPay ? (endPay - userPay) / userPay : null;

/**
 * A path as one side of a comparison, from their job: a Keep going path joins the moves before
 * it (`prefix`), each part a segment, rated by its weakest part, and its gain is against their own
 * pay, not the hop's start job's.
 */
export const comparePathOf = (
  prefix: DivePrefix | null,
  path: CareerPathView,
  userPay: number | null
): ComparePath => {
  const own = path.steps.map((step) => step.soc);
  const steps = [...(prefix?.steps ?? []), ...path.steps];
  const endPay = steps.at(-1)?.typicalPay ?? null;
  return {
    socs: [...(prefix?.socs ?? []), ...own],
    segmentLengths: [...(prefix?.segmentLengths ?? []), own.length],
    view: {
      steps,
      label: prefix?.label ? weakerLabel(prefix.label, path.label) : path.label,
      weakestOverlap: Math.min(...steps.map((step) => step.overlap)),
      endPay,
      gainOverUserPct: gainOver(endPay, userPay)
    }
  };
};

/** What a Keep going list under `path` continues from: the route so far, as a prefix. */
export const comparePrefixOf = (prefix: DivePrefix | null, path: CareerPathView): DivePrefix => {
  const own = path.steps.map((step) => step.soc);
  return {
    socs: [...(prefix?.socs ?? []), ...own],
    segmentLengths: [...(prefix?.segmentLengths ?? []), own.length],
    steps: [...(prefix?.steps ?? []), ...path.steps],
    label: prefix?.label ? weakerLabel(prefix.label, path.label) : path.label
  };
};

/** A tree route as a side, priced with whatever pay the page has so far. */
export const treeComparePath = (
  tree: Pick<UnlockedCareerPathTree, 'j'>,
  route: StoredTreeRoute,
  pays: Readonly<PathPays>,
  userPay: number | null
): ComparePath => ({
  socs: [...route.s],
  segmentLengths: [route.s.length],
  view: careerPathView(treeRoutePath(route, tree.j), pays, userPay, (soc) => tree.j[soc]?.q)
});

/**
 * A side as it should show now: a tree route is priced again from the page's pay, so figures
 * fetched after it was picked appear; any other route (a Keep going one) keeps its own.
 */
export const freshComparePath = (
  side: ComparePath,
  tree: Pick<UnlockedCareerPathTree, 'j' | 'r'>,
  pays: Readonly<PathPays>,
  userPay: number | null
): ComparePath => {
  if (side.segmentLengths.length !== 1) {
    return side;
  }
  const key = routeKey(side.socs);
  const route = tree.r.find((entry) => routeKey(entry.s) === key);
  return route ? treeComparePath(tree, route, pays, userPay) : side;
};

/**
 * The tree's jobs on these sides with no pay yet, for `loadPays` (`socsWithoutPay`, kept to the
 * tree: `GET /api/account/paths/pay` refuses a Keep going job off it).
 */
export const treeSocsWithoutPay = (
  sides: readonly (ComparePath | null)[],
  pays: Readonly<PathPays>,
  tree: Pick<UnlockedCareerPathTree, 'j'>
): string[] =>
  socsWithoutPay(
    sides.flatMap((side) => (side ? [side.view] : [])),
    pays
  ).filter((soc) => Object.hasOwn(tree.j, soc));

/**
 * The picker's search (6e decisions: any path in your tree): tree routes with a job whose title or
 * group holds every word typed, in the tree's order (strongest first), leaving out the routes
 * given, at most `limit`. Nothing typed finds nothing.
 */
export const searchTreeRoutes = (
  tree: Pick<UnlockedCareerPathTree, 'j' | 'r'>,
  query: string,
  exclude: readonly string[],
  limit = 25
): StoredTreeRoute[] => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) {
    return [];
  }
  const skip = new Set(exclude);
  const found: StoredTreeRoute[] = [];
  for (const route of tree.r) {
    if (found.length >= limit) {
      break;
    }
    if (skip.has(routeKey(route.s))) {
      continue;
    }
    const text = route.s
      .map((soc) => `${tree.j[soc]?.t ?? ''} ${tree.j[soc]?.g ?? ''}`)
      .join(' ')
      .toLowerCase();
    if (words.every((word) => text.includes(word))) {
      found.push(route);
    }
  }
  return found;
};

/** What "In short" reads about one side. */
export const compareSideFacts = (
  side: ComparePath,
  toBuild: Pick<PathSkillsToBuild, 'skills' | 'hasUnlisted'>
): ComparisonSideFacts => ({
  endPay: side.view.endPay,
  skillCount: toBuild.skills.length,
  hasUnlisted: toBuild.hasUnlisted,
  needsLicence: pathNeedsLicence(side.view),
  moves: side.view.steps.length
});

/** Both sides end at the same job, so sentences name them by side as well as by job. */
export const endTitlesMatch = (a: ComparePath | null, b: ComparePath | null): boolean =>
  !!a && !!b && a.view.steps.at(-1)?.title === b.view.steps.at(-1)?.title;

/** The route's key, for the A/B pair and the saved comparison it might have. */
export const comparePathKey = (side: Pick<ComparePath, 'view'>): string => pathKeyOf(side.view);

/** The paths response once their tree is unlocked. */
export type UnlockedPaths = Extract<CareerPathsResponse, { unlocked: true }>;

/**
 * A kept or saved route as a side, by its key: a tree route priced with the page's pay, else a
 * kept Keep going route as the server sent it; null when it's neither (a route since dropped).
 */
export const comparePathForKey = (
  data: Pick<UnlockedPaths, 'tree' | 'extraKeptPaths' | 'userPay'>,
  key: string,
  pays: Readonly<PathPays>
): ComparePath | null => {
  const route = data.tree.r.find((entry) => routeKey(entry.s) === key);
  if (route) {
    return treeComparePath(data.tree, route, pays, data.userPay);
  }
  const extra = data.extraKeptPaths.find((entry) => routeKey(entry.socs) === key);
  return extra
    ? { socs: [...extra.socs], segmentLengths: [...extra.segmentLengths], view: extra.view }
    : null;
};

/** The picker's kept paths: their chosen path first, then each kept one, each once. */
export const keptComparePaths = (
  data: Pick<UnlockedPaths, 'tree' | 'extraKeptPaths' | 'userPay' | 'chosenPath' | 'keptPathKeys'>,
  pays: Readonly<PathPays>
): ComparePath[] => {
  const chosen = data.chosenPath ? pathKeyOf(data.chosenPath) : null;
  const keys = [...new Set([...(chosen ? [chosen] : []), ...data.keptPathKeys])];
  return keys.flatMap((key) => {
    const side = comparePathForKey(data, key, pays);
    return side ? [side] : [];
  });
};

/**
 * Whether the pair can have a detailed summary: each side is checked as a plan's route is, so a
 * Keep going route that comes back to a job on it, or to their own, is compared free only
 * (agy run 3 of paths-compare).
 */
export const canCompareInDetail = (
  a: Pick<ComparePath, 'socs'>,
  b: Pick<ComparePath, 'socs'>,
  startSoc: string
): boolean => canDiveRoute(a.socs, startSoc) && canDiveRoute(b.socs, startSoc);
