import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';

const config: { apiKeyPepper: string | undefined } = { apiKeyPepper: 'pepper-1' };
vi.stubGlobal('useRuntimeConfig', () => config);
vi.stubGlobal('createError', (err: { statusCode?: number; statusMessage?: string }) =>
  Object.assign(new Error(err.statusMessage), { statusCode: err.statusCode })
);
vi.mock('../../firebase', () => ({ useAdminFirestore: vi.fn() }));

const keys = await import('../keys');
const { forgetAccount, getAccount } = await import('../plans');
const {
  clearKeyCaches,
  createKey,
  generateKey,
  hashKey,
  isWellFormedKey,
  KEY_CACHE_MAX,
  keyCacheSizes,
  listKeys,
  lookupKey,
  markKeyUsed,
  maskKey,
  revokeKey
} = keys;

// A minimal in-memory Firestore: docs by "collection/id", every write recorded
type Data = Record<string, unknown>;
const store = new Map<string, Data>();
const writes: { op: string; path: string; data: Data }[] = [];
const reads = vi.fn();

const docRef = (path: string): unknown => ({
  path,
  id: path.split('/')[1],
  get: async (): Promise<unknown> => {
    reads(path);
    const data = store.get(path);
    return { exists: data !== undefined, id: path.split('/')[1], data: () => data };
  },
  update: async (data: Data): Promise<void> => {
    if (!store.has(path)) {
      throw new Error('no doc');
    }
    writes.push({ op: 'update', path, data });
    store.set(path, { ...store.get(path), ...data });
  }
});

const db = {
  collection: (name: string) => ({
    doc: (id: string): unknown => docRef(`${name}/${id}`),
    where: (field: string, _op: string, value: unknown): unknown => ({
      get: async (): Promise<unknown> => ({
        docs: [...store.entries()]
          .filter(([path, data]) => path.startsWith(`${name}/`) && data[field] === value)
          .map(([path, data]) => ({ id: path.split('/')[1], data: () => data }))
      })
    })
  }),
  runTransaction: async (fn: (tx: unknown) => Promise<void>): Promise<void> => {
    const pending: (() => void)[] = [];
    const tx = {
      get: (ref: { get: () => Promise<unknown> }): Promise<unknown> => ref.get(),
      create: (ref: { path: string }, data: Data): number =>
        pending.push(() => {
          if (store.has(ref.path)) {
            throw new Error('exists');
          }
          writes.push({ op: 'create', path: ref.path, data });
          store.set(ref.path, data);
        }),
      update: (ref: { path: string }, data: Data): number =>
        pending.push(() => {
          writes.push({ op: 'update', path: ref.path, data });
          store.set(ref.path, { ...store.get(ref.path), ...data });
        })
    };
    await fn(tx);
    pending.forEach((apply) => apply());
  }
} as unknown as Firestore;

const account = (uid: string, data: Data): void => {
  store.set(`api_accounts/${uid}`, data);
};

describe('key format', () => {
  it('is bmr_live_ plus 43 base62 characters, from fresh randomness each time', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const key = generateKey();
      expect(key).toMatch(/^bmr_live_[0-9A-Za-z]{43}$/);
      expect(isWellFormedKey(key)).toBe(true);
      seen.add(key);
    }
    expect(seen.size).toBe(200);
  });

  it.each(['', 'bmr_live_short', 'bmr_test_' + 'a'.repeat(43), 'bmr_live_' + 'a'.repeat(42) + '!'])(
    'rejects %s',
    (key) => {
      expect(isWellFormedKey(key)).toBe(false);
    }
  );

  it('masks to the prefix and last 4', () => {
    expect(maskKey('Ab12')).toBe('bmr_live_…Ab12');
  });
});

describe('hashKey', () => {
  beforeEach(() => {
    config.apiKeyPepper = 'pepper-1';
  });

  it('is a stable 64-hex HMAC that depends on the pepper', () => {
    const key = generateKey();
    expect(hashKey(key)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashKey(key)).toBe(hashKey(key));
    expect(hashKey(key, 'pepper-2')).not.toBe(hashKey(key));
    expect(hashKey(key)).not.toContain(key.slice(9));
  });

  it('refuses to run without a pepper, with an opaque 500', () => {
    config.apiKeyPepper = undefined;
    expect(() => hashKey('bmr_live_x')).toThrow(
      expect.objectContaining({ statusCode: 500, message: 'API keys are misconfigured.' })
    );
  });
});

