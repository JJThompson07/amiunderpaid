import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SalaryHistoryResponse } from '../../../shared/utils/salaryHistory';

type FakeUser = {
  uid: string;
  emailVerified: boolean;
  getIdToken: ReturnType<typeof vi.fn>;
  getIdTokenResult: ReturnType<typeof vi.fn>;
};
const fakeUser = (uid = 'u1'): FakeUser => ({
  uid,
  emailVerified: true,
  getIdToken: vi.fn(async () => 'id-token'),
  getIdTokenResult: vi.fn(async () => ({ token: 'id-token', claims: { email_verified: true } }))
});
const user: { value: FakeUser | null } = { value: null };
const auth = { authStateReady: vi.fn(async () => undefined) };
let authInstance: typeof auth | null = auth;
vi.mock('vuefire', () => ({
  useCurrentUser: (): typeof user => user,
  useFirebaseAuth: (): typeof auth | null => authInstance
}));

const fetchMock = vi.fn();
const clearPay = vi.fn();
vi.stubGlobal('$fetch', fetchMock);
vi.stubGlobal('useConsumerPay', () => ({ clearPay }));
const clearMoneyAndPlace = vi.fn();
vi.stubGlobal('useMoneyAndPlace', () => ({ clearMoneyAndPlace }));
const clearRegionsRanking = vi.fn();
vi.stubGlobal('useRegionsRanking', () => ({ clearRegionsRanking }));
const clearOtherRoles = vi.fn();
vi.stubGlobal('useOtherRoles', () => ({ clearOtherRoles }));
const clearCareerPaths = vi.fn();
vi.stubGlobal('useCareerPaths', () => ({ clearCareerPaths }));
vi.stubGlobal('useI18n', () => ({ t: (key: string): string => `t:${key}` }));
// Nuxt's useState, shared by key like the real one; plain ref and computed (no watchers here)
const states = new Map<string, { value: unknown }>();
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) {
    states.set(key, { value: init() });
  }
  return states.get(key);
});
vi.stubGlobal('ref', <T>(value: T) => ({ value }));
vi.stubGlobal('computed', <T>(get: () => T) => ({
  get value(): T {
    return get();
  }
}));

const { useSalaryHistory } = await import('../useSalaryHistory');

const ENTRY = {
  id: 'h1',
  amount: 54000,
  date: '2025-03-01T00:00:00.000Z',
  source: 'backfill' as const,
  roleTitle: null,
  homeAmount: 54000,
  converted: false,
  rateUsed: null
};
const DISMISSAL = {
  reason: 'year' as const,
  roleTitle: null,
  lastEntryDate: ENTRY.date,
  yearCycle: 1,
  dismissedAt: '2026-12-22T10:00:00.000Z'
};
const HISTORY: SalaryHistoryResponse = {
  entries: [ENTRY],
  homeCurrency: 'GBP',
  dismissal: DISMISSAL
};
const PROFILE = { uid: 'u1', salary: 58000 };
const WRITTEN = {
  profile: PROFILE,
  entries: [{ ...ENTRY, id: 'h2', amount: 58000, homeAmount: 58000, source: 'nudge' }, ENTRY],
  homeCurrency: 'GBP',
  dismissal: null
};

beforeEach(() => {
  vi.clearAllMocks();
  states.clear();
  user.value = fakeUser();
  authInstance = auth;
});

