/**
 * Define Your Path's AI path dive, "How do I get here?" (openspec paths-dive, design §2–§3): a
 * plan for a whole route, written by the AI in the background while the toast follows the job doc
 * `consumer_accounts/{uid}/path_dive_jobs/current` through its real stages.
 *
 * A plan covers the first moves of the route the user chose, priced by how many, and can be
 * extended later for the gap between the two prices (openspec paths-dive-length).
 *
 * The price is read once when the dive starts and charged only when a checked plan is saved, in
 * the same transaction; any failure, timeout or invalid answer charges nothing. One dive runs at a
 * time per account, and a job still writing after `PATH_DIVE_TIMEOUT_MS` is failed wherever it is
 * next read, so the page never sticks. A profile goes to the AI only with the account's AI profile
 * consent, without names, employers or contact details. Under e2e nothing is written and the AI is
 * never called (CODE_STANDARDS §10).
 *
 * Never logs the API key, the request or the profile text: failures log the error's class, status
 * and redacted message only (CODE_STANDARDS §9.6).
 */
import { randomUUID } from 'node:crypto';
import Anthropic, {
  APIConnectionTimeoutError,
  APIError,
  AuthenticationError,
  PermissionDeniedError,
  RequestTimeoutError
} from '@anthropic-ai/sdk';
import type {
  DocumentReference,
  DocumentSnapshot,
  Firestore,
  Transaction
} from 'firebase-admin/firestore';
import type { ConsumerAccountProfile } from '../../../shared/utils/consumerAccount';
import { isAnySocCode, isValidSocCode, socCountryOf } from '../../../shared/utils/consumerAccount';
import { extendDiveCostFor } from '../../../shared/utils/credits';
import type { ConfirmedCvProfile } from '../../../shared/utils/cvConfirm';
import { lengthBandFor } from '../../../shared/utils/aiUsage';
import {
  joinedRoutePath,
  parsePathDiveId,
  parsePathDivePlan,
  PATH_DIVE_AI_TIMEOUT_MS,
  PATH_DIVE_MAX_TOKENS,
  PATH_DIVE_SCHEMA,
  pathDiveId,
  pathDiveSegments
} from '../../../shared/utils/pathDive';
import type {
  JoinedRoutePath,
  PathDiveDetailResponse,
  PathDiveHop,
  PathDiveJobView,
  PathDivePlan,
  PathDiveRequest
} from '../../../shared/utils/pathDive';
import { redactCredentials } from '../../../shared/utils/sanitize';
import { pathSkillGaps, routeKey } from '../../../shared/utils/skills';
import type {
  SocSkillsDoc,
  StoredCareerPathTree,
  TreeRequirementReason
} from '../../../shared/utils/skills';
import { callTrackedAi, NO_CHARGE } from '../aiUsage';
import type { UsageCharge } from '../aiUsage';
import { AI_DEPTH_MODELS, AI_EFFORT, buildPathDivePrompt } from '../cv/prompt';
import { anonymiseScoringText } from '../cv/scoreReadWithAi';
import { stripContactDetails } from '../cv/stripPersonalDetails';
import { readLatestConfirmedProfile } from '../cv/versions';
import { useAdminFirestore } from '../firebase';
import { pathsReportRef, syncPathsReportInTx } from '../reports/pathsReport';
import { getSocSkills } from '../skills';
import {
  creditSpendRefs,
  getCurrentCreditsBalance,
  newCreditSpendId,
  writeCreditSpend
} from './credits';
import { getToolCreditCost, getToolCreditPrices, isPriceAboveExpected } from './creditPrices';
import {
  expireStaleDiveJob,
  isStale,
  pathDiveJobRef,
  pathDiveRef,
  plannedMovesOf,
  toJobView,
  versionPlannedMovesOf,
  versionRef,
  writesAllowed
} from './pathDiveStore';
import type { PathDiveJobDoc, StoredPathDiveDoc, StoredPathDiveVersion } from './pathDiveStore';
import {
  cvMatchedSkillIdsOf,
  essentialSkillsFor,
  freeUnlockDoc,
  readUnlockState,
  unlocksOf
} from './paths';
import type { PathsAccount, StoredKeptPath, StoredPathUnlockDoc } from './paths';

/** The account fields a dive reads, beyond the paths' own. */
export type DiveAccount = PathsAccount &
  Pick<ConsumerAccountProfile, 'displayName' | 'aiProfileConsentAt'>;

type Store = { db?: Firestore; now?: number };

