import { describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type FakeEvent = { headers: Record<string, string>; host: string };

vi.stubGlobal('getRequestHeader', (event: FakeEvent, name: string) => event.headers[name]);
vi.stubGlobal('getRequestHost', (event: FakeEvent) => event.host);
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);

const { requireSiteRequest, siteRequestToken } = await import('../siteRequest');

const event = (headers: Record<string, string>, host = 'www.amiunderpaid.co.uk'): H3Event =>
  ({ headers, host }) as unknown as H3Event;

describe('requireSiteRequest', () => {
  it('has a random 64-character token that stays the same within the process', () => {
    expect(siteRequestToken()).toMatch(/^[0-9a-f]{64}$/);
    expect(siteRequestToken()).toBe(siteRequestToken());
  });

  it("lets the server render's own call through with the token", () => {
    expect(() => requireSiteRequest(event({ 'x-site-request': siteRequestToken() }))).not.toThrow();
  });

  it.each(['same-origin', 'same-site'])('lets a browser %s request through', (site) => {
    expect(() => requireSiteRequest(event({ 'sec-fetch-site': site }))).not.toThrow();
  });

  it('lets an older browser through when its Referer is the same host', () => {
    expect(() =>
      requireSiteRequest(event({ referer: 'https://www.amiunderpaid.co.uk/salary/dev/uk' }))
    ).not.toThrow();
  });

  it.each([
    ['a cross-site request', { 'sec-fetch-site': 'cross-site' }],
    ['a typed URL', { 'sec-fetch-site': 'none' }],
    // Fetch Metadata wins over a Referer that could be faked alongside it
    [
      'a cross-site request with a same-host Referer',
      { 'sec-fetch-site': 'cross-site', referer: 'https://www.amiunderpaid.co.uk/' }
    ],
    ['a script with no headers', {}],
    ['another host in the Referer', { referer: 'https://scraper.example/' }],
    ['a malformed Referer', { referer: 'not a url' }],
    ['a wrong token', { 'x-site-request': 'f'.repeat(64) }],
    ['a token of the wrong length', { 'x-site-request': 'short' }],
    // 64 characters but 128 bytes: a 403, never a 500 from timingSafeEqual
    ['a non-ASCII token of the right character length', { 'x-site-request': 'é'.repeat(64) }]
  ])('refuses %s with an opaque 403', (_case, headers) => {
    expect(() => requireSiteRequest(event(headers))).toThrow(
      expect.objectContaining({ statusCode: 403, statusMessage: 'Forbidden' })
    );
  });
});
