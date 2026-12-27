/**
 * The salary history store (openspec dashboard-history, design §1): dated entries under
 * `consumer_accounts/{uid}/salary_history`, written only inside a transaction that has already
 * read the account, its history and its career profile versions. Kept apart from `account.ts`,
 * which records salary changes through it, so neither imports the other.
 */
import type { DocumentReference, Transaction } from 'firebase-admin/firestore';
import {
  currentRoleTitleOf,
  SALARY_HISTORY_BACKFILL_ID,
  SALARY_HISTORY_MAX_KEEP,
  SALARY_HISTORY_SOURCES,
  type SalaryHistoryEntry,
  type SalaryHistorySource,
  type SalaryNudgeDismissal,
  sortSalaryEntries
} from '../../../shared/utils/salaryHistory';
import type { ConfirmedCvProfile } from '../../../shared/utils/cvConfirm';
import { normalizeConfirmedCvProfile } from '../../../shared/utils/cvConfirm';
import { isCurrency } from '../../../shared/utils/exchangeRate';

export const SALARY_HISTORY_COLLECTION = 'salary_history';
// the career profile chain (server/utils/cv/versions.ts), read here for the current role only
const CV_VERSIONS_COLLECTION = 'cv_versions';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A stored entry, or null when it's damaged. */
export const entryOrNull = (id: string, data: unknown): SalaryHistoryEntry | null => {
  if (!isRecord(data)) {
    return null;
  }
  const { amount, date, source, roleTitle } = data;
  if (
    typeof amount !== 'number' ||
    !Number.isInteger(amount) ||
    amount <= 0 ||
    typeof date !== 'string' ||
    Number.isNaN(Date.parse(date)) ||
    !SALARY_HISTORY_SOURCES.includes(source as SalaryHistorySource)
  ) {
    return null;
  }
  return {
    id,
    amount,
    date,
    source: source as SalaryHistorySource,
    roleTitle: typeof roleTitle === 'string' && roleTitle.trim() ? roleTitle : null,
    ...currencyFieldsOf(data)
  };
};

const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

/**
 * An entry's currency, and its cross-currency details when all of them are sound (openspec
 * us-accounts-profile). An entry from before 10a has none: it's pounds.
 */
const currencyFieldsOf = (
  data: Record<string, unknown>
): Pick<
  SalaryHistoryEntry,
  'currency' | 'homeAmount' | 'homeCurrency' | 'fxUsdPerGbp' | 'fxRateDate'
> => {
  if (!isCurrency(data.currency)) {
    return {};
  }
  const { homeAmount, homeCurrency, fxUsdPerGbp, fxRateDate } = data;
  const converted =
    positive(homeAmount) &&
    isCurrency(homeCurrency) &&
    homeCurrency !== data.currency &&
    positive(fxUsdPerGbp) &&
    typeof fxRateDate === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(fxRateDate);
  return converted
    ? { currency: data.currency, homeAmount, homeCurrency, fxUsdPerGbp, fxRateDate }
    : { currency: data.currency };
};

/** A stored dismissal, or null when unset or damaged. */
export const dismissalOrNull = (value: unknown): SalaryNudgeDismissal | null => {
  if (!isRecord(value)) {
    return null;
  }
  const { reason, roleTitle, lastEntryDate, yearCycle, dismissedAt } = value;
  if (
    (reason !== 'role' && reason !== 'year') ||
    (roleTitle !== null && typeof roleTitle !== 'string') ||
    typeof lastEntryDate !== 'string' ||
    !Number.isInteger(yearCycle) ||
    typeof dismissedAt !== 'string'
  ) {
    return null;
  }
  return { reason, roleTitle, lastEntryDate, yearCycle: yearCycle as number, dismissedAt };
};

/** Everything a salary write needs, read at the start of its transaction. */
export type SalaryState = {
  exists: boolean;
  account: Record<string, unknown>;
  /** Newest first. */
  entries: SalaryHistoryEntry[];
  /** Refs of every stored entry doc, damaged ones included, for pruning. */
  entryRefs: Map<string, DocumentReference>;
  latestProfile: ConfirmedCvProfile | null;
};

/** The latest readable career profile: the highest version number whose profile parses. */
const latestProfileOf = (
  docs: { id: string; data: () => unknown }[]
): ConfirmedCvProfile | null => {
  const readable = docs
    .map((doc) => {
      const data = doc.data();
      const version =
        isRecord(data) && Number.isInteger(data.version) ? (data.version as number) : 0;
      const profile = isRecord(data) ? normalizeConfirmedCvProfile(data.profile) : null;
      return { version, profile };
    })
    .filter(
      (item): item is { version: number; profile: ConfirmedCvProfile } => item.profile !== null
    )
    .sort((a, b) => b.version - a.version);
  return readable[0]?.profile ?? null;
};

