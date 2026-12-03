/**
 * The public API's request pipeline (openspec api-keys-metering-billing, design D2). Every v1
 * handler is wrapped in `withApi`:
 *
 * 1. request id, set as `X-Request-Id`
 * 2-3. `Authorization: Bearer bmr_live_…` → the key's owner, or 401 `invalid_api_key`
 * 4. the owner's plan
 * 5. per-key requests-per-second limit, or 429 `rate_limited`
 * 6. monthly quota (Free) or safety ceiling (Hobby, Team), or 429 `quota_exceeded`
 * 7. the handler
 * 8. a 2xx is counted as one billable request
 * 9. rate-limit and quota headers
 *
 * The playground runs steps 4-9 through `runAsAccount` for a signed-in user, with no key.
 *
 * The raw key and the Authorization header are never logged or stored: only the key's HMAC id
 * leaves `lookupKey`.
 */
import type { H3Event } from 'h3';
import { Resend } from 'resend';
import { redactCredentials } from '~~/shared/utils/sanitize';
import { newRequestId, sendApiError } from './envelope';
import type { ApiError, ApiSuccess } from './envelope';
import { lookupKey, markKeyUsed } from './keys';
import { checkQuota, recordBillable } from './metering';
import { usageMonth } from '~~/shared/utils/apiBilling';
import { bonusFor, getAccount, PLANS } from './plans';
import type { ApiAccount, PlanLevel } from './plans';
import { checkRateLimit } from './rateLimit';

export type ApiContext = {
  requestId: string;
  uid: string;
  plan: PlanLevel;
  account: ApiAccount;
  /** The request's parameters: query plus route params for a key request, the body for the playground. */
  params: Record<string, unknown>;
};

export type ApiResponse<T> = ApiSuccess<T> | ApiError;
export type ApiHandler<T> = (event: H3Event, context: ApiContext) => Promise<ApiResponse<T>>;

const ALERT_TO = 'support@amiunderpaid.com';
const ALERT_FROM = 'alerts@amiunderpaid.com';
const ALERTED_MAX = 1_000;
const alerted = new Set<string>();

/** Forget which accounts were alerted (tests). */
export const clearCeilingAlerts = (): void => {
  alerted.clear();
};

// One email per account per month per instance when a paid account hits its safety ceiling
const alertCeiling = async (
  uid: string,
  plan: PlanLevel,
  used: number,
  now: number
): Promise<void> => {
  const marker = `${uid}:${usageMonth(now)}`;
  if (alerted.has(marker)) {
    return;
  }
  if (alerted.size >= ALERTED_MAX) {
    alerted.clear();
  }
  alerted.add(marker);

  const apiKey = useRuntimeConfig().resendApiKey as string | undefined;
  const summary = `API account ${uid} on ${plan} reached its safety ceiling: ${used} requests in ${usageMonth(now)}.`;
  if (!apiKey) {
    // eslint-disable-next-line no-console -- no email configured, so the log is the alert
    console.error(`${summary} No RESEND_API_KEY configured; not emailed.`);
    return;
  }
  try {
    await new Resend(apiKey).emails.send({
      from: ALERT_FROM,
      to: ALERT_TO,
      subject: `⚠️ API safety ceiling reached: ${uid}`,
      text: `${summary}\nFurther requests get 429 until next month. Check for a runaway client or move the account to Enterprise.`
    });
  } catch (error) {
    // eslint-disable-next-line no-console -- a failed alert must still be visible
    console.error('API ceiling alert email failed:', redactCredentials(String(error)));
  }
};

const BEARER = /^Bearer\s+(\S+)$/;

/** The presented key, or null. Never logged. */
const presentedKey = (event: H3Event): string | null => {
  const header = getRequestHeader(event, 'authorization');
  return header ? (BEARER.exec(header.trim())?.[1] ?? null) : null;
};

const isSuccess = (status: number): boolean => status >= 200 && status < 300;

