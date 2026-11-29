import {
  BMR_ALLOWLIST,
  countryOrigin,
  DEV_HOSTS,
  isDeveloperHost,
  PRODUCTION_HOSTS,
  REDIRECT_STATUS,
  resolveHostRoute,
  toVercelRoutes
} from '../hostRouting';
import type { HostRoute, HostSet, VercelRoute } from '../hostRouting';
import { describe, expect, it } from 'vitest';

const UK = 'www.amiunderpaid.co.uk';
const US = 'www.amiunderpaid.com';
const BMR = 'www.benchmarkmyrole.com';

const route = (host: string, url: string, hosts: HostSet = PRODUCTION_HOSTS): HostRoute => {
  const [path = '', query] = url.split('?');
  return resolveHostRoute(hosts, host, path, query ? `?${query}` : '');
};

const redirect = (location: string): HostRoute => ({
  type: 'redirect',
  location,
  status: REDIRECT_STATUS
});
const PASS: HostRoute = { type: 'pass' };

// Every scenario in openspec site-host-routing, plus the edge cases the rules must hold for
const SCENARIOS: [host: string, url: string, expected: HostRoute][] = [
  // benchmarkmyrole: country-scoped result URLs go to the owning domain, always /salary
  [
    BMR,
    '/benchmark/actuary/uk/warwickshire?compare=50000',
    redirect(`https://${UK}/salary/actuary/uk/warwickshire?compare=50000`)
  ],
  [BMR, '/salary/nurse/usa/texas', redirect(`https://${US}/salary/nurse/usa/texas`)],
  [BMR, '/salary/software-engineer/uk', redirect(`https://${UK}/salary/software-engineer/uk`)],
  [BMR, '/jobs/actuary/USA/ohio', redirect(`https://${US}/jobs/actuary/USA/ohio`)],
  [BMR, '/jobs/actuary/uk', redirect(`https://${UK}/jobs/actuary/uk`)],
  // benchmarkmyrole: everything else not allowlisted goes to the UK domain
  [BMR, '/how-it-works', redirect(`https://${UK}/how-it-works`)],
  [BMR, '/about?ref=x', redirect(`https://${UK}/about?ref=x`)],
  [BMR, '/benchmark/actuary', redirect(`https://${UK}/salary/actuary`)],
  [BMR, '/salary/actuary/france', redirect(`https://${UK}/salary/actuary/france`)],
  [BMR, '/recruiters', redirect(`https://${UK}/recruiters`)],
  [BMR, '/apiary', redirect(`https://${UK}/apiary`)],
  // benchmarkmyrole: allowlist and landing page
  [BMR, '/recruiter/login', PASS],
  [BMR, '/api/stripe/webhook', PASS],
  [BMR, '/', PASS],
  [BMR, '/developers', redirect(`https://${BMR}/`)],
  // amiunderpaid: landing page lives on benchmarkmyrole
  [UK, '/developers', redirect(`https://${BMR}/`)],
  [US, '/developers', redirect(`https://${BMR}/`)],
  // amiunderpaid: /benchmark retired, one hop to the owning domain's /salary
  [UK, '/benchmark/actuary/uk', redirect(`https://${UK}/salary/actuary/uk`)],
  [UK, '/benchmark/actuary/usa', redirect(`https://${US}/salary/actuary/usa`)],
  [US, '/benchmark/actuary/uk/london?a=1', redirect(`https://${UK}/salary/actuary/uk/london?a=1`)],
  [US, '/benchmark', redirect(`https://${US}/salary`)],
  // amiunderpaid: country ownership, case-insensitive country segment
  [UK, '/salary/software-engineer/usa', redirect(`https://${US}/salary/software-engineer/usa`)],
  [US, '/jobs/actuary/UK/london', redirect(`https://${UK}/jobs/actuary/UK/london`)],
  [UK, '/salary/software-engineer/uk', PASS],
  [US, '/salary/software-engineer/usa/texas', PASS],
  // a country-like prefix that isn't a whole segment stays put
  [UK, '/salary/software-engineer/usa-remote', PASS],
  [UK, '/about', PASS],
  // hosts the table doesn't own: apex (redirected by Vercel first), previews
  ['amiunderpaid.co.uk', '/salary/x/usa', PASS],
  ['amiunderpaid-git-x.vercel.app', '/benchmark/x/uk', PASS]
];

