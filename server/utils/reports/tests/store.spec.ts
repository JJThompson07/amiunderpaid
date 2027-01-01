// The report store against an in-memory Firestore: paths, sub-collections, transactions (reads
// first, writes at the end) and snapshots copied on read, as Firestore's are.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import type { CvScoreResult } from '../../../../shared/utils/cvScore';
import type { CvVersion } from '../../../../shared/utils/cvConfirm';

vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);
vi.mock('../../firebase', () => ({ useAdminFirestore: (): never => undefined as never }));
vi.mock('../../consumer/account', () => ({
  CONSUMER_ACCOUNTS_COLLECTION: 'consumer_accounts',
  toProfile: (uid: string, data: Record<string, unknown>): Record<string, unknown> => ({
    uid,
    ...data
  })
}));
const getConsumerPathsReport = vi.fn();
const getPublicPathData = vi.fn();
const readPathUnlock = vi.fn();
vi.mock('../../consumer/paths', () => ({
  getConsumerPathsReport,
  getPublicPathData,
  readPathUnlock
}));
const getSocSkills = vi.fn();
vi.mock('../../skills', () => ({ getSocSkills }));
const listCvVersions = vi.fn();
const readLatestCvScore = vi.fn();
vi.mock('../../cv/versions', () => ({ listCvVersions, readLatestCvScore }));

const {
  addReportVersion,
  createPaidReport,
  deleteConsumerReport,
  getConsumerReport,
  listConsumerReports,
  resolvePublicReport,
  setFavouriteVersion,
  toConsumerReport,
  updateConsumerReportSharing
} = await import('../store');
const { syncCvScoreReport, syncCvScoreReportQuietly } = await import('../cvScoreReport');
const { deletePublicLinksOf } = await import('../links');

type Data = Record<string, unknown>;
type Docs = Map<string, Data>;

const fakeDb = (docs: Docs = new Map()): { db: Firestore; docs: Docs } => {
  let auto = 0;
  const idOf = (path: string): string => path.split('/').at(-1)!;
  const snapshotOf = (path: string): Data => {
    const value = docs.get(path);
    const copy = value === undefined ? undefined : structuredClone(value);
    return {
      id: idOf(path),
      ref: docRef(path),
      exists: value !== undefined,
      data: (): Data | undefined => copy
    };
  };
  const childrenOf = (path: string): string[] =>
    [...docs.keys()].filter(
      (key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/')
    );
  const put = (path: string, op: 'create' | 'set' | 'update' | 'delete', data?: Data): void => {
    if (op === 'create' && docs.has(path)) {
      throw new Error('already exists');
    }
    if (op === 'update' && !docs.has(path)) {
      throw new Error('no document to update');
    }
    if (op === 'delete') {
      docs.delete(path);
      return;
    }
    docs.set(path, op === 'update' ? { ...docs.get(path), ...data } : { ...data });
  };
  const docRef = (path: string): Data => ({
    id: idOf(path),
    path,
    get: async () => snapshotOf(path),
    update: async (data: Data) => put(path, 'update', data),
    delete: async () => put(path, 'delete'),
    collection: (name: string) => collectionRef(`${path}/${name}`)
  });
  const collectionRef = (path: string): Data => ({
    path,
    isCollection: true,
    doc: (id?: string) => docRef(`${path}/${id ?? `auto${(auto += 1)}`}`),
    get: async () => ({ docs: childrenOf(path).map(snapshotOf) })
  });
  const db = {
    collection: (name: string) => collectionRef(name),
    // retried when a doc it read changed before it committed, as Firestore's are
    runTransaction: async <T>(fn: (transaction: object) => Promise<T>): Promise<T> => {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const writes: (() => void)[] = [];
        const seen = new Map<string, string>();
        const at = (ref: Data): string => ref.path as string;
        const get = async (ref: Data): Promise<Data> => {
          // yields, so two transactions started together both read before either commits
          await Promise.resolve();
          seen.set(at(ref), JSON.stringify(docs.get(at(ref)) ?? null));
          return snapshotOf(at(ref));
        };
        const result = await fn({
          get,
          getAll: async (...refs: Data[]): Promise<Data[]> => Promise.all(refs.map(get)),
          create: (ref: Data, data: Data) => writes.push(() => put(at(ref), 'create', data)),
          update: (ref: Data, data: Data) => writes.push(() => put(at(ref), 'update', data)),
          delete: (ref: Data) => writes.push(() => put(at(ref), 'delete'))
        });
        const changed = [...seen].some(
          ([path, was]) => JSON.stringify(docs.get(path) ?? null) !== was
        );
        if (!changed) {
          writes.forEach((write) => write());
          return result;
        }
      }
      throw new Error('transaction failed');
    },
    batch: () => {
      const writes: (() => void)[] = [];
      return {
        create: (ref: Data, data: Data): number =>
          writes.push(() => put(ref.path as string, 'create', data)),
        delete: (ref: Data): number => writes.push(() => put(ref.path as string, 'delete')),
        commit: async (): Promise<void> => writes.forEach((write) => write())
      };
    },
    recursiveDelete: async (ref: Data) => {
      const path = ref.path as string;
      for (const key of [...docs.keys()]) {
        if (key === path || key.startsWith(`${path}/`)) {
          docs.delete(key);
        }
      }
    }
  } as unknown as Firestore;
  return { db, docs };
};