// An unexpected failure (store down, misconfiguration, a handler bug): logged without request
// details, answered with the opaque 503
const unavailable = (event: H3Event, requestId: string, error: unknown): ApiError => {
  // eslint-disable-next-line no-console -- unexpected API failures must show in the function logs
  console.error(
    `API request failed (${requestId}):`,
    redactCredentials(error instanceof Error ? error.message : String(error))
  );
  return sendApiError(event, 'service_unavailable', requestId);
};

/**
 * Steps 4-9 for an already-identified account. `bucket` is the rate-limit bucket (the key's id,
 * or the playground's account bucket); `keyId` is set for key requests so `lastUsedAt` updates.
 */
export const runAsAccount = async <T>(
  event: H3Event,
  {
    requestId,
    uid,
    bucket,
    keyId,
    params
  }: {
    requestId: string;
    uid: string;
    bucket: string;
    keyId?: string;
    params: Record<string, unknown>;
  },
  handler: ApiHandler<T>,
  now = Date.now()
): Promise<ApiResponse<T>> => {
  let account: ApiAccount | null;
  try {
    account = await getAccount(uid);
  } catch (error) {
    return unavailable(event, requestId, error);
  }
  if (!account) {
    return sendApiError(event, 'invalid_api_key', requestId);
  }
  const plan = PLANS[account.plan];

  const rate = await checkRateLimit(bucket, plan.rps, 1, { now });
  setResponseHeader(event, 'X-RateLimit-Limit', String(rate.limit));
  setResponseHeader(event, 'X-RateLimit-Remaining', String(rate.remaining));
  if (!rate.allowed) {
    setResponseHeader(event, 'Retry-After', rate.retryAfter);
    return sendApiError(event, 'rate_limited', requestId);
  }

  const quota = await checkQuota(uid, account.plan, {
    now,
    bonus: bonusFor(account.bonusCalls, usageMonth(now))
  });
  if (!quota.allowed) {
    if (quota.reason === 'ceiling') {
      await alertCeiling(uid, account.plan, quota.used, now);
    }
    if (plan.family === 'free') {
      setResponseHeader(event, 'X-Quota-Remaining', '0');
    }
    return sendApiError(event, 'quota_exceeded', requestId);
  }

  let response: ApiResponse<T>;
  try {
    response = await handler(event, { requestId, uid, plan: account.plan, account, params });
  } catch (error) {
    return unavailable(event, requestId, error);
  }

  if (isSuccess(getResponseStatus(event))) {
    await recordBillable(uid, { now });
    if (keyId) {
      // after the response, but kept alive until it lands (a serverless instance may freeze)
      event.waitUntil(markKeyUsed(keyId, { now }));
    }
    if (plan.family === 'free' && quota.remaining !== null) {
      setResponseHeader(event, 'X-Quota-Remaining', String(Math.max(0, quota.remaining - 1)));
    }
  }
  return response;
};

/** Wrap a v1 handler in the authenticated, rate-limited, metered pipeline. */
export const withApi = <T>(handler: ApiHandler<T>): ((event: H3Event) => Promise<ApiResponse<T>>) =>
  defineEventHandler(async (event) => {
    const requestId = newRequestId();
    setResponseHeader(event, 'X-Request-Id', requestId);

    const key = presentedKey(event);
    let identity: Awaited<ReturnType<typeof lookupKey>> = null;
    try {
      identity = key ? await lookupKey(key) : null;
    } catch (error) {
      return unavailable(event, requestId, error);
    }
    if (!identity) {
      return sendApiError(event, 'invalid_api_key', requestId);
    }

    return runAsAccount(
      event,
      {
        requestId,
        uid: identity.uid,
        bucket: `key:${identity.keyId}`,
        keyId: identity.keyId,
        params: { ...getQuery(event), ...getRouterParams(event, { decode: true }) }
      },
      handler
    );
  });
