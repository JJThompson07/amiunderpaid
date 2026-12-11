import { getClientIP } from '../utils/clientIp';
import { routedPathname } from '../utils/routedPath';

// In-memory rate limiting cache, bounded via pruneExpiredEntries below.
// Deployed on Vercel (single project, no multi-instance store yet): limits are
// per-instance, so under multi-instance routing the effective limit is looser
// than MAX_REQUESTS suggests. Tracked as a follow-up rather than implemented
// now — see openspec/changes/fix-rate-limiter-bypass/tasks.md section 4.
const rateLimits = new Map<string, { count: number; lastReset: number }>();

const WINDOW_MS = 60 * 1000; // 1 minute window

const ROUTE_LIMITS: { route: string; maxRequests: number }[] = [
  { route: '/api/user/suggestion', maxRequests: 10 },
  { route: '/api/user/track-search', maxRequests: 30 }
];

// Sweeps every key, not just the one being written, so an attacker (or burst of
// distinct one-off clients) can't leave a trail of dead entries that are never
// revisited and therefore never pruned by the per-key reset-on-expiry logic.
const pruneExpiredEntries = (now: number): void => {
  for (const [key, record] of rateLimits) {
    if (now - record.lastReset > WINDOW_MS) {
      rateLimits.delete(key);
    }
  }
};

export default defineEventHandler((event) => {
  // decoded, so /api/user/%74rack-search counts against the same limit
  const path = routedPathname(event, { strict: false });

  // Security Remediation: Rate limit unauthenticated public write endpoints
  const matchedRoute = ROUTE_LIMITS.find((r) => path.startsWith(r.route));

  if (!matchedRoute) {
    return;
  }

  const ip = getClientIP(event);
  const now = Date.now();
  const key = `${ip}:${matchedRoute.route}`;

  pruneExpiredEntries(now);

  const record = rateLimits.get(key);

  // If no record exists or the window has expired, reset the counter
  if (!record || now - record.lastReset > WINDOW_MS) {
    rateLimits.set(key, { count: 1, lastReset: now });
    return;
  }

  // If this IP has exceeded the limit for this specific route, reject the request
  if (record.count >= matchedRoute.maxRequests) {
    throw createError({ statusCode: 429, statusMessage: 'Too Many Requests' });
  }

  // Otherwise, increment the counter
  record.count += 1;
});
