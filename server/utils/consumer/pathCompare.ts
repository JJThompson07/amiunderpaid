/**
 * Define Your Path's detailed comparison summary of two paths (openspec paths-compare, Phase 6e):
 * which suits them better and why, what they give up on each, and the risks to check, written by
 * the AI (Sonnet 5.5, the base model) for 1 credit. The free comparison needs no server: the page
 * works it out from what it already holds.
 *
 * It runs as the path plan does (`pathDive.ts`, whose helpers it reuses): checked routes, the
 * price read once at the start and charged only when a checked summary is saved, in the same
 * transaction, and the account's one job slot and toast (Josh, 1 Jan 2027: one AI write at a time).
 * A summary is saved under its tree's unlock, opens again free whichever side each path is on,
 * and can be written again for the full price each time, with every version kept. Buying one
 * keeps both paths, outside the five free keeps. It never reaches the PDF, the share image or the
 * public link. Under e2e nothing is written and the AI is never called (CODE_STANDARDS §10).
 *
 * A profile goes to the AI only with the account's AI profile consent, without names, employers or
 * contact details, and never their salary, place or pay. Logs never carry the key or the profile.
 * Kept apart from `pathDive.ts`, which is already 900 lines, rather than added to it.
 */
import { randomUUID } from 'node:crypto';
import type {
  DocumentReference,
  DocumentSnapshot,
  Firestore,
  Transaction
} from 'firebase-admin/firestore';
import { isAnySocCode, socCountryOf } from '../../../shared/utils/consumerAccount';
import {
  orientComparisonResult,
  parsePathCompareId,
  parsePathCompareResult,
  PATH_COMPARE_AI_TIMEOUT_MS,
  PATH_COMPARE_MAX_TOKENS,
  PATH_COMPARE_SCHEMA,
  pathCompareId,
  pathSkillsToBuild,
  splitComparisonSkills
} from '../../../shared/utils/pathCompare';
import type {
  PathCompareDetailResponse,
  PathCompareRequest,
  PathCompareResult,
  PathCompareRoute
} from '../../../shared/utils/pathCompare';
import type { PathDiveJobView } from '../../../shared/utils/pathDive';
import { pathSkillGaps, routeKey } from '../../../shared/utils/skills';
import { callTrackedAi, NO_CHARGE } from '../aiUsage';
import type { UsageCharge } from '../aiUsage';
import { AI_DEPTH_MODELS, AI_EFFORT, buildPathComparePrompt } from '../cv/prompt';
import { readLatestConfirmedProfile } from '../cv/versions';
import { useAdminFirestore } from '../firebase';
import { pathsReportRef, syncPathsReportInTx } from '../reports/pathsReport';
import {
  creditSpendRefs,
  getCurrentCreditsBalance,
  newCreditSpendId,
  writeCreditSpend
} from './credits';
import { getToolCreditCost, isPriceAboveExpected } from './creditPrices';
import {
  anonymisedDiveProfile,
  answerJsonOf,
  claimPathJobSlot,
  diveError,
  DiveFailure,
  diveRoutePayload,
  invalidOutput,
  logFailure,
  pathJobClient,
  providerErrorFor,
  resolvePathDiveRoute,
  routeNationalPay,
  updateJob
} from './pathDive';
import type { DiveAccount, DiveClient, PathDiveRoute } from './pathDive';
import {
  pathCompareRef,
  pathDiveJobRef,
  toJobView,
  versionRef,
  writesAllowed
} from './pathDiveStore';
import type {
  PathDiveJobDoc,
  StoredPathCompareDoc,
  StoredPathCompareVersion
} from './pathDiveStore';
import {
  cvMatchedSkillIdsOf,
  essentialSkillsFor,
  freeUnlockDoc,
  readUnlockState,
  unlocksOf
} from './paths';
import type { StoredKeptComparison, StoredKeptPath, StoredPathUnlockDoc } from './paths';

type Store = { db?: Firestore; now?: number };

const LABEL = 'Path comparison';

// --- the routes -------------------------------------------------------------------------------

/** Both sides, checked against the stored paths as a plan's route is. */
export type PathCompareRoutes = { socCode: string; a: PathDiveRoute; b: PathDiveRoute; id: string };

const sideRequest = (
  request: PathCompareRequest,
  side: PathCompareRoute
): Parameters<typeof resolvePathDiveRoute>[1] => ({
  socCode: request.socCode,
  socs: side.socs,
  segmentLengths: side.segmentLengths,
  plannedMoves: side.socs.length,
  expectedCost: request.expectedCost,
  rewrite: false,
  extend: false
});

