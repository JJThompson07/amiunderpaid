/**
 * Salary history and the "Update your salary" nudge (openspec dashboard-history, design §1–§2):
 * what `GET/POST /api/account/salary-history` and `POST /api/account/salary-nudge/dismiss` do.
 * Each runs in one transaction, so an account that saved a salary before 4b gets its first entry
 * exactly once, whichever of them it reaches first.
 */
import type { DocumentReference, Firestore, Transaction } from 'firebase-admin/firestore';
import { CONSUMER_ACCOUNTS_COLLECTION, toProfile } from './account';
import {
  dismissalOrNull,
  latestEntryOf,
  readSalaryState,
  storedSalaryOf,
  writeSalaryEntries
} from './salaryHistoryStore';
import type { SalaryState } from './salaryHistoryStore';
import {
  dismissalFor,
  evaluateSalaryNudge,
  type PreviousSalaryRequest,
  type SalaryHistoryResponse,
  type SalaryHistoryWriteRequest,
  type SalaryHistoryWriteResponse,
  type SalaryNudgeDismissResponse
} from '../../../shared/utils/salaryHistory';
import type { ConsumerAccountProfile } from '../../../shared/utils/consumerAccount';
import { useAdminFirestore } from '../firebase';

type Options = { db?: Firestore; now?: number };

const notFound = (): Error => createError({ statusCode: 404, statusMessage: 'Account not found.' });

/** The user's salary history, newest first, and their nudge dismissal. */
export const getSalaryHistory = async (
  uid: string,
  { db = useAdminFirestore(), now = Date.now() }: Options = {}
): Promise<SalaryHistoryResponse> => {
  const ref = db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid);
  return db.runTransaction(async (transaction) => {
    const state = await readSalaryState(transaction, ref);
    if (!state.exists) {
      throw notFound();
    }
    const at = new Date(now).toISOString();
    const { entries, accountFields } = writeSalaryEntries(transaction, ref, state, {
      at,
      now: new Date(now)
    });
    if (Object.keys(accountFields).length > 0) {
      transaction.update(ref, accountFields);
    }
    return { entries, dismissal: dismissalOrNull(state.account.salaryNudgeDismissed) };
  });
};

/**
 * Save a salary from the nudge, or confirm it hasn't changed: a dated entry either way ("nudge"
 * for a new figure, "unchanged" for the same one), which restarts the yearly clock and ends any
 * dismissal. 400 when there's no salary to confirm.
 */
export const recordSalaryFromNudge = async (
  uid: string,
  request: SalaryHistoryWriteRequest,
  { db = useAdminFirestore(), now = Date.now() }: Options = {}
): Promise<SalaryHistoryWriteResponse> => {
  const ref = db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid);
  return db.runTransaction(async (transaction) => {
    const state = await readSalaryState(transaction, ref);
    if (!state.exists) {
      throw notFound();
    }
    const current = storedSalaryOf(state.account);
    if (request.action === 'previous') {
      return recordPrevious(uid, transaction, ref, state, request, now);
    }
    const amount = request.action === 'save' ? request.salary : current;
    if (amount === null) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Enter a valid annual salary.',
        data: { reason: 'no-salary' }
      });
    }
    const at = new Date(now).toISOString();
    const { entries, accountFields } = writeSalaryEntries(transaction, ref, state, {
      at,
      now: new Date(now),
      entry: { amount, source: amount === current ? 'unchanged' : 'nudge' }
    });
    const write = { salary: amount, updatedAt: at, salaryNudgeDismissed: null, ...accountFields };
    transaction.update(ref, write);
    const profile: ConsumerAccountProfile = toProfile(uid, { ...state.account, ...write });
    return { profile, entries, dismissal: null };
  });
};

/**
 * An earlier salary for "Your pay vs prices" (openspec money-and-place): a `'previous'` entry
 * dated the 1st of its month, with no role. It must be before the newest entry's month, and it
 * never changes the saved salary, the yearly clock or a dismissal. 400 with no salary to put it
 * before, or a month that isn't earlier.
 */
const recordPrevious = (
  uid: string,
  transaction: Transaction,
  ref: DocumentReference,
  state: SalaryState,
  request: PreviousSalaryRequest,
  now: number
): SalaryHistoryWriteResponse => {
  const at = new Date(now).toISOString();
  const latest = latestEntryOf(state, at, new Date(now));
  if (!latest) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Enter a valid annual salary.',
      data: { reason: 'no-salary' }
    });
  }
  if (request.month >= latest.date.slice(0, 7)) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Choose a month before your current salary.',
      data: { reason: 'previous-not-earlier' }
    });
  }
  const { entries, accountFields } = writeSalaryEntries(transaction, ref, state, {
    at,
    now: new Date(now),
    entry: {
      amount: request.salary,
      source: 'previous',
      date: `${request.month}-01T00:00:00.000Z`,
      roleTitle: null
    }
  });
  transaction.update(ref, accountFields);
  return {
    profile: toProfile(uid, state.account),
    entries,
    dismissal: dismissalOrNull(state.account.salaryNudgeDismissed)
  };
};

/**
 * Dismiss the nudge that's due now, worked out here rather than taken from the request, so it
 * shows again on the next trigger. When nothing is due, the stored dismissal is returned as it is.
 */
export const dismissSalaryNudge = async (
  uid: string,
  { db = useAdminFirestore(), now = Date.now() }: Options = {}
): Promise<SalaryNudgeDismissResponse> => {
  const ref = db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid);
  return db.runTransaction(async (transaction) => {
    const state = await readSalaryState(transaction, ref);
    if (!state.exists) {
      throw notFound();
    }
    const at = new Date(now).toISOString();
    const { entries, accountFields } = writeSalaryEntries(transaction, ref, state, {
      at,
      now: new Date(now)
    });
    const stored = dismissalOrNull(state.account.salaryNudgeDismissed);
    const nudge = evaluateSalaryNudge({
      latestEntry: entries[0] ?? null,
      latestProfile: state.latestProfile,
      now: new Date(now),
      dismissal: stored
    });
    const dismissal = nudge.due ? dismissalFor(nudge, at) : stored;
    const write = { ...accountFields, ...(nudge.due ? { salaryNudgeDismissed: dismissal } : {}) };
    if (Object.keys(write).length > 0) {
      transaction.update(ref, write);
    }
    return { dismissal };
  });
};
