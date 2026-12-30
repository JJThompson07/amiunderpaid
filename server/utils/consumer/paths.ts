// Define Your Path (openspec define-your-path, Phase 6b; paths-unlock, 6d-2a): the routes from the
// user's job, worked out at import and stored on its skills doc, each step with its group's
// official typical pay where they work. Everything comes from the account and the stored imports:
// no query, no live job board (Reed, Jooble) and no advert pay (CODE_STANDARDS §9.9). A request
// reads the account, one cached skills doc, the job's unlock and the cached pay figures for the
// jobs it shows (CODE_STANDARDS §7). Until the job group is unlocked the tree never leaves the
// server: only the free five and the counts do.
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
import { creditCostFor } from '../../../shared/utils/credits';
import {
  type ConsumerAccountProfile,
  type ConsumerCountry,
  defaultCurrencyForCountry
} from '../../../shared/utils/consumerAccount';
import { placeContextOf } from '../../../shared/utils/moneyAndPlace';
import {
  careerPathView,
  PATH_WEB_FIRST_ROUTES,
  routeKey,
  treeRoutePath
} from '../../../shared/utils/skills';
import type {
  CareerPathsResponse,
  CareerPathView,
  PathPays,
  PathRatingLabel,
  SocSkillsDoc,
  StoredCareerPathStep,
  StoredCareerPathTree,
  TreeRequirementReason
} from '../../../shared/utils/skills';
import { usAccountsActive } from '../../../shared/utils/usAccounts';
import { useAdminFirestore } from '../firebase';
import { getSocSkills } from '../skills';
import { CONSUMER_ACCOUNTS_COLLECTION } from './account';
import { balanceOf, creditSpendRefs, writeCreditSpend } from './credits';
import { typicalPaysFor } from './moneyAndPlace';
import { resolveWorkComparisonSalary } from './pay';

export const PATH_UNLOCKS_COLLECTION = 'path_unlocks';

type PathsAccount = Pick<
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
};

type Store = { db?: Firestore; now?: number };

const unlocksOf = (db: Firestore, uid: string): CollectionReference =>
  db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid).collection(PATH_UNLOCKS_COLLECTION);

const pathsError = (
  statusCode: number,
  statusMessage: string,
  reason: 'insufficient-credits' | 'email-verification-required' | 'paths-locked'
): Error => createError({ statusCode, statusMessage, data: { reason } });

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
const readUnlockState = async (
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

const freeUnlockDoc = (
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
 * `no_links`. Unlocked, it adds the whole tree, typical pay for the jobs the web draws first (the
 * strongest `PATH_WEB_FIRST_ROUTES` with no filters, and the chosen path) and the chosen path; the
 * page asks `getConsumerPathPays` for the rest as they come into view. A read failure throws, and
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
    userPayOf(account)
  ]);
  const unlocked = tree && state?.unlocked ? tree : null;
  const chosen = unlocked ? (state?.stored?.chosenPath ?? null) : null;
  const priced = [
    ...stored.free.flatMap((path) => path.steps.map((step) => step.soc)),
    ...(unlocked?.r.slice(0, PATH_WEB_FIRST_ROUTES).flatMap((route) => route.s) ?? []),
    ...(chosen?.steps.map((step) => step.soc) ?? [])
  ];
  const pays = await paysFor(account, [...new Set(priced)]);
  const requirementsOf = requirementsIn(tree);
  const base = {
    status: 'ready' as const,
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
    pays,
    chosenPath: chosen ? careerPathView(chosen, pays, userPay, requirementsOf) : null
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
 * free; anything else spends `creditCostFor('define_your_path')` through the shared ledger code, or
 * a 402 with nothing written. `spendId` is made once before the transaction, as every spend's is.
 */
export const unlockConsumerPaths = async (
  account: PathsAccount,
  spendId: string,
  { db = useAdminFirestore(), now = Date.now() }: Store = {}
): Promise<UnlockPathsResult> => {
  const { own, tree } = await requireOwnTree(account);
  const at = new Date(now).toISOString();
  const refs = creditSpendRefs(db, account.uid, spendId);
  const { creditsBalance, alreadyUnlocked } = await db.runTransaction(async (transaction) => {
    // every read before any write
    const [accountSnap, ledger, state] = await Promise.all([
      transaction.get(refs.account),
      transaction.get(refs.ledger),
      readUnlockState(db, account.uid, own.soc, transaction)
    ]);
    if (!accountSnap.exists) {
      throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
    }
    const balance = balanceOf(accountSnap.data());
    if (state.stored) {
      return { creditsBalance: balance, alreadyUnlocked: true };
    }
    if (state.from) {
      transaction.create(state.ref, freeUnlockDoc(account, own.soc, tree, state.from, at, null));
      return { creditsBalance: balance, alreadyUnlocked: false };
    }
    const balanceAfter = writeCreditSpend(
      transaction,
      refs,
      { account: accountSnap, ledger },
      {
        toolId: 'define_your_path',
        depth: null,
        cost: creditCostFor('define_your_path'),
        targetId: own.soc,
        targetName: own.title,
        at
      }
    );
    if (balanceAfter === null) {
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
    return { creditsBalance: balanceAfter, alreadyUnlocked: false };
  });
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
    const state = await readUnlockState(db, account.uid, own.soc, transaction);
    if (state.stored) {
      transaction.update(state.ref, { chosenPath: chosen });
    } else if (state.from) {
      // nothing to clear on a tree with no doc yet
      if (chosen) {
        transaction.create(
          state.ref,
          freeUnlockDoc(account, own.soc, tree, state.from, at, chosen)
        );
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