/** Each side checked segment by segment (`resolvePathDiveRoute`); a 400 when either isn't a path. */
export const resolvePathCompareRoutes = async (
  account: DiveAccount,
  request: PathCompareRequest
): Promise<PathCompareRoutes> => {
  const [a, b] = await Promise.all([
    resolvePathDiveRoute(account, sideRequest(request, request.a)),
    resolvePathDiveRoute(account, sideRequest(request, request.b))
  ]);
  return { socCode: a.socCode, a, b, id: pathCompareId(a.socCode, a.socs, b.socs) };
};

// --- starting ---------------------------------------------------------------------------------

export type StartedPathCompare = {
  job: PathDiveJobView;
  /** The comparison itself, for `waitUntil`: never throws. */
  run: () => Promise<void>;
};

/**
 * `POST /api/account/paths/compare`: checks both routes, then the price (read from the saved
 * prices, never the request) and the balance, then claims the account's one job slot. A first
 * summary for a pair that has one is a 409 (the page opens the saved one); a rewrite needs one.
 */
export const startPathCompare = async (
  account: DiveAccount,
  consumer: { email: string | null; emailVerified: boolean },
  request: PathCompareRequest,
  deps: Store & { client?: DiveClient } = {}
): Promise<StartedPathCompare> => {
  const { db = useAdminFirestore(), now = Date.now() } = deps;
  const routes = await resolvePathCompareRoutes(account, request);
  const state = await readUnlockState(db, account.uid, routes.socCode);
  if (!state.unlocked) {
    throw diveError(403, 'Unlock your paths first.', 'paths-locked');
  }
  const existing = await pathCompareRef(db, account.uid, routes.socCode, routes.id).get();
  if (request.rewrite && !existing.exists) {
    throw diveError(404, 'Comparison not found.', 'compare-not-found');
  }
  if (!request.rewrite && existing.exists) {
    throw diveError(409, 'You already have this comparison.', 'compare-already-exists');
  }
  const cost = await getToolCreditCost('define_your_path_compare', null, {
    db,
    now: new Date(now)
  });
  if (isPriceAboveExpected(cost, request.expectedCost)) {
    throw diveError(409, 'The price has changed.', 'price-changed', { cost });
  }
  const balance = await getCurrentCreditsBalance(account.uid, { ...consumer, db, now });
  if (balance < cost) {
    throw diveError(402, 'Not enough credits.', 'insufficient-credits');
  }
  const at = new Date(now).toISOString();
  const endTitleA = routes.a.endJobTitle;
  const endTitleB = routes.b.endJobTitle;
  const job: PathDiveJobDoc = {
    jobId: randomUUID(),
    kind: 'compare',
    compare: {
      socsA: routes.a.socs,
      segmentLengthsA: routes.a.segmentLengths,
      socsB: routes.b.socs,
      segmentLengthsB: routes.b.segmentLengths,
      endTitleA,
      endTitleB
    },
    socCode: routes.socCode,
    socs: routes.a.socs,
    segmentLengths: routes.a.segmentLengths,
    diveId: routes.id,
    // the ledger's target name (credits spec): both end jobs
    endJobTitle: `${endTitleA} vs ${endTitleB}`,
    isRewrite: request.rewrite,
    isExtend: false,
    plannedMoves: routes.a.socs.length,
    previousPlannedMoves: null,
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
  return { job: toJobView(job), run: () => runPathCompareJob(account, routes, job, deps) };
};

// --- running ----------------------------------------------------------------------------------

/**
 * What the AI is sent: each path's official facts (as a plan's are: titles, national pay changes,
 * how close each move is, hard requirements, skill gaps), the skills only on each and on both, and
 * the anonymised profile. Never their salary, place or name.
 */
export const comparePayload = (
  routes: PathCompareRoutes,
  gapsA: ReturnType<typeof pathSkillGaps>,
  gapsB: ReturnType<typeof pathSkillGaps>,
  split: ReturnType<typeof splitComparisonSkills>,
  country: string,
  profile: Record<string, unknown> | null
): Record<string, unknown> => {
  const endChange = (route: PathDiveRoute): number | null => {
    const start = route.own.nationalPay ?? null;
    // a Keep going route's end job is often past the tree, in one of its hops (agy run 1)
    const end = routeNationalPay(route, route.kept.steps.at(-1)!.soc);
    return start && end !== null ? Math.round(((end - start) / start) * 100) / 100 : null;
  };
  const side = (
    route: PathDiveRoute,
    gaps: ReturnType<typeof pathSkillGaps>
  ): {
    endJob: string;
    endPayVsStartPct: number | null;
    moves: ReturnType<typeof diveRoutePayload>;
  } => ({
    endJob: route.endJobTitle,
    endPayVsStartPct: endChange(route),
    moves: diveRoutePayload(route, gaps)
  });
  return {
    country,
    startJob: { soc: routes.socCode, title: routes.a.own.title },
    pathA: side(routes.a, gapsA),
    pathB: side(routes.b, gapsB),
    skillSplit: {
      onlyA: split.onlyA.map((skill) => skill.l),
      shared: split.shared.map((skill) => skill.l),
      onlyB: split.onlyB.map((skill) => skill.l)
    },
    profile
  };
};

/** A route as a kept path, with the segments a Keep going route needs (`joinedRoutePath`). */
const keptOf = (route: PathDiveRoute, at: string): StoredKeptPath => ({
  ...route.kept,
  keptAt: at,
  compared: true
});

/**
 * Saves a checked summary and charges for it, in one transaction (every read first): only while
 * the job is still this one and still writing, so a timed-out or replaced job charges nothing. The
 * balance is checked again here; too few credits now fails it, uncharged. A first summary makes
 * the comparison and keeps both paths outside the five; a rewrite adds a version.
 */
const commitComparison = async (
  db: Firestore,
  account: DiveAccount,
  routes: PathCompareRoutes,
  job: PathDiveJobDoc,
  result: PathCompareResult,
  usedCvProfile: boolean,
  now: number
): Promise<UsageCharge> => {
  if (!writesAllowed()) {
    return NO_CHARGE;
  }
  const at = new Date(now).toISOString();
  const jobRef = pathDiveJobRef(db, account.uid);
  const compareRef = pathCompareRef(db, account.uid, routes.socCode, routes.id);
  const unlockRef = unlocksOf(db, account.uid).doc(routes.socCode);
  const refs = creditSpendRefs(db, account.uid, newCreditSpendId(db, account.uid));
  return db.runTransaction(async (transaction: Transaction) => {
    const charging = job.lockedPrice > 0;
    const [jobSnap, compareSnap, state, report, accountSnap, ledger] = await Promise.all([
      transaction.get(jobRef),
      transaction.get(compareRef),
      readUnlockState(db, account.uid, routes.socCode, transaction),
      transaction.get(pathsReportRef(db, account.uid, routes.socCode)),
      charging ? transaction.get(refs.account) : Promise.resolve(null),
      charging ? transaction.get(refs.ledger) : Promise.resolve(null)
    ]);
    const current = jobSnap.data() as PathDiveJobDoc | undefined;
    if (current?.jobId !== job.jobId || current.status !== 'writing') {
      throw new DiveFailure('superseded');
    }
    const saved = compareSnap.exists ? (compareSnap.data() as StoredPathCompareDoc) : null;
    if (job.isRewrite ? !saved : saved !== null) {
      throw new DiveFailure('compare-changed');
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
          toolId: 'define_your_path_compare',
          depth: null,
          cost: job.lockedPrice,
          targetId: routes.id,
          targetName: job.endJobTitle,
          at
        }
      );
      if (!spent) {
        throw new DiveFailure('insufficient-credits');
      }
      charge = { creditsCharged: job.lockedPrice, ...spent.income };
    }
    const version = saved ? saved.versionCount + 1 : 1;
    if (saved) {
      transaction.update(compareRef, {
        versionCount: version,
        paidCredits: saved.paidCredits + job.lockedPrice,
        updatedAt: at
      });
    } else {
      const doc: StoredPathCompareDoc = {
        id: routes.id,
        socCode: routes.socCode,
        country: socCountryOf(routes.socCode) ?? account.country,
        routeAKey: routeKey(routes.a.socs),
        socsA: routes.a.socs,
        segmentLengthsA: routes.a.segmentLengths,
        stepsA: routes.a.kept.steps,
        endTitleA: routes.a.endJobTitle,
        routeBKey: routeKey(routes.b.socs),
        socsB: routes.b.socs,
        segmentLengthsB: routes.b.segmentLengths,
        stepsB: routes.b.kept.steps,
        endTitleB: routes.b.endJobTitle,
        startTitle: routes.a.own.title,
        isPaid: true,
        paidCredits: job.lockedPrice,
        versionCount: 1,
        favouriteVersion: 1,
        createdAt: at,
        updatedAt: at
      };
      transaction.create(compareRef, doc);
    }
    const stored: StoredPathCompareVersion = {
      version,
      model: AI_DEPTH_MODELS.base,
      creditsSpent: job.lockedPrice,
      usedCvProfile,
      // every version follows the sides it was first asked for: a rewrite asked the other way
      // round is turned to match
      result: saved
        ? orientComparisonResult(result, routeKey(routes.a.socs), saved.routeAKey)
        : result,
      createdAt: at
    };
    transaction.create(versionRef(compareRef, version), stored);
    // both paths are kept by it, outside the five free keeps
    const unlock =
      state.stored ?? freeUnlockDoc(account, routes.socCode, routes.a.tree, state.from!, at, null);
    let keptPaths = unlock.keptPaths ?? [];
    for (const route of [routes.a, routes.b]) {
      const key = routeKey(route.socs);
      const found = keptPaths.find((path) => routeKey(path.steps.map((s) => s.soc)) === key);
      keptPaths = found
        ? keptPaths.map((path) => (path === found ? { ...path, compared: true } : path))
        : [...keptPaths, keptOf(route, at)];
    }
    const entry: StoredKeptComparison = {
      compareId: routes.id,
      routeAKey: saved?.routeAKey ?? routeKey(routes.a.socs),
      routeBKey: saved?.routeBKey ?? routeKey(routes.b.socs),
      endTitleA: saved?.endTitleA ?? routes.a.endJobTitle,
      endTitleB: saved?.endTitleB ?? routes.b.endJobTitle,
      updatedAt: at
    };
    // newest last: a rewrite moves its comparison to the end
    const keptComparisons = [
      ...(unlock.keptComparisons ?? []).filter((item) => item.compareId !== routes.id),
      entry
    ];
    if (state.stored) {
      transaction.update(unlockRef, { keptPaths, keptComparisons });
    } else {
      transaction.create(unlockRef, {
        ...unlock,
        keptPaths,
        keptComparisons
      } satisfies StoredPathUnlockDoc);
    }
    syncPathsReportInTx(transaction, report, {
      socCode: routes.socCode,
      title: routes.a.own.title,
      at,
      create: !state.stored
    });
    transaction.update(jobRef, { status: 'ready', stage: null, updatedAt: at });
    return charge;
  });
};

