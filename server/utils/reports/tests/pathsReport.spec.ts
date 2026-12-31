import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDb } from '../../../../shared/utils/tests/fixtures/fakeFirestore';
import {
  backfillPathsReports,
  newPathsReport,
  PATH_REPORTS_BACKFILLED_AT,
  pathsReportRef,
  pathUnlockRef,
  syncPathsReportInTx
} from '../pathsReport';

const USER = 'consumer_accounts/u1';
const AT = '2026-12-31T09:00:00.000Z';
const LATER = '2026-12-31T10:00:00.000Z';
let store = fakeDb();
const titleOf = vi.fn(async (soc: string) => `Group ${soc}`);

beforeEach(() => {
  store = fakeDb();
  titleOf.mockClear();
});

describe('the Define Your Path report pointer', () => {
  it('is a free, one-version report titled with the job group, pointing at its tree', () => {
    expect(newPathsReport('2134', 'Programmers', AT)).toMatchObject({
      id: 'path_2134',
      toolId: 'define_your_path',
      title: 'Programmers',
      isPaid: false,
      paidCredits: 0,
      versionCount: 1,
      pathSocCode: '2134',
      cvVersionNumber: null,
      sharing: { enabled: false, publicId: null },
      createdAt: AT,
      updatedAt: AT
    });
    expect((pathsReportRef(store.db, 'u1', '2134') as unknown as { path: string }).path).toBe(
      `${USER}/reports/path_2134`
    );
    expect((pathUnlockRef(store.db, 'u1', '2134') as unknown as { path: string }).path).toBe(
      `${USER}/path_unlocks/2134`
    );
  });

  it('moves an existing report’s date, makes a missing one only when asked', async () => {
    const run = (create: boolean, at: string): Promise<boolean> =>
      store.db.runTransaction(async (transaction) =>
        syncPathsReportInTx(
          transaction,
          await transaction.get(pathsReportRef(store.db, 'u1', '2134')),
          {
            socCode: '2134',
            title: 'Programmers',
            at,
            create
          }
        )
      );
    await expect(run(false, AT)).resolves.toBe(false);
    expect(store.docs.has(`${USER}/reports/path_2134`)).toBe(false);
    await expect(run(true, AT)).resolves.toBe(true);
    expect(store.docs.get(`${USER}/reports/path_2134`)?.createdAt).toBe(AT);
    await expect(run(true, LATER)).resolves.toBe(false);
    expect(store.docs.get(`${USER}/reports/path_2134`)).toMatchObject({
      createdAt: AT,
      updatedAt: LATER
    });
  });
});

describe('the one-off backfill for trees unlocked before 6d-2b', () => {
  it('makes each missing report once, skipping deleted ones and keeping existing ones', async () => {
    store.docs.set(USER, { creditsBalance: 0 });
    store.docs.set(`${USER}/path_unlocks/2134`, { socCode: '2134' });
    store.docs.set(`${USER}/path_unlocks/2133`, { socCode: '2133', reportDeletedAt: AT });
    store.docs.set(`${USER}/path_unlocks/2136`, { socCode: '2136' });
    store.docs.set(`${USER}/reports/path_2136`, { toolId: 'define_your_path', title: 'Kept' });
    await backfillPathsReports(store.db, 'u1', AT, titleOf);
    expect(store.docs.get(`${USER}/reports/path_2134`)).toMatchObject({ title: 'Group 2134' });
    expect(store.docs.has(`${USER}/reports/path_2133`)).toBe(false);
    expect(store.docs.get(`${USER}/reports/path_2136`)?.title).toBe('Kept');
    expect(store.docs.get(USER)?.[PATH_REPORTS_BACKFILLED_AT]).toBe(AT);
    store.docs.delete(`${USER}/reports/path_2134`);
    await backfillPathsReports(store.db, 'u1', LATER, titleOf);
    expect(store.docs.has(`${USER}/reports/path_2134`)).toBe(false);
  });

  it('only marks the account when there is nothing to make, and does nothing without one', async () => {
    store.docs.set(USER, {});
    await backfillPathsReports(store.db, 'u1', AT, titleOf);
    expect(store.docs.get(USER)?.[PATH_REPORTS_BACKFILLED_AT]).toBe(AT);
    expect(titleOf).not.toHaveBeenCalled();
    await backfillPathsReports(store.db, 'u2', AT, titleOf);
    expect(store.docs.has('consumer_accounts/u2')).toBe(false);
  });

  it('names a report with its code when the title lookup gives nothing', async () => {
    store.docs.set(USER, {});
    store.docs.set(`${USER}/path_unlocks/2134`, { socCode: '2134' });
    titleOf.mockResolvedValueOnce(undefined as unknown as string);
    await backfillPathsReports(store.db, 'u1', AT, titleOf);
    expect(store.docs.get(`${USER}/reports/path_2134`)?.title).toBe('2134');
  });
});
