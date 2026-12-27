// Where an auth email's link may send someone back to after /auth/action (openspec consumer-auth
// D4): each site's own origin, never anywhere else, so the link can't be turned into an open
// redirect.
import { DEV_HOSTS, PRODUCTION_HOSTS } from './hostRouting';

const origin = (scheme: string, host: string): string => `${scheme}://${host}`;

const PRODUCTION_ORIGINS = [
  origin(PRODUCTION_HOSTS.scheme, PRODUCTION_HOSTS.uk),
  origin(PRODUCTION_HOSTS.scheme, PRODUCTION_HOSTS.bmr)
];

// the local sites under `pnpm dev` (and the plain local host); only ever with `dev`
const DEV_ORIGINS = [
  origin(DEV_HOSTS.scheme, DEV_HOSTS.uk),
  origin(DEV_HOSTS.scheme, DEV_HOSTS.bmr),
  'http://localhost:3000',
  'http://127.0.0.1:3000'
];

// amiunderpaid.com, allowed only once US accounts are on (openspec us-accounts-profile)
const US_PRODUCTION_ORIGIN = origin(PRODUCTION_HOSTS.scheme, PRODUCTION_HOSTS.us);
const US_DEV_ORIGIN = origin(DEV_HOSTS.scheme, DEV_HOSTS.us);

/**
 * The consumer site's origin: production, or the local site with `dev`; the US site with `us`
 * (a request on amiunderpaid.com while US accounts are on), otherwise the UK one.
 */
export const consumerOrigin = (dev = false, us = false): string => {
  if (us) {
    return dev ? US_DEV_ORIGIN : US_PRODUCTION_ORIGIN;
  }
  return dev ? origin(DEV_HOSTS.scheme, DEV_HOSTS.uk) : PRODUCTION_ORIGINS[0]!;
};

/** The developer site's origin (production, or the local benchmarkmyrole site with `dev`). */
export const developerOrigin = (dev = false): string =>
  dev ? origin(DEV_HOSTS.scheme, DEV_HOSTS.bmr) : PRODUCTION_ORIGINS[1]!;

/**
 * `raw` as a URL that's safe to send someone to, or null: an absolute http(s) URL on one of the
 * sites' own origins (the local ones too only with `dev`, i.e. `import.meta.dev`), with no
 * credentials, and not another /auth/ page (that would loop). amiunderpaid.com counts only with
 * `us` (US accounts are on).
 */
export const validateContinueUrl = (raw: unknown, dev = false, us = false): string | null => {
  if (typeof raw !== 'string') {
    return null;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const allowed = [
    ...PRODUCTION_ORIGINS,
    ...(dev ? DEV_ORIGINS : []),
    ...(us ? [US_PRODUCTION_ORIGIN] : []),
    ...(us && dev ? [US_DEV_ORIGIN] : [])
  ];
  if (!allowed.includes(url.origin) || url.username || url.password) {
    return null;
  }
  if (url.pathname === '/auth' || url.pathname.startsWith('/auth/')) {
    return null;
  }
  return url.toString();
};

/** `origin` + `path` as a continue URL, or null when the result isn't an allowed one. */
export const buildContinueUrl = (
  siteOrigin: string,
  path: string,
  dev = false,
  us = false
): string | null => validateContinueUrl(`${siteOrigin}${path}`, dev, us);
