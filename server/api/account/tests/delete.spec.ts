import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

let enabled: unknown = true;
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);

// the real switch check and handler wrapper; auth, limits and the store faked
const requireRecentConsumer = vi.fn();
const limitConsumerByIp = vi.fn();
const deleteConsumerAccount = vi.fn();
vi.stubGlobal('defineEventHandler', <T>(fn: T): T => fn);
vi.stubGlobal('isError', (e: unknown) => e instanceof Error && 'statusCode' in e);
vi.mock('../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  deleteConsumerAccount,
  limitConsumerByIp,
  requireRecentConsumer
}));
vi.mock('../../../utils/firebase', () => ({ useAdminFirestore: vi.fn() }));

const handler = (
  (await import('../index.delete')) as { default: (event: H3Event) => Promise<unknown> }
).default;
const event = {} as H3Event;
const httpError = (statusCode: number, extra: object = {}): Error =>
  Object.assign(new Error(String(statusCode)), { statusCode, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  enabled = true;
  requireRecentConsumer.mockResolvedValue({ uid: 'u1', authTime: 1 });
});

describe('DELETE /api/account', () => {
  it('answers 404 with the switch off, before any limit, auth or store work', async () => {
    enabled = false;
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 404 });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
    expect(requireRecentConsumer).not.toHaveBeenCalled();
    expect(deleteConsumerAccount).not.toHaveBeenCalled();
  });

  it.each([
    [true, 'a consumer-only user'],
    [false, 'a user with a developer account or admin role']
  ])('deletes the account (authDeleted %s for %s)', async (authDeleted) => {
    deleteConsumerAccount.mockResolvedValueOnce({ deleted: true, authDeleted });
    await expect(handler(event)).resolves.toEqual({ deleted: true, authDeleted });
    expect(limitConsumerByIp).toHaveBeenCalledWith(event, 'delete');
    expect(deleteConsumerAccount).toHaveBeenCalledWith('u1');
  });

  it.each([
    ['429 over the rate limit', 'limit', httpError(429)],
    ['401 when signed out', 'auth', httpError(401)],
    [
      '403 for a stale sign-in',
      'auth',
      httpError(403, { data: { reason: 'recent-auth-required' } })
    ]
  ])('answers %s and deletes nothing', async (_label, step, error) => {
    (step === 'limit' ? limitConsumerByIp : requireRecentConsumer).mockRejectedValueOnce(error);
    await expect(handler(event)).rejects.toBe(error);
    expect(deleteConsumerAccount).not.toHaveBeenCalled();
  });

  it('passes a missing profile’s 404 through', async () => {
    deleteConsumerAccount.mockRejectedValueOnce(httpError(404));
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('answers an opaque 503 when the keep-the-login check fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    deleteConsumerAccount.mockRejectedValueOnce(new Error('api_accounts unavailable'));
    await expect(handler(event)).rejects.toMatchObject({
      statusCode: 503,
      statusMessage: 'Temporarily unavailable. Please retry shortly.'
    });
    log.mockRestore();
  });
});
