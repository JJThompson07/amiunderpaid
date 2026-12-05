import type { H3Event } from 'h3';

// Vercel overwrites this header at its edge and never forwards a client-supplied
// value (see https://vercel.com/docs/headers/request-headers#x-forwarded-for), so
// x-forwarded-for is not actually spoofable in this deployment today. We read
// x-vercel-forwarded-for specifically as defense-in-depth: unlike x-forwarded-for,
// Vercel guarantees it stays trustworthy even if a proxy/WAF is later added in
// front of Vercel. Falls back to the standard header for local dev, where neither
// Vercel header exists.
/** The caller's IP for per-IP rate limits, or 'unknown-ip'. */
export const getClientIP = (event: H3Event): string => {
  const vercelForwardedFor = getRequestHeader(event, 'x-vercel-forwarded-for');
  if (vercelForwardedFor) {
    return vercelForwardedFor.split(',')[0]?.trim() || 'unknown-ip';
  }
  return getRequestIP(event, { xForwardedFor: true }) || 'unknown-ip';
};

/**
 * The caller's IP as a live-search visitor, or undefined when it isn't known (then only the
 * shared Reed budget applies, rather than every unknown caller sharing one small allowance).
 */
export const liveSearchVisitor = (event: H3Event): string | undefined => {
  const ip = getClientIP(event);
  return ip === 'unknown-ip' ? undefined : ip;
};
