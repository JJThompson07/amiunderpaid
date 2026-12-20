// Confirmed career profile versions against an in-memory Firestore fake: paths, sub-collections and
// transactions (reads first, writes applied at the end, all or nothing), recording every path the
// transaction reads so a test can prove no lookup runs inside it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import {
  type ConfirmedCvProfile,
  type ConfirmedRole,
  CV_PROFILE_LIST_LIMITS,
  CV_VERSION_MAX_KEEP,
  type CvVersionSaveRequest
} from '../../../../shared/utils/cvConfirm';

vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);
vi.mock('../../firebase', () => ({ useAdminFirestore: (): never => undefined as never }));
const getTransferFactorForSocs = vi.fn();
vi.mock('../../skills', () => ({ getTransferFactorForSocs }));
const resolveUkJobGroup = vi.fn();
vi.mock('../../consumer/account', () => ({
  CONSUMER_ACCOUNTS_COLLECTION: 'consumer_accounts',
  resolveUkJobGroup
}));

const { CV_VERSIONS_COLLECTION, listCvVersions, saveCvVersion, transferFactorsFor } =
  await import('../versions');

type Data = Record<string, unknown>;
type Docs = Map<string, Data>;

const fakeDb = (
  docs: Docs = new Map()
): { db: Firestore; docs: Docs; transactionReads: string[] } => {
  const transactionReads: string[] = [];
  const docRef = (path: string): Data => ({
    id: path.split('/').at(-1),
    path,
    collection: (name: string) => collectionRef(`${path}/${name}`),
    get: async () => snapshotOf(path)
  });
  const snapshotOf = (path: string): Data => ({
    id: path.split('/').at(-1),
    ref: docRef(path),
    exists: docs.has(path),
    data: (): Data | undefined => docs.get(path)
  });
  const childrenOf = (path: string): string[] =>
    [...docs.keys()].filter(
      (key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/')
    );
  const collectionRef = (path: string): Data => ({
    path,
    isCollection: true,
    doc: (id: string) => docRef(`${path}/${id}`),
    get: async () => ({ docs: childrenOf(path).map(snapshotOf) })
  });
  const db = {
    collection: (name: string) => collectionRef(name),
    runTransaction: async <T>(fn: (transaction: object) => Promise<T>): Promise<T> => {
      const writes: (() => void)[] = [];
      const ref = (target: Data): string => target.path as string;
      const result = await fn({
        get: async (target: Data) => {
          transactionReads.push(ref(target));
          return target.isCollection
            ? { docs: childrenOf(ref(target)).map(snapshotOf) }
            : snapshotOf(ref(target));
        },
        create: (target: Data, data: Data) => {
          writes.push(() => {
            if (docs.has(ref(target))) {
              throw new Error('already exists');
            }
            docs.set(ref(target), data);
          });
        },
        delete: (target: Data) => {
          writes.push(() => docs.delete(ref(target)));
        }
      });
      for (const write of writes) {
        write();
      }
      return result;
    }
  } as unknown as Firestore;
  return { db, docs, transactionReads };
};

const NOW = Date.UTC(2026, 11, 20, 9);
const ACCOUNT = 'consumer_accounts/u1';
const versionPath = (n: number | string): string => `${ACCOUNT}/${CV_VERSIONS_COLLECTION}/${n}`;
const GROUPS: Record<string, string> = {
  '2134': 'Programmers and software development professionals',
  '3131': 'IT operations technicians',
  '1223': 'Restaurant and catering establishment managers and proprietors'
};

const role = (overrides: Partial<ConfirmedRole> = {}): ConfirmedRole => ({
  title: 'Senior Platform Engineer',
  employer: 'Acme Systems',
  start: '2022-06',
  end: 'present',
  partTime: false,
  responsibilities: ['Run the platform team'],
  achievements: [],
  socCode: '2134',
  matchedRole: null,
  ...overrides
});

const profile = (roles: ConfirmedRole[] = [role()]): ConfirmedCvProfile => ({
  summary: null,
  roles,
  careerBreaks: [],
  skills: ['Kubernetes'],
  education: [],
  certifications: [],
  projects: [],
  languages: []
});

const SAMPLE_ROLES = [
  role(),
  role({ title: 'Systems Administrator', start: '2019-01', end: '2022-05', socCode: '3131' }),
  role({
    title: 'Shift Supervisor',
    start: '2015-09',
    end: '2018-12',
    partTime: true,
    responsibilities: [],
    socCode: '1223'
  })
];

const request = (overrides: Partial<CvVersionSaveRequest> = {}): CvVersionSaveRequest => ({
  source: 'manual',
  sourceCvId: null,
  profile: profile(),
  ...overrides
});

const withAccount = (extra: [string, Data][] = [], account: Data = { socCode: null }): Docs =>
  new Map<string, Data>([[ACCOUNT, account], ...extra]);

/** A stored version as an earlier save wrote it. */
const storedVersion = (n: number): Data => ({
  version: n,
  source: 'manual',
  sourceCvId: null,
  sourceCvName: null,
  profile: profile([role({ matchedRole: GROUPS['2134']! })]),
  experience: {
    band: 'junior',
    effectiveYears: 1,
    currentSoc: '2134',
    overlapMonths: 0,
    roles: []
  },
  skillsFallback: false,
  createdAt: new Date(NOW - (20 - n) * 60_000).toISOString()
});

const realLookups = (): void => {
  resolveUkJobGroup.mockImplementation(async (soc: string) => GROUPS[soc] ?? null);
  getTransferFactorForSocs.mockImplementation(async (from: string) =>
    from === '3131' ? 0.5 : 0.1
  );
};

afterEach(() => {
  vi.clearAllMocks();
});

describe('saveCvVersion', () => {
  it('saves version 1 with the server-worked band and matched roles, ignoring the page', async () => {
    realLookups();
    const { db, docs } = fakeDb(withAccount());
    const pageRoles = SAMPLE_ROLES.map((item) => ({ ...item, matchedRole: 'Made up by the page' }));
    const { version, versions } = await saveCvVersion(
      'u1',
      request({ profile: profile(pageRoles) }),
      {
        db,
        now: NOW
      }
    );
    expect(version.version).toBe(1);
    expect(version.experience).toMatchObject({
      band: 'senior',
      effectiveYears: 6.5,
      currentSoc: '2134'
    });
    expect(version.profile.roles.map((item) => item.matchedRole)).toEqual([
      GROUPS['2134'],
      GROUPS['3131'],
      GROUPS['1223']
    ]);
    expect(version.skillsFallback).toBe(false);
    expect(version.createdAt).toBe(new Date(NOW).toISOString());
    expect(docs.get(versionPath(1))).toEqual(version);
    expect(versions).toEqual([version]);
    // the current line of work is never looked up: it counts at 1
    expect(getTransferFactorForSocs).toHaveBeenCalledTimes(2);
    expect(getTransferFactorForSocs).toHaveBeenCalledWith('3131', '2134');
    expect(getTransferFactorForSocs).toHaveBeenCalledWith('1223', '2134');
    expect(getTransferFactorForSocs).not.toHaveBeenCalledWith('2134', '2134');
  });

  it('keeps real employer names as the user left them', async () => {
    realLookups();
    const { db } = fakeDb(withAccount());
    const { version } = await saveCvVersion(
      'u1',
      request({
        profile: profile([
          role({ employer: 'Riverside Manufacturing Ltd' }),
          role({ employer: null })
        ])
      }),
      { db, now: NOW }
    );
    expect(version.profile.roles.map((item) => item.employer)).toEqual([
      'Riverside Manufacturing Ltd',
      null
    ]);
  });

  it('numbers versions on and keeps only the last 10, all in the transaction', async () => {
    realLookups();
    const docs = withAccount(
      Array.from({ length: CV_VERSION_MAX_KEEP }, (_, i): [string, Data] => [
        versionPath(i + 1),
        storedVersion(i + 1)
      ])
    );
    const { db } = fakeDb(docs);
    const { version, versions } = await saveCvVersion('u1', request(), { db, now: NOW });
    expect(version.version).toBe(11);
    expect(docs.has(versionPath(1))).toBe(false);
    expect(docs.has(versionPath(11))).toBe(true);
    expect(versions.map((item) => item.version)).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
    await expect(listCvVersions('u1', { db })).resolves.toHaveLength(CV_VERSION_MAX_KEEP);
  });

  it('reads nothing but the account and its versions inside the transaction', async () => {
    realLookups();
    const { db, transactionReads } = fakeDb(
      withAccount([[`${ACCOUNT}/saved_cvs/cv1`, { name: 'Platform CV' }]])
    );
    await saveCvVersion(
      'u1',
      request({ source: 'cv_read', sourceCvId: 'cv1', profile: profile(SAMPLE_ROLES) }),
      { db, now: NOW }
    );
    expect(transactionReads).toEqual([ACCOUNT, `${ACCOUNT}/${CV_VERSIONS_COLLECTION}`]);
    expect(resolveUkJobGroup).toHaveBeenCalledTimes(3);
    expect(getTransferFactorForSocs).toHaveBeenCalledTimes(2);
  });

  it('names the saved CV it came from', async () => {
    realLookups();
    const { db } = fakeDb(withAccount([[`${ACCOUNT}/saved_cvs/cv1`, { name: 'Platform CV' }]]));
    const { version } = await saveCvVersion(
      'u1',
      request({ source: 'cv_read', sourceCvId: 'cv1' }),
      { db, now: NOW }
    );
    expect(version).toMatchObject({
      source: 'cv_read',
      sourceCvId: 'cv1',
      sourceCvName: 'Platform CV'
    });
  });

  it('gives no name for a saved CV whose name is damaged', async () => {
    realLookups();
    const { db } = fakeDb(withAccount([[`${ACCOUNT}/saved_cvs/cv1`, { name: 7 }]]));
    const { version } = await saveCvVersion(
      'u1',
      request({ source: 'cv_read', sourceCvId: 'cv1' }),
      { db, now: NOW }
    );
    expect(version.sourceCvName).toBeNull();
  });

  it("answers cv-not-found for a CV that isn't the user's and writes nothing", async () => {
    realLookups();
    const { db, docs } = fakeDb(
      withAccount([['consumer_accounts/u2/saved_cvs/cv1', { name: 'Not mine' }]])
    );
    await expect(
      saveCvVersion('u1', request({ source: 'cv_read', sourceCvId: 'cv1' }), { db, now: NOW })
    ).rejects.toMatchObject({ statusCode: 404, data: { reason: 'cv-not-found' } });
    expect(docs.has(versionPath(1))).toBe(false);
  });

  it('rejects a SOC code with no uk_job_groups group before any factor is read', async () => {
    realLookups();
    const { db, docs } = fakeDb(withAccount());
    await expect(
      saveCvVersion('u1', request({ profile: profile([role({ socCode: '9999' })]) }), {
        db,
        now: NOW
      })
    ).rejects.toMatchObject({ statusCode: 400, data: { reason: 'invalid-soc-code' } });
    expect(getTransferFactorForSocs).not.toHaveBeenCalled();
    expect(docs.size).toBe(1);
  });

  it('answers 404 when there is no account', async () => {
    const { db } = fakeDb();
    await expect(saveCvVersion('u1', request(), { db, now: NOW })).rejects.toMatchObject({
      statusCode: 404
    });
  });

  it('writes nothing when the account is deleted before the transaction', async () => {
    realLookups();
    const { db, docs } = fakeDb(withAccount());
    resolveUkJobGroup.mockImplementation(async (soc: string) => {
      docs.delete(ACCOUNT);
      return GROUPS[soc] ?? null;
    });
    await expect(saveCvVersion('u1', request(), { db, now: NOW })).rejects.toMatchObject({
      statusCode: 404
    });
    expect(docs.size).toBe(0);
  });

  it('counts other roles at 0.1 and says so when the skills data fails', async () => {
    realLookups();
    getTransferFactorForSocs.mockRejectedValue(
      new Error('Firestore unavailable https://x.test/?key=secret123')
    );
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { db } = fakeDb(withAccount());
    const { version } = await saveCvVersion('u1', request({ profile: profile(SAMPLE_ROLES) }), {
      db,
      now: NOW
    });
    expect(version.skillsFallback).toBe(true);
    expect(version.experience.roles.map((item) => item.fieldMultiplier)).toEqual([1, 0.1, 0.1]);
    expect(errors).toHaveBeenCalled();
    expect(JSON.stringify(errors.mock.calls)).not.toContain('secret123');
    errors.mockRestore();
  });

  it("counts a SOC with no skills doc at 0.1 (the factor function's own answer) without a notice", async () => {
    realLookups();
    getTransferFactorForSocs.mockResolvedValue(0.1);
    const { db } = fakeDb(withAccount());
    const { version } = await saveCvVersion('u1', request({ profile: profile(SAMPLE_ROLES) }), {
      db,
      now: NOW
    });
    expect(version.skillsFallback).toBe(false);
    expect(version.experience.roles[1]!.fieldMultiplier).toBe(0.1);
  });

  it("uses the account profile's SOC as the current line when no role has one", async () => {
    realLookups();
    const { db } = fakeDb(withAccount([], { socCode: '2134' }));
    const { version } = await saveCvVersion(
      'u1',
      request({
        profile: profile([
          role({ socCode: null }),
          role({ socCode: '3131', end: '2020-01', start: '2019-01' })
        ])
      }),
      { db, now: NOW }
    );
    // 3131 is dated and has a SOC, so it is the most recent role with one
    expect(version.experience.currentSoc).toBe('3131');

    const { db: other } = fakeDb(withAccount([], { socCode: '2134' }));
    const manual = await saveCvVersion(
      'u1',
      request({ profile: profile([role({ socCode: null })]) }),
      {
        db: other,
        now: NOW
      }
    );
    expect(manual.version.experience.currentSoc).toBe('2134');
    expect(manual.version.profile.roles[0]!.matchedRole).toBeNull();
  });

  it('ignores a damaged account SOC code', async () => {
    realLookups();
    const { db } = fakeDb(withAccount([], { socCode: 'abc' }));
    const { version } = await saveCvVersion(
      'u1',
      request({ profile: profile([role({ socCode: null })]) }),
      {
        db,
        now: NOW
      }
    );
    expect(version.experience.currentSoc).toBeNull();
  });

  it('keeps an empty role and counts it', async () => {
    realLookups();
    const { db } = fakeDb(withAccount());
    const { version } = await saveCvVersion('u1', request({ profile: profile(SAMPLE_ROLES) }), {
      db,
      now: NOW
    });
    expect(version.profile.roles[2]).toMatchObject({ responsibilities: [], achievements: [] });
    expect(version.experience.roles[2]!.countedMonths).toBe(40);
  });

  it('refuses a version over 200 KB before the transaction', async () => {
    realLookups();
    const { db, docs, transactionReads } = fakeDb(withAccount());
    const big = profile(
      Array.from({ length: CV_PROFILE_LIST_LIMITS.roles }, () =>
        role({
          responsibilities: Array.from({ length: CV_PROFILE_LIST_LIMITS.responsibilities }, () =>
            'x'.repeat(400)
          )
        })
      )
    );
    await expect(
      saveCvVersion('u1', request({ profile: big }), { db, now: NOW })
    ).rejects.toMatchObject({
      statusCode: 400,
      data: { reason: 'cv-profile-too-large' }
    });
    expect(transactionReads).toEqual([]);
    expect(docs.size).toBe(1);
  });

  it('uses the real lookups by default', async () => {
    resolveUkJobGroup.mockResolvedValue(GROUPS['2134']);
    const { db } = fakeDb(withAccount());
    await saveCvVersion('u1', request(), { db });
    expect(resolveUkJobGroup).toHaveBeenCalledWith('2134', { db });
  });
});

describe('listCvVersions', () => {
  it('lists newest first, at most 10, skipping damaged docs', async () => {
    const docs = withAccount([
      ...Array.from({ length: 12 }, (_, i): [string, Data] => [
        versionPath(i + 1),
        storedVersion(i + 1)
      ]),
      [versionPath(13), { version: 13, profile: 'broken' }],
      [versionPath(14), { ...storedVersion(14), experience: { band: 'legend' } }],
      [versionPath('x'), { version: 0 }]
    ]);
    const { db } = fakeDb(docs);
    const versions = await listCvVersions('u1', { db });
    expect(versions.map((item) => item.version)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
    expect(versions[0]!.profile.roles[0]!.matchedRole).toBe(GROUPS['2134']);
  });

  it('reads back defaults for damaged optional fields', async () => {
    const { db } = fakeDb(
      withAccount([
        [
          versionPath(1),
          {
            ...storedVersion(1),
            source: 'other',
            sourceCvId: 5,
            sourceCvName: null,
            createdAt: 9,
            profile: {
              ...profile([role({ socCode: null }), role()]),
              roles: [{ ...role({ socCode: null }), matchedRole: 'stale' }, 'not a role']
            }
          }
        ]
      ])
    );
    const versions = await listCvVersions('u1', { db });
    // the second role is damaged, so the whole profile fails the strict check
    expect(versions).toEqual([]);

    const { db: second } = fakeDb(
      withAccount([
        [
          versionPath(1),
          {
            ...storedVersion(1),
            source: 'other',
            sourceCvId: 5,
            createdAt: 9,
            profile: { ...profile(), roles: [{ ...role({ socCode: null }), matchedRole: 'stale' }] }
          }
        ]
      ])
    );
    const [version] = await listCvVersions('u1', { db: second });
    expect(version).toMatchObject({ source: 'manual', sourceCvId: null, createdAt: '' });
    // a matched role without a SOC code is dropped
    expect(version!.profile.roles[0]!.matchedRole).toBeNull();
  });

  it('gives an empty list when there are none', async () => {
    const { db } = fakeDb(withAccount());
    await expect(listCvVersions('u1', { db })).resolves.toEqual([]);
  });
});

describe('transferFactorsFor', () => {
  it('looks nothing up without a current line of work', async () => {
    const lookup = vi.fn();
    await expect(transferFactorsFor(null, ['2134'], lookup)).resolves.toEqual({
      factors: {},
      unavailable: false
    });
    expect(lookup).not.toHaveBeenCalled();
  });

  it('looks each other SOC up once and logs a non-Error failure', async () => {
    const lookup = vi.fn(async (from: string) => {
      if (from === '1223') {
        throw 'plain failure';
      }
      return 0.42;
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(
      transferFactorsFor('2134', ['3131', '3131', '2134', '1223'], lookup)
    ).resolves.toEqual({ factors: { '3131': 0.42, '1223': 0.1 }, unavailable: true });
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(errors).toHaveBeenCalledWith('Transfer factor lookup failed:', 'plain failure');
    errors.mockRestore();
  });

  it('uses the real factor function by default', async () => {
    getTransferFactorForSocs.mockResolvedValue(0.3);
    await expect(transferFactorsFor('2134', ['3131'])).resolves.toEqual({
      factors: { '3131': 0.3 },
      unavailable: false
    });
  });
});
