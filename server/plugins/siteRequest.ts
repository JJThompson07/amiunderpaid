import { siteRequestToken } from '../utils/siteRequest';

// Hands the server render the token for its own calls to the website's data endpoints
// (server/utils/siteRequest.ts). event.context stays on the server: it isn't part of the payload.
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('request', (event) => {
    event.context.siteRequestToken = siteRequestToken();
  });
});
