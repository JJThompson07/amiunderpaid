/**
 * API keys (openspec api-keys-metering-billing, design D3).
 *
 * - A key is `bmr_live_` + 32 random bytes in base62, shown to its owner once.
 * - Only an HMAC-SHA256 of it under the server-held pepper is stored, as the `api_keys` doc id, so
 *   a lookup is one read and a copy of the collection yields no usable key.
 * - Lookups are cached per instance (60s found, 10s not found), each cache capped at 5,000
 *   entries, so a flood of random keys costs bounded memory. A revoked key can therefore work on
 *   another instance for up to 60s.
 *
 * The raw key is never written, logged or cached: callers get it back once from `createKey`.
 */
import { createHmac, randomBytes } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { useAdminFirestore } from '../firebase';
import { API_ACCOUNTS_COLLECTION, forgetAccount, isPlanLevel, PLANS } from './plans';

export const KEY_PREFIX = 'bmr_live_';
export const API_KEYS_COLLECTION = 'api_keys';

const KEY_BYTES = 32;
// 62^43 > 2^256, so 43 base62 characters hold any 32-byte value
const KEY_BODY_LENGTH = 43;
const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const KEY_PATTERN = new RegExp(`^${KEY_PREFIX}[0-9A-Za-z]{${KEY_BODY_LENGTH}}$`);

export const POSITIVE_TTL_MS = 60_000;
export const NEGATIVE_TTL_MS = 10_000;
export const KEY_CACHE_MAX = 5_000;
const LAST_USED_INTERVAL_MS = 3_600_000;

const toBase62 = (bytes: Buffer): string => {
  let value = BigInt(`0x${bytes.toString('hex')}`);
  let out = '';
  while (value > 0n) {
    out = BASE62[Number(value % 62n)] + out;
    value /= 62n;
  }
  return out.padStart(KEY_BODY_LENGTH, '0');
};

export const generateKey = (): string => `${KEY_PREFIX}${toBase62(randomBytes(KEY_BYTES))}`;

export const isWellFormedKey = (key: string): boolean => KEY_PATTERN.test(key);

/** How a key is shown after creation: its prefix and last 4 characters. */
export const maskKey = (last4: string): string => `${KEY_PREFIX}…${last4}`;

const pepper = (): string => {
  const value = useRuntimeConfig().apiKeyPepper as string | undefined;
  if (!value) {
    throw createError({ statusCode: 500, statusMessage: 'API keys are misconfigured.' });
  }
  return value;
};

export const hashKey = (key: string, secret: string = pepper()): string =>
  createHmac('sha256', secret).update(key).digest('hex');

// --- bounded caches ---------------------------------------------------------------------------

type Expiring<T> = { value: T; expires: number };

// At the cap, a new entry first sweeps expired ones, then evicts the oldest (Maps iterate in
// insertion order)
const putBounded = <T>(
  cache: Map<string, Expiring<T>>,
  key: string,
  value: T,
  ttl: number,
  now: number
): void => {
  if (cache.size >= KEY_CACHE_MAX && !cache.has(key)) {
    for (const [k, entry] of cache) {
      if (entry.expires <= now) {
        cache.delete(k);
      }
    }
    if (cache.size >= KEY_CACHE_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) {
        cache.delete(oldest);
      }
    }
  }
  cache.set(key, { value, expires: now + ttl });
};

export type KeyIdentity = { keyId: string; uid: string; last4: string };

const positive = new Map<string, Expiring<KeyIdentity>>();
const negative = new Map<string, Expiring<true>>();
const lastUsedWritten = new Map<string, number>();

/** Cache sizes, for tests and diagnostics. */
export const keyCacheSizes = (): { positive: number; negative: number } => ({
  positive: positive.size,
  negative: negative.size
});

export const clearKeyCaches = (): void => {
  positive.clear();
  negative.clear();
  lastUsedWritten.clear();
};

// --- lookup -----------------------------------------------------------------------------------

/**
 * The owner of a presented key, or null when it is malformed, unknown or revoked.
 */
export const lookupKey = async (
  key: string,
  { db = useAdminFirestore(), now = Date.now() }: { db?: Firestore; now?: number } = {}
): Promise<KeyIdentity | null> => {
  if (!isWellFormedKey(key)) {
    return null;
  }
  const keyId = hashKey(key);

  const hit = positive.get(keyId);
  if (hit && hit.expires > now) {
    return hit.value;
  }
  const miss = negative.get(keyId);
  if (miss && miss.expires > now) {
    return null;
  }

  const snapshot = await db.collection(API_KEYS_COLLECTION).doc(keyId).get();
  const data = snapshot.exists ? snapshot.data() : undefined;
  if (!data || data.revokedAt || typeof data.uid !== 'string') {
    positive.delete(keyId);
    putBounded(negative, keyId, true as const, NEGATIVE_TTL_MS, now);
    return null;
  }

  const identity: KeyIdentity = { keyId, uid: data.uid, last4: String(data.last4 ?? '') };
  negative.delete(keyId);
  putBounded(positive, keyId, identity, POSITIVE_TTL_MS, now);
  return identity;
};

/**
 * Record that a key was used, at most once an hour per key per instance. Never throws: a failed
 * write only leaves `lastUsedAt` stale.
 */
