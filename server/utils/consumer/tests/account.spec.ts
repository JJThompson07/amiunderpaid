import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import type { H3Event } from 'h3';
import { type ConfirmedRole, emptyConfirmedProfile } from '../../../../shared/utils/cvConfirm';

const { mockVerifyIdToken, mockCheckRateLimit, mockLatestRate } = vi.hoisted(() => ({
  mockVerifyIdToken: vi.fn(),
  mockCheckRateLimit: vi.fn(),
  mockLatestRate: vi.fn()
}));
vi.mock('../../exchangeRates', () => ({ getLatestExchangeRate: mockLatestRate }));
vi.mock('firebase-admin/auth', () => ({
  getAuth: (): object => ({ verifyIdToken: mockVerifyIdToken })
}));
vi.mock('../../api/rateLimit', () => ({ checkRateLimit: mockCheckRateLimit }));
vi.mock('../../clientIp', () => ({ getClientIP: (): string => '1.2.3.4' }));
vi.mock('../../firebase', () => ({ useAdminFirestore: (): never => undefined as never }));

let enabled: unknown = true;
let usEnabled: unknown = false;
let taxEnabled: unknown = false;
let authHeader: string | undefined;
const headers: Record<string, unknown> = {};
vi.stubGlobal('useRuntimeConfig', () => ({
  consumerEmailHashSecret: 'test-secret',
  public: {
    consumerAccountsEnabled: enabled,
    usAccountsEnabled: usEnabled,
    consumerCreditsTaxEnabled: taxEnabled
  }
}));
vi.stubGlobal('getRequestHeader', () => authHeader);
vi.stubGlobal('setResponseHeader', (_e: unknown, name: string, value: unknown) => {
  headers[name] = value;
});
vi.stubGlobal('defineEventHandler', <T>(fn: T): T => fn);
vi.stubGlobal('isError', (e: unknown) => e instanceof Error && 'statusCode' in e);
vi.stubGlobal('createError', (err: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(err.statusMessage), err)
);

const {
  CONSUMER_ACCOUNTS_COLLECTION,
  CONSUMER_IP_LIMITS,
  CONSUMER_USER_LIMITS,
  RECENT_AUTH_MAX_AGE_SECONDS,
  createConsumerAccount,
  creditsCurrencyOf,
  defineConsumerHandler,
  deleteConsumerAccount,
  getConsumerAccount,
  isConsumerCreditsTaxEnabled,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer,
  requireConsumerAccountsEnabled,
  requireRecentConsumer,
  resolveStoredWorkRegion,
  resolveUkJobGroup,
  toProfile,
  updateConsumerProfile
} = await import('../account');
const { hashConsumerEmail } = await import('../emailClaim');

const event = {} as H3Event;
const EMPTY = {
  salary: null,
  jobTitle: null,
  socCode: null,
  matchedRole: null,
  location: null,
  locationGss: null,
  homeLocation: null,
  homeLocationGss: null,
  liveWhereYouWork: false,
  studentLoan: null,
  pensionPct: null,
  pensionMethod: null,
  payDataConsent: false,
  payDataConsentAt: null,
  freeCvReadUsedAt: null,
  freeCvReadDepth: null,
  defaultAiDepth: null,
  pdfName: null,
  reportStyle: 'bold',
  aiProfileConsentAt: null,
  scoreUsage: null
};
// what a document from before 10a/10b reads as (openspec us-accounts-profile,
// us-take-home-living): nothing is stored
const READ_DEFAULTS = {
  payCurrency: 'GBP',
  paidSalary: null,
  salaryConversion: null,
  homeSocCode: null,
  homeMatchedRole: null,
  // openspec us-take-home-living
  filingStatus: null,
  retirement401kPct: null
};
const NOW = Date.UTC(2026, 11, 13, 10);
const ROLE: ConfirmedRole = {
  title: 'Engineer',
  employer: null,
  start: null,
  end: null,
  partTime: false,
  responsibilities: [],
  achievements: [],
  socCode: null,
  matchedRole: null
};
const AT = new Date(NOW).toISOString();

// a one-collection Firestore fake
const fakeDb = (
  docs: Record<string, Record<string, unknown>> = {},
  createError?: unknown
): { db: Firestore; docs: typeof docs; collections: string[] } => {
  const collections: string[] = [];
  type Ref = {
    get: () => Promise<object>;
    update: (data: Record<string, unknown>) => Promise<void>;
  };
  const db = {
    // runs the callback once against the same docs: enough for a single-user transaction
    runTransaction: async <T>(
      fn: (transaction: {
        get: (ref: Ref) => Promise<object>;
        update: (ref: Ref, data: Record<string, unknown>) => void;
      }) => Promise<T>
    ): Promise<T> => {
      const writes: [Ref, Record<string, unknown>][] = [];
      const result = await fn({
        get: (ref) => ref.get(),
        update: (ref, data) => {
          writes.push([ref, data]);
        }
      });
      for (const [ref, data] of writes) {
        await ref.update(data);
      }
      return result;
    },
    collection: (name: string) => {
      collections.push(name);
      return {
        doc: (id: string): object => ({
          get: async (): Promise<object> => ({
            exists: id in docs,
            data: (): unknown => docs[id]
          }),
          create: async (data: Record<string, unknown>): Promise<void> => {
            if (createError) {
              throw createError;
            }
            docs[id] = data;
          },
          update: async (data: Record<string, unknown>): Promise<void> => {
            docs[id] = { ...docs[id], ...data };
          }
        })
      };
    }
  } as unknown as Firestore;
  return { db, docs, collections };
};

describe('requireConsumerAccountsEnabled', () => {
  it('passes when the switch is on', () => {
    enabled = true;
    expect(() => requireConsumerAccountsEnabled()).not.toThrow();
  });

  it.each([false, undefined, 'true'])('answers an opaque 404 when it is %j', (value) => {
    enabled = value;
    expect(() => requireConsumerAccountsEnabled()).toThrow(
      expect.objectContaining({ statusCode: 404, statusMessage: 'Not found.' })
    );
  });
});

describe('requireConsumer', () => {
  beforeEach(() => {
    mockVerifyIdToken.mockReset();
  });

  it('returns the verified user', async () => {
    authHeader = 'Bearer tok';
    mockVerifyIdToken.mockResolvedValueOnce({
      uid: 'u1',
      email_verified: true,
      email: 'a@b.test',
      auth_time: 1_700_000_000
    });
    await expect(requireConsumer(event)).resolves.toEqual({
      uid: 'u1',
      emailVerified: true,
      email: 'a@b.test',
      authTime: 1_700_000_000
    });
    expect(mockVerifyIdToken).toHaveBeenCalledWith('tok');
  });

  it('treats a missing verified flag, email and sign-in time as false and null', async () => {
    authHeader = 'Bearer tok';
    mockVerifyIdToken.mockResolvedValueOnce({ uid: 'u1' });
    await expect(requireConsumer(event)).resolves.toEqual({
      uid: 'u1',
      emailVerified: false,
      email: null,
      authTime: null
    });
  });

  it.each([undefined, 'Basic x', 'Bearer   '])('answers 401 for header %j', async (value) => {
    authHeader = value;
    await expect(requireConsumer(event)).rejects.toMatchObject({ statusCode: 401 });
    expect(mockVerifyIdToken).not.toHaveBeenCalled();
  });

  it('answers 401 for a token Firebase refuses', async () => {
    authHeader = 'Bearer bad';
    mockVerifyIdToken.mockRejectedValueOnce(new Error('expired'));
    await expect(requireConsumer(event)).rejects.toMatchObject({
      statusCode: 401,
      statusMessage: 'Sign in to continue.'
    });
  });
});

describe('requireRecentConsumer', () => {
  const NOW_S = 1_700_000_000;
  beforeEach(() => {
    mockVerifyIdToken.mockReset();
    authHeader = 'Bearer tok';
  });

  it.each([0, RECENT_AUTH_MAX_AGE_SECONDS])('passes a password entered %is ago', async (age) => {
    mockVerifyIdToken.mockResolvedValueOnce({ uid: 'u1', auth_time: NOW_S - age });
    await expect(requireRecentConsumer(event, NOW_S)).resolves.toMatchObject({ uid: 'u1' });
  });

  it.each([
    ['older than five minutes', { uid: 'u1', auth_time: NOW_S - RECENT_AUTH_MAX_AGE_SECONDS - 1 }],
    ['with no sign-in time', { uid: 'u1' }]
  ])('answers 403 recent-auth-required for a sign-in %s', async (_label, token) => {
    mockVerifyIdToken.mockResolvedValueOnce(token);
    await expect(requireRecentConsumer(event, NOW_S)).rejects.toMatchObject({
      statusCode: 403,
      data: { reason: 'recent-auth-required' }
    });
  });

  it('defaults to the current time', async () => {
    mockVerifyIdToken.mockResolvedValueOnce({
      uid: 'u1',
      auth_time: Math.floor(Date.now() / 1000)
    });
    await expect(requireRecentConsumer(event)).resolves.toMatchObject({ uid: 'u1' });
  });

  it('answers 401 when signed out', async () => {
    authHeader = undefined;
    await expect(requireRecentConsumer(event, NOW_S)).rejects.toMatchObject({ statusCode: 401 });
  });
});

describe('limitConsumerByIp', () => {
  it('counts the caller’s IP against the route’s limit', async () => {
    mockCheckRateLimit.mockResolvedValueOnce({ allowed: true, retryAfter: 0 });
    await limitConsumerByIp(event, 'create', 7);
    expect(mockCheckRateLimit).toHaveBeenCalledWith('ip:consumer-create:1.2.3.4', 10, 60, {
      now: 7
    });
  });

  it('allows ten CV uploads and twenty confirms a minute per IP', async () => {
    mockCheckRateLimit.mockResolvedValue({ allowed: true, retryAfter: 0 });
    await limitConsumerByIp(event, 'cvUpload', 7);
    await limitConsumerByIp(event, 'cvConfirm', 7);
    expect(mockCheckRateLimit).toHaveBeenCalledWith('ip:consumer-cvUpload:1.2.3.4', 10, 60, {
      now: 7
    });
    expect(mockCheckRateLimit).toHaveBeenCalledWith('ip:consumer-cvConfirm:1.2.3.4', 20, 60, {
      now: 7
    });
  });

  it('allows five deletions a minute per IP', async () => {
    mockCheckRateLimit.mockResolvedValueOnce({ allowed: true, retryAfter: 0 });
    await limitConsumerByIp(event, 'delete', 7);
    expect(mockCheckRateLimit).toHaveBeenCalledWith('ip:consumer-delete:1.2.3.4', 5, 60, {
      now: 7
    });
  });

  it('answers 429 with Retry-After over the limit', async () => {
    mockCheckRateLimit.mockResolvedValueOnce({ allowed: false, retryAfter: 12 });
    await expect(limitConsumerByIp(event, 'read')).rejects.toMatchObject({ statusCode: 429 });
    expect(headers['Retry-After']).toBe(12);
  });
});

