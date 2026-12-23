// cspell:ignore ccount
import { routedPathname } from '../utils/routedPath';

// the account pages, and reports' public links (openspec report-framework)
const isAccountPath = (path: string): boolean =>
  path === '/account' || path.startsWith('/account/') || path === '/r' || path.startsWith('/r/');

/**
 * A real 404 for the consumer pages while their switch is off (openspec consumer-auth D8).
 * `/account/**` renders on the client only, so without this the server would answer 200 with the
 * page shell and only the browser would show the 404.
 */
export default defineEventHandler((event) => {
  if (useRuntimeConfig().public.consumerAccountsEnabled === true) {
    return;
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
