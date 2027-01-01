import type { Route } from '@playwright/test';
import {
  type PathDiveDetailResponse,
  pathDiveId,
  type PathDiveJobView,
  type PathDivePlan,
  type PathDiveSummary,
  type PathDiveVersionView
} from '../../shared/utils/pathDive';
import {
  comparePairKey,
  type PathCompareDetailResponse,
  pathCompareId,
  type PathCompareResult
} from '../../shared/utils/pathCompare';
import { routeKey, type StoredCareerPathStep } from '../../shared/utils/skills';

// The path dive's server for e2e (openspec paths-dive): POST /api/account/paths/dive starts a job,
// each status read moves it on (reading → writing the actions → ready, or failed), and a ready
// plan is charged, saved as a version and kept, as the real job commits it. A plan covers the
// moves chosen, an extension adds more for the gap in price, and a rewrite costs the full price
// of the moves the plan covers (paths-dive-length). A detailed comparison of two paths (openspec
// paths-compare) runs in the same job slot, 1 credit each time, and keeps both paths. Nothing
// calls an AI.

export type MockDive = Omit<PathDiveDetailResponse, 'versionCount'>;

export type PathDiveMockState = {
  job: PathDiveJobView | null;
  dives: MockDive[];
  /** Holds a job that is being written where it is, for as long as it's set. */
  hold: boolean;
  /** How the next job that finishes ends. */
  outcome: 'ready' | 'failed';
  /** The body of every start, in order. */
  starts: Record<string, unknown>[];
  /** Detailed comparisons bought (openspec paths-compare). */
  comparisons: PathCompareDetailResponse[];
  /** The body of every comparison start, in order. */
  compareStarts: Record<string, unknown>[];
};

/** A comparison's summary: the version is in its words, so versions differ. */
export const compareResultFor = (version = 1): PathCompareResult => ({
  betterFit: 'a',
  verdictHeadline: `The first path suits you better (v${version})`,
  verdictDetail: 'It builds on the analysis work you do now.',
  pathA: {
    tradeOffs: ['Less hands-on work', 'Longer hours at the top'],
    risksAndChecks: ['Few openings', 'Check whether your employer promotes from within']
  },
  pathB: {
    tradeOffs: ['A lower ceiling', 'A pay dip at first'],
    risksAndChecks: ['A crowded field', 'Check which certificates adverts ask for']
  }
});

/** Each saved comparison's summary by its pair, as the paths answer carries them. */
export const comparisonsByPair = (
  comparisons: readonly PathCompareDetailResponse[]
): Record<
  string,
  { compareId: string; routeAKey: string; routeBKey: string; endTitleA: string; endTitleB: string }
> =>
  Object.fromEntries(
    comparisons.map((entry) => [
      comparePairKey(entry.routeAKey, entry.routeBKey),
      {
        compareId: entry.id,
        routeAKey: entry.routeAKey,
        routeBKey: entry.routeBKey,
        endTitleA: entry.endTitleA,
        endTitleB: entry.endTitleB
      }
    ])
  );

/** A plan for a route, three actions a move; the version is in every line, so they differ. */
export const divePlanFor = (socs: readonly string[], version = 1): PathDivePlan => ({
  totalTime: '4 to 7 years',
  totalTimeNote: 'It varies with your experience and the jobs going.',
  moves: socs.map((soc, index) => ({
    soc,
    roughTime: index === 0 ? '1 to 2 years' : '2 to 3 years',
    actions: [
      {
        type: 'practise',
        summary: `Take on requirements work (v${version}, ${soc})`,
        detail: 'Ask to join the next planning sessions and write up what the users need.',
        time: 'A few months, at work',
        effort: 'low',
        skillGapsClosed: ['manage staff']
      },
      {
        type: 'learn',
        summary: `Learn process mapping (v${version}, ${soc})`,
        detail: 'A short online course is enough to start.',
        time: '4 to 8 weeks',
        effort: 'medium',
        skillGapsClosed: []
      },
      {
        type: 'lead',
        summary: `Lead a small project (v${version}, ${soc})`,
        detail: 'Offer to run one piece of work end to end.',
        time: 'One project',
        effort: 'high',
        skillGapsClosed: []
      }
    ],
    watchOuts: [{ title: 'less hands-on', detail: 'Some of these roles are mostly meetings.' }]
  }))
});

