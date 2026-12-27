import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConsumerPayResponse } from '../../../shared/utils/consumerPay';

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
vi.stubGlobal('$fetch', fetchMock);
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

const { useConsumerPay } = await import('../useConsumerPay');

const READY: ConsumerPayResponse = {
  status: 'ready',
  work: {
    salary: 58000,
    currency: 'GBP',
    comparedSalary: 58000,
    comparedCurrency: 'GBP',
    typicalPay: 62400,
    lowMark: 48100,
    highMark: 76900,
    markKind: 'quartile',
    difference: -4400,
    jobGroupName: 'Programmers and software development professionals',
    areaName: 'Yorkshire and The Humber',
    accountLocation: 'Leeds',
    basis: 'regional',
    dataYear: 2025,
    source: 'ons',
    fxUsed: null
  },
  home: null,
  homeNeedsJobGroup: false,
  crossCountrySummary: null,
  paidSalary: 58000,
  payCurrency: 'GBP',
  homeSalary: 58000,
  homeCurrency: 'GBP',
  salaryConversion: null
};

beforeEach(() => {
  vi.clearAllMocks();
  states.clear();
  user.value = fakeUser();
  authInstance = auth;
});

describe('useConsumerPay', () => {
  it('fetches once with the ID token and no query, then shares the result', async () => {
    fetchMock.mockResolvedValueOnce(READY);
    const first = useConsumerPay();
    expect(first.pay.value).toBeNull();
    await expect(first.loadPay()).resolves.toEqual(READY);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/pay', {
      headers: { Authorization: 'Bearer id-token' }
    });
    expect(first.loading.value).toBe(false);

    const second = useConsumerPay();
    expect(second.loaded.value).toBe(true);
    expect(second.pay.value).toEqual(READY);
    await expect(second.loadPay()).resolves.toEqual(READY);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fetches again when forced', async () => {
    fetchMock.mockResolvedValueOnce(READY).mockResolvedValueOnce({ status: 'missing_salary' });
    const pay = useConsumerPay();
    await pay.loadPay();
    await expect(pay.loadPay(true)).resolves.toEqual({ status: 'missing_salary' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('never shows one user the pay loaded for another', async () => {
    fetchMock.mockResolvedValueOnce(READY);
    const pay = useConsumerPay();
    await pay.loadPay();
    user.value = fakeUser('u2');
    expect(pay.loaded.value).toBe(false);
    expect(pay.pay.value).toBeNull();
    fetchMock.mockResolvedValueOnce({ status: 'missing_job_group', salary: 30000 });
    await expect(pay.loadPay()).resolves.toEqual({ status: 'missing_job_group', salary: 30000 });
  });

  it('clears what it holds', async () => {
    fetchMock.mockResolvedValueOnce(READY);
    const pay = useConsumerPay();
    await pay.loadPay();
    pay.clearPay();
    expect(pay.pay.value).toBeNull();
    expect(pay.loaded.value).toBe(false);
  });

  it('refuses when signed out and resets loading after a failure', async () => {
    user.value = null;
    authInstance = null;
    const pay = useConsumerPay();
    await expect(pay.loadPay()).rejects.toMatchObject({ statusCode: 401 });
    expect(fetchMock).not.toHaveBeenCalled();

    user.value = fakeUser();
    fetchMock.mockRejectedValueOnce(Object.assign(new Error('x'), { statusCode: 503 }));
    await expect(pay.loadPay()).rejects.toMatchObject({ statusCode: 503 });
    expect(pay.loading.value).toBe(false);
    expect(pay.pay.value).toBeNull();
  });

  it('turns an error into translated text', () => {
    const { errorMessage } = useConsumerPay();
    expect(errorMessage({ statusCode: 503 })).toBe('t:account.consumer.errors.unavailable');
    expect(errorMessage(new Error('?'))).toBe('t:account.consumer.errors.unexpected');
  });
});
