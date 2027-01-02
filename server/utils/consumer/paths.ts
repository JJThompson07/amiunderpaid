// Define Your Path (openspec define-your-path, Phase 6b; paths-unlock, 6d-2a): the routes from the
// user's job, worked out at import and stored on its skills doc, each step with its group's
// official typical pay where they work. Everything comes from the account and the stored imports:
// no query, no live job board (Reed, Jooble) and no advert pay (CODE_STANDARDS §9.9). A request
// reads the account, one cached skills doc, the job's unlock and the cached pay figures for the
// jobs it shows (CODE_STANDARDS §7). Until the job group is unlocked the tree never leaves the
// server: only the free five and the counts do.
//
// 6d-2b (openspec paths-gaps-and-report) adds each step's skill gaps (every job's essential skills,
// stored once per country and cached), Keep going from any end job (that job's own stored top
// paths), up to `MAX_KEPT_PATHS` kept paths per tree, and the Define Your Path report, made at the
// unlock and read live from the unlock (server/utils/reports/pathsReport.ts).
//
// An unlock is kept per job group under `consumer_accounts/{uid}/path_unlocks/{socCode}`, which
// only the server can read or write (firestore.rules) and which goes with the account. It follows
// the job group (6d decisions): a job in a tree they paid for unlocks free, and a free tree passes
// on nothing (Josh, 30 Dec 2026).
import type {
  CollectionReference,
  DocumentReference,
  Firestore,
  QuerySnapshot,
  Transaction
} from 'firebase-admin/firestore';
import {
  type ConsumerAccountProfile,
  type ConsumerCountry,
  defaultCurrencyForCountry,
  isAnySocCode,
  isValidSocCode,
  socCountryOf
} from '../../../shared/utils/consumerAccount';
import { comparePairKey } from '../../../shared/utils/pathCompare';
import { initialGroupedRouteSocs, sliceJobFamilies } from '../../../shared/utils/pathGroups';
import type { PathCompareSummary } from '../../../shared/utils/pathCompare';
import type { PathDiveSummary } from '../../../shared/utils/pathDive';
import { placeContextOf } from '../../../shared/utils/moneyAndPlace';
import type {
  PublicPathJob,
  ReportPathComparison,
  ReportPathPlan
} from '../../../shared/utils/reports';
import {
  careerPathView,
  isKeepGoingTopOfPath,
  MAX_KEPT_PATHS,
  routeKey,
  sliceEssentialSkills,
  treeRoutePath
} from '../../../shared/utils/skills';
import type {
  CareerPathsResponse,
  CareerPathView,
  EssentialSkillsSlice,
  KeepGoingResponse,
  PathPays,
  PathRatingLabel,
  SocSkillsDoc,
  StoredCareerPathStep,
  StoredCareerPathTree,
  TreeRequirementReason
} from '../../../shared/utils/skills';
import { usAccountsActive } from '../../../shared/utils/usAccounts';
import { readLatestCvMatchedSkills } from '../cv/versions';
import { useAdminFirestore } from '../firebase';
import {
  PATH_REPORT_DELETED_AT,
  PATH_UNLOCKS_SUBCOLLECTION,
  pathsReportRef,
  syncPathsReportInTx
} from '../reports/pathsReport';
import { getCountryEssentialSkills, getCountryJobFamilies, getSocSkills } from '../skills';
import { CONSUMER_ACCOUNTS_COLLECTION } from './account';
import { expireStaleDiveJob, readFavouriteComparison, readFavouritePlan } from './pathDiveStore';
import { balanceOf, creditSpendRefs, writeCreditSpend } from './credits';
import { getToolCreditCost, isPriceAboveExpected } from './creditPrices';
import { NO_CHARGE, recordActionUsage } from '../aiUsage';
import { typicalPaysFor } from './moneyAndPlace';
import { resolveWorkComparisonSalary } from './pay';

export const PATH_UNLOCKS_COLLECTION = PATH_UNLOCKS_SUBCOLLECTION;

export type PathsAccount = Pick<
  ConsumerAccountProfile,
  | 'uid'
  | 'country'
  | 'salary'
  | 'paidSalary'
  | 'payCurrency'
  | 'salaryConversion'
  | 'jobTitle'
  | 'socCode'
  | 'location'
  | 'locationGss'
  | 'homeLocation'
  | 'homeLocationGss'
  | 'liveWhereYouWork'
>;

/** A saved chosen path: the route as it was when chosen, so a later import can't change it. */
export type StoredChosenPath = {
  steps: StoredCareerPathStep[];
  score: number;
  label: PathRatingLabel;
  weakestOverlap: number;
  chosenAt: string;
};

export type StoredPathUnlockDoc = {
  socCode: string;
  country: ConsumerCountry;
  /** Paid with a credit, or free because a paid tree held the job. */
  kind: 'paid' | 'free_from_tree';
  /** The spend's ledger entry, for a paid unlock. */
  spendId: string | null;
  /** The paid unlock whose tree held the job, for a free one. */
  fromSocCode: string | null;
  /** Every job on this tree (at most about 140), so a move into one is checked without its doc. */
  treeSocs: string[];
  unlockedAt: string;
  chosenPath: StoredChosenPath | null;
  /** Paths they chose to keep (6d-2b), oldest first, at most `MAX_KEPT_PATHS`. */
  keptPaths?: StoredKeptPath[];
  /** When they deleted the tree's report, so the backfill doesn't make it again. */
  reportDeletedAt?: string | null;
  /**
   * The tree's saved detailed comparison summaries (openspec paths-compare), newest last: enough
   * for the paths page to find one by its pair with no extra read.
   */
  keptComparisons?: StoredKeptComparison[];
};