export const markKeyUsed = async (
  keyId: string,
  { db = useAdminFirestore(), now = Date.now() }: { db?: Firestore; now?: number } = {}
): Promise<void> => {
  const last = lastUsedWritten.get(keyId);
  if (last !== undefined && now - last < LAST_USED_INTERVAL_MS) {
    return;
  }
  if (lastUsedWritten.size >= KEY_CACHE_MAX && last === undefined) {
    const oldest = lastUsedWritten.keys().next().value;
    if (oldest !== undefined) {
      lastUsedWritten.delete(oldest);
    }
  }
  lastUsedWritten.set(keyId, now);
  try {
    await db
      .collection(API_KEYS_COLLECTION)
      .doc(keyId)
      .update({ lastUsedAt: new Date(now).toISOString() });
  } catch {
    // stale lastUsedAt is harmless, but the next request should try again rather than wait an hour
    lastUsedWritten.delete(keyId);
  }
};

// --- issuance and revocation ------------------------------------------------------------------

export type KeySummary = {
  id: string;
  name: string;
  masked: string;
  createdAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
};

export type CreatedKey = KeySummary & { key: string };

const MAX_NAME_LENGTH = 60;

const cleanName = (name: unknown): string => {
  const trimmed = typeof name === 'string' ? name.trim().slice(0, MAX_NAME_LENGTH) : '';
  return trimmed || 'API key';
};

/**
 * Issue a key for `uid`. Refuses (403) an unverified email, (404) a user without an API account,
 * and (400) a user already holding their plan's number of active keys. The raw key is returned
 * here once and never stored.
 */
export const createKey = async (
  uid: string,
  name: unknown,
  emailVerified: boolean,
  { db = useAdminFirestore(), now = Date.now() }: { db?: Firestore; now?: number } = {}
): Promise<CreatedKey> => {
  if (!emailVerified) {
    throw createError({ statusCode: 403, statusMessage: 'Verify your email to create a key.' });
  }
  const key = generateKey();
  const keyId = hashKey(key);
  const last4 = key.slice(-4);
  const createdAt = new Date(now).toISOString();
  const label = cleanName(name);

  const accountRef = db.collection(API_ACCOUNTS_COLLECTION).doc(uid);
  const keyRef = db.collection(API_KEYS_COLLECTION).doc(keyId);

  await db.runTransaction(async (tx) => {
    const account = await tx.get(accountRef);
    if (!account.exists) {
      throw createError({ statusCode: 404, statusMessage: 'No developer account found.' });
    }
    const data = account.data() ?? {};
    const plan = PLANS[isPlanLevel(data.plan) ? data.plan : 'free'];
    const active = typeof data.activeKeyCount === 'number' ? data.activeKeyCount : 0;
    if (active >= plan.maxKeys) {
      throw createError({
        statusCode: 400,
        statusMessage: `Your plan allows ${plan.maxKeys} active ${plan.maxKeys === 1 ? 'key' : 'keys'}. Revoke one to create another.`
      });
    }
    tx.create(keyRef, { uid, name: label, last4, createdAt, revokedAt: null, lastUsedAt: null });
    tx.update(accountRef, { activeKeyCount: active + 1 });
  });
  // the cached account carries activeKeyCount
  forgetAccount(uid);

  return {
    id: keyId,
    key,
    name: label,
    masked: maskKey(last4),
    createdAt,
    revokedAt: null,
    lastUsedAt: null
  };
};

/**
 * Revoke one of `uid`'s keys. A key that doesn't exist or belongs to someone else is a 404; an
 * already-revoked key is a no-op, so the active count drops exactly once and never below zero.
 * This instance stops accepting the key at once.
 */
export const revokeKey = async (
  uid: string,
  keyId: string,
  { db = useAdminFirestore(), now = Date.now() }: { db?: Firestore; now?: number } = {}
): Promise<void> => {
  const keyRef = db.collection(API_KEYS_COLLECTION).doc(keyId);
  const accountRef = db.collection(API_ACCOUNTS_COLLECTION).doc(uid);

  await db.runTransaction(async (tx) => {
    const [keyDoc, account] = await Promise.all([tx.get(keyRef), tx.get(accountRef)]);
    const data = keyDoc.exists ? keyDoc.data() : undefined;
    if (!data || data.uid !== uid) {
      throw createError({ statusCode: 404, statusMessage: 'Key not found.' });
    }
    if (data.revokedAt) {
      return;
    }
    const active = account.exists ? Number(account.data()?.activeKeyCount ?? 0) : 0;
    tx.update(keyRef, { revokedAt: new Date(now).toISOString() });
    if (account.exists) {
      tx.update(accountRef, { activeKeyCount: Math.max(0, active - 1) });
    }
  });

  forgetAccount(uid);
  positive.delete(keyId);
  putBounded(negative, keyId, true as const, NEGATIVE_TTL_MS, now);
};

/** `uid`'s keys, newest first, masked. */
export const listKeys = async (
  uid: string,
  { db = useAdminFirestore() }: { db?: Firestore } = {}
): Promise<KeySummary[]> => {
  const snapshot = await db.collection(API_KEYS_COLLECTION).where('uid', '==', uid).get();
  return snapshot.docs
    .map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        name: String(data.name ?? ''),
        masked: maskKey(String(data.last4 ?? '')),
        createdAt: (data.createdAt as string | null) ?? null,
        revokedAt: (data.revokedAt as string | null) ?? null,
        lastUsedAt: (data.lastUsedAt as string | null) ?? null
      };
    })
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
};