const NOW = Date.UTC(2026, 11, 23, 10);
const AT = new Date(NOW).toISOString();
const ACCOUNT = 'consumer_accounts/u1';
const REPORT = `${ACCOUNT}/reports/cv_score`;

const score = (total: number, scoredAt = '2026-12-20T10:00:00.000Z'): CvScoreResult => ({
  total,
  rulesVersion: 1,
  scoredAt,
  band: 'intermediate',
  strongestSkills: [],
  skillsRatingMode: 'soc_list',
  checklistCompleted: true,
  topFixes: ['achievements:0'],
  areas: [
    {
      id: 'achievements',
      score: 22,
      maxScore: 30,
      reasons: [
        {
          id: 'achievements:0',
          code: 'achievements_role_no_results',
          pointsLost: 8,
          params: { role: 'Analyst at Secret Ltd' }
        }
      ],
      highlights: [
        {
          id: 'achievements:quantified',
          code: 'achievements_quantified_roles',
          params: { count: 1, total: 2 }
        }
      ]
    },
    { id: 'skills', score: 17, maxScore: 20, reasons: [] }
  ]
});

const version = (number: number, value: CvVersion['score']): CvVersion =>
  ({ version: number, score: value, scoreStatus: value ? 'scored' : 'cap_reached' }) as CvVersion;

const withLatest = (total: number | null, number = 3): void => {
  readLatestCvScore.mockResolvedValue(
    total === null ? null : { version: number, score: score(total) }
  );
};

const account = (extra: Data = {}): [string, Data] => [
  ACCOUNT,
  { displayName: 'Sam', pdfName: 'Sam Taylor', jobTitle: 'Data analyst', salary: 41000, ...extra }
];

const cvReport = (extra: Data = {}): [string, Data] => [
  REPORT,
  {
    id: 'cv_score',
    toolId: 'cv_score',
    title: '',
    isPaid: false,
    versionCount: 1,
    favouriteVersion: 1,
    cvVersionNumber: 3,
    sharing: { enabled: false, publicId: null, showName: false, enabledAt: null, version: null },
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...extra
  }
];

const headline = (total: number): Data => ({
  total,
  areas: [{ id: 'case', score: total, maxScore: 100 }]
});

const paidReport = (id = 'p1', extra: Data = {}): [string, Data][] => [
  [
    `${ACCOUNT}/reports/${id}`,
    {
      toolId: 'make_your_case',
      title: 'Case for a raise',
      isPaid: true,
      paidCredits: 12,
      paidDepth: 'deeper',
      versionCount: 3,
      favouriteVersion: 2,
      sharing: { enabled: false, publicId: null, showName: false },
      createdAt: '2026-12-22T00:00:00.000Z',
      updatedAt: '2026-12-22T00:00:00.000Z',
      ...extra
    }
  ],
  ...[1, 2, 3].map((n): [string, Data] => [
    `${ACCOUNT}/reports/${id}/versions/${n}`,
    {
      version: n,
      depth: 'deeper',
      creditsSpent: n === 1 ? 12 : 0,
      tone: 'recommended',
      headline: headline(60 + n),
      payload: { secret: 'draft text' },
      createdAt: `2026-12-2${n}T00:00:00.000Z`
    }
  ])
];

beforeEach(() => {
  listCvVersions.mockReset();
  readLatestCvScore.mockReset();
});

