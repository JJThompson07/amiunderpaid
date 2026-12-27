// cspell:ignore ccount
import { DEV_HOSTS, PRODUCTION_HOSTS, REDIRECT_STATUS } from '../../shared/utils/hostRouting';
import type { HostSet } from '../../shared/utils/hostRouting';
import { usAccountsActive } from '../../shared/utils/usAccounts';
import { routedPathname } from '../utils/routedPath';

// the account pages, and reports' public links (openspec report-framework)
const isAccountPath = (path: string): boolean =>
  path === '/account' || path.startsWith('/account/') || path === '/r' || path.startsWith('/r/');

/**
 * A real 404 for the consumer pages while their switch is off (openspec consumer-auth D8).
 * `/account/**` renders on the client only, so without this the server would answer 200 with the
 * page shell and only the browser would show the 404.
 */
const usHostSet = (host: string): HostSet | null => {
  if (host === PRODUCTION_HOSTS.us) {
    return PRODUCTION_HOSTS;
  }
  // the local twin exists only in dev and e2e (CODE_STANDARDS §9.5)
  const devHosts = import.meta.dev || process.env.E2E === 'true';
  return devHosts && host === DEV_HOSTS.us ? DEV_HOSTS : null;
};

/**
 * With accounts on but US accounts off, amiunderpaid.com sends account pages to the UK domain
 * (openspec us-accounts-profile). The edge rules do this too, but they're compiled at build time:
 * this keeps the runtime value in charge if the two ever differ.
 */
const redirectUsHost = (event: Parameters<typeof routedPathname>[0]): Promise<void> | undefined => {
  const url = getRequestURL(event);
  const hosts = usHostSet(url.host);
  if (!hosts || !isAccountPath(routedPathname(event, { strict: false }))) {
    return undefined;
  }
  return sendRedirect(
    event,
    `${hosts.scheme}://${hosts.uk}${url.pathname}${url.search}`,
    REDIRECT_STATUS
  );
};

export default defineEventHandler((event) => {
  const config = useRuntimeConfig().public;
  if (config.consumerAccountsEnabled === true) {
    return usAccountsActive(config) ? undefined : redirectUsHost(event);
  }
  // runs on every request: a stray % elsewhere on the site must not 400 here, so match loosely
  // first, and decode strictly only once the path could be an account page
  if (!isAccountPath(routedPathname(event, { strict: false }))) {
    return;
  }
  if (isAccountPath(routedPathname(event))) {
    throw createError({ statusCode: 404, statusMessage: 'Page not found.' });
  }
});
