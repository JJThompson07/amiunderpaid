import type { Route } from '@playwright/test';
import {
  type PathDiveDetailResponse,
  pathDiveId,
  type PathDiveJobView,
  type PathDivePlan,
  type PathDiveVersionView
} from '../../shared/utils/pathDive';
import { PAID_REPORT_MAX_REGENERATIONS } from '../../shared/utils/reports';
import { routeKey, type StoredCareerPathStep } from '../../shared/utils/skills';

// The path dive's server for e2e (openspec paths-dive): POST /api/account/paths/dive starts a job,
// each status read moves it on (reading → writing the actions → ready, or failed), and a ready
// plan is charged, saved as a version and kept, as the real job commits it. Nothing calls an AI.

export type MockDive = Omit<PathDiveDetailResponse, 'versionCount' | 'rewritesLeft'>;

export type PathDiveMockState = {
  job: PathDiveJobView | null;
  dives: MockDive[];
  /** Holds a job that is being written where it is, for as long as it's set. */
  hold: boolean;
  /** How the next job that finishes ends. */
  outcome: 'ready' | 'failed';
  /** The body of every start, in order. */
  starts: Record<string, unknown>[];
};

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

const versionOf = (socs: readonly string[], version: number): PathDiveVersionView => ({
  version,
  usedCvProfile: false,
  plan: divePlanFor(socs, version),
  createdAt: new Date().toISOString()
});

/** A dive as a test starts with it: one version, its favourite. */
export const mockDive = (
  socCode: string,
  socs: string[],
  steps: StoredCareerPathStep[],
  startTitle: string,
  segmentLengths: number[] = [socs.length]
): MockDive => ({
  id: pathDiveId(socCode, socs),
  socCode,
  socs,
  segmentLengths,
  steps,
  startTitle,
  favouriteVersion: 1,
  versions: [versionOf(socs, 1)],
  createdAt: '2026-12-31T09:00:00.000Z',
  updatedAt: '2026-12-31T09:00:00.000Z'
});

export const detailOf = (dive: MockDive): PathDiveDetailResponse => ({
  ...dive,
  versionCount: dive.versions.length,
  rewritesLeft: Math.max(0, PAID_REPORT_MAX_REGENERATIONS + 1 - dive.versions.length)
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
    cost: () => number;
    balance: () => number;
    /** Takes the credits at commit; false when they're short by then. */
    charge: (cost: number, diveId: string, title: string) => boolean;
    /** The plan is saved: the path is kept by it. */
    onReady: (dive: MockDive) => void;
    priceAboveShown: (cost: number, expected: unknown) => boolean;
  }
): { handle: (route: Route, path: string, method: string, body: unknown) => Promise<boolean> } => {
  let nextJob = 1;

  const finish = (job: PathDiveJobView): PathDiveJobView => {
    if (state.outcome === 'failed') {
      return { ...job, status: 'failed', stage: null, errorReason: 'ai-unavailable' };
    }
    const existing = state.dives.find((dive) => dive.id === job.diveId);
    if (!job.isRewrite && !deps.charge(deps.cost(), job.diveId, job.endJobTitle)) {
      return { ...job, status: 'failed', stage: null, errorReason: 'insufficient-credits' };
    }
    const now = new Date().toISOString();
    let dive: MockDive;
    if (existing) {
      existing.versions.push(versionOf(job.socs, existing.versions.length + 1));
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
        versions: [versionOf(job.socs, 1)],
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
      const diveId = pathDiveId(socCode, socs);
      const existing = state.dives.find((dive) => dive.id === diveId);
      if (input.rewrite) {
        if (!existing) {
          await fail(route, 404, 'dive-not-found');
          return true;
        }
        if (detailOf(existing).rewritesLeft === 0) {
          await fail(route, 409, 'no-regenerations-left');
          return true;
        }
      } else {
        if (existing) {
          await fail(route, 409, 'dive-already-exists');
          return true;
        }
        const cost = deps.cost();
        if (deps.priceAboveShown(cost, input.expectedCost)) {
          await fail(route, 409, 'price-changed', { cost });
          return true;
        }
        if (deps.balance() < cost) {
          await fail(route, 402, 'insufficient-credits');
          return true;
        }
      }
      if (state.job?.status === 'writing') {
        await fail(route, 409, 'dive-in-progress');
        return true;
      }
      state.job = {
        jobId: `job-${nextJob++}`,
        socCode,
        socs,
        segmentLengths: lengths,
        diveId,
        endJobTitle: deps.stepOf(socs.at(-1)!).title,
        isRewrite: input.rewrite === true,
        status: 'writing',
        stage: 'reading_cv',
        usesCvProfile: false,
        errorReason: null,
        startedAt: new Date().toISOString(),
        dismissed: false
      };
      await route.fulfill({ status: 202, json: { job: state.job } });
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
        if (typeof version !== 'number' || version < 1 || version > dive.versions.length) {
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
export const divesByRoute = (
  dives: readonly MockDive[]
): Record<string, { diveId: string; endJobTitle: string }> =>
  Object.fromEntries(
    dives.map((dive) => [
      routeKey(dive.socs),
      { diveId: dive.id, endJobTitle: dive.steps.at(-1)?.title ?? '' }
    ])
  );