describe('listConsumerReports', () => {
  it('makes the CV score report once for a score from before 5c, and lists it', async () => {
    withLatest(77);
    const { db, docs } = fakeDb(new Map([account()]));
    const [first, second] = await Promise.all([
      listConsumerReports('u1', { db, now: NOW }),
      listConsumerReports('u1', { db, now: NOW })
    ]);
    expect(first).toEqual([
      expect.objectContaining({ id: 'cv_score', toolId: 'cv_score', total: 77, shared: false })
    ]);
    expect(second).toHaveLength(1);
    expect(docs.get(REPORT)).toMatchObject({ cvVersionNumber: 3, isPaid: false });
    expect(docs.get(ACCOUNT)!.cvScoreReportBackfilledAt).toBe(AT);
    expect(docs.get(REPORT)).not.toHaveProperty('areas');
  });

  it('never makes it again after the backfill or a delete', async () => {
    withLatest(77);
    for (const marker of ['cvScoreReportBackfilledAt', 'cvScoreReportDeletedAt']) {
      const { db, docs } = fakeDb(new Map([account({ [marker]: AT })]));
      await expect(listConsumerReports('u1', { db, now: NOW })).resolves.toEqual([]);
      expect(docs.has(REPORT)).toBe(false);
    }
  });

  it('lists nothing for an account with no score, and 404s with no account', async () => {
    withLatest(null);
    const { db } = fakeDb(new Map([account()]));
    await expect(listConsumerReports('u1', { db, now: NOW })).resolves.toEqual([]);
    await expect(listConsumerReports('u2', { db, now: NOW })).rejects.toMatchObject({
      statusCode: 404
    });
  });

  it('points a report that fell behind at the latest score, and lists paid reports newest first', async () => {
    withLatest(82, 4);
    const { db, docs } = fakeDb(
      new Map([
        account(),
        cvReport({ sharing: { enabled: true, publicId: 'k7Qx2mVb9TzL4pWn' } }),
        ...paidReport(),
        ...paidReport('p0', {
          createdAt: '2026-11-01T00:00:00.000Z',
          updatedAt: '2026-11-02T00:00:00.000Z',
          favouriteVersion: 9
        })
      ])
    );
    const items = await listConsumerReports('u1', { db, now: NOW });
    expect(items.map((item) => [item.id, item.total, item.shared])).toEqual([
      ['p1', 62, false],
      ['cv_score', 82, true],
      ['p0', null, false]
    ]);
    expect(docs.get(REPORT)!.cvVersionNumber).toBe(4);
    // the list row's date moves to the score's
    const scoredAt = score(82).scoredAt;
    expect(docs.get(REPORT)!.updatedAt).toBe(scoredAt);
    expect(items.find((item) => item.id === 'cv_score')!.updatedAt).toBe(scoredAt);
  });

  it('lists by when the content last changed, not when the report was made', async () => {
    // the CV score report was made first, but re-scored after the paid one was made
    withLatest(82, 3);
    const { db } = fakeDb(
      new Map([
        account(),
        cvReport({ updatedAt: '2026-12-24T00:00:00.000Z' }),
        ...paidReport('p1', { createdAt: '2026-12-10T00:00:00.000Z' })
      ])
    );
    const items = await listConsumerReports('u1', { db, now: NOW });
    expect(items.map((item) => item.id)).toEqual(['cv_score', 'p1']);
  });

  it('skips a damaged report', async () => {
    withLatest(null);
    const { db } = fakeDb(new Map([account(), [`${ACCOUNT}/reports/x`, { toolId: 'nope' }]]));
    await expect(listConsumerReports('u1', { db, now: NOW })).resolves.toEqual([]);
  });
});

describe('getConsumerReport', () => {
  it('resolves the CV score from the latest scored version, with past scores oldest first', async () => {
    listCvVersions.mockResolvedValue({
      versions: [
        version(4, null),
        version(3, score(77)),
        version(2, { total: 71, rulesVersion: 1, scoredAt: '2026-06-01T00:00:00.000Z' }),
        version(1, null)
      ]
    });
    const { db, docs } = fakeDb(new Map([account(), cvReport()]));
    const detail = await getConsumerReport('u1', 'cv_score', { db, now: NOW });
    expect(detail).toMatchObject({
      kind: 'cv_score',
      version: 3,
      score: { total: 77 },
      band: 'intermediate',
      jobTitle: 'Data analyst',
      pastScores: [
        { version: 2, total: 71 },
        { version: 3, total: 77 }
      ],
      report: { id: 'cv_score', total: 77 }
    });
    expect(docs.get(REPORT)!.cvVersionNumber).toBe(3);
  });

  it('makes a missing or deleted CV score report when it is opened', async () => {
    listCvVersions.mockResolvedValue({ versions: [version(5, score(80))] });
    const { db, docs } = fakeDb(new Map([account({ cvScoreReportDeletedAt: AT })]));
    await getConsumerReport('u1', 'cv_score', { db, now: NOW });
    expect(docs.get(REPORT)).toMatchObject({ cvVersionNumber: 5 });
    expect(docs.get(ACCOUNT)!.cvScoreReportDeletedAt).toBeNull();
    // and points an existing one that fell behind at the score
    listCvVersions.mockResolvedValue({
      versions: [version(6, score(81, '2026-12-24T09:00:00.000Z'))]
    });
    await getConsumerReport('u1', 'cv_score', { db, now: NOW });
    expect(docs.get(REPORT)).toMatchObject({
      cvVersionNumber: 6,
      // its date moves to the new score's, as the list's catch-up does
      updatedAt: '2026-12-24T09:00:00.000Z'
    });
  });

  it('404s with nothing scored, no account, a bad id or someone else’s report', async () => {
    listCvVersions.mockResolvedValue({ versions: [version(1, null)] });
    const { db } = fakeDb(
      new Map([account(), ...paidReport(), [`${ACCOUNT}/reports/free`, { toolId: 'cv_score' }]])
    );
    for (const [uid, id] of [
      ['u1', 'cv_score'],
      ['u2', 'p1'],
      ['u1', '../x'],
      ['u1', 'missing'],
      ['u1', 'free']
    ]) {
      await expect(getConsumerReport(uid!, id!, { db, now: NOW })).rejects.toMatchObject({
        statusCode: 404
      });
    }
  });

  it('gives a paid report every version and the regenerations left', async () => {
    const { db } = fakeDb(new Map([account(), ...paidReport()]));
    const detail = await getConsumerReport('u1', 'p1', { db, now: NOW });
    expect(detail).toMatchObject({
      kind: 'paid',
      regenerationsLeft: 0,
      report: { total: 62, paidCredits: 12, paidDepth: 'deeper', favouriteVersion: 2 }
    });
    expect(detail.kind === 'paid' && detail.versions.map((entry) => entry.version)).toEqual([
      1, 2, 3
    ]);
  });
});