/** The comparison's work, run after the start answered: never throws, failing the job instead. */
export const runPathCompareJob = async (
  account: DiveAccount,
  routes: PathCompareRoutes,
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
    const profile = account.aiProfileConsentAt
      ? await readLatestConfirmedProfile(account.uid, { db })
      : null;
    await updateJob(db, account.uid, job.jobId, {
      stage: 'checking_skills',
      usesCvProfile: profile !== null,
      updatedAt: new Date(now()).toISOString()
    });
    const country = socCountryOf(routes.socCode) ?? account.country;
    const [essentialSkills, cvMatchedSkillIds] = await Promise.all([
      essentialSkillsFor(country, [routes.socCode, ...routes.a.socs, ...routes.b.socs]),
      profile ? cvMatchedSkillIdsOf(account.uid) : Promise.resolve(null)
    ]);
    const start = { soc: routes.socCode, title: routes.a.own.title };
    const gapsA = pathSkillGaps(start, routes.a.kept.steps, essentialSkills, cvMatchedSkillIds);
    const gapsB = pathSkillGaps(start, routes.b.kept.steps, essentialSkills, cvMatchedSkillIds);
    const split = splitComparisonSkills(
      pathSkillsToBuild(start, routes.a.kept.steps, essentialSkills, cvMatchedSkillIds).skills,
      pathSkillsToBuild(start, routes.b.kept.steps, essentialSkills, cvMatchedSkillIds).skills
    );
    const payload = comparePayload(
      routes,
      gapsA,
      gapsB,
      split,
      country,
      profile ? anonymisedDiveProfile(profile, account.displayName) : null
    );
    await updateJob(db, account.uid, job.jobId, {
      stage: 'writing_actions',
      updatedAt: new Date(now()).toISOString()
    });
    await callTrackedAi(
      {
        toolId: 'define_your_path_compare',
        depth: 'base',
        country,
        client: deps.client ?? pathJobClient(PATH_COMPARE_AI_TIMEOUT_MS, LABEL),
        mapProviderError: providerErrorFor(LABEL),
        params: {
          model: AI_DEPTH_MODELS.base,
          max_tokens: PATH_COMPARE_MAX_TOKENS,
          system: [
            { type: 'text', text: buildPathComparePrompt(), cache_control: { type: 'ephemeral' } }
          ],
          messages: [{ role: 'user', content: JSON.stringify(payload) }],
          output_config: {
            effort: AI_EFFORT,
            format: { type: 'json_schema', schema: PATH_COMPARE_SCHEMA }
          }
        }
      },
      async (message) => {
        await updateJob(db, account.uid, job.jobId, {
          stage: 'checking_over',
          updatedAt: new Date(now()).toISOString()
        });
        const result = parsePathCompareResult(answerJsonOf(message, LABEL));
        if (!result) {
          throw invalidOutput('answer does not match the schema', LABEL);
        }
        const charge = await commitComparison(
          db,
          account,
          routes,
          job,
          result,
          profile !== null,
          now()
        );
        return { value: result, charge };
      },
      { db }
    );
  } catch (error) {
    const reason = error instanceof DiveFailure ? error.reason : 'failed';
    if (!(error instanceof DiveFailure)) {
      logFailure('unexpected', error, LABEL);
    }
    await updateJob(db, account.uid, job.jobId, {
      status: 'failed',
      stage: null,
      errorReason: reason,
      updatedAt: new Date(now()).toISOString()
    }).catch((failed: unknown) => logFailure('job update', failed, LABEL));
  }
};

