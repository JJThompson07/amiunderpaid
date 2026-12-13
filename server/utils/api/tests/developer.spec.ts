import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type FakeEvent = { headers: Record<string, string>; responseHeaders: Record<string, unknown> };
const fakeEvent = (headers: Record<string, string> = {}): FakeEvent => ({
  headers,
  responseHeaders: {}
});
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

vi.stubGlobal('getRequestHeader', (e: FakeEvent, name: string) => e.headers[name]);
vi.stubGlobal('getRequestIP', () => undefined);
vi.stubGlobal('setResponseHeader', (e: FakeEvent, name: string, value: unknown) => {
  e.responseHeaders[name] = value;
});
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);

vi.stubGlobal('defineEventHandler', <T>(fn: T): T => fn);
let body: unknown;
vi.stubGlobal('readBody', async () => {
  if (body instanceof Error) {
    throw body;
  }
  return body;
});
const config: { apiCheckoutEnabled?: boolean } = {};
vi.stubGlobal('useRuntimeConfig', () => config);
vi.stubGlobal('isError', (e: unknown) => typeof e === 'object' && e !== null && 'statusCode' in e);

const verifyIdToken = vi.fn();
vi.mock('firebase-admin/auth', () => ({ getAuth: (): unknown => ({ verifyIdToken }) }));
const checkRateLimit = vi.fn();
vi.mock('../rateLimit', () => ({ checkRateLimit }));

const {
  defineDeveloperHandler,
  DEVELOPER_IP_LIMITS,
  limitByIp,
  readPaidLevel,
  requireCheckoutEnabled,
  requireDeveloper
} = await import('../developer');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('requireDeveloper', () => {
  it('returns the uid and whether the email is verified', async () => {
    verifyIdToken.mockResolvedValue({ uid: 'u1', email_verified: true, email: 'dev@example.com' });
    expect(await requireDeveloper(asEvent(fakeEvent({ authorization: 'Bearer tok' })))).toEqual({
      uid: 'u1',
      emailVerified: true,
      email: 'dev@example.com'
    });
    expect(verifyIdToken).toHaveBeenCalledWith('tok');
  });

  it('treats a missing email_verified claim as unverified', async () => {
    verifyIdToken.mockResolvedValue({ uid: 'u1' });
    expect(await requireDeveloper(asEvent(fakeEvent({ authorization: 'Bearer tok' })))).toEqual({
      uid: 'u1',
      emailVerified: false,
      email: null
    });
  });

  it.each<Record<string, string>>([
    {},
    { authorization: 'Basic abc' },
    { authorization: 'Bearer  ' }
  ])('401s %o without verifying', async (headers) => {
    await expect(requireDeveloper(asEvent(fakeEvent(headers)))).rejects.toMatchObject({
      statusCode: 401
    });
    expect(verifyIdToken).not.toHaveBeenCalled();
  });

  it('401s an invalid token with an opaque message', async () => {
    verifyIdToken.mockRejectedValue(new Error('auth/id-token-expired'));
    await expect(
      requireDeveloper(asEvent(fakeEvent({ authorization: 'Bearer tok' })))
    ).rejects.toMatchObject({ statusCode: 401, statusMessage: 'Sign in to continue.' });
  });
});

describe('limitByIp', () => {
  it('counts the request per route and IP within the route limit', async () => {
    checkRateLimit.mockResolvedValue({ allowed: true, retryAfter: 1 });
    const event = fakeEvent({ 'x-vercel-forwarded-for': '1.2.3.4' });
    await limitByIp(asEvent(event), 'keys', 1000);
    expect(checkRateLimit).toHaveBeenCalledWith('ip:keys:1.2.3.4', 10, 60, { now: 1000 });
    expect(event.responseHeaders).toEqual({});
  });

  it('429s with Retry-After over the limit', async () => {
    checkRateLimit.mockResolvedValue({ allowed: false, retryAfter: 42 });
    const event = fakeEvent();
    await expect(limitByIp(asEvent(event), 'account')).rejects.toMatchObject({ statusCode: 429 });
    expect(checkRateLimit.mock.calls[0]![0]).toBe('ip:account:unknown-ip');
    expect(event.responseHeaders['Retry-After']).toBe(42);
  });

  it('has the limits from task 5.5, plus billing, the dashboard reads and the verification email', () => {
    expect(DEVELOPER_IP_LIMITS).toEqual({
      account: 5,
      keys: 10,
      playground: 30,
      billing: 10,
      read: 60,
      revoke: 20,
      verifyEmail: 10
    });
  });
});

describe('defineDeveloperHandler', () => {
  it('returns the handler result', async () => {
    const handler = defineDeveloperHandler(async () => ({ ok: true }));
    expect(await handler(asEvent(fakeEvent()))).toEqual({ ok: true });
  });

  it('passes our own HTTP errors through', async () => {
    const handler = defineDeveloperHandler(async () => {
      throw Object.assign(new Error('nope'), { statusCode: 404 });
    });
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 404 });
  });

  it('turns anything else into an opaque 503, logging it redacted', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const throwing = (value: unknown): ((event: H3Event) => Promise<unknown>) =>
      defineDeveloperHandler(async () => {
        throw value;
      });
    await expect(
      throwing(new Error('GET https://x.test/?api_key=SECRET failed'))(asEvent(fakeEvent()))
    ).rejects.toMatchObject({ statusCode: 503 });
    await expect(throwing('plain')(asEvent(fakeEvent()))).rejects.toMatchObject({
      statusCode: 503
    });
    expect(JSON.stringify(error.mock.calls)).not.toContain('SECRET');
    error.mockRestore();
  });
});

describe('requireCheckoutEnabled', () => {
  it('403s until the flag is on', () => {
    config.apiCheckoutEnabled = false;
    expect(() => requireCheckoutEnabled()).toThrow(expect.objectContaining({ statusCode: 403 }));
    config.apiCheckoutEnabled = true;
    expect(() => requireCheckoutEnabled()).not.toThrow();
  });
});

describe('readPaidLevel', () => {
  it('returns a Hobby or Team level', async () => {
    body = { plan: 'team_100k' };
    expect(await readPaidLevel(asEvent(fakeEvent()))).toBe('team_100k');
  });

  it.each([{ plan: 'free' }, { plan: 'enterprise' }, { plan: 'gold' }, {}, null, new Error('bad')])(
    '400s %o',
    async (value) => {
      body = value;
      await expect(readPaidLevel(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 400 });
    }
  );
});