/** A saved comparison as its tree's unlock lists it. */
export type StoredKeptComparison = {
  compareId: string;
  routeAKey: string;
  routeBKey: string;
  endTitleA: string;
  endTitleB: string;
  updatedAt: string;
};

/**
 * A kept path: the route as it was when kept, like a chosen one. A dived path (openspec
 * paths-dive) or a compared one (openspec paths-compare) is kept by what was bought, outside
 * `MAX_KEPT_PATHS`, and can't be removed with Remove; such a Keep going route (`joinedRoutePath`)
 * also keeps its segments and its hop jobs' hard requirements, which the tree doesn't know.
 */
export type StoredKeptPath = Omit<StoredChosenPath, 'chosenAt'> & {
  keptAt: string;
  dived?: boolean;
  diveId?: string | null;
  /** A dived path's planned moves and its route's (openspec paths-dive-length); missing: whole. */
  plannedMoves?: number;
  totalMoves?: number;
  /** A dived path's favourite plan's rough total time (openspec paths-compare). */
  totalTime?: string | null;
  /** Kept by a detailed comparison summary (openspec paths-compare). */
  compared?: boolean;
  segmentLengths?: number[];
  requirements?: Record<string, TreeRequirementReason[]>;
};

type Store = { db?: Firestore; now?: number };

export const unlocksOf = (db: Firestore, uid: string): CollectionReference =>
  db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid).collection(PATH_UNLOCKS_COLLECTION);

const pathsError = (
  statusCode: number,
  statusMessage: string,
  reason:
    | 'insufficient-credits'
    | 'email-verification-required'
    | 'paths-locked'
    | 'kept-paths-limit'
    | 'cannot-remove-dived-path'
    | 'cannot-remove-paid-path'
    | 'price-changed',
  details: { cost?: number } = {}
): Error => createError({ statusCode, statusMessage, data: { reason, ...details } });

/** The paid unlock whose tree holds `socCode`, if any. */
const paidTreeHolding = (paid: QuerySnapshot, socCode: string): StoredPathUnlockDoc | null =>
  paid.docs
    .map((doc) => doc.data() as StoredPathUnlockDoc)
    .find((data) => data.kind === 'paid' && data.treeSocs?.includes(socCode)) ?? null;

type UnlockState = {
  unlocked: boolean;
  freeFromTree: boolean;
  /** The job's own unlock doc, when one was written. */
  stored: StoredPathUnlockDoc | null;
  /** The paid unlock that makes the job free, when it has no doc of its own yet. */
  from: StoredPathUnlockDoc | null;
};

/**
 * Whether a job group is unlocked: its own unlock doc, else a paid unlock whose tree holds it.
 * Reads only; a free unlock is written by a POST (the unlock, or the first chosen path).
 */
export const readUnlockState = async (
  db: Firestore,
  uid: string,
  socCode: string,
  transaction?: Transaction
): Promise<UnlockState & { ref: DocumentReference }> => {
  const ref = unlocksOf(db, uid).doc(socCode);
  const own = transaction ? await transaction.get(ref) : await ref.get();
  if (own.exists) {
    const stored = own.data() as StoredPathUnlockDoc;
    return {
      ref,
      unlocked: true,
      freeFromTree: stored.kind === 'free_from_tree',
      stored,
      from: null
    };
  }
  const query = unlocksOf(db, uid).where('kind', '==', 'paid');
  const from = paidTreeHolding(
    transaction ? await transaction.get(query) : await query.get(),
    socCode
  );
  return { ref, unlocked: from !== null, freeFromTree: from !== null, stored: null, from };
};

export const freeUnlockDoc = (
  account: PathsAccount,
  socCode: string,
  tree: StoredCareerPathTree,
  from: StoredPathUnlockDoc,
  at: string,
  chosenPath: StoredChosenPath | null
): StoredPathUnlockDoc => ({
  socCode,
  country: account.country,
  kind: 'free_from_tree',
  spendId: null,
  fromSocCode: from.socCode,
  treeSocs: Object.keys(tree.j),
  unlockedAt: at,
  chosenPath
});

/** Typical pay for jobs where they work, as the endpoints send it. */
const paysFor = async (account: PathsAccount, socs: readonly string[]): Promise<PathPays> => {
  const place = placeContextOf(account);
  if (!place || socs.length === 0) {
    return {};
  }
  const found = await typicalPaysFor(account.country, place.work, socs);
  return Object.fromEntries(
    [...found].map(([soc, pay]) => [
      soc,
      { typicalPay: pay?.annualPay ?? null, national: pay?.national ?? false }
    ])
  );
};

const userPayOf = async (account: PathsAccount): Promise<number | null> => {
  const salary = account.salary !== null && account.salary > 0 ? account.salary : null;
  return salary === null
    ? null
    : ((await resolveWorkComparisonSalary(account, salary))?.compared ?? null);
};

/** Essential skills of `socs`, from the country's cached summary parts. */
export const essentialSkillsFor = async (
  country: ConsumerCountry,
  socs: readonly string[]
): Promise<EssentialSkillsSlice> =>
  sliceEssentialSkills(await getCountryEssentialSkills(country), socs);

