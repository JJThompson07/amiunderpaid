import { SITE_REQUEST_HEADER } from '~~/shared/utils/siteRequest';

/**
 * Headers for the website's own calls to its data endpoints (/api/engine/benchmark,
 * /api/market-data/jobs and /salary), which answer only the website (server/utils/siteRequest.ts).
 * In the browser there are none: Fetch Metadata already says the call is same-origin. In the
 * server render, the server's token, which the request context holds and which is never put in
 * the payload. Call it in setup, where the request event is available.
 */
export const useSiteFetchHeaders = (): Record<string, string> => {
  // useRequestEvent() is undefined in the browser, so this is the server render only
  const token = useRequestEvent()?.context.siteRequestToken;
  return typeof token === 'string' && token ? { [SITE_REQUEST_HEADER]: token } : {};
};