/** Read the account, its salary history and its career profile versions in a transaction. */
export const readSalaryState = async (
  transaction: Transaction,
  accountRef: DocumentReference
): Promise<SalaryState> => {
  const [account, history, versions] = await Promise.all([
    transaction.get(accountRef),
    transaction.get(accountRef.collection(SALARY_HISTORY_COLLECTION)),
    transaction.get(accountRef.collection(CV_VERSIONS_COLLECTION))
  ]);
  const entryRefs = new Map(history.docs.map((doc) => [doc.id, doc.ref]));
  const entries = sortSalaryEntries(
    history.docs
      .map((doc) => entryOrNull(doc.id, doc.data()))
      .filter((entry): entry is SalaryHistoryEntry => entry !== null)
  );
  return {
    exists: account.exists,
    account: (account.data() ?? {}) as Record<string, unknown>,
    entries,
    entryRefs,
    latestProfile: latestProfileOf(versions.docs)
  };
};

/** The saved salary, when there is one. */
export const storedSalaryOf = (account: Record<string, unknown>): number | null =>
  typeof account.salary === 'number' && account.salary > 0 ? account.salary : null;

/**
 * The one entry for an account that saved a salary before 4b: its current salary, dated when the
 * account was created. Due only while the account has never been marked and holds no entry at
 * all, so it can't run twice; it's written with `create` under a fixed id, which also fails a
 * second writer that raced past the check.
 */
const backfillEntryFor = (state: SalaryState, at: string, now: Date): SalaryHistoryEntry | null => {
  const salary = storedSalaryOf(state.account);
  if (state.account.salaryHistoryBackfilledAt || salary === null || state.entryRefs.size > 0) {
    return null;
  }
  const created = state.account.createdAt;
  return {
    id: SALARY_HISTORY_BACKFILL_ID,
    amount: salary,
    date: typeof created === 'string' && !Number.isNaN(Date.parse(created)) ? created : at,
    source: 'backfill',
    roleTitle: currentRoleTitleOf(state.latestProfile, now)
  };
};

/**
 * The newest entry once any due backfill is counted (openspec money-and-place): an earlier salary
 * must be dated before it.
 */
export const latestEntryOf = (
  state: SalaryState,
  at: string,
  now: Date
): SalaryHistoryEntry | null => backfillEntryFor(state, at, now) ?? state.entries[0] ?? null;

const stored = ({
  amount,
  date,
  source,
  roleTitle,
  ...rest
}: SalaryHistoryEntry): Record<string, unknown> => {
  const { id: _, ...currencyFields } = rest;
  // undefined fields stay out: Firestore refuses them, and a pounds entry needs none
  return {
    amount,
    date,
    source,
    roleTitle,
    ...Object.fromEntries(Object.entries(currencyFields).filter(([, value]) => value !== undefined))
  };
};

/**
 * Queue the history writes of one salary transaction: the backfill when due, then `entry` when
 * given, pruning past the cap. Returns the entries after it, newest first, and the account
 * fields to update with them (the caller makes the single account write).
 */
export const writeSalaryEntries = (
  transaction: Transaction,
  accountRef: DocumentReference,
  state: SalaryState,
  {
    at,
    now,
    entry
  }: {
    at: string;
    now: Date;
    /**
     * The entry to add, dated `at` with the current role unless given: an earlier salary
     * (openspec money-and-place) brings its own date and no role.
     */
    entry?: Omit<SalaryHistoryEntry, 'id' | 'date' | 'roleTitle'> &
      Partial<Pick<SalaryHistoryEntry, 'date' | 'roleTitle'>>;
  }
): { entries: SalaryHistoryEntry[]; accountFields: Record<string, unknown> } => {
  const history = accountRef.collection(SALARY_HISTORY_COLLECTION);
  let entries = state.entries;
  const accountFields: Record<string, unknown> = {};
  const backfill = backfillEntryFor(state, at, now);
  if (backfill) {
    transaction.create(history.doc(SALARY_HISTORY_BACKFILL_ID), stored(backfill));
    entries = [backfill];
  }
  if (entry) {
    const ref = history.doc();
    const added: SalaryHistoryEntry = {
      ...entry,
      amount: entry.amount,
      source: entry.source,
      id: ref.id,
      date: entry.date ?? at,
      roleTitle:
        entry.roleTitle === undefined
          ? currentRoleTitleOf(state.latestProfile, now)
          : entry.roleTitle
    };
    entries = sortSalaryEntries([added, ...entries]);
    // an earlier salary on a full history would be the oldest, pruned at once: don't write it
    if (entries.indexOf(added) < SALARY_HISTORY_MAX_KEEP) {
      transaction.create(ref, stored(added));
    }
  }
  if (!backfill && !entry) {
    // a plain read writes nothing, damaged docs included
    return { entries, accountFields };
  }
  accountFields.salaryHistoryBackfilledAt = state.account.salaryHistoryBackfilledAt ?? at;
  const kept = entries.slice(0, SALARY_HISTORY_MAX_KEEP);
  const keptIds = new Set(kept.map((item) => item.id));
  // damaged docs and the oldest past the cap go; a new doc's ref isn't in `entryRefs` yet
  for (const [id, ref] of state.entryRefs) {
    if (!keptIds.has(id)) {
      transaction.delete(ref);
    }
  }
  return { entries: kept, accountFields };
};
