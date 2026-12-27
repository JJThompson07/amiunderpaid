/**
 * Salary history and the "Update your salary" nudge (openspec dashboard-history, design §1–§2):
 * what `GET/POST /api/account/salary-history` and `POST /api/account/salary-nudge/dismiss` do.
 * Each runs in one transaction, so an account that saved a salary before 4b gets its first entry
 * exactly once, whichever of them it reaches first.
 */
import type { DocumentReference, Firestore, Transaction } from 'firebase-admin/firestore';
import { CONSUMER_ACCOUNTS_COLLECTION, historyCurrencyFields, toProfile } from './account';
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
  type SalaryHistoryEntry,
  type SalaryHistoryEntryView,
  type SalaryHistoryResponse,
  type SalaryHistoryWriteRequest,
  type SalaryHistoryWriteResponse,
  type SalaryNudgeDismissResponse
} from '../../../shared/utils/salaryHistory';
import type {
  ConsumerAccountProfile,
  ConsumerCurrency
} from '../../../shared/utils/consumerAccount';
import { homeCurrencyOf } from '../../../shared/utils/consumerAccount';
import { convertCurrency } from '../../../shared/utils/exchangeRate';
import type { RateUsed } from '../../../shared/utils/exchangeRate';
import { getExchangeRateForDate, getLatestExchangeRate } from '../exchangeRates';
import { useAdminFirestore } from '../firebase';

type Options = { db?: Firestore; now?: number };

/**
 * Each entry in the home currency (openspec us-accounts-profile): as saved when it's in that
 * currency; the confirmed home figure it was saved with when that's for this currency; otherwise
 * converted at the ECB-derived rate on the day it was saved. Run after the transaction, so a rate
 * lookup never holds one open; a pounds-only history looks nothing up.
 */
export const viewEntries = async (
  entries: SalaryHistoryEntry[],
  homeCurrency: ConsumerCurrency,
  rateFor: (date: string) => Promise<RateUsed> = getExchangeRateForDate
): Promise<SalaryHistoryEntryView[]> =>
  Promise.all(
    entries.map(async (entry): Promise<SalaryHistoryEntryView> => {
      const currency = entry.currency ?? 'GBP';
      if (currency === homeCurrency) {
        return { ...entry, homeAmount: entry.amount, converted: false, rateUsed: null };
      }
      if (
        entry.homeCurrency === homeCurrency &&
        entry.homeAmount !== undefined &&
        entry.fxUsdPerGbp !== undefined &&
        entry.fxRateDate !== undefined
      ) {
        return {
          ...entry,
          homeAmount: entry.homeAmount,
          converted: true,
          rateUsed: { usdPerGbp: entry.fxUsdPerGbp, date: entry.fxRateDate }
        };
      }
      const rate = await rateFor(entry.date.slice(0, 10));
      return {
        ...entry,
        homeAmount: Math.round(
          convertCurrency(entry.amount, currency, homeCurrency, rate.usdPerGbp)
        ),
        converted: true,
        rateUsed: { usdPerGbp: rate.usdPerGbp, date: rate.date }
      };
    })
  );

const notFound = (): Error => createError({ statusCode: 404, statusMessage: 'Account not found.' });

/** The user's salary history, newest first, and their nudge dismissal. */
export const getSalaryHistory = async (
  uid: string,
  { db = useAdminFirestore(), now = Date.now() }: Options = {}
): Promise<SalaryHistoryResponse> => {
  const ref = db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid);
  const read = await db.runTransaction(async (transaction) => {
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
    return {
      entries,
      homeCurrency: homeCurrencyOf(toProfile(uid, state.account)),
      dismissal: dismissalOrNull(state.account.salaryNudgeDismissed)
    };
  });
  return { ...read, entries: await viewEntries(read.entries, read.homeCurrency) };
};

