import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockRequestEvent = vi.fn();
vi.stubGlobal('useRequestEvent', mockRequestEvent);
let requestHeaders: Record<string, string>;
const mockRequestHeaders = vi.fn((include: string[]) =>
  Object.fromEntries(Object.entries(requestHeaders).filter(([name]) => include.includes(name)))
);
vi.stubGlobal('useRequestHeaders', mockRequestHeaders);

const { useSiteFetchHeaders } = await import('../useSiteFetchHeaders');

describe('useSiteFetchHeaders', () => {
  beforeEach(() => {
    requestHeaders = {};
  });

  it("sends the server's token in the server render", () => {
    mockRequestEvent.mockReturnValue({ context: { siteRequestToken: 'abc' } });
    expect(useSiteFetchHeaders()).toEqual({ 'x-site-request': 'abc' });
  });

  it("passes on the visitor's IP with the token, and no other request header", () => {
    mockRequestEvent.mockReturnValue({ context: { siteRequestToken: 'abc' } });
    requestHeaders = { 'x-vercel-forwarded-for': '1.2.3.4', cookie: 'session=1' };
    expect(useSiteFetchHeaders()).toEqual({
      'x-site-request': 'abc',
      'x-vercel-forwarded-for': '1.2.3.4'
    });
  });

  it.each([
    ['in the browser (no request event)', undefined],
    ['without a token', { context: {} }],
    ['with an empty token', { context: { siteRequestToken: '' } }],
    ['with a token that is not a string', { context: { siteRequestToken: 42 } }]
  ])('sends nothing %s, not even the IP', (_case, event) => {
    mockRequestEvent.mockReturnValue(event);
    requestHeaders = { 'x-vercel-forwarded-for': '1.2.3.4' };
    expect(useSiteFetchHeaders()).toEqual({});
  });
});
