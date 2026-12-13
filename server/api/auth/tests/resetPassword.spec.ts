import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type FakeEvent = { body: unknown };
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;
vi.stubGlobal('readBody', async (e: FakeEvent) => {
  if (e.body instanceof Error) {
    throw e.body;
  }
  return e.body;
});
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);
vi.mock('../../../utils/clientIp', () => ({ getClientIP: (): string => '9.9.9.9' }));
vi.mock('../../../utils/consumer/account', () => ({
  defineConsumerHandler: <T>(fn: T): T => fn
}));
const deps = { dev: false };
const limitAuthEmail = vi.fn();
const sendPasswordResetEmail = vi.fn();
vi.mock('../../../utils/authEmails', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  authEmailDeps: (): typeof deps => deps,
  limitAuthEmail,
  sendPasswordResetEmail
}));
vi.mock('../../../utils/firebase', () => ({ useAdminFirestore: vi.fn() }));

const { default: handler } = (await import('../reset-password.post')) as {
  default: (e: H3Event) => Promise<unknown>;
};
const { hashEmail } = await import('../../../utils/authEmails');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/auth/reset-password', () => {
  it('limits by IP and by address, then sends an Am I Underpaid reset with no continue link', async () => {
    await expect(handler(asEvent({ body: { email: 'Admin@X.test' } }))).resolves.toEqual({
      ok: true
    });
    expect(limitAuthEmail).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      'ip:auth-reset-password:9.9.9.9',
      10,
      60
    );
    expect(limitAuthEmail).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      `email:reset-password:${hashEmail('admin@x.test')}`,
      3,
      900
    );
    expect(sendPasswordResetEmail).toHaveBeenCalledWith(deps, {
      brand: 'amiunderpaid',
      email: 'admin@x.test',
      continueUrl: null
    });
  });

  it.each([undefined, {}, { email: 'nope' }, new Error('bad json')])(
    'answers 400 for body %j',
    async (body) => {
      await expect(handler(asEvent({ body }))).rejects.toMatchObject({ statusCode: 400 });
      expect(sendPasswordResetEmail).not.toHaveBeenCalled();
    }
  );

  it('stops at the IP limit before reading the body', async () => {
    limitAuthEmail.mockRejectedValueOnce(Object.assign(new Error('slow'), { statusCode: 429 }));
    await expect(handler(asEvent({ body: { email: 'a@b.test' } }))).rejects.toMatchObject({
      statusCode: 429
    });
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
  });
});
