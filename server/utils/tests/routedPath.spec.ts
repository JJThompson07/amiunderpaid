// cspell:ignore dmin Fadmin
import { describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

vi.stubGlobal('getRequestURL', (event: H3Event) => new URL(event.path, 'http://localhost'));
vi.stubGlobal('createError', (err: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(err.statusMessage), err)
);

const { routedPathname } = await import('../routedPath');

const at = (path: string): H3Event => ({ path }) as unknown as H3Event;

describe('routedPathname', () => {
  it('leaves a plain path alone', () => {
    expect(routedPathname(at('/api/admin/suggestions?x=1'))).toBe('/api/admin/suggestions');
  });

  it.each([
    ['/api/%61dmin/grant-admin', '/api/admin/grant-admin'],
    ['/api/%61%64min/grant-admin', '/api/admin/grant-admin'],
    ['/api/user/%74rack-search', '/api/user/track-search'],
    ['/%761/benchmark', '/v1/benchmark'],
    ['/api%2Fadmin/x', '/api/admin/x']
  ])('decodes %s to the path the router matches', (raw, routed) => {
    expect(routedPathname(at(raw))).toBe(routed);
  });

  it('collapses repeated slashes', () => {
    expect(routedPathname(at('/api///admin//x'))).toBe('/api/admin/x');
  });

  it('decodes once, like the router, so a double-encoded path stays encoded', () => {
    expect(routedPathname(at('/api/%2561dmin/x'))).toBe('/api/%61dmin/x');
  });

  it('refuses a malformed escape with a 400', () => {
    expect(() => routedPathname(at('/api/%E0%A4%A/x'))).toThrow(
      expect.objectContaining({ statusCode: 400 })
    );
  });

  it.each([
    ['/salary/100%', '/salary/100%'],
    ['/api/user/%74rack-search%', '/api/user/track-search%'],
    ['/%761/benchmark/%zz', '/v1/benchmark/%zz'],
    ['/caf%C3%A9/%E0%A4%A//x', '/café/%E0%A4%A/x']
  ])(
    'with strict: false, decodes what it can of %s and keeps the malformed escape',
    (raw, routed) => {
      expect(routedPathname(at(raw), { strict: false })).toBe(routed);
    }
  );
});