export const diveError = (
  statusCode: number,
  statusMessage: string,
  reason: string,
  details: { cost?: number } = {}
): Error => createError({ statusCode, statusMessage, data: { reason, ...details } });

/** `GET /api/account/paths/dive/status`: the toast's one read. */
export const getPathDiveStatus = async (
  uid: string,
  deps: Store = {}
): Promise<{ job: PathDiveJobView | null }> => {
  const job = await expireStaleDiveJob(uid, deps);
  return { job: job ? toJobView(job) : null };
};

/** `POST /api/account/paths/dive/dismiss`: a finished job's toast, opened or closed. */
export const dismissPathDiveJob = async (
  uid: string,
  { db = useAdminFirestore(), now = Date.now() }: Store = {}
): Promise<{ job: PathDiveJobView | null }> => {
  const job = await expireStaleDiveJob(uid, { db, now });
  if (!job || job.status === 'writing' || job.dismissedAt !== null) {
    return { job: job ? toJobView(job) : null };
  }
  const dismissedAt = new Date(now).toISOString();
  if (!writesAllowed()) {
    return { job: toJobView({ ...job, dismissedAt }) };
  }
  // only the job just read: a dive started meanwhile (another tab) keeps its toast
  const ref = pathDiveJobRef(db, uid);
  const after = await db.runTransaction(async (transaction) => {
    const current = (await transaction.get(ref)).data() as PathDiveJobDoc | undefined;
    if (current?.jobId !== job.jobId || current.status === 'writing') {
      return current ?? null;
    }
    transaction.update(ref, { dismissedAt });
    return { ...current, dismissedAt };
  });
  return { job: after ? toJobView(after) : null };
};

// --- the route --------------------------------------------------------------------------------

/** A dive's route, checked against the stored paths. */
export type PathDiveRoute = {
  socCode: string;
  own: SocSkillsDoc;
  tree: StoredCareerPathTree;
  socs: string[];
  segmentLengths: number[];
  hops: PathDiveHop[];
  /** The route as a kept path: tree steps, then each hop's. */
  kept: JoinedRoutePath;
  diveId: string;
  endJobTitle: string;
};

const notAPath = (): Error =>
  createError({ statusCode: 400, statusMessage: 'Choose one of your paths.' });

/**
 * The request's route, checked segment by segment: the first against the tree's routes, each hop
 * against the free paths of the job before it (one cached doc read each, at most four). A 400
 * when any segment isn't a stored path.
 */
export const resolvePathDiveRoute = async (
  account: PathsAccount,
  request: PathDiveRequest
): Promise<PathDiveRoute> => {
  const socCode = request.socCode ?? account.socCode;
  if (!socCode) {
    throw notAPath();
  }
  const country = socCountryOf(socCode);
  // a route never comes back to the job it starts from: its plan would count them already there
  if (
    !country ||
    request.socs.includes(socCode) ||
    !request.socs.every((soc) => isValidSocCode(soc, country))
  ) {
    throw notAPath();
  }
  const own = await getSocSkills(socCode);
  const tree = own?.paths?.tree;
  if (!own || !tree) {
    throw notAPath();
  }
  const [first, ...rest] = pathDiveSegments(request.socs, request.segmentLengths);
  const route = tree.r.find((entry) => routeKey(entry.s) === routeKey(first!));
  if (!route) {
    throw notAPath();
  }
  const hops: PathDiveHop[] = [];
  let from = first!.at(-1)!;
  for (const segment of rest) {
    const doc = await getSocSkills(from);
    const path = doc?.paths?.free.find(
      (entry) => routeKey(entry.steps.map((step) => step.soc)) === routeKey(segment)
    );
    if (!path) {
      throw notAPath();
    }
    hops.push({ path, ...(doc?.paths?.tree ? { jobs: doc.paths.tree.j } : {}) });
    from = segment.at(-1)!;
  }
  const kept = joinedRoutePath({ route, jobs: tree.j }, hops);
  return {
    socCode,
    own,
    tree,
    socs: request.socs,
    segmentLengths: request.segmentLengths,
    hops,
    kept,
    diveId: pathDiveId(socCode, request.socs),
    endJobTitle: kept.steps.at(-1)!.title
  };
};

// --- starting ---------------------------------------------------------------------------------

export type StartedPathDive = {
  job: PathDiveJobView;
  /** The dive itself, for `waitUntil`: never throws. */
  run: () => Promise<void>;
};

/**
 * `POST /api/account/paths/dive`: checks the route, then the price and the balance: a first dive
 * for the moves chosen, a rewrite for the moves the plan covers, each at full price (Josh, 1 Jan
 * 2027), or an extension for the gap. Then claims the account's one job slot. The AI runs in `run`.
 */