describe('createKey, lookupKey, revokeKey', () => {
  beforeEach(() => {
    config.apiKeyPepper = 'pepper-1';
    store.clear();
    writes.length = 0;
    reads.mockClear();
    clearKeyCaches();
  });

  it('issues a key, stores only its hash, and looks it up', async () => {
    account('u1', { plan: 'team_50k', activeKeyCount: 0 });
    const created = await createKey('u1', '  CI pipeline  ', true, { db, now: 1000 });

    expect(created.key).toMatch(/^bmr_live_/);
    expect(created).toMatchObject({
      id: hashKey(created.key),
      name: 'CI pipeline',
      masked: `bmr_live_…${created.key.slice(-4)}`,
      revokedAt: null
    });
    expect(store.get(`api_keys/${created.id}`)).toEqual({
      uid: 'u1',
      name: 'CI pipeline',
      last4: created.key.slice(-4),
      createdAt: new Date(1000).toISOString(),
      revokedAt: null,
      lastUsedAt: null
    });
    expect(store.get('api_accounts/u1')?.activeKeyCount).toBe(1);

    expect(await lookupKey(created.key, { db, now: 2000 })).toEqual({
      keyId: created.id,
      uid: 'u1',
      last4: created.key.slice(-4)
    });
  });

  it('never writes the raw key anywhere', async () => {
    account('u1', { plan: 'team_50k', activeKeyCount: 0 });
    const { key, id } = await createKey('u1', 'k', true, { db });
    await lookupKey(key, { db });
    await markKeyUsed(id, { db });
    await revokeKey('u1', id, { db });
    const body = key.slice('bmr_live_'.length);
    expect(writes.length).toBeGreaterThan(0);
    for (const write of writes) {
      expect(JSON.stringify(write)).not.toContain(body);
    }
  });

  it('defaults a blank name and trims a long one', async () => {
    account('u1', { plan: 'team_50k', activeKeyCount: 0 });
    expect((await createKey('u1', '   ', true, { db })).name).toBe('API key');
    expect((await createKey('u1', 42, true, { db })).name).toBe('API key');
    expect((await createKey('u1', 'x'.repeat(100), true, { db })).name).toHaveLength(60);
  });

  it('refuses an unverified email with 403 and creates nothing', async () => {
    account('u1', { plan: 'free', activeKeyCount: 0 });
    await expect(createKey('u1', 'k', false, { db })).rejects.toMatchObject({ statusCode: 403 });
    expect(writes).toEqual([]);
  });

  it('refuses a user without an account with 404', async () => {
    await expect(createKey('ghost', 'k', true, { db })).rejects.toMatchObject({
      statusCode: 404
    });
  });

  it.each([
    ['free', 1, 'Your plan allows 1 active key. Revoke one to create another.'],
    ['hobby_30k', 1, 'Your plan allows 1 active key. Revoke one to create another.'],
    ['team_100k', 5, 'Your plan allows 5 active keys. Revoke one to create another.']
  ])('holds a %s account to %s active keys', async (plan, max, message) => {
    account('u1', { plan, activeKeyCount: max });
    await expect(createKey('u1', 'k', true, { db })).rejects.toMatchObject({
      statusCode: 400,
      message
    });
    expect(writes).toEqual([]);
  });

  it('treats an unknown plan as free', async () => {
    account('u1', { plan: 'starter', activeKeyCount: 1 });
    await expect(createKey('u1', 'k', true, { db })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('revokes once: a second revoke leaves the count alone', async () => {
    account('u1', { plan: 'team_50k', activeKeyCount: 0 });
    const a = await createKey('u1', 'a', true, { db });
    await createKey('u1', 'b', true, { db });
    expect(store.get('api_accounts/u1')?.activeKeyCount).toBe(2);

    await revokeKey('u1', a.id, { db, now: 5000 });
    await revokeKey('u1', a.id, { db, now: 6000 });
    expect(store.get('api_accounts/u1')?.activeKeyCount).toBe(1);
    expect(store.get(`api_keys/${a.id}`)?.revokedAt).toBe(new Date(5000).toISOString());
  });

  it("clears this instance's cached account when a key is created or revoked", async () => {
    forgetAccount();
    account('u1', { plan: 'team_50k', activeKeyCount: 0 });
    expect((await getAccount('u1', { db }))?.activeKeyCount).toBe(0);

    const { id } = await createKey('u1', 'k', true, { db });
    expect((await getAccount('u1', { db }))?.activeKeyCount).toBe(1);

    await revokeKey('u1', id, { db });
    expect((await getAccount('u1', { db }))?.activeKeyCount).toBe(0);
  });

  it('never lets the count go below zero', async () => {
    account('u1', { plan: 'free', activeKeyCount: 0 });
    store.set('api_keys/k1', { uid: 'u1', last4: 'abcd', revokedAt: null });
    await revokeKey('u1', 'k1', { db });
    expect(store.get('api_accounts/u1')?.activeKeyCount).toBe(0);
  });

  it('revokes a key whose account is gone without touching accounts', async () => {
    store.set('api_keys/k1', { uid: 'u1', last4: 'abcd', revokedAt: null });
    await revokeKey('u1', 'k1', { db });
    expect(store.has('api_accounts/u1')).toBe(false);
    expect(store.get('api_keys/k1')?.revokedAt).toEqual(expect.any(String));
  });

  it('stops accepting a revoked key on this instance at once', async () => {
    account('u1', { plan: 'free', activeKeyCount: 0 });
    const { key, id } = await createKey('u1', 'k', true, { db });
    expect(await lookupKey(key, { db, now: 0 })).not.toBeNull();
    await revokeKey('u1', id, { db, now: 1 });
    expect(await lookupKey(key, { db, now: 2 })).toBeNull();
  });

  it("404s another user's key and an unknown id", async () => {
    account('u1', { plan: 'free', activeKeyCount: 0 });
    const { id } = await createKey('u1', 'k', true, { db });
    await expect(revokeKey('u2', id, { db })).rejects.toMatchObject({ statusCode: 404 });
    await expect(revokeKey('u1', 'nope', { db })).rejects.toMatchObject({ statusCode: 404 });
    expect(store.get(`api_keys/${id}`)?.revokedAt).toBeNull();
  });
});

describe('lookupKey caching', () => {
  beforeEach(() => {
    config.apiKeyPepper = 'pepper-1';
    store.clear();
    writes.length = 0;
    reads.mockClear();
    clearKeyCaches();
  });

  it('rejects a malformed key without a read', async () => {
    expect(await lookupKey('Bearer nonsense', { db })).toBeNull();
    expect(reads).not.toHaveBeenCalled();
  });

  it('caches a found key for 60s', async () => {
    const key = generateKey();
    store.set(`api_keys/${hashKey(key)}`, { uid: 'u1', last4: key.slice(-4), revokedAt: null });
    await lookupKey(key, { db, now: 0 });
    await lookupKey(key, { db, now: 59_999 });
    expect(reads).toHaveBeenCalledTimes(1);
    await lookupKey(key, { db, now: 60_000 });
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it('caches an unknown key for 10s, then sees it once it exists', async () => {
    const key = generateKey();
    expect(await lookupKey(key, { db, now: 0 })).toBeNull();
    store.set(`api_keys/${hashKey(key)}`, { uid: 'u1', last4: 'x', revokedAt: null });
    expect(await lookupKey(key, { db, now: 9_999 })).toBeNull();
    expect(reads).toHaveBeenCalledTimes(1);
    expect(await lookupKey(key, { db, now: 10_000 })).not.toBeNull();
  });

  it('treats a revoked or ownerless doc as unknown', async () => {
    const revoked = generateKey();
    const ownerless = generateKey();
    store.set(`api_keys/${hashKey(revoked)}`, { uid: 'u1', revokedAt: '2026-01-01' });
    store.set(`api_keys/${hashKey(ownerless)}`, { revokedAt: null });
    expect(await lookupKey(revoked, { db })).toBeNull();
    expect(await lookupKey(ownerless, { db })).toBeNull();
  });

  it('keeps both caches at their cap under a flood of distinct keys', async () => {
    for (let i = 0; i < KEY_CACHE_MAX + 50; i++) {
      await lookupKey(generateKey(), { db, now: 0 });
    }
    expect(keyCacheSizes().negative).toBe(KEY_CACHE_MAX);

    const found: string[] = [];
    for (let i = 0; i < KEY_CACHE_MAX + 50; i++) {
      const key = generateKey();
      store.set(`api_keys/${hashKey(key)}`, { uid: 'u1', last4: 'x', revokedAt: null });
      found.push(key);
    }
    for (const key of found) {
      await lookupKey(key, { db, now: 0 });
    }
    expect(keyCacheSizes().positive).toBe(KEY_CACHE_MAX);
  }, 30_000);

  it('sweeps expired entries before evicting live ones', async () => {
    const live = generateKey();
    for (let i = 0; i < KEY_CACHE_MAX - 1; i++) {
      await lookupKey(generateKey(), { db, now: 0 });
    }
    await lookupKey(live, { db, now: 9_000 });
    expect(keyCacheSizes().negative).toBe(KEY_CACHE_MAX);
    // at 11s the first 4,999 have expired; the live one hasn't
    await lookupKey(generateKey(), { db, now: 11_000 });
    expect(keyCacheSizes().negative).toBe(2);
  }, 30_000);
});

describe('markKeyUsed', () => {
  beforeEach(() => {
    store.clear();
    writes.length = 0;
    clearKeyCaches();
  });

  it('writes lastUsedAt at most once an hour', async () => {
    store.set('api_keys/k1', { uid: 'u1' });
    await markKeyUsed('k1', { db, now: 0 });
    await markKeyUsed('k1', { db, now: 3_599_999 });
    expect(writes).toHaveLength(1);
    await markKeyUsed('k1', { db, now: 3_600_000 });
    expect(writes).toHaveLength(2);
    expect(store.get('api_keys/k1')?.lastUsedAt).toBe(new Date(3_600_000).toISOString());
  });

  it('swallows a failed write, and tries again on the next request', async () => {
    await expect(markKeyUsed('missing', { db, now: 0 })).resolves.toBeUndefined();
    expect(writes).toHaveLength(0);
    store.set('api_keys/missing', { uid: 'u1' });
    await markKeyUsed('missing', { db, now: 1 });
    expect(store.get('api_keys/missing')?.lastUsedAt).toBe(new Date(1).toISOString());
  });
});

describe('listKeys', () => {
  beforeEach(() => {
    store.clear();
  });

  it("lists only the user's keys, masked, newest first", async () => {
    store.set('api_keys/a', { uid: 'u1', name: 'old', last4: 'aaaa', createdAt: '2026-01-01' });
    store.set('api_keys/b', {
      uid: 'u1',
      name: 'new',
      last4: 'bbbb',
      createdAt: '2026-02-01',
      revokedAt: '2026-03-01',
      lastUsedAt: '2026-02-15'
    });
    store.set('api_keys/c', { uid: 'u2', name: 'theirs', last4: 'cccc' });
    store.set('api_keys/d', { uid: 'u1' });
    expect(await listKeys('u1', { db })).toEqual([
      {
        id: 'b',
        name: 'new',
        masked: 'bmr_live_…bbbb',
        createdAt: '2026-02-01',
        revokedAt: '2026-03-01',
        lastUsedAt: '2026-02-15'
      },
      {
        id: 'a',
        name: 'old',
        masked: 'bmr_live_…aaaa',
        createdAt: '2026-01-01',
        revokedAt: null,
        lastUsedAt: null
      },
      {
        id: 'd',
        name: '',
        masked: 'bmr_live_…',
        createdAt: null,
        revokedAt: null,
        lastUsedAt: null
      }
    ]);
  });
});

describe('default database', () => {
  it('uses the admin Firestore when none is passed', async () => {
    const { useAdminFirestore } = await import('../../firebase');
    vi.mocked(useAdminFirestore).mockReturnValue(db);
    store.clear();
    expect(await listKeys('nobody')).toEqual([]);
    expect(await lookupKey(generateKey())).toBeNull();
    await markKeyUsed('x');
    expect(useAdminFirestore).toHaveBeenCalled();
  });
});