// A minimal model of Vercel's router for these routes: first match on host + regex src,
// $n substitution, and the incoming query string carried onto the redirect
const matchVercel = (routes: VercelRoute[], host: string, url: string): HostRoute => {
  const [path = '', query] = url.split('?');
  for (const r of routes) {
    if (!r.has.some((h) => h.value === host)) {
      continue;
    }
    const match = new RegExp(r.src).exec(path);
    if (!match) {
      continue;
    }
    const location = r.headers.Location.replace(/\$(\d+)/g, (_, n: string) => match[+n] ?? '');
    return {
      type: 'redirect',
      location: query ? `${location}?${query}` : location,
      status: r.status
    };
  }
  return PASS;
};

describe('resolveHostRoute', () => {
  it.each(SCENARIOS)('%s %s', (host, url, expected) => {
    expect(route(host, url)).toEqual(expected);
  });

  it('starts on a temporary redirect status until the 48h burn-in is done', () => {
    expect(REDIRECT_STATUS).toBe(302);
  });

  it.each([
    '/recruiter',
    '/recruiter/dashboard',
    '/auth/action',
    '/api/health',
    '/_nuxt/entry.js',
    '/__nuxt_error',
    '/favicon.ico',
    '/robots.txt',
    '/sitemap.xml',
    '/benchmarkmyrole-logo.png',
    '/benchmarkmyrole-favicon.ico',
    '/uk-regions.json',
    '/us-regions.json',
    '/alaska.svg',
    '/puerto-rico.svg',
    '/amiunderpaid-logo.png',
    '/amiunderpaid-favicon.ico',
    '/mca-brackets/competitive.svg'
  ])('benchmarkmyrole serves allowlisted %s itself', (path) => {
    expect(route(BMR, path)).toEqual(PASS);
  });

  it('keeps the developer landing page on benchmarkmyrole root', () => {
    expect(BMR_ALLOWLIST).toContain('$');
  });

  describe('dev hosts', () => {
    it.each([
      ['bmr.localhost:3000', '/about', redirect('http://ami-uk.localhost:3000/about')],
      ['bmr.localhost:3000', '/', PASS],
      [
        'ami-uk.localhost:3000',
        '/salary/x/usa',
        redirect('http://ami-us.localhost:3000/salary/x/usa')
      ],
      ['ami-us.localhost:3000', '/developers', redirect('http://bmr.localhost:3000/')],
      ['localhost:3000', '/benchmark/x/usa', PASS],
      ['127.0.0.1:3000', '/salary/x/usa', PASS]
    ] as [string, string, HostRoute][])('%s %s', (host, url, expected) => {
      expect(route(host, url, DEV_HOSTS)).toEqual(expected);
    });
  });
});

describe('countryOrigin', () => {
  it.each([
    ['uk', 'https://www.amiunderpaid.co.uk'],
    ['UK', 'https://www.amiunderpaid.co.uk'],
    ['usa', 'https://www.amiunderpaid.com'],
    ['USA', 'https://www.amiunderpaid.com'],
    ['france', 'https://www.amiunderpaid.co.uk']
  ])('%s -> %s', (country, expected) => {
    expect(countryOrigin(country)).toBe(expected);
  });

  it('uses the local dev server in dev', () => {
    expect(countryOrigin('uk', true)).toBe('http://localhost:3000');
  });
});

describe('isDeveloperHost', () => {
  it.each([
    [BMR, false, true],
    [UK, false, false],
    [US, true, false],
    ['bmr.localhost:3000', true, true],
    // the dev host is never matched outside dev
    ['bmr.localhost:3000', false, false]
  ])('%s (dev=%s) -> %s', (host, dev, expected) => {
    expect(isDeveloperHost(host, dev)).toBe(expected);
  });

  it('defaults to production-only matching', () => {
    expect(isDeveloperHost('bmr.localhost:3000')).toBe(false);
  });
});

describe('toVercelRoutes', () => {
  const routes = toVercelRoutes(PRODUCTION_HOSTS);

  it.each(SCENARIOS)('agrees with resolveHostRoute for %s %s', (host, url) => {
    expect(matchVercel(routes, host, url)).toEqual(route(host, url));
  });

  it('host-conditions every route and never puts a query string in a Location', () => {
    for (const r of routes) {
      expect(r.has).toEqual([{ type: 'host', value: expect.any(String) }]);
      expect(r.headers.Location).not.toContain('?');
    }
  });

  it('only targets production hosts', () => {
    const hosts = [UK, US, BMR];
    for (const r of routes) {
      expect(hosts).toContain(r.has[0]?.value);
      expect(r.headers.Location).toMatch(/^https:\/\/www\./);
    }
  });
});
