import type { H3Event } from 'h3';
import { isApiPath, isNonApiSiteHost } from '../../shared/utils/hostRouting';
import { newRequestId, sendApiError } from '../utils/api/envelope';
import { routedPathname } from '../utils/routedPath';
import type { ApiError } from '../utils/api/envelope';

// The public API answers only on api.benchmarkmyrole.com (openspec api-keys-metering-billing,
// design D1). On the amiunderpaid sites and www.benchmarkmyrole.com, /v1/** and /openapi.json
// get the API's JSON 404 before any handler runs. Unknown hosts (Vercel previews, plain
// localhost) pass so previews and e2e can call the API. These paths are never ISR-cached, so
// the request host seen here is the real one.
//
// Every API endpoint is GET-only, so another method on an API path gets the same JSON 404 on any
// host: Nitro would otherwise pass it on to Nuxt's own error response.
const READ_METHODS = new Set(['GET', 'HEAD']);
// Nothing lives at the API's root, and the v1 catch-all route (/v1/**) doesn't match it either
const API_ROOTS = new Set(['/v1', '/v1/']);

export const createApiHostGate = (isDev: boolean): ((event: H3Event) => ApiError | undefined) =>
  defineEventHandler((event) => {
    // decoded, so /%761/... on a consumer host gets the 404 too
    const pathname = routedPathname(event, { strict: false });
    if (!isApiPath(pathname)) {
      return;
    }
    if (
      READ_METHODS.has(event.method) &&
      !API_ROOTS.has(pathname) &&
      !isNonApiSiteHost(getRequestURL(event).host, isDev)
    ) {
      return;
    }
    return sendApiError(event, 'not_found', newRequestId());
  });

export default createApiHostGate(import.meta.dev === true);