describe('updateConsumerReportSharing', () => {
  const ids = ['firstLinkId000000000a', 'secondLinkId00000000b'];
  const mintId = (): string => ids.shift()!;

  it('turns a link on with a new id, off at once, and on again with another id', async () => {
    const { db, docs } = fakeDb(new Map([account(), cvReport()]));
    const options = { db, now: NOW, mintId };
    const on = await updateConsumerReportSharing(
      'u1',
      'cv_score',
      { publicEnabled: true },
      options
    );
    expect(on).toMatchObject({
      enabled: true,
      publicId: 'firstLinkId000000000a',
      showName: false,
      version: null
    });
    expect(docs.get('public_report_links/firstLinkId000000000a')).toEqual({
      uid: 'u1',
      reportId: 'cv_score',
      createdAt: AT
    });
    // turning it on again while it's on keeps the same link
    await updateConsumerReportSharing('u1', 'cv_score', { publicEnabled: true }, options);
    expect(docs.get(REPORT)!.sharing).toMatchObject({ publicId: 'firstLinkId000000000a' });
    const off = await updateConsumerReportSharing(
      'u1',
      'cv_score',
      { publicEnabled: false },
      options
    );
    expect(off).toMatchObject({ enabled: false, publicId: null });
    expect(docs.has('public_report_links/firstLinkId000000000a')).toBe(false);
    await updateConsumerReportSharing('u1', 'cv_score', { publicEnabled: false }, options);
    const again = await updateConsumerReportSharing(
      'u1',
      'cv_score',
      { publicEnabled: true, showName: true },
      options
    );
    expect(again).toMatchObject({ publicId: 'secondLinkId00000000b', showName: true });
  });

  it('replaces a stale link left on a switched-off report', async () => {
    const { db, docs } = fakeDb(
      new Map([
        account(),
        cvReport({ sharing: { enabled: false, publicId: 'staleLinkId000000000' } }),
        ['public_report_links/staleLinkId000000000', { uid: 'u1', reportId: 'cv_score' }]
      ])
    );
    await updateConsumerReportSharing(
      'u1',
      'cv_score',
      { publicEnabled: true },
      {
        db,
        now: NOW,
        mintId: () => 'freshLinkId000000000'
      }
    );
    expect(docs.has('public_report_links/staleLinkId000000000')).toBe(false);
    expect(docs.has('public_report_links/freshLinkId000000000')).toBe(true);
  });

  it('starts a paid report’s link on the favourite, and shares any version they pick', async () => {
    const { db, docs } = fakeDb(new Map([account(), ...paidReport()]));
    const options = { db, now: NOW, mintId: (): string => 'paidLinkId0000000000' };
    expect(
      await updateConsumerReportSharing('u1', 'p1', { publicEnabled: true }, options)
    ).toMatchObject({
      version: 2,
      favouriteVersion: 2
    });
    await updateConsumerReportSharing('u1', 'p1', { sharedVersion: 3 }, options);
    expect(docs.get(`${ACCOUNT}/reports/p1`)!.sharing).toMatchObject({ version: 3 });
    await expect(setFavouriteVersion('u1', 'p1', 1, options)).resolves.toBe(1);
    expect(docs.get(`${ACCOUNT}/reports/p1`)).toMatchObject({
      favouriteVersion: 1,
      sharing: { version: 3 }
    });
  });

  it('leaves the date the list shows alone: sharing and the favourite are not new content', async () => {
    const { db, docs } = fakeDb(new Map([account(), ...paidReport()]));
    const options = { db, now: NOW, mintId: (): string => 'paidLinkId0000000000' };
    await updateConsumerReportSharing('u1', 'p1', { publicEnabled: true }, options);
    await setFavouriteVersion('u1', 'p1', 1, options);
    expect(docs.get(`${ACCOUNT}/reports/p1`)!.updatedAt).toBe('2026-12-22T00:00:00.000Z');
  });

  it('keeps a version picked while the link is off, and shares it once the link is on', async () => {
    const { db, docs } = fakeDb(new Map([account(), ...paidReport()]));
    const options = { db, now: NOW, mintId: (): string => 'paidLinkId0000000000' };
    // the share panel's order: pick the version, then turn the link on
    expect(
      await updateConsumerReportSharing('u1', 'p1', { sharedVersion: 1 }, options)
    ).toMatchObject({ enabled: false, version: 1 });
    expect(
      await updateConsumerReportSharing('u1', 'p1', { publicEnabled: true }, options)
    ).toMatchObject({ enabled: true, publicId: 'paidLinkId0000000000', version: 1 });
    // both in one change
    await updateConsumerReportSharing('u1', 'p1', { publicEnabled: false }, options);
    expect(docs.get(`${ACCOUNT}/reports/p1`)!.sharing).toMatchObject({ version: null });
    expect(
      await updateConsumerReportSharing(
        'u1',
        'p1',
        { publicEnabled: true, sharedVersion: 3 },
        options
      )
    ).toMatchObject({ enabled: true, version: 3 });
  });

  it('switching off a link that has no id clears the version, as switching off one with an id does', async () => {
    const { db } = fakeDb(new Map([account(), ...paidReport()]));
    expect(
      await updateConsumerReportSharing(
        'u1',
        'p1',
        { publicEnabled: false, sharedVersion: 2 },
        { db, now: NOW }
      )
    ).toMatchObject({ enabled: false, publicId: null, version: null });
  });

  it('refuses versions a report does not have, and 404s on a missing report', async () => {
    const { db } = fakeDb(new Map([account(), cvReport(), ...paidReport()]));
    await expect(
      updateConsumerReportSharing('u1', 'p1', { sharedVersion: 4 }, { db })
    ).rejects.toMatchObject({ statusCode: 400, data: { reason: 'invalid-version' } });
    await expect(
      updateConsumerReportSharing('u1', 'cv_score', { favouriteVersion: 1 }, { db })
    ).rejects.toMatchObject({ statusCode: 400, data: { reason: 'no-versions' } });
    for (const id of ['missing', 'bad/id']) {
      await expect(
        updateConsumerReportSharing('u1', id, { showName: true }, { db })
      ).rejects.toMatchObject({ statusCode: 404 });
    }
  });
});

