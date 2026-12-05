import { describe, expect, it, vi } from 'vitest';

const mockRequestEvent = vi.fn();
vi.stubGlobal('useRequestEvent', mockRequestEvent);

const { useSiteFetchHeaders } = await import('../useSiteFetchHeaders');

describe('useSiteFetchHeaders', () => {
  it("sends the server's token in the server render", () => {
    mockRequestEvent.mockReturnValue({ context: { siteRequestToken: 'abc' } });
    expect(useSiteFetchHeaders()).toEqual({ 'x-site-request': 'abc' });
  });

  it("passes on the visitor's IP from the request context with the token", () => {
    mockRequestEvent.mockReturnValue({
      context: { siteRequestToken: 'abc', siteVisitorIp: '1.2.3.4' }
    });
    expect(useSiteFetchHeaders()).toEqual({
      'x-site-request': 'abc',
      'x-vercel-forwarded-for': '1.2.3.4'
    });
  });

  it.each([
    ['an empty IP', ''],
    ['an IP that is not a string', 42]
  ])('sends only the token with %s', (_case, siteVisitorIp) => {
    mockRequestEvent.mockReturnValue({ context: { siteRequestToken: 'abc', siteVisitorIp } });
    expect(useSiteFetchHeaders()).toEqual({ 'x-site-request': 'abc' });
  });

  it.each([
    ['in the browser (no request event)', undefined],
    ['without a token', { context: { siteVisitorIp: '1.2.3.4' } }],
    ['with an empty token', { context: { siteRequestToken: '' } }],
    ['with a token that is not a string', { context: { siteRequestToken: 42 } }]
  ])('sends nothing %s, not even the IP', (_case, event) => {
    mockRequestEvent.mockReturnValue(event);
    expect(useSiteFetchHeaders()).toEqual({});
  });
});