/** A version covering the route's first `plannedMoves` moves. */
const versionOf = (
  socs: readonly string[],
  version: number,
  plannedMoves = socs.length,
  extendedFrom: number | null = null
): PathDiveVersionView => ({
  version,
  plannedMoves,
  extendedFrom,
  usedCvProfile: false,
  plan: divePlanFor(socs.slice(0, plannedMoves), version),
  createdAt: new Date().toISOString()
});

/** A dive as a test starts with it: one version, its favourite, covering `plannedMoves`. */
export const mockDive = (
  socCode: string,
  socs: string[],
  steps: StoredCareerPathStep[],
  startTitle: string,
  segmentLengths: number[] = [socs.length],
  plannedMoves = socs.length
): MockDive => ({
  id: pathDiveId(socCode, socs),
  socCode,
  socs,
  segmentLengths,
  steps,
  startTitle,
  favouriteVersion: 1,
  plannedMoves,
  versions: [versionOf(socs, 1, plannedMoves)],
  createdAt: '2026-12-31T09:00:00.000Z',
  updatedAt: '2026-12-31T09:00:00.000Z'
});

export const detailOf = (dive: MockDive): PathDiveDetailResponse => ({
  ...dive,
  versionCount: dive.versions.length
});

const fail = (route: Route, status: number, reason?: string, extra = {}): Promise<void> =>
  route.fulfill({
    status,
    json: {
      statusCode: status,
      statusMessage: 'Refused.',
      ...(reason && { data: { reason, ...extra } })
    }
  });

