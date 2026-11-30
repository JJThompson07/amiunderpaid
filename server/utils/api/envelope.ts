/**
 * The public API's response shapes (openspec api-keys-metering-billing, design D7).
 *
 * - Success: `{ data, meta: { requestId, version, dataYear, sources } }`
 * - Error: `{ error: { code, message, requestId, details? } }`
 *
 * Messages are fixed per code and opaque (CODE_STANDARDS §9.3): they never name a provider,
 * index or collection. Anything request-specific goes in `details`.
 */
import { randomBytes } from 'node:crypto';
import type { H3Event } from 'h3';

/** The API contract version every response carries. */
export const API_VERSION = '2026-11-01';

export const DOCS_URL = 'https://www.benchmarkmyrole.com/docs';

export type ApiErrorCode =
  | 'invalid_api_key'
  | 'rate_limited'
  | 'quota_exceeded'
  | 'invalid_request'
  | 'not_found'
  | 'unsupported_country'
  | 'role_unresolved'
  | 'service_unavailable';

export const ERROR_STATUS: Readonly<Record<ApiErrorCode, number>> = {
  invalid_api_key: 401,
  rate_limited: 429,
  quota_exceeded: 429,
  invalid_request: 400,
  not_found: 404,
  unsupported_country: 422,
  role_unresolved: 422,
  service_unavailable: 503
};

const ERROR_MESSAGES: Readonly<Record<ApiErrorCode, string>> = {
  invalid_api_key: 'The API key is missing, malformed or no longer valid.',
  rate_limited: 'Too many requests. Slow down and retry after the Retry-After interval.',
  quota_exceeded: "This account's monthly request allowance is used up.",
  invalid_request: 'The request parameters are invalid.',
  not_found: `Not found. See ${DOCS_URL} for the available endpoints.`,
  unsupported_country: 'The location is not in a supported country. The API covers the UK.',
  role_unresolved: 'The role could not be matched exactly. See the suggested alternatives.',
  service_unavailable: 'The service is temporarily unavailable. Please retry shortly.'
};

/** A data source behind a response, with the licence its attribution requires. */
export type ApiSource = { name: string; licence: string; url: string };

export type ApiMeta = {
  requestId: string;
  version: string;
  dataYear: number | null;
  sources: ApiSource[];
};

export type ApiSuccess<T> = { data: T; meta: ApiMeta };

export type ApiError = {
  error: { code: ApiErrorCode; message: string; requestId: string; details?: unknown };
};

/** `req_` + 16 hex characters. */
export const newRequestId = (): string => `req_${randomBytes(8).toString('hex')}`;

export const ok = <T>(
  data: T,
  meta: { requestId: string; dataYear?: number | null; sources?: ApiSource[] }
): ApiSuccess<T> => ({
  data,
  meta: {
    requestId: meta.requestId,
    version: API_VERSION,
    dataYear: meta.dataYear ?? null,
    sources: meta.sources ?? []
  }
});

export const fail = (code: ApiErrorCode, requestId: string, details?: unknown): ApiError => ({
  error: {
    code,
    message: ERROR_MESSAGES[code],
    requestId,
    ...(details === undefined ? {} : { details })
  }
});

/** Sets the error's status and returns its body, for a handler to return. */
export const sendApiError = (
  event: H3Event,
  code: ApiErrorCode,
  requestId: string,
  details?: unknown
): ApiError => {
  setResponseStatus(event, ERROR_STATUS[code]);
  setResponseHeader(event, 'X-Request-Id', requestId);
  return fail(code, requestId, details);
};
