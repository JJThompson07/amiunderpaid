// cspell:ignore ccount
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

let enabled: unknown = false;
let usEnabled: unknown = false;
let host = 'localhost';
const sendRedirect = vi.fn(async () => undefined);
vi.stubGlobal('defineEventHandler', (fn: (event: H3Event) => unknown) => fn);
vi.stubGlobal('useRuntimeConfig', () => ({
  public: { consumerAccountsEnabled: enabled, usAccountsEnabled: usEnabled }
}));
vi.stubGlobal('getRequestURL', (event: H3Event) => new URL(event.path, `http://${host}`));
vi.stubGlobal('sendRedirect', sendRedirect);
vi.stubGlobal('createError', (err: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(err.statusMessage), err)
);

const { default: gate } = await import('../consumer-account-gate');
const run = (path: string): void => {
  void gate({ path } as unknown as H3Event);
};

describe('consumer account gate', () => {
  beforeEach(() => {
    enabled = false;
    usEnabled = false;
    host = 'localhost';
    sendRedirect.mockClear();
  });

  it.each([
    '/account',
    '/account/',
    '/account/login',
    '/%61ccount/login',
    '/account//settings',
    '/account/progress',
    // "How far your pay goes" (openspec money-and-place)
    '/account/living',
    '/account/regions',
    '/%61ccount/progress',
    // the credits page (openspec credits)
    '/account/credits',
    '/%61ccount/credits',
    // reports and their public links (openspec report-framework)
    '/account/reports',
    '/account/reports/cv_score',
    '/r',
    '/r/k7Qx2mVb9TzL4pWn',
    '/%72/k7Qx2mVb9TzL4pWn',
    '/r//k7Qx2mVb9TzL4pWn'
  ])('answers 404 for %s while the switch is off', (path) => {
    expect(() => run(path)).toThrow(expect.objectContaining({ statusCode: 404 }));
  });

  it('refuses a malformed escape in an account path with a 400', () => {
    expect(() => run('/account/%ZZ')).toThrow(expect.objectContaining({ statusCode: 400 }));
    expect(() => run('/r/%ZZ')).toThrow(expect.objectContaining({ statusCode: 400 }));
  });

  it.each([
    '/accountant',
    '/robots.txt',
    '/recruiter',
    '/rss',
    '/salary/nurse/uk',
    '/salary/100%',
    '/auth/action',
    '/'
  ])('leaves %s alone', (path) => {
    expect(() => run(path)).not.toThrow();
  });

  it.each([undefined, 'true'])('treats %s as off (only the boolean true is on)', (value) => {
    enabled = value;
    expect(() => run('/account')).toThrow(expect.objectContaining({ statusCode: 404 }));
  });

  it('lets account pages through while the switch is on', () => {
    enabled = true;
    expect(() => run('/account/login')).not.toThrow();
    expect(() => run('/account/%ZZ')).not.toThrow();
  });

  describe('US host while US accounts are off (openspec us-accounts-profile)', () => {
    it.each([
      [
        'www.amiunderpaid.com',
        '/account/login?redirect=/account',
        'https://www.amiunderpaid.co.uk/account/login?redirect=/account'
      ],
      [
        'www.amiunderpaid.com',
        '/r/k7Qx2mVb9TzL4pWn',
        'https://www.amiunderpaid.co.uk/r/k7Qx2mVb9TzL4pWn'
      ],
      ['ami-us.localhost:3000', '/account', 'http://ami-uk.localhost:3000/account']
    ])('redirects %s%s to the UK domain', (h, path, location) => {
      enabled = true;
      host = h;
      vi.stubEnv('E2E', 'true');
      run(path);
      vi.unstubAllEnvs();
      expect(sendRedirect).toHaveBeenCalledWith(expect.anything(), location, 302);
    });

    it('ignores the local US host outside dev and e2e', () => {
      enabled = true;
      host = 'ami-us.localhost:3000';
      vi.stubEnv('E2E', '');
      run('/account');
      vi.unstubAllEnvs();
      expect(sendRedirect).not.toHaveBeenCalled();
    });

    it('leaves other paths and hosts alone', () => {
      enabled = true;
      host = 'www.amiunderpaid.com';
      run('/accountant');
      host = 'www.amiunderpaid.co.uk';
      run('/account');
      expect(sendRedirect).not.toHaveBeenCalled();
    });

    it('serves account pages on the US host once US accounts are on', () => {
      enabled = true;
      usEnabled = true;
      host = 'www.amiunderpaid.com';
      run('/account');
      expect(sendRedirect).not.toHaveBeenCalled();
    });
  });
});
