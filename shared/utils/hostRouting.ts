// Host routing: which public host serves which paths (openspec site-host-routing).
//
// Single source of truth for two consumers:
// - nuxt.config.ts compiles PRODUCTION_HOSTS into Vercel Build Output routes via toVercelRoutes(),
//   which run before the ISR cache (ISR renders never see the request host)
// - server/middleware/dev-host-routing.ts applies DEV_HOSTS via resolveHostRoute() in dev only
//
// Redirects only. benchmarkmyrole's `/` landing page is chosen in app/pages/index.vue via
// isDeveloperHost(): a Vercel rewrite reaches Nitro with the original URL (404), and no
// server-side rewrite survives client hydration, which routes from window.location.
// That's safe because `/` is not ISR-cached, so its render sees the real host.
//
// Dependency-free on purpose: nuxt.config.ts loads it through jiti.

export type HostSet = {
  scheme: 'https' | 'http';
  uk: string;
  us: string;
  bmr: string;
  /** The public API host: serves only /v1/** and /openapi.json (api-keys-metering-billing D1). */
  api: string;
};

export type HostRoute = { type: 'redirect'; location: string; status: number } | { type: 'pass' };

export type VercelRoute = {
  src: string;
  has: { type: 'host'; value: string }[];
  status: number;
  headers: { Location: string };
};

type Rule = { host: string; src: string; location: string };

export const PRODUCTION_HOSTS: HostSet = {
  scheme: 'https',
  uk: 'www.amiunderpaid.co.uk',
  us: 'www.amiunderpaid.com',
  bmr: 'www.benchmarkmyrole.com',
  api: 'api.benchmarkmyrole.com'
};

export const DEV_HOSTS: HostSet = {
  scheme: 'http',
  uk: 'ami-uk.localhost:3000',
  us: 'ami-us.localhost:3000',
  bmr: 'bmr.localhost:3000',
  api: 'api.localhost:3000'
};

// The developer portal's pages, served by benchmarkmyrole at these real paths. Vercel rewrites
// into Nitro 404, so they are not rewritten from /developers (api-keys-metering-billing D1)
export const PORTAL_PATHS: readonly string[] = [
  'docs',
  'pricing',
  'playground',
  'dashboard',
  'login',
  'signup'
];
const PORTAL = `(${PORTAL_PATHS.join('|')})`;

// 302 until the edge rules have run clean in production for 48h, then 301 (site-separation 6.5)
export const REDIRECT_STATUS = 302;

// Paths benchmarkmyrole keeps serving itself, as regex fragments anchored after the leading '/'
export const BMR_ALLOWLIST: readonly string[] = [
  '$', // the developer landing page, rendered by app/pages/index.vue
  // the portal's own endpoints, and nuxt-vuefire's session-cookie endpoint, which the portal's
  // Firebase sign-in POSTs to on this host. Nothing else under /api: the live Stripe webhook and
  // Firebase's email action URL (/auth/action) both point at amiunderpaid (verified 2026-11-30)
  'api/developer(?:/|$)',
  'api/__session$',
  // the developer portal, and the public API's paths, which server/middleware/api-host.ts
  // answers with a JSON 404 here rather than redirecting them to amiunderpaid
  `(?:${PORTAL_PATHS.join('|')})(?:/|$)`,
  'v1(?:/|$)',
  // one privacy policy covers both sites (audit C2); rendered in the developer layout here
  'privacy-policy$',
  'openapi\\.json$',
  '_nuxt/',
  '__nuxt',
  // @nuxtjs/i18n's locale messages, which the client fetches after hydration: redirected to
  // amiunderpaid, the cross-origin fetch fails and every string renders as its key
  '_i18n/',
  'favicon\\.ico$',
  'robots\\.txt$',
  'sitemap\\.xml$',
  // benchmarkmyrole's own static files (logo, favicon, OpenAPI document)
  'benchmarkmyrole-[^/]+$'
];

// Character classes instead of a case-insensitive flag, so the same source behaves
// identically in JS RegExp and in Vercel's route matcher
const COUNTRY = { uk: '[uU][kK]', us: '[uU][sS][aA]' } as const;
const TITLE = '([^/]+)';
const REST = '(/.*)?';

