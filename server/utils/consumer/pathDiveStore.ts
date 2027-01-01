/**
 * Where a path dive's docs live (openspec paths-dive, design §2), shared by the dive itself
 * (`pathDive.ts`) and the paths and report reads (`paths.ts`): the account's one job doc, each
 * dive under its tree's unlock, and its versions. A detailed comparison summary (openspec
 * paths-compare, `pathCompare.ts`) shares the job doc and keeps its comparisons and their
 * versions under the unlock too. Server-only in `firestore.rules`, like every doc
 * under `consumer_accounts/{uid}`, and removed with the account by `recursiveDelete`.
 */
import type { DocumentReference, Firestore } from 'firebase-admin/firestore';
import { PATH_DIVE_TIMEOUT_MS } from '../../../shared/utils/pathDive';
import type { PathCompareResult } from '../../../shared/utils/pathCompare';
import type {
  PathAiJobKind,
  PathCompareJobRoutes,
  PathDiveJobStatus,
  PathDiveJobView,
  PathDivePlan,
  PathDiveStage
} from '../../../shared/utils/pathDive';
import type { ConsumerCountry } from '../../../shared/utils/consumerAccount';
import type { ReportPathComparison, ReportPathPlan } from '../../../shared/utils/reports';
import type { StoredCareerPathStep } from '../../../shared/utils/skills';
import { useAdminFirestore } from '../firebase';
import { pathUnlockRef } from '../reports/pathsReport';
import { CONSUMER_ACCOUNTS_COLLECTION } from './account';

export const PATH_DIVE_JOBS_SUBCOLLECTION = 'path_dive_jobs';
export const PATH_DIVES_SUBCOLLECTION = 'dives';
export const PATH_DIVE_VERSIONS_SUBCOLLECTION = 'versions';
export const PATH_COMPARISONS_SUBCOLLECTION = 'comparisons';

export type PathDiveJobDoc = {
  jobId: string;
  /** What the job writes (openspec paths-compare); missing on a job from before: a plan. */
  kind?: PathAiJobKind;
  /** A comparison job's two routes; its `socs` and `segmentLengths` are its A route's. */
  compare?: PathCompareJobRoutes | null;
  socCode: string;
  socs: string[];
  segmentLengths: number[];
  diveId: string;
  endJobTitle: string;
  isRewrite: boolean;
  /**
   * An extension (openspec paths-dive-length), with the plan's moves before it; and the plan's
   * moves once the job is done. Missing on a job from before length pricing: a whole route.
   */
  isExtend?: boolean;
  previousPlannedMoves?: number | null;
  plannedMoves?: number;
  status: PathDiveJobStatus;
  stage: PathDiveStage | null;
  usesCvProfile: boolean | null;
  /**
   * Read when the dive started (the full price for a first dive or a rewrite, the gap for an
   * extension) and charged only when it turns `ready`.
   */
  lockedPrice: number;
  errorReason: string | null;
  startedAt: string;
  updatedAt: string;
  /** Set when the toast was opened or closed, so it doesn't come back on reload. */
  dismissedAt: string | null;
  /** A finished plan's rough time, when it became the favourite (openspec paths-compare). */
  totalTime?: string | null;
};

export type StoredPathDiveDoc = {
  id: string;
  socCode: string;
  country: ConsumerCountry;
  socs: string[];
  segmentLengths: number[];
  steps: StoredCareerPathStep[];
  startTitle: string;
  isPaid: true;
  /** Every credit paid for the plan: its first version, each rewrite and each extension. */
  paidCredits: number;
  versionCount: number;
  favouriteVersion: number;
  /**
   * The moves from the start the plan covers (openspec paths-dive-length). Missing on a plan from
   * before length pricing, which covers its whole route (`plannedMovesOf`).
   */
  plannedMoves?: number;
  createdAt: string;
  updatedAt: string;
};

export type StoredPathDiveVersion = {
  version: number;
  /** The moves it covers (missing: all of them), and where an extension grew it from. */
  plannedMoves?: number;
  extendedFrom?: number | null;
  model: string;
  creditsSpent: number;
  /** Whether the AI was sent their confirmed profile, or only the jobs' own skills. */
  usedCvProfile: boolean;
  plan: PathDivePlan;
  createdAt: string;
};

/** A detailed comparison summary (openspec paths-compare), its sides as first asked for. */
export type StoredPathCompareDoc = {
  id: string;
  socCode: string;
  country: ConsumerCountry;
  routeAKey: string;
  socsA: string[];
  segmentLengthsA: number[];
  stepsA: StoredCareerPathStep[];
  endTitleA: string;
  routeBKey: string;
  socsB: string[];
  segmentLengthsB: number[];
  stepsB: StoredCareerPathStep[];
  endTitleB: string;
  startTitle: string;
  isPaid: true;
  /** Every credit paid for it: its first version and each rewrite. */
  paidCredits: number;
  versionCount: number;
  favouriteVersion: number;
  createdAt: string;
  updatedAt: string;
};

export type StoredPathCompareVersion = {
  version: number;
  model: string;
  creditsSpent: number;
  /** Whether the AI was sent their confirmed profile, or only the jobs' own skills. */
  usedCvProfile: boolean;
  result: PathCompareResult;
  createdAt: string;
};

type Store = { db?: Firestore; now?: number };

/** How many moves a plan covers: the whole route for one from before length pricing. */
export const plannedMovesOf = (dive: Pick<StoredPathDiveDoc, 'plannedMoves' | 'socs'>): number =>
  dive.plannedMoves ?? dive.socs.length;

/** How many moves a version covers. */
export const versionPlannedMovesOf = (version: StoredPathDiveVersion): number =>
  version.plannedMoves ?? version.plan.moves.length;

