import { describe, expect, it, vi } from 'vitest';

const mockRequestEvent = vi.fn();
vi.stubGlobal('useRequestEvent', mockRequestEvent);

const { useSiteFetchHeaders } = await import('../useSiteFetchHeaders');

describe('useSiteFetchHeaders', () => {
  it("sends the server's token in the server render", () => {
    mockRequestEvent.mockReturnValue({ context: { siteRequestToken: 'abc' } });
    expect(useSiteFetchHeaders()).toEqual({ 'x-amiu-site-request': 'abc' });
  });

  it.each([
    ['in the browser (no request event)', undefined],
    ['without a token', { context: {} }],
    ['with an empty token', { context: { siteRequestToken: '' } }],
    ['with a token that is not a string', { context: { siteRequestToken: 42 } }]
  ])('sends nothing %s', (_case, event) => {
    mockRequestEvent.mockReturnValue(event);
    expect(useSiteFetchHeaders()).toEqual({});
  });
});
