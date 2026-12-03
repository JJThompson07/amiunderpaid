// cspell:ignore dmin
import type { H3Event } from 'h3';

/**
 * The request path as Nitro's router matches it: percent-decoded, with repeated slashes collapsed.
 *
 * Middleware that gates a path (admin-guard, rate-limit, api-host) must match on this, never on
 * `getRequestURL(event).pathname`, which is still encoded: the router decodes before it picks a
 * handler, so `/api/%61dmin/grant-admin` reaches `/api/admin/grant-admin` while the raw path
 * doesn't start with `/api/admin/` (codebase audit C1, 2026-12-03). Decoding every escape
 * (`decodeURIComponent`, so `%2F` too) can only make a gate match more paths, never fewer.
 * Malformed escapes are refused with a 400 rather than guessed at.
 */
export const routedPathname = (event: H3Event): string => {
  const raw = getRequestURL(event).pathname;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Bad request.' });
  }
  return decoded.replace(/\/{2,}/g, '/');
};