export const startPathDive = async (
  account: DiveAccount,
  consumer: { email: string | null; emailVerified: boolean },
  request: PathDiveRequest,
  deps: Store & { client?: DiveClient } = {}
): Promise<StartedPathDive> => {
  const { db = useAdminFirestore(), now = Date.now() } = deps;
  const route = await resolvePathDiveRoute(account, request);
  const state = await readUnlockState(db, account.uid, route.socCode);
  if (!state.unlocked) {
    throw diveError(403, 'Unlock your paths first.', 'paths-locked');
  }
  const diveSnap = await pathDiveRef(db, account.uid, route.socCode, route.diveId).get();
  const dive = diveSnap.exists ? (diveSnap.data() as StoredPathDiveDoc) : null;
  let cost = 0;
  let plannedMoves = request.plannedMoves;
  let previousPlannedMoves: number | null = null;
  const checkPrice = async (): Promise<void> => {
    if (isPriceAboveExpected(cost, request.expectedCost)) {
      throw diveError(409, 'The price has changed.', 'price-changed', { cost });
    }
    const balance = await getCurrentCreditsBalance(account.uid, { ...consumer, db, now });
    if (balance < cost) {
      throw diveError(402, 'Not enough credits.', 'insufficient-credits');
    }
  };
  if (request.rewrite) {
    if (!dive) {
      throw diveError(404, 'Plan not found.', 'dive-not-found');
    }
    // a rewrite is of the plan as it is, however long, at that length's full price
    plannedMoves = plannedMovesOf(dive);
    cost = await getToolCreditCost('define_your_path_dive', plannedMoves, {
      db,
      now: new Date(now)
    });
    await checkPrice();
  } else if (request.extend) {
    if (!dive) {
      throw diveError(404, 'Plan not found.', 'dive-not-found');
    }
    previousPlannedMoves = plannedMovesOf(dive);
    if (
      dive.segmentLengths.join() !== request.segmentLengths.join() ||
      plannedMoves <= previousPlannedMoves
    ) {
      throw diveError(400, 'Choose a longer plan.', 'invalid-extension');
    }
    const prices = await getToolCreditPrices({ db, now: new Date(now) });
    cost = extendDiveCostFor(previousPlannedMoves, plannedMoves, prices);
    await checkPrice();
  } else {
    if (dive) {
      throw diveError(409, 'You already have a plan for this path.', 'dive-already-exists');
    }
    cost = await getToolCreditCost('define_your_path_dive', plannedMoves, {
      db,
      now: new Date(now)
    });
    await checkPrice();
  }
  const at = new Date(now).toISOString();
  const job: PathDiveJobDoc = {
    jobId: randomUUID(),
    socCode: route.socCode,
    socs: route.socs,
    segmentLengths: route.segmentLengths,
    diveId: route.diveId,
    endJobTitle: route.endJobTitle,
    isRewrite: request.rewrite,
    isExtend: request.extend,
    plannedMoves,
    previousPlannedMoves,
    status: 'writing',
    stage: 'reading_cv',
    usesCvProfile: null,
    lockedPrice: cost,
    errorReason: null,
    startedAt: at,
    updatedAt: at,
    dismissedAt: null
  };
  await claimPathJobSlot(db, account.uid, job, now);
  return { job: toJobView(job), run: () => runPathDiveJob(account, route, job, deps) };
};

/**
 * Takes the account's one AI job slot for `job`, a plan or a comparison (Josh, 1 Jan 2027: one at
 * a time): a 409 while another is being written. A job stuck past the limit has failed, so it
 * doesn't hold the slot. Nothing is written under e2e.
 */
export const claimPathJobSlot = async (
  db: Firestore,
  uid: string,
  job: PathDiveJobDoc,
  now: number
): Promise<void> => {
  if (!writesAllowed()) {
    return;
  }
  const ref = pathDiveJobRef(db, uid);
  await db.runTransaction(async (transaction) => {
    const current = await transaction.get(ref);
    const existing = current.data() as PathDiveJobDoc | undefined;
    if (existing?.status === 'writing' && !isStale(existing, now)) {
      throw diveError(409, 'Another plan is being written.', 'dive-in-progress');
    }
    transaction.set(ref, job);
  });
};

// --- running ----------------------------------------------------------------------------------

export type DiveClient = Pick<Anthropic, 'messages'>;

/** Why a dive failed, as the job doc records it (never shown raw: the page words it). */
export class DiveFailure extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