/**
 * The skills their latest scored CV showed (no AI read: the score already matched them), or null
 * with no score or no match, which shows the job-to-job gaps instead.
 */
export const cvMatchedSkillIdsOf = async (uid: string): Promise<string[] | null> => {
  const skills = await readLatestCvMatchedSkills(uid);
  const ids = [
    ...new Set(
      (skills ?? []).flatMap((skill) => (skill.matchedSkillId ? [skill.matchedSkillId] : []))
    )
  ];
  return ids.length ? ids : null;
};

const keptKeysOf = (stored: StoredPathUnlockDoc | null | undefined): string[] =>
  (stored?.keptPaths ?? []).map((path) => routeKey(path.steps.map((step) => step.soc)));

/** Kept by something bought, a plan or a comparison: outside the five, and never Removed. */
const isPaidKept = (path: StoredKeptPath): boolean => path.dived === true || path.compared === true;

/** Paths kept free with Keep it: the ones `MAX_KEPT_PATHS` caps (a paid-kept path doesn't count). */
export const freeKeptCountOf = (kept: readonly StoredKeptPath[]): number =>
  kept.filter((path) => !isPaidKept(path)).length;

const keyOfKept = (path: Pick<StoredKeptPath, 'steps'>): string =>
  routeKey(path.steps.map((step) => step.soc));

/** `routeKey`s of the paths kept by a plan or a comparison (openspec paths-compare). */
export const paidKeptKeysOf = (kept: readonly StoredKeptPath[]): string[] =>
  kept.filter(isPaidKept).map(keyOfKept);

/** The tree's saved comparisons by their pair's key (openspec paths-compare): no extra read. */
const comparisonsOf = (
  stored: StoredPathUnlockDoc | null | undefined
): Record<string, PathCompareSummary> =>
  Object.fromEntries(
    (stored?.keptComparisons ?? []).map((entry) => [
      comparePairKey(entry.routeAKey, entry.routeBKey),
      {
        compareId: entry.compareId,
        routeAKey: entry.routeAKey,
        routeBKey: entry.routeBKey,
        endTitleA: entry.endTitleA,
        endTitleB: entry.endTitleB
      }
    ])
  );

/**
 * Each dived path's plan, by `routeKey` of its whole route (openspec paths-dive), with how many of
 * its moves the plan covers (paths-dive-length).
 */
const divesOf = (stored: StoredPathUnlockDoc | null | undefined): Record<string, PathDiveSummary> =>
  Object.fromEntries(
    (stored?.keptPaths ?? []).flatMap((path) =>
      path.dived && path.diveId
        ? [
            [
              routeKey(path.steps.map((step) => step.soc)),
              {
                diveId: path.diveId,
                endJobTitle: path.steps.at(-1)?.title ?? '',
                plannedMoves: path.plannedMoves ?? path.steps.length,
                totalMoves: path.totalMoves ?? path.steps.length,
                // saved with the plan; none on an entry from before 6e, and no read for it
                totalTime: path.totalTime ?? null
              }
            ]
          ]
        : []
    )
  );

const requirementsIn =
  (tree: StoredCareerPathTree | undefined) =>
  (soc: string): TreeRequirementReason[] | undefined =>
    tree?.j[soc]?.q;

type OwnTree = { own: SocSkillsDoc; tree: StoredCareerPathTree };

/** The account's job doc, or the response that says why it has no paths. */
const ownJob = async (
  account: PathsAccount
): Promise<SocSkillsDoc | Exclude<CareerPathsResponse, { status: 'ready' }>> => {
  if (!account.socCode) {
    return { status: 'missing_job_group' };
  }
  if (account.country === 'usa' && !usAccountsActive(useRuntimeConfig().public)) {
    return { status: 'coming_soon' };
  }
  const own = await getSocSkills(account.socCode);
  if (!own) {
    return { status: 'missing_job_group' };
  }
  if (!own.links?.length || !own.paths?.free.length) {
    return { status: 'no_links', country: account.country, jobGroupTitle: own.title };
  }
  return own;
};

const isJobDoc = (value: Awaited<ReturnType<typeof ownJob>>): value is SocSkillsDoc =>
  'soc' in value;

/** The job's tree for a write, or a 400 when there's nothing to unlock or choose. */
const requireOwnTree = async (account: PathsAccount): Promise<OwnTree> => {
  const own = await ownJob(account);
  if (!isJobDoc(own) || !own.paths?.tree) {
    throw createError({ statusCode: 400, statusMessage: 'There are no paths to unlock.' });
  }
  return { own, tree: own.paths.tree };
};

/**
 * The page's paths for a stored account. A job with no links, or a doc imported before 6b, answers
 * `no_links`. Unlocked, it adds the whole tree, the family names of its jobs (openspec
 * paths-grouped-web), typical pay for the jobs the web draws first (each area's top 5 with no
 * filters, or the strongest 25 before the names are imported, and the chosen path) and the chosen
 * path; the page asks `getConsumerPathPays` for the rest as they come into view. A read failure throws, and
 * `defineConsumerHandler` answers it with an opaque 503.
 */
