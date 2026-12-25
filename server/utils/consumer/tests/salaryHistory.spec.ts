import { describe, expect, it, vi } from 'vitest';
import { type ConfirmedRole, emptyConfirmedProfile } from '../../../../shared/utils/cvConfirm';
import type { Firestore } from 'firebase-admin/firestore';

vi.mock('firebase-admin/auth', () => ({ getAuth: (): object => ({}) }));
vi.mock('../../api/rateLimit', () => ({ checkRateLimit: vi.fn() }));
vi.mock('../../clientIp', () => ({ getClientIP: (): string => '1.2.3.4' }));
vi.mock('../../firebase', () => ({ useAdminFirestore: (): never => undefined as never }));
vi.stubGlobal('createError', (err: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(err.statusMessage), err)
);

const { dismissSalaryNudge, getSalaryHistory, recordSalaryFromNudge } =
  await import('../salaryHistory');

const NOW = Date.UTC(2026, 11, 22, 10);
const AT = new Date(NOW).toISOString();
const CREATED = '2025-03-01T10:00:00.000Z';
const ACCOUNT = 'consumer_accounts';
const HISTORY = 'consumer_accounts/u1/salary_history';
const VERSIONS = 'consumer_accounts/u1/cv_versions';

const role = (title: string, start: string, end: string): ConfirmedRole => ({
  title,
  employer: null,
  start,
  end,
  partTime: false,
  responsibilities: [],
  achievements: [],
  socCode: null,
  matchedRole: null
});
const profileWith = (...roles: ConfirmedRole[]): object => ({ ...emptyConfirmedProfile(), roles });

type Docs = Record<string, Record<string, unknown>>;
type Store = Record<string, Docs>;

// an in-memory Firestore with nested collections keyed by path and transactions whose writes
// apply once the callback returns; `create` fails on an existing doc, as Firestore's does
const fakeDb = (store: Store): { db: Firestore; store: Store; transactions: number } => {
  const state = { ids: 0, transactions: 0 };
  type DocRef = {
    id: string;
    parent: string;
    collection: (name: string) => CollRef;
    get: () => object;
  };
  type CollRef = { path: string; doc: (id?: string) => DocRef; get: () => object };
  const collection = (path: string): CollRef => {
    const doc = (id: string): DocRef => ({
      id,
      parent: path,
      collection: (name) => collection(`${path}/${id}/${name}`),
      get: () => ({
        exists: store[path]?.[id] !== undefined,
        data: (): unknown => store[path]?.[id]
      })
    });
    return {
      path,
      doc: (id) => doc(id ?? `auto${(state.ids += 1)}`),
      get: () => ({
        docs: Object.entries(store[path] ?? {}).map(([id, data]) => ({
          id,
          ref: doc(id),
          data: (): unknown => data
        }))
      })
    };
  };
  const put = (ref: DocRef, data: Record<string, unknown> | undefined): void => {
    const docs = { ...store[ref.parent] };
    if (data === undefined) {
      Reflect.deleteProperty(docs, ref.id);
    } else {
      docs[ref.id] = data;
    }
    store[ref.parent] = docs;
  };
  const db = {
    collection,
    runTransaction: async <T>(fn: (transaction: object) => Promise<T>): Promise<T> => {
      state.transactions += 1;
      const writes: (() => void)[] = [];
      const result = await fn({
        get: async (ref: DocRef | CollRef) => ref.get(),
        create: (ref: DocRef, data: Record<string, unknown>) =>
          writes.push(() => {
            if (store[ref.parent]?.[ref.id] !== undefined) {
              throw new Error('already exists');
            }
            put(ref, data);
          }),
        update: (ref: DocRef, data: Record<string, unknown>) =>
          writes.push(() => put(ref, { ...store[ref.parent]?.[ref.id], ...data })),
        delete: (ref: DocRef) => writes.push(() => put(ref, undefined))
      });
      writes.forEach((write) => write());
      return result;
    }
  } as unknown as Firestore;
  return {
    db,
    store,
    get transactions(): number {
      return state.transactions;
    }
  };
};

const entry = (
  amount: number,
  date: string,
  source = 'settings',
  roleTitle: string | null = null
): Record<string, unknown> => ({
  amount,
  date,
  source,
  roleTitle
});