const origin = (hosts: HostSet, host: string): string => `${hosts.scheme}://${host}`;

/**
 * Switches the table depends on. `usAccounts`: US accounts are on (both the consumer accounts and
 * US accounts switches, openspec us-accounts-profile), so amiunderpaid.com serves `/account` and
 * `/r` itself instead of sending them to the UK domain.
 */
export type HostRoutingOptions = { usAccounts?: boolean };

const buildRules = (hosts: HostSet, options: HostRoutingOptions = {}): Rule[] => {
  const uk = origin(hosts, hosts.uk);
  const us = origin(hosts, hosts.us);
  const bmr = origin(hosts, hosts.bmr);
  const owners = [
    { country: COUNTRY.uk, host: hosts.uk, base: uk },
    { country: COUNTRY.us, host: hosts.us, base: us }
  ];

  // Retired recruiter portal (recruiter-deprecation-and-regional-explorer D2): first on every
  // host, so no other rule sees /recruiter. Territories pointed at a map; the rest at an account
  const recruiterRules: Rule[] = [hosts.uk, hosts.us, hosts.bmr, hosts.api].flatMap(
    (host): Rule[] => [
      { host, src: '^/recruiter/territories(?:/.*)?$', location: `${uk}/explorer` },
      { host, src: '^/recruiter(?:/.*)?$', location: `${bmr}/dashboard` }
    ]
  );

  const apiRules: Rule[] = [
    // the API host answers only the API; anything else is someone looking for the docs
    { host: hosts.api, src: '^(?!/v1(?:/|$)|/openapi\\.json$).*$', location: `${bmr}/docs` }
  ];

  const bmrRules: Rule[] = [
    { host: hosts.bmr, src: `^/developers/${PORTAL}${REST}$`, location: `${bmr}/$1$2` },
    // the landing page's own path is never a second URL
    { host: hosts.bmr, src: '^/developers(?:/.*)?$', location: `${bmr}/` },
    ...owners.flatMap(({ country, base }): Rule[] => [
      {
        host: hosts.bmr,
        src: `^/(?:salary|benchmark)/${TITLE}/(${country})${REST}$`,
        location: `${base}/salary/$1/$2$3`
      },
      {
        host: hosts.bmr,
        src: `^/jobs/${TITLE}/(${country})${REST}$`,
        location: `${base}/jobs/$1/$2$3`
      }
    ]),
    // non-country /benchmark paths go straight to /salary, keeping it one hop
    { host: hosts.bmr, src: '^/benchmark(/.*)?$', location: `${uk}/salary$1` },
    {
      host: hosts.bmr,
      src: `^(/(?!${BMR_ALLOWLIST.join('|')}).*)$`,
      location: `${uk}$1`
    }
  ];

  const amiRules = (self: { host: string; base: string }): Rule[] => [
    { host: self.host, src: '^/developers(?:/.*)?$', location: `${bmr}/` },
    // retired admin pages (courtesy: admin-only, so they go to a page every admin can open)
    {
      host: self.host,
      src: '^/admin/(?:recruiters|banding)(?:/.*)?$',
      location: `${self.base}/admin/admin-actions`
    },
    { host: self.host, src: `^/${PORTAL}${REST}$`, location: `${bmr}/$1$2` },
    // country-scoped legacy /benchmark goes to the owning domain's /salary in one hop
    ...owners.map(({ country, base }): Rule => ({
      host: self.host,
      src: `^/benchmark/${TITLE}/(${country})${REST}$`,
      location: `${base}/salary/$1/$2$3`
    })),
    {
      host: self.host,
      src: '^/benchmark(/.*)?$',
      location: `${self.base}/salary$1`
    },
    // country content on the other domain moves to its owner; the owner itself passes
    ...owners
      .filter(({ host }) => host !== self.host)
      .map(({ country, base }): Rule => ({
        host: self.host,
        src: `^/(salary|jobs)/${TITLE}/(${country})${REST}$`,
        location: `${base}/$1/$2/$3$4`
      }))
  ];

  return [
    ...recruiterRules,
    ...apiRules,
    ...bmrRules,
    ...amiRules({ host: hosts.uk, base: uk }),
    ...amiRules({ host: hosts.us, base: us }),
    // the explorer shows UK data only, so it lives on the UK domain
    { host: hosts.us, src: '^/explorer/?$', location: `${uk}/explorer` },
    // consumer accounts live on the UK domain until US accounts are on (openspec consumer-auth,
    // Platform decision 7; us-accounts-profile), and so do reports' public links (report-framework)
    ...(options.usAccounts
      ? []
      : [
          { host: hosts.us, src: '^/account(/.*)?$', location: `${uk}/account$1` },
          { host: hosts.us, src: '^/r(/.*)?$', location: `${uk}/r$1` }
        ])
  ];
};