export const getConsumerPaths = async (
  account: PathsAccount,
  { db = useAdminFirestore() }: Store = {}
): Promise<CareerPathsResponse> => {
  const own = await ownJob(account);
  if (!isJobDoc(own)) {
    return own;
  }
  const stored = own.paths!;
  const tree = stored.tree;
  const [state, userPay] = await Promise.all([
    tree ? readUnlockState(db, account.uid, own.soc) : Promise.resolve(null),
    userPayOf(account),
    // a dive stuck past its limit is failed here too, so the page never waits on it
    expireStaleDiveJob(account.uid, { db })
  ]);
  const unlocked = tree && state?.unlocked ? tree : null;
  const chosen = unlocked ? (state?.stored?.chosenPath ?? null) : null;
  // kept routes the tree doesn't hold (a Keep going route kept by a plan or a comparison), sent
  // whole so they can be compared (openspec paths-compare)
  const treeKeys = new Set(unlocked?.r.map((route) => routeKey(route.s)) ?? []);
  const extraKept = unlocked
    ? (state?.stored?.keptPaths ?? []).filter((path) => !treeKeys.has(keyOfKept(path)))
    : [];
  const extraSocs = extraKept.flatMap((path) => path.steps.map((step) => step.soc));
  // unlocked only: a locked page never reads the family names
  const families = unlocked
    ? sliceJobFamilies(
        await getCountryJobFamilies(account.country),
        Object.keys(unlocked.j),
        account.country
      )
    : {};
  const priced = [
    ...stored.free.flatMap((path) => path.steps.map((step) => step.soc)),
    ...(unlocked ? initialGroupedRouteSocs(unlocked.r, families, account.country) : []),
    ...(chosen?.steps.map((step) => step.soc) ?? []),
    ...extraSocs
  ];
  const [pays, essentialSkills, cvMatchedSkillIds] = await Promise.all([
    paysFor(account, [...new Set(priced)]),
    // the skill gaps' data comes with the unlock only (6d-2b): never sent for a locked tree
    unlocked
      ? essentialSkillsFor(account.country, [own.soc, ...Object.keys(unlocked.j), ...extraSocs])
      : Promise.resolve(null),
    unlocked ? cvMatchedSkillIdsOf(account.uid) : Promise.resolve(null)
  ]);
  const requirementsOf = requirementsIn(tree);
  const base = {
    status: 'ready' as const,
    socCode: own.soc,
    country: account.country,
    currency: defaultCurrencyForCountry(account.country),
    workAreaName: placeContextOf(account)?.work.name ?? null,
    jobTitle: account.jobTitle?.trim() || own.title,
    jobGroupTitle: own.title,
    userPay,
    paths: stored.free.map((path) => careerPathView(path, pays, userPay, requirementsOf))
  };
  if (!unlocked) {
    return {
      ...base,
      moreRoutes: stored.moreRoutes,
      moreEndJobs: stored.moreEndJobs,
      unlocked: false
    };
  }
  return {
    ...base,
    moreRoutes: 0,
    moreEndJobs: 0,
    unlocked: true,
    freeFromTree: state!.freeFromTree,
    tree: { ...unlocked, startPay: own.nationalPay ?? null },
    families,
    pays,
    chosenPath: chosen ? careerPathView(chosen, pays, userPay, requirementsOf) : null,
    essentialSkills: essentialSkills!,
    cvMatchedSkillIds,
    keptPathKeys: keptKeysOf(state?.stored),
    keptCount: freeKeptCountOf(state?.stored?.keptPaths ?? []),
    dives: divesOf(state?.stored),
    paidKeptKeys: paidKeptKeysOf(state?.stored?.keptPaths ?? []),
    extraKeptPaths: extraKept.map((path) => ({
      socs: path.steps.map((step) => step.soc),
      segmentLengths: path.segmentLengths ?? [path.steps.length],
      view: careerPathView(
        path,
        pays,
        userPay,
        (soc) => path.requirements?.[soc] ?? requirementsOf(soc)
      )
    })),
    comparisons: comparisonsOf(state?.stored)
  };
};

/**
 * Typical pay for jobs on the caller's unlocked tree that came into view (a filter change, Show
 * all, Show 20 more). A 403 when the job group is locked, a 400 for a job not on its tree.
 */
export const getConsumerPathPays = async (
  account: PathsAccount,
  socs: readonly string[],
  { db = useAdminFirestore() }: Store = {}
): Promise<{ pays: PathPays }> => {
  const { own, tree } = await requireOwnTree(account);
  const wanted = [...new Set(socs)];
  // own keys only: a plain object answers `constructor` and `toString` too
  if (wanted.length === 0 || wanted.some((soc) => !Object.hasOwn(tree.j, soc))) {
    throw createError({ statusCode: 400, statusMessage: 'Choose jobs from your paths.' });
  }
  const state = await readUnlockState(db, account.uid, own.soc);
  if (!state.unlocked) {
    throw pathsError(403, 'Unlock your paths first.', 'paths-locked');
  }
  return { pays: await paysFor(account, wanted) };
};

export type UnlockPathsResult = CareerPathsResponse & {
  creditsBalance: number;
  /** It was unlocked already: nothing was spent. */
  alreadyUnlocked: boolean;
};

/**
 * Unlocks the account's job group (POST /api/account/paths/unlock), in one transaction: already
 * unlocked spends nothing (a double click, two tabs, a retry); a job in a tree they paid for is
 * free; anything else spends the unlock's saved price through the shared ledger code, or a 402
 * with nothing written. The price is worked out once, before the transaction, and a price above
 * the one the page showed (`expectedCost`) is a 409 with nothing written (openspec
 * ai-usage-tracking, design §8). `spendId` is made once before the transaction, as every spend's
 * is. A first unlock, free or paid, is recorded for the usage page; a repeat isn't.
 */
