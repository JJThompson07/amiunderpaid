import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { Timestamp } from 'firebase-admin/firestore';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  assertSnapshotsExist,
  decodeValue,
  emulatorTargetProblem,
  encodeValue,
  load,
  LOCAL_ACCOUNTS,
  LOCAL_PASSWORD,
  pull,
  SEED_COLLECTIONS
} from '../emulator-seed';

type Data = Record<string, unknown>;

// ---------- an in-memory Firestore with just what the script calls ----------
let store: Map<string, Map<string, Data>>;
let writes: { op: string; collection: string; id: string }[];
let commits: number;

const coll = (name: string): Map<string, Data> => {
  if (!store.has(name)) {
    store.set(name, new Map());
  }
  return store.get(name)!;
};

const pageQuery = (name: string, limit: number, after?: string): unknown => ({
  startAfter: (id: string): unknown => pageQuery(name, limit, id),
  get: async (): Promise<unknown> => {
    const ids = [...coll(name).keys()].sort().filter((id) => !after || id > after);
    return {
      docs: ids.slice(0, limit).map((id) => ({ id, data: (): Data => coll(name).get(id)! }))
    };
  }
});

const db = {
  collection: (name: string) => ({
    orderBy: (): { limit: (n: number) => unknown } => ({
      limit: (n: number): unknown => pageQuery(name, n)
    }),
    doc: (id: string): Data => ({
      collection: name,
      id,
      // seedAccounts writes users/{uid} directly
      set: async (data: Data): Promise<void> => {
        coll(name).set(id, { ...coll(name).get(id), ...data });
        writes.push({ op: 'set', collection: name, id });
      }
    })
  }),
  batch: () => {
    const ops: { collection: string; id: string; data: Data }[] = [];
    return {
      set: (ref: { collection: string; id: string }, data: Data): void => {
        ops.push({ collection: ref.collection, id: ref.id, data });
      },
      commit: async (): Promise<void> => {
        commits++;
        for (const op of ops) {
          coll(op.collection).set(op.id, op.data);
          writes.push({ op: 'set', collection: op.collection, id: op.id });
        }
      }
    };
  }
} as unknown as Firestore;

// ---------- an in-memory Auth ----------
const users = new Map<string, Data>();
const claims = new Map<string, Data>();
const auth = {
  getUser: vi.fn(async (uid: string) => {
    if (!users.has(uid)) {
      throw new Error('auth/user-not-found');
    }
    return users.get(uid);
  }),
  createUser: vi.fn(async (user: Data) => {
    users.set(user.uid as string, user);
    return user;
  }),
  setCustomUserClaims: vi.fn(async (uid: string, value: Data) => {
    claims.set(uid, value);
  })
} as unknown as Auth;

const EMULATOR_ENV = {
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  GCLOUD_PROJECT: 'demo-amiunderpaid'
};

let dir: string;
const log = vi.fn();

