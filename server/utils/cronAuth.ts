import type { H3Event } from 'h3';
import { safeEqual } from './safeEqual';

// Vercel Cron sends GET with `Authorization: Bearer <CRON_SECRET>` and no Firebase session, so the
// cron routes live outside /api/admin/ and authenticate with this instead.
//
// These are publicly reachable endpoints, so the secret is compared in constant time.

/** Throws 500 when CRON_SECRET is unset and 401 when the request doesn't carry it. */
export const verifyCronSecret = (event: H3Event): void => {
  const expected = useRuntimeConfig().cronSecret;
  if (!expected) {
    throw createError({ statusCode: 500, statusMessage: 'Cron job is misconfigured.' });
  }
  if (!safeEqual(getHeader(event, 'authorization'), `Bearer ${expected}`)) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' });
  }
};