export const unlockConsumerPaths = async (
  account: PathsAccount,
  spendId: string,
  {
    db = useAdminFirestore(),
    now = Date.now(),
    expectedCost
  }: Store & { expectedCost?: unknown } = {}
): Promise<UnlockPathsResult> => {
  const { own, tree } = await requireOwnTree(account);
  const at = new Date(now).toISOString();
  const refs = creditSpendRefs(db, account.uid, spendId);
  const cost = await getToolCreditCost('define_your_path', null, { db, now: new Date(now) });
  const { creditsBalance, alreadyUnlocked, charge } = await db.runTransaction(
    async (transaction) => {
      // every read before any write
      const [accountSnap, ledger, state, report] = await Promise.all([
        transaction.get(refs.account),
        transaction.get(refs.ledger),
        readUnlockState(db, account.uid, own.soc, transaction),
        transaction.get(pathsReportRef(db, account.uid, own.soc))
      ]);
      // the tree's report comes with the unlock (6d-2b decisions)
      const makeReport = (): void => {
        syncPathsReportInTx(transaction, report, {
          socCode: own.soc,
          title: own.title,
          at,
          create: true
        });
      };
      if (!accountSnap.exists) {
        throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
      }
      const balance = balanceOf(accountSnap.data());
      if (state.stored) {
        return { creditsBalance: balance, alreadyUnlocked: true, charge: null };
      }
      if (state.from) {
        transaction.create(state.ref, freeUnlockDoc(account, own.soc, tree, state.from, at, null));
        makeReport();
        return { creditsBalance: balance, alreadyUnlocked: false, charge: NO_CHARGE };
      }
      // only a paid unlock is priced, so a price rise never blocks a free one
      if (isPriceAboveExpected(cost, expectedCost)) {
        throw pathsError(409, 'The price has changed.', 'price-changed', { cost });
      }
      const spent = writeCreditSpend(
        transaction,
        refs,
        { account: accountSnap, ledger },
        {
          toolId: 'define_your_path',
          depth: null,
          cost,
          targetId: own.soc,
          targetName: own.title,
          at
        }
      );
      if (spent === null) {
        throw pathsError(402, 'Not enough credits.', 'insufficient-credits');
      }
      const doc: StoredPathUnlockDoc = {
        socCode: own.soc,
        country: account.country,
        kind: 'paid',
        spendId,
        fromSocCode: null,
        treeSocs: Object.keys(tree.j),
        unlockedAt: at,
        chosenPath: null
      };
      transaction.create(state.ref, doc);
      makeReport();
      return {
        creditsBalance: spent.balanceAfter,
        alreadyUnlocked: false,
        charge: { creditsCharged: cost, ...spent.income }
      };
    }
  );
  if (charge) {
    await recordActionUsage(
      { toolId: 'define_your_path', country: account.country, charge },
      { db, now: new Date(now) }
    );
  }
  return { ...(await getConsumerPaths(account, { db })), creditsBalance, alreadyUnlocked };
};

export type ChosenPathInput = { socs: string[] } | { clear: true };

/** A chosen-path request body, or null when it isn't one. */
export const parseChosenPathInput = (body: unknown): ChosenPathInput | null => {
  const value = (body ?? {}) as { socs?: unknown; clear?: unknown };
  if (value.clear !== undefined) {
    return value.clear === true && value.socs === undefined ? { clear: true } : null;
  }
  return Array.isArray(value.socs) &&
    value.socs.length > 0 &&
    value.socs.length <= 3 &&
    // job codes only: '>' joins them into a route's key
    value.socs.every(
      (soc) => typeof soc === 'string' && soc.length > 0 && soc.length <= 16 && !soc.includes('>')
    )
    ? { socs: value.socs as string[] }
    : null;
};

/**
 * Saves, replaces or clears the chosen path on the account's unlocked tree (POST
 * /api/account/paths/chosen). The route must be one of the tree's (a 400 otherwise); a locked job
 * group is a 403. A job free from a paid tree gets its unlock doc here, with the path, in one
 * transaction. Other trees' chosen paths are untouched.
 */
export const saveConsumerChosenPath = async (
  account: PathsAccount,
  input: ChosenPathInput,
  { db = useAdminFirestore(), now = Date.now() }: Store = {}
): Promise<{ chosenPath: CareerPathView | null; pays: PathPays }> => {
  const { own, tree } = await requireOwnTree(account);
  const at = new Date(now).toISOString();
  let chosen: StoredChosenPath | null = null;
  if ('socs' in input) {
    const key = routeKey(input.socs);
    const route = tree.r.find((entry) => routeKey(entry.s) === key);
    if (!route) {
      throw createError({ statusCode: 400, statusMessage: 'Choose one of your paths.' });
    }
    chosen = { ...treeRoutePath(route, tree.j), score: route.sc, chosenAt: at };
  }
  await db.runTransaction(async (transaction) => {
    const [state, report] = await Promise.all([
      readUnlockState(db, account.uid, own.soc, transaction),
      transaction.get(pathsReportRef(db, account.uid, own.soc))
    ]);
    // a new chosen path is a new report to see: it brings a deleted report back (6d-2b), as a new
    // CV score does; clearing the path only moves an existing report's date
    const syncReport = (): boolean =>
      syncPathsReportInTx(transaction, report, {
        socCode: own.soc,
        title: own.title,
        at,
        create: chosen !== null
      });
    if (state.stored) {
      const made = syncReport();
      transaction.update(state.ref, {
        chosenPath: chosen,
        ...(made && { [PATH_REPORT_DELETED_AT]: null })
      });
    } else if (state.from) {
      // nothing to clear on a tree with no doc yet
      if (chosen) {
        transaction.create(
          state.ref,
          freeUnlockDoc(account, own.soc, tree, state.from, at, chosen)
        );
        syncReport();
      }
    } else {
      throw pathsError(403, 'Unlock your paths first.', 'paths-locked');
    }
  });
  if (!chosen) {
    return { chosenPath: null, pays: {} };
  }
  const [pays, userPay] = await Promise.all([
    paysFor(
      account,
      chosen.steps.map((step) => step.soc)
    ),
    userPayOf(account)
  ]);
  return { chosenPath: careerPathView(chosen, pays, userPay, requirementsIn(tree)), pays };
};