describe('resolvePublicReport', () => {
  const shared = (extra: Data = {}): [string, Data][] => [
    account(),
    cvReport({
      sharing: { enabled: true, publicId: 'k7Qx2mVb9TzL4pWn', showName: false, ...extra }
    }),
    ['public_report_links/k7Qx2mVb9TzL4pWn', { uid: 'u1', reportId: 'cv_score', createdAt: AT }]
  ];

  it('shows the latest score, headline only, with no name unless they show it', async () => {
    withLatest(82, 4);
    const { db } = fakeDb(new Map(shared()));
    const view = await resolvePublicReport('k7Qx2mVb9TzL4pWn', { db });
    expect(view).toEqual({
      toolId: 'cv_score',
      scoredAt: '2026-12-20T10:00:00.000Z',
      who: { showName: false, displayName: null },
      total: 82,
      areas: [
        { id: 'achievements', score: 22, maxScore: 30 },
        { id: 'skills', score: 17, maxScore: 20 }
      ]
    });
    expect(JSON.stringify(view)).not.toMatch(/Secret|Sam|Data analyst|41000|reasons|highlights|u1/);
  });

  it('shows the display name, never the PDF name, when they show it', async () => {
    withLatest(77);
    const { db } = fakeDb(new Map(shared({ showName: true })));
    const view = await resolvePublicReport('k7Qx2mVb9TzL4pWn', { db });
    expect(view!.who).toEqual({ showName: true, displayName: 'Sam' });
    expect(JSON.stringify(view)).not.toContain('Taylor');
  });

  it('answers null for any link that is not live', async () => {
    withLatest(77);
    const cases: [string, [string, Data][]][] = [
      ['short', shared()],
      ['unknownLinkId0000000', shared()],
      ['k7Qx2mVb9TzL4pWn', [account(), ['public_report_links/k7Qx2mVb9TzL4pWn', { uid: 'u1' }]]],
      ['k7Qx2mVb9TzL4pWn', shared({ enabled: false })],
      ['k7Qx2mVb9TzL4pWn', shared({ publicId: 'anotherLinkId0000000' })],
      [
        'k7Qx2mVb9TzL4pWn',
        [account(), ['public_report_links/k7Qx2mVb9TzL4pWn', { uid: 'u1', reportId: 'cv_score' }]]
      ]
    ];
    for (const [id, docs] of cases) {
      const { db } = fakeDb(new Map(docs));
      await expect(resolvePublicReport(id, { db })).resolves.toBeNull();
    }
    withLatest(null);
    const { db } = fakeDb(new Map(shared()));
    await expect(resolvePublicReport('k7Qx2mVb9TzL4pWn', { db })).resolves.toBeNull();
  });

  it('shows the chosen version of a paid report', async () => {
    const link: [string, Data] = [
      'public_report_links/paidLinkId0000000000',
      { uid: 'u1', reportId: 'p1' }
    ];
    const sharing = { enabled: true, publicId: 'paidLinkId0000000000', showName: false };
    const { db } = fakeDb(
      new Map([account(), ...paidReport('p1', { sharing: { ...sharing, version: 3 } }), link])
    );
    await expect(resolvePublicReport('paidLinkId0000000000', { db })).resolves.toMatchObject({
      toolId: 'make_your_case',
      total: 63
    });
    const favourite = fakeDb(new Map([account(), ...paidReport('p1', { sharing }), link]));
    await expect(
      resolvePublicReport('paidLinkId0000000000', { db: favourite.db })
    ).resolves.toMatchObject({
      total: 62
    });
    const missing = fakeDb(
      new Map([account(), paidReport('p1', { sharing: { ...sharing, version: 7 } })[0]!, link])
    );
    await expect(
      resolvePublicReport('paidLinkId0000000000', { db: missing.db })
    ).resolves.toBeNull();
  });
});

