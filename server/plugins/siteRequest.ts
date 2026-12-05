import { siteRequestToken } from '../utils/siteRequest';

// Vercel sets it at its edge from the connection, so a visitor can't choose it
const VISITOR_IP_HEADER = 'x-vercel-forwarded-for';

// Hands the server render the token for its own calls to the website's data endpoints
// (server/utils/siteRequest.ts), and the visitor's IP to pass on with them, so a fresh live search
// counts against that visitor's daily share (server/utils/providerQuota.ts). Both go on
// event.context, which stays on the server (it isn't part of the payload) and which a cached
// route's render shares: Nitro renders a swr/isr route against a copy of the request that keeps
// only the `varies` headers, so the render can't read the IP from its own request headers.
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('request', (event) => {
    event.context.siteRequestToken = siteRequestToken();
    const visitor = getRequestHeader(event, VISITOR_IP_HEADER);
    if (visitor) {
      event.context.siteVisitorIp = visitor;
    }
  });
});