describe('limitConsumerByUser', () => {
  it('allows ten CV uploads per user in fifteen minutes', async () => {
    mockCheckRateLimit.mockResolvedValueOnce({ allowed: true, retryAfter: 0 });
    await limitConsumerByUser(event, 'u1', 'cvUpload', 7);
    expect(mockCheckRateLimit).toHaveBeenCalledWith('uid:consumer-cvUpload:u1', 10, 900, {
      now: 7
    });
  });

  it('answers 429 with Retry-After over the limit', async () => {
    mockCheckRateLimit.mockResolvedValueOnce({ allowed: false, retryAfter: 40 });
    await expect(limitConsumerByUser(event, 'u1', 'cvUpload')).rejects.toMatchObject({
      statusCode: 429
    });
    expect(headers['Retry-After']).toBe(40);
  });
});

describe('defineConsumerHandler', () => {
  it('returns the handler’s result', async () => {
    await expect(defineConsumerHandler(async () => 'ok')(event)).resolves.toBe('ok');
  });

  it('passes our own h3 errors through', async () => {
    const failing = defineConsumerHandler(async () => {
      throw Object.assign(new Error('Bad'), { statusCode: 400 });
    });
    await expect(failing(event)).rejects.toMatchObject({ statusCode: 400 });
  });

  it.each([new Error('key=secret123 down'), 'plain failure'])(
    'answers anything else with an opaque 503 and a redacted log (%j)',
    async (thrown) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const failing = defineConsumerHandler(async () => {
        throw thrown;
      });
      await expect(failing(event)).rejects.toMatchObject({
        statusCode: 503,
        statusMessage: 'Temporarily unavailable. Please retry shortly.'
      });
      expect(String(log.mock.calls[0]?.[1])).not.toContain('secret123');
      log.mockRestore();
    }
  );
});

describe('consumer_accounts', () => {
  it('reads a profile, or null when there is none', async () => {
    const { db, collections } = fakeDb({
      u1: { displayName: 'Alex', country: 'uk', createdAt: AT, updatedAt: AT }
    });
    await expect(getConsumerAccount('u1', { db })).resolves.toEqual({
      uid: 'u1',
      displayName: 'Alex',
      country: 'uk',
      ...EMPTY,
      ...READ_DEFAULTS,
      createdAt: AT,
      updatedAt: AT
    });
    await expect(getConsumerAccount('nobody', { db })).resolves.toBeNull();
    expect(new Set(collections)).toEqual(new Set([CONSUMER_ACCOUNTS_COLLECTION]));
  });

  it('reads a missing display name as null', async () => {
    const { db } = fakeDb({ u1: { country: 'uk', createdAt: AT, updatedAt: AT } });
    expect((await getConsumerAccount('u1', { db }))?.displayName).toBeNull();
  });

  it('reads a saved profile as it was stored', async () => {
    const saved = {
      displayName: 'Alex',
      country: 'uk',
      salary: 45_000,
      jobTitle: 'Senior Platform Engineer',
      socCode: '2134',
      matchedRole: 'Programmers',
      location: 'London',
      locationGss: 'E12000007',
      homeLocation: 'South East',
      homeLocationGss: 'E12000008',
      liveWhereYouWork: false,
      studentLoan: 'plan2',
      pensionPct: 5,
      pensionMethod: 'net_pay',
      payDataConsent: true,
      payDataConsentAt: AT,
      defaultAiDepth: 'deepest',
      pdfName: 'Alex Morgan',
      reportStyle: 'light',
      createdAt: AT,
      updatedAt: AT
    };
    const { db } = fakeDb({ u1: saved });
    await expect(getConsumerAccount('u1', { db })).resolves.toEqual({
      uid: 'u1',
      ...saved,
      ...READ_DEFAULTS,
      paidSalary: 45_000,
      freeCvReadUsedAt: null,
      freeCvReadDepth: null,
      aiProfileConsentAt: null,
      scoreUsage: null
    });
  });

  it('reads a 1b profile with no matchedRole as its stored group name, writing nothing', async () => {
    const legacy = {
      displayName: 'Alex',
      country: 'uk',
      salary: 45_000,
      jobTitle: 'Programmers',
      socCode: '2134',
      location: 'Warwick',
      locationGss: 'E07000222',
      createdAt: AT,
      updatedAt: AT
    };
    const fake = multiDb({ consumer_accounts: { u1: legacy } });
    await expect(getConsumerAccount('u1', { db: fake.db })).resolves.toMatchObject({
      jobTitle: 'Programmers',
      matchedRole: 'Programmers',
      location: 'West Midlands',
      locationGss: 'E12000005'
    });
    expect(fake.writes).toBe(0);
  });

  it('reads no matched role for a 1b profile with a title but no SOC code', async () => {
    const { db } = fakeDb({ u1: { displayName: 'Alex', jobTitle: 'Programmers' } });
    await expect(getConsumerAccount('u1', { db })).resolves.toMatchObject({
      jobTitle: 'Programmers',
      matchedRole: null
    });
  });

  it('creates a profile with the 1b fields empty and consent off', async () => {
    const { db, docs } = fakeDb();
    const result = await createConsumerAccount('u1', { displayName: 'Alex', db, now: NOW });
    expect(result.created).toBe(true);
    expect(docs.u1).toEqual({
      displayName: 'Alex',
      country: 'uk',
      ...EMPTY,
      createdAt: AT,
      updatedAt: AT
    });
  });

  it('creates a profile with no display name for a login made elsewhere', async () => {
    const { db, docs } = fakeDb();
    await createConsumerAccount('u1', { db, now: NOW });
    expect(docs.u1?.displayName).toBeNull();
  });

  it('returns an existing profile unchanged', async () => {
    const existing = {
      displayName: 'Saved',
      country: 'uk',
      ...EMPTY,
      createdAt: AT,
      updatedAt: AT
    };
    const { db } = fakeDb({ u1: existing }, { code: 6 });
    const result = await createConsumerAccount('u1', { displayName: 'Other', db, now: NOW + 1 });
    expect(result).toEqual({
      profile: { uid: 'u1', ...existing, ...READ_DEFAULTS },
      created: false
    });
  });

  it('falls back to the fresh profile if the existing one vanished', async () => {
    const { db } = fakeDb({}, { code: 6 });
    const result = await createConsumerAccount('u1', { db, now: NOW });
    expect(result.created).toBe(false);
    expect(result.profile.displayName).toBeNull();
  });

  it('throws any other create failure', async () => {
    const { db } = fakeDb({}, new Error('unavailable'));
    await expect(createConsumerAccount('u1', { db })).rejects.toThrow('unavailable');
  });
});