export const createPathDiveServer = (
  state: PathDiveMockState,
  deps: {
    /** The account's tree, when it's unlocked. */
    tree: () => string | null;
    startTitle: () => string;
    stepOf: (soc: string) => StoredCareerPathStep;
    /** The first route segment must be one of the tree's. */
    isTreeRoute: (socs: readonly string[]) => boolean;
    /** What a plan of this many moves costs now. */
    cost: (moves: number) => number;
    /** Whether a plan may cover this many moves of the route: only what the buttons offer. */
    isOffered: (totalMoves: number, moves: number) => boolean;
    balance: () => number;
    /** Takes the credits at commit; false when they're short by then. */
    charge: (
      cost: number,
      diveId: string,
      title: string,
      tool?: 'define_your_path_dive' | 'define_your_path_compare'
    ) => boolean;
    /** The plan is saved: the path is kept by it. */
    onReady: (dive: MockDive) => void;
    priceAboveShown: (cost: number, expected: unknown) => boolean;
    /** What a detailed comparison costs now. */
    compareCost: () => number;
    /** A comparison is saved: both paths are kept by it. */
    onCompared: (socsA: readonly string[], socsB: readonly string[]) => void;
  }
): { handle: (route: Route, path: string, method: string, body: unknown) => Promise<boolean> } => {
  let nextJob = 1;
  // each job's price, read when it started and charged when it's ready
  const lockedPrices = new Map<string, number>();

  const finishComparison = (job: PathDiveJobView): PathDiveJobView => {
    const routes = job.compare!;
    const price = lockedPrices.get(job.jobId) ?? 0;
    if (!deps.charge(price, job.diveId, job.endJobTitle, 'define_your_path_compare')) {
      return { ...job, status: 'failed', stage: null, errorReason: 'insufficient-credits' };
    }
    const now = new Date().toISOString();
    const existing = state.comparisons.find((entry) => entry.id === job.diveId);
    if (existing) {
      const version = existing.versionCount + 1;
      existing.versions.push({
        version,
        usedCvProfile: false,
        result: compareResultFor(version),
        createdAt: now
      });
      existing.versionCount = version;
      existing.updatedAt = now;
    } else {
      state.comparisons.push({
        id: job.diveId,
        socCode: job.socCode,
        routeAKey: routeKey(routes.socsA),
        routeBKey: routeKey(routes.socsB),
        endTitleA: routes.endTitleA,
        endTitleB: routes.endTitleB,
        versionCount: 1,
        favouriteVersion: 1,
        versions: [
          { version: 1, usedCvProfile: false, result: compareResultFor(1), createdAt: now }
        ],
        createdAt: now,
        updatedAt: now
      });
    }
    deps.onCompared(routes.socsA, routes.socsB);
    return { ...job, status: 'ready', stage: null };
  };

  const finish = (job: PathDiveJobView): PathDiveJobView => {
    if (state.outcome === 'failed') {
      return { ...job, status: 'failed', stage: null, errorReason: 'ai-unavailable' };
    }
    if (job.kind === 'compare') {
      return finishComparison(job);
    }
    const existing = state.dives.find((dive) => dive.id === job.diveId);
    const price = lockedPrices.get(job.jobId) ?? 0;
    if (price > 0 && !deps.charge(price, job.diveId, job.endJobTitle)) {
      return { ...job, status: 'failed', stage: null, errorReason: 'insufficient-credits' };
    }
    const now = new Date().toISOString();
    let dive: MockDive;
    if (existing) {
      const version = existing.versions.length + 1;
      existing.versions.push(
        versionOf(
          job.socs,
          version,
          job.plannedMoves,
          job.isExtend ? job.previousPlannedMoves : null
        )
      );
      if (job.isExtend) {
        // the longer plan is the one they have now
        existing.plannedMoves = job.plannedMoves;
        existing.favouriteVersion = version;
      }
      existing.updatedAt = now;
      dive = existing;
    } else {
      dive = {
        id: job.diveId,
        socCode: job.socCode,
        socs: job.socs,
        segmentLengths: job.segmentLengths,
        steps: job.socs.map(deps.stepOf),
        startTitle: deps.startTitle(),
        favouriteVersion: 1,
        plannedMoves: job.plannedMoves,
        versions: [versionOf(job.socs, 1, job.plannedMoves)],
        createdAt: now,
        updatedAt: now
      };
      state.dives.push(dive);
    }
    deps.onReady(dive);
    return { ...job, status: 'ready', stage: null };
  };

  // one step per read: the toast shows the real stages, and a test can hold it on one
  const advance = (): void => {
    const job = state.job;
    if (!job || job.status !== 'writing' || state.hold) {
      return;
    }
    state.job =
      job.stage === 'reading_cv' || job.stage === 'checking_skills'
        ? { ...job, stage: 'writing_actions' }
        : finish(job);
  };

  const handle = async (
    route: Route,
    path: string,
    method: string,
    body: unknown
  ): Promise<boolean> => {
    if (path === '/api/account/paths/dive/status') {
      advance();
      await route.fulfill({ json: { job: state.job } });
      return true;
    }
    if (path === '/api/account/paths/dive/dismiss') {
      if (state.job && state.job.status !== 'writing') {
        state.job = { ...state.job, dismissed: true };
      }
      await route.fulfill({ json: { job: state.job } });
      return true;
    }
    if (path === '/api/account/paths/dive') {
      const input = (body ?? {}) as {
        socCode?: string;
        socs?: string[];
        segmentLengths?: number[];
        rewrite?: boolean;
        plannedMoves?: unknown;
        extend?: boolean;
        expectedCost?: unknown;
      };
      state.starts.push(input as Record<string, unknown>);
      const socCode = input.socCode ?? deps.tree();
      const socs = input.socs ?? [];
      const lengths = input.segmentLengths ?? [];
      if (!socCode || socCode !== deps.tree()) {
        await fail(route, 403, 'paths-locked');
        return true;
      }
      if (
        !socs.length ||
        lengths.reduce((sum, length) => sum + length, 0) !== socs.length ||
        !deps.isTreeRoute(socs.slice(0, lengths[0]))
      ) {
        await route.fulfill({ status: 400, json: { statusMessage: 'Choose one of your paths.' } });
        return true;
      }
      let plannedMoves = input.plannedMoves ?? socs.length;
      if (
        (input.rewrite && input.extend) ||
        typeof plannedMoves !== 'number' ||
        !deps.isOffered(socs.length, plannedMoves)
      ) {
        await route.fulfill({ status: 400, json: { statusMessage: 'Choose a length.' } });
        return true;
      }
      const diveId = pathDiveId(socCode, socs);
      const existing = state.dives.find((dive) => dive.id === diveId);
      let cost = 0;
      const checkPrice = async (): Promise<boolean> => {
        if (deps.priceAboveShown(cost, input.expectedCost)) {
          await fail(route, 409, 'price-changed', { cost });
          return false;
        }
        if (deps.balance() < cost) {
          await fail(route, 402, 'insufficient-credits');
          return false;
        }
        return true;
      };
      if (input.rewrite) {
        if (!existing) {
          await fail(route, 404, 'dive-not-found');
          return true;
        }
        plannedMoves = existing.plannedMoves;
        cost = deps.cost(plannedMoves);
        if (!(await checkPrice())) {
          return true;
        }
      } else if (input.extend) {
        if (!existing) {
          await fail(route, 404, 'dive-not-found');
          return true;
        }
        if (plannedMoves <= existing.plannedMoves) {
          await fail(route, 400, 'invalid-extension');
          return true;
        }
        cost = Math.max(0, deps.cost(plannedMoves) - deps.cost(existing.plannedMoves));
        if (!(await checkPrice())) {
          return true;
        }
      } else {
        if (existing) {
          await fail(route, 409, 'dive-already-exists');
          return true;
        }
        cost = deps.cost(plannedMoves);
        if (!(await checkPrice())) {
          return true;
        }
      }
      if (state.job?.status === 'writing') {
        await fail(route, 409, 'dive-in-progress');
        return true;
      }
      const previousPlannedMoves = input.extend ? existing!.plannedMoves : null;
      state.job = {
        jobId: `job-${nextJob++}`,
        socCode,
        socs,
        segmentLengths: lengths,
        diveId,
        endJobTitle: deps.stepOf(socs.at(-1)!).title,
        isRewrite: input.rewrite === true,
        isExtend: input.extend === true,
        plannedMoves,
        previousPlannedMoves,
        movesToWrite: plannedMoves - (previousPlannedMoves ?? 0),
        status: 'writing',
        stage: 'reading_cv',
        usesCvProfile: false,
        errorReason: null,
        startedAt: new Date().toISOString(),
        dismissed: false,
        kind: 'dive',
        compare: null,
        totalTime: null
      };
      lockedPrices.set(state.job.jobId, cost);
      await route.fulfill({ status: 202, json: { job: state.job } });
      return true;
    }
    if (path === '/api/account/paths/compare') {
      const input = (body ?? {}) as {
        a?: { socs?: string[]; segmentLengths?: number[] };
        b?: { socs?: string[]; segmentLengths?: number[] };
        rewrite?: boolean;
        expectedCost?: unknown;
      };
      state.compareStarts.push(input as Record<string, unknown>);
      const socCode = deps.tree();
      if (!socCode) {
        await fail(route, 403, 'paths-locked');
        return true;
      }
      const sides = [input.a, input.b].map((side) => ({
        socs: side?.socs ?? [],
        segmentLengths: side?.segmentLengths ?? []
      }));
      const [a, b] = sides as [
        { socs: string[]; segmentLengths: number[] },
        { socs: string[]; segmentLengths: number[] }
      ];
      if (
        sides.some(
          (side) =>
            !side.socs.length ||
            side.segmentLengths.reduce((sum, length) => sum + length, 0) !== side.socs.length ||
            !deps.isTreeRoute(side.socs.slice(0, side.segmentLengths[0]))
        ) ||
        routeKey(a.socs) === routeKey(b.socs)
      ) {
        await route.fulfill({ status: 400, json: { statusMessage: 'Choose two of your paths.' } });
        return true;
      }
      const compareId = pathCompareId(socCode, a.socs, b.socs);
      const existing = state.comparisons.find((entry) => entry.id === compareId);
      if (input.rewrite && !existing) {
        await fail(route, 404, 'compare-not-found');
        return true;
      }
      if (!input.rewrite && existing) {
        await fail(route, 409, 'compare-already-exists');
        return true;
      }
      const cost = deps.compareCost();
      if (deps.priceAboveShown(cost, input.expectedCost)) {
        await fail(route, 409, 'price-changed', { cost });
        return true;
      }
      if (deps.balance() < cost) {
        await fail(route, 402, 'insufficient-credits');
        return true;
      }
      if (state.job?.status === 'writing') {
        await fail(route, 409, 'dive-in-progress');
        return true;
      }
      const endA = deps.stepOf(a.socs.at(-1)!).title;
      const endB = deps.stepOf(b.socs.at(-1)!).title;
      state.job = {
        jobId: `job-${nextJob++}`,
        socCode,
        socs: a.socs,
        segmentLengths: a.segmentLengths,
        diveId: compareId,
        endJobTitle: `${endA} vs ${endB}`,
        isRewrite: input.rewrite === true,
        isExtend: false,
        plannedMoves: a.socs.length,
        previousPlannedMoves: null,
        movesToWrite: a.socs.length,
        status: 'writing',
        stage: 'reading_cv',
        usesCvProfile: false,
        errorReason: null,
        startedAt: new Date().toISOString(),
        dismissed: false,
        kind: 'compare',
        compare: {
          socsA: a.socs,
          segmentLengthsA: a.segmentLengths,
          socsB: b.socs,
          segmentLengthsB: b.segmentLengths,
          endTitleA: endA,
          endTitleB: endB
        },
        totalTime: null
      };
      lockedPrices.set(state.job.jobId, cost);
      await route.fulfill({ status: 202, json: { job: state.job } });
      return true;
    }
    const comparison = /^\/api\/account\/paths\/compare\/([^/]+)$/.exec(path);
    if (comparison) {
      const entry = state.comparisons.find(
        (saved) => saved.id === decodeURIComponent(comparison[1]!)
      );
      if (!entry) {
        await fail(route, 404, 'compare-not-found');
        return true;
      }
      if (method === 'PATCH') {
        const version = (body as { favouriteVersion?: unknown } | null)?.favouriteVersion;
        if (typeof version !== 'number' || version < 1 || version > entry.versionCount) {
          await route.fulfill({ status: 400, json: { statusMessage: 'Choose a version.' } });
          return true;
        }
        entry.favouriteVersion = version;
      }
      await route.fulfill({ json: entry });
      return true;
    }
    const one = /^\/api\/account\/paths\/dive\/([^/]+)$/.exec(path);
    if (one) {
      const dive = state.dives.find((entry) => entry.id === decodeURIComponent(one[1]!));
      if (!dive) {
        await fail(route, 404, 'dive-not-found');
        return true;
      }
      if (method === 'PATCH') {
        const version = (body as { favouriteVersion?: unknown } | null)?.favouriteVersion;
        const chosen = dive.versions.find((entry) => entry.version === version);
        // a version shorter than the plan is kept to read, never as the favourite
        if (!chosen || chosen.plannedMoves !== dive.plannedMoves) {
          await route.fulfill({
            status: 400,
            json: { statusMessage: 'Choose one of your versions.' }
          });
          return true;
        }
        dive.favouriteVersion = version;
      }
      await route.fulfill({ json: detailOf(dive) });
      return true;
    }
    return false;
  };

  return { handle };
};

/** Each dive's route key and summary, as the paths answer carries them. */
export const divesByRoute = (dives: readonly MockDive[]): Record<string, PathDiveSummary> =>
  Object.fromEntries(
    dives.map((dive) => [
      routeKey(dive.socs),
      {
        diveId: dive.id,
        endJobTitle: dive.steps.at(-1)?.title ?? '',
        plannedMoves: dive.plannedMoves,
        totalMoves: dive.socs.length,
        totalTime:
          dive.versions.find((version) => version.version === dive.favouriteVersion)?.plan
            .totalTime ?? null
      }
    ])
  );
