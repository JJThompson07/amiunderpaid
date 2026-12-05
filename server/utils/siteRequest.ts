// The website's own endpoints that serve Reed-derived or benchmark data (/api/engine/benchmark,
// /api/market-data/jobs and /salary) answer only the website: its pages in the browser and its
// server render. Reed's terms allow its data only in the website's job and search results, and
// the benchmark itself is what the paid API sells. This stops casual scripts and scrapers, not
// someone who fakes the headers; per-IP limits are the follow-up (BACKLOG.md).
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { H3Event } from 'h3';
import { SITE_REQUEST_HEADER } from '../../shared/utils/siteRequest';

// Per process: the render and the endpoints it calls in-process share it
const token = randomBytes(32).toString('hex');

/** The token the server render sends in `SITE_REQUEST_HEADER`. Server-only: never serialise it. */
export const siteRequestToken = (): string => token;

const isRenderCall = (event: H3Event): boolean => {
  const sent = getRequestHeader(event, SITE_REQUEST_HEADER);
  if (!sent || sent.length !== token.length) {
    return false;
  }
  return timingSafeEqual(Buffer.from(sent), Buffer.from(token));
};

const SAME_SITE = new Set(['same-origin', 'same-site']);

const hostOf = (url: string): string | null => {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
};

/** Throws an opaque 403 unless the request came from the website itself. */
export const requireSiteRequest = (event: H3Event): void => {
  if (isRenderCall(event)) {
    return;
  }
  const fetchSite = getRequestHeader(event, 'sec-fetch-site');
  if (fetchSite) {
    if (SAME_SITE.has(fetchSite)) {
      return;
    }
  } else {
    // a browser without Fetch Metadata (Safari before 16.4): the site sets no Referrer-Policy,
    // so a same-origin request carries its page's full URL
    const referer = getRequestHeader(event, 'referer');
    if (referer && hostOf(referer) === getRequestHost(event, { xForwardedHost: true })) {
      return;
    }
  }
  throw createError({ statusCode: 403, statusMessage: 'Forbidden' });
};