beforeEach(() => {
  store = new Map();
  writes = [];
  commits = 0;
  users.clear();
  claims.clear();
  vi.clearAllMocks();
  dir = mkdtempSync(join(tmpdir(), 'emulator-seed-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('emulatorTargetProblem', () => {
  it('accepts both emulators under a demo- project', () => {
    expect(emulatorTargetProblem(EMULATOR_ENV)).toBeNull();
  });

  it.each([
    [{ ...EMULATOR_ENV, FIRESTORE_EMULATOR_HOST: undefined }, 'FIRESTORE_EMULATOR_HOST'],
    [{ ...EMULATOR_ENV, FIREBASE_AUTH_EMULATOR_HOST: undefined }, 'FIREBASE_AUTH_EMULATOR_HOST'],
    [{ ...EMULATOR_ENV, GCLOUD_PROJECT: 'amiunderpaid-5a509' }, 'amiunderpaid-5a509'],
    [{ ...EMULATOR_ENV, GCLOUD_PROJECT: undefined }, "isn't a demo- project"]
  ])('refuses %o', (env, reason) => {
    expect(emulatorTargetProblem(env)).toContain(reason);
  });
});

describe('encodeValue / decodeValue', () => {
  it('round-trips Timestamps, nested and in arrays, leaving other values alone', () => {
    const at = Timestamp.fromMillis(1_764_547_200_000);
    const value = { at, nested: { list: [at, 1, 'x', null] }, plain: true };

    const encoded = encodeValue(value);
    expect(JSON.parse(JSON.stringify(encoded))).toEqual({
      at: { __ts: 1_764_547_200_000 },
      nested: { list: [{ __ts: 1_764_547_200_000 }, 1, 'x', null] },
      plain: true
    });

    const decoded = decodeValue(JSON.parse(JSON.stringify(encoded))) as typeof value;
    expect(decoded.at.toMillis()).toBe(1_764_547_200_000);
    expect((decoded.nested.list[0] as Timestamp).toMillis()).toBe(1_764_547_200_000);
    expect(decoded.plain).toBe(true);
  });

  it("doesn't treat an object with other keys besides __ts as a Timestamp", () => {
    expect(decodeValue({ __ts: 1, other: 2 })).toEqual({ __ts: 1, other: 2 });
  });

  it('leaves a lone non-numeric __ts alone instead of throwing', () => {
    expect(decodeValue({ __ts: 'text' })).toEqual({ __ts: 'text' });
  });
});

describe('pull', () => {
  it('copies only the reference collections, page by page, without writing', async () => {
    for (let i = 0; i < 1001; i++) {
      coll('regional_salary_benchmarks').set(`r${String(i).padStart(4, '0')}`, { i });
    }
    coll('uk_job_groups').set('2134', { title: 'Programmers' });
    coll('users').set('someone', { email: 'private@example.com' });
    coll('search_history').set('s1', { title: 'nurse' });

    const counts = await pull(db, dir, log);

    expect(counts).toMatchObject({ regional_salary_benchmarks: 1001, uk_job_groups: 1 });
    expect(Object.keys(counts)).toEqual([...SEED_COLLECTIONS]);
    // the ESCO skills the user section reads (skills-data-import 8.4, us-cv-skills 8.4)
    expect(SEED_COLLECTIONS).toEqual(
      expect.arrayContaining(['esco_skills', 'uk_soc_skills', 'usa_soc_skills'])
    );
    expect(writes).toEqual([]);
    const lines = readFileSync(join(dir, 'regional_salary_benchmarks.ndjson'), 'utf8')
      .trim()
      .split('\n');
    expect(lines).toHaveLength(1001);
    expect(JSON.parse(lines[1000]!)).toEqual({ id: 'r1000', data: { i: 1000 } });
    expect(readFileSync(join(dir, 'uk_job_groups.ndjson'), 'utf8')).not.toContain('private');
  });
});

describe('pull, when a read fails', () => {
  it('keeps the earlier snapshot and leaves no partial file behind', async () => {
    const file = join(dir, 'salary_benchmarks.ndjson');
    writeFileSync(file, '{"id":"old","data":{}}\n');
    const query = {
      orderBy: (): unknown => query,
      limit: (): unknown => query,
      get: async (): Promise<never> => Promise.reject(new Error('quota'))
    };
    const failing = { collection: (): unknown => query } as unknown as Firestore;

    await expect(pull(failing, dir, log)).rejects.toThrow('quota');

    expect(readFileSync(file, 'utf8')).toBe('{"id":"old","data":{}}\n');
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });
});

describe('load', () => {
  const snapshot = (collection: string, rows: { id: string; data: Data }[]): void => {
    writeFileSync(
      join(dir, `${collection}.ndjson`),
      rows.map((r) => JSON.stringify(r)).join('\n') + '\n\n'
    );
  };

  beforeEach(() => {
    for (const collection of SEED_COLLECTIONS) {
      snapshot(collection, []);
    }
  });

  it('refuses a non-emulator target before writing anything', async () => {
    snapshot('uk_job_groups', [{ id: '2134', data: { title: 'Programmers' } }]);
    await expect(
      load({ db, auth, env: { ...EMULATOR_ENV, FIRESTORE_EMULATOR_HOST: undefined } }, dir, log)
    ).rejects.toThrow('FIRESTORE_EMULATOR_HOST');
    expect(writes).toEqual([]);
    expect(auth.createUser).not.toHaveBeenCalled();
  });

  it('checks every snapshot file before writing anything', async () => {
    snapshot('salary_benchmarks', [{ id: 'a', data: {} }]);
    rmSync(join(dir, 'job_titles.ndjson'));
    await expect(load({ db, auth, env: EMULATOR_ENV }, dir, log)).rejects.toThrow(
      'job_titles.ndjson missing. Run `pnpm seed:pull` first.'
    );
    expect(writes).toEqual([]);
  });

  it('names every missing snapshot file, and passes once they all exist', () => {
    rmSync(join(dir, 'job_titles.ndjson'));
    rmSync(join(dir, 'uk_job_groups.ndjson'));
    expect(() => assertSnapshotsExist(dir)).toThrow(/uk_job_groups\.ndjson.*job_titles\.ndjson/);
    snapshot('uk_job_groups', []);
    snapshot('job_titles', []);
    expect(() => assertSnapshotsExist(dir)).not.toThrow();
  });

  it('writes every line under its id in 500-write batches, decoding Timestamps', async () => {
    snapshot(
      'regional_salary_benchmarks',
      Array.from({ length: 501 }, (_, i) => ({ id: `r${i}`, data: { i } }))
    );
    snapshot('uk_job_groups', [
      { id: '2134', data: { title: 'Programmers', updatedAt: { __ts: 1_000 } } }
    ]);

    const counts = await load({ db, auth, env: EMULATOR_ENV }, dir, log);

    expect(counts).toMatchObject({ regional_salary_benchmarks: 501, uk_job_groups: 1 });
    expect(coll('regional_salary_benchmarks').size).toBe(501);
    expect(commits).toBe(3); // 500 + 1 regional, 1 job group
    expect((coll('uk_job_groups').get('2134')!.updatedAt as Timestamp).toMillis()).toBe(1_000);
  });

  it('creates the local accounts once, with the admin claim and role on the admin', async () => {
    await load({ db, auth, env: EMULATOR_ENV }, dir, log);
    await load({ db, auth, env: EMULATOR_ENV }, dir, log);

    expect(auth.createUser).toHaveBeenCalledTimes(LOCAL_ACCOUNTS.length);
    expect(users.get('local-developer')).toMatchObject({
      email: 'developer@local.test',
      password: LOCAL_PASSWORD,
      emailVerified: true
    });
    expect(claims.get('local-admin')).toEqual({ admin: true });
    expect(claims.has('local-user')).toBe(false);
    expect(coll('users').get('local-admin')).toEqual({ role: 'admin' });
  });
});