/** What a log line names: a plan, or a comparison (openspec paths-compare). */
export type PathJobLabel = 'Path dive' | 'Path comparison';

export const logFailure = (
  what: string,
  error: unknown,
  label: PathJobLabel = 'Path dive'
): void => {
  const status = error instanceof APIError ? ` ${String(error.status)}` : '';
  const name = error instanceof Error ? error.constructor.name : typeof error;
  const message = error instanceof Error ? redactCredentials(error.message) : '';
  // eslint-disable-next-line no-console -- a failed job must show in the function logs
  console.error(`${label} failed (${what}): ${name}${status}`, message);
};

/** A provider error as the job records it, for a plan or a comparison. */
export const providerErrorFor =
  (label: PathJobLabel) =>
  (error: unknown): Error => {
    if (error instanceof AuthenticationError || error instanceof PermissionDeniedError) {
      logFailure('credentials', error, label);
      return new DiveFailure('ai-misconfigured');
    }
    logFailure('provider', error, label);
    return new DiveFailure(
      error instanceof APIConnectionTimeoutError || error instanceof RequestTimeoutError
        ? 'ai-timeout'
        : 'ai-unavailable'
    );
  };

const providerError = providerErrorFor('Path dive');

/**
 * A job's own client: one attempt and no retry, inside Vercel's limit (design §2). The plan's is
 * long; a comparison's is shorter (openspec paths-compare).
 */
export const pathJobClient = (
  timeout: number = PATH_DIVE_AI_TIMEOUT_MS,
  label: PathJobLabel = 'Path dive'
): DiveClient => {
  const apiKey = String(useRuntimeConfig().anthropicApiKey ?? '').trim();
  if (!apiKey) {
    // eslint-disable-next-line no-console -- a missing secret must show in the function logs
    console.error(`${label} failed (credentials): the API key is not set`);
    throw new DiveFailure('ai-misconfigured');
  }
  return new Anthropic({ apiKey, timeout, maxRetries: 0 });
};

/** Moves the job on, only while it is still this job and still writing. */
export const updateJob = async (
  db: Firestore,
  uid: string,
  jobId: string,
  changes: Partial<PathDiveJobDoc>
): Promise<void> => {
  if (!writesAllowed()) {
    return;
  }
  const ref = pathDiveJobRef(db, uid);
  await db.runTransaction(async (transaction) => {
    const current = (await transaction.get(ref)).data() as PathDiveJobDoc | undefined;
    if (current?.jobId === jobId && current.status === 'writing') {
      transaction.update(ref, changes);
    }
  });
};

/** The profile as the AI may see it: no name, employer, institution, grade, link or address. */
export const anonymisedDiveProfile = (
  profile: ConfirmedCvProfile,
  displayName: string | null
): Record<string, unknown> => {
  const named = anonymiseScoringText(profile, displayName);
  const clean = (text: string): string => stripContactDetails(named(text));
  return {
    summary: profile.summary === null ? null : clean(profile.summary),
    roles: profile.roles.map((role) => ({
      title: clean(role.title),
      start: role.start,
      end: role.end,
      partTime: role.partTime,
      responsibilities: role.responsibilities.map(clean),
      achievements: role.achievements.map(clean)
    })),
    skills: profile.skills.map(clean),
    education: profile.education.map((entry) => ({
      level: clean(entry.level),
      title: clean(entry.title),
      status: entry.status
    })),
    certifications: profile.certifications.map((entry) => ({
      name: clean(entry.name),
      status: entry.status
    })),
    projects: profile.projects.map((project) => ({
      kind: project.kind,
      title: clean(project.title),
      description: project.description === null ? null : clean(project.description)
    }))
  };
};

/**
 * What the AI is sent about the route: official job titles, national pay changes, how close each
 * move's skills are, hard requirements and skill gaps. Never their salary, place or name.
 */
/** A job's national typical pay on a route: from the tree, or from a Keep going hop past it. */
export const routeNationalPay = (
  route: Pick<PathDiveRoute, 'tree' | 'hops'>,
  soc: string
): number | null =>
  route.tree.j[soc]?.p ?? route.hops.find((hop) => hop.jobs?.[soc])?.jobs?.[soc]?.p ?? null;

