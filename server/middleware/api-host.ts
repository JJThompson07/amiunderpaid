import type { H3Event } from 'h3';
import { isApiPath, isNonApiSiteHost } from '../../shared/utils/hostRouting';
import { newRequestId, sendApiError } from '../utils/api/envelope';
import type { ApiError } from '../utils/api/envelope';

// The public API answers only on api.benchmarkmyrole.com (openspec api-keys-metering-billing,
// design D1). On the amiunderpaid sites and www.benchmarkmyrole.com, /v1/** and /openapi.json
// get the API's JSON 404 before any handler runs. Unknown hosts (Vercel previews, plain
// localhost) pass so previews and e2e can call the API. These paths are never ISR-cached, so
// the request host seen here is the real one.
export const createApiHostGate = (isDev: boolean): ((event: H3Event) => ApiError | undefined) =>
  defineEventHandler((event) => {
    const url = getRequestURL(event);
    if (!isApiPath(url.pathname) || !isNonApiSiteHost(url.host, isDev)) {
      return;
    }
    return sendApiError(event, 'not_found', newRequestId());
  });

export default createApiHostGate(import.meta.dev === true);
