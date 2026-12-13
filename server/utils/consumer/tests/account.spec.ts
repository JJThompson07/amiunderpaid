import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import type { H3Event } from 'h3';

const { mockVerifyIdToken, mockCheckRateLimit } = vi.hoisted(() => ({
  mockVerifyIdToken: vi.fn(),
  mockCheckRateLimit: vi.fn()
}));
vi.mock('firebase-admin/auth', () => ({
  getAuth: (): object => ({ verifyIdToken: mockVerifyIdToken })
}));
vi.mock('../../api/rateLimit', () => ({ checkRateLimit: mockCheckRateLimit }));
vi.mock('../../clientIp', () => ({ getClientIP: (): string => '1.2.3.4' }));
vi.mock('../../firebase', () => ({ useAdminFirestore: (): never => undefined as never }));

let enabled: unknown = true;
let authHeader: string | undefined;
const headers: Record<string, unknown> = {};
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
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
  createConsumerAccount,
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled,
  updateConsumerDisplayName
} = await import('../account');

const event = {} as H3Event;
const NOW = Date.UTC(2026, 11, 13, 10);
const AT = new Date(NOW).toISOString();

// a one-collection Firestore fake
const fakeDb = (
  docs: Record<string, Record<string, unknown>> = {},
  createError?: unknown
): { db: Firestore; docs: typeof docs; collections: string[] } => {
  const collections: string[] = [];
  const db = {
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
      email: 'a@b.test'
    });
    await expect(requireConsumer(event)).resolves.toEqual({
      uid: 'u1',
      emailVerified: true,
      email: 'a@b.test'
    });
    expect(mockVerifyIdToken).toHaveBeenCalledWith('tok');
  });

  it('treats a missing verified flag and email as false and null', async () => {
    authHeader = 'Bearer tok';
    mockVerifyIdToken.mockResolvedValueOnce({ uid: 'u1' });
    await expect(requireConsumer(event)).resolves.toEqual({
      uid: 'u1',
      emailVerified: false,
      email: null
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

describe('limitConsumerByIp', () => {
  it('counts the caller’s IP against the route’s limit', async () => {
    mockCheckRateLimit.mockResolvedValueOnce({ allowed: true, retryAfter: 0 });
    await limitConsumerByIp(event, 'create', 7);
    expect(mockCheckRateLimit).toHaveBeenCalledWith('ip:consumer-create:1.2.3.4', 10, 60, {
      now: 7
    });
  });

  it('answers 429 with Retry-After over the limit', async () => {
    mockCheckRateLimit.mockResolvedValueOnce({ allowed: false, retryAfter: 12 });
    await expect(limitConsumerByIp(event, 'read')).rejects.toMatchObject({ statusCode: 429 });
    expect(headers['Retry-After']).toBe(12);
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

  it('creates a profile with only the 1a fields', async () => {
    const { db, docs } = fakeDb();
    const result = await createConsumerAccount('u1', { displayName: 'Alex', db, now: NOW });
    expect(result.created).toBe(true);
    expect(docs.u1).toEqual({ displayName: 'Alex', country: 'uk', createdAt: AT, updatedAt: AT });
  });

  it('creates a profile with no display name for a login made elsewhere', async () => {
    const { db, docs } = fakeDb();
    await createConsumerAccount('u1', { db, now: NOW });
    expect(docs.u1?.displayName).toBeNull();
  });

  it('returns an existing profile unchanged', async () => {
    const existing = { displayName: 'Saved', country: 'uk', createdAt: AT, updatedAt: AT };
    const { db } = fakeDb({ u1: existing }, { code: 6 });
    const result = await createConsumerAccount('u1', { displayName: 'Other', db, now: NOW + 1 });
    expect(result).toEqual({ profile: { uid: 'u1', ...existing }, created: false });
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

  it('updates the display name and updatedAt', async () => {
    const { db, docs } = fakeDb({
      u1: { displayName: null, country: 'uk', createdAt: AT, updatedAt: AT }
    });
    const later = new Date(NOW + 60_000).toISOString();
    const profile = await updateConsumerDisplayName('u1', 'Alex', { db, now: NOW + 60_000 });
    expect(profile).toEqual({
      uid: 'u1',
      displayName: 'Alex',
      country: 'uk',
      createdAt: AT,
      updatedAt: later
    });
    expect(docs.u1).toMatchObject({ displayName: 'Alex', updatedAt: later });
  });

  it('answers 404 when updating a profile that does not exist', async () => {
    const { db } = fakeDb();
    await expect(updateConsumerDisplayName('u1', 'Alex', { db })).rejects.toMatchObject({
      statusCode: 404
    });
  });
});
