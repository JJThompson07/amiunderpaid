// cspell:ignore Northwind
// Saved CVs against an in-memory Firestore fake: paths, sub-collections, transactions (reads first,
// writes applied at the end, all or nothing) and count().
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import type { CvReadData } from '../../../../shared/utils/cvRead';
import {
  CV_MAX_DOC_BYTES,
  CV_MAX_SAVED,
  CV_MAX_SAVED_TEXT_BYTES
} from '../../../../shared/utils/cvUpload';

vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);
vi.mock('../../firebase', () => ({ useAdminFirestore: (): never => undefined as never }));
vi.stubGlobal('useRuntimeConfig', () => ({ consumerEmailHashSecret: 'test-secret' }));

const {
  SAVED_CVS_COLLECTION,
  assertSavedCvFitsFirestoreLimit,
  claimFreeCvReadAndSaveResult,
  countSavedCvs,
  deleteSavedCv,
  getSavedCvForServer,
  isValidSavedCvId,
  listSavedCvs,
  parseCvUpdateRequest,
  requireSavedCvId,
  saveSavedCv,
  spendCreditsAndSaveCvRead,
  updateSavedCv
} = await import('../saved');

type Data = Record<string, unknown>;
type Docs = Map<string, Data>;

/** Documents keyed by full path, e.g. `consumer_accounts/u1/saved_cvs/cv1`. */
const fakeDb = (docs: Docs = new Map()): { db: Firestore; docs: Docs } => {
  let nextId = 0;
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
    doc: (id?: string) => docRef(`${path}/${id ?? `auto${(nextId += 1)}`}`),
    get: async () => ({ docs: childrenOf(path).map(snapshotOf) }),
    count: () => ({ get: async () => ({ data: () => ({ count: childrenOf(path).length }) }) })
  });
  const db = {
    collection: (name: string) => collectionRef(name),
    runTransaction: async <T>(fn: (transaction: object) => Promise<T>): Promise<T> => {
      const writes: (() => void)[] = [];
      const ref = (target: Data): string => target.path as string;
      const result = await fn({
        get: async (target: Data) =>
          target.isCollection
            ? { docs: childrenOf(ref(target)).map(snapshotOf) }
            : snapshotOf(ref(target)),
        create: (target: Data, data: Data) => {
          writes.push(() => {
            if (docs.has(ref(target))) {
              throw new Error('already exists');
            }
            docs.set(ref(target), data);
          });
        },
        update: (target: Data, data: Data) => {
          writes.push(() => docs.set(ref(target), { ...docs.get(ref(target)), ...data }));
        },
        set: (target: Data, data: Data, options?: { merge?: boolean }) => {
          writes.push(() =>
            docs.set(ref(target), options?.merge ? { ...docs.get(ref(target)), ...data } : data)
          );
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
  return { db, docs };
};

const NOW = Date.UTC(2026, 11, 19, 10);
const at = (minutes: number): string => new Date(NOW + minutes * 60_000).toISOString();
const ACCOUNT = 'consumer_accounts/u1';
const cvPath = (id: string): string => `${ACCOUNT}/${SAVED_CVS_COLLECTION}/${id}`;
const READ_DATA: CvReadData = {
  summary: 'Platform engineer',
  roles: [],
  careerBreaks: [],
  skills: ['Kubernetes'],
  education: [],
  certifications: [],
  projects: [],
  languages: []
};

const storedCv = (name: string, minutes: number, extra: Data = {}): Data => ({
  name,
  anonymisedText: `[Candidate]\n${name}`,
  wordCount: 2,
  employerMode: 'remove_for_me',
  employerMap: { 'Employer 1': 'Northwind' },
  inUse: false,
  read: null,
  createdAt: at(minutes),
  updatedAt: at(minutes),
  ...extra
});

const withCvs = (cvs: Record<string, Data>, account: Data = { freeCvReadUsedAt: null }): Docs =>
  new Map<string, Data>([
    [ACCOUNT, account],
    ...Object.entries(cvs).map(([id, data]) => [cvPath(id), data] as [string, Data])
  ]);

const INPUT = {
  name: 'Platform CV',
  anonymisedText: '[Candidate]\nSenior Platform Engineer\nEmployer 1',
  employerMode: 'remove_for_me' as const,
  employerMap: { 'Employer 1': 'Northwind' }
};

describe('isValidSavedCvId', () => {
  it('accepts Firestore-style ids', () => {
    expect(isValidSavedCvId('aB3dE5gH7jK9mN1pQ3sT')).toBe(true);
    expect(isValidSavedCvId('cv_1-a')).toBe(true);
  });

  it('refuses empty, path-like, dotted, overlong and non-string ids', () => {
    for (const id of ['', 'a/b', '.', '..', 'a.b', 'x'.repeat(129), 7, null]) {
      expect(isValidSavedCvId(id)).toBe(false);
    }
  });
});

describe('requireSavedCvId', () => {
  it('returns a valid id and answers 400 for anything else', () => {
    expect(requireSavedCvId('cv1')).toBe('cv1');
    expect(() => requireSavedCvId('../x')).toThrow(expect.objectContaining({ statusCode: 400 }));
    expect(() => requireSavedCvId(undefined)).toThrow(expect.objectContaining({ statusCode: 400 }));
  });
});

describe('assertSavedCvFitsFirestoreLimit', () => {
  const doc = (anonymisedText: string, extra: Data = {}): never =>
    ({ ...storedCv('A', 0), anonymisedText, ...extra }) as never;

  it('passes a normal CV', () => {
    expect(() => assertSavedCvFitsFirestoreLimit(doc('[Candidate]\nNurse'))).not.toThrow();
  });

  it('counts the text in UTF-8 bytes, not characters', () => {
    // 3 bytes each: under the limit in characters, over it in bytes
    const text = '€'.repeat(Math.floor(CV_MAX_SAVED_TEXT_BYTES / 3) + 1);
    expect(() => assertSavedCvFitsFirestoreLimit(doc(text))).toThrow(
      expect.objectContaining({ statusCode: 400, data: { reason: 'text-too-long' } })
    );
  });

  it('refuses a document whose read takes it over the whole-document limit', () => {
    const text = 'x'.repeat(CV_MAX_SAVED_TEXT_BYTES);
    const read = { data: { ...READ_DATA, summary: 'y'.repeat(CV_MAX_DOC_BYTES) } };
    expect(() => assertSavedCvFitsFirestoreLimit(doc(text))).not.toThrow();
    expect(() => assertSavedCvFitsFirestoreLimit(doc(text, { read }))).toThrow(
      expect.objectContaining({ data: { reason: 'text-too-long' } })
    );
  });
});

describe('reading saved CVs', () => {
  it('counts them', async () => {
    const { db } = fakeDb(withCvs({ a: storedCv('A', 0), b: storedCv('B', 1) }));
    await expect(countSavedCvs('u1', { db })).resolves.toBe(2);
    await expect(countSavedCvs('u2', { db })).resolves.toBe(0);
  });

  it('lists them newest first, without the employer map', async () => {
    const { db } = fakeDb(
      withCvs({ a: storedCv('Old', 0), c: storedCv('Same time', 5), b: storedCv('New', 5) })
    );
    const cvs = await listSavedCvs('u1', { db });
    expect(cvs.map((cv) => cv.id)).toEqual(['c', 'b', 'a']);
    expect(cvs[0]).not.toHaveProperty('employerMap');
    expect(cvs[2]).toEqual({
      id: 'a',
      name: 'Old',
      anonymisedText: '[Candidate]\nOld',
      wordCount: 2,
      employerMode: 'remove_for_me',
      inUse: false,
      read: null,
      createdAt: at(0),
      updatedAt: at(0)
    });
  });

  it('reads damaged or missing fields safely', async () => {
    const { db } = fakeDb(
      withCvs({
        a: { employerMode: 'shred', employerMap: null, inUse: 'yes', read: { depth: 'base' } }
      })
    );
    await expect(listSavedCvs('u1', { db })).resolves.toEqual([
      {
        id: 'a',
        name: '',
        anonymisedText: '',
        wordCount: 0,
        employerMode: 'keep',
        inUse: false,
        read: null,
        createdAt: '',
        updatedAt: ''
      }
    ]);
    await expect(getSavedCvForServer('u1', 'a', { db })).resolves.toMatchObject({
      employerMap: {}
    });
  });

  it('keeps a valid stored read', async () => {
    const read = { data: READ_DATA, depth: 'deeper', readAt: at(3) };
    const { db } = fakeDb(withCvs({ a: storedCv('A', 0, { read }) }));
    await expect(listSavedCvs('u1', { db })).resolves.toMatchObject([{ read }]);
  });

  it('reads a pre-3b stored read whose projects have no hasLink as having no link', async () => {
    const project = { kind: 'project', title: 'App', description: null, start: null, end: null };
    const read = { data: { ...READ_DATA, projects: [project] }, depth: 'base', readAt: at(3) };
    const { db } = fakeDb(withCvs({ a: storedCv('A', 0, { read }) }));
    await expect(listSavedCvs('u1', { db })).resolves.toMatchObject([
      { read: { data: { projects: [{ ...project, hasLink: false }] }, depth: 'base' } }
    ]);
  });

  it('gives the server one CV with its employer map, or a 404', async () => {
    const { db } = fakeDb(withCvs({ a: storedCv('A', 0) }));
    await expect(getSavedCvForServer('u1', 'a', { db })).resolves.toMatchObject({
      id: 'a',
      anonymisedText: '[Candidate]\nA',
      employerMap: { 'Employer 1': 'Northwind' }
    });
    await expect(getSavedCvForServer('u1', 'zz', { db })).rejects.toMatchObject({
      statusCode: 404,
      data: { reason: 'cv-not-found' }
    });
  });
});

describe('saveSavedCv', () => {
  it('saves the first CV in use, whatever was asked, with its word count', async () => {
    const { db, docs } = fakeDb(withCvs({}));
    const cv = await saveSavedCv('u1', { ...INPUT, inUse: false }, { db, now: NOW });
    expect(cv).toEqual({
      id: 'auto1',
      name: 'Platform CV',
      anonymisedText: INPUT.anonymisedText,
      wordCount: 6,
      employerMode: 'remove_for_me',
      inUse: true,
      read: null,
      createdAt: at(0),
      updatedAt: at(0)
    });
    expect(docs.get(cvPath('auto1'))).toMatchObject({
      employerMap: { 'Employer 1': 'Northwind' },
      inUse: true
    });
  });

  it('moves "in use" to the new CV by default', async () => {
    const { db, docs } = fakeDb(withCvs({ a: storedCv('A', 0, { inUse: true }) }));
    const cv = await saveSavedCv('u1', INPUT, { db, now: NOW });
    expect(cv.inUse).toBe(true);
    expect(docs.get(cvPath('a'))).toMatchObject({ inUse: false, updatedAt: at(0) });
  });

  it('leaves "in use" where it was when the box is unticked', async () => {
    const { db, docs } = fakeDb(withCvs({ a: storedCv('A', 0, { inUse: true }) }));
    const cv = await saveSavedCv('u1', { ...INPUT, inUse: false }, { db, now: NOW });
    expect(cv.inUse).toBe(false);
    expect(docs.get(cvPath('a'))).toMatchObject({ inUse: true });
  });

  it('refuses an 11th CV and writes nothing', async () => {
    const ten = Object.fromEntries(
      Array.from({ length: CV_MAX_SAVED }, (_, i) => [`cv${i}`, storedCv(`CV ${i}`, i)])
    );
    const { db, docs } = fakeDb(withCvs(ten));
    await expect(saveSavedCv('u1', INPUT, { db, now: NOW })).rejects.toMatchObject({
      statusCode: 409,
      data: { reason: 'cv-limit-reached' }
    });
    expect([...docs.keys()].filter((key) => key.includes(SAVED_CVS_COLLECTION))).toHaveLength(
      CV_MAX_SAVED
    );
  });

  it('answers 404 when the account is gone', async () => {
    const { db, docs } = fakeDb();
    await expect(saveSavedCv('u1', INPUT, { db, now: NOW })).rejects.toMatchObject({
      statusCode: 404
    });
    expect(docs.size).toBe(0);
  });

  it('refuses oversized text before opening a transaction', async () => {
    const { db } = fakeDb(withCvs({}));
    const runTransaction = vi.spyOn(db, 'runTransaction');
    const anonymisedText = 'x'.repeat(CV_MAX_SAVED_TEXT_BYTES + 1);
    await expect(saveSavedCv('u1', { ...INPUT, anonymisedText }, { db })).rejects.toMatchObject({
      data: { reason: 'text-too-long' }
    });
    expect(runTransaction).not.toHaveBeenCalled();
  });
});

describe('parseCvUpdateRequest', () => {
  it('takes a name, inUse: true, or both', () => {
    expect(parseCvUpdateRequest({ name: '  Contract   roles ' })).toEqual({
      name: 'Contract roles'
    });
    expect(parseCvUpdateRequest({ inUse: true })).toEqual({ inUse: true });
    expect(parseCvUpdateRequest({ inUse: true, name: 'A' })).toEqual({ inUse: true, name: 'A' });
  });

  it.each([[null], ['x'], [[]], [{}], [{ inUse: false }], [{ name: 'A', read: null }]])(
    'refuses %j with a 400',
    (body) => {
      expect(() => parseCvUpdateRequest(body)).toThrow(
        expect.objectContaining({ statusCode: 400 })
      );
    }
  );

  it('refuses a bad name with its own reason', () => {
    expect(() => parseCvUpdateRequest({ name: '   ' })).toThrow(
      expect.objectContaining({ data: { reason: 'invalid-cv-name' } })
    );
  });
});

describe('updateSavedCv', () => {
  const three = (): Docs =>
    withCvs({
      a: storedCv('A', 0, { inUse: true }),
      b: storedCv('B', 1),
      c: storedCv('C', 2)
    });

  it('renames a CV and returns the list', async () => {
    const { db, docs } = fakeDb(three());
    const { cv, cvs } = await updateSavedCv(
      'u1',
      'b',
      { name: 'Contract roles' },
      { db, now: NOW }
    );
    expect(cv).toMatchObject({ id: 'b', name: 'Contract roles', inUse: false, updatedAt: at(0) });
    expect(cvs.map((item) => [item.id, item.name, item.inUse])).toEqual([
      ['c', 'C', false],
      ['b', 'Contract roles', false],
      ['a', 'A', true]
    ]);
    expect(docs.get(cvPath('b'))).toMatchObject({ name: 'Contract roles' });
  });

  it('moves "in use" to another CV in the same transaction', async () => {
    const { db, docs } = fakeDb(three());
    const { cvs } = await updateSavedCv('u1', 'c', { inUse: true }, { db, now: NOW });
    expect(cvs.filter((item) => item.inUse).map((item) => item.id)).toEqual(['c']);
    expect(docs.get(cvPath('a'))).toMatchObject({ inUse: false });
    expect(docs.get(cvPath('c'))).toMatchObject({ inUse: true });
  });

  it('keeps the CV in use when it is asked again', async () => {
    const { db, docs } = fakeDb(three());
    await updateSavedCv('u1', 'a', { inUse: true }, { db, now: NOW });
    expect(docs.get(cvPath('a'))).toMatchObject({ inUse: true });
  });

  it('answers 404 for a CV that is not there', async () => {
    const { db } = fakeDb(three());
    await expect(updateSavedCv('u1', 'zz', { name: 'X' }, { db })).rejects.toMatchObject({
      statusCode: 404,
      data: { reason: 'cv-not-found' }
    });
  });
});

describe('deleteSavedCv', () => {
  it('deletes a CV that is not in use and leaves the one in use', async () => {
    const { db, docs } = fakeDb(
      withCvs({ a: storedCv('A', 0, { inUse: true }), b: storedCv('B', 1) })
    );
    await expect(deleteSavedCv('u1', 'b', { db, now: NOW })).resolves.toEqual({
      deleted: true,
      inUseId: 'a'
    });
    expect(docs.has(cvPath('b'))).toBe(false);
  });

  it('gives "in use" to the newest remaining CV when the one in use goes', async () => {
    const { db, docs } = fakeDb(
      withCvs({
        a: storedCv('A', 0),
        b: storedCv('B', 5, { inUse: true }),
        c: storedCv('C', 3)
      })
    );
    await expect(deleteSavedCv('u1', 'b', { db, now: NOW })).resolves.toEqual({
      deleted: true,
      inUseId: 'c'
    });
    expect(docs.get(cvPath('c'))).toMatchObject({ inUse: true, updatedAt: at(0) });
    expect(docs.get(cvPath('a'))).toMatchObject({ inUse: false });
  });

  it('deletes the stored read with the CV but keeps the account’s free-read marker', async () => {
    const read = { data: READ_DATA, depth: 'base', readAt: at(1) };
    const { db, docs } = fakeDb(
      withCvs({ a: storedCv('A', 0, { inUse: true, read }) }, { freeCvReadUsedAt: at(1) })
    );
    await expect(deleteSavedCv('u1', 'a', { db, now: NOW })).resolves.toEqual({
      deleted: true,
      inUseId: null
    });
    expect(docs.has(cvPath('a'))).toBe(false);
    expect(docs.get(ACCOUNT)).toEqual({ freeCvReadUsedAt: at(1) });
  });

  it('answers 404 for a CV that is not there', async () => {
    const { db } = fakeDb(withCvs({}));
    await expect(deleteSavedCv('u1', 'zz', { db })).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('claimFreeCvReadAndSaveResult', () => {
  const read = { data: READ_DATA, depth: 'deeper' as const, readAt: at(2) };

  it('marks the free read used and keeps the result on the CV, together', async () => {
    const { db, docs } = fakeDb(withCvs({ a: storedCv('A', 0) }, { displayName: 'Sam' }));
    await expect(claimFreeCvReadAndSaveResult('u1', 'a', read, { db })).resolves.toBe(true);
    expect(docs.get(ACCOUNT)).toEqual({
      displayName: 'Sam',
      freeCvReadUsedAt: at(2),
      freeCvReadDepth: 'deeper',
      updatedAt: at(2)
    });
    expect(docs.get(cvPath('a'))).toMatchObject({ read, updatedAt: at(2) });
  });

  it('claims nothing when the free read is used or there is no account', async () => {
    const used = fakeDb(withCvs({ a: storedCv('A', 0) }, { freeCvReadUsedAt: at(1) }));
    await expect(claimFreeCvReadAndSaveResult('u1', 'a', read, { db: used.db })).resolves.toBe(
      false
    );
    expect(used.docs.get(cvPath('a'))).toMatchObject({ read: null });

    const none = fakeDb(new Map([[cvPath('a'), storedCv('A', 0)]]));
    await expect(claimFreeCvReadAndSaveResult('u1', 'a', read, { db: none.db })).resolves.toBe(
      false
    );
  });

  // openspec credits: the free read is once per email, across a deleted and re-joined account
  it('records the free read against the email in the same transaction', async () => {
    const { hashConsumerEmail } = await import('../../consumer/emailClaim');
    const claimPath = `consumer_email_claims/${hashConsumerEmail('sam@example.com')}`;
    const { db, docs } = fakeDb(withCvs({ a: storedCv('A', 0) }));
    docs.set(claimPath, { welcomeCreditsGranted: true });
    await expect(
      claimFreeCvReadAndSaveResult('u1', 'a', read, { db, email: 'Sam@Example.com' })
    ).resolves.toBe(true);
    expect(docs.get(claimPath)).toEqual({
      welcomeCreditsGranted: true,
      freeCvReadUsed: true,
      freeCvReadUsedAt: at(2)
    });
  });

  it('claims nothing when the email already used its free read on a deleted account', async () => {
    const { hashConsumerEmail } = await import('../../consumer/emailClaim');
    const claimPath = `consumer_email_claims/${hashConsumerEmail('sam@example.com')}`;
    const { db, docs } = fakeDb(withCvs({ a: storedCv('A', 0) }));
    docs.set(claimPath, { freeCvReadUsed: true, freeCvReadUsedAt: at(-60) });
    await expect(
      claimFreeCvReadAndSaveResult('u1', 'a', read, { db, email: 'sam@example.com' })
    ).resolves.toBe(false);
    expect(docs.get(ACCOUNT)).toEqual({ freeCvReadUsedAt: null });
    expect(docs.get(cvPath('a'))).toMatchObject({ read: null });
  });

  it('answers 404 and spends nothing when the CV was deleted during the read', async () => {
    const { db, docs } = fakeDb(withCvs({}));
    await expect(claimFreeCvReadAndSaveResult('u1', 'a', read, { db })).rejects.toMatchObject({
      statusCode: 404,
      data: { reason: 'cv-not-found' }
    });
    expect(docs.get(ACCOUNT)).toEqual({ freeCvReadUsedAt: null });
  });

  it('refuses a result that would take the document over the limit, spending nothing', async () => {
    const big = { ...read, data: { ...READ_DATA, summary: 'y'.repeat(CV_MAX_DOC_BYTES) } };
    const { db, docs } = fakeDb(withCvs({ a: storedCv('A', 0) }));
    await expect(claimFreeCvReadAndSaveResult('u1', 'a', big, { db })).rejects.toMatchObject({
      data: { reason: 'text-too-long' }
    });
    expect(docs.get(ACCOUNT)).toEqual({ freeCvReadUsedAt: null });
  });
});

describe('claimFreeCvReadAndSaveResult with "Make this my default"', () => {
  it('saves the depth as the default in the same write', async () => {
    const { db, docs } = fakeDb(withCvs({ a: storedCv('A', 0) }));
    const read = { data: READ_DATA, depth: 'deepest' as const, readAt: at(2) };
    await expect(
      claimFreeCvReadAndSaveResult('u1', 'a', read, { db, makeDefault: true })
    ).resolves.toBe(true);
    expect(docs.get(ACCOUNT)).toMatchObject({
      defaultAiDepth: 'deepest',
      freeCvReadDepth: 'deepest'
    });
  });
});

describe('spendCreditsAndSaveCvRead', () => {
  const LEDGER = `${ACCOUNT}/credit_ledger`;
  const read = { data: READ_DATA, depth: 'deeper' as const, readAt: at(2) };
  const withCredits = (balance: number, extra: Data = {}): Docs => {
    const docs = withCvs(
      { a: storedCv('Sam Taylor CV', 0, { read: { ...read, depth: 'base', readAt: at(-60) } }) },
      { freeCvReadUsedAt: at(-60), creditsBalance: balance, ...extra }
    );
    docs.set(`${LEDGER}/welcome`, {
      kind: 'welcome',
      amount: 10,
      balanceAfter: 10,
      createdAt: at(-120),
      actorType: 'system'
    });
    return docs;
  };

  it('spends the credits and saves the read together, from free credits first', async () => {
    const { db, docs } = fakeDb(withCredits(12));
    await expect(
      spendCreditsAndSaveCvRead('u1', 'a', read, { db, cost: 2, spendId: 'spend_1' })
    ).resolves.toEqual({
      balanceAfter: 10,
      income: { creditsFromFree: 2, creditsBought: 0, incomeMinor: { GBP: 0, USD: 0 } }
    });
    expect(docs.get(cvPath('a'))).toMatchObject({ read, updatedAt: at(2) });
    expect(docs.get(ACCOUNT)).toMatchObject({ creditsBalance: 10, updatedAt: at(2) });
    expect(docs.get(ACCOUNT)).not.toHaveProperty('defaultAiDepth');
    expect(docs.get(`${LEDGER}/spend_1`)).toMatchObject({
      kind: 'spend',
      amount: -2,
      balanceAfter: 10,
      actorType: 'user',
      toolId: 'cv_reread',
      depth: 'deeper',
      targetId: 'a',
      targetName: 'Sam Taylor CV',
      allocations: [{ sourceId: 'free', kind: 'free', amount: 2 }]
    });
  });

  it('saves the depth as the default when asked', async () => {
    const { db, docs } = fakeDb(withCredits(12));
    await spendCreditsAndSaveCvRead('u1', 'a', read, {
      db,
      cost: 2,
      spendId: 'spend_1',
      makeDefault: true
    });
    expect(docs.get(ACCOUNT)).toMatchObject({ defaultAiDepth: 'deeper', creditsBalance: 10 });
  });

  it('saves nothing and takes nothing when the balance fell short during the read', async () => {
    const { db, docs } = fakeDb(withCredits(1));
    await expect(
      spendCreditsAndSaveCvRead('u1', 'a', read, { db, cost: 2, spendId: 'spend_1' })
    ).rejects.toMatchObject({ statusCode: 402, data: { reason: 'insufficient-credits' } });
    expect(docs.get(cvPath('a'))?.read).toMatchObject({ depth: 'base' });
    expect(docs.get(ACCOUNT)?.creditsBalance).toBe(1);
    expect(docs.has(`${LEDGER}/spend_1`)).toBe(false);
  });

  it('adds nothing when its spend is already there (a retried transaction)', async () => {
    const docs = withCredits(10);
    docs.set(`${LEDGER}/spend_1`, {
      kind: 'spend',
      amount: -2,
      balanceAfter: 10,
      createdAt: at(1),
      actorType: 'user',
      allocations: [{ sourceId: 'free', kind: 'free', amount: 2 }]
    });
    const { db } = fakeDb(docs);
    // what it earned is read back from the spend already written
    await expect(
      spendCreditsAndSaveCvRead('u1', 'a', read, { db, cost: 2, spendId: 'spend_1' })
    ).resolves.toEqual({
      balanceAfter: 10,
      income: { creditsFromFree: 2, creditsBought: 0, incomeMinor: { GBP: 0, USD: 0 } }
    });
    expect(docs.get(ACCOUNT)?.creditsBalance).toBe(10);
  });

  it('answers 404 and takes nothing when the CV or the account is gone', async () => {
    const noCv = fakeDb(withCredits(12));
    noCv.docs.delete(cvPath('a'));
    await expect(
      spendCreditsAndSaveCvRead('u1', 'a', read, { db: noCv.db, cost: 2, spendId: 's' })
    ).rejects.toMatchObject({ statusCode: 404, data: { reason: 'cv-not-found' } });
    expect(noCv.docs.get(ACCOUNT)?.creditsBalance).toBe(12);
    const noAccount = fakeDb(new Map());
    await expect(
      spendCreditsAndSaveCvRead('u1', 'a', read, { db: noAccount.db, cost: 2, spendId: 's' })
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('refuses a result too big to save, taking nothing', async () => {
    const big = { ...read, data: { ...READ_DATA, summary: 'y'.repeat(CV_MAX_DOC_BYTES) } };
    const { db, docs } = fakeDb(withCredits(12));
    await expect(
      spendCreditsAndSaveCvRead('u1', 'a', big, { db, cost: 2, spendId: 's' })
    ).rejects.toMatchObject({ data: { reason: 'text-too-long' } });
    expect(docs.get(ACCOUNT)?.creditsBalance).toBe(12);
  });
});

describe('the fake keeps a failed transaction from writing anything', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('applies no update when a later step throws', async () => {
    const { db, docs } = fakeDb(withCvs({ a: storedCv('A', 0, { inUse: true }) }));
    await expect(
      db.runTransaction(async (transaction) => {
        transaction.update(db.collection('consumer_accounts').doc('u1'), { x: 1 });
        throw new Error('stop');
      })
    ).rejects.toThrow('stop');
    expect(docs.get(ACCOUNT)).toEqual({ freeCvReadUsedAt: null });
  });
});