// --- reading a comparison ---------------------------------------------------------------------

const notFound = (): Error =>
  createError({ statusCode: 404, statusMessage: 'Comparison not found.' });

const readComparison = async (
  db: Firestore,
  uid: string,
  compareId: unknown
): Promise<{ ref: DocumentReference; compare: StoredPathCompareDoc } | null> => {
  const parsed = parsePathCompareId(compareId, isAnySocCode);
  if (!parsed) {
    return null;
  }
  const ref = pathCompareRef(db, uid, parsed.socCode, compareId as string);
  const snapshot = await ref.get();
  return snapshot.exists ? { ref, compare: snapshot.data() as StoredPathCompareDoc } : null;
};

/**
 * `GET /api/account/paths/compare/[id]`: the comparison and every version (one read each), in the
 * order it was first asked for; the page turns it to its own sides. Reopening is free.
 */
export const getPathCompare = async (
  uid: string,
  compareId: unknown,
  { db = useAdminFirestore() }: Store = {}
): Promise<PathCompareDetailResponse> => {
  const found = await readComparison(db, uid, compareId);
  if (!found) {
    throw notFound();
  }
  const { ref, compare } = found;
  const versions = await Promise.all(
    Array.from({ length: compare.versionCount }, (_, index) => versionRef(ref, index + 1).get())
  );
  return {
    id: compare.id,
    socCode: compare.socCode,
    routeAKey: compare.routeAKey,
    routeBKey: compare.routeBKey,
    endTitleA: compare.endTitleA,
    endTitleB: compare.endTitleB,
    versionCount: compare.versionCount,
    favouriteVersion: compare.favouriteVersion,
    versions: versions.flatMap((snapshot) => {
      const stored = snapshot.data() as StoredPathCompareVersion | undefined;
      return stored
        ? [
            {
              version: stored.version,
              usedCvProfile: stored.usedCvProfile,
              result: stored.result,
              createdAt: stored.createdAt
            }
          ]
        : [];
    }),
    createdAt: compare.createdAt,
    updatedAt: compare.updatedAt
  };
};

/** `PATCH /api/account/paths/compare/[id]`: which version the panel and the report show. */
export const setPathCompareFavourite = async (
  uid: string,
  compareId: unknown,
  body: unknown,
  { db = useAdminFirestore(), now = Date.now() }: Store = {}
): Promise<PathCompareDetailResponse> => {
  const favouriteVersion = (body as { favouriteVersion?: unknown } | null)?.favouriteVersion;
  const found = await readComparison(db, uid, compareId);
  if (!found) {
    throw notFound();
  }
  if (
    !Number.isInteger(favouriteVersion) ||
    (favouriteVersion as number) < 1 ||
    (favouriteVersion as number) > found.compare.versionCount
  ) {
    throw createError({ statusCode: 400, statusMessage: 'Choose one of your versions.' });
  }
  if (writesAllowed()) {
    await found.ref.update({ favouriteVersion, updatedAt: new Date(now).toISOString() });
  }
  return getPathCompare(uid, compareId, { db });
};
