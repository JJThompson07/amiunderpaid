import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type FakeEvent = { body: unknown };
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

let enabled: unknown = true;
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
vi.stubGlobal('readBody', async (e: FakeEvent) => {
  if (e.body instanceof Error) {
    throw e.body;
  }
  return e.body;
});
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);

const requireConsumer = vi.fn();
const limitConsumerByIp = vi.fn();
vi.mock('../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  defineConsumerHandler: <T>(fn: T): T => fn,
  limitConsumerByIp,
  requireConsumer
}));
vi.mock('../../../utils/firebase', () => ({ useAdminFirestore: vi.fn() }));

const deps: { dev: boolean; us?: boolean } = { dev: false };
const limitAuthEmail = vi.fn();
const sendVerificationEmail = vi.fn();
const sendPasswordResetEmail = vi.fn();
vi.mock('../../../utils/authEmails', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  authEmailDeps: (): typeof deps => deps,
  limitAuthEmail,
  sendPasswordResetEmail,
  sendVerificationEmail
}));

type Handler = (event: H3Event) => Promise<unknown>;
const load = async (path: string): Promise<Handler> =>
  ((await import(path)) as { default: Handler }).default;
const verify = await load('../verify-email.post');
const reset = await load('../reset-password.post');
const { hashEmail } = await import('../../../utils/authEmails');

beforeEach(() => {
  vi.clearAllMocks();
  enabled = true;
  deps.dev = false;
  deps.us = false;
  requireConsumer.mockResolvedValue({ uid: 'u1', emailVerified: false, email: 'a@b.test' });
});

describe('with the switch off', () => {
  it.each([
    ['verify-email', verify],
    ['reset-password', reset]
  ] as const)('%s answers 404 before any auth, limit or email work', async (_n, handler) => {
    enabled = false;
    await expect(handler(asEvent({ body: { email: 'a@b.test' } }))).rejects.toMatchObject({
      statusCode: 404
    });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
    expect(requireConsumer).not.toHaveBeenCalled();
    expect(limitAuthEmail).not.toHaveBeenCalled();
    expect(sendVerificationEmail).not.toHaveBeenCalled();
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
  });
});

describe('POST /api/account/verify-email', () => {
  it('sends an Am I Underpaid email that comes back to /account', async () => {
    await expect(verify(asEvent({ body: undefined }))).resolves.toEqual({ sent: true });
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'verifyEmail');
    expect(limitAuthEmail).toHaveBeenCalledWith(expect.anything(), 'uid:verify-email:u1', 3, 900);
    expect(sendVerificationEmail).toHaveBeenCalledWith(deps, {
      brand: 'amiunderpaid',
      email: 'a@b.test',
      continueUrl: 'https://www.amiunderpaid.co.uk/account'
    });
  });

  it('comes back to amiunderpaid.com for a US request (openspec us-accounts-profile)', async () => {
    deps.us = true;
    await verify(asEvent({ body: undefined }));
    expect(sendVerificationEmail.mock.calls[0]?.[1].continueUrl).toBe(
      'https://www.amiunderpaid.com/account'
    );
    await reset(asEvent({ body: { email: 'a@b.test' } }));
    expect(sendPasswordResetEmail.mock.calls[0]?.[1].continueUrl).toBe(
      'https://www.amiunderpaid.com/account/login'
    );
  });

  it('uses the local site in dev', async () => {
    deps.dev = true;
    await verify(asEvent({ body: undefined }));
    expect(sendVerificationEmail.mock.calls[0]?.[1].continueUrl).toBe(
      'http://ami-uk.localhost:3000/account'
    );
  });

  it('sends nothing when the email is already verified', async () => {
    requireConsumer.mockResolvedValueOnce({ uid: 'u1', emailVerified: true, email: 'a@b.test' });
    await expect(verify(asEvent({ body: undefined }))).resolves.toEqual({
      sent: false,
      alreadyVerified: true
    });
    expect(sendVerificationEmail).not.toHaveBeenCalled();
  });

  it('answers 400 for a login with no email', async () => {
    requireConsumer.mockResolvedValueOnce({ uid: 'u1', emailVerified: false, email: null });
    await expect(verify(asEvent({ body: undefined }))).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('POST /api/account/reset-password', () => {
  it('sends to the normalised address, limited per hashed address, answering ok', async () => {
    await expect(reset(asEvent({ body: { email: ' A@B.test ' } }))).resolves.toEqual({
      ok: true
    });
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'resetPassword');
    expect(limitAuthEmail).toHaveBeenCalledWith(
      expect.anything(),
      `email:reset-password:${hashEmail('a@b.test')}`,
      3,
      900
    );
    expect(sendPasswordResetEmail).toHaveBeenCalledWith(deps, {
      brand: 'amiunderpaid',
      email: 'a@b.test',
      continueUrl: 'https://www.amiunderpaid.co.uk/account/login'
    });
  });

  it.each([undefined, {}, { email: 'nope' }, new Error('bad json')])(
    'answers 400 for body %j',
    async (body) => {
      await expect(reset(asEvent({ body }))).rejects.toMatchObject({ statusCode: 400 });
      expect(sendPasswordResetEmail).not.toHaveBeenCalled();
    }
  );

  it('needs no sign-in', async () => {
    await reset(asEvent({ body: { email: 'a@b.test' } }));
    expect(requireConsumer).not.toHaveBeenCalled();
  });
});
