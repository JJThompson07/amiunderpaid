import { timingSafeEqual } from 'node:crypto';

/**
 * Whether a secret a request sent matches the expected one, in constant time. Plain !== stops at
 * the first mismatched character, which (in principle) leaks through response times how much of a
 * guess was right. Lengths are compared in bytes, so a header of the right length in characters
 * but not in bytes (non-ASCII) is a mismatch, not a RangeError from timingSafeEqual.
 */
export const safeEqual = (received: string | undefined, expected: string): boolean => {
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