describe('getSalaryHistory', () => {
  it('answers 404 with no account', async () => {
    const { db } = fakeDb({});
    await expect(getSalaryHistory('u1', { db, now: NOW })).rejects.toMatchObject({
      statusCode: 404
    });
  });

  it('returns entries newest first with the stored dismissal, writing nothing', async () => {
    const dismissal = {
      reason: 'year',
      roleTitle: null,
      lastEntryDate: '2025-11-01T00:00:00.000Z',
      yearCycle: 1,
      dismissedAt: AT
    };
    const fake = fakeDb({
      [ACCOUNT]: {
        u1: {
          salary: 58000,
          createdAt: CREATED,
          salaryHistoryBackfilledAt: CREATED,
          salaryNudgeDismissed: dismissal
        }
      },
      [HISTORY]: {
        a: entry(54000, CREATED, 'backfill'),
        b: entry(58000, '2025-11-01T00:00:00.000Z', 'settings', 'Lead')
      }
    });
    const before = JSON.stringify(fake.store);
    await expect(getSalaryHistory('u1', { db: fake.db, now: NOW })).resolves.toEqual({
      entries: [
        {
          id: 'b',
          amount: 58000,
          date: '2025-11-01T00:00:00.000Z',
          source: 'settings',
          roleTitle: 'Lead'
        },
        { id: 'a', amount: 54000, date: CREATED, source: 'backfill', roleTitle: null }
      ],
      dismissal
    });
    expect(JSON.stringify(fake.store)).toBe(before);
  });

  it('backfills an older salary once, dated when the account was created', async () => {
    const fake = fakeDb({
      [ACCOUNT]: {
        u1: { salary: 54000, createdAt: CREATED, salaryNudgeDismissed: { broken: true } }
      },
      [VERSIONS]: {
        '1': { version: 1, profile: profileWith(role('Senior', '2021-07', 'present')) },
        '2': { version: 2, profile: profileWith(role('Lead', '2026-11', 'present')) },
        '3': { version: 3, profile: 'damaged' }
      }
    });
    const first = await getSalaryHistory('u1', { db: fake.db, now: NOW });
    expect(first).toEqual({
      entries: [
        { id: 'backfill', amount: 54000, date: CREATED, source: 'backfill', roleTitle: 'Lead' }
      ],
      dismissal: null
    });
    expect(fake.store[ACCOUNT]?.u1?.salaryHistoryBackfilledAt).toBe(AT);
    await expect(getSalaryHistory('u1', { db: fake.db, now: NOW + 1000 })).resolves.toEqual(first);
    expect(Object.keys(fake.store[HISTORY] ?? {})).toEqual(['backfill']);
    expect(fake.store[ACCOUNT]?.u1?.salaryHistoryBackfilledAt).toBe(AT);
  });

  it('dates the backfill today when the creation date is missing or damaged', async () => {
    const fake = fakeDb({ [ACCOUNT]: { u1: { salary: 54000, createdAt: 'nope' } } });
    const { entries } = await getSalaryHistory('u1', { db: fake.db, now: NOW });
    expect(entries[0]).toMatchObject({ date: AT, roleTitle: null });
  });

  it('never backfills with no salary, or once the account is marked', async () => {
    const fake = fakeDb({
      [ACCOUNT]: {
        u1: { salary: null, createdAt: CREATED },
        u2: { salary: 54000, createdAt: CREATED, salaryHistoryBackfilledAt: CREATED }
      }
    });
    await expect(getSalaryHistory('u1', { db: fake.db, now: NOW })).resolves.toEqual({
      entries: [],
      dismissal: null
    });
    await expect(getSalaryHistory('u2', { db: fake.db, now: NOW })).resolves.toEqual({
      entries: [],
      dismissal: null
    });
    expect(fake.store[HISTORY]).toBeUndefined();
  });

  it('lets a second writer that raced past the check fail rather than add another backfill', async () => {
    const fake = fakeDb({ [ACCOUNT]: { u1: { salary: 54000, createdAt: CREATED } } });
    // the other writer's backfill lands between this one's read and its write
    const original = fake.db.runTransaction.bind(fake.db);
    (fake.db as unknown as { runTransaction: unknown }).runTransaction = (
      fn: (t: object) => Promise<unknown>
    ): Promise<unknown> =>
      original(async (transaction) => {
        const result = await fn(transaction);
        fake.store[HISTORY] = {
          backfill: entry(54000, CREATED, 'backfill')
        };
        return result;
      });
    await expect(getSalaryHistory('u1', { db: fake.db, now: NOW })).rejects.toThrow(
      'already exists'
    );
  });

  it('drops damaged entries from the answer and deletes them on the next write', async () => {
    const fake = fakeDb({
      [ACCOUNT]: { u1: { salary: 54000, createdAt: CREATED, salaryHistoryBackfilledAt: CREATED } },
      [HISTORY]: {
        good: entry(54000, CREATED),
        zero: entry(0, CREATED),
        badDate: entry(1, 'nope'),
        badSource: entry(1, CREATED, 'guess'),
        notObject: 'x' as unknown as Record<string, unknown>,
        blankRole: entry(2, CREATED, 'settings', '  ')
      }
    });
    const { entries } = await getSalaryHistory('u1', { db: fake.db, now: NOW });
    expect(entries.map((item) => [item.id, item.roleTitle])).toEqual([
      ['good', null],
      ['blankRole', null]
    ]);
    expect(Object.keys(fake.store[HISTORY] ?? {})).toContain('zero');
    await recordSalaryFromNudge('u1', { action: 'unchanged' }, { db: fake.db, now: NOW });
    expect(Object.keys(fake.store[HISTORY] ?? {}).sort()).toEqual(['auto1', 'blankRole', 'good']);
  });
});

