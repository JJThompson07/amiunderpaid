import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RouteLocationNormalized } from 'vue-router';

const setLocale = vi.fn();
const locale = { value: 'en-GB' };
let hostname = 'www.amiunderpaid.co.uk';

vi.stubGlobal('defineNuxtRouteMiddleware', (fn: unknown) => fn);
vi.stubGlobal('useNuxtApp', () => ({ $i18n: { locale, setLocale } }));
vi.stubGlobal('useRequestURL', () => ({ hostname }));

const { default: middleware, resolveLocale } = await import('../domain-routing.global');
const run = middleware as unknown as (to: Partial<RouteLocationNormalized>) => Promise<void>;

describe('resolveLocale', () => {
  it.each([
    ['uk', 'www.amiunderpaid.com', 'en-GB'],
    ['UK', 'www.amiunderpaid.com', 'en-GB'],
    ['usa', 'www.amiunderpaid.co.uk', 'en-US'],
    ['france', 'www.amiunderpaid.co.uk', null],
    [undefined, 'www.amiunderpaid.co.uk', 'en-GB'],
    [undefined, 'www.amiunderpaid.com', 'en-US'],
    [undefined, 'ami-uk.localhost', 'en-GB'],
    [undefined, 'ami-us.localhost', 'en-US'],
    // benchmarkmyrole and unknown hosts keep i18n's own choice
    [undefined, 'www.benchmarkmyrole.com', null],
    [undefined, 'localhost', null]
  ])('country %s on %s -> %s', (country, host, expected) => {
    expect(resolveLocale(country, host)).toBe(expected);
  });
});

describe('domain-routing middleware', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    locale.value = 'en-GB';
  });

  it('takes the locale from the route country, not the host (ISR renders are host-blind)', async () => {
    hostname = 'www.amiunderpaid.co.uk';
    await run({ params: { country: 'usa' } });
    expect(setLocale).toHaveBeenCalledWith('en-US');
  });

  it('falls back to the host on pages without a country', async () => {
    hostname = 'www.amiunderpaid.com';
    await run({ params: {} });
    expect(setLocale).toHaveBeenCalledWith('en-US');
  });

  it('does nothing when the locale is already right or unknown', async () => {
    hostname = 'www.amiunderpaid.co.uk';
    await run({ params: { country: 'uk' } });
    hostname = 'www.benchmarkmyrole.com';
    await run({ params: {} });
    expect(setLocale).not.toHaveBeenCalled();
  });
});