export const diveRoutePayload = (
  route: Pick<PathDiveRoute, 'own' | 'tree' | 'hops' | 'kept'>,
  gaps: ReturnType<typeof pathSkillGaps>
): Record<string, unknown>[] => {
  const nationalPay = (soc: string): number | null => routeNationalPay(route, soc);
  const requirements = (soc: string): TreeRequirementReason[] =>
    route.tree.j[soc]?.q ?? route.kept.requirements?.[soc] ?? [];
  let before = route.own.nationalPay ?? null;
  return route.kept.steps.map((step, index) => {
    const pay = nationalPay(step.soc);
    const payChangePct =
      before !== null && pay !== null && before > 0
        ? Math.round(((pay - before) / before) * 100) / 100
        : null;
    before = pay;
    const result = gaps[index]!;
    return {
      soc: step.soc,
      title: step.title,
      groupTitle: step.groupTitle,
      skillsOverlap: step.overlap,
      payChangePct,
      hardRequirements: requirements(step.soc).map((reason) => ({
        kind: reason.k,
        name: reason.n
      })),
      skillGaps: result.gaps.map((gap) => gap.l),
      noListedSkills: result.noListedSkills
    };
  });
};

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

export const invalidOutput = (detail: string, label: PathJobLabel = 'Path dive'): Error => {
  // eslint-disable-next-line no-console -- a rejected answer must show in the function logs
  console.error(`${label} failed (output): ${detail}`);
  return new DiveFailure('ai-output-invalid');
};

/**
 * The AI's answer as JSON, when it finished and wrote text; throws (no charge) otherwise. A plan's
 * and a comparison's answers are then checked against their own schemas.
 */
export const answerJsonOf = (
  message: Anthropic.Message,
  label: PathJobLabel = 'Path dive'
): unknown => {
  if (message.stop_reason !== 'end_turn') {
    throw invalidOutput(`stop reason ${String(message.stop_reason)}`, label);
  }
  const block = message.content.find((item) => item.type === 'text');
  if (!block || block.type !== 'text') {
    throw invalidOutput('no text block', label);
  }
  return parseJson(block.text);
};

/** The AI's plan, checked; throws (no charge) when it doesn't match the route. */
const checkedPlan = (message: Anthropic.Message, socs: readonly string[]): PathDivePlan => {
  const plan = parsePathDivePlan(answerJsonOf(message), socs);
  if (!plan) {
    throw invalidOutput('answer does not match the schema or the route');
  }
  return plan;
};

const keyOfKept = (path: StoredKeptPath): string => routeKey(path.steps.map((step) => step.soc));

/**
 * Saves a checked plan and charges for it, in one transaction (every read first): only while the
 * job is still this one and still writing, so a timed-out or replaced dive charges nothing. A
 * first dive's or an extension's balance is checked again here; too few credits now fails it,
 * uncharged. An extension's `plan` is the whole plan, the earlier moves and the new ones, and
 * becomes the favourite; a rewrite is a new version of the plan at the length it covers.
 */