describe('recordSalaryFromNudge', () => {
  const base = (): Store => ({
    [ACCOUNT]: {
      u1: {
        displayName: 'Sam',
        salary: 54000,
        createdAt: CREATED,
        updatedAt: CREATED,
        salaryHistoryBackfilledAt: CREATED,
        salaryNudgeDismissed: { reason: 'year' }
      }
    },
    [HISTORY]: { h1: entry(54000, CREATED, 'onboarding') },
    [VERSIONS]: { '1': { version: 1, profile: profileWith(role('Lead', '2026-11', 'present')) } }
  });

  it('saves a new salary as a nudge entry with the current role, ending the dismissal', async () => {
    const fake = fakeDb(base());
    const result = await recordSalaryFromNudge(
      'u1',
      { action: 'save', salary: 58000 },
      { db: fake.db, now: NOW }
    );
    expect(result.dismissal).toBeNull();
    expect(result.profile).toMatchObject({ uid: 'u1', salary: 58000, updatedAt: AT });
    expect(result.entries.map((item) => [item.amount, item.source, item.roleTitle])).toEqual([
      [58000, 'nudge', 'Lead'],
      [54000, 'onboarding', null]
    ]);
    expect(fake.store[ACCOUNT]?.u1).toMatchObject({
      salary: 58000,
      updatedAt: AT,
      salaryNudgeDismissed: null,
      salaryHistoryBackfilledAt: CREATED
    });
  });

  it('records the same figure, saved or confirmed, as unchanged', async () => {
    for (const request of [
      { action: 'save' as const, salary: 54000 },
      { action: 'unchanged' as const }
    ]) {
      const fake = fakeDb(base());
      const { entries } = await recordSalaryFromNudge('u1', request, { db: fake.db, now: NOW });
      expect(entries[0]).toMatchObject({ amount: 54000, source: 'unchanged', date: AT });
    }
  });

  it('backfills first for an account from before 4b', async () => {
    const store = base();
    store[ACCOUNT]!.u1 = { salary: 54000, createdAt: CREATED };
    store[HISTORY] = {};
    const fake = fakeDb(store);
    const { entries } = await recordSalaryFromNudge(
      'u1',
      { action: 'unchanged' },
      { db: fake.db, now: NOW }
    );
    expect(entries.map((item) => item.source)).toEqual(['unchanged', 'backfill']);
    expect(fake.store[ACCOUNT]?.u1?.salaryHistoryBackfilledAt).toBe(AT);
  });

  it('answers 400 when there is no salary to confirm, and 404 with no account', async () => {
    const store = base();
    store[ACCOUNT]!.u1!.salary = null;
    const fake = fakeDb(store);
    await expect(
      recordSalaryFromNudge('u1', { action: 'unchanged' }, { db: fake.db, now: NOW })
    ).rejects.toMatchObject({ statusCode: 400, data: { reason: 'no-salary' } });
    await expect(
      recordSalaryFromNudge('u9', { action: 'unchanged' }, { db: fake.db, now: NOW })
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('keeps the newest 100 entries', async () => {
    const store = base();
    store[HISTORY] = Object.fromEntries(
      Array.from({ length: 100 }, (_, index) => [
        `h${String(index).padStart(3, '0')}`,
        entry(50000 + index, new Date(Date.UTC(2020, 0, 1 + index)).toISOString())
      ])
    );
    const fake = fakeDb(store);
    const { entries } = await recordSalaryFromNudge(
      'u1',
      { action: 'save', salary: 60000 },
      { db: fake.db, now: NOW }
    );
    expect(entries).toHaveLength(100);
    expect(entries[0]?.amount).toBe(60000);
    expect(Object.keys(fake.store[HISTORY] ?? {})).toHaveLength(100);
    expect(fake.store[HISTORY]?.h000).toBeUndefined();
  });
});

describe('recordSalaryFromNudge: an earlier salary (openspec money-and-place)', () => {
  const dismissal = {
    reason: 'year',
    roleTitle: null,
    lastEntryDate: CREATED,
    yearCycle: 1,
    dismissedAt: '2026-06-01T00:00:00.000Z'
  };
  const base = (): Store => ({
    [ACCOUNT]: {
      u1: {
        salary: 58000,
        createdAt: CREATED,
        updatedAt: CREATED,
        salaryHistoryBackfilledAt: CREATED,
        salaryNudgeDismissed: dismissal
      }
    },
    [HISTORY]: { h1: entry(58000, '2026-03-10T09:00:00.000Z', 'settings') },
    [VERSIONS]: { '1': { version: 1, profile: profileWith(role('Lead', '2026-11', 'present')) } }
  });
  const previous = (
    salary: number,
    month: string
  ): { action: 'previous'; salary: number; month: string } => ({
    action: 'previous',
    salary,
    month
  });

  it('adds it dated the 1st of its month with no role, leaving salary and dismissal alone', async () => {
    const fake = fakeDb(base());
    const result = await recordSalaryFromNudge('u1', previous(55000, '2025-03'), {
      db: fake.db,
      now: NOW
    });
    expect(
      result.entries.map((item) => [item.amount, item.source, item.date, item.roleTitle])
    ).toEqual([
      [58000, 'settings', '2026-03-10T09:00:00.000Z', null],
      [55000, 'previous', '2025-03-01T00:00:00.000Z', null]
    ]);
    expect(result.dismissal).toEqual(dismissal);
    expect(result.profile).toMatchObject({ salary: 58000, updatedAt: CREATED });
    expect(fake.store[ACCOUNT]?.u1).toMatchObject({
      salary: 58000,
      updatedAt: CREATED,
      salaryNudgeDismissed: dismissal
    });
    expect(Object.values(fake.store[HISTORY] ?? {})).toContainEqual({
      amount: 55000,
      date: '2025-03-01T00:00:00.000Z',
      source: 'previous',
      roleTitle: null
    });
  });

  it('answers 400 for the same month as the newest entry, or later', async () => {
    for (const month of ['2026-03', '2026-04']) {
      const fake = fakeDb(base());
      await expect(
        recordSalaryFromNudge('u1', previous(55000, month), { db: fake.db, now: NOW })
      ).rejects.toMatchObject({ statusCode: 400, data: { reason: 'previous-not-earlier' } });
      expect(Object.keys(fake.store[HISTORY] ?? {})).toEqual(['h1']);
    }
  });

  it('answers 400 with no salary to put it before', async () => {
    const store = base();
    store[ACCOUNT]!.u1 = { createdAt: CREATED };
    store[HISTORY] = {};
    const fake = fakeDb(store);
    await expect(
      recordSalaryFromNudge('u1', previous(55000, '2025-03'), { db: fake.db, now: NOW })
    ).rejects.toMatchObject({ statusCode: 400, data: { reason: 'no-salary' } });
  });

  it('backfills first for an account from before 4b, and must be before the backfill', async () => {
    const store = base();
    store[ACCOUNT]!.u1 = { salary: 58000, createdAt: CREATED };
    store[HISTORY] = {};
    const fake = fakeDb(store);
    const { entries } = await recordSalaryFromNudge('u1', previous(52000, '2024-06'), {
      db: fake.db,
      now: NOW
    });
    expect(entries.map((item) => item.source)).toEqual(['backfill', 'previous']);
    expect(fake.store[ACCOUNT]?.u1?.salaryHistoryBackfilledAt).toBe(AT);

    const again = fakeDb({
      ...base(),
      [ACCOUNT]: { u1: { salary: 58000, createdAt: CREATED } },
      [HISTORY]: {}
    });
    await expect(
      recordSalaryFromNudge('u1', previous(52000, '2025-03'), { db: again.db, now: NOW })
    ).rejects.toMatchObject({ data: { reason: 'previous-not-earlier' } });
  });

  it('writes nothing new when the history is full and it would be the oldest', async () => {
    const store = base();
    store[HISTORY] = Object.fromEntries(
      Array.from({ length: 100 }, (_, index) => [
        `h${String(index).padStart(3, '0')}`,
        entry(50000 + index, new Date(Date.UTC(2020, 0, 1 + index)).toISOString())
      ])
    );
    const fake = fakeDb(store);
    const { entries } = await recordSalaryFromNudge('u1', previous(40000, '2019-01'), {
      db: fake.db,
      now: NOW
    });
    expect(entries).toHaveLength(100);
    expect(entries.some((item) => item.source === 'previous')).toBe(false);
    expect(Object.keys(fake.store[HISTORY] ?? {})).toHaveLength(100);
    expect(fake.store[HISTORY]?.h000).toBeDefined();
  });

  it('pushes out the oldest when the history is full and it is newer', async () => {
    const store = base();
    store[HISTORY] = Object.fromEntries(
      Array.from({ length: 100 }, (_, index) => [
        `h${String(index).padStart(3, '0')}`,
        entry(50000 + index, new Date(Date.UTC(2020, 0, 1 + index)).toISOString())
      ])
    );
    const fake = fakeDb(store);
    const { entries } = await recordSalaryFromNudge('u1', previous(40000, '2020-02'), {
      db: fake.db,
      now: NOW
    });
    expect(entries).toHaveLength(100);
    expect(entries.some((item) => item.source === 'previous')).toBe(true);
    expect(Object.keys(fake.store[HISTORY] ?? {})).toHaveLength(100);
    expect(fake.store[HISTORY]?.h000).toBeUndefined();
  });
});

describe('dismissSalaryNudge', () => {
  const store = (salaryDate: string, roleTitle: string | null, currentRole: string): Store => ({
    [ACCOUNT]: { u1: { salary: 54000, createdAt: CREATED, salaryHistoryBackfilledAt: CREATED } },
    [HISTORY]: { h1: entry(54000, salaryDate, 'settings', roleTitle) },
    [VERSIONS]: {
      '1': { version: 1, profile: profileWith(role(currentRole, '2026-11', 'present')) }
    }
  });

  it('stores a dismissal for the new-role nudge that is due now', async () => {
    const fake = fakeDb(store('2026-10-01T00:00:00.000Z', 'Senior', 'Lead'));
    const expected = {
      reason: 'role',
      roleTitle: 'lead',
      lastEntryDate: '2026-10-01T00:00:00.000Z',
      yearCycle: 0,
      dismissedAt: AT
    };
    await expect(dismissSalaryNudge('u1', { db: fake.db, now: NOW })).resolves.toEqual({
      dismissal: expected
    });
    expect(fake.store[ACCOUNT]?.u1?.salaryNudgeDismissed).toEqual(expected);
    // dismissing again changes nothing: the nudge is no longer due
    await expect(dismissSalaryNudge('u1', { db: fake.db, now: NOW + 1000 })).resolves.toEqual({
      dismissal: expected
    });
  });

  it('writes nothing when no nudge is due', async () => {
    const fake = fakeDb(store('2026-10-01T00:00:00.000Z', 'Lead', 'Lead'));
    await expect(dismissSalaryNudge('u1', { db: fake.db, now: NOW })).resolves.toEqual({
      dismissal: null
    });
    expect(fake.store[ACCOUNT]?.u1?.salaryNudgeDismissed).toBeUndefined();
  });

  it('backfills first, then dismisses the yearly reminder it makes due', async () => {
    const fake = fakeDb({ [ACCOUNT]: { u1: { salary: 54000, createdAt: CREATED } } });
    const { dismissal } = await dismissSalaryNudge('u1', { db: fake.db, now: NOW });
    expect(dismissal).toMatchObject({ reason: 'year', lastEntryDate: CREATED, yearCycle: 1 });
    expect(fake.store[ACCOUNT]?.u1).toMatchObject({ salaryHistoryBackfilledAt: AT });
  });

  it('answers 404 with no account', async () => {
    const { db } = fakeDb({});
    await expect(dismissSalaryNudge('u1', { db, now: NOW })).rejects.toMatchObject({
      statusCode: 404
    });
  });
});
