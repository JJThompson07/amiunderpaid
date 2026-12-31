// cspell:ignore platfrom
// Confirmed career profile versions against an in-memory Firestore fake: paths, sub-collections and
// transactions (reads first, writes applied at the end, all or nothing), recording every path the
// transaction reads so a test can prove no lookup runs inside it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
const resolveJobGroup = vi.fn();
vi.mock('../../consumer/account', async (importOriginal) => ({
  CONSUMER_ACCOUNTS_COLLECTION: 'consumer_accounts',
  resolveJobGroup,
  scoreUsageOrNull: (await importOriginal<Record<string, unknown>>()).scoreUsageOrNull
}));
const LOCK = { token: 'lock', store: 'memory' as const };
const acquireCvScoreLock = vi.fn(async () => LOCK);
const releaseCvScoreLock = vi.fn(async () => undefined);
vi.mock('../scoreLock', () => ({ acquireCvScoreLock, releaseCvScoreLock }));
const scoreProfile = vi.fn();
vi.mock('../scoreVersion', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  scoreProfile
}));

const {
  answerCvScore,
  CV_VERSIONS_COLLECTION,
  listCvVersions,
  readLatestConfirmedProfile,
  readLatestCvMatchedSkills,
  readLatestCvScore,
  saveCvVersion,
  scoreCvVersion,
  transferFactorsFor
} = await import('../versions');

type Data = Record<string, unknown>;
type Docs = Map<string, Data>;

const fakeDb = (
  docs: Docs = new Map()
): { db: Firestore; docs: Docs; transactionReads: string[]; collectionReads: string[] } => {
  const transactionReads: string[] = [];
  const collectionReads: string[] = [];
  const docRef = (path: string): Data => ({
    id: path.split('/').at(-1),
    path,
    collection: (name: string) => collectionRef(`${path}/${name}`),
    get: async () => snapshotOf(path),
    update: async (data: Data): Promise<void> => {
      if (!docs.has(path)) {
        throw new Error('no document to update');
      }
      docs.set(path, { ...docs.get(path), ...data });
    }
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
    get: async (): Promise<{ docs: Data[] }> => {
      collectionReads.push(path);
      return { docs: childrenOf(path).map(snapshotOf) };
    }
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
        },
        update: (target: Data, data: Data) => {
          writes.push(() => {
            if (!docs.has(ref(target))) {
              throw new Error('no document to update');
            }
            docs.set(ref(target), { ...docs.get(ref(target)), ...data });
          });
        }
      });
      for (const write of writes) {
        write();
      }
      return result;
    }
  } as unknown as Firestore;
  return { db, docs, transactionReads, collectionReads };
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
  aiConsent: true,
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

const READ = {
  skills: [
    { userSkill: 'Kubernetes', matchedSkillId: 's1', relatedToJob: true, shownInExperience: true }
  ],
  unquantifiedOutcomes: [],
  spellingGrammarFlags: [
    {
      location: 'role_responsibility',
      itemIndex: 0,
      lineIndex: 0,
      flaggedText: 'platfrom',
      suggestion: 'platform',
      kind: 'spelling'
    }
  ]
};
const BASIS = {
  mode: 'soc_list',
  targetCoreCount: 1,
  groups: { s1: 'core', s2: 'core' },
  checklist: [{ id: 's2', label: 'Terraform', group: 'core' }],
  noJobGroup: false
};

/** A stand-in for the scoring read: the real rules over a fixed read. */
const scored =
  () =>
  async (args: {
    profile: ConfirmedCvProfile;
    experience: { band: string };
  }): Promise<{ score: unknown; read: typeof READ; basis: typeof BASIS; hash: string }> => {
    const { calculateCvScore } = await import('../../../../shared/utils/cvScore');
    const score = calculateCvScore(
      {
        profile: args.profile,
        band: args.experience.band as never,
        read: READ as never,
        basis: BASIS as never,
        answers: { notRelevantSections: [], keepRoleOrder: false, acceptedWords: [] },
        checklistCompleted: false
      },
      new Date(NOW)
    );
    return {
      score,
      read: READ,
      basis: BASIS,
      hash: 'h1'
    };
  };

const realLookups = (): void => {
  resolveJobGroup.mockImplementation(async (_country: string, soc: string) => GROUPS[soc] ?? null);
  getTransferFactorForSocs.mockImplementation(async (from: string) =>
    from === '3131' ? 0.5 : 0.1
  );
};

afterEach(() => {
  vi.clearAllMocks();
});

beforeEach(() => {
  scoreProfile.mockImplementation(scored());
});