const commitPlan = async (
  db: Firestore,
  account: DiveAccount,
  route: PathDiveRoute,
  job: PathDiveJobDoc,
  plan: PathDivePlan,
  usedCvProfile: boolean,
  now: number
): Promise<UsageCharge> => {
  if (!writesAllowed()) {
    return NO_CHARGE;
  }
  const at = new Date(now).toISOString();
  const jobRef = pathDiveJobRef(db, account.uid);
  const diveDocRef = pathDiveRef(db, account.uid, route.socCode, route.diveId);
  const unlockRef = unlocksOf(db, account.uid).doc(route.socCode);
  const refs = creditSpendRefs(db, account.uid, newCreditSpendId(db, account.uid));
  return db.runTransaction(async (transaction: Transaction) => {
    const charging = job.lockedPrice > 0;
    const [jobSnap, diveSnap, state, report, accountSnap, ledger] = await Promise.all([
      transaction.get(jobRef),
      transaction.get(diveDocRef),
      readUnlockState(db, account.uid, route.socCode, transaction),
      transaction.get(pathsReportRef(db, account.uid, route.socCode)),
      charging ? transaction.get(refs.account) : Promise.resolve(null),
      charging ? transaction.get(refs.ledger) : Promise.resolve(null)
    ]);
    const current = jobSnap.data() as PathDiveJobDoc | undefined;
    if (current?.jobId !== job.jobId || current.status !== 'writing') {
      throw new DiveFailure('superseded');
    }
    const dive = diveSnap.exists ? (diveSnap.data() as StoredPathDiveDoc) : null;
    const changed = job.isRewrite
      ? !dive || plannedMovesOf(dive) !== job.plannedMoves
      : job.isExtend
        ? !dive || plannedMovesOf(dive) !== job.previousPlannedMoves
        : dive !== null;
    if (changed) {
      throw new DiveFailure('dive-changed');
    }
    if (!state.unlocked) {
      throw new DiveFailure('paths-locked');
    }
    let charge: UsageCharge = NO_CHARGE;
    if (charging) {
      const spent = writeCreditSpend(
        transaction,
        refs,
        { account: accountSnap as DocumentSnapshot, ledger: ledger! },
        {
          toolId: 'define_your_path_dive',
          depth: null,
          cost: job.lockedPrice,
          targetId: route.diveId,
          targetName: route.endJobTitle,
          at
        }
      );
      if (!spent) {
        throw new DiveFailure('insufficient-credits');
      }
      charge = { creditsCharged: job.lockedPrice, ...spent.income };
    }
    const version = dive ? dive.versionCount + 1 : 1;
    const plannedMoves = job.plannedMoves ?? route.socs.length;
    if (dive && job.isExtend) {
      transaction.update(diveDocRef, {
        versionCount: version,
        favouriteVersion: version,
        plannedMoves,
        paidCredits: dive.paidCredits + job.lockedPrice,
        updatedAt: at
      });
    } else if (dive) {
      transaction.update(diveDocRef, {
        versionCount: version,
        paidCredits: dive.paidCredits + job.lockedPrice,
        updatedAt: at
      });
    } else {
      const doc: StoredPathDiveDoc = {
        id: route.diveId,
        socCode: route.socCode,
        // the tree's country: an older tree keeps its own if they've moved since
        country: socCountryOf(route.socCode) ?? account.country,
        socs: route.socs,
        segmentLengths: route.segmentLengths,
        steps: route.kept.steps,
        startTitle: route.own.title,
        isPaid: true,
        paidCredits: job.lockedPrice,
        versionCount: 1,
        favouriteVersion: 1,
        plannedMoves,
        createdAt: at,
        updatedAt: at
      };
      transaction.create(diveDocRef, doc);
    }
    const stored: StoredPathDiveVersion = {
      version,
      plannedMoves,
      extendedFrom: job.isExtend ? (job.previousPlannedMoves ?? null) : null,
      model: AI_DEPTH_MODELS.deeper,
      creditsSpent: job.lockedPrice,
      usedCvProfile,
      plan,
      createdAt: at
    };
    transaction.create(versionRef(diveDocRef, version), stored);
    // the dived path is kept, outside the 5 free kept paths (design §2.3–§2.4)
    const unlock =
      state.stored ?? freeUnlockDoc(account, route.socCode, route.tree, state.from!, at, null);
    const key = routeKey(route.socs);
    const keptPaths = unlock.keptPaths ?? [];
    const existing = keptPaths.find((path) => keyOfKept(path) === key);
    // the favourite's rough time, for the comparison (openspec paths-compare): a first plan and
    // an extension become the favourite, a rewrite doesn't
    const becomesFavourite = !dive || job.isExtend === true;
    const dived = {
      dived: true,
      diveId: route.diveId,
      plannedMoves,
      totalMoves: route.socs.length,
      ...(becomesFavourite && { totalTime: plan.totalTime })
    };
    const nextKept: StoredKeptPath[] = existing
      ? keptPaths.map((path) => (path === existing ? { ...path, ...dived } : path))
      : [...keptPaths, { ...route.kept, keptAt: at, ...dived }];
    if (state.stored) {
      transaction.update(unlockRef, { keptPaths: nextKept });
    } else {
      transaction.create(unlockRef, {
        ...unlock,
        keptPaths: nextKept
      } satisfies StoredPathUnlockDoc);
    }
    // the tree's report comes with its unlock (6d-2b): a plan that makes the unlock makes it too
    syncPathsReportInTx(transaction, report, {
      socCode: route.socCode,
      title: route.own.title,
      at,
      create: !state.stored
    });
    transaction.update(jobRef, {
      status: 'ready',
      stage: null,
      updatedAt: at,
      // the page shows it on the path at once (openspec paths-compare)
      totalTime: becomesFavourite ? plan.totalTime : null
    });
    return charge;
  });
};

/**
 * An extension's earlier moves: the favourite version's (the plan they have), which must cover
 * exactly the moves planned when it started. Throws `dive-changed` otherwise.
 */
const existingMovesOf = async (
  db: Firestore,
  account: DiveAccount,
  route: PathDiveRoute,
  planned: number
): Promise<PathDivePlan['moves']> => {
  const ref = pathDiveRef(db, account.uid, route.socCode, route.diveId);
  const dive = (await ref.get()).data() as StoredPathDiveDoc | undefined;
  const version = dive
    ? ((await versionRef(ref, dive.favouriteVersion).get()).data() as
        StoredPathDiveVersion | undefined)
    : undefined;
  if (!version || versionPlannedMovesOf(version) !== planned) {
    throw new DiveFailure('dive-changed');
  }
  return version.plan.moves.slice(0, planned);
};