/** Dive writes stop under e2e, where the server writes to production (CODE_STANDARDS §10). */
export const writesAllowed = (): boolean => process.env.E2E !== 'true';

const accountRefOf = (db: Firestore, uid: string): DocumentReference =>
  db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid);

export const pathDiveJobRef = (db: Firestore, uid: string): DocumentReference =>
  accountRefOf(db, uid).collection(PATH_DIVE_JOBS_SUBCOLLECTION).doc('current');

export const pathDiveRef = (
  db: Firestore,
  uid: string,
  socCode: string,
  diveId: string
): DocumentReference =>
  pathUnlockRef(db, uid, socCode).collection(PATH_DIVES_SUBCOLLECTION).doc(diveId);

export const pathCompareRef = (
  db: Firestore,
  uid: string,
  socCode: string,
  compareId: string
): DocumentReference =>
  pathUnlockRef(db, uid, socCode).collection(PATH_COMPARISONS_SUBCOLLECTION).doc(compareId);

/** A plan's or a comparison's version. */
export const versionRef = (parent: DocumentReference, version: number): DocumentReference =>
  parent.collection(PATH_DIVE_VERSIONS_SUBCOLLECTION).doc(String(version));

export const isStale = (job: PathDiveJobDoc, now: number): boolean =>
  job.status === 'writing' && now - Date.parse(job.startedAt) >= PATH_DIVE_TIMEOUT_MS;

/** What the toast is sent: never the price. */
export const toJobView = (job: PathDiveJobDoc): PathDiveJobView => {
  const plannedMoves = job.plannedMoves ?? job.socs.length;
  const previousPlannedMoves = job.previousPlannedMoves ?? null;
  return {
    jobId: job.jobId,
    kind: job.kind ?? 'dive',
    compare: job.compare ?? null,
    socCode: job.socCode,
    socs: job.socs,
    segmentLengths: job.segmentLengths,
    diveId: job.diveId,
    endJobTitle: job.endJobTitle,
    isRewrite: job.isRewrite,
    isExtend: job.isExtend === true,
    plannedMoves,
    previousPlannedMoves,
    movesToWrite: plannedMoves - (previousPlannedMoves ?? 0),
    status: job.status,
    stage: job.stage,
    usesCvProfile: job.usesCvProfile,
    errorReason: job.errorReason,
    startedAt: job.startedAt,
    dismissed: job.dismissedAt !== null,
    totalTime: job.totalTime ?? null
  };
};

const timedOut = (job: PathDiveJobDoc, at: string): PathDiveJobDoc => ({
  ...job,
  status: 'failed',
  stage: null,
  errorReason: 'timed-out',
  updatedAt: at
});

/**
 * The account's dive job, with one still writing past `PATH_DIVE_TIMEOUT_MS` failed (and so never
 * charged: the plan's commit checks the job is still writing). Called by the toast's status read,
 * `GET /api/account/paths`, and a new start. Null when they've never dived.
 */
export const expireStaleDiveJob = async (
  uid: string,
  { db = useAdminFirestore(), now = Date.now() }: Store = {}
): Promise<PathDiveJobDoc | null> => {
  const ref = pathDiveJobRef(db, uid);
  const snapshot = await ref.get();
  if (!snapshot.exists) {
    return null;
  }
  const job = snapshot.data() as PathDiveJobDoc;
  if (!isStale(job, now)) {
    return job;
  }
  const at = new Date(now).toISOString();
  if (!writesAllowed()) {
    return timedOut(job, at);
  }
  return db.runTransaction(async (transaction) => {
    const fresh = await transaction.get(ref);
    const current = fresh.data() as PathDiveJobDoc | undefined;
    if (!current || !isStale(current, now)) {
      return current ?? null;
    }
    const failed = timedOut(current, at);
    transaction.update(ref, {
      status: failed.status,
      stage: null,
      errorReason: failed.errorReason,
      updatedAt: at
    });
    return failed;
  });
};

/** A dived kept path's favourite plan, for its report (two reads). Null when it can't be read. */
export const readFavouritePlan = async (
  db: Firestore,
  uid: string,
  socCode: string,
  diveId: string
): Promise<ReportPathPlan | null> => {
  const ref = pathDiveRef(db, uid, socCode, diveId);
  const snapshot = await ref.get();
  const dive = snapshot.data() as StoredPathDiveDoc | undefined;
  if (!dive) {
    return null;
  }
  const version = (await versionRef(ref, dive.favouriteVersion).get()).data() as
    StoredPathDiveVersion | undefined;
  return version
    ? {
        diveId,
        favouriteVersion: dive.favouriteVersion,
        versionCount: dive.versionCount,
        plan: version.plan,
        plannedMoves: plannedMovesOf(dive),
        totalMoves: dive.socs.length
      }
    : null;
};

/** A comparison's favourite summary, for its tree's report (two reads). Null when it can't be read. */
export const readFavouriteComparison = async (
  db: Firestore,
  uid: string,
  socCode: string,
  compareId: string
): Promise<ReportPathComparison | null> => {
  const ref = pathCompareRef(db, uid, socCode, compareId);
  const compare = (await ref.get()).data() as StoredPathCompareDoc | undefined;
  if (!compare) {
    return null;
  }
  const version = (await versionRef(ref, compare.favouriteVersion).get()).data() as
    StoredPathCompareVersion | undefined;
  return version
    ? {
        compareId,
        routeAKey: compare.routeAKey,
        routeBKey: compare.routeBKey,
        endTitleA: compare.endTitleA,
        endTitleB: compare.endTitleB,
        favouriteVersion: compare.favouriteVersion,
        versionCount: compare.versionCount,
        result: version.result
      }
    : null;
};
