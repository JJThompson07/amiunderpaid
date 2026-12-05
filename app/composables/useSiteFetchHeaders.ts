import { SITE_REQUEST_HEADER } from '~~/shared/utils/siteRequest';

// Vercel sets it at its edge from the connection, so a visitor can't choose it
const VISITOR_IP_HEADER = 'x-vercel-forwarded-for';

/**
 * Headers for the website's own calls to its data endpoints (/api/engine/benchmark,
 * /api/market-data/jobs and /salary), which answer only the website (server/utils/siteRequest.ts).
 * In the browser there are none: Fetch Metadata already says the call is same-origin. In the
 * server render, the server's token, which the request context holds and which is never put in
 * the payload, and the visitor's IP, so their fresh live searches count against their own daily
 * share (server/utils/providerQuota.ts) rather than nobody's: the render's in-process calls
 * carry no headers of their own. Call it in setup, where the request event is available.
 */
export const useSiteFetchHeaders = (): Record<string, string> => {
  // useRequestEvent() is undefined in the browser, so this is the server render only
  const token = useRequestEvent()?.context.siteRequestToken;
  if (typeof token !== 'string' || !token) {
    return {};
  }
  const visitor = useRequestHeaders([VISITOR_IP_HEADER])[VISITOR_IP_HEADER];
  return visitor
    ? { [SITE_REQUEST_HEADER]: token, [VISITOR_IP_HEADER]: visitor }
    : { [SITE_REQUEST_HEADER]: token };
};