// a Firestore fake over several collections (nested ones keyed by path, e.g.
// `consumer_accounts/u1/salary_history`), with transactions, recursiveDelete and failing reads
type Store = Record<string, Record<string, Record<string, unknown>>>;
const multiDb = (
  store: Store,
  failing: string[] = []
): { db: Firestore; store: Store; deleted: string[]; writes: number } => {
  const state = { deleted: [] as string[], writes: 0, ids: 0 };
  type DocRef = {
    id: string;
    path: string;
    get: () => Promise<object>;
    update: (data: Record<string, unknown>) => Promise<void>;
    set: (data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<void>;
    create: (data: Record<string, unknown>) => Promise<void>;
    collection: (name: string) => CollRef;
  };
  type CollRef = {
    doc: (id?: string) => DocRef;
    get: () => Promise<object>;
    where: (field: string, op: '==', value: unknown) => { get: () => Promise<object> };
  };
  const collection = (name: string): CollRef => {
    const docRef = (id: string): DocRef => ({
      id,
      path: `${name}/${id}`,
      get: async (): Promise<object> => {
        if (failing.includes(name)) {
          throw new Error(`${name} unavailable`);
        }
        const data = store[name]?.[id];
        return { exists: data !== undefined, data: (): unknown => data };
      },
      update: async (data: Record<string, unknown>): Promise<void> => {
        state.writes += 1;
        store[name] = { ...store[name], [id]: { ...store[name]?.[id], ...data } };
      },
      set: async (data, options): Promise<void> => {
        if (failing.includes(name)) {
          throw new Error(`${name} unavailable`);
        }
        state.writes += 1;
        const base = options?.merge ? store[name]?.[id] : undefined;
        store[name] = { ...store[name], [id]: { ...base, ...data } };
      },
      create: async (data): Promise<void> => {
        if (store[name]?.[id] !== undefined) {
          throw Object.assign(new Error('already exists'), { code: 6 });
        }
        state.writes += 1;
        store[name] = { ...store[name], [id]: data };
      },
      collection: (sub: string): CollRef => collection(`${name}/${id}/${sub}`)
    });
    const docsOf = (keep: (data: Record<string, unknown>) => boolean): object => ({
      docs: Object.entries(store[name] ?? {})
        .filter(([, data]) => keep(data))
        .map(([id, data]) => ({ id, ref: docRef(id), data: (): unknown => data }))
    });
    return {
      doc: (id?: string): DocRef => docRef(id ?? `auto${(state.ids += 1)}`),
      get: async (): Promise<object> => {
        if (failing.includes(name)) {
          throw new Error(`${name} unavailable`);
        }
        return docsOf(() => true);
      },
      where: (field, _op, value) => ({
        get: async (): Promise<object> => {
          if (failing.includes(name)) {
            throw new Error(`${name} unavailable`);
          }
          return docsOf((data) => data[field] === value);
        }
      })
    };
  };
  const db = {
    collection,
    // reads go straight through; writes apply in order once the callback returns
    runTransaction: async <T>(fn: (transaction: object) => Promise<T>): Promise<T> => {
      const writes: (() => void)[] = [];
      const put = (ref: DocRef, data: Record<string, unknown> | undefined): void => {
        const [name, id] = [ref.path.slice(0, ref.path.lastIndexOf('/')), ref.id];
        const docs = { ...store[name] };
        if (data === undefined) {
          Reflect.deleteProperty(docs, id);
        } else {
          docs[id] = data;
        }
        store[name] = docs;
        state.writes += 1;
      };
      const read = (ref: DocRef): Record<string, unknown> | undefined =>
        store[ref.path.slice(0, ref.path.lastIndexOf('/'))]?.[ref.id];
      const result = await fn({
        get: (ref: DocRef | CollRef) => ref.get(),
        create: (ref: DocRef, data: Record<string, unknown>) =>
          writes.push(() => {
            if (read(ref) !== undefined) {
              throw new Error('already exists');
            }
            put(ref, data);
          }),
        update: (ref: DocRef, data: Record<string, unknown>) =>
          writes.push(() => put(ref, { ...read(ref), ...data })),
        delete: (ref: DocRef) => writes.push(() => put(ref, undefined))
      });
      writes.forEach((write) => write());
      return result;
    },
    batch: () => {
      const deletes: DocRef[] = [];
      return {
        delete: (ref: DocRef): void => {
          deletes.push(ref);
        },
        commit: async (): Promise<void> => {
          for (const ref of deletes) {
            const name = ref.path.slice(0, ref.path.lastIndexOf('/'));
            const docs = { ...store[name] };
            Reflect.deleteProperty(docs, ref.id);
            store[name] = docs;
            state.writes += 1;
          }
        }
      };
    },
    // removes the doc and every collection under it, e.g. `consumer_accounts/u1/saved_cvs`
    recursiveDelete: async (ref: { path: string }): Promise<void> => {
      state.deleted.push(ref.path);
      const [name, id] = ref.path.split('/') as [string, string];
      delete store[name]?.[id];
      for (const key of Object.keys(store).filter((path) => path.startsWith(`${ref.path}/`))) {
        Reflect.deleteProperty(store, key);
      }
    }
  } as unknown as Firestore;
  return {
    db,
    store,
    get deleted(): string[] {
      return state.deleted;
    },
    get writes(): number {
      return state.writes;
    }
  };
};

const STORED = { displayName: 'Alex', country: 'uk', ...EMPTY, createdAt: AT, updatedAt: AT };
const GROUPS = {
  '2134': { group_name: ' Programmers and software development professionals ' },
  '2135': { group_name: 'IT business analysts' },
  '9999': { group_name: '' }
};

describe('updateConsumerProfile', () => {
  const LATER = NOW + 60_000;
  const LATER_AT = new Date(LATER).toISOString();
  const setup = (account: Record<string, unknown> = STORED): ReturnType<typeof multiDb> =>
    multiDb({ consumer_accounts: { u1: { ...account } }, uk_job_groups: GROUPS });

  it('saves salary, the typed title, the SOC group’s own title as the matched role and the area', async () => {
    const fake = setup();
    const profile = await updateConsumerProfile(
      'u1',
      {
        salary: 45_000.4,
        jobTitle: '  Senior   Platform Engineer ',
        socCode: '2134',
        workRegionGss: 'E12000005'
      },
      { db: fake.db, now: LATER }
    );
    expect(profile).toMatchObject({
      salary: 45_000,
      jobTitle: 'Senior Platform Engineer',
      socCode: '2134',
      matchedRole: 'Programmers and software development professionals',
      location: 'West Midlands',
      locationGss: 'E12000005',
      updatedAt: LATER_AT
    });
    expect(fake.store.consumer_accounts?.u1).toMatchObject({
      salary: 45_000,
      jobTitle: 'Senior Platform Engineer',
      matchedRole: 'Programmers and software development professionals',
      location: 'West Midlands',
      updatedAt: LATER_AT
    });
  });

  describe('salary history (openspec dashboard-history)', () => {
    const HISTORY = 'consumer_accounts/u1/salary_history';
    const VERSIONS = 'consumer_accounts/u1/cv_versions';
    const leadProfile = {
      ...emptyConfirmedProfile(),
      roles: [{ ...ROLE, title: 'Lead Platform Engineer', start: '2026-11', end: 'present' }]
    };

    it('records the first salary as an onboarding entry with no role and no backfill', async () => {
      const fake = setup();
      await updateConsumerProfile('u1', { salary: 54000 }, { db: fake.db, now: LATER });
      expect(Object.values(fake.store[HISTORY] ?? {})).toEqual([
        { amount: 54000, date: LATER_AT, source: 'onboarding', roleTitle: null }
      ]);
      expect(fake.store.consumer_accounts?.u1).toMatchObject({
        salary: 54000,
        salaryHistoryBackfilledAt: LATER_AT,
        salaryNudgeDismissed: null
      });
    });

    it('backfills an older salary before a settings change, with the career profile role', async () => {
      const fake = multiDb({
        consumer_accounts: {
          u1: { ...STORED, salary: 54000, salaryNudgeDismissed: { reason: 'year' } }
        },
        [VERSIONS]: { '1': { version: 1, profile: leadProfile } }
      });
      await updateConsumerProfile('u1', { salary: 58000 }, { db: fake.db, now: LATER });
      const entries = fake.store[HISTORY] ?? {};
      expect(entries.backfill).toEqual({
        amount: 54000,
        date: AT,
        source: 'backfill',
        roleTitle: 'Lead Platform Engineer'
      });
      expect(Object.values(entries)).toContainEqual({
        amount: 58000,
        date: LATER_AT,
        source: 'settings',
        roleTitle: 'Lead Platform Engineer'
      });
      expect(fake.store.consumer_accounts?.u1).toMatchObject({
        salary: 58000,
        salaryHistoryBackfilledAt: LATER_AT,
        salaryNudgeDismissed: null
      });
    });

    it('adds nothing, and keeps a dismissal, when the same salary is saved again', async () => {
      const dismissal = { reason: 'year' };
      const fake = multiDb({
        consumer_accounts: {
          u1: {
            ...STORED,
            salary: 54000,
            salaryHistoryBackfilledAt: AT,
            salaryNudgeDismissed: dismissal
          }
        },
        [HISTORY]: { h1: { amount: 54000, date: AT, source: 'onboarding', roleTitle: null } }
      });
      await updateConsumerProfile(
        'u1',
        { salary: 54000, location: 'West Midlands' },
        { db: fake.db, now: LATER }
      );
      expect(Object.keys(fake.store[HISTORY] ?? {})).toEqual(['h1']);
      expect(fake.store.consumer_accounts?.u1).toMatchObject({
        location: 'West Midlands',
        salaryNudgeDismissed: dismissal
      });
    });

    it('keeps past entries and adds none when the salary is cleared or not sent', async () => {
      const history = { h1: { amount: 54000, date: AT, source: 'onboarding', roleTitle: null } };
      const fake = multiDb({
        consumer_accounts: { u1: { ...STORED, salary: 54000 } },
        uk_job_groups: GROUPS,
        [HISTORY]: { ...history }
      });
      await updateConsumerProfile('u1', { location: 'E12000005' }, { db: fake.db, now: LATER });
      await updateConsumerProfile('u1', { salary: null }, { db: fake.db, now: LATER });
      expect(fake.store[HISTORY]).toEqual(history);
      expect(fake.store.consumer_accounts?.u1?.salary).toBeNull();
    });

    it('answers 404 when the account goes before the salary is written', async () => {
      const fake = setup();
      const { db } = fake;
      const original = db.runTransaction.bind(db);
      (db as unknown as { runTransaction: unknown }).runTransaction = (
        fn: never
      ): Promise<unknown> => {
        Reflect.deleteProperty(fake.store.consumer_accounts!, 'u1');
        return original(fn);
      };
      await expect(
        updateConsumerProfile('u1', { salary: 54000 }, { db, now: LATER })
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it('changes the title alone, keeping the match', async () => {
    const fake = setup({ ...STORED, jobTitle: 'Dev', socCode: '2134', matchedRole: 'Programmers' });
    const profile = await updateConsumerProfile(
      'u1',
      { jobTitle: 'Lead Developer' },
      { db: fake.db }
    );
    expect(profile).toMatchObject({
      jobTitle: 'Lead Developer',
      socCode: '2134',
      matchedRole: 'Programmers'
    });
  });

  it('changes the match alone, keeping the typed title', async () => {
    const fake = setup({ ...STORED, jobTitle: 'Dev', socCode: '2134', matchedRole: 'Programmers' });
    const profile = await updateConsumerProfile('u1', { socCode: '2135' }, { db: fake.db });
    expect(profile).toMatchObject({
      jobTitle: 'Dev',
      socCode: '2135',
      matchedRole: 'IT business analysts'
    });
  });

  it('clears the match without wiping the typed title', async () => {
    const fake = setup({ ...STORED, jobTitle: 'Dev', socCode: '2134', matchedRole: 'Programmers' });
    const profile = await updateConsumerProfile('u1', { socCode: null }, { db: fake.db });
    expect(profile).toMatchObject({ jobTitle: 'Dev', socCode: null, matchedRole: null });
  });

  it('saves a new display name', async () => {
    const fake = setup();
    const profile = await updateConsumerProfile(
      'u1',
      { displayName: ' Sam  Lee ' },
      { db: fake.db }
    );
    expect(profile.displayName).toBe('Sam Lee');
  });

  it('clears salary, role and location with null', async () => {
    const fake = setup({
      ...STORED,
      salary: 45_000,
      jobTitle: 'Dev',
      socCode: '2134',
      matchedRole: 'Programmers',
      location: 'Warwick',
      locationGss: 'E07000222'
    });
    const profile = await updateConsumerProfile(
      'u1',
      { salary: null, jobTitle: null, socCode: null, location: null },
      { db: fake.db }
    );
    expect(profile).toMatchObject({
      salary: null,
      jobTitle: null,
      socCode: null,
      matchedRole: null,
      location: null,
      locationGss: null
    });
  });

  it('records when the pay-data choice changes, and keeps the time when it is saved again', async () => {
    const fake = setup();
    const on = await updateConsumerProfile(
      'u1',
      { payDataConsent: true },
      { db: fake.db, now: NOW }
    );
    expect(on).toMatchObject({ payDataConsent: true, payDataConsentAt: AT });
    const same = await updateConsumerProfile(
      'u1',
      { payDataConsent: true },
      { db: fake.db, now: LATER }
    );
    expect(same.payDataConsentAt).toBe(AT);
    const off = await updateConsumerProfile(
      'u1',
      { payDataConsent: false },
      { db: fake.db, now: LATER }
    );
    expect(off).toMatchObject({ payDataConsent: false, payDataConsentAt: LATER_AT });
  });

  it('saves a default AI depth and clears it back to "Ask me each time"', async () => {
    const fake = setup();
    const set = await updateConsumerProfile('u1', { defaultAiDepth: 'deeper' }, { db: fake.db });
    expect(set.defaultAiDepth).toBe('deeper');
    const cleared = await updateConsumerProfile('u1', { defaultAiDepth: null }, { db: fake.db });
    expect(cleared.defaultAiDepth).toBeNull();
  });

  it.each([['deepish'], [2], [true]])('refuses %j as a default AI depth', async (value) => {
    const fake = setup();
    await expect(
      updateConsumerProfile('u1', { defaultAiDepth: value }, { db: fake.db })
    ).rejects.toMatchObject({ statusCode: 400, data: { reason: 'invalid-ai-depth' } });
  });

  it('leaves consent untouched when an unticked box is saved for the first time', async () => {
    const fake = setup();
    const profile = await updateConsumerProfile('u1', { payDataConsent: false }, { db: fake.db });
    expect(profile).toMatchObject({ payDataConsent: false, payDataConsentAt: null });
  });

  it.each([
    ['no body', null],
    ['an array', []],
    ['an empty object', {}],
    ['a country', { country: 'usa' }],
    ['an unknown field alongside a good one', { salary: 45_000, credits: 1000 }],
    ['a bad display name', { displayName: 'A' }],
    ['a zero salary', { salary: 0 }],
    ['a salary over 10m', { salary: 10_000_001 }],
    ['a salary as text', { salary: '45000' }],
    ['a malformed SOC code', { socCode: '21' }],
    ['an unknown SOC code', { socCode: '1234' }],
    ['a SOC group with no title', { socCode: '9999' }],
    ['a one-letter job title', { jobTitle: 'A' }],
    ['a punctuation-only job title', { jobTitle: '---' }],
    ['a job title with a control character', { jobTitle: 'Dev\nOps' }],
    ['a job title over 100 characters', { jobTitle: 'a'.repeat(101) }],
    ['a job title that is not text', { jobTitle: 42 }],
    ['a matched role from the client', { matchedRole: 'Chief executives' }],
    ['a place outside the UK', { location: 'Atlantis' }],
    ['an empty place', { location: '  ' }],
    ['a town', { location: 'Warwick' }],
    ['a postcode', { location: 'CV34 4AB' }],
    ['a county', { location: 'Warwickshire' }],
    ["ASHE's short region name", { location: 'East' }],
    ['a district code as the work region', { workRegionGss: 'E07000222' }],
    ['a region name as the work region code', { workRegionGss: 'London' }],
    ['a work region that is not text', { workRegionGss: 12 }],
    ['two work regions that disagree', { location: 'London', workRegionGss: 'E12000008' }],
    ['a home region that is a district', { homeRegionGss: 'E07000222' }],
    [
      'a home region alongside "I live where I work"',
      { liveWhereYouWork: true, homeRegionGss: 'E12000008' }
    ],
    ['"I live where I work" that is not a boolean', { liveWhereYouWork: 'yes' }],
    ['an unknown student loan plan', { studentLoan: 'plan9' }],
    ['a negative pension', { pensionPct: -1 }],
    ['a pension over 100%', { pensionPct: 120 }],
    ['a pension as text', { pensionPct: '5' }],
    ['an unknown pension method', { pensionMethod: 'cash' }],
    ['a consent that is not a boolean', { payDataConsent: 'yes' }]
  ])('answers 400 for %s and saves nothing', async (_label, body) => {
    const fake = setup();
    await expect(updateConsumerProfile('u1', body, { db: fake.db })).rejects.toMatchObject({
      statusCode: 400
    });
    expect(fake.writes).toBe(0);
  });

  it.each([
    ['a bad job title', { jobTitle: '!' }, 'invalid-job-title'],
    ['a malformed SOC code', { socCode: '21' }, 'invalid-soc-code'],
    ['an unknown SOC code', { socCode: '1234' }, 'invalid-soc-code']
  ])('tags %s so the page can say so', async (_label, body, reason) => {
    const fake = setup();
    await expect(updateConsumerProfile('u1', body, { db: fake.db })).rejects.toMatchObject({
      data: { reason }
    });
  });

  it('tags an unknown place so the page can say so', async () => {
    const fake = setup();
    await expect(
      updateConsumerProfile('u1', { location: 'Atlantis' }, { db: fake.db })
    ).rejects.toMatchObject({ data: { reason: 'invalid-location' } });
  });

  it('saves and clears the name on PDFs (openspec report-framework)', async () => {
    const fake = setup();
    const saved = await updateConsumerProfile(
      'u1',
      { pdfName: '  Sam   Taylor ' },
      { db: fake.db, now: LATER }
    );
    expect(saved.pdfName).toBe('Sam Taylor');
    expect(fake.store.consumer_accounts?.u1?.pdfName).toBe('Sam Taylor');
    for (const cleared of [null, '   ']) {
      const profile = await updateConsumerProfile('u1', { pdfName: cleared }, { db: fake.db });
      expect(profile.pdfName).toBeNull();
    }
    await expect(
      updateConsumerProfile('u1', { pdfName: 'x' }, { db: fake.db })
    ).rejects.toMatchObject({ statusCode: 400, data: { reason: 'invalid-pdf-name' } });
    await expect(
      updateConsumerProfile('u1', { pdfName: 42 }, { db: fake.db })
    ).rejects.toMatchObject({ data: { reason: 'invalid-pdf-name' } });
  });

  it('saves the report style, Bold to start (openspec report-framework)', async () => {
    const fake = setup();
    expect(toProfile('u1', {}).reportStyle).toBe('bold');
    expect(toProfile('u1', { reportStyle: 'sepia' as 'bold' }).reportStyle).toBe('bold');
    const light = await updateConsumerProfile('u1', { reportStyle: 'light' }, { db: fake.db });
    expect(light.reportStyle).toBe('light');
    const bold = await updateConsumerProfile('u1', { reportStyle: 'bold' }, { db: fake.db });
    expect(bold.reportStyle).toBe('bold');
    for (const reportStyle of ['sepia', null]) {
      await expect(
        updateConsumerProfile('u1', { reportStyle }, { db: fake.db })
      ).rejects.toMatchObject({ statusCode: 400, data: { reason: 'invalid-report-style' } });
    }
  });

  it('answers 404 when the user has no consumer profile', async () => {
    const fake = multiDb({});
    await expect(
      updateConsumerProfile('u1', { salary: 45_000 }, { db: fake.db })
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('resolveUkJobGroup', () => {
  it("gives the group's own title, trimmed", async () => {
    const fake = multiDb({ uk_job_groups: GROUPS });
    await expect(resolveUkJobGroup('2134', { db: fake.db })).resolves.toBe(
      'Programmers and software development professionals'
    );
  });

  it.each([
    ['a code that is not four digits', '213'],
    ['a code that is not a string', 2134],
    ['a group with no name', '9999'],
    ['a code with no group', '1111']
  ])('gives null for %s', async (_label, code) => {
    const fake = multiDb({ uk_job_groups: GROUPS });
    await expect(resolveUkJobGroup(code, { db: fake.db })).resolves.toBeNull();
  });

  it('passes a read failure on', async () => {
    const fake = multiDb({ uk_job_groups: GROUPS }, ['uk_job_groups']);
    await expect(resolveUkJobGroup('2134', { db: fake.db })).rejects.toThrow('unavailable');
  });
});

describe('deleteConsumerAccount', () => {
  const fakeAuth = (
    customClaims: Record<string, unknown> | undefined = undefined,
    getUserError?: Error
  ): { auth: Auth; deleteUser: ReturnType<typeof vi.fn> } => {
    const deleteUser = vi.fn(async () => undefined);
    const auth = {
      getUser: vi.fn(async () => {
        if (getUserError) {
          throw getUserError;
        }
        return { uid: 'u1', customClaims };
      }),
      deleteUser
    } as unknown as Auth;
    return { auth, deleteUser };
  };

  it('deletes a consumer-only user’s profile and login', async () => {
    const fake = multiDb({ consumer_accounts: { u1: STORED } });
    const { auth, deleteUser } = fakeAuth();
    await expect(deleteConsumerAccount('u1', { db: fake.db, auth })).resolves.toEqual({
      deleted: true,
      authDeleted: true
    });
    expect(fake.deleted).toEqual(['consumer_accounts/u1']);
    expect(deleteUser).toHaveBeenCalledWith('u1');
  });

  it('deletes saved CVs and their AI reads with the account (openspec saved-cvs)', async () => {
    const fake = multiDb({
      consumer_accounts: { u1: STORED, u2: STORED },
      'consumer_accounts/u1/saved_cvs': { cv1: { name: 'A', read: { depth: 'base' } } },
      'consumer_accounts/u2/saved_cvs': { cv9: { name: 'Not mine' } }
    });
    const { auth } = fakeAuth();
    await deleteConsumerAccount('u1', { db: fake.db, auth });
    expect(fake.store['consumer_accounts/u1/saved_cvs']).toBeUndefined();
    expect(fake.store['consumer_accounts/u2/saved_cvs']).toEqual({ cv9: { name: 'Not mine' } });
  });

  it('deletes confirmed career profile versions with the account (openspec cv-confirm-form)', async () => {
    const fake = multiDb({
      consumer_accounts: { u1: STORED, u2: STORED },
      'consumer_accounts/u1/cv_versions': { '1': { version: 1 }, '2': { version: 2 } },
      'consumer_accounts/u2/cv_versions': { '1': { version: 1 } }
    });
    const { auth } = fakeAuth();
    await deleteConsumerAccount('u1', { db: fake.db, auth });
    expect(fake.deleted).toEqual(['consumer_accounts/u1']);
    expect(fake.store['consumer_accounts/u1/cv_versions']).toBeUndefined();
    expect(fake.store['consumer_accounts/u2/cv_versions']).toEqual({ '1': { version: 1 } });
  });

  it('deletes salary history with the account (openspec dashboard-history)', async () => {
    const fake = multiDb({
      consumer_accounts: { u1: STORED, u2: STORED },
      'consumer_accounts/u1/salary_history': { backfill: { amount: 54000 }, h2: { amount: 58000 } },
      'consumer_accounts/u2/salary_history': { h9: { amount: 1 } }
    });
    const { auth } = fakeAuth();
    await deleteConsumerAccount('u1', { db: fake.db, auth });
    expect(fake.store.consumer_accounts?.u1).toBeUndefined();
    expect(fake.store['consumer_accounts/u1/salary_history']).toBeUndefined();
    expect(fake.store['consumer_accounts/u2/salary_history']).toEqual({ h9: { amount: 1 } });
  });

  it('deletes path plans, comparisons and their versions with the account (openspec paths-compare)', async () => {
    const fake = multiDb({
      consumer_accounts: { u1: STORED, u2: STORED },
      'consumer_accounts/u1/path_unlocks': { '2134': { kind: 'paid' } },
      'consumer_accounts/u1/path_dive_jobs': { current: { status: 'ready' } },
      'consumer_accounts/u1/path_unlocks/2134/dives': { d1: { versionCount: 1 } },
      'consumer_accounts/u1/path_unlocks/2134/comparisons': { c1: { versionCount: 2 } },
      'consumer_accounts/u1/path_unlocks/2134/comparisons/c1/versions': {
        '1': { version: 1 },
        '2': { version: 2 }
      },
      'consumer_accounts/u2/path_unlocks/2134/comparisons': { c9: { versionCount: 1 } }
    });
    const { auth } = fakeAuth();
    await deleteConsumerAccount('u1', { db: fake.db, auth });
    for (const path of Object.keys(fake.store)) {
      expect(path.startsWith('consumer_accounts/u1/')).toBe(false);
    }
    expect(fake.store['consumer_accounts/u2/path_unlocks/2134/comparisons']).toEqual({
      c9: { versionCount: 1 }
    });
  });

  it('deletes reports, their versions and public links with the account (openspec report-framework)', async () => {
    const fake = multiDb({
      consumer_accounts: { u1: STORED, u2: STORED },
      'consumer_accounts/u1/reports': {
        cv_score: { toolId: 'cv_score', sharing: { publicId: 'linkFromReport000' } },
        p1: { toolId: 'make_your_case', sharing: { publicId: null } }
      },
      'consumer_accounts/u1/reports/p1/versions': { '1': { version: 1 } },
      public_report_links: {
        linkFromReport000: { uid: 'u1', reportId: 'cv_score' },
        orphanLinkOfU1000: { uid: 'u1', reportId: 'gone' },
        linkOfU2000000000: { uid: 'u2', reportId: 'cv_score' }
      }
    });
    const { auth } = fakeAuth();
    await deleteConsumerAccount('u1', { db: fake.db, auth });
    expect(fake.store['consumer_accounts/u1/reports']).toBeUndefined();
    expect(fake.store['consumer_accounts/u1/reports/p1/versions']).toBeUndefined();
    expect(fake.store.public_report_links).toEqual({
      linkOfU2000000000: { uid: 'u2', reportId: 'cv_score' }
    });
  });

  it('keeps the account when the public links cannot be deleted', async () => {
    const fake = multiDb(
      {
        consumer_accounts: { u1: STORED },
        public_report_links: { l1: { uid: 'u1', reportId: 'cv_score' } }
      },
      ['public_report_links']
    );
    const { auth, deleteUser } = fakeAuth();
    await expect(deleteConsumerAccount('u1', { db: fake.db, auth })).rejects.toThrow('unavailable');
    expect(fake.store.consumer_accounts?.u1).toBeDefined();
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it.each([
    ['a developer account', { api_accounts: { u1: { plan: 'free' } } }, undefined],
    ['an admin role in users', { users: { u1: { role: 'admin' } } }, undefined],
    ['an admin custom claim', {}, { admin: true }]
  ])('keeps the login of a user with %s', async (_label, extra, claims) => {
    const fake = multiDb({ consumer_accounts: { u1: STORED }, ...extra });
    const { auth, deleteUser } = fakeAuth(claims);
    await expect(deleteConsumerAccount('u1', { db: fake.db, auth })).resolves.toEqual({
      deleted: true,
      authDeleted: false
    });
    expect(fake.deleted).toEqual(['consumer_accounts/u1']);
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it('deletes the login of a user whose users doc holds another role', async () => {
    const fake = multiDb({ consumer_accounts: { u1: STORED }, users: { u1: { role: 'user' } } });
    const { auth, deleteUser } = fakeAuth({ admin: false });
    await deleteConsumerAccount('u1', { db: fake.db, auth });
    expect(deleteUser).toHaveBeenCalled();
  });

  it.each([
    ['api_accounts', undefined],
    ['users', undefined],
    ['auth', new Error('auth unavailable')]
  ])('deletes nothing when the %s check fails', async (collection, authError) => {
    const fake = multiDb(
      {
        consumer_accounts: { u1: STORED },
        'consumer_accounts/u1/saved_cvs': { cv1: { name: 'A' } },
        'consumer_accounts/u1/cv_versions': { '1': { version: 1 } },
        'consumer_accounts/u1/salary_history': { h1: { amount: 1 } }
      },
      collection === 'auth' ? [] : [collection]
    );
    const { auth, deleteUser } = fakeAuth(undefined, authError);
    await expect(deleteConsumerAccount('u1', { db: fake.db, auth })).rejects.toThrow('unavailable');
    expect(fake.deleted).toEqual([]);
    expect(deleteUser).not.toHaveBeenCalled();
    expect(fake.store.consumer_accounts?.u1).toBeDefined();
    expect(fake.store['consumer_accounts/u1/saved_cvs']).toEqual({ cv1: { name: 'A' } });
    expect(fake.store['consumer_accounts/u1/cv_versions']).toEqual({ '1': { version: 1 } });
    expect(fake.store['consumer_accounts/u1/salary_history']).toEqual({ h1: { amount: 1 } });
  });

  it('answers 404 and touches no login when there is no consumer profile', async () => {
    const fake = multiDb({ api_accounts: { u1: { plan: 'free' } } });
    const { auth, deleteUser } = fakeAuth();
    await expect(deleteConsumerAccount('u1', { db: fake.db, auth })).rejects.toMatchObject({
      statusCode: 404
    });
    expect(auth.getUser).not.toHaveBeenCalled();
    expect(deleteUser).not.toHaveBeenCalled();
  });
});

describe('the CV score fields (openspec cv-score)', () => {
  it('reads the career-profile consent and the monthly count', async () => {
    const { db } = fakeDb({
      u1: { aiProfileConsentAt: AT, scoreUsage: { month: '2026-12', count: 4 } }
    });
    await expect(getConsumerAccount('u1', { db })).resolves.toMatchObject({
      aiProfileConsentAt: AT,
      scoreUsage: { month: '2026-12', count: 4 }
    });
  });

  it.each([
    ['not an object', 'x'],
    ['a bad month', { month: 'Dec', count: 1 }],
    ['a count that is not whole', { month: '2026-12', count: 1.5 }],
    ['null', null]
  ])('reads a damaged monthly count (%s) as none', async (_label, scoreUsage) => {
    const { db } = fakeDb({ u1: { scoreUsage } });
    await expect(getConsumerAccount('u1', { db })).resolves.toMatchObject({ scoreUsage: null });
  });

  it('never reads a count below zero', async () => {
    const { db } = fakeDb({ u1: { scoreUsage: { month: '2026-12', count: -3 } } });
    await expect(getConsumerAccount('u1', { db })).resolves.toMatchObject({
      scoreUsage: { month: '2026-12', count: 0 }
    });
  });

  it('never lets PATCH /api/account set the consent or the count', async () => {
    const { db } = fakeDb({ u1: { ...EMPTY } });
    for (const body of [
      { aiProfileConsentAt: AT },
      { scoreUsage: { month: '2026-12', count: 0 } }
    ]) {
      await expect(updateConsumerProfile('u1', body, { db, now: NOW })).rejects.toMatchObject({
        statusCode: 400
      });
    }
  });

  it('limits scoring per IP and per user, with answers allowed more often', () => {
    expect(CONSUMER_IP_LIMITS).toMatchObject({ cvScore: 10, cvScoreAnswer: 60 });
    expect(CONSUMER_USER_LIMITS.cvScore).toEqual({ limit: 10, windowSeconds: 900 });
    expect(CONSUMER_USER_LIMITS.cvScoreAnswer).toEqual({ limit: 60, windowSeconds: 900 });
  });
});

describe('the free AI CV read', () => {
  it('reads an old profile with no free-read fields as unused', async () => {
    const { db } = fakeDb({ u1: { displayName: 'Sam', createdAt: AT, updatedAt: AT } });
    await expect(getConsumerAccount('u1', { db })).resolves.toMatchObject({
      freeCvReadUsedAt: null,
      freeCvReadDepth: null
    });
  });

  it('ignores a stored depth that is not one of the three', async () => {
    const { db } = fakeDb({ u1: { freeCvReadUsedAt: AT, freeCvReadDepth: 'max' } });
    await expect(getConsumerAccount('u1', { db })).resolves.toMatchObject({
      freeCvReadUsedAt: AT,
      freeCvReadDepth: null
    });
  });

  it('creates new profiles with the free read unused', async () => {
    const { db, docs } = fakeDb();
    await createConsumerAccount('u1', { db, now: NOW });
    expect(docs.u1).toMatchObject({ freeCvReadUsedAt: null, freeCvReadDepth: null });
  });

  it('never lets PATCH /api/account set the free read', async () => {
    const { db } = fakeDb({ u1: { ...EMPTY } });
    await expect(
      updateConsumerProfile('u1', { freeCvReadUsedAt: null }, { db, now: NOW })
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('limits AI reads per IP and per user', () => {
    expect(CONSUMER_IP_LIMITS).toMatchObject({
      pathsRead: 60,
      pathsUnlock: 10,
      pathsChosen: 30,
      pathsKept: 30,
      pathsDive: 10,
      pathsDiveStatus: 120,
      pathsDiveRead: 60
    });
    expect(CONSUMER_USER_LIMITS.pathsUnlock).toEqual({ limit: 10, windowSeconds: 900 });
    expect(CONSUMER_USER_LIMITS.pathsDive).toEqual({ limit: 10, windowSeconds: 900 });
    expect(CONSUMER_IP_LIMITS.cvRead).toBe(10);
    expect(CONSUMER_USER_LIMITS.cvRead).toEqual({ limit: 5, windowSeconds: 900 });
  });

  it('limits the saved-CV routes per IP, and saving per user too', () => {
    expect(CONSUMER_IP_LIMITS).toMatchObject({
      cvList: 60,
      cvSave: 20,
      cvUpdate: 30,
      cvDelete: 20
    });
    expect(CONSUMER_USER_LIMITS.cvSave).toEqual({ limit: 20, windowSeconds: 900 });
  });
});

// openspec credits: the once-per-email record outlives the account
describe('the once-per-email record', () => {
  const CLAIM_ID = hashConsumerEmail('Sam@Example.com', 'test-secret');
  const fakeAuth = (email: string | null = 'sam@example.com'): Auth =>
    ({
      getUser: vi.fn(async () => ({ uid: 'u1', email: email ?? undefined })),
      deleteUser: vi.fn(async () => undefined)
    }) as unknown as Auth;

  it('shows a free read used on a deleted account as used, without writing', async () => {
    const fake = multiDb({
      consumer_accounts: { u1: STORED },
      consumer_email_claims: {
        [CLAIM_ID]: { freeCvReadUsed: true, freeCvReadUsedAt: '2026-12-01T00:00:00.000Z' }
      }
    });
    await expect(
      getConsumerAccount('u1', { db: fake.db, email: ' sam@example.com ' })
    ).resolves.toMatchObject({ freeCvReadUsedAt: '2026-12-01T00:00:00.000Z' });
    expect(fake.writes).toBe(0);
    // without the email, or for another email, the account's own field stands
    await expect(getConsumerAccount('u1', { db: fake.db })).resolves.toMatchObject({
      freeCvReadUsedAt: null
    });
    await expect(
      getConsumerAccount('u1', { db: fake.db, email: 'other@example.com' })
    ).resolves.toMatchObject({ freeCvReadUsedAt: null });
  });

  it("keeps the account's own date, and falls back to createdAt when the record has none", async () => {
    const used = { ...STORED, freeCvReadUsedAt: '2026-12-10T00:00:00.000Z' };
    const fake = multiDb({
      consumer_accounts: { u1: used, u2: STORED },
      consumer_email_claims: { [CLAIM_ID]: { freeCvReadUsed: true } }
    });
    await expect(
      getConsumerAccount('u1', { db: fake.db, email: 'sam@example.com' })
    ).resolves.toMatchObject({ freeCvReadUsedAt: '2026-12-10T00:00:00.000Z' });
    await expect(
      getConsumerAccount('u2', { db: fake.db, email: 'sam@example.com' })
    ).resolves.toMatchObject({ freeCvReadUsedAt: AT });
  });

  it('starts a re-joined account with its free read already used', async () => {
    const fake = multiDb({
      consumer_email_claims: {
        [CLAIM_ID]: { freeCvReadUsed: true, freeCvReadUsedAt: '2026-12-01T00:00:00.000Z' }
      }
    });
    const { profile } = await createConsumerAccount('u1', {
      db: fake.db,
      email: 'sam@example.com',
      now: NOW
    });
    expect(profile.freeCvReadUsedAt).toBe('2026-12-01T00:00:00.000Z');
    expect(fake.store.consumer_accounts?.u1).toMatchObject({
      freeCvReadUsedAt: '2026-12-01T00:00:00.000Z'
    });
    const fresh = multiDb({});
    const created = await createConsumerAccount('u2', {
      db: fresh.db,
      email: 'new@example.com',
      now: NOW
    });
    expect(created.profile.freeCvReadUsedAt).toBeNull();
  });

  it('writes the record from the account before deleting it, and keeps it afterwards', async () => {
    const fake = multiDb({
      consumer_accounts: {
        u1: {
          ...STORED,
          freeCvReadUsedAt: '2026-12-02T00:00:00.000Z',
          welcomeCreditsGrantedAt: '2026-12-03T00:00:00.000Z'
        }
      },
      'consumer_accounts/u1/credit_ledger': { welcome: { kind: 'welcome', amount: 10 } }
    });
    await deleteConsumerAccount('u1', { db: fake.db, auth: fakeAuth('Sam@Example.com') });
    expect(fake.store['consumer_accounts/u1/credit_ledger']).toBeUndefined();
    expect(fake.store.consumer_email_claims?.[CLAIM_ID]).toEqual({
      freeCvReadUsed: true,
      freeCvReadUsedAt: '2026-12-02T00:00:00.000Z',
      welcomeCreditsGranted: true,
      welcomeCreditsGrantedAt: '2026-12-03T00:00:00.000Z'
    });
  });

  it('writes nothing for an account that used neither, or a login with no email', async () => {
    const unused = multiDb({ consumer_accounts: { u1: STORED } });
    await deleteConsumerAccount('u1', { db: unused.db, auth: fakeAuth() });
    expect(unused.store.consumer_email_claims).toBeUndefined();
    const noEmail = multiDb({
      consumer_accounts: { u1: { ...STORED, freeCvReadUsedAt: AT } }
    });
    await deleteConsumerAccount('u1', { db: noEmail.db, auth: fakeAuth(null) });
    expect(noEmail.store.consumer_email_claims).toBeUndefined();
  });

  it('deletes nothing when the record cannot be written', async () => {
    const fake = multiDb({ consumer_accounts: { u1: { ...STORED, freeCvReadUsedAt: AT } } }, [
      'consumer_email_claims'
    ]);
    await expect(deleteConsumerAccount('u1', { db: fake.db, auth: fakeAuth() })).rejects.toThrow(
      'unavailable'
    );
    expect(fake.deleted).toEqual([]);
    expect(fake.store.consumer_accounts?.u1).toBeDefined();
  });
});

describe('places and take-home settings (openspec money-and-place)', () => {
  const setup = (account: Record<string, unknown> = {}): ReturnType<typeof multiDb> =>
    multiDb({ consumer_accounts: { u1: { ...STORED, ...account } } });

  it.each([
    ['a town', 'Reading', 'E06000038', 'South East', 'E12000008'],
    ['a district', 'Warwick', 'E07000222', 'West Midlands', 'E12000005'],
    ['a county name with no code', 'Warwickshire', null, 'West Midlands', 'E12000005'],
    ['a Northern Ireland town', 'Belfast', 'N09000003', 'Northern Ireland', 'N92000002'],
    ['a region already', 'East of England', 'E12000006', 'East of England', 'E12000006']
  ])('reads %s saved before 9a as its region', (_label, location, gss, name, regionGss) => {
    expect(resolveStoredWorkRegion(location, gss)).toEqual({ name, gss: regionGss });
    expect(toProfile('u1', { location, locationGss: gss } as never)).toMatchObject({
      location: name,
      locationGss: regionGss
    });
  });

  it('reads a UK-wide or missing place as none', () => {
    expect(resolveStoredWorkRegion('United Kingdom', 'K02000001')).toEqual({
      name: null,
      gss: null
    });
    expect(resolveStoredWorkRegion(null, null)).toEqual({ name: null, gss: null });
    expect(resolveStoredWorkRegion(42, {})).toEqual({ name: null, gss: null });
  });

  it('converts an older town on read without writing anything', async () => {
    const fake = setup({ location: 'Reading', locationGss: 'E06000038' });
    await expect(getConsumerAccount('u1', { db: fake.db })).resolves.toMatchObject({
      location: 'South East',
      locationGss: 'E12000008'
    });
    expect(fake.writes).toBe(0);
    expect(fake.store.consumer_accounts?.u1).toMatchObject({ location: 'Reading' });
  });

  it('saves the converted region with the next change', async () => {
    const fake = setup({ location: 'Reading', locationGss: 'E06000038' });
    await updateConsumerProfile('u1', { pensionPct: 5 }, { db: fake.db });
    expect(fake.store.consumer_accounts?.u1).toMatchObject({
      location: 'South East',
      locationGss: 'E12000008',
      pensionPct: 5
    });
  });

  it("doesn't rewrite a place that is already a region", async () => {
    const fake = setup({ location: 'London', locationGss: 'E12000007' });
    await updateConsumerProfile('u1', { pensionPct: 5 }, { db: fake.db });
    expect(fake.store.consumer_accounts?.u1).toMatchObject({ location: 'London' });
  });

  it('ignores a stored home region that is not one of the 12, or one kept beside "I live where I work"', () => {
    expect(
      toProfile('u1', { homeLocation: 'Reading', homeLocationGss: 'E06000038' } as never)
    ).toMatchObject({ homeLocation: null, homeLocationGss: null });
    expect(
      toProfile('u1', {
        homeLocation: 'South East',
        homeLocationGss: 'E12000008',
        liveWhereYouWork: true
      } as never)
    ).toMatchObject({ homeLocation: null, homeLocationGss: null, liveWhereYouWork: true });
  });

  it('reads damaged take-home settings as none', () => {
    expect(
      toProfile('u1', { studentLoan: 'plan9', pensionPct: 500, pensionMethod: 'cash' } as never)
    ).toMatchObject({ studentLoan: null, pensionPct: null, pensionMethod: null });
  });

  it('saves work and home regions and take-home settings', async () => {
    const fake = setup();
    const profile = await updateConsumerProfile(
      'u1',
      {
        workRegionGss: 'E12000007',
        liveWhereYouWork: false,
        homeRegionGss: 'E12000008',
        studentLoan: 'plan2',
        pensionPct: 5,
        pensionMethod: 'salary_sacrifice'
      },
      { db: fake.db }
    );
    const expected = {
      location: 'London',
      locationGss: 'E12000007',
      homeLocation: 'South East',
      homeLocationGss: 'E12000008',
      liveWhereYouWork: false,
      studentLoan: 'plan2',
      pensionPct: 5,
      pensionMethod: 'salary_sacrifice'
    };
    expect(profile).toMatchObject(expected);
    expect(fake.store.consumer_accounts?.u1).toMatchObject(expected);
  });

  it('takes the work region by name, any case, through the older key', async () => {
    const fake = setup();
    const profile = await updateConsumerProfile('u1', { location: 'north west' }, { db: fake.db });
    expect(profile).toMatchObject({ location: 'North West', locationGss: 'E12000002' });
  });

  it('accepts the same region sent under both keys, and clears it with null', async () => {
    const fake = setup();
    const both = await updateConsumerProfile(
      'u1',
      { location: 'Scotland', workRegionGss: 'S92000003' },
      { db: fake.db }
    );
    expect(both.locationGss).toBe('S92000003');
    const cleared = await updateConsumerProfile('u1', { workRegionGss: null }, { db: fake.db });
    expect(cleared).toMatchObject({ location: null, locationGss: null });
  });

  it('clears the home region when "I live where I work" is ticked', async () => {
    const fake = setup({ homeLocation: 'South East', homeLocationGss: 'E12000008' });
    const profile = await updateConsumerProfile('u1', { liveWhereYouWork: true }, { db: fake.db });
    expect(profile).toMatchObject({
      liveWhereYouWork: true,
      homeLocation: null,
      homeLocationGss: null
    });
  });

  it('unticks "I live where I work" when a home region is chosen', async () => {
    const fake = setup({ liveWhereYouWork: true });
    const profile = await updateConsumerProfile(
      'u1',
      { homeRegionGss: 'E12000008' },
      { db: fake.db }
    );
    expect(profile).toMatchObject({ liveWhereYouWork: false, homeLocation: 'South East' });
    const cleared = await updateConsumerProfile('u1', { homeRegionGss: null }, { db: fake.db });
    expect(cleared).toMatchObject({ homeLocation: null, homeLocationGss: null });
    const unticked = await updateConsumerProfile(
      'u1',
      { liveWhereYouWork: false },
      { db: fake.db }
    );
    expect(unticked.liveWhereYouWork).toBe(false);
  });

  it('clears take-home settings with "none", an empty pension and null', async () => {
    const fake = setup({ studentLoan: 'plan2', pensionPct: 5, pensionMethod: 'net_pay' });
    const profile = await updateConsumerProfile(
      'u1',
      { studentLoan: 'none', pensionPct: '', pensionMethod: null },
      { db: fake.db }
    );
    expect(profile).toMatchObject({ studentLoan: null, pensionPct: null, pensionMethod: null });
  });

  it.each([
    ['a town', { location: 'Warwick' }, 'invalid-location'],
    ['a home district', { homeRegionGss: 'E07000222' }, 'invalid-home-location'],
    ['a bad loan plan', { studentLoan: 'plan9' }, 'invalid-student-loan'],
    ['a bad pension', { pensionPct: 101 }, 'invalid-pension-pct'],
    ['a bad pension method', { pensionMethod: 'cash' }, 'invalid-pension-method']
  ])('tags %s so the page can say so', async (_label, body, reason) => {
    const fake = setup();
    await expect(updateConsumerProfile('u1', body, { db: fake.db })).rejects.toMatchObject({
      statusCode: 400,
      data: { reason }
    });
    expect(fake.writes).toBe(0);
  });
});

describe('US accounts (openspec us-accounts-profile)', () => {
  const LATER = NOW + 60_000;
  const LATER_AT = new Date(LATER).toISOString();
  const HISTORY = 'consumer_accounts/u1/salary_history';
  const USA_GROUPS = { '15-1252': { group_name: 'Software Developers' } };
  const RATE = { usdPerGbp: 1.27, date: '2026-12-24' };
  const setup = (account: Record<string, unknown> = STORED): ReturnType<typeof multiDb> =>
    multiDb({
      consumer_accounts: { u1: { ...account } },
      uk_job_groups: GROUPS,
      usa_job_groups: USA_GROUPS
    });
  const save = (
    fake: ReturnType<typeof multiDb>,
    body: Record<string, unknown>
  ): ReturnType<typeof updateConsumerProfile> =>
    updateConsumerProfile('u1', body, { db: fake.db, now: LATER });
  const rejects = async (
    fake: ReturnType<typeof multiDb>,
    body: Record<string, unknown>,
    reason?: string
  ): Promise<void> => {
    const before = structuredClone(fake.store.consumer_accounts?.u1);
    await expect(save(fake, body)).rejects.toMatchObject({
      statusCode: 400,
      ...(reason ? { data: { reason } } : {})
    });
    expect(fake.store.consumer_accounts?.u1).toEqual(before);
  };
  // Jordan: works and lives in California, paid in dollars
  const JORDAN = {
    jobTitle: 'Software engineer',
    socCode: '15-1252',
    workRegionGss: 'US-CA',
    liveWhereYouWork: true,
    paidSalary: 142000,
    payCurrency: 'USD'
  };
  // Sam: lives in the North West, works for a California job, paid in dollars
  const SAM = {
    jobTitle: 'Software engineer',
    socCode: '15-1252',
    workRegionGss: 'US-CA',
    liveWhereYouWork: false,
    homeRegionGss: 'E12000002',
    homeSocCode: '2134',
    paidSalary: 95000,
    payCurrency: 'USD',
    salary: 75000
  };

  beforeEach(() => {
    enabled = true;
    usEnabled = true;
    mockLatestRate.mockReset().mockResolvedValue(RATE);
  });

  describe('with US accounts off', () => {
    beforeEach(() => {
      usEnabled = false;
    });

    it.each([
      [{ workRegionGss: 'US-CA' }, 'invalid-location'],
      [{ location: 'California' }, 'invalid-location'],
      [{ homeRegionGss: 'US-NY' }, 'invalid-home-location'],
      [{ payCurrency: 'USD' }, 'invalid-pay-currency'],
      [{ country: 'usa' }, undefined]
    ])('refuses %o, writing nothing', async (body, reason) => {
      await rejects(setup(), body, reason);
    });

    it('still saves pounds as before, writing none of the new fields', async () => {
      const fake = setup();
      await save(fake, { salary: 54000, payCurrency: 'GBP' });
      const stored = fake.store.consumer_accounts?.u1 ?? {};
      expect(stored.salary).toBe(54000);
      expect(stored).not.toHaveProperty('paidSalary');
      expect(stored).not.toHaveProperty('payCurrency');
      expect(stored).not.toHaveProperty('salaryConversion');
    });
  });

  it.each(['US-PR', 'US-GU', 'US-VI', 'Puerto Rico'])(
    'always refuses the territory %s',
    async (place) => {
      await rejects(setup(), { workRegionGss: place }, 'invalid-location');
      await rejects(setup(), { homeRegionGss: place }, 'invalid-home-location');
      await rejects(setup(), { location: place }, 'invalid-location');
    }
  );

  it('saves a California work place, a US job group and dollars, with no conversion', async () => {
    const fake = setup();
    const profile = await save(fake, JORDAN);
    expect(profile).toMatchObject({
      country: 'usa',
      location: 'California',
      locationGss: 'US-CA',
      socCode: '15-1252',
      matchedRole: 'Software Developers',
      payCurrency: 'USD',
      paidSalary: 142000,
      salary: 142000,
      salaryConversion: null,
      homeSocCode: null
    });
    expect(fake.store.consumer_accounts?.u1).toMatchObject({
      country: 'usa',
      payCurrency: 'USD',
      paidSalary: 142000,
      salary: 142000
    });
    expect(mockLatestRate).not.toHaveBeenCalled();
    expect(Object.values(fake.store[HISTORY] ?? {})).toEqual([
      { amount: 142000, currency: 'USD', date: LATER_AT, source: 'onboarding', roleTitle: null }
    ]);
  });

  it('defaults the pay currency to where they live, and finds a state by name', async () => {
    const fake = setup();
    const profile = await save(fake, { location: 'california', salary: 120000 });
    expect(profile).toMatchObject({ country: 'usa', payCurrency: 'USD', paidSalary: 120000 });
  });

  it('keeps a pounds salary saved while US accounts were off in pounds when they move to the US', async () => {
    // saved before the switch: a salary and no currency on the stored account
    const fake = setup();
    usEnabled = false;
    await save(fake, { salary: 50000 });
    expect(fake.store.consumer_accounts?.u1).not.toHaveProperty('payCurrency');
    usEnabled = true;
    // living in California now: the pounds need converting, which the user confirms
    await rejects(
      fake,
      { homeRegionGss: 'US-CA', liveWhereYouWork: false },
      'salary-confirmation-required'
    );
    await rejects(
      fake,
      { workRegionGss: 'US-CA', liveWhereYouWork: true },
      'salary-confirmation-required'
    );
    const profile = await save(fake, { homeRegionGss: 'US-CA', salary: 63500 });
    expect(profile).toMatchObject({ payCurrency: 'GBP', paidSalary: 50000, salary: 63500 });
  });

  it('defaults to pounds for a US job done from the UK, with nothing to convert', async () => {
    const fake = setup();
    const profile = await save(fake, {
      workRegionGss: 'US-CA',
      homeRegionGss: 'E12000002',
      salary: 75000
    });
    expect(profile).toMatchObject({
      country: 'usa',
      payCurrency: 'GBP',
      paidSalary: 75000,
      salary: 75000,
      salaryConversion: null
    });
    expect(mockLatestRate).not.toHaveBeenCalled();
  });

  it('refuses a UK code for a US job, and the other way round', async () => {
    await rejects(setup(), { ...JORDAN, socCode: '2134' }, 'invalid-soc-code');
    await rejects(setup(), { socCode: '15-1252' }, 'invalid-soc-code');
  });

  it('keeps both job groups and the confirmed pounds when work and home differ', async () => {
    const fake = setup();
    const profile = await save(fake, SAM);
    expect(profile).toMatchObject({
      country: 'usa',
      homeLocationGss: 'E12000002',
      homeSocCode: '2134',
      homeMatchedRole: 'Programmers and software development professionals',
      payCurrency: 'USD',
      paidSalary: 95000,
      salary: 75000,
      salaryConversion: { usdPerGbp: 1.27, rateDate: '2026-12-24', calculatedAmount: 74803 }
    });
    expect(Object.values(fake.store[HISTORY] ?? {})).toEqual([
      {
        amount: 95000,
        currency: 'USD',
        homeAmount: 75000,
        homeCurrency: 'GBP',
        fxUsdPerGbp: 1.27,
        fxRateDate: '2026-12-24',
        date: LATER_AT,
        source: 'onboarding',
        roleTitle: null
      }
    ]);
  });

  it('records a new confirmed gross where they live, with the pay unchanged', async () => {
    const fake = setup();
    await save(fake, SAM);
    // the same $95,000, but their payslip says £76,000
    await save(fake, { paidSalary: 95000, payCurrency: 'USD', salary: 76000 });
    const entries = Object.values(fake.store[HISTORY] ?? {}) as { homeAmount?: number }[];
    expect(entries.map((entry) => entry.homeAmount)).toContain(76000);
    // and an edit that resends the same figures adds nothing
    const count = entries.length;
    await save(fake, { jobTitle: 'Staff Software Engineer', salary: 76000, paidSalary: 95000 });
    expect(Object.values(fake.store[HISTORY] ?? {})).toHaveLength(count);
  });

  it('refuses a new pay currency without an amount in it, rather than relabel the salary', async () => {
    const fake = setup();
    await save(fake, { salary: 50000 });
    await rejects(
      fake,
      { workRegionGss: 'US-CA', liveWhereYouWork: true, payCurrency: 'USD' },
      'salary-confirmation-required'
    );
    const profile = await save(fake, {
      workRegionGss: 'US-CA',
      liveWhereYouWork: true,
      payCurrency: 'USD',
      paidSalary: 63500
    });
    expect(profile).toMatchObject({ payCurrency: 'USD', paidSalary: 63500, salary: 63500 });
  });

  it('keeps the saved rate when an unrelated edit resends the same pay', async () => {
    const fake = setup();
    await save(fake, SAM);
    mockLatestRate.mockClear();
    // today's rate is unreachable: an edit that doesn't move pay must still save
    mockLatestRate.mockRejectedValue(new Error('ECB down'));
    const profile = await save(fake, {
      jobTitle: 'Staff Software Engineer',
      paidSalary: 95000,
      payCurrency: 'USD',
      salary: 75000
    });
    expect(profile).toMatchObject({
      jobTitle: 'Staff Software Engineer',
      salary: 75000,
      salaryConversion: { usdPerGbp: 1.27, rateDate: '2026-12-24', calculatedAmount: 74803 }
    });
    expect(mockLatestRate).not.toHaveBeenCalled();
  });

  it('keeps the confirmed gross and its rate through a move within the same country', async () => {
    const fake = setup();
    await save(fake, SAM);
    mockLatestRate.mockClear();
    const profile = await save(fake, { homeRegionGss: 'E12000007' });
    expect(profile).toMatchObject({
      homeLocationGss: 'E12000007',
      salary: 75000,
      salaryConversion: { usdPerGbp: 1.27, rateDate: '2026-12-24', calculatedAmount: 74803 }
    });
    expect(mockLatestRate).not.toHaveBeenCalled();
  });

  it('refuses a pay change in another currency without the confirmed gross', async () => {
    const fake = setup();
    await save(fake, SAM);
    await rejects(fake, { paidSalary: 99000 }, 'salary-confirmation-required');
    // paid in pounds, the home currency: nothing to confirm, and no conversion
    const profile = await save(fake, { payCurrency: 'GBP', paidSalary: 74000 });
    expect(profile).toMatchObject({ paidSalary: 74000, salary: 74000, salaryConversion: null });
  });

  it('refuses a first cross-currency save without the confirmed gross, and a null one', async () => {
    const { salary: _, ...unconfirmed } = SAM;
    await rejects(setup(), unconfirmed, 'salary-confirmation-required');
    await rejects(setup(), { ...SAM, salary: null });
  });

  it('keeps the conversion when nothing about pay changes, and recomputes it on a correction', async () => {
    const fake = setup();
    await save(fake, SAM);
    mockLatestRate.mockClear();
    await save(fake, { jobTitle: 'Senior software engineer' });
    expect(mockLatestRate).not.toHaveBeenCalled();
    const corrected = await save(fake, { salary: 76000 });
    expect(corrected.salary).toBe(76000);
    expect(mockLatestRate).toHaveBeenCalledTimes(1);
    // a new confirmed gross is a changed salary (dashboard-history spec): it's recorded
    expect(Object.keys(fake.store[HISTORY] ?? {})).toHaveLength(2);
  });

  it('clears the home job group when home and work end up in one country', async () => {
    const fake = setup();
    await save(fake, SAM);
    const profile = await save(fake, { liveWhereYouWork: true, salary: 95000 });
    expect(profile).toMatchObject({
      homeSocCode: null,
      homeMatchedRole: null,
      salary: 95000,
      salaryConversion: null
    });
  });

  it('ignores a home job group while home and work share a country', async () => {
    const fake = setup();
    const profile = await save(fake, { ...JORDAN, homeSocCode: '2134' });
    expect(profile.homeSocCode).toBeNull();
  });

  it('refuses a home job group from the wrong country, and clears one on null', async () => {
    const fake = setup();
    await rejects(fake, { ...SAM, homeSocCode: '15-1252' }, 'invalid-home-soc-code');
    await save(fake, SAM);
    expect((await save(fake, { homeSocCode: null })).homeMatchedRole).toBeNull();
  });

  it('clears a match left over from the other country when the work place moves', async () => {
    const fake = setup({ ...STORED, socCode: '2134', matchedRole: 'Programmers', jobTitle: 'Dev' });
    const profile = await save(fake, { workRegionGss: 'US-NY' });
    expect(profile).toMatchObject({
      country: 'usa',
      socCode: null,
      matchedRole: null,
      jobTitle: 'Dev'
    });
  });

  it('moves back to the UK and pounds, dropping the US match and the country', async () => {
    const fake = setup();
    await save(fake, JORDAN);
    const profile = await save(fake, {
      workRegionGss: 'E12000007',
      payCurrency: 'GBP',
      paidSalary: 90000
    });
    expect(profile).toMatchObject({
      country: 'uk',
      socCode: null,
      payCurrency: 'GBP',
      paidSalary: 90000,
      salary: 90000
    });
  });

  it('refuses a paid figure that is not a salary, and different paid and salary in one currency', async () => {
    await rejects(setup(), { ...JORDAN, paidSalary: -5 });
    await rejects(setup(), { ...JORDAN, salary: 100 });
  });

  it('clears both figures together', async () => {
    const fake = setup();
    await save(fake, SAM);
    const profile = await save(fake, { paidSalary: null });
    expect(profile).toMatchObject({ paidSalary: null, salary: null, salaryConversion: null });
    await rejects(fake, { salary: 5000 });
  });

  it("passes a rate failure through as the endpoint's error, writing nothing", async () => {
    mockLatestRate.mockRejectedValueOnce(
      Object.assign(new Error('Exchange rate data temporarily unavailable.'), { statusCode: 503 })
    );
    const fake = setup();
    await expect(save(fake, SAM)).rejects.toMatchObject({ statusCode: 503 });
    expect(fake.store.consumer_accounts?.u1).toEqual(STORED);
  });

  it('reads a US profile and a damaged conversion', () => {
    const profile = toProfile('u1', {
      ...STORED,
      location: 'Texas',
      locationGss: 'US-TX',
      homeLocationGss: 'E12000007',
      payCurrency: 'USD',
      paidSalary: 100000,
      salary: 78000,
      salaryConversion: { usdPerGbp: 'x' } as never
    } as never);
    expect(profile).toMatchObject({
      country: 'usa',
      location: 'Texas',
      homeLocation: 'London',
      paidSalary: 100000,
      salaryConversion: null
    });
  });
});

describe('US take-home settings (openspec us-take-home-living)', () => {
  const setup = (account: Record<string, unknown> = STORED): ReturnType<typeof multiDb> =>
    multiDb({ consumer_accounts: { u1: { ...account } }, uk_job_groups: GROUPS });
  const save = (
    fake: ReturnType<typeof multiDb>,
    body: Record<string, unknown>
  ): ReturnType<typeof updateConsumerProfile> =>
    updateConsumerProfile('u1', body, { db: fake.db, now: NOW + 60_000 });

  beforeEach(() => {
    enabled = true;
    usEnabled = true;
  });

  it('reads an older account without them as unset, writing nothing', async () => {
    const fake = setup();
    expect(toProfile('u1', STORED as never)).toMatchObject({
      filingStatus: null,
      retirement401kPct: null
    });
    await getConsumerAccount('u1', { db: fake.db });
    expect(fake.store.consumer_accounts?.u1).not.toHaveProperty('filingStatus');
    expect(fake.store.consumer_accounts?.u1).not.toHaveProperty('retirement401kPct');
  });

  it('reads damaged values as unset', () => {
    expect(
      toProfile('u1', { ...STORED, filingStatus: 'married', retirement401kPct: 140 } as never)
    ).toMatchObject({ filingStatus: null, retirement401kPct: null });
  });

  it('saves a filing status and a 401(k) %, and clears them', async () => {
    const fake = setup();
    expect(
      await save(fake, { filingStatus: 'head_of_household', retirement401kPct: 6.5 })
    ).toMatchObject({ filingStatus: 'head_of_household', retirement401kPct: 6.5 });
    expect(fake.store.consumer_accounts?.u1).toMatchObject({
      filingStatus: 'head_of_household',
      retirement401kPct: 6.5
    });
    expect(await save(fake, { filingStatus: 'default', retirement401kPct: '' })).toMatchObject({
      filingStatus: null,
      retirement401kPct: null
    });
    expect(await save(fake, { filingStatus: 'single', retirement401kPct: 0 })).toMatchObject({
      filingStatus: 'single',
      retirement401kPct: 0
    });
  });

  it.each([
    [{ filingStatus: 'married_filing_jointly' }, 'invalid-filing-status'],
    [{ filingStatus: 3 }, 'invalid-filing-status'],
    [{ retirement401kPct: -1 }, 'invalid-retirement-401k-pct'],
    [{ retirement401kPct: 100.5 }, 'invalid-retirement-401k-pct'],
    [{ retirement401kPct: '6' }, 'invalid-retirement-401k-pct']
  ])('refuses %o, writing nothing', async (body, reason) => {
    const fake = setup();
    const before = structuredClone(fake.store.consumer_accounts?.u1);
    await expect(save(fake, body)).rejects.toMatchObject({ statusCode: 400, data: { reason } });
    expect(fake.store.consumer_accounts?.u1).toEqual(before);
  });

  it('refuses them while US accounts are off', async () => {
    usEnabled = false;
    for (const body of [{ filingStatus: 'single' }, { retirement401kPct: 5 }]) {
      const fake = setup();
      await expect(save(fake, body)).rejects.toMatchObject({
        statusCode: 400,
        statusMessage: 'Nothing to update.'
      });
      expect(fake.store.consumer_accounts?.u1).not.toHaveProperty('filingStatus');
    }
  });

  it('keeps both countries’ settings through a move and back', async () => {
    const fake = setup({
      ...STORED,
      studentLoan: 'plan2',
      pensionPct: 5,
      pensionMethod: 'net_pay'
    });
    await save(fake, { filingStatus: 'head_of_household', retirement401kPct: 8 });
    await save(fake, {
      workRegionGss: 'US-CA',
      liveWhereYouWork: true,
      paidSalary: 120000,
      payCurrency: 'USD'
    });
    const inUs = await save(fake, { retirement401kPct: 10 });
    expect(inUs).toMatchObject({
      country: 'usa',
      studentLoan: 'plan2',
      pensionPct: 5,
      pensionMethod: 'net_pay',
      filingStatus: 'head_of_household',
      retirement401kPct: 10
    });
    const back = await save(fake, {
      workRegionGss: 'E12000007',
      liveWhereYouWork: true,
      paidSalary: 60000,
      payCurrency: 'GBP'
    });
    expect(back).toMatchObject({
      country: 'uk',
      studentLoan: 'plan2',
      pensionPct: 5,
      filingStatus: 'head_of_household',
      retirement401kPct: 10
    });
  });

  it('goes with the account when it is deleted', async () => {
    const fake = multiDb({
      consumer_accounts: {
        u1: { ...STORED, filingStatus: 'single', retirement401kPct: 5, pensionPct: 4 }
      }
    });
    const auth = {
      getUser: vi.fn(async () => ({ uid: 'u1', customClaims: undefined })),
      deleteUser: vi.fn(async () => undefined)
    } as unknown as Auth;
    await deleteConsumerAccount('u1', { db: fake.db, auth });
    expect(fake.deleted).toContain('consumer_accounts/u1');
    expect(fake.store.consumer_accounts?.u1).toBeUndefined();
  });
});

describe('credits currency and sales tax switch (openspec us-credits)', () => {
  const place = (
    country: 'uk' | 'usa',
    locationGss: string,
    homeLocationGss: string | null = null
  ): Parameters<typeof creditsCurrencyOf>[0] => ({
    country,
    locationGss,
    homeLocationGss,
    liveWhereYouWork: homeLocationGss === null
  });

  beforeEach(() => {
    enabled = true;
    usEnabled = true;
    taxEnabled = false;
  });

  it('charges where the user lives while US accounts are on', () => {
    expect(creditsCurrencyOf(place('usa', 'US-CA'))).toBe('USD');
    expect(creditsCurrencyOf(place('uk', 'E12000007'))).toBe('GBP');
    // works in California, lives in the North West
    expect(creditsCurrencyOf(place('usa', 'US-CA', 'E12000002'))).toBe('GBP');
    // works in London, lives in New York
    expect(creditsCurrencyOf(place('uk', 'E12000007', 'US-NY'))).toBe('USD');
  });

  it('charges pounds while US accounts are off', () => {
    usEnabled = false;
    expect(creditsCurrencyOf(place('usa', 'US-CA'))).toBe('GBP');
  });

  it('reads the sales tax switch only with US accounts on', () => {
    expect(isConsumerCreditsTaxEnabled()).toBe(false);
    taxEnabled = true;
    expect(isConsumerCreditsTaxEnabled()).toBe(true);
    usEnabled = false;
    expect(isConsumerCreditsTaxEnabled()).toBe(false);
  });
});