/**
 * The dashboard's chosen path (Your next move): the one saved on the current job group's unlock
 * only, so a path from an earlier job's tree isn't shown (6d-2 decisions), with live pay for its
 * at most three steps. One doc read, and none when there's no job group. Never throws: a failure
 * shows the card's plain prompt.
 */
export const getDashboardChosenPath = async (
  account: PathsAccount,
  { db = useAdminFirestore() }: Store = {}
): Promise<CareerPathView | null> => {
  if (!account.socCode) {
    return null;
  }
  if (account.country === 'usa' && !usAccountsActive(useRuntimeConfig().public)) {
    return null;
  }
  try {
    const snapshot = await unlocksOf(db, account.uid).doc(account.socCode).get();
    const chosen = snapshot.exists
      ? ((snapshot.data() as StoredPathUnlockDoc).chosenPath ?? null)
      : null;
    if (!chosen) {
      return null;
    }
    const [pays, userPay] = await Promise.all([
      paysFor(
        account,
        chosen.steps.map((step) => step.soc)
      ),
      userPayOf(account)
    ]);
    return careerPathView(chosen, pays, userPay);
  } catch (error) {
    // one dashboard card: a failed read leaves it as the plain prompt rather than failing /account
    // eslint-disable-next-line no-console -- recoverable, but should stay visible
    console.warn(
      '[paths] chosen path read failed:',
      error instanceof Error ? error.message : 'unknown error'
    );
    return null;
  }
};

/**
 * Keep going from any path's end job (GET /api/account/paths/keep-going, 6d decisions): that job's
 * own stored top paths, priced against its typical pay where they work, with its essential skills
 * for the gaps. Reads one cached skills doc and the cached pay for at most 16 jobs; no job board.
 * Only for a caller whose current job group is unlocked (403); a code that isn't a job in their
 * country is a 400.
 */
export const getConsumerPathKeepGoing = async (
  account: PathsAccount,
  soc: string,
  { db = useAdminFirestore() }: Store = {}
): Promise<KeepGoingResponse> => {
  if (!isValidSocCode(soc, account.country)) {
    throw createError({ statusCode: 400, statusMessage: 'Choose a job from your paths.' });
  }
  const { own } = await requireOwnTree(account);
  const state = await readUnlockState(db, account.uid, own.soc);
  if (!state.unlocked) {
    throw pathsError(403, 'Unlock your paths first.', 'paths-locked');
  }
  const target = await getSocSkills(soc);
  if (!target) {
    throw createError({ statusCode: 400, statusMessage: 'Choose a job from your paths.' });
  }
  const free = target.paths?.free ?? [];
  if (!free.length) {
    return { status: 'no_links', soc, title: target.title };
  }
  const stepSocs = free.flatMap((path) => path.steps.map((step) => step.soc));
  const [pays, essentialSkills] = await Promise.all([
    paysFor(account, [...new Set([soc, ...stepSocs])]),
    essentialSkillsFor(account.country, [soc, ...stepSocs])
  ]);
  const basePay = pays[soc]?.typicalPay ?? target.nationalPay ?? null;
  const paths = free.map((path) =>
    careerPathView(path, pays, basePay, requirementsIn(target.paths?.tree))
  );
  return {
    status: 'ready',
    soc,
    title: target.title,
    basePay,
    mayBeTopOfPath: isKeepGoingTopOfPath(
      basePay,
      free.map((path, index) => ({
        endPay: paths[index]!.endPay,
        nationalGainPct: path.nationalGainPct
      }))
    ),
    paths,
    essentialSkills
  };
};

export type KeptPathInput =
  { socCode?: string; socs: string[] } | { socCode?: string; remove: string[] };

const isRouteSocs = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.length <= 3 &&
  value.every(
    (soc) => typeof soc === 'string' && soc.length > 0 && soc.length <= 16 && !soc.includes('>')
  );

/** A kept-path request body (`{ socCode?, socs }` keeps, `{ socCode?, remove }` removes), or null. */
export const parseKeptPathInput = (body: unknown): KeptPathInput | null => {
  const value = (body ?? {}) as { socCode?: unknown; socs?: unknown; remove?: unknown };
  if (value.socCode !== undefined && !isAnySocCode(value.socCode)) {
    return null;
  }
  const socCode = value.socCode as string | undefined;
  if (value.socs !== undefined && value.remove === undefined && isRouteSocs(value.socs)) {
    return { ...(socCode && { socCode }), socs: value.socs };
  }
  if (value.remove !== undefined && value.socs === undefined && isRouteSocs(value.remove)) {
    return { ...(socCode && { socCode }), remove: value.remove };
  }
  return null;
};