describe('deleteConsumerReport', () => {
  it('deletes the report, every version and its link, leaving the career profile', async () => {
    const link = 'public_report_links/paidLinkId0000000000';
    const versionDoc = `${ACCOUNT}/cv_versions/3`;
    const { db, docs } = fakeDb(
      new Map([
        account(),
        [versionDoc, { version: 3 }],
        ...paidReport('p1', { sharing: { enabled: true, publicId: 'paidLinkId0000000000' } }),
        [link, { uid: 'u1', reportId: 'p1' }]
      ])
    );
    await deleteConsumerReport('u1', 'p1', { db, now: NOW });
    expect([...docs.keys()].filter((key) => key.includes('reports/p1'))).toEqual([]);
    expect(docs.has(link)).toBe(false);
    expect(docs.has(versionDoc)).toBe(true);
    expect(docs.get(ACCOUNT)).not.toHaveProperty('cvScoreReportDeletedAt');
  });

  it('records the CV score report’s delete on the account', async () => {
    const { db, docs } = fakeDb(new Map([account(), cvReport()]));
    await deleteConsumerReport('u1', 'cv_score', { db, now: NOW });
    expect(docs.has(REPORT)).toBe(false);
    expect(docs.get(ACCOUNT)!.cvScoreReportDeletedAt).toBe(AT);
  });

  it('404s on a missing report or a bad id', async () => {
    const { db } = fakeDb(new Map([account()]));
    for (const id of ['cv_score', '../x']) {
      await expect(deleteConsumerReport('u1', id, { db })).rejects.toMatchObject({
        statusCode: 404
      });
    }
  });
});

describe('paid report versions (Phases 6–8)', () => {
  const input = {
    toolId: 'make_your_case' as const,
    title: 'Case for a raise',
    subtitle: null,
    depth: 'deeper' as const,
    creditsSpent: 12,
    headline: { total: 61, areas: [] },
    payload: { draft: 'x' }
  };

  it('keeps a first version and up to two regenerations', async () => {
    const { db, docs } = fakeDb(new Map([account()]));
    const id = await createPaidReport('u1', input, { db, now: NOW });
    expect(docs.get(`${ACCOUNT}/reports/${id}`)).toMatchObject({
      isPaid: true,
      versionCount: 1,
      favouriteVersion: 1,
      maxRegenerations: 2
    });
    const regenerate = {
      depth: 'deeper' as const,
      creditsSpent: 0,
      tone: 'bolder' as const,
      headline: input.headline,
      payload: {}
    };
    await expect(addReportVersion('u1', id, regenerate, { db, now: NOW })).resolves.toBe(2);
    await expect(addReportVersion('u1', id, regenerate, { db, now: NOW })).resolves.toBe(3);
    await expect(addReportVersion('u1', id, regenerate, { db, now: NOW })).rejects.toMatchObject({
      statusCode: 409,
      data: { reason: 'no-regenerations-left' }
    });
    expect(docs.get(`${ACCOUNT}/reports/${id}/versions/3`)).toMatchObject({ tone: 'bolder' });
    await expect(setFavouriteVersion('u1', id, 4, { db })).rejects.toMatchObject({
      statusCode: 400
    });
    await expect(addReportVersion('u1', 'cv_score', regenerate, { db })).rejects.toMatchObject({
      statusCode: 404
    });
  });
});

describe('reading stored reports', () => {
  it('fills damaged fields with safe defaults', () => {
    expect(
      toConsumerReport('x', { toolId: 'cv_score', sharing: 'bad', favouriteVersion: -1 })
    ).toMatchObject({
      title: '',
      subtitle: null,
      paidCredits: 0,
      paidDepth: null,
      maxRegenerations: 0,
      favouriteVersion: 1,
      cvVersionNumber: null,
      sharing: { enabled: false, publicId: null, showName: false, enabledAt: null, version: null },
      createdAt: '',
      updatedAt: ''
    });
    expect(toConsumerReport('x', null)).toBeNull();
  });

  it('skips a damaged paid version', async () => {
    const { db } = fakeDb(
      new Map([
        account(),
        ...paidReport().slice(0, 2),
        [`${ACCOUNT}/reports/p1/versions/2`, { version: 2 }],
        [
          `${ACCOUNT}/reports/p1/versions/3`,
          { version: 3, headline: { total: 1, areas: [] }, tone: 'loud' }
        ],
        [`${ACCOUNT}/reports/p1/versions/4`, 'x' as unknown as Data]
      ])
    );
    const detail = await getConsumerReport('u1', 'p1', { db, now: NOW });
    expect(
      detail.kind === 'paid' && detail.versions.map((entry) => [entry.version, entry.tone])
    ).toEqual([
      [1, 'recommended'],
      [3, null]
    ]);
    expect(detail.report.total).toBeNull();
  });
});

describe('syncCvScoreReport', () => {
  it('makes the report, then moves it to each new score, clearing a delete', async () => {
    const { db, docs } = fakeDb(new Map([account({ cvScoreReportDeletedAt: AT })]));
    await syncCvScoreReport(db, 'u1', 2, new Date(NOW));
    expect(docs.get(REPORT)).toMatchObject({ cvVersionNumber: 2 });
    expect(docs.get(ACCOUNT)!.cvScoreReportDeletedAt).toBeNull();
    await syncCvScoreReport(db, 'u1', 3, new Date(NOW));
    expect(docs.get(REPORT)).toMatchObject({ cvVersionNumber: 3 });
  });

  it('does nothing without an account, and logs a failure without throwing', async () => {
    const { db, docs } = fakeDb();
    await syncCvScoreReport(db, 'u1', 2, new Date(NOW));
    expect(docs.size).toBe(0);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = {
      runTransaction: () => Promise.reject('down'),
      collection: db.collection
    } as unknown as Firestore;
    await expect(syncCvScoreReportQuietly(broken, 'u1', 2, new Date(NOW))).resolves.toBeUndefined();
    expect(logged).toHaveBeenCalledWith('CV score report sync failed:', 'down');
  });
});