/** A stored area as a pre-5c score had it: no ✓ lines. */
const withoutHighlights = (area: Data): Data =>
  Object.fromEntries(Object.entries(area).filter(([key]) => key !== 'highlights'));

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
    expect(docs.get(versionPath(1))).toMatchObject(version);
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
    expect((await listCvVersions('u1', { db })).versions).toHaveLength(CV_VERSION_MAX_KEEP);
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
    // the save's transaction, then the scoring transaction: no lookups in either; then the CV
    // score report's pointer (openspec report-framework)
    expect(transactionReads).toEqual([
      ACCOUNT,
      `${ACCOUNT}/${CV_VERSIONS_COLLECTION}`,
      ACCOUNT,
      `${ACCOUNT}/${CV_VERSIONS_COLLECTION}`,
      ACCOUNT,
      `${ACCOUNT}/reports/cv_score`
    ]);
    expect(resolveJobGroup).toHaveBeenCalledTimes(3);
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
    resolveJobGroup.mockImplementation(async (_country: string, soc: string) => {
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

  it("matches a US account's roles in the US job groups (openspec us-accounts-profile)", async () => {
    resolveJobGroup.mockResolvedValue('Software Developers');
    const { db } = fakeDb(withAccount([], { socCode: '15-1252', locationGss: 'US-CA' }));
    await saveCvVersion('u1', request({ profile: profile([role({ socCode: '15-1252' })]) }), {
      db,
      now: NOW
    });
    expect(resolveJobGroup).toHaveBeenCalledWith('usa', '15-1252', { db });
  });

  it('uses the real lookups by default', async () => {
    resolveJobGroup.mockResolvedValue(GROUPS['2134']);
    const { db } = fakeDb(withAccount());
    await saveCvVersion('u1', request(), { db });
    expect(resolveJobGroup).toHaveBeenCalledWith('uk', '2134', { db });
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
    const { versions } = await listCvVersions('u1', { db });
    expect(versions.map((item) => item.version)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
    expect(versions[0]!.profile.roles[0]!.matchedRole).toBe(GROUPS['2134']);
  });

  it('reads the versions once when the rules have not changed', async () => {
    const { db, collectionReads } = fakeDb(withAccount([[versionPath(1), storedVersion(1)]]));
    await listCvVersions('u1', { db });
    expect(collectionReads).toEqual([`${ACCOUNT}/${CV_VERSIONS_COLLECTION}`]);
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
    const { versions } = await listCvVersions('u1', { db });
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
    const {
      versions: [version]
    } = await listCvVersions('u1', { db: second });
    expect(version).toMatchObject({ source: 'manual', sourceCvId: null, createdAt: '' });
    // a matched role without a SOC code is dropped
    expect(version!.profile.roles[0]!.matchedRole).toBeNull();
  });

  it('gives an empty list when there are none', async () => {
    const { db } = fakeDb(withAccount());
    await expect(listCvVersions('u1', { db })).resolves.toMatchObject({
      versions: [],
      autoScoreDue: false
    });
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

describe('scoring on save (openspec cv-score)', () => {
  const account = (extra: Data = {}): Data => ({
    socCode: null,
    aiProfileConsentAt: '2026-12-01T00:00:00.000Z',
    ...extra
  });

  it('scores the new version under the lock, counts one scored save and records consent', async () => {
    realLookups();
    const { db, docs } = fakeDb(withAccount([], { socCode: null }));
    const response = await saveCvVersion('u1', request(), { db, now: NOW });
    expect(response.version.scoreStatus).toBe('scored');
    expect(response.version.score).toMatchObject({ rulesVersion: 1, areas: expect.any(Array) });
    expect(response.scoreUsage).toEqual({
      used: 1,
      limit: 20,
      resetsAt: '2027-01-01T00:00:00.000Z'
    });
    expect(response.aiConsentGiven).toBe(true);
    expect(response.checklistCandidates).toEqual(BASIS.checklist);
    expect(docs.get(ACCOUNT)).toMatchObject({
      aiProfileConsentAt: new Date(NOW).toISOString(),
      scoreUsage: { month: '2026-12', count: 1 }
    });
    expect(docs.get(versionPath(1))).toMatchObject({
      scoringRead: READ,
      scoringBasis: BASIS,
      scoringHash: 'h1',
      scoreAttemptAt: null
    });
    expect(acquireCvScoreLock).toHaveBeenCalledWith('u1');
    expect(releaseCvScoreLock).toHaveBeenCalledWith('u1', LOCK);
  });

  it('starts a new month at one', async () => {
    realLookups();
    const { db, docs } = fakeDb(
      withAccount([], account({ scoreUsage: { month: '2026-11', count: 20 } }))
    );
    await saveCvVersion('u1', request(), { db, now: NOW });
    expect(docs.get(ACCOUNT)!.scoreUsage).toEqual({ month: '2026-12', count: 1 });
  });

  it('asks for consent on a manual profile, and writes nothing', async () => {
    realLookups();
    const { db, docs } = fakeDb(withAccount());
    await expect(
      saveCvVersion('u1', request({ aiConsent: false }), { db, now: NOW })
    ).rejects.toMatchObject({ statusCode: 400, data: { reason: 'ai-consent-required' } });
    expect(docs.size).toBe(1);
    expect(acquireCvScoreLock).not.toHaveBeenCalled();
  });

  it("takes an uploaded CV's read as consent", async () => {
    realLookups();
    const { db, docs } = fakeDb(withAccount([[`${ACCOUNT}/saved_cvs/cv1`, { name: 'CV' }]]));
    await saveCvVersion(
      'u1',
      request({ source: 'cv_read', sourceCvId: 'cv1', aiConsent: undefined }),
      { db, now: NOW }
    );
    expect(docs.get(ACCOUNT)!.aiProfileConsentAt).toBe(new Date(NOW).toISOString());
  });

  it('keeps the consent date already given', async () => {
    realLookups();
    const { db, docs } = fakeDb(withAccount([], account()));
    await saveCvVersion('u1', request({ aiConsent: undefined }), { db, now: NOW });
    expect(docs.get(ACCOUNT)!.aiProfileConsentAt).toBe('2026-12-01T00:00:00.000Z');
  });

  it('saves without a score, and without the AI, past the monthly cap', async () => {
    realLookups();
    const usage = { month: '2026-12', count: 20 };
    const { db, docs } = fakeDb(withAccount([], account({ scoreUsage: usage })));
    const { version, autoScoreDue } = await saveCvVersion('u1', request(), { db, now: NOW });
    expect(version).toMatchObject({
      score: null,
      scoreStatus: 'cap_reached',
      scoreCapMonth: '2026-12'
    });
    expect(autoScoreDue).toBe(false);
    expect(scoreProfile).not.toHaveBeenCalled();
    expect(docs.get(ACCOUNT)!.scoreUsage).toEqual(usage);
  });

  it('leaves the version unscored when the cap fills while the read runs', async () => {
    realLookups();
    const { db, docs } = fakeDb(
      withAccount([], account({ scoreUsage: { month: '2026-12', count: 19 } }))
    );
    scoreProfile.mockImplementation(async (args) => {
      docs.set(ACCOUNT, { ...docs.get(ACCOUNT), scoreUsage: { month: '2026-12', count: 20 } });
      return scored()(args);
    });
    const { version } = await saveCvVersion('u1', request(), { db, now: NOW });
    expect(version.scoreStatus).toBe('cap_reached');
    expect(docs.get(ACCOUNT)!.scoreUsage).toEqual({ month: '2026-12', count: 20 });
  });

  it('saves without a score when the read fails, logging it redacted and counting nothing', async () => {
    realLookups();
    scoreProfile.mockRejectedValue(new Error('down https://x.test/?key=secret123'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { db, docs } = fakeDb(withAccount([], account()));
    const { version } = await saveCvVersion('u1', request(), { db, now: NOW });
    expect(version).toMatchObject({ score: null, scoreStatus: 'ai_unavailable' });
    expect(docs.get(versionPath(1))!.scoreAttemptAt).toBe(new Date(NOW).toISOString());
    expect(docs.get(ACCOUNT)!.scoreUsage).toBeUndefined();
    expect(JSON.stringify(errors.mock.calls)).not.toContain('secret123');
    expect(releaseCvScoreLock).toHaveBeenCalled();
    errors.mockRestore();
  });

  it("doesn't log a read that failed with one of our own errors", async () => {
    realLookups();
    scoreProfile.mockRejectedValue(Object.assign(new Error('x'), { statusCode: 503 }));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { db } = fakeDb(withAccount([], account()));
    const { version } = await saveCvVersion('u1', request(), { db, now: NOW });
    expect(version.scoreStatus).toBe('ai_unavailable');
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('trims older versions to their number and carries answers forward', async () => {
    realLookups();
    const { db, docs } = fakeDb(withAccount([], account()));
    await saveCvVersion('u1', request(), { db, now: NOW });
    await answerCvScore('u1', 1, { action: 'keep_role_order' }, { db, now: NOW });
    await saveCvVersion('u1', request(), { db, now: NOW });
    expect(docs.get(versionPath(1))).toMatchObject({
      score: { total: expect.any(Number), rulesVersion: 1, scoredAt: expect.any(String) },
      scoringRead: null,
      scoringBasis: null
    });
    expect(docs.get(versionPath(1))!.score).not.toHaveProperty('areas');
    expect(docs.get(versionPath(2))).toMatchObject({
      answers: { keepRoleOrder: true },
      scoringRead: READ
    });
    // the last full read goes to the scoring so an unchanged profile reuses it
    expect(scoreProfile.mock.calls[1]![0].previous).toEqual({ hash: 'h1', read: READ });
  });
});

describe('listCvVersions scoring state', () => {
  const at = (minutesAgo: number): string => new Date(NOW - minutesAgo * 60_000).toISOString();

  it('asks for consent on a latest version saved before 3b; older ones show no score', async () => {
    const { db } = fakeDb(
      withAccount([
        [versionPath(1), storedVersion(1)],
        [versionPath(2), storedVersion(2)]
      ])
    );
    const response = await listCvVersions('u1', { db, now: NOW });
    expect(response.versions.map((item) => item.scoreStatus)).toEqual(['consent_required', null]);
    expect(response).toMatchObject({
      autoScoreDue: false,
      aiConsentGiven: false,
      rulesUpdated: false
    });
  });

  it('scores a latest version saved before 3b in the background once consent is given', async () => {
    const { db } = fakeDb(
      withAccount([[versionPath(1), storedVersion(1)]], { aiProfileConsentAt: at(60) })
    );
    const response = await listCvVersions('u1', { db, now: NOW });
    expect(response.versions[0]!.scoreStatus).toBe('ai_unavailable');
    expect(response.autoScoreDue).toBe(true);
  });

  it.each([
    [
      'an AI outage 5 minutes ago',
      { scoreStatus: 'ai_unavailable', scoreAttemptAt: at(5) },
      {},
      false
    ],
    [
      'an AI outage 10 minutes ago',
      { scoreStatus: 'ai_unavailable', scoreAttemptAt: at(10) },
      {},
      true
    ],
    ['an AI outage with no attempt time', { scoreStatus: 'ai_unavailable' }, {}, true],
    ['the cap this month', { scoreStatus: 'cap_reached', scoreCapMonth: '2026-12' }, {}, false],
    ['the cap last month', { scoreStatus: 'cap_reached', scoreCapMonth: '2026-11' }, {}, true],
    ['a cap month that is missing', { scoreStatus: 'cap_reached' }, {}, true],
    [
      'a full cap this month',
      { scoreStatus: 'ai_unavailable' },
      { scoreUsage: { month: '2026-12', count: 20 } },
      false
    ],
    ['no consent', { scoreStatus: 'ai_unavailable' }, { aiProfileConsentAt: null }, false]
  ])('says whether to score in the background after %s', async (_label, fields, extra, due) => {
    const { db } = fakeDb(
      withAccount([[versionPath(1), { ...storedVersion(1), ...fields }]], {
        aiProfileConsentAt: at(60),
        ...extra
      })
    );
    await expect(listCvVersions('u1', { db, now: NOW })).resolves.toMatchObject({
      autoScoreDue: due
    });
  });

  it('is not due on a scored version, and with no versions', async () => {
    realLookups();
    const { db } = fakeDb(withAccount([], { aiProfileConsentAt: at(60) }));
    await expect(listCvVersions('u1', { db, now: NOW })).resolves.toMatchObject({
      autoScoreDue: false
    });
    await saveCvVersion('u1', request(), { db, now: NOW });
    await expect(listCvVersions('u1', { db, now: NOW })).resolves.toMatchObject({
      autoScoreDue: false
    });
  });

  it('scores the latest version again, free, after a rules update', async () => {
    realLookups();
    const { db, docs } = fakeDb(withAccount([], { aiProfileConsentAt: at(60) }));
    await saveCvVersion('u1', request(), { db, now: NOW });
    const stored = docs.get(versionPath(1))!;
    docs.set(versionPath(1), { ...stored, score: { ...(stored.score as Data), rulesVersion: 0 } });
    const response = await listCvVersions('u1', { db, now: NOW });
    expect(response.rulesUpdated).toBe(true);
    expect(response.versions[0]!.score!.rulesVersion).toBe(1);
    expect(response.scoreUsage.used).toBe(1);
    expect(scoreProfile).toHaveBeenCalledTimes(1);
  });

  it('adds the ✓ lines to a pre-5c score quietly: same rules, no banner, no AI (openspec report-framework)', async () => {
    realLookups();
    const { db, docs } = fakeDb(withAccount([], { aiProfileConsentAt: at(60) }));
    await saveCvVersion('u1', request(), { db, now: NOW });
    const stored = docs.get(versionPath(1))!;
    const score = stored.score as { areas: Data[] };
    docs.set(versionPath(1), {
      ...stored,
      score: { ...score, areas: score.areas.map(withoutHighlights) }
    });
    const response = await listCvVersions('u1', { db, now: NOW });
    expect(response.rulesUpdated).toBe(false);
    const areas = (response.versions[0]!.score as { areas: { highlights?: unknown[] }[] }).areas;
    expect(areas.every((area) => Array.isArray(area.highlights))).toBe(true);
    expect(response.scoreUsage.used).toBe(1);
    expect(scoreProfile).toHaveBeenCalledTimes(1);
  });

  it('leaves a pre-5c score without ✓ lines when its read is missing', async () => {
    realLookups();
    const { db, docs } = fakeDb(withAccount([], { aiProfileConsentAt: at(60) }));
    await saveCvVersion('u1', request(), { db, now: NOW });
    const stored = docs.get(versionPath(1))!;
    const score = stored.score as { areas: Data[] };
    const bare = { ...score, areas: score.areas.map(withoutHighlights) };
    docs.set(versionPath(1), { ...stored, scoringRead: null, score: bare });
    const response = await listCvVersions('u1', { db, now: NOW });
    const areas = (response.versions[0]!.score as { areas: { highlights?: unknown[] }[] }).areas;
    expect(areas.every((area) => area.highlights === undefined)).toBe(true);
  });

  it('leaves an old-rules score alone when its read is missing', async () => {
    realLookups();
    const { db, docs } = fakeDb(withAccount([], { aiProfileConsentAt: at(60) }));
    await saveCvVersion('u1', request(), { db, now: NOW });
    const stored = docs.get(versionPath(1))!;
    docs.set(versionPath(1), {
      ...stored,
      scoringRead: null,
      score: { ...(stored.score as Data), rulesVersion: 0 }
    });
    const response = await listCvVersions('u1', { db, now: NOW });
    expect(response.rulesUpdated).toBe(false);
    expect(response.checklistCandidates).toEqual([]);
  });

  it('reads damaged score fields as none', async () => {
    const { db } = fakeDb(
      withAccount(
        [
          [
            versionPath(1),
            {
              ...storedVersion(1),
              score: { total: 'x' },
              scoreStatus: 'bogus',
              answers: { notRelevantSections: ['projects', 'skills'], acceptedWords: [1, 'teh'] }
            }
          ],
          [
            versionPath(2),
            { ...storedVersion(2), score: 'x', answers: 'x', scoringBasis: { mode: 'x' } }
          ]
        ],
        { aiProfileConsentAt: at(60), scoreUsage: 'damaged' }
      )
    );
    const { versions, scoreUsage } = await listCvVersions('u1', { db, now: NOW });
    expect(versions[0]).toMatchObject({ score: null, scoreStatus: 'ai_unavailable' });
    expect(versions[1]).toMatchObject({
      score: null,
      scoreStatus: null,
      answers: { notRelevantSections: ['projects'], keepRoleOrder: false, acceptedWords: ['teh'] }
    });
    expect(scoreUsage.used).toBe(0);
  });

  it('reads a stored number-only score as a scored older version', async () => {
    const { db } = fakeDb(
      withAccount([
        [
          versionPath(1),
          { ...storedVersion(1), score: { total: 70, rulesVersion: 1, scoredAt: at(9) } }
        ],
        [versionPath(2), storedVersion(2)]
      ])
    );
    const { versions } = await listCvVersions('u1', { db, now: NOW });
    expect(versions[1]).toMatchObject({
      score: { total: 70, rulesVersion: 1, scoredAt: at(9) },
      scoreStatus: 'scored'
    });
  });
});

describe('scoreCvVersion', () => {
  const consented = { socCode: null, aiProfileConsentAt: '2026-12-01T00:00:00.000Z' };
  const unscored = (extra: Data = {}): Docs =>
    withAccount([[versionPath(1), { ...storedVersion(1), scoreStatus: 'ai_unavailable' }]], {
      ...consented,
      ...extra
    });

  it('scores the latest version and counts one save', async () => {
    const { db, docs } = fakeDb(unscored());
    const { version } = await scoreCvVersion('u1', 1, {}, { db, now: NOW });
    expect(version.scoreStatus).toBe('scored');
    expect(docs.get(ACCOUNT)!.scoreUsage).toEqual({ month: '2026-12', count: 1 });
    expect(releaseCvScoreLock).toHaveBeenCalled();
  });

  it('answers with the current state, and no read, for a version already scored', async () => {
    const { db } = fakeDb(unscored());
    await scoreCvVersion('u1', 1, {}, { db, now: NOW });
    scoreProfile.mockClear();
    const { version } = await scoreCvVersion('u1', 1, {}, { db, now: NOW });
    expect(version.scoreStatus).toBe('scored');
    expect(scoreProfile).not.toHaveBeenCalled();
  });

  it('reads the version under the lock, so a request that waited never pays twice', async () => {
    const { db, docs } = fakeDb(unscored());
    // the first request scores the version while the second waits on the lock
    acquireCvScoreLock.mockImplementationOnce(async () => {
      docs.set(versionPath(1), { ...docs.get(versionPath(1)), scoreStatus: 'scored' });
      docs.set(ACCOUNT, { ...docs.get(ACCOUNT), scoreUsage: { month: '2026-12', count: 1 } });
      return LOCK;
    });
    await scoreCvVersion('u1', 1, {}, { db, now: NOW });
    expect(scoreProfile).not.toHaveBeenCalled();
    expect(docs.get(ACCOUNT)!.scoreUsage).toEqual({ month: '2026-12', count: 1 });
  });

  describe('when another instance scores it first (lock degraded to memory)', () => {
    const scoredElsewhere = (docs: Docs): void => {
      docs.set(versionPath(1), {
        ...docs.get(versionPath(1)),
        score: { total: 77, rulesVersion: 1, scoredAt: new Date(NOW).toISOString() },
        scoreStatus: 'scored'
      });
      docs.set(ACCOUNT, { ...docs.get(ACCOUNT), scoreUsage: { month: '2026-12', count: 20 } });
    };

    it('keeps the other score and counts nothing more', async () => {
      const { db, docs } = fakeDb(unscored({ scoreUsage: { month: '2026-12', count: 19 } }));
      scoreProfile.mockImplementation(async (args) => {
        scoredElsewhere(docs);
        return scored()(args);
      });
      const { version } = await scoreCvVersion('u1', 1, {}, { db, now: NOW });
      expect(version.scoreStatus).toBe('scored');
      expect((docs.get(versionPath(1))!.score as { total: number }).total).toBe(77);
      expect(docs.get(ACCOUNT)!.scoreUsage).toEqual({ month: '2026-12', count: 20 });
    });

    it('never marks it unavailable when this read fails', async () => {
      const { db, docs } = fakeDb(unscored());
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      scoreProfile.mockImplementation(async () => {
        scoredElsewhere(docs);
        throw new Error('down');
      });
      await expect(scoreCvVersion('u1', 1, {}, { db, now: NOW })).rejects.toMatchObject({
        statusCode: 503
      });
      expect(docs.get(versionPath(1))!.scoreStatus).toBe('scored');
      errors.mockRestore();
    });
  });

  it('answers 409 for any version but the latest, and 404 with no account', async () => {
    const { db } = fakeDb(unscored());
    await expect(scoreCvVersion('u1', 2, {}, { db, now: NOW })).rejects.toMatchObject({
      statusCode: 409,
      data: { reason: 'score-not-available' }
    });
    const { db: empty } = fakeDb();
    await expect(scoreCvVersion('u1', 1, {}, { db: empty, now: NOW })).rejects.toMatchObject({
      statusCode: 404
    });
  });

  it('needs consent, and records it when given', async () => {
    const { db, docs } = fakeDb(unscored({ aiProfileConsentAt: null }));
    await expect(scoreCvVersion('u1', 1, {}, { db, now: NOW })).rejects.toMatchObject({
      data: { reason: 'ai-consent-required' }
    });
    await scoreCvVersion('u1', 1, { aiConsent: true }, { db, now: NOW });
    expect(docs.get(ACCOUNT)!.aiProfileConsentAt).toBe(new Date(NOW).toISOString());
  });

  it('answers 429 past the cap, with no read', async () => {
    const { db, docs } = fakeDb(unscored({ scoreUsage: { month: '2026-12', count: 20 } }));
    await expect(scoreCvVersion('u1', 1, {}, { db, now: NOW })).rejects.toMatchObject({
      statusCode: 429,
      data: { reason: 'score-cap-reached' }
    });
    expect(docs.get(versionPath(1))).toMatchObject({
      scoreStatus: 'cap_reached',
      scoreCapMonth: '2026-12'
    });
    expect(scoreProfile).not.toHaveBeenCalled();
  });

  it('answers 429 when the cap fills while the read runs', async () => {
    const { db, docs } = fakeDb(unscored({ scoreUsage: { month: '2026-12', count: 19 } }));
    scoreProfile.mockImplementation(async (args) => {
      docs.set(ACCOUNT, { ...docs.get(ACCOUNT), scoreUsage: { month: '2026-12', count: 20 } });
      return scored()(args);
    });
    await expect(scoreCvVersion('u1', 1, {}, { db, now: NOW })).rejects.toMatchObject({
      statusCode: 429
    });
  });

  it("answers the read's own opaque error, or 503 for a raw failure", async () => {
    const own = Object.assign(new Error('CV scoring is not available.'), { statusCode: 500 });
    scoreProfile.mockRejectedValueOnce(own);
    const { db } = fakeDb(unscored());
    await expect(scoreCvVersion('u1', 1, {}, { db, now: NOW })).rejects.toBe(own);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    scoreProfile.mockRejectedValueOnce('plain');
    await expect(scoreCvVersion('u1', 1, {}, { db, now: NOW + 1 })).rejects.toMatchObject({
      statusCode: 503,
      data: { reason: 'ai-unavailable' }
    });
    errors.mockRestore();
  });

  it('answers 409 when the version is deleted while the read runs', async () => {
    const { db, docs } = fakeDb(unscored());
    scoreProfile.mockImplementation(async (args) => {
      docs.delete(versionPath(1));
      return scored()(args);
    });
    await expect(scoreCvVersion('u1', 1, {}, { db, now: NOW })).rejects.toMatchObject({
      statusCode: 409
    });
  });

  it('answers 409 when the version is gone before the read', async () => {
    const { db, docs } = fakeDb(unscored());
    acquireCvScoreLock.mockImplementationOnce(async () => {
      docs.delete(versionPath(1));
      return LOCK;
    });
    await expect(scoreCvVersion('u1', 1, {}, { db, now: NOW })).rejects.toMatchObject({
      statusCode: 409
    });
    expect(scoreProfile).not.toHaveBeenCalled();
  });
});

describe('the CV score report (openspec report-framework)', () => {
  const reportPath = `${ACCOUNT}/reports/cv_score`;
  const at = (minutesAgo: number): string => new Date(NOW - minutesAgo * 60_000).toISOString();

  it('points the report at each newly scored version, and brings a deleted one back', async () => {
    realLookups();
    const { db, docs } = fakeDb(withAccount([], { aiProfileConsentAt: at(60) }));
    await saveCvVersion('u1', request(), { db, now: NOW });
    expect(docs.get(reportPath)).toMatchObject({
      toolId: 'cv_score',
      cvVersionNumber: 1,
      isPaid: false,
      maxRegenerations: 0,
      sharing: { enabled: false, publicId: null, showName: false }
    });
    expect(docs.get(reportPath)).not.toHaveProperty('profile');
    expect(docs.get(reportPath)).not.toHaveProperty('areas');
    docs.delete(reportPath);
    docs.set(ACCOUNT, { ...docs.get(ACCOUNT)!, cvScoreReportDeletedAt: at(1) });
    await saveCvVersion('u1', request(), { db, now: NOW });
    expect(docs.get(reportPath)).toMatchObject({ cvVersionNumber: 2 });
    expect(docs.get(ACCOUNT)!.cvScoreReportDeletedAt).toBeNull();
  });

  it('keeps the report on its version when a save is not scored', async () => {
    realLookups();
    const { db, docs } = fakeDb(withAccount([], { aiProfileConsentAt: at(60) }));
    await saveCvVersion('u1', request(), { db, now: NOW });
    scoreProfile.mockRejectedValueOnce(new Error('ai down'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await saveCvVersion('u1', request(), { db, now: NOW });
    expect(docs.get(reportPath)).toMatchObject({ cvVersionNumber: 1 });
  });

  it('still saves the score when the pointer cannot be written, and says why in the log', async () => {
    realLookups();
    const { db } = fakeDb(withAccount([], { aiProfileConsentAt: at(60) }));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const run = db.runTransaction.bind(db);
    let calls = 0;
    vi.spyOn(db, 'runTransaction').mockImplementation(((fn: never) => {
      calls += 1;
      return calls === 3 ? Promise.reject(new Error('busy')) : run(fn);
    }) as never);
    const { version } = await saveCvVersion('u1', request(), { db, now: NOW });
    expect(version.scoreStatus).toBe('scored');
    expect(logged).toHaveBeenCalledWith('CV score report sync failed:', 'busy');
  });

  it('reads the latest full score without writing anything', async () => {
    realLookups();
    const { db, docs } = fakeDb(withAccount([], { aiProfileConsentAt: at(60) }));
    await expect(readLatestCvScore('u1', { db })).resolves.toBeNull();
    await saveCvVersion('u1', request(), { db, now: NOW });
    scoreProfile.mockRejectedValueOnce(new Error('ai down'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await saveCvVersion('u1', request(), { db, now: NOW });
    const before = JSON.stringify([...docs.entries()]);
    const latest = await readLatestCvScore('u1', { db });
    expect(latest).toMatchObject({ version: 1, score: { rulesVersion: 1 } });
    expect(JSON.stringify([...docs.entries()])).toBe(before);
  });

  it("reads the latest version's matched skills only while it is scored (openspec other-roles)", async () => {
    realLookups();
    const { db } = fakeDb(withAccount([], { aiProfileConsentAt: at(60) }));
    await expect(readLatestCvMatchedSkills('u1', { db })).resolves.toBeNull();
    await saveCvVersion('u1', request(), { db, now: NOW });
    await expect(readLatestCvMatchedSkills('u1', { db })).resolves.toEqual(READ.skills);
    scoreProfile.mockRejectedValueOnce(new Error('ai down'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await saveCvVersion('u1', request(), { db, now: NOW });
    // the newest version wasn't scored: no CV score to rank by
    await expect(readLatestCvMatchedSkills('u1', { db })).resolves.toBeNull();
  });

  it("reads the latest version's confirmed profile, without writing (openspec paths-dive)", async () => {
    realLookups();
    const { db, docs } = fakeDb(withAccount([], { aiProfileConsentAt: at(60) }));
    await expect(readLatestConfirmedProfile('u1', { db })).resolves.toBeNull();
    await saveCvVersion('u1', request(), { db, now: NOW });
    await saveCvVersion('u1', request({ profile: profile([role({ title: 'Newest' })]) }), {
      db,
      now: NOW
    });
    const before = JSON.stringify([...docs.entries()]);
    const latest = await readLatestConfirmedProfile('u1', { db });
    expect(latest?.roles.map((entry) => entry.title)).toEqual(['Newest']);
    expect(JSON.stringify([...docs.entries()])).toBe(before);
  });

  it('skips a damaged version for the one before it, and gives null when none can be read', async () => {
    realLookups();
    const { db, docs } = fakeDb(withAccount([], { aiProfileConsentAt: at(60) }));
    await saveCvVersion('u1', request(), { db, now: NOW });
    docs.set(`${ACCOUNT}/cv_versions/2`, { version: 2, profile: { roles: 'broken' } });
    await expect(readLatestConfirmedProfile('u1', { db })).resolves.toMatchObject({
      roles: [expect.objectContaining({ title: expect.any(String) })]
    });
    docs.delete(`${ACCOUNT}/cv_versions/1`);
    await expect(readLatestConfirmedProfile('u1', { db })).resolves.toBeNull();
  });
});

describe('answerCvScore', () => {
  const twoRoles = [
    role({
      title: 'Old',
      start: '2015-01',
      end: '2018-01',
      responsibilities: ['Ran the platfrom']
    }),
    role({ title: 'New', start: '2019-01', end: 'present' })
  ];
  const scoredDb = async (roles = twoRoles): Promise<{ db: Firestore; docs: Docs }> => {
    realLookups();
    const made = fakeDb(withAccount([], { aiProfileConsentAt: '2026-12-01T00:00:00.000Z' }));
    await saveCvVersion('u1', request({ profile: profile(roles) }), { db: made.db, now: NOW });
    scoreProfile.mockClear();
    return made;
  };

  it('accepts a flagged word as correct and gives its point back', async () => {
    const { db, docs } = await scoredDb();
    const before = (docs.get(versionPath(1))!.score as { total: number }).total;
    const { version, scoreUsage } = await answerCvScore(
      'u1',
      1,
      { action: 'accept_word', word: 'platfrom' },
      { db, now: NOW }
    );
    expect(version.answers.acceptedWords).toEqual(['platfrom']);
    expect((version.score as { total: number }).total).toBe(before + 1);
    expect(scoreUsage.used).toBe(1);
    expect(scoreProfile).not.toHaveBeenCalled();
  });

  it('refuses a word that was never flagged', async () => {
    const { db } = await scoredDb();
    await expect(
      answerCvScore('u1', 1, { action: 'accept_word', word: 'other' }, { db, now: NOW })
    ).rejects.toMatchObject({ statusCode: 400, data: { reason: 'invalid-score-answer' } });
  });

  it('sorts roles newest first, moving the read with them', async () => {
    const { db, docs } = await scoredDb();
    const { version } = await answerCvScore(
      'u1',
      1,
      { action: 'sort_newest_first' },
      { db, now: NOW }
    );
    expect(version.profile.roles.map((item) => item.title)).toEqual(['New', 'Old']);
    expect(docs.get(versionPath(1))!.scoringRead).toMatchObject({
      spellingGrammarFlags: [{ itemIndex: 1 }]
    });
  });

  it('forgets what the read was sent once an answer changes the profile', async () => {
    const { db, docs } = await scoredDb();
    const hash = docs.get(versionPath(1))!.scoringHash;
    expect(hash).toEqual(expect.any(String));
    await answerCvScore('u1', 1, { action: 'accept_word', word: 'platfrom' }, { db, now: NOW });
    expect(docs.get(versionPath(1))!.scoringHash).toBe(hash);
    await answerCvScore('u1', 1, { action: 'sort_newest_first' }, { db, now: NOW });
    expect(docs.get(versionPath(1))!.scoringHash).toBeNull();
    // so saving the original order again gets a fresh read, never the sorted one
    await saveCvVersion('u1', request({ profile: profile(twoRoles) }), { db, now: NOW });
    expect(scoreProfile).toHaveBeenCalledWith(
      expect.objectContaining({ previous: null }),
      expect.anything()
    );
  });

  it('keeps the order and marks a section not relevant', async () => {
    const { db } = await scoredDb();
    await answerCvScore('u1', 1, { action: 'keep_role_order' }, { db, now: NOW });
    const { version } = await answerCvScore(
      'u1',
      1,
      { action: 'not_relevant', section: 'education' },
      { db, now: NOW }
    );
    expect(version.answers).toMatchObject({
      keepRoleOrder: true,
      notRelevantSections: ['education']
    });
  });

  it('adds ticked checklist skills once, then the checklist is done', async () => {
    const { db } = await scoredDb();
    const { version, checklistCandidates } = await answerCvScore(
      'u1',
      1,
      { action: 'complete_checklist', addedSkills: ['s2'] },
      { db, now: NOW }
    );
    expect(version.profile.skills).toEqual(['Kubernetes', 'Terraform']);
    expect(checklistCandidates).toEqual([]);
    await expect(
      answerCvScore('u1', 1, { action: 'complete_checklist', addedSkills: [] }, { db, now: NOW })
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('refuses a skill that is not on the checklist', async () => {
    const { db } = await scoredDb();
    await expect(
      answerCvScore(
        'u1',
        1,
        { action: 'complete_checklist', addedSkills: ['s9'] },
        { db, now: NOW }
      )
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('answers 409 for an older or unscored version', async () => {
    const { db } = await scoredDb();
    await expect(
      answerCvScore('u1', 2, { action: 'keep_role_order' }, { db, now: NOW })
    ).rejects.toMatchObject({ statusCode: 409, data: { reason: 'score-not-available' } });
    const { db: unscoredDb } = fakeDb(withAccount([[versionPath(1), storedVersion(1)]]));
    await expect(
      answerCvScore('u1', 1, { action: 'keep_role_order' }, { db: unscoredDb, now: NOW })
    ).rejects.toMatchObject({ statusCode: 409 });
  });
});
