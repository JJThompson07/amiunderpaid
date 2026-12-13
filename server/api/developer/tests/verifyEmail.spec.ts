import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

const event = {} as H3Event;
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);

const requireDeveloper = vi.fn();
const limitByIp = vi.fn();
vi.mock('../../../utils/api/developer', () => ({
  defineDeveloperHandler: <T>(fn: T): T => fn,
  limitByIp,
  requireDeveloper
}));
const deps = { dev: false };
const limitAuthEmail = vi.fn();
const sendVerificationEmail = vi.fn();
vi.mock('../../../utils/authEmails', () => ({
  authEmailDeps: (): typeof deps => deps,
  limitAuthEmail,
  sendVerificationEmail,
  VERIFY_EMAIL_LIMIT: { limit: 3, windowSeconds: 900 }
}));

const { default: handler } = (await import('../verify-email.post')) as {
  default: (e: H3Event) => Promise<unknown>;
};

beforeEach(() => {
  vi.clearAllMocks();
  deps.dev = false;
  requireDeveloper.mockResolvedValue({ uid: 'd1', emailVerified: false, email: 'dev@x.test' });
});

describe('POST /api/developer/verify-email', () => {
  it('sends a BenchmarkMyRole email that comes back to /dashboard', async () => {
    await expect(handler(event)).resolves.toEqual({ sent: true });
    expect(limitByIp).toHaveBeenCalledWith(event, 'verifyEmail');
    expect(limitAuthEmail).toHaveBeenCalledWith(event, 'uid:verify-email:d1', 3, 900);
    expect(sendVerificationEmail).toHaveBeenCalledWith(deps, {
      brand: 'benchmarkmyrole',
      email: 'dev@x.test',
      continueUrl: 'https://www.benchmarkmyrole.com/dashboard'
    });
  });

  it('uses the local developer site in dev', async () => {
    deps.dev = true;
    await handler(event);
    expect(sendVerificationEmail.mock.calls[0]?.[1].continueUrl).toBe(
      'http://bmr.localhost:3000/dashboard'
    );
  });

  it('checks the IP limit before the token', async () => {
    limitByIp.mockRejectedValueOnce(Object.assign(new Error('slow'), { statusCode: 429 }));
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 429 });
    expect(requireDeveloper).not.toHaveBeenCalled();
  });

  it('sends nothing when already verified', async () => {
    requireDeveloper.mockResolvedValueOnce({ uid: 'd1', emailVerified: true, email: 'dev@x.test' });
    await expect(handler(event)).resolves.toEqual({ sent: false, alreadyVerified: true });
    expect(sendVerificationEmail).not.toHaveBeenCalled();
  });

  it('answers 400 for a login with no email', async () => {
    requireDeveloper.mockResolvedValueOnce({ uid: 'd1', emailVerified: false, email: null });
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });
  });
});
