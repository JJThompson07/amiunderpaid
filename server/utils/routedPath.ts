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
 * A malformed escape (a stray `%`) is refused with a 400 when `strict`, the default. Middleware
 * runs on every request, so it first matches with `strict: false`, which decodes each well-formed
 * run of escapes and keeps a malformed one as it is; a gate that guards something (admin-guard)
 * then decodes strictly once the path could be one it gates.
 */
export const routedPathname = (event: H3Event, { strict = true } = {}): string => {
  const raw = getRequestURL(event).pathname;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    if (strict) {
      throw createError({ statusCode: 400, statusMessage: 'Bad request.' });
    }
    decoded = raw.replace(/(?:%[\dA-Fa-f]{2})+/g, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        return run;
      }
    });
  }
  return decoded.replace(/\/{2,}/g, '/');
};
