import { describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';

let secret: string | undefined = 'test-secret';
vi.stubGlobal('useRuntimeConfig', () => ({ consumerEmailHashSecret: secret }));
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);
vi.mock('../../firebase', () => ({ useAdminFirestore: (): never => undefined as never }));

const { claimFromAccount, claimOf, getEmailClaim, hashConsumerEmail, isFreeCvReadClaimed } =
  await import('../emailClaim');

describe('hashConsumerEmail', () => {
  it('is a keyed HMAC of the trimmed, lower-cased email, never the email itself', () => {
    const id = hashConsumerEmail('  Sam@Example.COM ');
    expect(id).toBe(createHmac('sha256', 'test-secret').update('sam@example.com').digest('hex'));
    expect(id).not.toContain('sam');
    expect(hashConsumerEmail('sam@example.com', 'other')).not.toBe(id);
  });

  it('500s without its secret, with an opaque message', () => {
    secret = undefined;
    expect(() => hashConsumerEmail('sam@example.com')).toThrow(
      expect.objectContaining({ statusCode: 500, statusMessage: 'Accounts are misconfigured.' })
    );
    secret = 'test-secret';
  });
});

describe('claimOf', () => {
  it('reads a stored record and treats a missing or damaged one as empty', () => {
    expect(
      claimOf({
        welcomeCreditsGranted: true,
        welcomeCreditsGrantedAt: '2026-12-01',
        freeCvReadUsed: 'yes'
      })
    ).toEqual({
      welcomeCreditsGranted: true,
      welcomeCreditsGrantedAt: '2026-12-01',
      freeCvReadUsed: false,
      freeCvReadUsedAt: null
    });
    expect(claimOf(undefined)).toEqual({
      welcomeCreditsGranted: false,
      welcomeCreditsGrantedAt: null,
      freeCvReadUsed: false,
      freeCvReadUsedAt: null
    });
  });
});

describe('claimFromAccount', () => {
  it('keeps only what the account used, with its dates', () => {
    expect(claimFromAccount({ freeCvReadUsedAt: '2026-12-02', displayName: 'Sam' })).toEqual({
      freeCvReadUsed: true,
      freeCvReadUsedAt: '2026-12-02'
    });
    expect(claimFromAccount({ welcomeCreditsGrantedAt: '2026-12-03' })).toEqual({
      welcomeCreditsGranted: true,
      welcomeCreditsGrantedAt: '2026-12-03'
    });
    expect(claimFromAccount({ freeCvReadUsedAt: null })).toEqual({});
  });
});

describe('getEmailClaim and isFreeCvReadClaimed', () => {
  const dbWith = (docs: Record<string, unknown>): Firestore =>
    ({
      collection: (name: string) => ({
        doc: (id: string) => ({
          get: async (): Promise<object> => ({ data: (): unknown => docs[`${name}/${id}`] })
        })
      })
    }) as unknown as Firestore;

  it('reads the record under the hashed id', async () => {
    const db = dbWith({
      [`consumer_email_claims/${hashConsumerEmail('sam@example.com')}`]: {
        freeCvReadUsed: true,
        freeCvReadUsedAt: '2026-12-01'
      }
    });
    await expect(getEmailClaim('SAM@example.com', { db })).resolves.toMatchObject({
      freeCvReadUsed: true,
      freeCvReadUsedAt: '2026-12-01'
    });
    await expect(isFreeCvReadClaimed('sam@example.com', { db })).resolves.toBe(true);
    await expect(isFreeCvReadClaimed('other@example.com', { db })).resolves.toBe(false);
  });
});
