import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RouteLocationNormalized } from 'vue-router';

const setLocale = vi.fn();
const locale = { value: 'en-GB' };
let hostname = 'www.amiunderpaid.co.uk';
let host = hostname;

vi.stubGlobal('defineNuxtRouteMiddleware', (fn: unknown) => fn);
vi.stubGlobal('useNuxtApp', () => ({ $i18n: { locale, setLocale } }));
vi.stubGlobal('useRequestURL', () => ({ host, hostname }));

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
    // unknown hosts keep i18n's own choice
    [undefined, 'localhost', null]
  ])('country %s on %s -> %s', (country, requestHost, expected) => {
    expect(resolveLocale(country, requestHost)).toBe(expected);
  });

  it('gives the developer host en-GB, unless the route names a country', () => {
    expect(resolveLocale(undefined, 'www.benchmarkmyrole.com', true)).toBe('en-GB');
    expect(resolveLocale('usa', 'www.benchmarkmyrole.com', true)).toBe('en-US');
  });
});

describe('domain-routing middleware', () => {
  const onHost = (h: string): void => {
    hostname = h;
    host = h;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    locale.value = 'en-GB';
  });

  it('takes the locale from the route country, not the host (ISR renders are host-blind)', async () => {
    onHost('www.amiunderpaid.co.uk');
    await run({ params: { country: 'usa' }, meta: {} });
    expect(setLocale).toHaveBeenCalledWith('en-US');
  });

  it('takes the locale from a page that declares its country in its meta', async () => {
    onHost('www.amiunderpaid.com');
    locale.value = 'en-US';
    await run({ params: {}, meta: { country: 'uk' } });
    expect(setLocale).toHaveBeenCalledWith('en-GB');
  });

  it('falls back to the host on pages without a country', async () => {
    onHost('www.amiunderpaid.com');
    await run({ params: {}, meta: {} });
    expect(setLocale).toHaveBeenCalledWith('en-US');
  });

  it('gives benchmarkmyrole en-GB whatever i18n detected (a UK site)', async () => {
    onHost('www.benchmarkmyrole.com');
    locale.value = 'en-US';
    await run({ params: {}, meta: {} });
    expect(setLocale).toHaveBeenCalledWith('en-GB');
  });

  it('needs the exact developer host, port included, as hostRouting does', async () => {
    hostname = 'www.benchmarkmyrole.com';
    host = 'www.benchmarkmyrole.com:8443';
    locale.value = 'en-US';
    await run({ params: {}, meta: {} });
    expect(setLocale).not.toHaveBeenCalled();
  });

  it('does nothing when the locale is already right or unknown', async () => {
    onHost('www.amiunderpaid.co.uk');
    await run({ params: { country: 'uk' }, meta: {} });
    onHost('www.benchmarkmyrole.com');
    await run({ params: {}, meta: {} });
    onHost('localhost');
    locale.value = 'en-US';
    await run({ params: {}, meta: {} });
    expect(setLocale).not.toHaveBeenCalled();
  });
});