/**
 * Keeps or removes a path on an unlocked tree (POST /api/account/paths/kept): their current job
 * group's by default, or an older tree's from its report. A kept route must be one of the tree's
 * (400); keeping it twice changes nothing; a sixth is a 409. One transaction, which also moves the
 * tree's report up the list when it exists (it never makes a deleted one again).
 */
export const updateConsumerKeptPaths = async (
  account: PathsAccount,
  input: KeptPathInput,
  { db = useAdminFirestore(), now = Date.now() }: Store = {}
): Promise<{ socCode: string; keptPathKeys: string[]; keptCount: number }> => {
  const socCode = input.socCode ?? account.socCode;
  if (!socCode) {
    throw createError({ statusCode: 400, statusMessage: 'Choose one of your paths.' });
  }
  const at = new Date(now).toISOString();
  let kept: StoredKeptPath | null = null;
  if ('socs' in input) {
    const tree = (await getSocSkills(socCode))?.paths?.tree;
    const key = routeKey(input.socs);
    const route = tree?.r.find((entry) => routeKey(entry.s) === key);
    if (!tree || !route) {
      throw createError({ statusCode: 400, statusMessage: 'Choose one of your paths.' });
    }
    kept = { ...treeRoutePath(route, tree.j), score: route.sc, keptAt: at };
  }
  const ref = unlocksOf(db, account.uid).doc(socCode);
  return db.runTransaction(async (transaction) => {
    const [unlock, report] = await Promise.all([
      transaction.get(ref),
      transaction.get(pathsReportRef(db, account.uid, socCode))
    ]);
    if (!unlock.exists) {
      throw pathsError(403, 'Unlock your paths first.', 'paths-locked');
    }
    const stored = unlock.data() as StoredPathUnlockDoc;
    const current = stored.keptPaths ?? [];
    const keyOf = (path: StoredKeptPath): string => routeKey(path.steps.map((step) => step.soc));
    let next = current;
    if (kept) {
      const key = keyOf(kept);
      if (!current.some((path) => keyOf(path) === key)) {
        // a dived or compared path is kept by what was bought, outside the free five
        if (freeKeptCountOf(current) >= MAX_KEPT_PATHS) {
          throw pathsError(409, 'You can keep up to 5 paths.', 'kept-paths-limit');
        }
        next = [...current, kept];
      }
    } else if ('remove' in input) {
      const key = routeKey(input.remove);
      // a bought plan's or comparison's path stays kept: Remove is for paths kept free
      const found = current.find((path) => keyOf(path) === key);
      if (found?.dived) {
        throw pathsError(409, 'A path with a plan stays kept.', 'cannot-remove-dived-path');
      }
      if (found?.compared) {
        throw pathsError(409, 'A compared path stays kept.', 'cannot-remove-paid-path');
      }
      next = current.filter((path) => keyOf(path) !== key);
    }
    if (next !== current) {
      transaction.update(ref, { keptPaths: next });
      syncPathsReportInTx(transaction, report, { socCode, title: '', at, create: false });
    }
    return { socCode, keptPathKeys: next.map(keyOf), keptCount: freeKeptCountOf(next) };
  });
};

/** What a Define Your Path report shows, read live; the report store adds the report's own fields. */
export type PathsReportData = {
  socCode: string;
  country: ConsumerCountry;
  currency: ReturnType<typeof defaultCurrencyForCountry>;
  workAreaName: string | null;
  jobTitle: string | null;
  jobGroupTitle: string;
  userPay: number | null;
  isCurrentJobGroup: boolean;
  chosenPath: CareerPathView | null;
  /** The chosen end job's national typical pay: what the share image may show. */
  chosenEndNationalPay: number | null;
  keptPaths: CareerPathView[];
  topPaths: CareerPathView[];
  essentialSkills: EssentialSkillsSlice;
  cvMatchedSkillIds: string[] | null;
  /** The chosen path's plan, its favourite version, when they dived it (openspec paths-dive). */
  chosenPlan: ReportPathPlan | null;
  /** The other dived kept paths' plans, by `routeKey`: page only, never the PDF. */
  keptPlans: Record<string, ReportPathPlan>;
  /** Kept paths kept by a plan or a comparison: no Remove (openspec paths-compare). */
  paidKeptKeys: string[];
  /** Saved detailed comparison summaries, newest first: page only, never the PDF or a share. */
  comparisons: ReportPathComparison[];
};

/**
 * The official national typical pay of a chosen path's end job, for anything shared (6d-2b
 * decisions): from the tree, else the end job's own doc. Never the work area's figure.
 */
const endNationalPayOf = async (
  own: SocSkillsDoc,
  chosen: StoredChosenPath | null
): Promise<number | null> => {
  const end = chosen?.steps.at(-1)?.soc;
  if (!end) {
    return null;
  }
  return own.paths?.tree?.j[end]?.p ?? (await getSocSkills(end))?.nationalPay ?? null;
};

/** The tree's unlock doc, or null when it was never unlocked (or the code isn't a job). */
export const readPathUnlock = async (
  db: Firestore,
  uid: string,
  socCode: string
): Promise<StoredPathUnlockDoc | null> => {
  if (!isAnySocCode(socCode)) {
    return null;
  }
  const snapshot = await unlocksOf(db, uid).doc(socCode).get();
  return snapshot.exists ? (snapshot.data() as StoredPathUnlockDoc) : null;
};