describe('deletePublicLinksOf', () => {
  it('deletes nothing when there is nothing to delete', async () => {
    const { db } = fakeDb(new Map([account()]));
    const withWhere = {
      ...db,
      collection: (name: string) => {
        const ref = db.collection(name) as unknown as Data;
        return { ...ref, where: (): Data => ({ get: async (): Promise<Data> => ({ docs: [] }) }) };
      }
    } as unknown as Firestore;
    await expect(deletePublicLinksOf(withWhere, 'u1')).resolves.toBe(0);
  });
});

// ---- Define Your Path (openspec paths-gaps-and-report) ----

const PATH_REPORT = `${ACCOUNT}/reports/path_2134`;
const UNLOCK = `${ACCOUNT}/path_unlocks/2134`;
const SHARING = { enabled: false, publicId: null, showName: false, enabledAt: null, version: null };
const pathReport = (extra: Data = {}): [string, Data] => [
  PATH_REPORT,
  {
    id: 'path_2134',
    toolId: 'define_your_path',
    title: 'Programmers',
    isPaid: false,
    versionCount: 1,
    favouriteVersion: 1,
    cvVersionNumber: null,
    pathSocCode: '2134',
    sharing: SHARING,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
    ...extra
  }
];
const PATH_DATA = {
  socCode: '2134',
  country: 'uk',
  currency: 'GBP',
  workAreaName: 'Leeds',
  jobTitle: 'Data analyst',
  jobGroupTitle: 'Programmers',
  userPay: 41000,
  isCurrentJobGroup: true,
  chosenPath: null,
  chosenEndNationalPay: null,
  keptPaths: [{}, {}],
  topPaths: [],
  essentialSkills: { labels: {}, jobs: {} },
  cvMatchedSkillIds: null
};