/** What an extension tells the AI about the moves already planned: enough to build on. */
const existingMovesPayload = (
  moves: PathDivePlan['moves'],
  route: PathDiveRoute
): Record<string, unknown>[] =>
  moves.map((move, index) => ({
    soc: move.soc,
    title: route.kept.steps[index]?.title ?? move.soc,
    roughTime: move.roughTime,
    actions: move.actions.map((action) => ({
      type: action.type,
      summary: action.summary,
      time: action.time
    }))
  }));

/** The dive's work, run after the start answered: never throws, failing the job instead. */
export const runPathDiveJob = async (
  account: DiveAccount,
  route: PathDiveRoute,
  job: PathDiveJobDoc,
  deps: Store & { client?: DiveClient } = {}
): Promise<void> => {
  // e2e never calls the AI (its endpoints are mocked) and never writes
  if (!writesAllowed()) {
    return;
  }
  const { db = useAdminFirestore() } = deps;
  const now = (): number => deps.now ?? Date.now();
  try {
    // only with their consent to an AI reading their profile (openspec cv-confirm-form)
    const profile = account.aiProfileConsentAt
      ? await readLatestConfirmedProfile(account.uid, { db })
      : null;
    await updateJob(db, account.uid, job.jobId, {
      stage: 'checking_skills',
      usesCvProfile: profile !== null,
      updatedAt: new Date(now()).toISOString()
    });
    const country = socCountryOf(route.socCode) ?? account.country;
    const [essentialSkills, cvMatchedSkillIds] = await Promise.all([
      essentialSkillsFor(country, [route.socCode, ...route.socs]),
      profile ? cvMatchedSkillIdsOf(account.uid) : Promise.resolve(null)
    ]);
    const gaps = pathSkillGaps(
      { soc: route.socCode, title: route.own.title },
      route.kept.steps,
      essentialSkills,
      cvMatchedSkillIds
    );
    // the moves this job writes: the first ones chosen, or an extension's new ones
    const planned = job.plannedMoves ?? route.socs.length;
    const from = job.isExtend ? (job.previousPlannedMoves ?? 0) : 0;
    const existing = job.isExtend ? await existingMovesOf(db, account, route, from) : [];
    const payload = {
      country,
      startJob: { soc: route.socCode, title: route.own.title },
      ...(job.isExtend && { existingMoves: existingMovesPayload(existing, route) }),
      moves: diveRoutePayload(route, gaps).slice(from, planned),
      laterMoves: route.kept.steps
        .slice(planned)
        .map((step) => ({ soc: step.soc, title: step.title })),
      profile: profile ? anonymisedDiveProfile(profile, account.displayName) : null
    };
    await updateJob(db, account.uid, job.jobId, {
      stage: 'writing_actions',
      updatedAt: new Date(now()).toISOString()
    });
    await callTrackedAi(
      {
        toolId: 'define_your_path_dive',
        depth: 'deeper',
        moves: planned - from,
        lengthBand: job.isExtend ? 'extend' : lengthBandFor(planned),
        country,
        client: deps.client ?? pathJobClient(),
        mapProviderError: providerError,
        params: {
          model: AI_DEPTH_MODELS.deeper,
          max_tokens: PATH_DIVE_MAX_TOKENS,
          system: [
            {
              type: 'text',
              text: buildPathDivePrompt(undefined, { extending: job.isExtend === true }),
              cache_control: { type: 'ephemeral' }
            }
          ],
          messages: [{ role: 'user', content: JSON.stringify(payload) }],
          output_config: {
            effort: AI_EFFORT,
            format: { type: 'json_schema', schema: PATH_DIVE_SCHEMA }
          }
        }
      },
      async (message) => {
        await updateJob(db, account.uid, job.jobId, {
          stage: 'checking_over',
          updatedAt: new Date(now()).toISOString()
        });
        const written = checkedPlan(message, route.socs.slice(from, planned));
        // an extension's new moves follow the ones they have, as one plan
        const plan: PathDivePlan = { ...written, moves: [...existing, ...written.moves] };
        const charge = await commitPlan(db, account, route, job, plan, profile !== null, now());
        return { value: plan, charge };
      },
      { db }
    );
  } catch (error) {
    const reason = error instanceof DiveFailure ? error.reason : 'failed';
    if (!(error instanceof DiveFailure)) {
      logFailure('unexpected', error);
    }
    await updateJob(db, account.uid, job.jobId, {
      status: 'failed',
      stage: null,
      errorReason: reason,
      updatedAt: new Date(now()).toISOString()
    }).catch((failed: unknown) => logFailure('job update', failed));
  }
};