/**
 * A Define Your Path report's live content (6d-2b decisions): the unlock's chosen and kept paths
 * and the job's free five, with typical pay where they work now and every step's skill data. Null
 * when the tree isn't unlocked, or its job has no doc (a US tree while US accounts are off).
 */
export const getConsumerPathsReport = async (
  account: PathsAccount,
  socCode: string,
  { db = useAdminFirestore() }: Store = {}
): Promise<PathsReportData | null> => {
  const [unlock, own] = await Promise.all([
    readPathUnlock(db, account.uid, socCode),
    getSocSkills(socCode)
  ]);
  const country = socCountryOf(socCode);
  if (!unlock || !own || !country) {
    return null;
  }
  const tree = own.paths?.tree;
  const free = own.paths?.free ?? [];
  const chosen = unlock.chosenPath ?? null;
  const kept = unlock.keptPaths ?? [];
  const socs = [
    ...(chosen?.steps ?? []),
    ...kept.flatMap((path) => path.steps),
    ...free.flatMap((path) => path.steps)
  ].map((step) => step.soc);
  // a tree from the country they lived in before (6d-2b review): its own national pay, and no
  // salary or work area of theirs, which are in the other country's currency and places
  const sameCountry = account.country === country;
  const nationalPays = (): PathPays =>
    Object.fromEntries(
      [...new Set(socs)].map((soc) => {
        const pay = tree?.j[soc]?.p ?? null;
        return [soc, { typicalPay: pay, national: pay !== null }];
      })
    );
  const [pays, userPay, essentialSkills, cvMatchedSkillIds, chosenEndNationalPay] =
    await Promise.all([
      sameCountry ? paysFor(account, [...new Set(socs)]) : nationalPays(),
      sameCountry ? userPayOf(account) : null,
      essentialSkillsFor(country, [socCode, ...socs]),
      cvMatchedSkillIdsOf(account.uid),
      endNationalPayOf(own, chosen)
    ]);
  // a dived Keep going route carries its hop jobs' requirements, which the tree doesn't know
  const view = (
    path: Parameters<typeof careerPathView>[0] & Pick<StoredKeptPath, 'requirements'>
  ): CareerPathView =>
    careerPathView(
      path,
      pays,
      userPay,
      (soc) => path.requirements?.[soc] ?? requirementsIn(tree)(soc)
    );
  const chosenKey = chosen ? routeKey(chosen.steps.map((step) => step.soc)) : null;
  const dived = kept.filter((path) => path.dived && path.diveId);
  const plans = await Promise.all(
    dived.map(async (path) => ({
      key: routeKey(path.steps.map((step) => step.soc)),
      plan: await readFavouritePlan(db, account.uid, socCode, path.diveId!)
    }))
  );
  // each saved comparison's favourite summary (openspec paths-compare), newest first
  const comparisons = (
    await Promise.all(
      [...(unlock.keptComparisons ?? [])]
        .reverse()
        .map((entry) => readFavouriteComparison(db, account.uid, socCode, entry.compareId))
    )
  ).filter((entry): entry is ReportPathComparison => entry !== null);
  const chosenPlan = plans.find((entry) => entry.key === chosenKey)?.plan ?? null;
  const keptPlans = Object.fromEntries(
    plans.flatMap((entry) =>
      entry.key !== chosenKey && entry.plan ? [[entry.key, entry.plan]] : []
    )
  );
  return {
    socCode,
    country,
    currency: defaultCurrencyForCountry(country),
    workAreaName: sameCountry ? (placeContextOf(account)?.work.name ?? null) : null,
    jobTitle: account.jobTitle?.trim() || null,
    jobGroupTitle: own.title,
    userPay,
    isCurrentJobGroup: account.socCode === socCode,
    chosenPath: chosen ? view(chosen) : null,
    chosenEndNationalPay,
    keptPaths: kept.map(view),
    topPaths: free.map(view),
    essentialSkills,
    cvMatchedSkillIds,
    chosenPlan,
    keptPlans,
    paidKeptKeys: paidKeptKeysOf(kept),
    comparisons
  };
};

/**
 * What a shared Define Your Path report may show (6d-2b decisions): where the route starts and the
 * chosen path, by official job-group names, and the end job's national typical pay (never the
 * work area's, which would hint where they work). Null when the tree's job has no doc.
 */
export const getPublicPathData = async (
  uid: string,
  socCode: string,
  { db = useAdminFirestore() }: Store = {}
): Promise<{
  country: ConsumerCountry;
  start: PublicPathJob;
  path: { steps: PublicPathJob[]; label: PathRatingLabel } | null;
  endNationalPay: number | null;
} | null> => {
  const [unlock, own] = await Promise.all([
    readPathUnlock(db, uid, socCode),
    getSocSkills(socCode)
  ]);
  const country = socCountryOf(socCode);
  if (!unlock || !own || !country) {
    return null;
  }
  const chosen = unlock.chosenPath ?? null;
  const endNationalPay = await endNationalPayOf(own, chosen);
  return {
    country,
    start: { title: own.title, groupTitle: own.title },
    path: chosen
      ? {
          steps: chosen.steps.map((step) => ({ title: step.title, groupTitle: step.groupTitle })),
          label: chosen.label
        }
      : null,
    endNationalPay
  };
};