// $n placeholders, filled from regex captures; an unmatched optional group is empty
const substitute = (template: string, match: RegExpExecArray): string =>
  template.replace(/\$(\d+)/g, (_, n: string) => match[Number(n)] ?? '');

/**
 * Decide whether `host` redirects `path`. `search` is the raw query string ('' or '?a=1'),
 * appended unchanged to every redirect. Unknown hosts (apex, previews, plain localhost) pass.
 */
export const resolveHostRoute = (
  hosts: HostSet,
  host: string,
  path: string,
  search = '',
  options: HostRoutingOptions = {}
): HostRoute => {
  for (const rule of buildRules(hosts, options)) {
    if (rule.host !== host) {
      continue;
    }
    const match = new RegExp(rule.src).exec(path);
    if (!match) {
      continue;
    }

    return {
      type: 'redirect',
      location: `${substitute(rule.location, match)}${search}`,
      status: REDIRECT_STATUS
    };
  }
  return { type: 'pass' };
};

/** Compile the table into Vercel Build Output routes (first match wins, host-conditioned). */
export const toVercelRoutes = (hosts: HostSet, options: HostRoutingOptions = {}): VercelRoute[] =>
  buildRules(hosts, options).map((rule) => ({
    src: rule.src,
    has: [{ type: 'host', value: rule.host }],
    status: REDIRECT_STATUS,
    // Vercel appends the request's query string to Location itself (verified on a preview
    // deployment), so it must not be captured here
    headers: { Location: rule.location }
  }));

/**
 * The amiunderpaid origin that owns a route's country (`usa` → `.com`, anything else → `.co.uk`,
 * matching the UK fallback in the edge rules and useLocationEngine).
 * Use it for absolute URLs on country-scoped pages, never `useRequestURL()`: ISR renders of
 * those pages don't see the request host (CODE_STANDARDS §2). Pass `import.meta.dev` as `dev`.
 */
export const countryOrigin = (country: string, dev = false): string => {
  if (dev) {
    return 'http://localhost:3000';
  }
  return country.toLowerCase() === 'usa'
    ? `${PRODUCTION_HOSTS.scheme}://${PRODUCTION_HOSTS.us}`
    : `${PRODUCTION_HOSTS.scheme}://${PRODUCTION_HOSTS.uk}`;
};

/**
 * Whether `host` is benchmarkmyrole, whose `/` renders the developer landing page.
 * Pass `import.meta.dev` as `dev` so the local host is never matched in production.
 */
export const isDeveloperHost = (host: string, dev = false): boolean =>
  host === PRODUCTION_HOSTS.bmr || (dev && host === DEV_HOSTS.bmr);

/** Whether `path` is one of the public API's own paths. */
export const isApiPath = (path: string): boolean => /^\/(?:v1(?:\/|$)|openapi\.json$)/.test(path);

/**
 * Whether `host` is a known site that must not answer the API (the two amiunderpaid sites and
 * benchmarkmyrole's www host). Unknown hosts (previews, plain localhost) aren't, so previews and
 * e2e can call the API. Pass `import.meta.dev` as `dev`.
 */
export const isNonApiSiteHost = (host: string, dev = false): boolean => {
  const sites = [PRODUCTION_HOSTS.uk, PRODUCTION_HOSTS.us, PRODUCTION_HOSTS.bmr];
  if (dev) {
    sites.push(DEV_HOSTS.uk, DEV_HOSTS.us, DEV_HOSTS.bmr);
  }
  return sites.includes(host);
};
