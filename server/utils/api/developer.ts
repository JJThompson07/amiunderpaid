/**
 * Shared pieces of the developer-portal endpoints under `/api/developer/**` (openspec
 * api-keys-metering-billing, design D6): Firebase ID-token verification (CODE_STANDARDS §7) and
 * Redis-backed per-IP limits through the same limiter as the public API.
 *
 * These are amiunderpaid-style endpoints, not v1 API ones, so they answer with h3 errors rather
 * than the v1 envelope.
 */
import type { H3Event } from 'h3';
import { getAuth } from 'firebase-admin/auth';
import { redactCredentials } from '~~/shared/utils/sanitize';
import { getClientIP } from '../clientIp';
import { isPaidLevel, isPlanLevel } from './plans';
import type { PlanLevel } from './plans';
import { checkRateLimit } from './rateLimit';

export type Developer = { uid: string; emailVerified: boolean; email: string | null };

/** Per-IP limits per minute (task 5.5). */
export const DEVELOPER_IP_LIMITS = {
  account: 5,
  keys: 10,
  playground: 30,
  // listing keys and reading usage: once per dashboard load, plus up to 5 usage checks after a
  // level change
  read: 60,
  // its own bucket, so rotating a leaked key isn't blocked by the creates beside it
  revoke: 20,
  // checkout, change-level and billing-portal each call Stripe
  billing: 10,
  // the verification email (openspec consumer-auth D9)
  verifyEmail: 10
} as const;

/** The signed-in developer behind the request's Firebase ID token, or a 401. */
export const requireDeveloper = async (event: H3Event): Promise<Developer> => {
  const header = getRequestHeader(event, 'authorization');
  const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
  if (!token) {
    throw createError({ statusCode: 401, statusMessage: 'Sign in to continue.' });
  }
  try {
    const decoded = await getAuth().verifyIdToken(token);
    return {
      uid: decoded.uid,
      emailVerified: decoded.email_verified === true,
      email: typeof decoded.email === 'string' ? decoded.email : null
    };
  } catch {
    // an expired or forged token; the reason stays server-side
    throw createError({ statusCode: 401, statusMessage: 'Sign in to continue.' });
  }
};

/** Count one request from the caller's IP against `route`'s per-minute limit, or 429. */
export const limitByIp = async (
  event: H3Event,
  route: keyof typeof DEVELOPER_IP_LIMITS,
  now = Date.now()
): Promise<void> => {
  const result = await checkRateLimit(
    `ip:${route}:${getClientIP(event)}`,
    DEVELOPER_IP_LIMITS[route],
    60,
    { now }
  );
  if (!result.allowed) {
    setResponseHeader(event, 'Retry-After', result.retryAfter);
    throw createError({ statusCode: 429, statusMessage: 'Too many requests. Try again shortly.' });
  }
};

/**
 * Define a developer endpoint. Our own h3 errors pass through; anything unexpected (a store
 * outage, a bug) is logged with credentials redacted and answered with an opaque 503.
 */
export const defineDeveloperHandler = <T>(
  handler: (event: H3Event) => Promise<T>
): ((event: H3Event) => Promise<T>) =>
  defineEventHandler(async (event) => {
    try {
      return await handler(event);
    } catch (error) {
      if (isError(error)) {
        throw error;
      }
      // eslint-disable-next-line no-console -- unexpected developer-endpoint failures must show in the logs
      console.error(
        'Developer endpoint failed:',
        redactCredentials(error instanceof Error ? error.message : String(error))
      );
      throw createError({
        statusCode: 503,
        statusMessage: 'Temporarily unavailable. Please retry shortly.'
      });
    }
  });

/** 403 unless self-serve billing is switched on (`apiCheckoutEnabled`, rollout task 8.4). */
export const requireCheckoutEnabled = (): void => {
  if (useRuntimeConfig().apiCheckoutEnabled !== true) {
    throw createError({ statusCode: 403, statusMessage: 'Paid plans are not available yet.' });
  }
};

/** The `plan` field of a JSON body if it is a Hobby or Team level, or a 400. */
export const readPaidLevel = async (event: H3Event): Promise<PlanLevel> => {
  const body = (await readBody<{ plan?: unknown } | null>(event).catch(() => null)) ?? {};
  if (!isPlanLevel(body.plan) || !isPaidLevel(body.plan)) {
    throw createError({ statusCode: 400, statusMessage: 'Choose a Hobby or Team plan.' });
  }
  return body.plan;
};