describe('Define Your Path reports', () => {
  beforeEach(() => {
    withLatest(null);
    getConsumerPathsReport.mockReset().mockResolvedValue(PATH_DATA);
    getPublicPathData.mockReset();
    readPathUnlock.mockReset().mockResolvedValue({ socCode: '2134' });
    getSocSkills.mockReset().mockResolvedValue({ title: 'Programmers' });
  });

  it('backfills trees unlocked before 6d-2b once, and lists each with its kept count', async () => {
    const { db, docs } = fakeDb(
      new Map([
        account(),
        [UNLOCK, { socCode: '2134', keptPaths: [{}, {}, {}] }],
        [`${ACCOUNT}/path_unlocks/2133`, { socCode: '2133' }]
      ])
    );
    getSocSkills.mockRejectedValueOnce(new Error('down'));
    const items = await listConsumerReports('u1', { db, now: NOW });
    expect(items.map((item) => [item.id, item.keptCount, item.total])).toEqual([
      ['path_2133', 0, null],
      ['path_2134', 3, null]
    ]);
    expect(docs.get(PATH_REPORT)?.title).toBe('2134');
    expect(docs.get(`${ACCOUNT}/reports/path_2133`)?.title).toBe('Programmers');
    expect(docs.get(ACCOUNT)?.pathReportsBackfilledAt).toBe(AT);
    docs.delete(PATH_REPORT);
    await expect(listConsumerReports('u1', { db, now: NOW })).resolves.toHaveLength(1);
  });

  it('opens a report live from its tree, with its kept count', async () => {
    const { db } = fakeDb(new Map([account(), pathReport()]));
    const detail = await getConsumerReport('u1', 'path_2134', { db, now: NOW });
    expect(detail).toMatchObject({
      kind: 'define_your_path',
      report: { id: 'path_2134', toolId: 'define_your_path', keptCount: 2 },
      sharing: SHARING,
      socCode: '2134',
      jobTitle: 'Data analyst'
    });
    expect(getConsumerPathsReport).toHaveBeenCalledWith(
      expect.objectContaining({ uid: 'u1', jobTitle: 'Data analyst' }),
      '2134',
      { db }
    );
  });

  it('makes a missing report on opening an unlocked tree, and clears its delete mark', async () => {
    const { db, docs } = fakeDb(
      new Map([account(), [UNLOCK, { socCode: '2134', reportDeletedAt: AT }]])
    );
    await expect(getConsumerReport('u1', 'path_2134', { db, now: NOW })).resolves.toMatchObject({
      report: { id: 'path_2134', createdAt: AT }
    });
    expect(docs.get(UNLOCK)?.reportDeletedAt).toBeNull();
    const { db: noMark, docs: noMarkDocs } = fakeDb(
      new Map([account(), [UNLOCK, { socCode: '2134' }]])
    );
    await getConsumerReport('u1', 'path_2134', { db: noMark, now: NOW });
    expect(noMarkDocs.get(UNLOCK)).not.toHaveProperty('reportDeletedAt');
  });

  it('answers 404 for a tree that isn’t unlocked, or whose unlock went before the write', async () => {
    getConsumerPathsReport.mockResolvedValue(null);
    const { db } = fakeDb(new Map([account()]));
    await expect(getConsumerReport('u1', 'path_2134', { db, now: NOW })).rejects.toMatchObject({
      statusCode: 404
    });
    getConsumerPathsReport.mockResolvedValue(PATH_DATA);
    await expect(getConsumerReport('u1', 'path_2134', { db, now: NOW })).rejects.toMatchObject({
      statusCode: 404
    });
  });

  it('turns the shared pay on and off, for a Define Your Path report only', async () => {
    const { db, docs } = fakeDb(new Map([account(), pathReport(), cvReport()]));
    await expect(
      updateConsumerReportSharing('u1', 'path_2134', { showPay: false }, { db, now: NOW })
    ).resolves.toMatchObject({ showPay: false });
    expect((docs.get(PATH_REPORT)?.sharing as Data).showPay).toBe(false);
    expect(toConsumerReport('path_2134', docs.get(PATH_REPORT))?.sharing.showPay).toBe(false);
    await expect(
      updateConsumerReportSharing('u1', 'cv_score', { showPay: true }, { db, now: NOW })
    ).rejects.toMatchObject({ statusCode: 400, data: { reason: 'no-pay' } });
  });

  it('deletes the report and marks its unlock, which stays', async () => {
    const { db, docs } = fakeDb(new Map([account(), pathReport(), [UNLOCK, { socCode: '2134' }]]));
    await deleteConsumerReport('u1', 'path_2134', { db, now: NOW });
    expect(docs.has(PATH_REPORT)).toBe(false);
    expect(docs.get(UNLOCK)).toEqual({ socCode: '2134', reportDeletedAt: AT });
    readPathUnlock.mockResolvedValue(null);
    const { db: gone, docs: goneDocs } = fakeDb(
      new Map([account(), pathReport({ pathSocCode: null })])
    );
    await deleteConsumerReport('u1', 'path_2134', { db: gone, now: NOW });
    expect(goneDocs.has(UNLOCK)).toBe(false);
  });

  it('shares the route by official names and the national pay, with the name only when asked', async () => {
    const shared = {
      ...SHARING,
      enabled: true,
      publicId: 'abcdefghijklmnopqrstuv',
      showName: true
    };
    const { db } = fakeDb(
      new Map([
        account(),
        pathReport({ sharing: shared }),
        ['public_report_links/abcdefghijklmnopqrstuv', { uid: 'u1', reportId: 'path_2134' }]
      ])
    );
    getPublicPathData.mockResolvedValue({
      country: 'uk',
      start: { title: 'Programmers', groupTitle: 'Programmers' },
      path: { steps: [{ title: 'Analyst', groupTitle: 'Analysts' }], label: 'good' },
      endNationalPay: 52000
    });
    await expect(resolvePublicReport('abcdefghijklmnopqrstuv', { db })).resolves.toEqual({
      toolId: 'define_your_path',
      scoredAt: '2026-12-02T00:00:00.000Z',
      who: { showName: true, displayName: 'Sam' },
      country: 'uk',
      currency: 'GBP',
      start: { title: 'Programmers', groupTitle: 'Programmers' },
      path: { steps: [{ title: 'Analyst', groupTitle: 'Analysts' }], label: 'good' },
      endPay: 52000
    });
    getPublicPathData.mockResolvedValue(null);
    await expect(resolvePublicReport('abcdefghijklmnopqrstuv', { db })).resolves.toBeNull();
  });

  it('shares no plan, nor how much of it is planned, when the chosen path has one', async () => {
    const shared = { ...SHARING, enabled: true, publicId: 'abcdefghijklmnopqrstuv' };
    const { db } = fakeDb(
      new Map([
        account(),
        pathReport({ sharing: shared }),
        ['public_report_links/abcdefghijklmnopqrstuv', { uid: 'u1', reportId: 'path_2134' }],
        [
          'consumer_accounts/u1/path_unlocks/2134/dives/2134__2133',
          // part planned (paths-dive-length): its length is private too
          { socs: ['2133', '2136'], plannedMoves: 1, favouriteVersion: 1, versionCount: 1 }
        ],
        [
          'consumer_accounts/u1/path_unlocks/2134/dives/2134__2133/versions/1',
          { plan: { totalTime: '2 years', totalTimeNote: 'Private', moves: [] } }
        ]
      ])
    );
    getPublicPathData.mockResolvedValue({
      country: 'uk',
      start: { title: 'Programmers', groupTitle: 'Programmers' },
      path: { steps: [{ title: 'Analyst', groupTitle: 'Analysts' }], label: 'good' },
      endNationalPay: 52000
    });
    const view = await resolvePublicReport('abcdefghijklmnopqrstuv', { db });
    expect(Object.keys(view ?? {}).sort()).toEqual(
      ['country', 'currency', 'endPay', 'path', 'scoredAt', 'start', 'toolId', 'who'].sort()
    );
    expect(JSON.stringify(view)).not.toMatch(/plan|actions|watchOuts|Private/);
  });
});
