// cspell:ignore ccount
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

let enabled: unknown = false;
vi.stubGlobal('defineEventHandler', (fn: (event: H3Event) => void) => fn);
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
vi.stubGlobal('getRequestURL', (event: H3Event) => new URL(event.path, 'http://localhost'));
vi.stubGlobal('createError', (err: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(err.statusMessage), err)
);

const { default: gate } = await import('../consumer-account-gate');
const run = (path: string): void => gate({ path } as unknown as H3Event);

describe('consumer account gate', () => {
  beforeEach(() => {
    enabled = false;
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
});
