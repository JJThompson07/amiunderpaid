/**
 * Shared pieces of the consumer account endpoints under `/api/account/**` (openspec consumer-auth
 * D1, D8): the feature switch, Firebase ID-token verification (CODE_STANDARDS §7), per-IP limits,
 * and the server-only `consumer_accounts` collection. Mirrors `server/utils/api/developer.ts`.
 */
import type { H3Event } from 'h3';
import type { Firestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { getClientIP } from '../clientIp';
import { checkRateLimit } from '../api/rateLimit';
import { useAdminFirestore } from '../firebase';
import { redactCredentials } from '../../../shared/utils/sanitize';
import type { ConsumerAccountProfile } from '../../../shared/utils/consumerAccount';

// never `users` (admin roles) or `api_accounts` (developers): Platform decision 3
export const CONSUMER_ACCOUNTS_COLLECTION = 'consumer_accounts';

/** Per-IP limits per minute. */
export const CONSUMER_IP_LIMITS = {
  create: 10,
  read: 60,
  update: 20,
  verifyEmail: 10,
  resetPassword: 10
} as const;

export type Consumer = { uid: string; emailVerified: boolean; email: string | null };

/**
 * An opaque 404 while the consumer section is switched off. Every consumer endpoint calls this
 * first, so nothing touches Redis, Firebase or Resend while it's off.
 */
export const requireConsumerAccountsEnabled = (): void => {
  if (useRuntimeConfig().public.consumerAccountsEnabled !== true) {
    throw createError({ statusCode: 404, statusMessage: 'Not found.' });
  }
};

/** The signed-in user behind the request's Firebase ID token, or a 401. */
export const requireConsumer = async (event: H3Event): Promise<Consumer> => {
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
export const limitConsumerByIp = async (
  event: H3Event,
  route: keyof typeof CONSUMER_IP_LIMITS,
  now = Date.now()
): Promise<void> => {
  const result = await checkRateLimit(
    `ip:consumer-${route}:${getClientIP(event)}`,
    CONSUMER_IP_LIMITS[route],
    60,
    { now }
  );
  if (!result.allowed) {
    setResponseHeader(event, 'Retry-After', result.retryAfter);
    throw createError({ statusCode: 429, statusMessage: 'Too many requests. Try again shortly.' });
  }
};

/**
 * Define a consumer endpoint. Our own h3 errors pass through; anything unexpected (a store
 * outage, a bug) is logged with credentials redacted and answered with an opaque 503.
 */
export const defineConsumerHandler = <T>(
  handler: (event: H3Event) => Promise<T>
): ((event: H3Event) => Promise<T>) =>
  defineEventHandler(async (event) => {
    try {
      return await handler(event);
    } catch (error) {
      if (isError(error)) {
        throw error;
      }
      // eslint-disable-next-line no-console -- unexpected consumer-endpoint failures must show in the logs
      console.error(
        'Consumer endpoint failed:',
        redactCredentials(error instanceof Error ? error.message : String(error))
      );
      throw createError({
        statusCode: 503,
        statusMessage: 'Temporarily unavailable. Please retry shortly.'
      });
    }
  });

type StoredAccount = Omit<ConsumerAccountProfile, 'uid'>;

const toProfile = (uid: string, data: StoredAccount): ConsumerAccountProfile => ({
  uid,
  displayName: typeof data.displayName === 'string' ? data.displayName : null,
  country: 'uk',
  createdAt: data.createdAt,
  updatedAt: data.updatedAt
});

type Store = { db?: Firestore };

/** The user's consumer profile, or null when they have none yet. */
export const getConsumerAccount = async (
  uid: string,
  { db = useAdminFirestore() }: Store = {}
): Promise<ConsumerAccountProfile | null> => {
  const snapshot = await db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid).get();
  return snapshot.exists ? toProfile(uid, snapshot.data() as StoredAccount) : null;
};

// Firestore's gRPC status for a create() over an existing document
const ALREADY_EXISTS = 6;

/**
 * Create the user's consumer profile if they have none. Idempotent: an existing profile comes
 * back unchanged, so a retried sign-in never overwrites a saved display name.
 */
export const createConsumerAccount = async (
  uid: string,
  {
    displayName = null,
    db = useAdminFirestore(),
    now = Date.now()
  }: Store & { displayName?: string | null; now?: number } = {}
): Promise<{ profile: ConsumerAccountProfile; created: boolean }> => {
  const at = new Date(now).toISOString();
  const fresh: StoredAccount = { displayName, country: 'uk', createdAt: at, updatedAt: at };
  try {
    await db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid).create(fresh);
    return { profile: toProfile(uid, fresh), created: true };
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== ALREADY_EXISTS) {
      throw error;
    }
    const existing = await getConsumerAccount(uid, { db });
    // it existed a moment ago; only a concurrent deletion could empty it
    return { profile: existing ?? toProfile(uid, fresh), created: false };
  }
};

/** Save a (validated) display name, or 404 when the user has no consumer profile. */
export const updateConsumerDisplayName = async (
  uid: string,
  displayName: string,
  { db = useAdminFirestore(), now = Date.now() }: Store & { now?: number } = {}
): Promise<ConsumerAccountProfile> => {
  const ref = db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid);
  const snapshot = await ref.get();
  if (!snapshot.exists) {
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  const updatedAt = new Date(now).toISOString();
  await ref.update({ displayName, updatedAt });
  return toProfile(uid, { ...(snapshot.data() as StoredAccount), displayName, updatedAt });
};