/**
 * Save a salary from the nudge, or confirm it hasn't changed: a dated entry either way ("nudge"
 * for a new figure, "unchanged" for the same one), which restarts the yearly clock and ends any
 * dismissal. 400 when there's no salary to confirm.
 *
 * The figure is what they're paid, in the account's pay currency (openspec us-accounts-profile).
 * Paid in another currency than the home one, a new figure needs the gross the user confirmed in
 * the home currency (400 `salary-confirmation-required` without it); today's ECB-derived rate is
 * kept beside it as the figure that was offered. "It hasn't changed" keeps the confirmed gross.
 */
export const recordSalaryFromNudge = async (
  uid: string,
  request: SalaryHistoryWriteRequest,
  { db = useAdminFirestore(), now = Date.now() }: Options = {}
): Promise<SalaryHistoryWriteResponse> => {
  const ref = db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid);
  // fetched before the transaction, never inside it, and only for a confirmed conversion
  const rate =
    request.action === 'save' && request.confirmHomeSalary !== undefined
      ? await getLatestExchangeRate()
      : null;
  const result = await db.runTransaction(async (transaction) => {
    const state = await readSalaryState(transaction, ref);
    if (!state.exists) {
      throw notFound();
    }
    if (request.action === 'previous') {
      return recordPrevious(uid, transaction, ref, state, request, now);
    }
    const existing = toProfile(uid, state.account);
    const current = existing.paidSalary ?? storedSalaryOf(state.account);
    const amount = request.action === 'save' ? request.salary : current;
    if (amount === null) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Enter a valid annual salary.',
        data: { reason: 'no-salary' }
      });
    }
    const homeCurrency = homeCurrencyOf(existing);
    let pay: Record<string, unknown>;
    if (existing.payCurrency === homeCurrency) {
      // an account with only pounds ever saved keeps its old shape
      pay =
        state.account.payCurrency === undefined || state.account.payCurrency === null
          ? { salary: amount }
          : { salary: amount, paidSalary: amount };
    } else if (request.action === 'unchanged') {
      // the same figure, so the confirmed gross and its rate stay as they are
      pay = {};
    } else if (request.confirmHomeSalary === undefined || !rate) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Confirm your gross pay where you live.',
        data: { reason: 'salary-confirmation-required' }
      });
    } else {
      pay = {
        paidSalary: amount,
        salary: request.confirmHomeSalary,
        salaryConversion: {
          usdPerGbp: rate.usdPerGbp,
          rateDate: rate.date,
          calculatedAmount: Math.round(
            convertCurrency(amount, existing.payCurrency, homeCurrency, rate.usdPerGbp)
          )
        }
      };
    }
    const at = new Date(now).toISOString();
    const { entries, accountFields } = writeSalaryEntries(transaction, ref, state, {
      at,
      now: new Date(now),
      entry: {
        amount,
        source: amount === current ? 'unchanged' : 'nudge',
        ...historyCurrencyFields(toProfile(uid, { ...state.account, ...pay }))
      }
    });
    const write = { ...pay, updatedAt: at, salaryNudgeDismissed: null, ...accountFields };
    transaction.update(ref, write);
    const profile: ConsumerAccountProfile = toProfile(uid, { ...state.account, ...write });
    return { profile, entries, dismissal: null };
  });
  const homeCurrency = homeCurrencyOf(result.profile);
  return { ...result, homeCurrency, entries: await viewEntries(result.entries, homeCurrency) };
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
): Omit<SalaryHistoryWriteResponse, 'entries' | 'homeCurrency'> & {
  entries: SalaryHistoryEntry[];
} => {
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
      roleTitle: null,
      // an earlier gross, in the home currency it's compared in (openspec us-accounts-profile)
      ...previousCurrency(toProfile(uid, state.account))
    }
  });
  transaction.update(ref, accountFields);
  return {
    profile: toProfile(uid, state.account),
    entries,
    dismissal: dismissalOrNull(state.account.salaryNudgeDismissed)
  };
};

const previousCurrency = (profile: ConsumerAccountProfile): { currency?: ConsumerCurrency } => {
  const currency = homeCurrencyOf(profile);
  return currency === 'GBP' ? {} : { currency };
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