describe('useSalaryHistory', () => {
  it('loads the history once per user with the ID token, and again when forced', async () => {
    fetchMock.mockResolvedValue(HISTORY);
    const history = useSalaryHistory();
    expect(history.loaded.value).toBe(false);
    expect(history.entries.value).toEqual([]);
    expect(history.dismissal.value).toBeNull();
    await expect(history.loadHistory()).resolves.toEqual(HISTORY);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/salary-history', {
      method: 'GET',
      headers: { Authorization: 'Bearer id-token' }
    });
    expect(history.entries.value).toEqual([ENTRY]);
    expect(history.dismissal.value).toEqual(DISMISSAL);
    expect(history.loading.value).toBe(false);
    await history.loadHistory();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await history.loadHistory(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("never shows one user's salaries to the next sign-in in the tab", async () => {
    fetchMock.mockResolvedValue(HISTORY);
    const history = useSalaryHistory();
    await history.loadHistory();
    user.value = fakeUser('u2');
    expect(history.loaded.value).toBe(false);
    expect(history.entries.value).toEqual([]);
    expect(history.dismissal.value).toBeNull();
  });

  it('refuses when signed out, and clears loading after a failure', async () => {
    user.value = null;
    authInstance = null;
    const history = useSalaryHistory();
    await expect(history.loadHistory()).rejects.toMatchObject({ statusCode: 401 });
    user.value = fakeUser();
    fetchMock.mockRejectedValueOnce(new Error('down'));
    await expect(history.loadHistory()).rejects.toThrow('down');
    expect(history.loading.value).toBe(false);
  });

  it('saves a salary, keeping the new entries and profile and clearing the pay card', async () => {
    fetchMock.mockResolvedValue(WRITTEN);
    const history = useSalaryHistory();
    await expect(history.saveSalary(58000)).resolves.toEqual(WRITTEN);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/salary-history', {
      method: 'POST',
      headers: { Authorization: 'Bearer id-token' },
      body: { action: 'save', salary: 58000 }
    });
    expect(history.entries.value).toEqual(WRITTEN.entries);
    expect(history.dismissal.value).toBeNull();
    expect(states.get('consumerProfile')?.value).toEqual(PROFILE);
    expect(clearPay).toHaveBeenCalled();
    expect(clearMoneyAndPlace).toHaveBeenCalled();
    expect(clearRegionsRanking).toHaveBeenCalled();
    expect(clearOtherRoles).toHaveBeenCalled();
    expect(clearCareerPaths).toHaveBeenCalled();
  });

  it('adds an earlier salary, keeping the dismissal the server returns (openspec money-and-place)', async () => {
    fetchMock.mockResolvedValue({ ...WRITTEN, dismissal: DISMISSAL });
    const history = useSalaryHistory();
    await history.addPreviousSalary(55000, '2025-03');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/account/salary-history',
      expect.objectContaining({
        method: 'POST',
        body: { action: 'previous', salary: 55000, month: '2025-03' }
      })
    );
    expect(history.dismissal.value).toEqual(DISMISSAL);
    expect(clearMoneyAndPlace).toHaveBeenCalled();
    expect(clearRegionsRanking).toHaveBeenCalled();
    expect(clearOtherRoles).toHaveBeenCalled();
    expect(clearCareerPaths).toHaveBeenCalled();
  });

  it('sends the confirmed home gross for pay in another currency (openspec us-accounts-profile)', async () => {
    fetchMock.mockResolvedValue({ ...WRITTEN, homeCurrency: 'USD' });
    const history = useSalaryHistory();
    await history.saveSalary(60000, 76000);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/account/salary-history',
      expect.objectContaining({ body: { action: 'save', salary: 60000, confirmHomeSalary: 76000 } })
    );
    expect(history.homeCurrency.value).toBe('USD');
    user.value = null;
    expect(history.homeCurrency.value).toBe('GBP');
  });

  it('confirms an unchanged salary', async () => {
    fetchMock.mockResolvedValue(WRITTEN);
    await useSalaryHistory().confirmUnchanged();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/account/salary-history',
      expect.objectContaining({ method: 'POST', body: { action: 'unchanged' } })
    );
  });

  it('dismisses the nudge, keeping the loaded entries', async () => {
    fetchMock.mockResolvedValueOnce({ entries: [ENTRY], dismissal: null });
    const history = useSalaryHistory();
    await history.loadHistory();
    fetchMock.mockResolvedValueOnce({ dismissal: DISMISSAL });
    await expect(history.dismissNudge()).resolves.toEqual(DISMISSAL);
    expect(fetchMock).toHaveBeenLastCalledWith('/api/account/salary-nudge/dismiss', {
      method: 'POST',
      headers: { Authorization: 'Bearer id-token' }
    });
    expect(history.entries.value).toEqual([ENTRY]);
    expect(history.dismissal.value).toEqual(DISMISSAL);
  });

  it('reads the whole history after a dismissal when none was loaded for this user', async () => {
    fetchMock.mockResolvedValueOnce({ dismissal: DISMISSAL }).mockResolvedValueOnce(HISTORY);
    const history = useSalaryHistory();
    await history.dismissNudge();
    expect(fetchMock).toHaveBeenLastCalledWith('/api/account/salary-history', expect.anything());
    expect(history.entries.value).toEqual([ENTRY]);
  });

  it('clears its state, and translates errors', async () => {
    fetchMock.mockResolvedValue(HISTORY);
    const history = useSalaryHistory();
    await history.loadHistory();
    history.clearSalaryHistory();
    expect(history.loaded.value).toBe(false);
    expect(history.errorMessage({ statusCode: 503 })).toMatch(/^t:/);
  });
});
