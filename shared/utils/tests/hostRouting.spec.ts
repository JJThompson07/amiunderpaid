import {
  BMR_ALLOWLIST,
  countryOrigin,
  DEV_HOSTS,
  isApiPath,
  isDeveloperHost,
  isNonApiSiteHost,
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
const API = 'api.benchmarkmyrole.com';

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
  [BMR, '/', PASS],
  [BMR, '/api/developer/usage', PASS],
  [BMR, '/api/__session', PASS],
  // benchmarkmyrole: narrowed allowlist, no consumer API, webhook, auth or root static files
  [BMR, '/api/market-data/jobs?title=x', redirect(`https://${UK}/api/market-data/jobs?title=x`)],
  [BMR, '/api/stripe/webhook', redirect(`https://${UK}/api/stripe/webhook`)],
  [BMR, '/api/developers', redirect(`https://${UK}/api/developers`)],
  [
    BMR,
    '/auth/action?mode=resetPassword',
    redirect(`https://${UK}/auth/action?mode=resetPassword`)
  ],
  [BMR, '/og.png', redirect(`https://${UK}/og.png`)],
  [BMR, '/mca-brackets/competitive.svg', redirect(`https://${UK}/mca-brackets/competitive.svg`)],
  // retired recruiter portal: first on every host, territories to the explorer
  [BMR, '/recruiter/territories/edit', redirect(`https://${UK}/explorer`)],
  [BMR, '/recruiter/territories', redirect(`https://${UK}/explorer`)],
  [UK, '/recruiter/leads', redirect(`https://${BMR}/dashboard`)],
  [US, '/recruiter', redirect(`https://${BMR}/dashboard`)],
  [BMR, '/recruiter/login?next=/x', redirect(`https://${BMR}/dashboard?next=/x`)],
  [API, '/recruiter/dashboard', redirect(`https://${BMR}/dashboard`)],
  [US, '/recruiter/territories/', redirect(`https://${UK}/explorer`)],
  // a path that only starts with "recruiter" is not the portal
  [BMR, '/recruiters', redirect(`https://${UK}/recruiters`)],
  [UK, '/recruiters', PASS],
  // retired admin pages
  [UK, '/admin/recruiters', redirect(`https://${UK}/admin/admin-actions`)],
  [US, '/admin/banding', redirect(`https://${US}/admin/admin-actions`)],
  [UK, '/admin/seed', PASS],
  // the explorer is UK-only
  [US, '/explorer?soc=2134', redirect(`https://${UK}/explorer?soc=2134`)],
  [US, '/explorer/', redirect(`https://${UK}/explorer`)],
  [UK, '/explorer?soc=2134', PASS],
  [US, '/explorers', PASS],
  // consumer accounts are UK-only (openspec consumer-auth)
  [US, '/account', redirect(`https://${UK}/account`)],
  [
    US,
    '/account/login?redirect=/account',
    redirect(`https://${UK}/account/login?redirect=/account`)
  ],
  [US, '/account/settings', redirect(`https://${UK}/account/settings`)],
  [US, '/accountant', PASS],
  // public report links are UK-only (openspec report-framework)
  [US, '/r/k7Qx2mVb9TzL4pWn', redirect(`https://${UK}/r/k7Qx2mVb9TzL4pWn`)],
  [US, '/r/k7Qx2mVb9TzL4pWn?utm=1', redirect(`https://${UK}/r/k7Qx2mVb9TzL4pWn?utm=1`)],
  [US, '/r', redirect(`https://${UK}/r`)],
  [US, '/robots.txt', PASS],
  [US, '/recruiters-guide', PASS],
  [UK, '/r/k7Qx2mVb9TzL4pWn', PASS],
  [BMR, '/r/k7Qx2mVb9TzL4pWn', redirect(`https://${UK}/r/k7Qx2mVb9TzL4pWn`)],
  [UK, '/account', PASS],
  [UK, '/account/login', PASS],
  [UK, '/api/__session', PASS],
  [US, '/api/__session', PASS],
  [BMR, '/account/login', redirect(`https://${UK}/account/login`)],
  [BMR, '/api/developer/verify-email', PASS],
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
  // the API host serves only the API; anything else goes to the docs
  [API, '/', redirect(`https://${BMR}/docs`)],
  [API, '/salary/actuary/uk', redirect(`https://${BMR}/docs`)],
  [API, '/v10', redirect(`https://${BMR}/docs`)],
  [API, '/openapi.json.bak', redirect(`https://${BMR}/docs`)],
  [API, '/v1/benchmark?role=actuary&location=leeds', PASS],
  [API, '/v1', PASS],
  [API, '/openapi.json', PASS],
  // the developer portal is served at real paths on benchmarkmyrole
  [BMR, '/dashboard', PASS],
  [BMR, '/pricing', PASS],
  [BMR, '/docs/benchmark', PASS],
  [BMR, '/login?redirect=/dashboard', PASS],
  [BMR, '/developers/docs', redirect(`https://${BMR}/docs`)],
  [BMR, '/developers/dashboard/keys?tab=1', redirect(`https://${BMR}/dashboard/keys?tab=1`)],
  [BMR, '/developers/other', redirect(`https://${BMR}/`)],
  [BMR, '/docs-archive', redirect(`https://${UK}/docs-archive`)],
  // the API's paths stay put on the sites, where server/middleware/api-host.ts 404s them
  [BMR, '/v1/benchmark', PASS],
  [BMR, '/openapi.json', PASS],
  [UK, '/v1/benchmark', PASS],
  // portal paths on amiunderpaid move to benchmarkmyrole
  [UK, '/pricing', redirect(`https://${BMR}/pricing`)],
  [US, '/signup', redirect(`https://${BMR}/signup`)],
  [UK, '/login?redirect=/dashboard', redirect(`https://${BMR}/login?redirect=/dashboard`)],
  [UK, '/developers/docs', redirect(`https://${BMR}/`)],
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
    '/api/developer/keys',
    '/api/__session',
    '/_nuxt/entry.js',
    '/__nuxt_error',
    '/_i18n/FmTWC0_X/en-GB/messages.json',
    '/favicon.ico',
    '/robots.txt',
    '/sitemap.xml',
    '/benchmarkmyrole-logo.png',
    '/benchmarkmyrole-favicon.ico',
    '/benchmarkmyrole-openapi.json',
    '/privacy-policy'
  ])('benchmarkmyrole serves allowlisted %s itself', (path) => {
    expect(route(BMR, path)).toEqual(PASS);
  });

  describe('with US accounts on (openspec us-accounts-profile)', () => {
    const on = (host: string, path: string): HostRoute =>
      resolveHostRoute(PRODUCTION_HOSTS, host, path, '', { usAccounts: true });

    it.each(['/account', '/account/login', '/r/k7Qx2mVb9TzL4pWn'])(
      'amiunderpaid.com serves %s itself',
      (path) => {
        expect(on(US, path)).toEqual(PASS);
      }
    );

    it('keeps every other rule, including benchmarkmyrole sending accounts to the UK domain', () => {
      expect(on(BMR, '/account/login')).toEqual(redirect(`https://${UK}/account/login`));
      expect(on(US, '/explorer')).toEqual(redirect(`https://${UK}/explorer`));
      expect(on(UK, '/account')).toEqual(PASS);
    });

    it('drops only the two account rules from the Vercel routes', () => {
      const off = toVercelRoutes(PRODUCTION_HOSTS);
      const withUs = toVercelRoutes(PRODUCTION_HOSTS, { usAccounts: true });
      expect(off.length - withUs.length).toBe(2);
      expect(matchVercel(withUs, US, '/account')).toEqual(PASS);
    });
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
      [
        'ami-us.localhost:3000',
        '/account/login',
        redirect('http://ami-uk.localhost:3000/account/login')
      ],
      ['api.localhost:3000', '/', redirect('http://bmr.localhost:3000/docs')],
      ['api.localhost:3000', '/v1/benchmark', PASS],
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
    const hosts = [UK, US, BMR, API];
    for (const r of routes) {
      expect(hosts).toContain(r.has[0]?.value);
      expect(r.headers.Location).toMatch(/^https:\/\/www\./);
    }
  });
});

describe('isApiPath', () => {
  it.each([
    ['/v1', true],
    ['/v1/benchmark', true],
    ['/openapi.json', true],
    ['/v10', false],
    ['/api/v1/benchmark', false],
    ['/openapi.json.bak', false],
    ['/', false]
  ])('%s -> %s', (path, expected) => {
    expect(isApiPath(path)).toBe(expected);
  });
});

describe('isNonApiSiteHost', () => {
  it.each([
    [UK, false, true],
    [US, false, true],
    [BMR, false, true],
    [API, false, false],
    ['amiunderpaid-git-x.vercel.app', false, false],
    ['localhost:3000', true, false],
    ['ami-uk.localhost:3000', true, true],
    // dev hosts only count in dev
    ['bmr.localhost:3000', false, false]
  ])('%s (dev=%s) -> %s', (host, dev, expected) => {
    expect(isNonApiSiteHost(host, dev)).toBe(expected);
  });

  it('defaults to production-only matching', () => {
    expect(isNonApiSiteHost('ami-uk.localhost:3000')).toBe(false);
  });
});
