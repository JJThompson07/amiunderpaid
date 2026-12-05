import { SITE_REQUEST_HEADER } from '~~/shared/utils/siteRequest';

// The endpoints read the visitor's IP from this header (server/utils/clientIp.ts)
const VISITOR_IP_HEADER = 'x-vercel-forwarded-for';

/**
 * Headers for the website's own calls to its data endpoints (/api/engine/benchmark,
 * /api/market-data/jobs and /salary), which answer only the website (server/utils/siteRequest.ts).
 * In the browser there are none: Fetch Metadata already says the call is same-origin. In the
 * server render, the server's token and the visitor's IP, both from the request context
 * (server/plugins/siteRequest.ts), which is never put in the payload. The IP makes a fresh live
 * search count against that visitor's daily share (server/utils/providerQuota.ts): the render's
 * in-process calls carry no headers of their own, and a cached route's render can't read the
 * visitor's request headers either. Call it in setup, where the request event is available.
 */
export const useSiteFetchHeaders = (): Record<string, string> => {
  // useRequestEvent() is undefined in the browser, so this is the server render only
  const context = useRequestEvent()?.context;
  const token = context?.siteRequestToken;
  if (typeof token !== 'string' || !token) {
    return {};
  }
  const visitor = context?.siteVisitorIp;
  return typeof visitor === 'string' && visitor
    ? { [SITE_REQUEST_HEADER]: token, [VISITOR_IP_HEADER]: visitor }
    : { [SITE_REQUEST_HEADER]: token };
};
