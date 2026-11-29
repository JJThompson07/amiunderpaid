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
  bmr: 'www.benchmarkmyrole.com'
};

export const DEV_HOSTS: HostSet = {
  scheme: 'http',
  uk: 'ami-uk.localhost:3000',
  us: 'ami-us.localhost:3000',
  bmr: 'bmr.localhost:3000'
};

// 302 until the edge rules have run clean in production for 48h, then 301 (site-separation 6.5)
export const REDIRECT_STATUS = 302;

// Paths benchmarkmyrole keeps serving itself, as regex fragments anchored after the leading '/'
export const BMR_ALLOWLIST: readonly string[] = [
  '$', // the developer landing page, rendered by app/pages/index.vue
  // TEMPORARY: recruiter/auth/api removed in recruiter-deprecation-and-regional-explorer
  'recruiter(?:/|$)',
  'auth(?:/|$)',
  // /api stays allowlisted regardless: a live Stripe webhook may target this host, and a
  // redirect would make Stripe treat every delivery as failed
  'api(?:/|$)',
  '_nuxt/',
  '__nuxt',
  'favicon\\.ico$',
  'robots\\.txt$',
  'sitemap\\.xml$',
  'benchmarkmyrole-[^/]+$',
  // TEMPORARY: narrow in recruiter-deprecation-and-regional-explorer. Static files from public/
  // (region GeoJSON, territory SVG masks, logos) that the recruiter portal loads. Only root-level names with these extensions match, so no page route is affected
  '[^/]+\\.(?:json|svg|png|ico)$',
  'mca-brackets/'
];

// Character classes instead of a case-insensitive flag, so the same source behaves
// identically in JS RegExp and in Vercel's route matcher
const COUNTRY = { uk: '[uU][kK]', us: '[uU][sS][aA]' } as const;
const TITLE = '([^/]+)';
const REST = '(/.*)?';

const origin = (hosts: HostSet, host: string): string => `${hosts.scheme}://${host}`;

const buildRules = (hosts: HostSet): Rule[] => {
  const uk = origin(hosts, hosts.uk);
  const us = origin(hosts, hosts.us);
  const bmr = origin(hosts, hosts.bmr);
  const owners = [
    { country: COUNTRY.uk, host: hosts.uk, base: uk },
    { country: COUNTRY.us, host: hosts.us, base: us }
  ];

  const bmrRules: Rule[] = [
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
    ...bmrRules,
    ...amiRules({ host: hosts.uk, base: uk }),
    ...amiRules({ host: hosts.us, base: us })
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
  search = ''
): HostRoute => {
  for (const rule of buildRules(hosts)) {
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
export const toVercelRoutes = (hosts: HostSet): VercelRoute[] =>
  buildRules(hosts).map((rule) => ({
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
