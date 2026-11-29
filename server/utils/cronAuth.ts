import { timingSafeEqual } from 'node:crypto';
import type { H3Event } from 'h3';

// Vercel Cron sends GET with `Authorization: Bearer <CRON_SECRET>` and no Firebase session, so the
// cron routes live outside /api/admin/ and authenticate with this instead.
//
// Plain !== short-circuits at the first mismatched byte, which (in principle) leaks how many
// leading characters of a guess were right through response times. These are publicly reachable
// endpoints, so compare in constant time.
const matches = (received: string | undefined, expected: string): boolean => {
  if (!received) {
    return false;
  }
  const receivedBuf = Buffer.from(received);
  const expectedBuf = Buffer.from(expected);
  if (receivedBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(receivedBuf, expectedBuf);
};

/** Throws 500 when CRON_SECRET is unset and 401 when the request doesn't carry it. */
export const verifyCronSecret = (event: H3Event): void => {
  const expected = useRuntimeConfig().cronSecret;
  if (!expected) {
    throw createError({ statusCode: 500, statusMessage: 'Cron job is misconfigured.' });
  }
  if (!matches(getHeader(event, 'authorization'), `Bearer ${expected}`)) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' });
  }
};
