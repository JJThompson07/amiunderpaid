import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('defineNitroPlugin', <T>(fn: T): T => fn);
type FakeEvent = { headers: Record<string, string>; context: Record<string, unknown> };
vi.stubGlobal('getRequestHeader', (event: FakeEvent, name: string) => event.headers[name]);
vi.mock('../../utils/siteRequest', () => ({ siteRequestToken: (): string => 'tok' }));

const { default: plugin } = (await import('../siteRequest')) as unknown as {
  default: (app: { hooks: { hook: (name: string, fn: (event: unknown) => void) => void } }) => void;
};

const onRequest = (headers: Record<string, string>): FakeEvent => {
  const hook = vi.fn();
  plugin({ hooks: { hook } });
  expect(hook).toHaveBeenCalledWith('request', expect.any(Function));
  const event: FakeEvent = { headers, context: {} };
  hook.mock.calls[0]![1](event);
  return event;
};

describe('siteRequest plugin', () => {
  it("puts the token on each request's server-side context", () => {
    expect(onRequest({}).context.siteRequestToken).toBe('tok');
  });

  it("puts the visitor's IP there too, where a cached route's render can still read it", () => {
    const event = onRequest({ 'x-vercel-forwarded-for': '203.0.113.7' });
    expect(event.context.siteVisitorIp).toBe('203.0.113.7');
  });

  it('sets no IP when the request has none', () => {
    expect(onRequest({}).context).not.toHaveProperty('siteVisitorIp');
  });
});