// --- reading a plan ---------------------------------------------------------------------------

const readDive = async (
  db: Firestore,
  uid: string,
  diveId: unknown
): Promise<{ ref: DocumentReference; dive: StoredPathDiveDoc } | null> => {
  const parsed = parsePathDiveId(diveId, isAnySocCode);
  if (!parsed) {
    return null;
  }
  const ref = pathDiveRef(db, uid, parsed.socCode, diveId as string);
  const snapshot = await ref.get();
  return snapshot.exists ? { ref, dive: snapshot.data() as StoredPathDiveDoc } : null;
};

const planNotFound = (): Error =>
  createError({ statusCode: 404, statusMessage: 'Plan not found.' });

/**
 * `GET /api/account/paths/dive/[id]`: the dive and its versions (one read each: at most four, or
 * more once a plan has been extended).
 */
export const getPathDive = async (
  uid: string,
  diveId: unknown,
  { db = useAdminFirestore() }: Store = {}
): Promise<PathDiveDetailResponse> => {
  const found = await readDive(db, uid, diveId);
  if (!found) {
    throw planNotFound();
  }
  const { ref, dive } = found;
  const versions = await Promise.all(
    Array.from({ length: dive.versionCount }, (_, index) => versionRef(ref, index + 1).get())
  );
  return {
    id: dive.id,
    socCode: dive.socCode,
    socs: dive.socs,
    segmentLengths: dive.segmentLengths,
    steps: dive.steps,
    startTitle: dive.startTitle,
    versionCount: dive.versionCount,
    favouriteVersion: dive.favouriteVersion,
    plannedMoves: plannedMovesOf(dive),
    versions: versions.flatMap((snapshot) => {
      const stored = snapshot.data() as StoredPathDiveVersion | undefined;
      return stored
        ? [
            {
              version: stored.version,
              plannedMoves: versionPlannedMovesOf(stored),
              extendedFrom: stored.extendedFrom ?? null,
              usedCvProfile: stored.usedCvProfile,
              plan: stored.plan,
              createdAt: stored.createdAt
            }
          ]
        : [];
    }),
    createdAt: dive.createdAt,
    updatedAt: dive.updatedAt
  };
};

/**
 * `PATCH /api/account/paths/dive/[id]`: which version the plan page, report and PDF show. Only a
 * version covering the plan's moves: one from before an extension is kept to read, never to show
 * on the report (openspec paths-dive-length).
 */
export const setPathDiveFavourite = async (
  uid: string,
  diveId: unknown,
  body: unknown,
  { db = useAdminFirestore(), now = Date.now() }: Store = {}
): Promise<PathDiveDetailResponse> => {
  const favouriteVersion = (body as { favouriteVersion?: unknown } | null)?.favouriteVersion;
  const found = await readDive(db, uid, diveId);
  if (!found) {
    throw planNotFound();
  }
  if (
    !Number.isInteger(favouriteVersion) ||
    (favouriteVersion as number) < 1 ||
    (favouriteVersion as number) > found.dive.versionCount
  ) {
    throw createError({ statusCode: 400, statusMessage: 'Choose one of your versions.' });
  }
  const chosen = (await versionRef(found.ref, favouriteVersion as number).get()).data() as
    StoredPathDiveVersion | undefined;
  if (!chosen || versionPlannedMovesOf(chosen) !== plannedMovesOf(found.dive)) {
    throw createError({ statusCode: 400, statusMessage: 'Choose one of your versions.' });
  }
  if (writesAllowed()) {
    const at = new Date(now).toISOString();
    const unlockRef = unlocksOf(db, uid).doc(found.dive.socCode);
    const key = routeKey(found.dive.socs);
    // the kept path carries the favourite's rough time, for the comparison (openspec paths-compare)
    await db.runTransaction(async (transaction) => {
      const unlock = (await transaction.get(unlockRef)).data() as StoredPathUnlockDoc | undefined;
      transaction.update(found.ref, { favouriteVersion, updatedAt: at });
      const keptPaths = unlock?.keptPaths ?? [];
      if (keptPaths.some((path) => keyOfKept(path) === key)) {
        transaction.update(unlockRef, {
          keptPaths: keptPaths.map((path) =>
            keyOfKept(path) === key ? { ...path, totalTime: chosen.plan.totalTime } : path
          )
        });
      }
    });
  }
  return getPathDive(uid, diveId, { db });
};
