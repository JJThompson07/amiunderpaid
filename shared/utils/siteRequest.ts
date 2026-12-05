/**
 * The header the server render adds to its own calls to the website's endpoints that serve
 * Reed-derived or benchmark data (`server/utils/siteRequest.ts`). Its value is a random
 * per-process token that never leaves the server.
 */
export const SITE_REQUEST_HEADER = 'x-amiu-site-request';
